package agent

import (
	"bytes"
	"context"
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
	"regexp"
	"strconv"
	"strings"
	"time"
)

const voiceStudioBase = "http://127.0.0.1:3900"
const voiceStudioMaxAudio = 16 * 1024 * 1024
const voiceStudioMinFree = 8192

var voiceIDPattern = regexp.MustCompile("^[A-Za-z0-9_-]{1,80}$")
var voiceLocalHTTP = &http.Client{
	Transport: &http.Transport{Proxy: nil},
	CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

type voiceProfile struct {
	ID string `json:"id"`
	Name string `json:"name"`
	Kind string `json:"kind"`
	Locked bool `json:"locked"`
	Revision string `json:"revision"`
}

type voiceReport struct {
	Operation string `json:"operation"`
	Available bool `json:"available"`
	Blocked bool `json:"blocked"`
	Resident bool `json:"resident"`
	FreeMiB *int `json:"freeMiB"`
	Profiles []voiceProfile `json:"profiles"`
	VoiceDesign bool `json:"voiceDesign"`
	DesignProtocol int `json:"designProtocol"`
	DesignStatus string `json:"designStatus"`
	VoiceStudioVersion string `json:"voiceStudioVersion,omitempty"`
}

type voiceJob struct {
	ID string `json:"id"`
	ClaimToken string `json:"claimToken"`
	Text string `json:"text"`
	Mode string `json:"mode"`
	VoiceDescription string `json:"voiceDescription"`
	ProfileID string `json:"profileId"`
	ProfileRevision string `json:"profileRevision"`
	Speed float64 `json:"speed"`
}

type voiceResult struct {
	Operation string `json:"operation"`
	ID string `json:"id"`
	ClaimToken string `json:"claimToken"`
	Outcome string `json:"outcome"`
	BeforeMiB *int `json:"beforeMiB,omitempty"`
	AfterMiB *int `json:"afterMiB,omitempty"`
	Unloaded bool `json:"unloaded"`
	Audio []byte `json:"base64,omitempty"`
	Error string `json:"error,omitempty"`
}

func voiceRequest(ctx context.Context, method, path string, payload any, timeout time.Duration, limit int64) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	var body []byte
	var err error
	if payload != nil {
		body, err = json.Marshal(payload)
		if err != nil {
			return nil, err
		}
	}
	req, err := http.NewRequestWithContext(ctx, method, voiceStudioBase+path, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := voiceLocalHTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("VoiceStudio returned HTTP %d", res.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(raw)) > limit {
		return nil, errors.New("VoiceStudio response exceeds limit")
	}
	return raw, nil
}

func voiceJSON(ctx context.Context, method, path string, out any) error {
	b, err := voiceRequest(ctx, method, path, nil, 15*time.Second, 2*1024*1024)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, out)
}

func voiceFreeMiB(ctx context.Context) (int, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	raw, err := exec.CommandContext(ctx, "nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits").Output()
	if err != nil {
		return 0, err
	}
	parts := strings.Fields(string(raw))
	if len(parts) != 1 {
		return 0, errors.New("exactly one NVIDIA GPU required")
	}
	return strconv.Atoi(parts[0])
}

func voiceResident(ctx context.Context) (bool, error) {
	var body struct {
		Models []json.RawMessage `json:"models"`
	}
	if err := voiceJSON(ctx, http.MethodGet, "/model/loaded", &body); err != nil {
		return true, err
	}
	if body.Models == nil {
		return true, errors.New("invalid model list")
	}
	return len(body.Models) > 0, nil
}

func voiceProfiles(ctx context.Context) ([]voiceProfile, error) {
	var models struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := voiceJSON(ctx, http.MethodGet, "/v1/models", &models); err != nil {
		return nil, err
	}
	found := false
	for _, model := range models.Data {
		if model.ID == "voxcpm2" {
			found = true
		}
	}
	if !found {
		return nil, errors.New("VoxCPM2 not available")
	}
	var raw []map[string]json.RawMessage
	if err := voiceJSON(ctx, http.MethodGet, "/profiles", &raw); err != nil {
		return nil, err
	}
	profiles := make([]voiceProfile, 0)
	for _, p := range raw {
		var v voiceProfile
		var demo, locked int
		_ = json.Unmarshal(p["id"], &v.ID)
		_ = json.Unmarshal(p["name"], &v.Name)
		_ = json.Unmarshal(p["kind"], &v.Kind)
		_ = json.Unmarshal(p["is_demo"], &demo)
		_ = json.Unmarshal(p["is_locked"], &locked)
		if demo != 0 || !voiceIDPattern.MatchString(v.ID) || len(v.Name) == 0 || len(v.Name) > 200 ||
			(v.Kind != "design" && v.Kind != "clone") {
			continue
		}
		v.Locked = locked != 0
		identity := make(map[string]json.RawMessage)
		for _, key := range []string{"id", "name", "kind", "seed", "instruct", "language", "ref_audio_path", "ref_text", "locked_audio_path", "is_locked", "vd_states", "design_recipe"} {
			if value, ok := p[key]; ok {
				identity[key] = value
			}
		}
		data, err := json.Marshal(identity)
		if err != nil {
			return nil, err
		}
		sum := sha256.Sum256(data)
		v.Revision = hex.EncodeToString(sum[:])
		profiles = append(profiles, v)
		if len(profiles) >= 500 {
			break
		}
	}
	return profiles, nil
}

