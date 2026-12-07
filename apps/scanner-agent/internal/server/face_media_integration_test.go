package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/creatoros/scanner-agent/internal/client"
	"github.com/creatoros/scanner-agent/internal/protocol"
)

func facePost(t *testing.T, ts *httptest.Server, p faceRequest, now time.Time, key string) (int, map[string]any, string) {
	t.Helper()
	b, err := json.Marshal(p)
	if err != nil { t.Fatal(err) }
	h := sha256.Sum256(b)
	exp := now.Add(time.Minute).Unix()
	q := url.Values{"exp": {strconv.FormatInt(exp,10)}, "sig": {client.SignFetch(key,"face-media-v1",hex.EncodeToString(h[:]),exp)}}
	res,err := http.Post(ts.URL+"/v1/face-media?"+q.Encode(),"application/json",bytes.NewReader(b))
	if err != nil { t.Fatal(err) }
	defer res.Body.Close()
	body,err := io.ReadAll(res.Body)
	if err != nil { t.Fatal(err) }
	var data map[string]any
	_ = json.Unmarshal(body,&data)
	return res.StatusCode,data,string(body)
}
func faceOK(t *testing.T, ts *httptest.Server, p faceRequest, now time.Time) map[string]any {
	t.Helper()
	code,data,body := facePost(t,ts,p,now,"device-key")
	if code != http.StatusOK || data["ok"] != true { t.Fatalf("%s: %d %s",p.Action,code,body) }
	return data
}
func runMediaTool(t *testing.T, binary string, args ...string) string {
	t.Helper()
	out,err := exec.Command(binary,args...).CombinedOutput()
	if err != nil { t.Fatalf("%s: %v %s",binary,err,out) }
	return string(out)
}
func mediaHash(t *testing.T, name string) string {
	t.Helper()
	f,err := os.Open(name); if err != nil { t.Fatal(err) }; defer f.Close()
	h:=sha256.New(); if _,err=io.Copy(h,f);err!=nil { t.Fatal(err) };return hex.EncodeToString(h.Sum(nil))
}
func TestFaceMediaRealVideo(t *testing.T) {
	if _,err:=exec.LookPath("ffmpeg");err!=nil { t.Skip("ffmpeg not installed") }
	if _,err:=exec.LookPath("ffprobe");err!=nil { t.Skip("ffprobe not installed") }
	now:=time.Now()
	input,output,library:=t.TempDir(),t.TempDir(),t.TempDir()
	const outID="55555555-5555-4555-8555-555555555555"
	const libID="66666666-6666-4666-8666-666666666666"
	t.Setenv("KEMOKEM_FACE_INPUT_ROOT_ID",rid)
	t.Setenv("KEMOKEM_FACE_OUTPUT_ROOT_ID",outID)
	s:= &Server{P:prov{roots:[]protocol.RootConfig{{RootID:rid,DisplayPath:input,State:"ACTIVE"},{RootID:outID,DisplayPath:output,State:"ACTIVE"},{RootID:libID,DisplayPath:library,State:"ACTIVE"}},key:"device-key"},Now:func()time.Time{return now}}
	ts:=httptest.NewServer(s.Handler());defer ts.Close()
	for i,wh:=range [][2]int{{160,96},{96,160}} {
		job:=fmt.Sprintf("77777777-7777-4777-8777-%012d",i)
		src:=filepath.Join(library,fmt.Sprintf("original-%d.mp4",i))
		runMediaTool(t,"ffmpeg","-v","error","-y","-f","lavfi","-i",fmt.Sprintf("testsrc2=size=%dx%d:rate=24",wh[0],wh[1]),"-f","lavfi","-i","sine=frequency=440:sample_rate=48000","-t","1","-c:v","libx264","-threads","2","-pix_fmt","yuv420p","-c:a","aac",src)
		hash:=mediaHash(t,src)
		base:=faceRequest{Job:job,Root:rid,Color:[]string{"","","",""}}
		p:=base;p.Action="source";p.SourceRoot=libID;p.SourcePath=src;p.SHA=hash
		faceOK(t,ts,p,now)
		p=base;p.Action="prepare";p.SHA=hash;p.Count=24;p.Padded=39;p.Parts=24;p.Rate=24;p.Audio=true;p.Reuse=true;p.Width=wh[0];p.Height=wh[1]
		result:=faceOK(t,ts,p,now);name:=result["name"].(string)
		if !strings.Contains(name,"chunk_0_0_24_39") {t.Fatal("expected padded chunk")}
		// Simulate a completed ComfyUI output without running an AI model.
		if err:=os.MkdirAll(filepath.Join(output,"face-refine"),0700);err!=nil{t.Fatal(err)}
		render:=filepath.Join(output,"face-refine",job+"_0_00001.mp4")
		raw,err:=os.ReadFile(filepath.Join(input,name));if err!=nil{t.Fatal(err)}
		if err=os.WriteFile(render,raw,0600);err!=nil{t.Fatal(err)}
		p=base;p.Action="part";p.SourceRoot=outID;p.SourcePath=render;p.Count=24;p.Padded=39;p.RawWidth=wh[0];p.RawHeight=wh[1];p.Width=wh[0];p.Height=wh[1];p.FPS="24/1"
		faceOK(t,ts,p,now)
		p=base;p.Action="assemble";p.SHA=hash;p.Parts=1;p.CRF=16;p.FPS="24/1"
		final:=faceOK(t,ts,p,now);finalPath:=filepath.Join(input,final["name"].(string))
		if err:=s.faceValidate(t.Context(),finalPath,24,wh[0],wh[1],"24/1");err!=nil{t.Fatal(err)}
		audioHash:=func(file string)string{return runMediaTool(t,"ffmpeg","-v","error","-i",file,"-map","0:a","-c:a","copy","-f","streamhash","-hash","sha256","-")}
		if audioHash(src)!=audioHash(finalPath){t.Fatal("original audio packets changed")}
		p=base;p.Action="publish";p.SHA=mediaHash(t,finalPath);p.DestRoot=libID
		saved:=faceOK(t,ts,p,now)
		dest:=filepath.Join(library,saved["name"].(string))
		if mediaHash(t,dest)!=p.SHA{t.Fatal("published file changed")}
		faceOK(t,ts,p,now) // deterministic idempotent save
		p=base;p.Action="cleanup";faceOK(t,ts,p,now)
		if mediaHash(t,src)!=hash{t.Fatal("original changed")}
		if _,err:=os.Stat(dest);err!=nil{t.Fatal("published file deleted")}
	}
}

