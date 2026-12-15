'use client';
import { useEffect, useRef, useState } from 'react';
import { api, post, useApi } from '@/lib/api';
import { Button, Card, CardTitle, Input, Field, Select, Notice, Textarea, Dialog } from '@/components/ui';
import { LibraryImage } from '@/components/library-image';
import { ProfileUpload, ProfileLibraryPicker } from '../settings/creator-production-assets';
import { filename, matchAsset, parseV2, renderReferences, defaultBinding, dialogueVerified, audioRoute, needsVoice, routingError, speechFits, selectSpeechTake, resolveVoiceSelection, assemblyIssues, audioDifferences, restoreRenderedRoute, type AssemblyIssue, type VoiceSelection, type SpeechTakeRequest, type AudioSource, type AudioPurpose, type EditAudio, type AudioDiagnostic, type Campaign, type Shot } from './ugc-v2-model';

type Job = {id:string;status:string;durationMs?:number;error?:string;provider?:string;profileName?:string|null;profileId?:string|null;profileRevision?:string|null;workerId?:string|null;speed?:number|null};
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
  const [tab,setTab]=useState<'Storyboard'|'Assets'|'Audio'|'Queue'|'Final edit'>('Storyboard');
  const [settingsOpen,setSettingsOpen]=useState(false);
  const [expandedAsset,setExpandedAsset]=useState('');
  const [stopping,setStopping]=useState(false);
  const stopRequested=useRef(false);
  const liveJobs=useRef<Job[]>([]);
  const [progress,setProgress]=useState('');
  const lock=useRef(false);
  const [uploading,setUploading]=useState(false);
  const [error,setError]=useState('');
  const [note,setNote]=useState('');
  const [inspection,setInspection]=useState<Record<string,{state:'running'|'done'|'error';message:string;jobId?:string}>>({});
  const [previewApproved,setPreviewApproved]=useState(false);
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
  const activeProject=campaigns.find(c=>c.id===activeId)?.projectId;
  const projectJobs=useApi<{jobs:Job[]}>(activeProject?'/comfy/ugc/projects/'+activeProject+'/jobs':null,{refreshInterval:3000,keepPreviousData:false});
  useEffect(()=>{return ()=>{stopRequested.current=true;};},[]);
  useEffect(()=>{
    try {const saved=JSON.parse(localStorage.getItem(key)||'[]') as Campaign[];if(!Array.isArray(saved))throw Error('Invalid drafts');current.current=saved;setCampaigns(saved);setActiveId(saved[0]?.id??'');}
    catch(e){setError(String(e));}setLoaded(true);
  },[key]);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview);},[preview]);
  function save(next:Campaign[]){localStorage.setItem(key,JSON.stringify(next));current.current=next;setCampaigns(next);}
  function get(id:string){const c=current.current.find(c=>c.id===id);if(!c)throw Error('Campaign missing');return c;}
  function patch(id:string,p:Partial<Campaign>){if (!('review' in p)) {setPreview('');setPreviewApproved(false);p={...p,review:[]};}save(current.current.map(c=>c.id===id?{...c,...p}:c));}
  function shot(id:string,sid:string,p:Partial<Shot>){const changed=['binding','references','prompt'].some(k=>k in p);const c=get(id);const reviewOnly=Object.keys(p).every(k=>['accepted','diagnostic','diagnosticJob'].includes(k));patch(id,{...(reviewOnly?{review:c.review??[]}:{}),shots:c.shots.map(s=>s.id===sid?{...s,...p,...(changed&&!p.pending?{accepted:false}: {})}:s)});if(reviewOnly&&p.accepted===false)setPreviewApproved(false);}
  function changeRoute(id:string,sid:string,p:Partial<Shot>){const s=get(id).shots.find(x=>x.id===sid);if(!s||s.pending||s.job&&!terminal(videoJob(s)))return;const before=audioRoute(s),after=audioRoute({...s,...p});const changed=before.source!==after.source||before.lock!==after.lock||before.purpose!==after.purpose||after.source==='library'&&s.audioLibraryId!==({...s,...p}).audioLibraryId;if(!changed&&before.edit===after.edit)return;shot(id,sid,{...p,audioDirty:s.audioDirty||!!s.job&&changed,accepted:false});}
  function asset(id:string,aid:string,fileId:string){const c=get(id);if(c.shots.some(s=>s.pending||s.job))throw Error('Create a new campaign revision before replacing assets used by submitted jobs.');patch(id,{assets:c.assets.map(a=>a.id===aid?{...a,fileId,approved:false}:a)});}
  async function run(label:string,fn:()=>Promise<void>){if(lock.current||uploading)return;lock.current=true;stopRequested.current=false;setBusy(label);setError('');setNote('');try{await fn();}catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock.current=false;setBusy('');setProgress('');liveJobs.current=[];void projectJobs.mutate();}}
  async function project(id:string){
    const c=get(id);if(c.projectId)return c.projectId;
    if(c.projectPending)throw Error('Project creation outcome uncertain. Select the existing project after checking Projects.');
    patch(id,{projectPending:true});
    const p=await post<{id:string}>('/projects',{title:(c.brand+' — '+c.product+' ['+c.id+']').slice(0,200),type:'OTHER',brandId});
    patch(id,{projectId:p.id,projectPending:false});await projects.mutate();return p.id;
  }
  function voice(c:Campaign,s?:Shot){const d=profile.data?.productionDefaults?.voiceStudio;const selection=resolveVoiceSelection(c,s,d);const w=voices.data?.find(w=>w.id===selection?.workerId);const v=w?.profiles.find(v=>v.id===selection?.profileId&&v.revision===selection?.profileRevision);return {w,v,speed:d?.speed??1,selection};}
  const voiceKey=(v:VoiceSelection)=>JSON.stringify([v.workerId,v.profileId,v.profileRevision]);
  function selectedVoice(key:string){for(const w of voices.data??[]){if(!w.available)continue;for(const v of w.profiles){const a={workerId:w.id,profileId:v.id,profileRevision:v.revision};if(voiceKey(a)===key)return a;}}return undefined;}
  function voiceOptions(){return (voices.data??[]).filter(w=>w.available).map(w=><optgroup key={w.id} label={w.label}>{w.profiles.map(v=>{const k=voiceKey({workerId:w.id,profileId:v.id,profileRevision:v.revision});return <option key={k} value={k}>{v.name} · {v.revision.slice(0,8)}</option>;})}</optgroup>);}
  function voicePicker(c:Campaign,x?:Shot){
    const resolved=voice(c,x),selected=x?x.voiceOverride:resolved.selection;
    const value=selected?voiceKey(selected):'';
    const exists=!!selected&&(voices.data??[]).some(w=>w.available&&w.id===selected.workerId&&w.profiles.some(v=>v.id===selected.profileId&&v.revision===selected.profileRevision));
    const uncertain=(x?[x]:c.shots).some(s=>!!s.voiceRequest&&!s.voiceJob||!!s.speechCandidate&&!s.speechCandidate.jobId);
    return <div className="space-y-1"><Field label={x?'Voice for this shot’s next recording':'Default voice for new recordings'}><Select value={value} disabled={disabled||uncertain} onChange={e=>{const a=selectedVoice(e.target.value);if(x){candidatePatch(c.id,x.id,{voiceOverride:a});}else if(a){patch(c.id,{review:c.review??[],voiceWorker:a.workerId,voiceId:a.profileId,voiceRevision:a.profileRevision});}else{patch(c.id,{review:c.review??[],voiceWorker:undefined,voiceId:undefined,voiceRevision:undefined});}}}><option value="">{x?'Use campaign voice ('+(voice(c).v?.name??'not selected')+')':'Use creator default'}</option>{selected&&!exists&&<option value={value} disabled>Saved selection unavailable · {selected.profileId}</option>}{voiceOptions()}</Select></Field>{!resolved.w?.available||!resolved.v?<p className="text-xs text-amber-400">Choose an available saved voice before generating.</p>:<p className="text-xs text-muted">{resolved.v.name} · {resolved.w.label} · {resolved.speed}×</p>}{uncertain&&<p className="text-xs text-muted">Resolve the outstanding audio submission before changing its voice.</p>}</div>;
  }
  function voiceJobById(id?:string){return id?liveJobs.current.find(j=>j.id===id)??projectJobs.data?.jobs.find(j=>j.id===id)??speech.data?.find(j=>j.id===id):undefined;}
  function audio(s:Shot){return voiceJobById(s.voiceJob);}
  function ready(s:Shot){return !needsVoice(s)||speechFits(audio(s),s.durationSec);}
  const videoJob=(s:Shot)=>liveJobs.current.find(j=>j.id===s.job)??projectJobs.data?.jobs.find(j=>j.id===s.job)??h3.data?.jobs.find(j=>j.id===s.job);
  async function generateAudio(id:string){
    const c=get(id);if(c.shots.every(s=>!needsVoice(s)||s.voiceJob))return;if(!rights)throw Error('Confirm usage rights.');
    const missing=c.shots.filter(s=>needsVoice(s)&&!s.voiceJob);
    for(const s of missing){if(s.voiceAdmission)continue;const {w,v}=voice(c,s);if(!w?.available||!v)throw Error(s.id+': Choose an available saved voice.');}
    const projectId=await project(id);
    for(const s of missing){if(stopRequested.current)break;
      let admission=s.voiceAdmission;
      if(!admission){const {w,v,speed}=voice(c,s);if(!w?.available||!v)throw Error(s.id+': Choose a saved voice.');
        admission={requestId:s.voiceRequest??crypto.randomUUID(),workerId:w.id,profileId:v.id,profileRevision:v.revision,text:s.script,speed};
        shot(id,s.id,{voiceRequest:admission.requestId,voiceAdmission:admission});
      }
      const {requestId,workerId,profileId,profileRevision,text,speed}=admission;
      const res=await post<{job:{id:string}}>('/comfy/audio/voicestudio',{requestId,workerId,projectId,brandId,profileId,profileRevision,text,speed,rightsConfirmed:true});
      shot(id,s.id,{voiceJob:res.job.id,voiceAdmission:undefined});
    }await Promise.all([speech.mutate(),projectJobs.mutate()]);setNote('Speech admitted. Check completion and measured durations.');
  }
  // Alternative takes do not invalidate the active recording, accepted video, or assembled preview until explicitly selected.
  function candidatePatch(id:string,sid:string,p:Partial<Shot>){
    const c=get(id);patch(id,{review:c.review??[],shots:c.shots.map(s=>s.id===sid?{...s,...p}:s)});
  }
  async function regenerateSpeech(id:string,sid:string){
    const c=get(id),s=c.shots.find(x=>x.id===sid);
    if(!s||!s.script.trim())throw Error('This shot has no speech script.');
    if(!rights)throw Error('Confirm usage rights before regenerating speech.');
    if(s.pending||s.job&&!terminal(videoJob(s)))throw Error('Wait for the active video job first.');
    if(s.voiceRequest&&!s.voiceJob)throw Error('The original speech admission is uncertain. Use Generate audio to reconcile it first.');
    if(s.voiceJob&&!terminal(audio(s)))throw Error('Wait for the current speech recording first.');
    let candidate=s.speechCandidate;
    if(candidate?.jobId&&!terminal(voiceJobById(candidate.jobId)))throw Error('An alternate recording is already queued or running.');
    const projectId=await project(id);
    if(!candidate||candidate.jobId){
      const {w,v,speed}=voice(c,s);
      if(!w?.available||!v)throw Error('Select an available VoiceStudio worker and saved voice in Settings.');
      const next:SpeechTakeRequest={requestId:crypto.randomUUID(),workerId:w.id,profileId:v.id,profileRevision:v.revision,text:s.script,speed};
      candidatePatch(id,sid,{speechCandidate:next,previousVoiceJobs:[...new Set([...(s.previousVoiceJobs??[]),...(candidate?.jobId?[candidate.jobId]:[])])]});
      candidate=next;
    }
    const {requestId,workerId,profileId,profileRevision,text,speed}=candidate;
    // Retrying uncertain admission reuses the exact saved request, not a new job or changed profile.
    const res=await post<{job:{id:string}}>('/comfy/audio/voicestudio',{requestId,workerId,projectId,brandId,profileId,profileRevision,text,speed,rightsConfirmed:true});
    candidatePatch(id,sid,{speechCandidate:{...candidate,jobId:res.job.id}});
    await Promise.all([speech.mutate(),projectJobs.mutate()]);
    setNote(sid+' alternate speech admitted. Preview it and choose Use this take when ready. Current audio is unchanged.');
  }
  function useSpeech(id:string,sid:string,jobId:string){
    const s=get(id).shots.find(x=>x.id===sid);
    if(!s||s.pending||s.job&&!terminal(videoJob(s)))return;
    if(s.speechCandidate?.jobId!==jobId&&!s.previousVoiceJobs?.includes(jobId))return;
    if(!speechFits(voiceJobById(jobId),s.durationSec)){setError('Choose a completed recording that fits the shot duration.');return;}
    shot(id,sid,selectSpeechTake(s,jobId));
    setNote(sid+' speech selected. '+(s.job&&audioRoute(s).source==='voice'?'Regenerate only this video shot to use the new recording.':'No H3 regeneration is required for post-production narration.'));
  }
  async function stage(worker:string,job:string){
    const res=await fetch('/api/v1/comfy/jobs/'+encodeURIComponent(job)+'/audio');if(!res.ok)throw Error('Speech download failed');
    const form=new FormData();form.append('file',await res.blob(),'ugc-'+job+'.wav');
    const up=await fetch('/api/v1/comfy/workers/'+encodeURIComponent(worker)+'/upload?kind=audio',{method:'POST',body:form,headers:{'x-requested-with':'creatoros'}});
    const data=await up.json();if(!up.ok||!data.data?.name)throw Error(data.error?.message??'Audio staging failed');return data.data.name as string;
  }
  async function render(id:string,sid:string){
    const c=get(id),original=c.shots.find(s=>s.id===sid)!;
    const s={...original,binding:defaultBinding(original)};
    if(!rights||!h3.data?.ready||!c.videoWorker||!h3.data.workers.some(w=>w.id===c.videoWorker&&w.enabled))throw Error('Confirm rights and select available H3 worker.');
    if(!s||s.type!=='h3'||s.pending||(s.job&&!terminal(videoJob(s))))throw Error('Shot not eligible. Reconcile uncertain or active job first.');
    if(!ready(s))throw Error(s.id+' required speech must be complete and fit the shot.');
    if(c.assets.some(a=>!a.approved||!a.fileId))throw Error('Bind and approve every campaign asset before the first render.');
    const bindings=renderReferences(c,s,profile.data?.referenceFileIds?.[0]);
    const projectId=await project(id),workerId=c.videoWorker;
    const route=audioRoute(s),problem=routingError(s);
    if(problem)throw Error(s.id+': '+problem);
    const upload=route.source==='voice'?await stage(workerId,s.voiceJob!):null;
    const audioFileId=route.source==='library'?s.audioLibraryId??null:null;
    if(stopRequested.current)throw Error('Stopped before H3 admission. Existing audio retained.');
    const images=bindings.map(b=>({fileId:b.fileId,uploadName:null,uploadWorkerId:null,shared:false}));
    const prompt='Actual attached images: '+bindings.map((b,i)=>'<Picture '+(i+1)+'> '+b.role).join('; ')+'. '+(s.binding==='ref'?'Reference mode; first image is a visual guide, not a guaranteed literal first frame. ':'Image-to-video; only the approved starting image is attached. ')+s.prompt+ ' AUDIO ROUTING OVERRIDE (supersedes earlier audio directions only): '+(route.source==='native'?'No audio input; generate natural audio appropriate to the scene.':route.lock?'One attached audio recording is locked.':'One unlocked audio reference is supplied; generated audio may differ.')+' '+(route.purpose==='narration'?(route.source==='native'&&['narration','mix'].includes(route.edit)?'Generate only natural non-speech sounds. Narration is added separately in editing.':'Speech is off-screen narration; no visible person speaks.'):route.purpose==='dialogue'?'On-camera spoken dialogue, synchronized naturally to the speech.':route.purpose==='music'?'Use the audio as music, not spoken dialogue.':'Use sound appropriate to the visual action; no invented speech unless explicitly scripted.');
    shot(id,sid,{binding:s.binding,audioSource:route.source,audioLock:route.lock,audioPurpose:route.purpose,audioDirty:undefined,audioReceipt:upload?{name:upload,workerId,voiceJob:s.voiceJob!}:undefined,diagnostic:undefined,diagnosticJob:undefined,pending:true,accepted:false,previousJobs:s.job?[...(s.previousJobs??[]),s.job]:s.previousJobs});
    const res=await post<{job:{id:string}}>('/comfy/ugc/h3/generate',{projectId,workerId,imageFileId:images[0]!.fileId,imageUploadName:null,imageUploadWorkerId:null,prompt,aspectRatio:'9:16',megapixels:1,upscaleBy:1.5,audioLocked:route.lock,shareAudio:false,shareVideo:false,videoLocked:false,segments:[{continuity:'shot',taskMode:s.binding,refImageSize:'max',prompt,durationSec:s.durationSec,images,audioFileId,audioUploadName:upload,audioUploadWorkerId:upload?workerId:null,audioLocked:route.lock,audioTrim:false,audioStartSec:null,audioUseSec:null}]});
    shot(id,sid,{job:res.job.id,pending:false});await h3.mutate();
  }
  async function inspect(id:string,sid:string){
    const c=get(id),s=c.shots.find(x=>x.id===sid),key=id+':'+sid;
    setInspection(prev=>({...prev,[key]:{state:'running',jobId:s?.job,message:'Fetching saved H3 input and decoding source/output audio…'}}));
    try{
      if(!s?.job||!c.projectId||s.pending)throw Error('No confirmed H3 job to inspect.');
      const d=await post<AudioDiagnostic>('/comfy/ugc/audio-diagnostics',{projectId:c.projectId,jobId:s.job,voiceJobId:s.audioReceipt?.voiceJob??(audioRoute(s).source==='voice'&&!s.audioDirty?s.voiceJob:undefined)});
      const checked={...s,diagnostic:d,diagnosticJob:s.job};
      shot(id,sid,{diagnostic:d,diagnosticJob:s.job,...(!dialogueVerified(checked)?{accepted:false}:{})});
      const message=d.status!=='SUCCEEDED'?'Job is '+d.status+'.':!d.output?.stream?'No audio stream in the rendered MP4.':d.output.signal!==true?'Output is silent or signal unverified.':d.sourceError?'Output has signal; source comparison unavailable: '+d.sourceError:d.comparison?('Audio inspected · waveform correlation '+d.comparison.correlation.toFixed(2)+'. '+(d.comparison.correlation>=0.8?'Waveforms resemble each other after alignment; review playback.':'Source and output differ; compare playback before approval.')):'Output has signal; original waveform comparison unavailable.';
      setInspection(prev=>({...prev,[key]:{state:'done',jobId:s.job,message}}));setNote(sid+' — '+message);
      return d;
    }catch(e){const message=e instanceof Error?e.message:String(e);setInspection(prev=>({...prev,[key]:{state:'error',jobId:s?.job,message}}));throw e;}
  }
  async function inspectAll(id:string){
    const failures:string[]=[];let count=0;
    for(const x of get(id).shots.filter(s=>s.type==='h3'&&s.job&&!s.pending&&videoJob(s)?.status==='SUCCEEDED')){
      if(stopRequested.current)break;
      try{await inspect(id,x.id);count++;}catch(e){failures.push(x.id+': '+String(e instanceof Error?e.message:e));}
    }
    setNote('Audio inspection completed for '+count+' shot(s). Results are beside each shot in Queue.');
    if(failures.length)setError(failures.join('\n'));
  }
  function inspectionResult(c:Campaign,s:Shot){
    const stored=inspection[c.id+':'+s.id],state=stored?.jobId===s.job?stored:undefined,d=s.diagnosticJob===s.job?s.diagnostic:undefined;
    if(!state&&!d?.inspectedAt)return null;
    return <div role="status" aria-live="polite" className={'my-2 rounded-md border p-2 text-xs '+(state?.state==='error'?'border-red-500/40 text-bad':'border-border bg-panel2')}>
      <b>{state?.state==='running'?'Inspecting…':state?.state==='error'?'Inspection failed':'Inspection result'}</b>
      <p>{state?.message??'Saved inspection · '+new Date(d!.inspectedAt!).toLocaleString()}</p>
      {d?.inspectedAt&&<p className="text-muted">Checked {new Date(d.inspectedAt).toLocaleString()}</p>}
    </div>;
  }
  function showIssue(x:AssemblyIssue){
    if(x.shotId)setShotId(x.shotId);
    if(x.action==='settings'){setSettingsOpen(true);return;}
    setTab(x.action==='assets'?'Assets':x.action==='audio'?'Audio':x.action==='queue'?'Queue':'Storyboard');
  }
  function preflight(c:Campaign){
    const problems:string[]=[];
    if(!rights)problems.push('Confirm usage rights in Settings.');
    if(!h3.data?.ready||!h3.data.workers.some(w=>w.id===c.videoWorker&&w.enabled))problems.push('Select an available H3 worker.');
    if(c.assets.some(a=>!a.approved||!a.fileId))problems.push('Approve and bind all campaign assets.');
    if(c.shots.some(s=>!ready(s)))problems.push('Complete speech recordings and duration checks.');
    for(const x of c.shots){const issue=routingError(x);if(issue)problems.push(x.id+': '+issue);}
    if(c.projectPending)problems.push('Reconcile project creation in Settings.');
    for(const s of c.shots.filter(s=>s.type==='h3'&&(!s.job||s.audioDirty&&terminal(videoJob(s)))&&!s.pending)){
      try{renderReferences(c,{...s,binding:defaultBinding(s)},profile.data?.referenceFileIds?.[0]);}
      catch(e){problems.push(s.id+': '+String(e instanceof Error?e.message:e));}
    }
    if(c.shots.some(s=>s.audioDirty&&s.job&&!terminal(videoJob(s))))problems.push('Wait for the previous take before rerendering changed audio.');
    if(c.shots.some(s=>s.pending))problems.push('A shot has uncertain admission; reconcile it before batch generation.');
    return problems;
  }
  async function renderAll(id:string){
    const c=get(id),problems=preflight(c);
    if(problems.length)throw Error(problems.join('\n'));
    const missing=c.shots.filter(s=>s.type==='h3'&&(!s.job||s.audioDirty&&terminal(videoJob(s)))&&!s.pending);
    for(const s of missing){
      if(stopRequested.current)break;
      setProgress('Submitting '+s.id+' ('+(missing.indexOf(s)+1)+'/'+missing.length+')');
      await render(id,s.id);
    }
    setProgress('');setNote(stopRequested.current?'Batch submission stopped. Check queue for cancellation status.':'Missing and explicitly changed H3 shots submitted. Previous takes and speech preserved.');
    setTab('Queue');
  }
  async function stopCampaign(id:string){
    stopRequested.current=true;setStopping(true);setError('');
    try{
      // Wait for the current admission to return a receipt; never interrupt unrelated GPU work.
      for(let i=0;lock.current&&i<120;i++)await new Promise(r=>setTimeout(r,500));
      if(lock.current)throw Error('Admission still in progress. Stop requested; check Queue before retrying.');
      const c=get(id),latest=c.projectId?await api<{jobs:Job[]}>('/comfy/ugc/projects/'+c.projectId+'/jobs'):{jobs:[]},problems:string[]=[];
      for(const s of c.shots){
        const voice=latest.jobs.find(j=>j.id===s.voiceJob);
        const alternate=latest.jobs.find(j=>j.id===s.speechCandidate?.jobId);
        if(alternate?.status==='QUEUED'){try{await post('/comfy/voicestudio/jobs/'+alternate.id+'/cancel');}catch(e){problems.push(s.id+' alternate speech: '+String(e instanceof Error?e.message:e));}}
        if(voice?.status==='QUEUED'){try{await post('/comfy/voicestudio/jobs/'+voice.id+'/cancel');}catch(e){problems.push(s.id+' speech: '+String(e instanceof Error?e.message:e));}}
        const j=latest.jobs.find(j=>j.id===s.job);
        if(j&&['QUEUED','RUNNING'].includes(j.status)){
          try{await post('/comfy/production-jobs/'+j.id+'/control',{action:'cancel_render'});}
          catch(e){problems.push(s.id+': '+String(e instanceof Error?e.message:e));}
        }
      }
      liveJobs.current=[];await Promise.all([h3.mutate(),projectJobs.mutate()]);setTab('Queue');setNote('Cancellation requested for identifiable active campaign renders. Check actual status.');
      if(problems.length)setError(problems.join('\n'));
    }catch(e){setError(String(e instanceof Error?e.message:e));}finally{setStopping(false);}
  }
  const c=campaigns.find(c=>c.id===activeId);
  const s=c?.shots.find(s=>s.id===shotId)??c?.shots[0];
  const disabled=!!busy||uploading||stopping;
  const blockers=c?preflight(c):[];
  const assemblyBlockers=c?assemblyIssues(c,rights,ready,s=>videoJob(s)?.status):[];
  const approved=c?.assets.filter(a=>a.approved&&a.fileId).length??0;
  const audioReady=c?.shots.filter(s=>needsVoice(s)&&ready(s)).length??0;
  const h3Shots=c?.shots.filter(s=>s.type==='h3')??[];
  const finished=h3Shots.filter(s=>!s.audioDirty&&videoJob(s)?.status==='SUCCEEDED').length;
  const failed=h3Shots.filter(s=>videoJob(s)?.status==='FAILED'||(s.diagnosticJob===s.job&&!dialogueVerified(s)&&s.diagnostic?.output?.signal===false)).length;
  async function assemble(id:string,draft=true){
    const c=get(id);const issues=assemblyIssues(c,rights,ready,s=>videoJob(s)?.status);if(issues.length){setTab('Final edit');throw Error('Assembly blocked by '+issues.length+' requirement(s). See the preflight panel.');}
    const clips=c.shots.map(s=>{
      const a=c.assets.find(a=>a.id===s.photo);
      if(s.type==='h3'&&(s.pending||videoJob(s)?.status!=='SUCCEEDED'))throw Error('Render not ready: '+s.id);
      if(s.type==='photo'&&(!a?.fileId||!a.approved))throw Error('Approve original photo '+s.id);
      const route=audioRoute(s);if(s.audioDirty)throw Error(s.id+' audio routing changed; render a new take first.');
      const problem=routingError(s);if(problem)throw Error(s.id+': '+problem);
      return {id:s.id,duration:s.durationSec,jobId:s.type==='h3'?s.job:undefined,photoId:a?.fileId,mode:s.mode,editAudio:route.edit,voiceJobId:route.edit==='narration'||route.edit==='mix'?s.voiceJob:undefined,clipGain:s.clipGain,narrationGain:s.narrationGain};
    });
    if(c.shots.some(s=>!dialogueVerified(s)))throw Error('Inspect and verify required audio outputs before assembly.');
    const res=await fetch('/api/v1/comfy/ugc/assemble',{method:'POST',headers:{'content-type':'application/json','x-requested-with':'creatoros'},body:JSON.stringify({projectId:c.projectId,clips,musicId:c.music,roomtoneId:c.roomtone,sfxId:c.sfx,musicGain:c.musicGain,roomtoneGain:c.roomtoneGain,sfxGain:c.sfxGain,sfxAt:c.sfxAt??sfxAt,disclosure:'Independent AI-generated concept ad',productLabel:c.brand+' '+c.product})});
    if(!res.ok){const e=await res.json().catch(()=>null);throw Error(e?.error?.message??'Assembly failed');}
    patch(id,{review:[]});setPreviewApproved(false);setPreview(URL.createObjectURL(await res.blob()));setNote('Assembled '+(draft?'unapproved draft':'MP4')+'. Review and download before leaving this page.');
  }
  async function waitForJobs(id:string,kind:'speech'|'video'){
    const deadline=Date.now()+30*60*1000;
    while(Date.now()<deadline){
      if(stopRequested.current)throw Error('Production stopped. Existing jobs and recordings retained.');
      const c=get(id);
      if(kind==='speech'&&!c.shots.some(needsVoice))return;
      if(!c.projectId)throw Error('Production project missing.');
      const rows=await api<{jobs:Job[]}>('/comfy/ugc/projects/'+c.projectId+'/jobs');
      liveJobs.current=rows.jobs;
      const targets=c.shots.filter(s=>kind==='speech'?needsVoice(s):s.type==='h3');
      const records=targets.map(s=>rows.jobs.find(j=>j.id===(kind==='speech'?s.voiceJob:s.job)));
      const bad=records.findIndex(j=>j&&['FAILED','CANCELLED'].includes(j.status));
      if(bad>=0)throw Error(targets[bad]!.id+' '+kind+' '+records[bad]!.status+': '+(records[bad]!.error??'Open Queue for recovery.'));
      if(records.some(j=>!j))throw Error('A '+kind+' job receipt is missing from project history. Inspect Queue.');
      const count=records.filter(j=>j?.status==='SUCCEEDED').length;
      setProgress(kind+' '+count+'/'+targets.length+' completed');
      if(count===targets.length){
        if(kind==='speech'&&!targets.every(ready))throw Error('A speech recording is too long or has no measured duration. Open Audio.');
        return;
      }
      await new Promise(resolve=>setTimeout(resolve,4000));
    }
    throw Error('Local orchestration wait expired. Jobs are retained; resume after checking Queue.');
  }
  async function completeDraft(id:string){
    const initial=get(id);
    const first=preflight(initial).filter(p=>p!=='Complete speech recordings and duration checks.');
    if(first.length)throw Error(first.join('\n'));
    if(initial.shots.some(s=>needsVoice(s)&&!s.voiceJob))await generateAudio(id);
    await waitForJobs(id,'speech');
    await renderAll(id);
    await waitForJobs(id,'video');
    for(const s of get(id).shots.filter(s=>s.type==='h3')){
      if(stopRequested.current)throw Error('Stopped before assembly.');
      setProgress('Checking audio routing '+s.id);
      const d=await inspect(id,s.id);
      if(!dialogueVerified({...s,diagnostic:d,diagnosticJob:s.job}))throw Error(s.id+' failed audio routing validation. Open the shot, inspect or regenerate it with the existing speech.');
    }
    if(stopRequested.current)throw Error('Stopped before assembly.');
    setProgress('Assembling unapproved draft');setTab('Final edit');await assemble(id,true);setProgress('');
    liveJobs.current=[];await Promise.all([projectJobs.mutate(),h3.mutate(),speech.mutate()]);
  }
  function voiceProvenance(jobId?:string){
    if(!jobId)return null;
    const job=voiceJobById(jobId);
    if(!job?.profileId)return <p className="text-xs text-amber-400">Recording voice: {job?.profileName??'Unverified — no saved profile metadata'}</p>;
    const worker=voices.data?.find(w=>w.id===job.workerId);
    return <div className="my-1 space-y-1 rounded-md bg-panel2 p-2 text-xs">
      <p><span className="text-muted">Recorded voice: </span><b>{job.profileName??job.profileId}</b></p>
      <p className="text-muted">{worker?.label??job.workerId??'Worker unverified'} · {typeof job.speed==='number'?job.speed+'×':'Speed unverified'}</p>
      <details><summary className="cursor-pointer text-muted">Saved voice identity</summary><p className="break-all">Profile ID: {job.profileId}</p><p className="break-all">Revision: {job.profileRevision??'Unverified'}</p><p className="break-all">Audio job: {jobId}</p></details>
    </div>;
  }
  function voiceConsistency(c:Campaign){
    const entries=c.shots.filter(s=>s.voiceJob||s.audioReceipt?.voiceJob).map(s=>{
      const d=s.diagnosticJob===s.job?s.diagnostic:undefined;
      const attached=d?.attachedVoiceJobId??s.audioReceipt?.voiceJob;
      const rendered=s.type==='h3'&&s.job?attached:undefined;
      const selected=voiceJobById(s.voiceJob),used=voiceJobById(rendered);
      const playback=rendered?used:selected;
      return {s,selected,used,rendered,playback};
    });
    const identity=(j?:Job)=>j?.profileId&&j.profileRevision&&j.workerId&&typeof j.speed==='number'?JSON.stringify([j.workerId,j.profileId,j.profileRevision,j.speed]):null;
    const keys=new Set(entries.map(e=>identity(e.playback)).filter(Boolean));
    const unknown=entries.filter(e=>!identity(e.playback)).length;
    return <Card><CardTitle>Campaign voice consistency</CardTitle><p className="text-xs text-muted">{keys.size>1?'Different voice profile, worker, revision or speed detected across recordings.':unknown?'Some recording identities are unverified.':keys.size===1?'Recorded metadata matches across these shots. Delivery and voice timbre can still vary.':'No recordings to compare.'}</p><div className="divide-y divide-border">{entries.map(({s,selected,used,rendered,playback})=><div key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><div><b className="text-sm">{s.id} · {playback?.profileName??'Profile unverified'}</b><p className="text-xs text-muted">{playback?.profileRevision?.slice(0,12)??'Revision unverified'} · {voices.data?.find(w=>w.id===playback?.workerId)?.label??playback?.workerId??'Worker unverified'} · {playback?.speed??'—'}×</p>{rendered&&rendered!==s.voiceJob&&<p className="text-xs text-amber-400">Render used a different recording than currently selected.</p>}{selected&&used&&identity(selected)!==identity(used)&&<p className="text-xs text-amber-400">Selected and rendered voice metadata differ.</p>}</div><Button size="sm" onClick={()=>{setShotId(s.id);setTab('Storyboard');}}>Compare take</Button></div>)}</div><p className="text-xs text-muted">This compares recorded job metadata, not speaker recognition. Use Inspect audio to compare the actual rendered waveform with its source.</p></Card>;
  }
  function speechTakes(c:Campaign,x:Shot){
    const alternate=x.speechCandidate,job=voiceJobById(alternate?.jobId);
    const busyTake=!!alternate?.jobId&&!terminal(job);
    const blocked=x.pending||!!x.job&&!terminal(videoJob(x))||!!x.voiceJob&&!terminal(audio(x))||!!x.voiceRequest&&!x.voiceJob;
    if(!x.script.trim()&&!x.voiceJob)return null;
    return <div className="my-2 space-y-2">
      {voiceProvenance(x.voiceJob)}
      {voicePicker(c,x)}
      <Button size="sm" disabled={disabled||!rights||blocked||busyTake||!x.script.trim()||(!alternate||!!alternate.jobId)&&(!voice(c,x).w?.available||!voice(c,x).v)} onClick={()=>void run('Regenerating speech '+x.id,()=>regenerateSpeech(c.id,x.id))}>{alternate&&!alternate.jobId?'Retry audio submission':x.voiceJob?'Regenerate audio':'Generate shot audio'}</Button>
      {!rights&&<p className="text-xs text-muted">Confirm usage rights to generate audio.</p>}
      {blocked&&<p className="text-xs text-muted">Wait for the active shot or reconcile the original speech job.</p>}
      {alternate&&<div className="space-y-1 rounded-md border border-border p-2">
        <div className="flex items-center justify-between"><b className="text-xs">New audio take</b><span className="text-xs text-muted">{job?.status??(alternate.jobId?'Awaiting job status':'Submission uncertain')}</span></div>
        {voiceProvenance(alternate.jobId)}
        {!alternate.jobId&&<p className="break-all text-xs text-muted">Requested profile: {alternate.profileId} · revision {alternate.profileRevision}</p>}
        {job?.status==='SUCCEEDED'&&<audio key={alternate.jobId} className="w-full" controls preload="metadata" src={'/api/v1/comfy/jobs/'+alternate.jobId+'/audio'}/>}
        <p className="text-xs text-muted">{job?.durationMs??'—'} / {x.durationSec*1000} ms {job?.error??''}</p>
        {job?.status==='SUCCEEDED'&&!speechFits(job,x.durationSec)&&<p className="text-xs text-bad">Recording is too long or duration is unverified. Generate another take.</p>}
        <Button size="sm" variant="primary" disabled={disabled||blocked||!speechFits(job,x.durationSec)} onClick={()=>alternate.jobId&&useSpeech(c.id,x.id,alternate.jobId)}>Use this take</Button>
        <p className="text-xs text-muted">Current recording stays selected until you approve a replacement.</p>
      </div>}
      {!!x.previousVoiceJobs?.length&&<details className="rounded-md border border-border p-2"><summary className="cursor-pointer text-xs">Previous audio takes ({x.previousVoiceJobs.length})</summary>{x.previousVoiceJobs.filter(id=>id!==x.voiceJob&&id!==alternate?.jobId).map(id=>{const j=voiceJobById(id);return <div key={id} className="mt-2 space-y-1"><p className="break-all text-xs text-muted">{j?.status??'Status unavailable'} · {j?.durationMs??'—'} ms</p>{voiceProvenance(id)}{j?.status==='SUCCEEDED'&&<audio className="w-full" controls preload="none" src={'/api/v1/comfy/jobs/'+id+'/audio'}/>}<Button size="sm" disabled={disabled||blocked||!speechFits(j,x.durationSec)} onClick={()=>useSpeech(c.id,x.id,id)}>Use previous take</Button></div>;})}</details>}
    </div>;
  }
  if(!loaded)return <p>Loading V2 campaigns…</p>;
  return <div className="space-y-4 p-3">
    <div className="flex items-center justify-between"><div><h2 className="text-xl font-semibold">UGC Studio</h2><p className="text-xs text-muted">{brandName} · campaign production</p></div><Button size="sm" disabled={disabled||!c} onClick={()=>setSettingsOpen(true)}>Settings</Button></div>

    <label className="text-xs text-muted">Import campaign JSON <input type="file" accept=".json,application/json" disabled={disabled} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void run('Importing',async()=>{if(f.size>5*1024*1024)throw Error('JSON too large');const incoming=parseV2(JSON.parse(await f.text()));save([...current.current,...incoming.filter(x=>!current.current.some(c=>c.id===x.id))]);liveJobs.current=[];setActiveId(incoming[0]!.id);setShotId('');setPreview('');});}}/></label>
    {error&&<p role="alert" className="text-bad whitespace-pre-wrap">{error}</p>}{busy&&<p>{busy}…</p>}{note&&<p role="status">{note}</p>}
    <Select value={activeId} disabled={disabled} onChange={e=>{liveJobs.current=[];setActiveId(e.target.value);setShotId('');setPick('');setRefChoice('');setPreview('');setPreviewApproved(false);setRights(false);}}><option value="">Select campaign</option>{campaigns.map(x=><option key={x.id} value={x.id}>{x.brand} — {x.product}</option>)}</Select>

    {c&&s&&<>
      <div className="sticky top-0 z-20 space-y-2 rounded-lg border border-border bg-panel p-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="font-semibold">{c.brand} — {c.product}</h3><p className="text-xs text-muted">{c.duration}s · 9:16 · {c.shots.length} shots</p></div>
          <div className="flex flex-wrap gap-2 text-xs"><span className="rounded bg-emerald-500/15 px-2 py-1 text-emerald-400">{approved}/{c.assets.length} assets</span><span className="rounded bg-sky-500/15 px-2 py-1 text-sky-400">{audioReady}/{c.shots.filter(s=>needsVoice(s)).length} speech</span><span className="rounded bg-violet-500/15 px-2 py-1 text-violet-400">{finished}/{h3Shots.length} renders</span>{failed>0&&<span className="text-bad">{failed} need attention</span>}</div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" disabled={disabled||blockers.some(p=>p!=='Complete speech recordings and duration checks.')} onClick={()=>void run('Generating complete draft',()=>completeDraft(c.id))}>Generate complete draft</Button>
          <Button disabled={disabled||!!blockers.length} onClick={()=>void run('Submitting videos',()=>renderAll(c.id))}>Generate missing / changed shots</Button>
          <Button disabled={disabled||!rights} onClick={()=>void run('Submitting speech',()=>generateAudio(c.id))}>Generate audio</Button>
          <Button disabled={disabled} onClick={()=>{setTab('Final edit');void run('Assembling preview',()=>assemble(c.id));}}>Assemble preview</Button>
          <Button disabled={stopping||(!busy&&!h3Shots.some(s=>['QUEUED','RUNNING'].includes(videoJob(s)?.status??''))&&!c.shots.some(s=>audio(s)?.status==='QUEUED'||voiceJobById(s.speechCandidate?.jobId)?.status==='QUEUED'))} onClick={()=>void stopCampaign(c.id)}>Stop production</Button>
          <Button size="sm" disabled={disabled} onClick={()=>{setTab('Queue');void run('Checking outputs',()=>inspectAll(c.id));}}>Check rendered audio</Button>
        </div>
        {!!blockers.length&&<p className="text-xs text-amber-400">{blockers.join(' · ')}</p>}{progress&&busy&&<p className="text-xs text-muted">{progress}</p>}
        {!rights&&<label className="flex gap-2 text-xs"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>Confirm usage rights for this campaign</label>}
        <nav aria-label="UGC workspace" className="flex flex-wrap gap-1 border-t border-border pt-2">{(['Storyboard','Assets','Audio','Queue','Final edit'] as const).map(t=><Button key={t} size="sm" variant={tab===t?'primary':'ghost'} disabled={uploading} onClick={()=>{setPick('');setTab(t);}}>{t}</Button>)}</nav>
      </div>
      <fieldset disabled={disabled} className="space-y-3">
      {tab==='Storyboard'&&<>
        <div className="grid gap-3 xl:grid-cols-[minmax(180px,1fr)_minmax(260px,1.4fr)_minmax(260px,1.1fr)]">
          <Card><CardTitle>Storyboard</CardTitle><div className="mt-2 space-y-2">{c.shots.map(x=>{const a=c.assets.find(a=>a.id===(x.firstFrame??x.photo));return <div key={x.id} className={'rounded-lg border p-2 '+(x.id===s.id?'border-accent bg-panel2':'border-border')}><button type="button" className="flex w-full items-center gap-2 text-left" onClick={()=>{setShotId(x.id);setRefChoice('');}}>{a?.fileId&&<LibraryImage fileId={a.fileId} className="h-16 w-12 shrink-0 rounded" contain/>}<span className="min-w-0 flex-1"><b className="text-sm">{x.id} · {x.type==='photo'?'Product photo':x.mode==='dialogue'?'Dialogue':'B-roll'}</b><span className="block text-xs text-muted">{x.startSec}–{x.endSec}s · {x.references.length} refs</span><span className="block text-xs text-sky-400">{ready(x)?'Speech ready':'Speech pending'} · {x.type==='photo'?'Photo insert':videoJob(x)?.status??(x.pending?'Uncertain':'Not queued')}</span>{x.type==='h3'&&x.job&&<span className="block text-xs text-amber-400">{x.audioDirty?'Audio changed — rerender':dialogueVerified(x)?'Audio route ready':'Audio needs verification'}</span>}</span></button></div>;})}</div></Card>
          <Card><CardTitle>{s.id} · Preview</CardTitle><div className="mt-2 flex min-h-48 items-center justify-center rounded-lg bg-black/30 p-2">{videoJob(s)?.status==='SUCCEEDED'?<video key={s.job} controls playsInline className="max-h-[420px] w-full" src={'/api/v1/comfy/jobs/'+s.job+'/video'}/>:c.assets.find(a=>a.id===(s.firstFrame??s.photo))?.fileId?<LibraryImage fileId={c.assets.find(a=>a.id===(s.firstFrame??s.photo))!.fileId!} className="h-[320px] w-full rounded" contain/>:<p className="text-muted">No preview</p>}</div><p className="mt-2 text-xs text-muted">{videoJob(s)?.status==='SUCCEEDED'?'Raw H3 output — post-production narration and music are not included.':s.type==='photo'?'Original photo — no H3 render required.':'Prepared reference image — not generated footage.'}</p><div className="mt-2 flex flex-wrap gap-2">{s.type==='h3'&&<Button variant="primary" disabled={!rights||!h3.data?.ready||!c.videoWorker||!ready(s)||!!routingError(s)||c.assets.some(a=>!a.approved||!a.fileId)||s.pending||!!s.job&&!terminal(videoJob(s))} onClick={()=>void run('Rendering '+s.id,()=>render(c.id,s.id))}>{s.job?'Regenerate shot':'Generate shot'}</Button>}{s.job&&<Button disabled={s.pending} onClick={()=>void run('Inspecting '+s.id,async()=>{await inspect(c.id,s.id);})}>{inspection[c.id+':'+s.id]?.state==='running'?'Inspecting…':'Inspect audio'}</Button>}</div>{inspectionResult(c,s)}{s.pending&&<Notice tone="warn">Admission uncertain; reconcile in job history before retrying.</Notice>}{s.job&&<p className="break-all text-xs text-muted">Job {s.job} · {videoJob(s)?.status??'Not in recent history'} {videoJob(s)?.error}</p>}{videoJob(s)?.status==='SUCCEEDED'&&<label className="mt-2 flex gap-2 text-xs"><input type="checkbox" checked={!!s.accepted&&dialogueVerified(s)} disabled={!dialogueVerified(s)} onChange={e=>shot(c.id,s.id,{accepted:e.target.checked})}/>Accept take after playback and lip-sync/handling review</label>}</Card>
          <Card><CardTitle>{s.id} · Audio routing</CardTitle><p className="mt-2 text-sm">{s.script||'No speech'}</p>{s.voiceJob&&<audio className="my-2 w-full" controls preload="metadata" key={s.voiceJob} src={'/api/v1/comfy/jobs/'+s.voiceJob+'/audio'}/>}<p className="text-xs text-muted">{audio(s)?.status??'No recording'} · {audio(s)?.durationMs??'—'} ms / {s.durationSec*1000} ms {audio(s)?.error}</p>{speechTakes(c,s)}
          {s.type==='h3'&&<div className="mt-3 space-y-2 rounded-lg border border-border p-2">
            <div className="flex items-center justify-between"><b className="text-sm">H3 audio input</b><span className="text-xs text-muted">Max 1 file</span></div>
            <fieldset disabled={s.pending||!!s.job&&!terminal(videoJob(s))} className="space-y-2">
              <Field label="Source"><Select value={audioRoute(s).source} onChange={e=>{const source=e.target.value as AudioSource;changeRoute(c.id,s.id,{audioSource:source,audioLock:source!=='native',...(source==='voice'&&s.mode==='vo'?{editAudio:'clip' as const}: {})});}}><option value="native">H3 native audio (no input)</option><option value="voice">VoiceStudio recording</option><option value="library">Media Library / upload</option></Select></Field>
              {audioRoute(s).source!=='native'&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={audioRoute(s).lock} onChange={e=>changeRoute(c.id,s.id,{audioLock:e.target.checked})}/>Audio Lock — preserve supplied recording</label>}
              {needsVoice(s)&&!s.voiceJob&&<Field label="VoiceStudio script"><Textarea rows={3} value={s.script} disabled={!!s.voiceRequest} onChange={e=>shot(c.id,s.id,{script:e.target.value,accepted:false})}/></Field>}
              <Field label="Audio purpose"><Select value={audioRoute(s).purpose} onChange={e=>changeRoute(c.id,s.id,{audioPurpose:e.target.value as AudioPurpose})}><option value="dialogue">On-camera dialogue</option><option value="narration">Off-screen narration</option><option value="music">Music</option><option value="reference">Natural sound / reference</option></Select></Field>
              {audioRoute(s).source==='library'&&<><Button size="sm" onClick={()=>setPick('shot-audio:'+s.id)}>Choose audio file</Button>{s.audioLibraryId&&<audio controls className="w-full" src={'/api/v1/files/'+s.audioLibraryId+'/stream'}/>}
              {pick==='shot-audio:'+s.id&&<div className="space-y-2"><Button size="sm" onClick={()=>setPick('')}>Close picker</Button><ProfileLibraryPicker kind="AUDIO" selectedIds={[]} disabled={false} onAdded={id=>{changeRoute(c.id,s.id,{audioLibraryId:id});setPick('');}}/><ProfileUpload brandId={brandId} kind="AUDIO" maxFiles={1} disabled={false} onBusyChange={setUploading} onAdded={id=>{changeRoute(c.id,s.id,{audioLibraryId:id});setPick('');}} attachmentHint="One audio file used as H3 input."/></div>}</>}
            </fieldset>
            <p className="text-xs text-muted">{audioRoute(s).source==='native'?'H3 generates its own soundtrack.':audioRoute(s).lock?'Locked audio conditioning; verify the actual rendered output.':'Unlocked reference; H3 may generate different speech or sounds.'}</p>
            {s.audioDirty&&<Notice tone="warn">Audio settings changed. {audioDifferences(s).join(' · ')||'Inspect audio to recover the original settings.'} Existing take and speech are retained.</Notice>}{restoreRenderedRoute(s)&&<Button size="sm" onClick={()=>{const p=restoreRenderedRoute(s);if(p){shot(c.id,s.id,p);setNote(s.id+' restored verified rendered audio settings. Review the existing take.');}}}>Revert to rendered audio</Button>}
            {routingError(s)&&<p className="text-xs text-bad">{routingError(s)}</p>}
          </div>}
          <AudioRoute shot={s} ready={ready(s)}/>{s.diagnosticJob===s.job&&s.diagnostic?.attachedVoiceJobId&&<div className="mt-2 rounded-md border border-border p-2"><b className="text-xs">Original recording actually attached to this H3 take</b><audio controls preload="metadata" className="w-full" src={'/api/v1/comfy/jobs/'+s.diagnostic.attachedVoiceJobId+'/audio'}/>{voiceProvenance(s.diagnostic.attachedVoiceJobId)}<p className="text-xs text-muted">Compare this WAV with the video preview. Same profile metadata does not guarantee identical voice or delivery.</p></div>}
          {s.type==='h3'&&<details className="mt-3 rounded-lg border border-border p-2"><summary className="cursor-pointer text-sm font-medium">Advanced shot settings · {s.references.length} refs</summary><div className="mt-3 space-y-2">        <Field label="H3 binding (automatic by default)"><Select value={defaultBinding(s)} disabled={s.pending||!!s.job&&!terminal(videoJob(s))} onChange={e=>shot(c.id,s.id,{binding:e.target.value==='ref'?'ref':e.target.value==='i2v'?'i2v':undefined})}><option value="ref">All model references (start image is guide only)</option><option value="i2v">One literal start image (other model refs not attached)</option></Select></Field>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{s.references.map((r,i)=>{const a=c.assets.find(a=>a.id===r.asset_id);return <div key={i} className="border border-border rounded p-2"><p className="text-xs">{r.order} · {r.asset_id} · {r.role} · {r.target}</p>{a?.fileId&&<LibraryImage fileId={a.fileId} className="h-20 w-full" contain/>}<p className="text-xs">{a?.approved?'Approved':'Needs approval'}</p>{!s.pending&&(!s.job||terminal(videoJob(s)))&&r.target!=='start_frame'&&<div className="space-y-1"><Select value={r.target} onChange={e=>shot(c.id,s.id,{references:s.references.map((x,j)=>j===i?{...x,target:e.target.value}:x)})}><option value="model_reference">Model reference</option><option value="image_generation_only">Image generation only</option><option value="qa_only">QA only</option><option value="edit_source">Edit source</option></Select><Input value={r.role} onChange={e=>shot(c.id,s.id,{references:s.references.map((x,j)=>j===i?{...x,role:e.target.value}:x)})}/><div className="flex gap-1"><Button size="sm" disabled={i<=1} onClick={()=>{const refs=[...s.references];[refs[i-1],refs[i]]=[refs[i]!,refs[i-1]!];shot(c.id,s.id,{references:refs.map((x,j)=>({...x,order:j+1}))});}}>Up</Button><Button size="sm" onClick={()=>shot(c.id,s.id,{references:s.references.filter((_,j)=>j!==i).map((x,j)=>({...x,order:j+1}))})}>Remove</Button></div></div>}</div>;})}</div>
        {!s.pending&&(!s.job||terminal(videoJob(s)))&&<div className="flex gap-2"><Select value={refChoice} onChange={e=>setRefChoice(e.target.value)}><option value="">Select another registered asset</option>{c.assets.filter(a=>!s.references.some(r=>r.asset_id===a.id)).map(a=><option key={a.id} value={a.id}>{filename(a.path)}</option>)}</Select><Button disabled={!refChoice||!c.assets.some(a=>a.id===refChoice)||s.references.some(r=>r.asset_id===refChoice)} onClick={()=>{shot(c.id,s.id,{references:[...s.references,{asset_id:refChoice,role:'additional reference',target:'model_reference',order:s.references.length+1}]});setRefChoice('');}}>Add reference</Button></div>}
        <Field label="H3 prompt"><Textarea rows={7} value={s.prompt} disabled={s.pending||!!s.job&&!terminal(videoJob(s))} onChange={e=>shot(c.id,s.id,{prompt:e.target.value})}/></Field>
</div></details>}
          {s.type==='photo'&&<><p className="mt-2 text-xs text-muted">Original photo insert · {s.effect}. Narration is added in Final edit.</p>{needsVoice(s)&&!s.voiceJob&&<Field label="VoiceStudio script"><Textarea rows={3} value={s.script} disabled={!!s.voiceRequest} onChange={e=>shot(c.id,s.id,{script:e.target.value})}/></Field>}</>}
          </Card>
        </div>
        <Timeline campaign={c} selected={s.id} onSelect={setShotId}/>
      </>}
      {tab==='Assets'&&<>      <Card><CardTitle>Asset registry</CardTitle><p className="text-xs text-muted">Exact filename matches only. Review each thumbnail before approval. Existing creator reference is inherited when selected.</p>
      {!c.shots.some(s=>s.job||s.pending)&&<ProfileUpload brandId={brandId} kind="IMAGE" disabled={false} onBusyChange={setUploading} onAdded={()=>{}} onUploaded={(id,name)=>{const matches=get(c.id).assets.filter(a=>!a.fileId&&filename(a.path).toLowerCase()===name.toLowerCase());if(matches.length===1)asset(c.id,matches[0]!.id,id);}} attachmentHint="Exact filenames are matched to unbound campaign assets."/>}
      <div className="grid gap-2 sm:grid-cols-4 lg:grid-cols-6">{c.assets.map(a=>{const id=a.fileId||(a.kind==='creator_reference'?profile.data?.referenceFileIds?.[0]:undefined);return <div key={a.id} className="border border-border rounded-lg p-2 space-y-2"><p className="text-xs break-all">{a.id} · {filename(a.path)}</p>{id?<button type="button" className="w-full" onClick={()=>setExpandedAsset(id)}><LibraryImage fileId={id} className="h-24 w-full rounded" contain/></button>:<p>Missing</p>}
      <Button size="sm" disabled={c.shots.some(s=>!!s.job||s.pending)} onClick={()=>setPick(a.id)}>Library</Button>
      {id&&<label className="flex gap-1 text-xs"><input type="checkbox" checked={!!a.approved} disabled={c.shots.some(s=>!!s.job||s.pending)} onChange={e=>patch(c.id,{assets:get(c.id).assets.map(x=>x.id===a.id?{...x,fileId:id,approved:e.target.checked}:x)})}/>Approve reference</label>}</div>;})}</div>
      {pick&&c.assets.some(a=>a.id===pick)&&<div><Button size="sm" onClick={()=>setPick('')}>Close picker</Button><ProfileLibraryPicker kind="IMAGE" selectedIds={[]} disabled={false} onAdded={id=>{asset(c.id,pick,id);setPick('');}}/></div>}
      <ExistingMatches campaign={c} onMatch={(a,id)=>asset(c.id,a,id)}/>
      {!c.shots.some(s=>s.job||s.pending)&&<div className="flex gap-2"><Input value={newAsset} placeholder="Additional reference filename" onChange={e=>setNewAsset(e.target.value)}/><Button disabled={!newAsset.trim()} onClick={()=>{const name=filename(newAsset.trim());if(c.assets.some(a=>filename(a.path).toLowerCase()===name.toLowerCase())){setError('Asset filename already exists.');return;}const id=crypto.randomUUID();patch(c.id,{assets:[...c.assets,{id,kind:'generated_scene',path:name}]});setNewAsset('');setPick(id);}}>Add asset</Button></div>}
      </Card>
</>}
      {tab==='Audio'&&<>{voiceConsistency(c)}<Card><CardTitle>VoiceStudio recordings</CardTitle><div className="my-2 max-w-xl rounded-md border border-border p-3">{voicePicker(c)}<p className="mt-1 text-xs text-muted">Choose the campaign voice here or override it for an individual shot. Existing recordings are unchanged.</p></div><p className="text-xs text-muted">Each H3 shot has one optional audio input. Lock and purpose are independent; choose the route in Storyboard. Final Edit controls whether clip audio or additional narration is retained.</p><div className="divide-y divide-border">{c.shots.map(x=><div key={x.id} className="grid gap-2 py-3 lg:grid-cols-[120px_1fr_260px]"><div><b>{x.id}</b><p className="text-xs text-muted">{x.mode} · {x.durationSec}s</p></div><p className="text-sm">{x.script}</p><div>{x.voiceJob&&<audio controls preload="none" className="w-full" src={'/api/v1/comfy/jobs/'+x.voiceJob+'/audio'}/>}<p className="text-xs">{audio(x)?.status??(!needsVoice(x)?'Not required':'Missing')} · {audio(x)?.durationMs??'—'} ms</p>{speechTakes(c,x)}</div></div>)}</div></Card></>}
      {tab==='Queue'&&<Card><CardTitle>Render queue and diagnostics</CardTitle><p className="text-xs text-muted">Real H3 job receipts; no inferred GPU progress. Audio signal is not proof of correct words or lip-sync.</p>{h3Shots.map(x=><div key={x.id} className="my-2 rounded border border-border p-3"><div className="flex flex-wrap items-center justify-between gap-2"><b>{x.id} · {videoJob(x)?.status??(x.pending?'Admission uncertain':'Not submitted')}</b><div className="flex gap-2"><Button size="sm" disabled={!x.job||x.pending} onClick={()=>void run('Inspecting '+x.id,async()=>{await inspect(c.id,x.id);})}>Inspect audio</Button><Button size="sm" onClick={()=>{setShotId(x.id);setTab('Storyboard');}}>Open shot</Button></div></div><p className="break-all text-xs text-muted">{x.job} {videoJob(x)?.error}</p>{inspectionResult(c,x)}<AudioRoute shot={x} ready={ready(x)}/>{!!x.previousJobs?.length&&<details><summary className="text-xs cursor-pointer">Previous takes ({x.previousJobs.length})</summary>{x.previousJobs.map(j=><a key={j} className="block break-all text-xs text-accent" href={'/api/v1/comfy/jobs/'+j+'/video'} target="_blank" rel="noreferrer">{j}</a>)}</details>}</div>)}</Card>}
      {tab==='Final edit'&&<><Card><CardTitle>Assembly preflight · {assemblyBlockers.length?assemblyBlockers.length+' blockers':'Ready for preview'}</CardTitle><p className="text-xs text-muted">Preview uses existing footage only; manual approval is required for approved export, not preview.</p>{assemblyBlockers.map((x,i)=><div key={i} className="my-1 flex items-start justify-between gap-2 rounded border border-border p-2"><p className="text-sm"><b>{x.shotId??'Campaign'}</b> · {x.message}</p><Button size="sm" onClick={()=>showIssue(x)}>{x.action==='inspect'?'Open audio check':x.action==='render'?'Open shot':x.action==='settings'?'Settings':x.action==='assets'?'Assets':x.action==='queue'?'Queue':'Audio'}</Button></div>)}<p className="text-xs text-muted">{h3Shots.filter(x=>x.accepted&&dialogueVerified(x)).length}/{h3Shots.length} takes manually approved</p></Card><Timeline edit campaign={c} selected={s.id} onSelect={id=>{setShotId(id);setTab('Storyboard');}}/>{c.shots.some(x=>!dialogueVerified(x))&&<Notice tone="warn">Verify required H3 audio renders in Queue before assembly. A successful video job alone does not establish audible speech.</Notice>}      <Card><CardTitle>Final edit · audio tracks</CardTitle><p className="text-xs text-muted">Choose how every clip contributes audio. Locked narration should normally retain clip audio, not add the same recording twice. Mixing native sound under narration retains the entire generated soundtrack, including any unexpected speech.</p>
      <div className="divide-y divide-border">{c.shots.map(x=><div key={x.id} className="grid gap-2 py-3 lg:grid-cols-[90px_1fr_1fr_1fr]"><div><b>{x.id}</b><p className="text-xs text-muted">{x.durationSec}s</p></div><Field label="Final audio"><Select value={audioRoute(x).edit} onChange={e=>shot(c.id,x.id,{editAudio:e.target.value as EditAudio})}>{x.type==='h3'&&<option value="clip">Keep generated clip audio</option>}<option value="narration">Replace with VoiceStudio narration</option>{x.type==='h3'&&<option value="mix">Mix clip sound + narration</option>}<option value="mute">Mute clip</option></Select></Field><Gain label="Clip volume" value={x.clipGain??1} onChange={v=>shot(c.id,x.id,{clipGain:v})}/><Gain label="Narration volume" value={x.narrationGain??1} onChange={v=>shot(c.id,x.id,{narrationGain:v})}/>{routingError(x)&&<p className="text-xs text-bad lg:col-span-4">{routingError(x)}</p>}</div>)}</div>
      {(['music','roomtone','sfx'] as const).map(k=><div key={k}><p>{k} {c[k]?'selected':'not selected'}</p><Button size="sm" onClick={()=>setPick('audio:'+k)}>Choose audio</Button>{c[k]&&<><audio controls src={'/api/v1/files/'+c[k]+'/stream'}/><Gain label="Track volume" fallback={k==='music'?0.12:k==='roomtone'?0.05:0.35} value={c[k==='music'?'musicGain':k==='roomtone'?'roomtoneGain':'sfxGain']??(k==='music'?0.12:k==='roomtone'?0.05:0.35)} onChange={v=>patch(c.id,{[k==='music'?'musicGain':k==='roomtone'?'roomtoneGain':'sfxGain']:v})}/><Button size="sm" onClick={()=>patch(c.id,{[k]:undefined})}>Remove</Button></>}</div>)}
      {pick.startsWith('audio:')&&<ProfileLibraryPicker kind="AUDIO" selectedIds={[]} disabled={false} onAdded={id=>{const k=pick.slice(6);if(['music','roomtone','sfx'].includes(k))patch(c.id,{[k]:id});setPick('');}}/>}
      <Field label="SFX position (seconds; align with accepted footage)"><Input type="number" min={0} max={c.duration} step={0.1} value={c.sfxAt??sfxAt} onChange={e=>{setSfxAt(Number(e.target.value));patch(c.id,{sfxAt:Number(e.target.value)});}}/></Field>
      <Button disabled={disabled} onClick={()=>void run('Assembling preview',()=>assemble(c.id))}>Assemble preview</Button>
      {preview&&<><video controls className="max-h-96" src={preview}/><a className="text-accent" href={preview} download={c.id+'.mp4'}>Download preview MP4</a>{checks.map(check=><label key={check} className="flex gap-2"><input type="checkbox" checked={c.review?.includes(check)??false} onChange={e=>patch(c.id,{review:e.target.checked?[...(c.review??[]),check]:(c.review??[]).filter(x=>x!==check)})}/>{check}</label>)}<p>{c.review?.length===checks.length?'Manual campaign review complete':'Not yet approved'}</p><Button disabled={!!assemblyBlockers.length||h3Shots.some(x=>!x.accepted)||c.review?.length!==checks.length} onClick={()=>setPreviewApproved(true)}>Approve final export</Button>{previewApproved&&!assemblyBlockers.length&&h3Shots.every(x=>x.accepted)&&c.review?.length===checks.length&&<a className="text-accent" href={preview} download={c.id+'-approved.mp4'}>Download approved MP4</a>}</>}
      </Card>
</>}
      </fieldset>
      {settingsOpen&&<Dialog open onClose={()=>setSettingsOpen(false)} title="Campaign settings"><fieldset disabled={disabled}>
      <div className="space-y-3">
      <label className="flex gap-2"><input type="checkbox" checked={rights} onChange={e=>setRights(e.target.checked)}/>I have rights to use these assets, voice and soundtrack.</label>
      <Field label="Production project (created on first generation)"><Select value={c.projectId??''} disabled={c.shots.some(s=>!!s.job||!!s.voiceJob||s.pending||!!s.voiceRequest)} onChange={e=>patch(c.id,{projectId:e.target.value||undefined,projectPending:false})}><option value="">Auto-create</option>{projects.data?.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>
      {c.projectPending&&<Notice tone="warn">Project admission uncertain; select existing project to reconcile.</Notice>}
      <Field label="Video worker"><Select value={c.videoWorker??''} onChange={e=>patch(c.id,{videoWorker:e.target.value})}><option value="">Choose H3 worker</option>{h3.data?.workers.filter(w=>w.enabled).map(w=><option key={w.id} value={w.id}>{w.label}</option>)}</Select></Field>
      {voicePicker(c)}</div>
</fieldset></Dialog>}
      {expandedAsset&&<Dialog open wide onClose={()=>setExpandedAsset('')} title="Reference preview"><LibraryImage fileId={expandedAsset} className="max-h-[70vh] w-full" contain/></Dialog>}
    </>}
  </div>;
}
function ExistingMatches({campaign,onMatch}:{campaign:Campaign;onMatch:(a:string,id:string)=>void}){
  const [query,setQuery]=useState('');
  const library=useApi<{items:LibraryFile[];nextCursor:string|null}>(query?'/library':null,{query:{kind:'IMAGE',availability:'AVAILABLE',q:query,limit:100},keepPreviousData:false});
  const matched=campaign.assets.filter(a=>!a.fileId).map(a=>({a,id:matchAsset(a,library.data?.items??[])})).filter(x=>!!x.id);
  if(campaign.shots.some(s=>s.job||s.pending))return null;
  return <div className="space-y-2"><Input value={query} placeholder="Search Library for matching filenames (e.g. ysl_libre)" onChange={e=>setQuery(e.target.value)}/><Button disabled={!matched.length||!!library.data?.nextCursor} onClick={()=>{for(const m of matched)onMatch(m.a.id,m.id!);}}>Match {matched.length} unique exact filenames</Button>{library.data?.nextCursor&&<p className="text-xs">Narrow search to avoid ambiguous matches.</p>}</div>;
}

