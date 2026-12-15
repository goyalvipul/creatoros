'use client';
import { useEffect, useRef, useState } from 'react';
import { post, useApi } from '@/lib/api';
import { Button, Card, CardTitle, Input, Field, Select, Notice, Textarea } from '@/components/ui';
import { LibraryImage } from '@/components/library-image';
import { ProfileUpload, ProfileLibraryPicker } from '../settings/creator-production-assets';
import { filename, matchAsset, parseV2, renderReferences, type Campaign, type Shot } from './ugc-v2-model';

type Job = {id:string;status:string;durationMs?:number;error?:string};
type Voice = {id:string;name:string;revision:string};
type Worker = {id:string;label:string;available:boolean;profiles:Voice[]};
type LibraryFile = {id:string;fileName:string};
const terminal = (j?:Job) => !!j && ['SUCCEEDED','FAILED','CANCELLED'].includes(j.status);
const checks=['Correct product and creator identity','Physical handling and continuity','Natural motion, complete speech and lip sync','No unexplained silence or incorrect sound','Disclosure, captions and final playback reviewed'];
export function UgcV2Studio({brandId,brandName}:{brandId:string;brandName:string}) {
  const key='cos-ugc-v2:'+brandId;
  const [campaigns,setCampaigns]=useState<Campaign[]>([]);
  const current=useRef<Campaign[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [activeId,setActiveId]=useState('');
  const [shotId,setShotId]=useState('');
  const [busy,setBusy]=useState('');
  const lock=useRef(false);
  const [uploading,setUploading]=useState(false);
  const [error,setError]=useState('');
  const [note,setNote]=useState('');
  const [rights,setRights]=useState(false);
  const [pick,setPick]=useState('');
  const [newAsset,setNewAsset]=useState('');
  const [refChoice,setRefChoice]=useState('');
  const [preview,setPreview]=useState('');
  const [sfxAt,setSfxAt]=useState(20.8);
  const profile=useApi<{referenceFileIds:string[];productionDefaults?:{voiceStudio?:{workerId:string;profileId:string;profileRevision:string;speed:number}}}>('/ai/profile/effective',{query:{brandId},keepPreviousData:false});
  const voices=useApi<Worker[]>('/comfy/voicestudio/workers',{refreshInterval:10000});
  const speech=useApi<Job[]>('/comfy/voicestudio/creators/'+brandId+'/jobs',{refreshInterval:3000});
  const h3=useApi<{ready:boolean;workers:{id:string;label:string;enabled:boolean}[];jobs:Job[]}>('/comfy/h3',{refreshInterval:5000});
  const projects=useApi<{id:string;title:string}[]>('/projects',{query:{brandId},keepPreviousData:false});
  useEffect(()=>{
    try {const saved=JSON.parse(localStorage.getItem(key)||'[]') as Campaign[];if(!Array.isArray(saved))throw Error('Invalid drafts');current.current=saved;setCampaigns(saved);setActiveId(saved[0]?.id??'');}
    catch(e){setError(String(e));}setLoaded(true);
  },[key]);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
  function save(next:Campaign[]){localStorage.setItem(key,JSON.stringify(next));current.current=next;setCampaigns(next);}
  function get(id:string){const c=current.current.find(c=>c.id===id);if(!c)throw Error('Campaign missing');return c;}
  function patch(id:string,p:Partial<Campaign>){if (!('review' in p)) {setPreview('');p={...p,review:[]};}save(current.current.map(c=>c.id===id?{...c,...p}:c));}
  function shot(id:string,sid:string,p:Partial<Shot>){patch(id,{shots:get(id).shots.map(s=>s.id===sid?{...s,...p}:s)});}
  function asset(id:string,aid:string,fileId:string){const c=get(id);if(c.shots.some(s=>s.pending||s.job))throw Error('Create a new campaign revision before replacing assets used by submitted jobs.');patch(id,{assets:c.assets.map(a=>a.id===aid?{...a,fileId,approved:false}:a)});}
  async function run(label:string,fn:()=>Promise<void>){if(lock.current||uploading)return;lock.current=true;setBusy(label);setError('');setNote('');try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;setBusy('');}}
  async function project(id:string){
    const c=get(id);if(c.projectId)return c.projectId;
    if(c.projectPending)throw Error('Project creation outcome uncertain. Select the existing project after checking Projects.');
    patch(id,{projectPending:true});
    const p=await post<{id:string}>('/projects',{title:(c.brand+' — '+c.product+' ['+c.id+']').slice(0,200),type:'OTHER',brandId});
    patch(id,{projectId:p.id,projectPending:false});await projects.mutate();return p.id;
  }
  function voice(c:Campaign){const d=profile.data?.productionDefaults?.voiceStudio;const w=voices.data?.find(w=>w.id===(c.voiceWorker??d?.workerId));const v=w?.profiles.find(v=>v.id===(c.voiceId??d?.profileId)&&v.revision===(c.voiceRevision??d?.profileRevision));return {w,v,speed:d?.speed??1};}
  function audio(s:Shot){return speech.data?.find(j=>j.id===s.voiceJob);}
  function ready(s:Shot){const a=audio(s);return s.mode==='nat'||(a?.status==='SUCCEEDED'&&typeof a.durationMs==='number'&&a.durationMs>0&&a.durationMs<=s.durationSec*1000);}
  async function generateAudio(id:string){
    const c=get(id),{w,v,speed}=voice(c);if(!rights||!w?.available||!v)throw Error('Choose a saved voice and confirm rights.');
    const projectId=await project(id);
    for(const s of c.shots){if(s.mode==='nat'||s.voiceJob)continue;
      const requestId=s.voiceRequest??crypto.randomUUID();shot(id,s.id,{voiceRequest:requestId});
      const res=await post<{job:{id:string}}>('/comfy/audio/voicestudio',{requestId,workerId:w.id,projectId,brandId,profileId:v.id,profileRevision:v.revision,text:s.script,speed,rightsConfirmed:true});
      shot(id,s.id,{voiceJob:res.job.id});
    }await speech.mutate();setNote('Speech admitted. Check completion and measured durations.');
  }
  async function stage(worker:string,job:string){
    const res=await fetch('/api/v1/comfy/jobs/'+encodeURIComponent(job)+'/audio');if(!res.ok)throw Error('Speech download failed');
    const form=new FormData();form.append('file',await res.blob(),'ugc-'+job+'.wav');
    const up=await fetch('/api/v1/comfy/workers/'+encodeURIComponent(worker)+'/upload?kind=audio',{method:'POST',body:form,headers:{'x-requested-with':'creatoros'}});
    const data=await up.json();if(!up.ok||!data.data?.name)throw Error(data.error?.message??'Audio staging failed');return data.data.name as string;
  }
  async function render(id:string,sid:string){
    const c=get(id),s=c.shots.find(s=>s.id===sid)!;
    if(!rights||!h3.data?.ready||!c.videoWorker||!h3.data.workers.some(w=>w.id===c.videoWorker&&w.enabled))throw Error('Confirm rights and select available H3 worker.');
    if(!s||s.type!=='h3'||s.pending||(s.job&&!terminal(h3.data.jobs.find(j=>j.id===s.job))))throw Error('Shot not eligible. Reconcile uncertain or active job first.');
    if(!c.shots.every(ready))throw Error('All required speech must be complete and fit the timeline.');
    if(c.assets.some(a=>!a.approved||!a.fileId))throw Error('Bind and approve every campaign asset before the first render.');
    const bindings=renderReferences(c,s,profile.data?.referenceFileIds?.[0]);
    const projectId=await project(id),workerId=c.videoWorker;
    const upload=s.mode==='dialogue'?await stage(workerId,s.voiceJob!):null;
    const images=bindings.map(b=>({fileId:b.fileId,uploadName:null,uploadWorkerId:null,shared:false}));
    const prompt='Actual attached images: '+bindings.map((b,i)=>'<Picture '+(i+1)+'> '+b.role).join('; ')+'. '+(s.binding==='ref'?'Reference mode; first image is a visual guide, not a guaranteed literal first frame. ':'Image-to-video; only the approved starting image is attached. ')+s.prompt;
    shot(id,sid,{pending:true,accepted:false,previousJobs:s.job?[...(s.previousJobs??[]),s.job]:s.previousJobs});
    const res=await post<{job:{id:string}}>('/comfy/ugc/h3/generate',{projectId,workerId,imageFileId:images[0]!.fileId,imageUploadName:null,imageUploadWorkerId:null,prompt,aspectRatio:'9:16',megapixels:1,upscaleBy:1.5,audioLocked:!!upload,shareAudio:false,shareVideo:false,videoLocked:false,segments:[{continuity:'shot',taskMode:s.binding,refImageSize:'max',prompt,durationSec:s.durationSec,images,audioFileId:null,audioUploadName:upload,audioUploadWorkerId:upload?workerId:null,audioLocked:!!upload,audioTrim:false,audioStartSec:null,audioUseSec:null}]});
    shot(id,sid,{job:res.job.id,pending:false});await h3.mutate();
  }
  const c=campaigns.find(c=>c.id===activeId);
  const s=c?.shots.find(s=>s.id===shotId)??c?.shots[0];
  const v=c?voice(c):undefined;
  const disabled=!!busy||uploading;
  async function assemble(id:string){
    const c=get(id);if(!rights||!c.projectId||!c.shots.every(ready))throw Error('Project, rights and all audio required');
    const clips=c.shots.map(s=>{
      const a=c.assets.find(a=>a.id===s.photo);
      if(s.type==='h3'&&(!s.accepted||s.pending||h3.data?.jobs.find(j=>j.id===s.job)?.status!=='SUCCEEDED'))throw Error('Approve successful shot '+s.id);
      if(s.type==='photo'&&(!a?.fileId||!a.approved))throw Error('Approve original photo '+s.id);
      return {id:s.id,duration:s.durationSec,jobId:s.type==='h3'?s.job:undefined,photoId:a?.fileId,mode:s.mode,voiceJobId:s.mode==='vo'?s.voiceJob:undefined};
    });
    if(!c.music)throw Error('Select licensed/original music before assembly.');
    const res=await fetch('/api/v1/comfy/ugc/assemble',{method:'POST',headers:{'content-type':'application/json','x-requested-with':'creatoros'},body:JSON.stringify({projectId:c.projectId,clips,musicId:c.music,roomtoneId:c.roomtone,sfxId:c.sfx,sfxAt:c.sfxAt??sfxAt,disclosure:'Independent AI-generated concept ad',productLabel:c.brand+' '+c.product})});
    if(!res.ok){const e=await res.json().catch(()=>null);throw Error(e?.error?.message??'Assembly failed');}
    patch(id,{review:[]});setPreview(URL.createObjectURL(await res.blob()));setNote('Assembled MP4. Review and download before leaving this page.');
  }
  if(!loaded)return <p>Loading V2 campaigns…</p>;
  return <div className="space-y-4 p-3">
    <CardTitle>UGC V2 · {brandName} · Independent shots and final edit</CardTitle>
    <Notice>Campaign drafts and take selections are saved in this browser. Jobs use real server queues. Reference mode is not a literal starting-frame guarantee; confirm worker behavior before approving footage.</Notice>
    <label>Import V2 JSON <input type="file" accept=".json,application/json" disabled={disabled} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void run('Importing',async()=>{if(f.size>5*1024*1024)throw Error('JSON too large');const incoming=parseV2(JSON.parse(await f.text()));save([...current.current,...incoming.filter(x=>!current.current.some(c=>c.id===x.id))]);setActiveId(incoming[0]!.id);setShotId('');setPreview('');});}}/></label>
    {error&&<p role="alert" className="text-bad whitespace-pre-wrap">{error}</p>}{busy&&<p>{busy}…</p>}{note&&<p role="status">{note}</p>}
    <Select value={activeId} disabled={disabled} onChange={e=>{setActiveId(e.target.value);setShotId('');setPick('');setRefChoice('');setPreview('');setRights(false);}}><option value="">Select campaign</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.brand} — {x.product}</option>)}</Select>
    {c&&s&&<fieldset disabled={disabled} className="space-y-4">
      <Card><CardTitle>{c.brand} — {c.product}</CardTitle><p>{c.creator} · {c.duration}s · {c.shots.length} shots · {c.assets.length} assets</p>
      <label className="flex gap-2"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>I have rights to use these assets, voice and soundtrack.</label>
      <Field label="Production project (created on first generation)"><Select value={c.projectId??''} disabled={c.shots.some(s=>!!s.job||!!s.voiceJob||s.pending||!!s.voiceRequest)} onChange={e=>patch(c.id,{projectId:e.target.value||undefined,projectPending:false})}><option value="">Auto-create</option>{projects.data?.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>
      {c.projectPending&&<Notice tone="warn">Project admission uncertain; select existing project to reconcile.</Notice>}
      <Field label="Video worker"><Select value={c.videoWorker??''} onChange={e=>patch(c.id,{videoWorker:e.target.value})}><option value="">Choose H3 worker</option>{h3.data?.workers.filter(w=>w.enabled).map(w=><option key={w.id} value={w.id}>{w.label}</option>)}</Select></Field>
      <Field label="Voice worker"><Select value={v?.w?.id??''} disabled={c.shots.some(s=>!!s.voiceRequest)} onChange={e=>patch(c.id,{voiceWorker:e.target.value,voiceId:'',voiceRevision:''})}><option value="">Choose worker</option>{voices.data?.filter(w=>w.available).map(w=><option key={w.id} value={w.id}>{w.label}</option>)}</Select></Field>
      <Field label="Voice profile"><Select value={v?.v?.id??''} disabled={c.shots.some(s=>!!s.voiceRequest)} onChange={e=>{const voice=v?.w?.profiles.find(x=>x.id===e.target.value);patch(c.id,{voiceId:voice?.id??'',voiceRevision:voice?.revision??''});}}><option value="">Choose saved voice</option>{v?.w?.profiles.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field></Card>
      <Card><CardTitle>Asset registry</CardTitle><p className="text-xs text-muted">Exact filename matches only. Review each thumbnail before approval. Existing creator reference is inherited when selected.</p>
      {!c.shots.some(s=>s.job||s.pending)&&<ProfileUpload brandId={brandId} kind="IMAGE" disabled={false} onBusyChange={setUploading} onAdded={()=>{}} onUploaded={(id,name)=>{const matches=get(c.id).assets.filter(a=>!a.fileId&&filename(a.path).toLowerCase()===name.toLowerCase());if(matches.length===1)asset(c.id,matches[0]!.id,id);}} attachmentHint="Exact filenames are matched to unbound campaign assets."/>}
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">{c.assets.map(a=>{const id=a.fileId||(a.kind==='creator_reference'?profile.data?.referenceFileIds?.[0]:undefined);return <div key={a.id} className="border border-border rounded-lg p-2 space-y-2"><p className="text-xs break-all">{a.id} · {filename(a.path)}</p>{id?<LibraryImage fileId={id} className="aspect-square rounded" contain/>:<p>Missing</p>}
      <Button size="sm" disabled={c.shots.some(s=>!!s.job||s.pending)} onClick={()=>setPick(a.id)}>Library</Button>
      {id&&<label className="flex gap-1 text-xs"><input type="checkbox" checked={!!a.approved} disabled={c.shots.some(s=>!!s.job||s.pending)} onChange={e=>patch(c.id,{assets:get(c.id).assets.map(x=>x.id===a.id?{...x,fileId:id,approved:e.target.checked}:x)})}/>Approve reference</label>}</div>;})}</div>
      {pick&&c.assets.some(a=>a.id===pick)&&<div><Button size="sm" onClick={()=>setPick('')}>Close picker</Button><ProfileLibraryPicker kind="IMAGE" selectedIds={[]} disabled={false} onAdded={id=>{asset(c.id,pick,id);setPick('');}}/></div>}
      <ExistingMatches campaign={c} onMatch={(a,id)=>asset(c.id,a,id)}/>
      {!c.shots.some(s=>s.job||s.pending)&&<div className="flex gap-2"><Input value={newAsset} placeholder="Additional reference filename" onChange={e=>setNewAsset(e.target.value)}/><Button disabled={!newAsset.trim()} onClick={()=>{const name=filename(newAsset.trim());if(c.assets.some(a=>filename(a.path).toLowerCase()===name.toLowerCase())){setError('Asset filename already exists.');return;}const id=crypto.randomUUID();patch(c.id,{assets:[...c.assets,{id,kind:'generated_scene',path:name}]});setNewAsset('');setPick(id);}}>Add asset</Button></div>}
      </Card>
      <Card><CardTitle>Speech and shots</CardTitle><Button disabled={!rights} onClick={()=>void run('Generating all speech',()=>generateAudio(c.id))}>Generate all audio</Button>
      <div className="flex flex-wrap gap-2">{c.shots.map(x=><Button key={x.id} variant={x.id===s.id?'primary':'secondary'} onClick={()=>setShotId(x.id)}>{x.id} · {x.durationSec}s · {x.type==='photo'?'Photo':h3.data?.jobs.find(j=>j.id===x.job)?.status??(x.pending?'Uncertain':'H3')} · {ready(x)?'Audio ready':'Audio pending'}</Button>)}</div>
      <p>{s.startSec}–{s.endSec}s · {s.mode}</p><p>{s.script}</p>{s.voiceJob&&<audio controls src={'/api/v1/comfy/jobs/'+s.voiceJob+'/audio'}/>}<p>{audio(s)?.status} {audio(s)?.durationMs} {audio(s)?.error}</p>
      {terminal(audio(s))&&!s.job&&!s.pending&&<Button size="sm" onClick={()=>shot(c.id,s.id,{voiceJob:undefined,voiceRequest:undefined})}>Clear speech for retry</Button>}
      {s.type==='h3'&&<>
        <Field label="H3 binding (choose explicitly)"><Select value={s.binding??''} disabled={s.pending||!!s.job} onChange={e=>shot(c.id,s.id,{binding:e.target.value==='ref'?'ref':e.target.value==='i2v'?'i2v':undefined})}><option value="">Choose binding</option><option value="ref">All model references (start image is guide only)</option><option value="i2v">One literal start image (other model refs not attached)</option></Select></Field>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">{s.references.map((r,i)=>{const a=c.assets.find(a=>a.id===r.asset_id);return <div key={i} className="border border-border rounded p-2"><p className="text-xs">{r.order} · {r.asset_id} · {r.role} · {r.target}</p>{a?.fileId&&<LibraryImage fileId={a.fileId} className="aspect-square" contain/>}<p className="text-xs">{a?.approved?'Approved':'Needs approval'}</p>{!s.pending&&!s.job&&r.target!=='start_frame'&&<div className="space-y-1"><Select value={r.target} onChange={e=>shot(c.id,s.id,{references:s.references.map((x,j)=>j===i?{...x,target:e.target.value}:x)})}><option value="model_reference">Model reference</option><option value="image_generation_only">Image generation only</option><option value="qa_only">QA only</option><option value="edit_source">Edit source</option></Select><Input value={r.role} onChange={e=>shot(c.id,s.id,{references:s.references.map((x,j)=>j===i?{...x,role:e.target.value}:x)})}/><div className="flex gap-1"><Button size="sm" disabled={i<=1} onClick={()=>{const refs=[...s.references];[refs[i-1],refs[i]]=[refs[i]!,refs[i-1]!];shot(c.id,s.id,{references:refs.map((x,j)=>({...x,order:j+1}))});}}>Up</Button><Button size="sm" onClick={()=>shot(c.id,s.id,{references:s.references.filter((_,j)=>j!==i).map((x,j)=>({...x,order:j+1}))})}>Remove</Button></div></div>}</div>;})}</div>
        {!s.pending&&!s.job&&<div className="flex gap-2"><Select value={refChoice} onChange={e=>setRefChoice(e.target.value)}><option value="">Select another registered asset</option>{c.assets.filter(a=>!s.references.some(r=>r.asset_id===a.id)).map(a=><option key={a.id} value={a.id}>{filename(a.path)}</option>)}</Select><Button disabled={!refChoice||!c.assets.some(a=>a.id===refChoice)||s.references.some(r=>r.asset_id===refChoice)} onClick={()=>{shot(c.id,s.id,{references:[...s.references,{asset_id:refChoice,role:'additional reference',target:'model_reference',order:s.references.length+1}]});setRefChoice('');}}>Add reference</Button></div>}
        <Field label="H3 prompt"><Textarea rows={7} value={s.prompt} disabled={s.pending||!!s.job} onChange={e=>shot(c.id,s.id,{prompt:e.target.value})}/></Field>
        <Button disabled={!rights||!s.binding||s.pending||!c.shots.every(ready)||(!!s.job&&!terminal(h3.data?.jobs.find(j=>j.id===s.job)))} onClick={()=>void run('Queueing '+s.id,()=>render(c.id,s.id))}>{s.job?'Regenerate this shot':'Generate this shot'}</Button>
        {s.pending&&<Notice tone="warn">Admission uncertain. Inspect H3 history; no automatic replay.</Notice>}
        {s.job&&<p>Job {s.job} · {h3.data?.jobs.find(j=>j.id===s.job)?.status} {h3.data?.jobs.find(j=>j.id===s.job)?.error}</p>}
        {h3.data?.jobs.find(j=>j.id===s.job)?.status==='SUCCEEDED'&&<><video controls className="max-h-96" src={'/api/v1/comfy/jobs/'+s.job+'/video'}/><label className="flex gap-2"><input type="checkbox" checked={!!s.accepted} onChange={e=>shot(c.id,s.id,{accepted:e.target.checked})}/>Accept this take after playback and handling review</label></>}
      </>}
      {s.type==='photo'&&<p>Original photo insert: {s.photo} · {s.effect}. No H3 job.</p>}
      </Card>
      <Card><CardTitle>Final edit · audio tracks</CardTitle><p>Keep rendered locked dialogue, mix narration only on VO shots, and add continuous music. Original photos are fitted without generative changes.</p>
      {(['music','roomtone','sfx'] as const).map(k=><div key={k}><p>{k} {c[k]?'selected':'not selected'}</p><Button size="sm" onClick={()=>setPick('audio:'+k)}>Choose audio</Button>{c[k]&&<><audio controls src={'/api/v1/files/'+c[k]+'/stream'}/><Button size="sm" onClick={()=>patch(c.id,{[k]:undefined})}>Remove</Button></>}</div>)}
      {pick.startsWith('audio:')&&<ProfileLibraryPicker kind="AUDIO" selectedIds={[]} disabled={false} onAdded={id=>{const k=pick.slice(6);if(['music','roomtone','sfx'].includes(k))patch(c.id,{[k]:id});setPick('');}}/>}
      <Field label="SFX position (seconds; align with accepted footage)"><Input type="number" min={0} max={c.duration} step={0.1} value={c.sfxAt??sfxAt} onChange={e=>{setSfxAt(Number(e.target.value));patch(c.id,{sfxAt:Number(e.target.value)});}}/></Field>
      <Button disabled={!rights||!c.music} onClick={()=>void run('Assembling final MP4',()=>assemble(c.id))}>Assemble final video</Button>
      {preview&&<><video controls className="max-h-96" src={preview}/><a className="text-accent" href={preview} download={c.id+'.mp4'}>Download assembled MP4</a>{checks.map(check=><label key={check} className="flex gap-2"><input type="checkbox" checked={c.review?.includes(check)??false} onChange={e=>patch(c.id,{review:e.target.checked?[...(c.review??[]),check]:(c.review??[]).filter(x=>x!==check)})}/>{check}</label>)}<p>{c.review?.length===checks.length?'Manual campaign review complete':'Not yet approved'}</p></>}
      </Card>
    </fieldset>}
  </div>;
}
function ExistingMatches({campaign,onMatch}:{campaign:Campaign;onMatch:(a:string,id:string)=>void}){
  const [query,setQuery]=useState('');
  const library=useApi<{items:LibraryFile[];nextCursor:string|null}>(query?'/library':null,{query:{kind:'IMAGE',availability:'AVAILABLE',q:query,limit:100},keepPreviousData:false});
  const matched=campaign.assets.filter(a=>!a.fileId).map(a=>({a,id:matchAsset(a,library.data?.items??[])})).filter(x=>!!x.id);
  if(campaign.shots.some(s=>s.job||s.pending))return null;
  return <div className="space-y-2"><Input value={query} placeholder="Search Library for matching filenames (e.g. ysl_libre)" onChange={e=>setQuery(e.target.value)}/><Button disabled={!matched.length||!!library.data?.nextCursor} onClick={()=>{for(const m of matched)onMatch(m.a.id,m.id!);}}>Match {matched.length} unique exact filenames</Button>{library.data?.nextCursor&&<p className="text-xs">Narrow search to avoid ambiguous matches.</p>}</div>;
}
