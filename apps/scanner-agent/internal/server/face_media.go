package server

import (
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
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/creatoros/scanner-agent/internal/client"
)

// This endpoint accepts a signed, typed recipe, never executable names, arbitrary FFmpeg
// arguments, URLs, or an ungranted destination. Existing signed file links cannot authorize it.
type faceRequest struct {
	Action     string `json:"action"`
	Job        string `json:"job"`
	Root       string `json:"root"`
	SourceRoot string `json:"sourceRoot,omitempty"`
	DestRoot string `json:"destRoot,omitempty"`
	SourcePath string `json:"sourcePath,omitempty"`
	SHA        string `json:"sha,omitempty"`
	Index      int    `json:"index,omitempty"`
	Start      int    `json:"start,omitempty"`
	Count      int    `json:"count,omitempty"`
	Padded     int    `json:"padded,omitempty"`
	FPS        string `json:"fps,omitempty"`
	Rate       float64 `json:"rate,omitempty"`
	Audio      bool   `json:"audio,omitempty"`
	Width      int    `json:"width,omitempty"`
	Height     int    `json:"height,omitempty"`
	RawWidth   int    `json:"rawWidth,omitempty"`
	RawHeight  int    `json:"rawHeight,omitempty"`
	CRF        int    `json:"crf,omitempty"`
	Parts      int    `json:"parts,omitempty"`
	Color      []string `json:"color,omitempty"`
}

var faceMediaLock sync.Mutex