func TestFaceMediaRootEscape(t *testing.T) {
	ts,root,now:=setup(t);t.Setenv("KEMOKEM_FACE_INPUT_ROOT_ID",rid)
	outside:=filepath.Join(t.TempDir(),"outside.mp4")
	if err:=os.WriteFile(outside,[]byte("outside"),0600);err!=nil{t.Fatal(err)}
	p:=faceRequest{Action:"source",Root:rid,SourceRoot:rid,SourcePath:outside,Job:"88888888-8888-4888-8888-888888888888",SHA:mediaHash(t,outside)}
	if code,_,_:=facePost(t,ts,p,now,"device-key");code==200{t.Fatal("accepted outside path")}
	link:=filepath.Join(root,"escape.mp4")
	if err:=os.Symlink(outside,link);err==nil{
		p.SourcePath=link
		if code,_,_:=facePost(t,ts,p,now,"device-key");code==200{t.Fatal("accepted escaping symlink")}
	} else { t.Logf("symlink creation unavailable on this runner: %v",err) }
}

func TestFaceCrossAgentLargeTransfer(t *testing.T) {
	from,root,now:=setup(t)
	to,target,_:=setup(t)
	name:="large-original.mp4"
	src:=filepath.Join(root,name)
	// Transport fixture, intentionally not decoded: 52 MiB exercises the old Library size ceiling.
	file,err:=os.Create(src);if err!=nil{t.Fatal(err)}
	block:=bytes.Repeat([]byte("kemokem!"),128*1024)
	for i:=0;i<52;i++{if _,err=file.Write(block);err!=nil{t.Fatal(err)}}
	file.Close()
	h:=mediaHash(t,src)
	res:=get(t,from,src,"device-key",now.Add(time.Minute).Unix(),"")
	if res.StatusCode!=200{t.Fatalf("source stream %d",res.StatusCode)}
	dest:=filepath.Join(target,name)
	exp:=now.Add(time.Minute).Unix()
	q:=url.Values{"root":{rid},"path":{dest},"exp":{strconv.FormatInt(exp,10)},"sig":{client.SignFetch("device-key",rid,dest,exp)}}
	req,err:=http.NewRequest("POST",to.URL+"/v1/upload?"+q.Encode(),res.Body);if err!=nil{t.Fatal(err)}
	req.ContentLength=52*1024*1024
	saved,err:=http.DefaultClient.Do(req);if err!=nil{t.Fatal(err)}
	defer saved.Body.Close()
	if saved.StatusCode!=200{b,_:=io.ReadAll(saved.Body);t.Fatalf("large upload %d %s",saved.StatusCode,b)}
	if mediaHash(t,dest)!=h{t.Fatal("cross-agent transfer changed bytes")}
}
