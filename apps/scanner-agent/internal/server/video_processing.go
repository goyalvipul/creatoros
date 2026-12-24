package server

import (
	"bufio"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/creatoros/scanner-agent/internal/client"
)

const videoPrivate = ".kemokem-processing"

type videoRequest struct {
	Action        string          `json:"action"`
	Root          string          `json:"root"`
	Job           string          `json:"job,omitempty"`
	SHA           string          `json:"sha,omitempty"`
	Size          int64           `json:"size,omitempty"`
	SourceRoot    string          `json:"sourceRoot,omitempty"`
	SourcePath    string          `json:"sourcePath,omitempty"`
	CacheGB       int             `json:"cacheGB,omitempty"`
	RetentionDays int             `json:"retentionDays,omitempty"`
	Manifest      json.RawMessage `json:"manifest,omitempty"`
}
type videoStatus struct {
	State  string          `json:"state"`
	Stage  string          `json:"stage"`
	Result json.RawMessage `json:"result,omitempty"`
	Name   string          `json:"name,omitempty"`
	Error  string          `json:"error,omitempty"`
}
type videoActive struct {
	root, job string
	cancel    context.CancelFunc
}

var videoMu sync.Mutex
var videoRunning *videoActive

// Reject links/junctions in the managed directory. Only this explicitly opted-in,
// already granted root can contain processor files.
func videoDir(root string, names ...string) (string, error) {
	path := root
	for _, name := range names {
		if filepath.Base(name) != name || name == "." || name == ".." {
			return "", errors.New("invalid directory")
		}
		path = filepath.Join(path, name)
		if err := os.Mkdir(path, 0700); err != nil && !os.IsExist(err) {
			return "", err
		}
		st, err := os.Lstat(path)
		real, rerr := filepath.EvalSymlinks(path)
		if err != nil || rerr != nil || !st.IsDir() || st.Mode()&os.ModeSymlink != 0 || !strings.EqualFold(filepath.Clean(real), filepath.Clean(path)) {
			return "", errors.New("processing directory must not be a link")
		}
	}
	return path, nil
}
func videoReadStatus(dir string) (videoStatus, error) {
	var v videoStatus
	raw, err := os.ReadFile(filepath.Join(dir, "status.json"))
	if err != nil {
		return v, err
	}
	err = json.Unmarshal(raw, &v)
	return v, err
}
func videoWriteStatus(dir string, v videoStatus) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".status-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.Write(b); err != nil {
		tmp.Close()
		return err
	}
	if err = tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), filepath.Join(dir, "status.json"))
}
func videoHash(path string) (string, int64, error) {
	st, err := os.Lstat(path)
	if err != nil || !st.Mode().IsRegular() {
		return "", 0, errors.New("media absent or not a regular file")
	}
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	return faceDigest(f)
}
func videoCacheMatch(cache, sha string, size int64) bool {
	if !faceSHA.MatchString(sha) || size <= 0 || size > 160<<20 {
		return false
	}
	actual, n, err := videoHash(filepath.Join(cache, sha))
	if err != nil || actual != sha || n != size {
		return false
	}
	_ = os.Chtimes(filepath.Join(cache, sha), time.Now(), time.Now())
	return true
}
func videoCacheUsage(cache string, days int, limit int64) (int64, error) {
	files, err := os.ReadDir(cache)
	if err != nil {
		return 0, err
	}
	type entry struct {
		name string
		size int64
		at   time.Time
	}
	var items []entry
	var total int64
	for _, f := range files {
		if !faceSHA.MatchString(f.Name()) || f.Type()&os.ModeSymlink != 0 {
			continue
		}
		st, err := f.Info()
		if err != nil || !st.Mode().IsRegular() {
			continue
		}
		total += st.Size()
		items = append(items, entry{f.Name(), st.Size(), st.ModTime()})
	}
	sort.Slice(items, func(i, j int) bool { return items[i].at.Before(items[j].at) })
	for _, f := range items {
		if total <= limit && time.Since(f.at) < time.Duration(days)*24*time.Hour {
			continue
		}
		if err := os.Remove(filepath.Join(cache, f.name)); err == nil {
			total -= f.size
		}
	}
	return total, nil
}