var faceUUID = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)
var faceSHA = regexp.MustCompile(`^[a-f0-9]{64}$`)
var faceFPS = regexp.MustCompile(`^[1-9][0-9]{0,6}/[1-9][0-9]{0,6}$`)
var faceColor = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,40}$`)

func (s *Server) faceRoot(id string) (string, error) {
	for _, root := range s.P.Roots() {
		if root.RootID == id && root.State == "ACTIVE" {
			real, err := filepath.EvalSymlinks(root.DisplayPath)
			if err != nil {
				return "", err
			}
			return filepath.Abs(real)
		}
	}
	return "", errors.New("face media root is not granted or active")
}

func (s *Server) faceRead(rootID, file string) (string, error) {
	root, err := s.faceRoot(rootID)
	if err != nil {
		return "", err
	}
	real, err := filepath.EvalSymlinks(file)
	if err != nil {
		return "", err
	}
	real, err = filepath.Abs(real)
	if err != nil || !InsideRoot(root, real) || root == real {
		return "", errors.New("face media path is outside its root")
	}
	info, err := os.Stat(real)
	if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxUploadBytes {
		return "", errors.New("invalid face media file")
	}
	return real, nil
}

func faceHash(file string) (string, int64, error) {
	f, err := os.Open(file)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(f, maxUploadBytes+1))
	if err != nil || n <= 0 || n > maxUploadBytes {
		return "", 0, errors.New("invalid face media size")
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

func faceCommand(ctx context.Context, args ...string) error {
	// No shell. Only fixed recipes in this file may invoke FFmpeg.
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		if len(out) > 800 {
			out = out[len(out)-800:]
		}
		return fmt.Errorf("local FFmpeg failed: %s", string(out))
	}
	return nil
}

func faceValidate(ctx context.Context, file string, frames, width, height int, fps string) error {
	cmd := exec.CommandContext(ctx, "ffprobe", "-v", "error", "-protocol_whitelist", "file,pipe", "-select_streams", "v:0", "-count_frames", "-show_entries", "stream=width,height,nb_read_frames,avg_frame_rate", "-of", "json", file)
	data, err := cmd.Output()
	if err != nil { return errors.New("local FFprobe could not read the video") }
	var info struct {
		Streams []struct {
			Width int `json:"width"`
			Height int `json:"height"`
			Frames string `json:"nb_read_frames"`
			FPS string `json:"avg_frame_rate"`
		} `json:"streams"`
	}
	if json.Unmarshal(data, &info) != nil || len(info.Streams) != 1 { return errors.New("missing video stream") }
	v := info.Streams[0]
	n, _ := strconv.Atoi(v.Frames)
	if n != frames || v.Width != width || v.Height != height || (fps != "" && v.FPS != fps) { return errors.New("local video dimensions, frame count or cadence failed validation") }
	return nil
}

func faceColors(values []string) ([]string, error) {
	if len(values) != 4 {
		return nil, errors.New("invalid color metadata")
	}
	flags := []string{"-colorspace", "-color_range", "-color_primaries", "-color_trc"}
	var args []string
	for i, value := range values {
		if value == "" || value == "unknown" || value == "unspecified" {
			continue
		}
		if !faceColor.MatchString(value) {
			return nil, errors.New("invalid color metadata")
		}
		args = append(args, flags[i], value)
	}
	return args, nil
}

func faceAtomic(root, name string, build func(string) error) (string, error) {
	dest := filepath.Join(root, name)
	if st, err := os.Lstat(dest); err == nil && !st.Mode().IsRegular() {
		return "", errors.New("face media destination is not a regular file")
	} else if err != nil && !os.IsNotExist(err) {
		return "", err
	}
	temp, err := os.CreateTemp(root, ".kk-face-*.mp4")
	if err != nil {
		return "", err
	}
	file := temp.Name()
	temp.Close()
	defer os.Remove(file)
	if err := build(file); err != nil {
		return "", err
	}
	if _, _, err := faceHash(file); err != nil {
		return "", err
	}
	// Replace only job-private scratch after the new file passes validation.
	if st, err := os.Lstat(dest); err == nil {
		if !st.Mode().IsRegular() { return "", errors.New("invalid scratch destination") }
		if err := os.Remove(dest); err != nil { return "", err }
	} else if !os.IsNotExist(err) { return "", err }
	if err := os.Link(file, dest); err != nil {
		return "", err
	}
	return dest, nil
}

func (s *Server) faceMedia(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		fail(w, http.StatusMethodNotAllowed, "method not allowed")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 16<<10))
	if err != nil {
		fail(w, http.StatusBadRequest, "invalid face media request")
		return
	}
	exp, err := strconv.ParseInt(r.URL.Query().Get("exp"), 10, 64)
	digest := sha256.Sum256(body)
	key := s.P.SigningKey()
	if err != nil || key == "" || exp < s.now().Unix() || exp > s.now().Unix()+300 ||
		!hmac.Equal([]byte(client.SignFetch(key, "face-media-v1", hex.EncodeToString(digest[:]), exp)), []byte(r.URL.Query().Get("sig"))) {
		fail(w, http.StatusForbidden, "invalid face media signature")
		return
	}
	var p faceRequest
	if json.Unmarshal(body, &p) != nil || !faceUUID.MatchString(p.Job) || p.Index < 0 || p.Index > 10000 {
		fail(w, http.StatusBadRequest, "invalid face media recipe")
		return
	}
	// Explicit local opt-in: only the operator-configured ComfyUI input root may be used for job scratch.
	root, err := s.faceRoot(p.Root)
	if err != nil || os.Getenv("KEMOKEM_FACE_INPUT_ROOT_ID") != p.Root {
		fail(w, http.StatusForbidden, "face media input root is not configured on this agent")
		return
	}
	if !faceMediaLock.TryLock() {
		fail(w, http.StatusConflict, "another local face media operation is running")
		return
	}
	defer faceMediaLock.Unlock()
	ctx, cancel := context.WithTimeout(r.Context(), 12*time.Minute)
	defer cancel()
	prefix := "kk_face_" + p.Job + "_"
	source := filepath.Join(root, prefix+"source.mp4")
	chunk := prefix + fmt.Sprintf("chunk_%d_%d_%d_%d.mp4", p.Index, p.Start, p.Count, p.Padded)
	part := prefix + fmt.Sprintf("part_%d.mp4", p.Index)
	final := prefix + "final.mp4"
	var file string
	switch p.Action {
	case "source":
		if !faceSHA.MatchString(p.SHA) {
			err = errors.New("invalid source checksum")
			break
		}
		if _, e := os.Stat(source); e == nil {
			file, err = s.faceRead(p.Root, source)
		} else {
			var input string
			input, err = s.faceRead(p.SourceRoot, p.SourcePath)
			if err == nil {
				file, err = faceAtomic(root, prefix+"source.mp4", func(temp string) error {
					in, e := os.Open(input)
					if e != nil {
						return e
					}
					defer in.Close()
					out, e := os.OpenFile(temp, os.O_WRONLY|os.O_TRUNC, 0600)
					if e != nil {
						return e
					}
					n, e := io.Copy(out, io.LimitReader(in, maxUploadBytes+1))
					closeErr := out.Close()
					if e != nil || closeErr != nil || n > maxUploadBytes {
						return errors.New("local source copy failed")
					}
					hash, _, e := faceHash(temp)
					if e != nil || hash != p.SHA {
						return errors.New("source changed since selection")
					}
					return nil
				})
			}
		}
	case "prepare":
		if !faceSHA.MatchString(p.SHA) || p.Start < 0 || p.Start > 10800 || p.Count < 1 || p.Count > 243 || p.Padded < p.Count || p.Padded > 260 || p.Rate < 1 || p.Rate > 60 {
			err = errors.New("invalid source frame range")
			break
		}
		var verified string
		verified, err = s.faceRead(p.Root, source)
		if err != nil {
			break
		}
		h, _, e := faceHash(verified)
		if e != nil || h != p.SHA {
			err = errors.New("source checksum changed")
			break
		}
		colors, e := faceColors(p.Color)
		if e != nil {
			err = e
			break
		}
		// Reuse an existing valid file only for the whole, already compatible source. The caller
		// selects this path only after checking frame count, cadence and audio.
		if p.Start == 0 && p.Parts == p.Count && p.Count == p.Padded && p.Rate == 24 && p.Audio {
			if e := faceValidate(ctx, verified, p.Count, p.Width, p.Height, "24/1"); e != nil { err = e; break }
			file = verified
			break
		}
		file, err = faceAtomic(root, chunk, func(temp string) error {
			duration := float64(p.Padded)/24
			args := []string{"-v", "error", "-y", "-protocol_whitelist", "file,pipe", "-i", verified}
			if p.Audio {
				args = append(args, "-ss", fmt.Sprint(float64(p.Start)/p.Rate), "-protocol_whitelist", "file,pipe", "-i", verified, "-map", "0:v:0", "-map", "1:a:0", "-af", fmt.Sprintf("atrim=duration=%.9f,asetpts=PTS-STARTPTS,atempo=%.9f,apad,atrim=duration=%.9f", float64(p.Count)/p.Rate, 24/p.Rate, duration))
			} else {
				args = append(args, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-map", "0:v:0", "-map", "1:a:0")
			}
			filter := fmt.Sprintf("trim=start_frame=%d:end_frame=%d,setpts=N/(24*TB),fps=24,tpad=stop_mode=clone:stop=%d", p.Start, p.Start+p.Count, p.Padded-p.Count)
			args = append(args, "-vf", filter, "-r", "24", "-frames:v", strconv.Itoa(p.Padded), "-t", fmt.Sprint(duration), "-c:v", "libx264", "-preset", "fast", "-crf", "0", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k")
			if e := faceCommand(ctx, append(append(args, colors...), temp)...); e != nil { return e }
			return faceValidate(ctx, temp, p.Padded, p.Width, p.Height, "24/1")
		})
	case "part":
		if !faceFPS.MatchString(p.FPS) || p.Start < 0 || p.Start > 260 || p.Count < 1 || p.Count > 243 || p.Width < 2 || p.Width > 8192 || p.Height < 2 || p.Height > 8192 || p.Width%2 != 0 || p.Height%2 != 0 {
			err = errors.New("invalid part recipe")
			break
		}
		// The output root is separately configured by the operator. A bypass may read only this job's staged input.
		if p.SourceRoot != os.Getenv("KEMOKEM_FACE_OUTPUT_ROOT_ID") && !(p.SourceRoot == p.Root && strings.HasPrefix(filepath.Base(p.SourcePath), prefix)) {
			err = errors.New("invalid source root for refined part")
			break
		}
		var raw string
		raw, err = s.faceRead(p.SourceRoot, p.SourcePath)
		if err != nil {
			break
		}
		if e := faceValidate(ctx, raw, p.Padded, p.RawWidth, p.RawHeight, "24/1"); e != nil { err = e; break }
		colors, e := faceColors(p.Color)
		if e != nil {
			err = e
			break
		}
		file, err = faceAtomic(root, part, func(temp string) error {
			filter := fmt.Sprintf("trim=start_frame=%d:end_frame=%d,settb=expr=1/(%s),setpts=N,scale=%d:%d:flags=lanczos,setsar=1", p.Start, p.Start+p.Count, p.FPS, p.Width, p.Height)
			args := []string{"-v", "error", "-y", "-protocol_whitelist", "file,pipe", "-i", raw, "-an", "-vf", filter, "-r", p.FPS, "-frames:v", strconv.Itoa(p.Count), "-c:v", "libx264", "-preset", "fast", "-crf", "0", "-pix_fmt", "yuv420p"}
			if e := faceCommand(ctx, append(append(args, colors...), temp)...); e != nil { return e }
			return faceValidate(ctx, temp, p.Count, p.Width, p.Height, p.FPS)
		})
	case "assemble":
		if !faceSHA.MatchString(p.SHA) || !faceFPS.MatchString(p.FPS) || p.Parts < 1 || p.Parts > 10000 || (p.CRF != 14 && p.CRF != 16 && p.CRF != 18 && p.CRF != 20) {
			err = errors.New("invalid assembly recipe")
			break
		}
		original, e := s.faceRead(p.Root, source)
		if e != nil {
			err = e
			break
		}
		h, _, e := faceHash(original)
		if e != nil || h != p.SHA {
			err = errors.New("source checksum changed")
			break
		}
		colors, e := faceColors(p.Color)
		if e != nil {
			err = e
			break
		}
		file, err = faceAtomic(root, final, func(temp string) error {
			manifest, e := os.CreateTemp(root, ".kk-face-*.txt")
			if e != nil {
				return e
			}
			defer os.Remove(manifest.Name())
			for i := 0; i < p.Parts; i++ {
				name := prefix + fmt.Sprintf("part_%d.mp4", i)
				if _, e := s.faceRead(p.Root, filepath.Join(root, name)); e != nil {
					manifest.Close()
					return e
				}
				if _, e := fmt.Fprintf(manifest, "file '%s'\n", name); e != nil {
					manifest.Close()
					return e
				}
			}
			if e := manifest.Close(); e != nil {
				return e
			}
			args := []string{"-v", "error", "-y", "-protocol_whitelist", "file,pipe", "-f", "concat", "-safe", "1", "-i", manifest.Name(), "-protocol_whitelist", "file,pipe", "-i", original, "-map", "0:v:0", "-map", "1:a?", "-vf", "settb=expr=1/("+p.FPS+"),setpts=N", "-r", p.FPS, "-c:v", "libx264", "-preset", "medium", "-crf", strconv.Itoa(p.CRF), "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart"}
			return faceCommand(ctx, append(append(args, colors...), temp)...)
		})
	case "publish":
		if !faceSHA.MatchString(p.SHA) {
			err = errors.New("invalid publish checksum")
			break
		}
		var original, destRoot string
		original, err = s.faceRead(p.Root, filepath.Join(root, final))
		if err != nil {
			break
		}
		destRoot, err = s.faceRoot(p.DestRoot)
		if err != nil {
			break
		}
		h, _, e := faceHash(original)
		if e != nil || h != p.SHA {
			err = errors.New("verified final checksum changed")
			break
		}
		// Copy bytes, never rename the source or overwrite an unrelated file. The destination name
		// is generated from the authenticated job, not supplied as an arbitrary path.
		name := "refined-"+p.Job+".mp4"
		dest := filepath.Join(destRoot, name)
		if _, e := os.Lstat(dest); e == nil {
			file, err = s.faceRead(p.DestRoot, dest)
			break
		} else if !os.IsNotExist(e) {
			err = e
			break
		}
		temp, e := os.CreateTemp(destRoot, ".kk-face-publish-*.mp4")
		if e != nil {
			err = e
			break
		}
		defer os.Remove(temp.Name())
		in, e := os.Open(original)
		if e != nil {
			temp.Close()
			err = e
			break
		}
		_, e = io.Copy(temp, io.LimitReader(in, maxUploadBytes+1))
		in.Close()
		closeErr := temp.Close()
		h, _, hashErr := faceHash(temp.Name())
		if e != nil || closeErr != nil || hashErr != nil || h != p.SHA {
			err = errors.New("verified final copy failed")
			break
		}
		if e := os.Link(temp.Name(), dest); e != nil {
			err = e
			break
		}
		file = dest
	case "inspect":
		// Only job-private scratch can be inspected with this operation.
		if !strings.HasPrefix(filepath.Base(p.SourcePath), prefix) {
			err = errors.New("invalid scratch filename")
			break
		}
		file, err = s.faceRead(p.Root, p.SourcePath)
	case "cleanup":
		entries, e := os.ReadDir(root)
		if e != nil {
			err = e
			break
		}
		for _, entry := range entries {
			if strings.HasPrefix(entry.Name(), prefix) && strings.HasSuffix(entry.Name(), ".mp4") && !entry.IsDir() && entry.Type().IsRegular() {
				if e := os.Remove(filepath.Join(root, entry.Name())); e != nil {
					err = e
					break
				}
			}
		}
		if err == nil {
			w.Header().Set("content-type", "application/json")
			json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			return
		}
	default:
		err = errors.New("unknown face media action")
	}
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	hash, size, err := faceHash(file)
	if err != nil || ((p.Action == "source" || p.Action == "publish") && hash != p.SHA) {
		fail(w, http.StatusConflict, "face media checksum verification failed")
		return
	}
	w.Header().Set("content-type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"ok": true, "name": filepath.Base(file), "sha256": hash, "size": size})
}