// Inspect only the fixed local speech route; do not infer support from a model name.
type voiceSpeechSchema struct {
	Ref string `json:"$ref"`
	Properties map[string]json.RawMessage `json:"properties"`
	AllOf []voiceSpeechSchema `json:"allOf"`
}

type voiceOpenAPI struct {
	Info struct {
		Version string `json:"version"`
	} `json:"info"`
	Paths map[string]struct {
		Post struct {
			RequestBody struct {
				Content map[string]struct {
					Schema voiceSpeechSchema `json:"schema"`
				} `json:"content"`
			} `json:"requestBody"`
		} `json:"post"`
	} `json:"paths"`
	Components struct {
		Schemas map[string]voiceSpeechSchema `json:"schemas"`
	} `json:"components"`
}

// Require the explicit VoxCPM2 description field, not generic style instructions.
// Resolve local references and allOf wrappers only; never follow external URLs.
func voiceHasDescription(schema voiceSpeechSchema, schemas map[string]voiceSpeechSchema, depth int) bool {
	if depth > 8 {
		return false
	}
	if _, ok := schema.Properties["description"]; ok {
		return true
	}
	const prefix = "#/components/schemas/"
	if strings.HasPrefix(schema.Ref, prefix) {
		if target, ok := schemas[strings.TrimPrefix(schema.Ref, prefix)]; ok && voiceHasDescription(target, schemas, depth+1) {
			return true
		}
	}
	for _, part := range schema.AllOf {
		if voiceHasDescription(part, schemas, depth+1) {
			return true
		}
	}
	return false
}

func voiceDesignCompatibility(ctx context.Context) (string, string) {
	var spec voiceOpenAPI
	if err := voiceJSON(ctx, http.MethodGet, "/openapi.json", &spec); err != nil {
		return "schema_unavailable", ""
	}
	version := strings.TrimSpace(spec.Info.Version)
	if len(version) > 100 {
		version = ""
	}
	route, ok := spec.Paths["/v1/audio/speech"]
	if !ok {
		return "speech_route_missing", version
	}
	body, ok := route.Post.RequestBody.Content["application/json"]
	if !ok {
		return "speech_route_missing", version
	}
	if !voiceHasDescription(body.Schema, spec.Components.Schemas, 0) {
		return "description_missing", version
	}
	return "compatible", version
}

// Explicitly use the reserved default alias with a description and no reference
// audio. Never retry via a saved profile, generic instructions or bare speech.
func voiceSpeechPayload(job voiceJob) map[string]any {
	payload := map[string]any{"model": "voxcpm2", "voice": job.ProfileID, "input": job.Text, "response_format": "wav", "speed": job.Speed}
	if job.Mode == "design" {
		payload["voice"] = "default"
		payload["description"] = strings.TrimSpace(job.VoiceDescription)
	}
	return payload
}

func voiceDiscover(ctx context.Context, blocked bool) voiceReport {
	r := voiceReport{Operation: "voicestudio.poll", Blocked: blocked, Resident: true, Profiles: []voiceProfile{}, DesignProtocol: 2, DesignStatus: "discovery_failed"}
	r.DesignStatus, r.VoiceStudioVersion = voiceDesignCompatibility(ctx)
	profiles, err := voiceProfiles(ctx)
	if err != nil {
		if r.DesignStatus == "compatible" {
			r.DesignStatus = "discovery_failed"
		}
		return r
	}
	r.Available = true
	r.Profiles = profiles
	r.VoiceDesign = r.DesignStatus == "compatible"
	r.Resident, err = voiceResident(ctx)
	if err != nil {
		r.Resident = true
		return r
	}
	if free, err := voiceFreeMiB(ctx); err == nil && free >= 0 {
		r.FreeMiB = &free
	}
	return r
}

func voiceReady(r voiceReport) bool {
	return r.Available && !r.Blocked && !r.Resident && r.FreeMiB != nil && *r.FreeMiB >= voiceStudioMinFree
}

func voiceCleanupOK(before, after int) bool {
	return before >= voiceStudioMinFree && after >= voiceStudioMinFree && after >= before-512
}

