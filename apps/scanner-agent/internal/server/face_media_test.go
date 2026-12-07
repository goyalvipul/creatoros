package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/creatoros/scanner-agent/internal/client"
)

func TestFaceMediaSourceChecksAndCleanup(t *testing.T) {
	ts, root, now := setup(t)
	t.Setenv("KEMOKEM_FACE_INPUT_ROOT_ID", rid)
	job := "44444444-4444-4444-8444-444444444444"
	sum := sha256.Sum256([]byte("0123456789"))
	hash := hex.EncodeToString(sum[:])
	send := func(p faceRequest, signed bool) *http.Response {
		body, err := json.Marshal(p)
		if err != nil { t.Fatal(err) }
		h := sha256.Sum256(body)
		exp := now.Unix()+60
		sig := "invalid"
		if signed { sig = client.SignFetch("device-key", "face-media-v1", hex.EncodeToString(h[:]), exp) }
		q := url.Values{"exp": {strconv.FormatInt(exp,10)}, "sig": {sig}}
		res, err := http.Post(ts.URL+"/v1/face-media?"+q.Encode(), "application/json", bytes.NewReader(body))
		if err != nil { t.Fatal(err) }
		t.Cleanup(func(){res.Body.Close()})
		return res
	}
	p := faceRequest{Action:"source",Job:job,Root:rid,SourceRoot:rid,SourcePath:filepath.Join(root,"clip.mp4"),SHA:hash}
	if res := send(p,false); res.StatusCode != http.StatusForbidden { t.Fatalf("unsigned local operation accepted: %d",res.StatusCode) }
	if res := send(p,true); res.StatusCode != http.StatusOK { b,_ := io.ReadAll(res.Body); t.Fatalf("local stage failed: %d %s",res.StatusCode,b) }
	if res := send(p,true); res.StatusCode != http.StatusOK { t.Fatalf("verified local source reuse failed: %d",res.StatusCode) }
	p.SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	if res := send(p,true); res.StatusCode == http.StatusOK { t.Fatal("accepted a different source checksum") }
	if res := send(faceRequest{Action:"cleanup",Job:job,Root:rid},true); res.StatusCode != http.StatusOK { t.Fatalf("cleanup failed: %d",res.StatusCode) }
	if got,err:=os.ReadFile(filepath.Join(root,"clip.mp4")); err!=nil || string(got)!="0123456789" { t.Fatal("original source was changed") }
	if _,err:=os.Stat(filepath.Join(root,"kk_face_"+job+"_source.mp4")); !os.IsNotExist(err) { t.Fatal("job scratch not removed") }
}