func (s *Server) videoProcessing(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, 405, "method not allowed")
		return
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2<<20))
	exp, e := strconv.ParseInt(r.URL.Query().Get("exp"), 10, 64)
	hash := sha256.Sum256(b)
	key := s.P.SigningKey()
	if err != nil || e != nil || key == "" || exp < s.now().Unix() || exp > s.now().Unix()+300 ||
		!hmac.Equal([]byte(client.SignFetch(key, "video-processing-v1", hex.EncodeToString(hash[:]), exp)), []byte(r.URL.Query().Get("sig"))) {
		fail(w, 403, "invalid video processing signature")
		return
	}
	var p videoRequest
	if json.Unmarshal(b, &p) != nil || !faceUUID.MatchString(p.Root) || p.Root != os.Getenv("KEMOKEM_VIDEO_PROCESSING_ROOT_ID") {
		fail(w, 403, "processing root not configured on this agent")
		return
	}
	root, err := s.faceRoot(p.Root)
	if err != nil {
		fail(w, 400, "processing root unavailable")
		return
	}
	if !strings.EqualFold(filepath.Base(root), "KemokemProcessing") {
		fail(w, 403, "dedicated KemokemProcessing root required")
		return
	}
	node, runner := os.Getenv("KEMOKEM_VIDEO_NODE"), os.Getenv("KEMOKEM_VIDEO_WORKER")
	if !filepath.IsAbs(node) || !filepath.IsAbs(runner) {
		fail(w, 503, "video processor runtime not configured")
		return
	}
	for _, file := range []string{node, runner} {
		if st, err := os.Stat(file); err != nil || !st.Mode().IsRegular() {
			fail(w, 503, "video processor runtime missing")
			return
		}
	}
	videoMu.Lock()
	defer videoMu.Unlock()
	cache, err := videoDir(root, videoPrivate, "cache")
	if err != nil {
		fail(w, 400, "cache unavailable")
		return
	}
	reply := func(v any) { w.Header().Set("content-type", "application/json"); _ = json.NewEncoder(w).Encode(v) }
	switch p.Action {
	case "capabilities":
		reply(map[string]any{"version": 3, "referenceAnalysis": true, "referenceAssembly": true})
		return
	case "prepare":
		if p.CacheGB < 5 || p.CacheGB > 500 || p.RetentionDays < 1 || p.RetentionDays > 90 {
			fail(w, 400, "invalid cache limits")
			return
		}
		if videoRunning != nil {
			fail(w, 409, "another video job is active")
			return
		}
		// Reserve space without evicting during a render. Only generated checksum cache files are eligible.
		used, err := videoCacheUsage(cache, p.RetentionDays, int64(p.CacheGB)<<30)
		if err != nil {
			fail(w, 500, "cache inspection failed")
			return
		}
		reply(map[string]any{"ok": true, "cacheBytes": used, "version": 1})
		return
	case "cache":
		if !faceSHA.MatchString(p.SHA) || p.Size <= 0 || p.Size > 160<<20 {
			fail(w, 400, "invalid cache identity")
			return
		}
		if videoCacheMatch(cache, p.SHA, p.Size) {
			reply(map[string]any{"hit": true})
			return
		}
		if p.SourcePath != "" && p.SourceRoot != "" && videoRunning == nil {
			f, err := s.faceRead(p.SourceRoot, p.SourcePath)
			if err == nil {
				defer f.Close()
				digest, n, e := faceDigest(f)
				if e == nil && digest == p.SHA && n == p.Size {
					tmp, e := os.CreateTemp(cache, ".local-*.tmp")
					if e == nil {
						defer os.Remove(tmp.Name())
						_, e = f.Seek(0, io.SeekStart)
						if e == nil {
							_, e = io.Copy(tmp, f)
						}
						closeErr := tmp.Close()
						if e == nil && closeErr == nil {
							e = os.Rename(tmp.Name(), filepath.Join(cache, p.SHA))
						}
						if e == nil && videoCacheMatch(cache, p.SHA, p.Size) {
							reply(map[string]any{"hit": true, "local": true})
							return
						}
					}
				}
			}
		}
		reply(map[string]any{"hit": false})
		return
	}
	if !faceUUID.MatchString(p.Job) {
		fail(w, 400, "invalid job id")
		return
	}
	dir, err := videoDir(root, videoPrivate, "jobs", p.Job)
	if err != nil {
		fail(w, 400, "job workspace unavailable")
		return
	}
	switch p.Action {
	case "status":
		v, err := videoReadStatus(dir)
		if os.IsNotExist(err) {
			reply(videoStatus{State: "MISSING", Stage: "Not submitted"})
			return
		}
		if err != nil {
			fail(w, 500, "job receipt unreadable")
			return
		}
		if v.State == "RUNNING" && (videoRunning == nil || videoRunning.job != p.Job || videoRunning.root != root) {
			v = videoStatus{State: "FAILED", Stage: "Worker interrupted", Error: "Agent restarted; retry with a new job."}
			_ = videoWriteStatus(dir, v)
		}
		reply(v)
	case "cancel":
		if videoRunning != nil && videoRunning.job == p.Job && videoRunning.root == root {
			videoRunning.cancel()
		}
		reply(map[string]any{"ok": true})
	case "start":
		if v, e := videoReadStatus(dir); e == nil {
			reply(v)
			return
		}
		if videoRunning != nil {
			fail(w, 409, "another video job is active")
			return
		}
		var manifest struct {
			Version int    `json:"version"`
			Job     string `json:"job"`
			Files   map[string]struct {
				SHA  string `json:"sha"`
				Size int64  `json:"size"`
			} `json:"files"`
		}
		if json.Unmarshal(p.Manifest, &manifest) != nil || manifest.Version != 1 || manifest.Job != p.Job || len(manifest.Files) < 1 || len(manifest.Files) > 35 {
			fail(w, 400, "invalid manifest")
			return
		}
		for _, f := range manifest.Files {
			if !videoCacheMatch(cache, f.SHA, f.Size) {
				fail(w, 400, "missing or invalid cached input")
				return
			}
		}
		if err := os.WriteFile(filepath.Join(dir, "manifest.json"), p.Manifest, 0600); err != nil {
			fail(w, 500, "cannot persist manifest")
			return
		}
		v := videoStatus{State: "RUNNING", Stage: "Starting worker"}
		if err := videoWriteStatus(dir, v); err != nil {
			fail(w, 500, "cannot persist status")
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		videoRunning = &videoActive{root: root, job: p.Job, cancel: cancel}
		go s.runVideo(ctx, cancel, node, runner, root, dir, p.Job)
		reply(v)
	default:
		fail(w, 400, "unknown video operation")
	}
}