// A response timeout does NOT mean inference stopped. No cleanup/terminal
// acknowledgement is attempted on an ambiguous speech response.
func voiceExecute(ctx context.Context, job voiceJob) voiceResult {
	r := voiceResult{Operation: "voicestudio.result", ID: job.ID, ClaimToken: job.ClaimToken, Outcome: "not_started"}
	report := voiceDiscover(ctx, false)
	if !voiceReady(report) {
		r.Error = "GPU or VoiceStudio changed before dispatch; no synthesis started."
		return r
	}
	found := false
	for _, p := range report.Profiles {
		if p.ID == job.ProfileID && p.Revision == job.ProfileRevision {
			found = true
		}
	}
	if job.Mode == "design" {
		found = report.VoiceDesign && report.DesignProtocol == 2 && job.ProfileID == "" && job.ProfileRevision == "" &&
			len(strings.TrimSpace(job.VoiceDescription)) > 0
	} else if job.Mode != "" && job.Mode != "saved" {
		found = false
	}
	if !found || len(strings.TrimSpace(job.Text)) == 0 || len([]rune(job.Text)) > 4000 || job.Speed < .75 || job.Speed > 1.25 {
		r.Error = "Voice profile or script changed before dispatch; no synthesis started."
		return r
	}
	r.BeforeMiB = report.FreeMiB
	r.Outcome = "blocked"
	payload := voiceSpeechPayload(job)
	audio, err := voiceRequest(ctx, http.MethodPost, "/v1/audio/speech", payload, 10*time.Minute, voiceStudioMaxAudio)
	if err != nil {
		r.Error = "Speech request failed or completion is uncertain. GPU reservation retained."
		return r
	}
	// Only a complete response permits unloading. Verify both VoiceStudio's
	// model list and real NVIDIA memory. Never trust sidecar vram_mb.
	var unloaded struct {
		Success bool `json:"success"`
	}
	if err := voiceJSON(ctx, http.MethodPost, "/model/unload/sidecars", &unloaded); err != nil || !unloaded.Success {
		r.Error = "VoiceStudio model unload could not be confirmed."
		return r
	}
	r.Unloaded = true
	for i := 0; i < 10; i++ {
		resident, err := voiceResident(ctx)
		after, gpuErr := voiceFreeMiB(ctx)
		if gpuErr == nil {
			r.AfterMiB = &after
		}
		if err == nil && !resident && gpuErr == nil && voiceCleanupOK(*r.BeforeMiB, after) {
			if len(audio) < 44 || string(audio[:4]) != "RIFF" || string(audio[8:12]) != "WAVE" {
				r.Outcome = "clean_failure"
				r.Error = "VoiceStudio returned invalid WAV data."
			} else {
				r.Outcome = "completed"
				r.Audio = audio
			}
			return r
		}
		if !sleepCtx(ctx, time.Second) {
			break
		}
	}
	r.Error = "VoiceStudio model or GPU memory release was not verified."
	return r
}

func voiceWriteAtomic(path string, data []byte) error {
	tmp := path + ".partial"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0600)
	if err != nil {
		return err
	}
	if _, err = f.Write(data); err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (a *Agent) voiceStudioLoop(ctx context.Context) {
	dir := filepath.Join(a.Dir, "voicestudio")
	if err := os.MkdirAll(dir, 0700); err != nil {
		a.Log.Warn("VoiceStudio spool unavailable")
		return
	}
	marker := filepath.Join(dir, "inflight.json")
	resultPath := filepath.Join(dir, "result.json")
	for ctx.Err() == nil {
		if !a.authBad.Load() {
			a.voiceStudioTick(ctx, marker, resultPath)
		}
		if !sleepCtx(ctx, 10*time.Second) {
			return
		}
	}
}

func (a *Agent) voiceStudioTick(ctx context.Context, marker, resultPath string) {
	// Replay only the exact completed result; never replay synthesis.
	if raw, err := os.ReadFile(resultPath); err == nil {
		if len(raw) > (voiceStudioMaxAudio/3+1)*4+8192 {
			return
		}
		var result voiceResult
		if json.Unmarshal(raw, &result) != nil {
			return
		}
		var ack struct {
			Acknowledged bool `json:"acknowledged"`
		}
		if err := a.cl.PostRaw(ctx, "/agents/voicestudio/result", raw, &ack); err != nil {
			a.noteErr(err)
			return
		}
		if !ack.Acknowledged {
			return
		}
		// Remove marker first after terminal acknowledgement; if deletion of
		// the result fails it is safe to replay the same result again.
		if err := os.Remove(marker); err != nil && !os.IsNotExist(err) {
			return
		}
		_ = os.Remove(resultPath)
		return
	} else if !os.IsNotExist(err) {
		return
	}
	_, markerErr := os.Stat(marker)
	blocked := !os.IsNotExist(markerErr)
	report := voiceDiscover(ctx, blocked)
	var page struct {
		Job *voiceJob `json:"job"`
	}
	if err := a.cl.PostJSON(ctx, "/agents/voicestudio/poll", report, &page); err != nil {
		a.noteErr(err)
		return
	}
	if blocked || page.Job == nil {
		return
	}
	// Persist a claim before calling the speech endpoint. A crash or lost
	// response leaves the server RUNNING and this local marker intact.
	raw, err := json.Marshal(page.Job)
	if err != nil {
		return
	}
	f, err := os.OpenFile(marker, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return
	}
	_, err = f.Write(raw)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return
	}
	result := voiceExecute(ctx, *page.Job)
	data, err := json.Marshal(result)
	if err != nil {
		return
	}
	if err := voiceWriteAtomic(resultPath, data); err != nil {
		a.Log.Warn("VoiceStudio result spool failed; GPU reservation retained")
	}
}
