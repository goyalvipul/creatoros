package agent

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"sync"
	"time"

	"github.com/creatoros/scanner-agent/internal/server"
)

// Keep health probes separate from active transfers. Owner restarts wait for
// existing transfers; watchdog recovery may close a truly unresponsive listener.
type transferGate struct {
	mu       sync.Mutex
	active   int
	draining bool
}

func (g *transferGate) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v1/health" {
			next.ServeHTTP(w, r)
			return
		}
		g.mu.Lock()
		if g.draining {
			g.mu.Unlock()
			http.Error(w, "scanner restarting", http.StatusServiceUnavailable)
			return
		}
		g.active++
		g.mu.Unlock()
		defer func() {
			g.mu.Lock()
			g.active--
			g.mu.Unlock()
		}()
		next.ServeHTTP(w, r)
	})
}

func (g *transferGate) drainIfIdle() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.active != 0 {
		return false
	}
	g.draining = true
	return true
}

func localHealthURL(addr net.Addr) string {
	tcp := addr.(*net.TCPAddr)
	host := tcp.IP.String()
	if tcp.IP.IsUnspecified() {
		if tcp.IP.To4() != nil {
			host = "127.0.0.1"
		} else {
			host = "::1"
		}
	}
	return "http://" + net.JoinHostPort(host, fmt.Sprint(tcp.Port)) + "/v1/health"
}

func listenerHealthy(ctx context.Context, cl *http.Client, url string) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return false
	}
	resp, err := cl.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusOK
}

func (a *Agent) restartRequest() string {
	a.mu.RLock()
	id, until, revoked := a.pcfg.ScannerRestartID, a.pcfg.ScannerRestartUntil, a.pcfg.Revoked
	a.mu.RUnlock()
	expires, err := time.Parse(time.RFC3339Nano, until)
	if revoked || a.authBad.Load() || err != nil || !a.Now().Before(expires) {
		return ""
	}
	return id
}

// Result is sent only after the replacement listener responds locally. A lost
// result is retried without repeating the restart within this process.
func (a *Agent) reportListenerRestart(ctx context.Context, id string) bool {
	rctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	err := a.cl.PostJSON(rctx, "/agents/scanner-restart/result", map[string]any{"id": id}, nil)
	if err != nil {
		a.Log.Warn("scanner recovery result not acknowledged", "err", err)
		return false
	}
	return true
}

// The scanner continues indexing and replaying its durable spool even if the
// inbound media socket cannot bind. Restart only the listener, not the process
// or other GPU/stream jobs. No additional OS service is required.
func (a *Agent) streamLoop(ctx context.Context) {
	cl := &http.Client{
		Timeout: 3 * time.Second,
		Transport: &http.Transport{DisableKeepAlives: true},
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	defer cl.CloseIdleConnections()
	var pending, completed string
	var acknowledged bool
	for ctx.Err() == nil {
		a.listenerReady.Store(false)
		a.listenPort.Store(0)
		lis, err := net.Listen("tcp", a.Cfg.Listen)
		if err != nil {
			a.Log.Warn("scanner listener bind failed; retrying", "err", err)
			if !sleepCtx(ctx, 5*time.Second) {
				return
			}
			continue
		}
		gate := &transferGate{}
		s := &server.Server{P: a, Log: a.Log, Version: a.Version, Now: a.Now, FFmpeg: a.tools.FFmpeg, FFprobe: a.tools.FFprobe}
		srv := &http.Server{
			Handler: gate.wrap(s.Handler()), ReadHeaderTimeout: 10 * time.Second,
			IdleTimeout: 2 * time.Minute,
		}
		served := make(chan error, 1)
		go func() { served <- srv.Serve(lis) }()
		port := lis.Addr().(*net.TCPAddr).Port
		url := localHealthURL(lis.Addr())
		a.listenPort.Store(int32(port))
		a.Log.Info("stream server listening", "urls", a.listenURLs(port))
		ticker := time.NewTicker(5 * time.Second)
		failures := 0
		restart := false
		for !restart && ctx.Err() == nil {
			if listenerHealthy(ctx, cl, url) {
				a.listenerReady.Store(true)
				failures = 0
				if pending != "" {
					completed, pending, acknowledged = pending, "", false
				}
				if completed != "" && !acknowledged {
					if a.restartRequest() == completed {
						acknowledged = a.reportListenerRestart(ctx, completed)
					} else {
						acknowledged = true
					}
				}
			} else {
				a.listenerReady.Store(false)
				failures++
			}

			if id := a.restartRequest(); id != "" && id != completed && id != pending && gate.drainIfIdle() {
				pending = id
				a.Log.Info("owner requested scanner listener restart")
				restart = true
			}
			// Three consecutive local failures. Graceful shutdown drains active
			// connections first; a dead listener cannot block recovery forever.
			if failures >= 3 {
				a.Log.Warn("scanner watchdog recovering unhealthy listener")
				restart = true
			}
			if restart {
				break
			}
			select {
			case <-ctx.Done():
			case <-ticker.C:
			case err := <-served:
				if err != nil && !errors.Is(err, http.ErrServerClosed) {
					a.Log.Warn("scanner listener stopped; recovering", "err", err)
				}
				restart = true
			}
		}
		ticker.Stop()
		a.listenerReady.Store(false)
		a.listenPort.Store(0)
		sctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		if err := srv.Shutdown(sctx); err != nil {
			a.Log.Warn("scanner listener drain timed out; closing connections")
			_ = srv.Close()
		}
		cancel()
		if !sleepCtx(ctx, time.Second) {
			return
		}
	}
}