func (s *Server) runVideo(ctx context.Context, cancel context.CancelFunc, node, runner, root, dir, job string) {
	defer cancel()
	defer func() { videoMu.Lock(); videoRunning = nil; videoMu.Unlock() }()
	cmd := exec.Command(node, runner, dir)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "UGC_FFMPEG="+s.FFmpeg, "UGC_FFPROBE="+s.FFprobe)
	out, err := cmd.StdoutPipe()
	log, logErr := os.Create(filepath.Join(dir, "worker.log"))
	if logErr == nil {
		defer log.Close()
		cmd.Stderr = log
	}
	write := func(v videoStatus) { videoMu.Lock(); defer videoMu.Unlock(); _ = videoWriteStatus(dir, v) }
	if err != nil || cmd.Start() != nil {
		write(videoStatus{State: "FAILED", Stage: "Worker could not start"})
		return
	}
	done := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			killVideoTree(cmd)
		case <-done:
		}
	}()
	scanner := bufio.NewScanner(out)
	for scanner.Scan() {
		var v struct {
			Stage string `json:"stage"`
		}
		if json.Unmarshal(scanner.Bytes(), &v) == nil && len(v.Stage) > 0 && len(v.Stage) < 250 {
			write(videoStatus{State: "RUNNING", Stage: v.Stage})
		}
	}
	err = cmd.Wait()
	close(done)
	if ctx.Err() != nil {
		write(videoStatus{State: "STOPPED", Stage: "Worker cancelled or timed out"})
		return
	}
	if err != nil {
		write(videoStatus{State: "FAILED", Stage: "Video processing failed", Error: "See worker.log in the job workspace."})
		return
	}
	result, err := os.ReadFile(filepath.Join(dir, "result.json"))
	// Transcript jobs return only bounded JSON, never publish a duplicate MP4.
	var manifest struct {
		Body struct {
			TranscriptOnly   bool `json:"transcriptOnly"`
			DepthPreviewOnly bool `json:"depthPreviewOnly"`
			ReferenceOnly bool `json:"referenceOnly"`
		} `json:"body"`
	}
	manifestRaw, manifestErr := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if manifestErr != nil || json.Unmarshal(manifestRaw, &manifest) != nil {
		write(videoStatus{State: "FAILED", Stage: "Invalid processing manifest"})
		return
	}
	if manifest.Body.ReferenceOnly {
		var receipt struct {
			ReferenceOnly bool `json:"referenceOnly"`
			Manifest struct {
				Version int    `json:"version"`
				SHA     string `json:"sha256"`
			} `json:"manifest"`
		}
		if err != nil || len(result) > 8<<20 || json.Unmarshal(result, &receipt) != nil || !receipt.ReferenceOnly || receipt.Manifest.Version != 2 || !faceSHA.MatchString(receipt.Manifest.SHA) {
			write(videoStatus{State: "FAILED", Stage: "Invalid reference analysis receipt"})
			return
		}
		write(videoStatus{State: "SUCCEEDED", Stage: "Reference analysis ready", Result: result})
		return
	}
	if manifest.Body.TranscriptOnly {
		var receipt struct {
			TranscriptOnly bool            `json:"transcriptOnly"`
			Creative       json.RawMessage `json:"creative"`
		}
		if err != nil || len(result) > 2<<20 || json.Unmarshal(result, &receipt) != nil || !receipt.TranscriptOnly || len(receipt.Creative) == 0 || receipt.Creative[0] != '{' {
			write(videoStatus{State: "FAILED", Stage: "Invalid transcript receipt"})
			return
		}
		write(videoStatus{State: "SUCCEEDED", Stage: "Transcript ready; no MP4 published", Result: result})
		_ = os.RemoveAll(filepath.Join(dir, "work"))
		return
	}
	var receipt struct {
		SHA              string `json:"sha"`
		Size             int64  `json:"size"`
		DepthPreviewOnly bool   `json:"depthPreviewOnly"`
	}
	if err != nil || len(result) > 2<<20 || json.Unmarshal(result, &receipt) != nil || !faceSHA.MatchString(receipt.SHA) || receipt.Size <= 0 || receipt.Size > 200<<20 {
		write(videoStatus{State: "FAILED", Stage: "Invalid output receipt"})
		return
	}
	src := filepath.Join(dir, "result.mp4")
	hash, size, err := videoHash(src)
	if err != nil || hash != receipt.SHA || size != receipt.Size {
		write(videoStatus{State: "FAILED", Stage: "Output integrity check failed"})
		return
	}
	if manifest.Body.DepthPreviewOnly != receipt.DepthPreviewOnly {
		write(videoStatus{State: "FAILED", Stage: "Unexpected depth preview receipt"})
		return
	}
	if receipt.DepthPreviewOnly {
		if size > 64<<20 {
			write(videoStatus{State: "FAILED", Stage: "Depth preview exceeds size limit"})
			return
		}
		// Return the private job artifact via the signed stream path; never index a mask as a finished video.
		name := videoPrivate + "/jobs/" + job + "/result.mp4"
		write(videoStatus{State: "SUCCEEDED", Stage: "Validated private matte ready for transfer", Result: result, Name: name})
		_ = os.RemoveAll(filepath.Join(dir, "work"))
		return
	}
	name := "ugc-" + job + ".mp4"
	dest := filepath.Join(root, name)
	// Never replace a user's existing file.
	if err := os.Link(src, dest); err != nil {
		write(videoStatus{State: "FAILED", Stage: "Could not publish indexed result", Error: fmt.Sprintf("Publishing failed: %v", err)})
		return
	}
	write(videoStatus{State: "SUCCEEDED", Stage: "Validated output ready for transfer", Result: result, Name: name})
	// The only removed directory is this job's private scratch, never source or published media.
	_ = os.RemoveAll(filepath.Join(dir, "work"))
}