function Gain({label,value,onChange,fallback=1}:{label:string;value:number;onChange:(v:number)=>void;fallback?:number}){
  const previous=useRef(value||fallback);
  return <div className="space-y-1"><label className="block text-xs text-muted">{label} · {Math.round(value*100)}%</label><div className="flex items-center gap-2"><input aria-label={label} type="range" min={0} max={2} step={0.05} value={value} onChange={e=>onChange(Number(e.target.value))} className="min-w-0 flex-1"/><Button size="sm" onClick={()=>{if(value===0)onChange(previous.current);else{previous.current=value;onChange(0);}}}>{value===0?'Unmute':'Mute'}</Button></div></div>;
}
function AudioRoute({shot:s,ready}:{shot:Shot;ready:boolean}){
  const route=audioRoute(s),d=s.diagnosticJob===s.job?s.diagnostic:undefined;
  const signal=(v:AudioDiagnostic['output'])=>!v?'Unverified':!v.stream?'No audio stream':v.signal===false?'Near silent':v.signal===true?'Signal detected ('+v.peakDb+' dB peak)':'Unverified signal';
  const rows=[
    ['VoiceStudio',!needsVoice(s)?'Not required':ready?'Recording ready':'Missing / not ready'],
    ['Planned input',s.type==='photo'?'No H3 job':route.source==='native'?'Native generated audio':route.source==='voice'?'VoiceStudio':route.source==='library'?'Library file':'Unknown'],
    ['Saved H3 input',s.type==='photo'?'Not applicable':d?d.attached?'Saved input: '+(d.audioName??d.audioFileId):'No attachment':s.audioReceipt?'Transfer receipt: '+s.audioReceipt.name:'Unverified'],
    ['Requested lock',s.type==='photo'?'Not applicable':route.lock?'ON':'OFF'],
    ['Saved lock',s.type==='photo'?'Not applicable':d?d.lockRequested===null?'Unverified':d.lockRequested?'ON':'OFF':'Unverified (inspect job)'],
    ['Dispatched graph',s.type==='photo'?'Not applicable':d?.dispatch?d.dispatch.matches?'Matched · '+(d.dispatch.expectedName??'No audio input')+' · lock '+(d.dispatch.expectedLock?'ON':'OFF'):'Mismatch — inspect job before rerendering':'Unverified — older or not yet dispatched job'],
    ['Source signal',route.source==='native'?'Not applicable':signal(d?.source??null)],
    ['Source / output mean level',d?.source?.meanDb!=null&&d?.output?.meanDb!=null?d.source.meanDb+' → '+d.output.meanDb+' dBFS ('+(d.output.meanDb-d.source.meanDb).toFixed(1)+' dB change)':'Unverified'],
    ['Waveform comparison',d?.comparison?d.comparison.correlation.toFixed(2)+' correlation · '+d.comparison.offsetMs+' ms offset; '+(d.comparison.correlation>=0.8?'similar waveform':'different waveform — listen'):'Unverified'],
    ['Comparison source',d?.sourceIdentity??'Unverified'],
    ...(d?.sourceError?[['Source check error',d.sourceError]]:[]),
    ['Output audio',s.type==='photo'?'Photo insert':signal(d?.output??null)],
    ['Final edit',route.edit==='clip'?'Keep generated soundtrack':route.edit==='narration'?'Replace with VoiceStudio narration':route.edit==='mix'?'Mix generated sound and narration':'Mute'],
  ];
  return <div className="mt-3 space-y-1 rounded-lg bg-panel2 p-2">{rows.map(([k,v])=><div key={k} className="grid grid-cols-[100px_1fr] gap-2 border-b border-border py-1 text-xs"><span className="text-muted">{k}</span><span className={'break-all '+(/Missing|Blocked|silent|No audio stream/.test(v)?'text-bad':/Unverified/.test(v)?'text-amber-400':'')}>{v}</span></div>)}{s.audioDirty&&<p className="text-xs text-amber-400">Planned input differs from the existing take. Rerender required.</p>}</div>;
}
function Timeline({campaign:c,selected,onSelect,edit=false}:{campaign:Campaign;selected:string;onSelect:(id:string)=>void;edit?:boolean}){
  const rows:{label:string;color:string;value:(s:Shot)=>string}[]=[{label:'Video',value:s=>s.id+' · '+s.durationSec+'s',color:'bg-violet-500/40'}];
  if(edit){rows.push({label:'Clip audio',value:s=>s.type==='h3'&&['clip','mix'].includes(audioRoute(s).edit)?s.id+' · '+Math.round((s.clipGain??1)*100)+'%':'',color:'bg-sky-500/40'},{label:'Narration',value:s=>['narration','mix'].includes(audioRoute(s).edit)?s.id+' · '+Math.round((s.narrationGain??1)*100)+'%':'',color:'bg-cyan-500/30'});}
  else rows.push({label:'H3 audio',value:s=>s.type==='photo'?'':audioRoute(s).source==='native'?'Native':(audioRoute(s).source==='voice'?'Voice':'File')+' · '+(audioRoute(s).lock?'Locked':'Unlocked'),color:'bg-sky-500/40'});
  return <Card><div className="flex justify-between"><CardTitle>{edit?'Final edit timeline':'H3 generation timeline'}</CardTitle><span className="text-xs text-muted">{c.duration}s · planned durations</span></div><div className="mt-3 space-y-1">{rows.map(row=><div key={row.label} className="flex items-center gap-2"><span className="w-20 shrink-0 text-xs text-muted">{row.label}</span><div className="flex min-w-0 flex-1 gap-px">{c.shots.map(s=><button key={s.id} type="button" onClick={()=>onSelect(s.id)} style={{flex:s.durationSec}} className={'min-w-0 truncate rounded px-1 py-2 text-xs '+(row.value(s)?s.type==='photo'&&row.label==='Video'?'bg-amber-500/30':row.color:'bg-panel2 text-muted')+(selected===s.id?' ring-1 ring-accent':'')}>{row.value(s)||'—'}</button>)}</div></div>)}{edit&&(['music','roomtone','sfx'] as const).map(k=><div key={k} className="flex items-center gap-2"><span className="w-20 shrink-0 text-xs text-muted">{k==='roomtone'?'Room tone':k==='sfx'?'SFX':'Music'}</span><div className={'flex-1 rounded px-2 py-1.5 text-xs '+(c[k]?'bg-emerald-500/25':'bg-panel2 text-muted')}>{c[k]?(k==='sfx'?'Placed at '+(c.sfxAt??20.8)+'s':'Selected · post-production'):'Optional · not selected'}</div></div>)}</div><p className="mt-2 text-xs text-muted">{edit?'Post-production only. Final mix is the MP4 output.':'One audio input per H3 shot; locked, unlocked reference or native audio. Photo inserts bypass H3.'}</p></Card>;
}
