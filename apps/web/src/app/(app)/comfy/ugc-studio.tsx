'use client';

import { useEffect, useRef, useState } from 'react';
import { post, useApi } from '@/lib/api';
import { useWorkspace } from '@/lib/workspace';
import { Button, Card, CardTitle, Field, Input, Notice, Select, Textarea } from '@/components/ui';
import { LibraryImage } from '@/components/library-image';
import { UgcV2Studio } from './ugc-v2-studio';
import { ProfileFileLabel } from '../settings/creator-production-assets';
import { UgcReferencePicker, type ReferenceSource } from './ugc-reference-picker';
import { importUgc, mergeUgc, speechFits, type UgcCampaign, type UgcSegment } from './ugc-model';

type Voice = { id: string; name: string; revision: string };
type VoiceWorker = { id: string; label: string; available: boolean; profiles: Voice[] };
type VoiceJob = { id: string; status: string; durationMs?: number; text: string; profileName: string; error?: string };
type H3Job = { id: string; status: string; projectId?: string; error?: string };
type Profile = { referenceFileIds: string[]; characterNotes?: string; productionDefaults?: {
  voiceStudio?: { workerId: string; profileId: string; profileRevision: string; speed: number } | null;
} };
type LibraryFile = { id: string; fileName: string };
const empty = { campaigns: [] as UgcCampaign[] };
const slotLabels = ['Campaign look', 'Original product front', 'Original product detail'];
const modes = { dialogue: 'Dialogue / lip-sync on', vo: 'Narration / lip-sync off', nat: 'Natural sound' };

export function UgcStudio() {
  const workspace = useWorkspace();
  const [version,setVersion]=useState<'v2'|'legacy'>('v2');
  if (!workspace.id) return <p className="p-4 text-sm text-muted">Select a creator workspace first.</p>;
  return <div><div className="flex gap-2 p-3"><Button variant={version==='v2'?'primary':'secondary'} onClick={()=>setVersion('v2')}>UGC V2</Button><Button variant={version==='legacy'?'primary':'secondary'} onClick={()=>setVersion('legacy')}>Legacy campaigns</Button></div>{version==='v2'?<UgcV2Studio key={workspace.id} brandId={workspace.id} brandName={workspace.brand?.name??'Creator'}/>:<UgcWorkspace key={workspace.id} brandId={workspace.id} brandName={workspace.brand?.name??'Creator'}/>}</div>;
}

function UgcWorkspace({ brandId, brandName }: { brandId: string; brandName: string }) {
  const storageKey = 'cos-ugc-v1:' + brandId;
  const [campaigns, setCampaigns] = useState<UgcCampaign[]>([]);
  const current = useRef<UgcCampaign[]>([]);
  const lock = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [activeId, setActiveId] = useState('');
  const [segment, setSegment] = useState(0);
  const [search, setSearch] = useState('');
  const [referencePicker, setReferencePicker] = useState<{ campaignId: string; slot: number; source: ReferenceSource } | null>(null);
  const [referenceUploading, setReferenceUploading] = useState(false);
  const [audioQuery, setAudioQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [rights, setRights] = useState(false);
  const profile = useApi<Profile>('/ai/profile/effective', { query: { brandId }, keepPreviousData: false });
  const voices = useApi<VoiceWorker[]>('/comfy/voicestudio/workers', { refreshInterval: 10000 });
  const voiceJobs = useApi<VoiceJob[]>('/comfy/voicestudio/creators/' + brandId + '/jobs', { refreshInterval: 3000, keepPreviousData: false });
  const h3 = useApi<{ ready: boolean; blockReason?: string; workers: { id: string; label: string; enabled: boolean }[]; jobs: H3Job[] }>('/comfy/h3', { refreshInterval: 5000 });
  const projects = useApi<{ id: string; title: string }[]>('/projects', { query: { brandId }, keepPreviousData: false });
  const audioFiles = useApi<{ items: LibraryFile[] }>(activeId ? '/library' : null, { query: { kind: 'AUDIO', q: audioQuery, limit: 40 }, keepPreviousData: false });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      const saved = raw ? JSON.parse(raw) as typeof empty : empty;
      if (!Array.isArray(saved.campaigns)) throw new Error('Invalid local campaign data.');
      current.current = saved.campaigns;
      setCampaigns(saved.campaigns);
    } catch {
      setError('Cannot read saved campaigns. Import a JSON manifest again.');
    }
    setLoaded(true);
  }, [storageKey]);
  function persist(next: UgcCampaign[]) {
    // Persist before any job admission. Do not silently proceed if local storage is unavailable.
    localStorage.setItem(storageKey, JSON.stringify({ campaigns: next }));
    current.current = next;
    setCampaigns(next);
  }
  function patch(id: string, update: Partial<UgcCampaign>) {
    persist(current.current.map(c => c.id === id ? { ...c, ...update } : c));
  }
  function patchSegment(id: string, index: number, update: Partial<UgcSegment>) {
    const c = current.current.find(x => x.id === id);
    if (!c) throw new Error('Campaign missing.');
    patch(id, { segments: c.segments.map((s, i) => i === index ? { ...s, ...update } : s) });
  }
  async function action(label: string, run: () => Promise<void>) {
    if (lock.current || referenceUploading || referencePicker) return;
    lock.current = true;
    setBusy(label); setError(''); setMessage('');
    try { await run(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Operation failed.'); }
    finally { lock.current = false; setBusy(''); }
  }
  async function importFile(file: File) {
    if (file.size > 5 * 1024 * 1024) throw new Error('JSON must be at most 5 MiB.');
    const incoming = importUgc(JSON.parse(await file.text()));
    const next = mergeUgc(current.current, incoming);
    persist(next);
    setSelected(incoming.map(c => c.id));
    setMessage('Imported ' + (next.length - campaigns.length) + ' new campaigns; existing IDs kept.');
  }
  function getCampaign(id: string) {
    const c = current.current.find(x => x.id === id);
    if (!c) throw new Error('Campaign missing.');
    return c;
  }
  async function ensureProject(id: string) {
    const c = getCampaign(id);
    if (c.projectId && projects.data?.some(p => p.id === c.projectId)) return c.projectId;
    // Do not silently create duplicates if the project admission result is uncertain.
    throw new Error(c.title + ': select or create a production project before generating.');
  }
  function chosenVoice(c: UgcCampaign) {
    const def = profile.data?.productionDefaults?.voiceStudio;
    const worker = (voices.data ?? []).find(w => w.id === (c.voiceWorkerId ?? def?.workerId));
    const voice = worker?.profiles.find(v => v.id === (c.voiceId ?? def?.profileId)
      && v.revision === (c.voiceRevision ?? def?.profileRevision));
    return { worker, voice, speed: c.speed ?? def?.speed ?? 1 };
  }
  const lookupJob = (s: UgcSegment) => voiceJobs.data?.find(j => j.id === s.voiceJobId);
  function ready(s: UgcSegment) {
    if (s.mode === 'nat') return true;
    if (s.audioFileId) return speechFits(s, s.audioDurationMs);
    const job = lookupJob(s);
    return job?.status === 'SUCCEEDED' && speechFits(s, job.durationMs);
  }
  function editable(c: UgcCampaign) {
    return !c.renderPending && !c.renderId;
  }
  async function queueAudio(id: string, only?: number) {
    const initial = getCampaign(id);
    if (!editable(initial)) throw new Error('Campaign already has a render. Export it or create a new campaign for a revision.');
    const projectId = await ensureProject(id);
    const { worker, voice, speed } = chosenVoice(initial);
    if (!rights || !worker?.available || !voice) throw new Error(initial.title + ': select an available saved voice and confirm rights.');
    for (let i = 0; i < initial.segments.length; i++) {
      if (only !== undefined && i !== only) continue;
      const s = getCampaign(id).segments[i]!;
      if (s.mode === 'nat' || s.audioFileId || s.voiceJobId) continue;
      if (!s.script.trim()) throw new Error('Missing speech for segment ' + (i + 1));
      const requestId = s.voiceRequestId || crypto.randomUUID();
      patchSegment(id, i, { voiceRequestId: requestId });
      // Existing VoiceStudio request ID provides replay-safe admission.
      const response = await post<{ job: { id: string } }>('/comfy/audio/voicestudio', {
        requestId, workerId: worker.id, projectId, brandId, profileId: voice.id,
        profileRevision: voice.revision, text: s.script, speed, rightsConfirmed: true,
      });
      patchSegment(id, i, { voiceJobId: response.job.id });
    }
  }
  async function uploadAudio(workerId: string, jobId: string) {
    const result = await fetch('/api/v1/comfy/jobs/' + encodeURIComponent(jobId) + '/audio', { credentials: 'same-origin' });
    if (!result.ok) throw new Error('Could not retrieve generated speech.');
    const blob = await result.blob();
    if (!blob.size) throw new Error('Empty generated audio.');
    const data = new FormData();
    data.append('file', blob, 'ugc-' + jobId + '.wav');
    const res = await fetch('/api/v1/comfy/workers/' + encodeURIComponent(workerId) + '/upload?kind=audio', {
      method: 'POST', body: data, credentials: 'same-origin',
      headers: { 'x-requested-with': 'creatoros', accept: 'application/json' },
    });
    const response = await res.json().catch(() => null) as { data?: { name?: string }; error?: { message?: string } } | null;
    if (!res.ok || !response?.data?.name) throw new Error(response?.error?.message ?? 'Audio transfer failed.');
    return response.data.name;
  }
  async function chooseLibraryAudio(id: string, index: number, fileId: string) {
    if (!fileId) { patchSegment(id, index, { audioFileId: undefined, audioDurationMs: undefined }); return; }
    // Browser media metadata is for the pilot UI. The production worker still validates its input.
    const audio = document.createElement('audio');
    audio.preload = 'metadata';
    const duration = await new Promise<number>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Audio metadata timed out.')), 15000);
      audio.onloadedmetadata = () => { clearTimeout(timeout); resolve(audio.duration); };
      audio.onerror = () => { clearTimeout(timeout); reject(new Error('Audio cannot be read.')); };
      audio.src = '/api/v1/files/' + encodeURIComponent(fileId) + '/stream';
    });
    audio.removeAttribute('src');
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Audio has no measured duration.');
    patchSegment(id, index, { audioFileId: fileId, audioDurationMs: Math.ceil(duration * 1000), voiceJobId: undefined, voiceRequestId: undefined });
  }
  async function queueVideo(id: string) {
    const c = getCampaign(id);
    if (!editable(c)) throw new Error('Render already submitted or its admission is uncertain. Check H3 history.');
    const projectId = await ensureProject(id);
    if (!h3.data?.ready || !h3.data.workers.some(w => w.id === c.videoWorkerId && w.enabled)) throw new Error(c.title + ': select a valid H3 worker.');
    const p1 = profile.data?.referenceFileIds?.[0];
    if (!p1 || c.refs.some(r => !r)) throw new Error(c.title + ': select all reference images.');
    if (!rights) throw new Error('Confirm usage rights first.');
    if (c.segments.some(s => !s.prompt.trim())) throw new Error('Every segment needs an H3 prompt.');
    if (!c.segments.every(ready)) throw new Error(c.title + ': all speech must be available and fit its segment.');
    const workerId = c.videoWorkerId!;
    const refs = [p1, ...c.refs].map(fileId => ({ fileId, uploadName: null, uploadWorkerId: null, shared: true }));
    const segments: Array<{ continuity: UgcSegment['continuity']; taskMode: 'ref'; refImageSize: 'max'; prompt: string; durationSec: number; images: typeof refs; audioFileId: string | null; audioUploadName: string | null; audioUploadWorkerId: string | null; audioLocked: boolean; audioTrim: boolean; audioStartSec: null; audioUseSec: null }> = [];
    for (let i = 0; i < c.segments.length; i++) {
      const s = c.segments[i]!;
      const dialogue = s.mode === 'dialogue';
      const uploadName = dialogue && !s.audioFileId ? await uploadAudio(workerId, s.voiceJobId!) : null;
      segments.push({
        continuity: i === 0 ? 'shot' : s.continuity, taskMode: 'ref', refImageSize: 'max',
        prompt: 'References: <Picture 1> creator identity; <Picture 2> campaign look; <Picture 3> exact product front; <Picture 4> product detail. ' +
          s.prompt + (dialogue ? ' Speak only the attached dialogue, lip movements synchronized to the audio.' : ' No speech, no mouth movements; any narration is mixed after rendering.'),
        durationSec: s.durationSec, images: refs,
        audioFileId: dialogue ? s.audioFileId || null : null, audioUploadName: uploadName,
        audioUploadWorkerId: uploadName ? workerId : null, audioLocked: dialogue, audioTrim: false,
        audioStartSec: null, audioUseSec: null,
      });
    }
    // Persist a pending marker before the non-idempotent render submission. Never auto-replay.
    patch(id, { renderPending: true });
    const response = await post<{ job: { id: string } }>('/comfy/ugc/h3/generate', {
      projectId, workerId, imageFileId: p1, imageUploadName: null, imageUploadWorkerId: null,
      prompt: segments[0]!.prompt, aspectRatio: '9:16', megapixels: c.megapixels ?? 1,
      upscaleBy: c.upscaleBy ?? 1.5, audioLocked: segments.some(s => s.audioLocked),
      shareAudio: false, shareVideo: false, videoLocked: false, segments,
    });
    patch(id, { renderId: response.job.id, renderPending: false });
  }
  async function batch(kind: 'audio' | 'video', ids: string[]) {
    const problems: string[] = [];
    for (const id of ids) {
      try { if (kind === 'audio') await queueAudio(id); else await queueVideo(id); }
      catch (e) { problems.push(getCampaign(id).title + ': ' + (e instanceof Error ? e.message : 'Failed')); }
    }
    await Promise.all([voiceJobs.mutate(), h3.mutate()]);
    setMessage('Finished admission for ' + (ids.length - problems.length) + ' of ' + ids.length + ' campaigns. Check actual job status below.');
    if (problems.length) setError(problems.join('\n'));
  }
  const active = campaigns.find(c => c.id === activeId);
  const pickerCampaign = campaigns.find(c => c.id === referencePicker?.campaignId);
  const s = active?.segments[segment];
  const selectedVoice = active ? chosenVoice(active) : undefined;
  const filtered = campaigns.filter(c => (c.brand + ' ' + c.product).toLowerCase().includes(search.toLowerCase()));
  const speechCount = campaigns.reduce((n,c) => n + c.segments.filter(s => s.mode !== 'nat').length,0);
  const selectedJob = active?.renderId ? h3.data?.jobs.find(j => j.id === active.renderId) : undefined;
  if (!loaded) return <p className="p-4 text-sm text-muted">Loading UGC campaigns…</p>;
  return (
    <div className="space-y-4 p-3 sm:p-5" data-testid="ugc-studio">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-xl font-semibold">UGC Studio</h2><p className="text-sm text-muted">{brandName} · audio-first commercial campaigns</p></div>
        <Button disabled={!!busy} onClick={() => void action('Creating draft', async () => {
          const id = crypto.randomUUID();
          const draft: UgcCampaign = { id, brand: 'New brand', product: 'New product', title: 'New UGC campaign', projectId: '', refs: ['', '', ''], referenceNames: ['P2','P3','P4'], segments: [{ durationSec: 9, continuity: 'shot', mode: 'dialogue', script: '', prompt: '' }] };
          persist([...current.current, draft]); setActiveId(id); setSegment(0);
        })}>New campaign</Button>
        <label className="text-sm">Import JSON <input type="file" accept=".json,application/json" disabled={!!busy} onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ''; if (file) void action('Importing', () => importFile(file));
        }} /></label>
      </div>
      <Notice>First production pilot: drafts are saved in this browser for this creator. Audio and H3 jobs use the real server queues. Narration is exported for final mixing; automatic mixing and unattended batch continuation are not enabled yet.</Notice>
      {error && <p role="alert" className="whitespace-pre-wrap text-sm text-bad">{error}</p>}
      {message && <p role="status" className="text-sm">{message}</p>}
      {busy && <p role="status" className="text-sm text-muted">{busy}…</p>}
      <div className="grid grid-cols-3 gap-2">{[['Campaigns', campaigns.length], ['Speech files', speechCount], ['H3 segments', campaigns.reduce((n,c) => n+c.segments.length,0)]].map(([label,value]) =>
        <Card key={label}><p className="text-xs text-muted">{label}</p><p className="text-2xl font-semibold">{value}</p></Card>
      )}</div>
      <Card>
        <CardTitle>Campaigns</CardTitle>
        <Input value={search} placeholder="Search brands or products" onChange={e => setSearch(e.target.value)} />
        <label className="my-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={rights} onChange={e => setRights(e.target.checked)} disabled={!!busy} /> I have rights to use the selected voices and product references.</label>
        <div className="flex flex-wrap gap-2">
          <Button disabled={!!busy} onClick={() => setSelected(campaigns.map(c => c.id))}>Select all</Button>
          <Button disabled={!!busy || !selected.length || !rights} onClick={() => void action('Queueing audio', () => batch('audio',selected))}>Generate selected audio</Button>
          <Button disabled={!!busy || !selected.length || !rights} onClick={() => void action('Queueing H3', () => batch('video',selected))}>Generate ready videos</Button>
        </div>
        <div className="mt-3 divide-y divide-border">
          {filtered.map(c => {
            const job = h3.data?.jobs.find(j => j.id === c.renderId);
            return <div key={c.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <input aria-label={'Select ' + c.title} type="checkbox" checked={selected.includes(c.id)} disabled={!!busy} onChange={e => setSelected(old => e.target.checked ? [...old,c.id] : old.filter(x => x !== c.id))} />
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => {setActiveId(c.id);setSegment(0);}}><b>{c.brand}</b><p className="text-xs text-muted">{c.product}</p></button>
              <span>{c.segments.reduce((n,s) => n+s.durationSec,0)}s · {c.segments.filter(ready).length}/{c.segments.length} audio ready</span>
              <span className="text-xs text-muted">{job?.status ?? (c.renderPending ? 'Admission uncertain' : c.renderId ? 'Queued (check history)' : 'Draft')}</span>
            </div>;
          })}
          {!filtered.length && <p className="py-3 text-sm text-muted">Import the branded UGC manifest to begin.</p>}
        </div>
      </Card>
      {active && s && <Card>
        <CardTitle>{active.title}</CardTitle>
        <p className="mb-3 text-xs text-muted">Creator inherited: {brandName}. All segments are submitted together as one H3 timeline.</p>
        <fieldset disabled={!!busy || !editable(active)} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Campaign name"><Input value={active.title} maxLength={200} onChange={e => patch(active.id,{title:e.target.value})}/></Field>
            <Field label="Brand"><Input value={active.brand} maxLength={200} onChange={e => patch(active.id,{brand:e.target.value})}/></Field>
            <Field label="Product"><Input value={active.product} maxLength={200} onChange={e => patch(active.id,{product:e.target.value})}/></Field>
            <Field label="Production project"><Select value={active.projectId} onChange={e => patch(active.id,{projectId:e.target.value})}><option value="">Select project</option>{projects.data?.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>
            <Button disabled={!!active.projectId} onClick={() => void action('Creating project',async () => {
              const p = await post<{id:string}>('/projects',{title:active.title,type:'OTHER',brandId});
              patch(active.id,{projectId:p.id}); await projects.mutate();
            })}>Create production project</Button>
            <Field label="Video worker"><Select value={active.videoWorkerId ?? ''} onChange={e => patch(active.id,{videoWorkerId:e.target.value})}><option value="">Select H3 worker</option>{h3.data?.workers.filter(w => w.enabled).map(w => <option key={w.id} value={w.id}>{w.label}</option>)}</Select></Field>
            <Field label="VoiceStudio worker"><Select value={selectedVoice?.worker?.id ?? ''} onChange={e => patch(active.id,{voiceWorkerId:e.target.value,voiceId:'',voiceRevision:'',segments:active.segments.map(s => ({...s,voiceJobId:undefined,voiceRequestId:undefined}))})}><option value="">Select audio worker</option>{voices.data?.filter(w => w.available).map(w => <option key={w.id} value={w.id}>{w.label}</option>)}</Select></Field>
            <Field label="Saved voice (creator default or override)"><Select value={selectedVoice?.voice?.id ?? ''} onChange={e => {
              const voice = selectedVoice?.worker?.profiles.find(v => v.id===e.target.value);
              patch(active.id,{voiceId:voice?.id ?? '',voiceRevision:voice?.revision ?? '',segments:active.segments.map(s => ({...s,voiceJobId:undefined,voiceRequestId:undefined}))});
            }}><option value="">Select voice</option>{selectedVoice?.worker?.profiles.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</Select></Field>
            <Field label="Voice speed"><Input type="number" min={0.75} max={1.25} step={0.05} value={selectedVoice?.speed ?? 1} onChange={e => {
              const speed = Number(e.target.value); if (speed >= .75 && speed <= 1.25) patch(active.id,{speed,segments:active.segments.map(s => ({...s,voiceJobId:undefined,voiceRequestId:undefined}))});
            }}/></Field>
            <Field label="Megapixels"><Select value={active.megapixels ?? 1} onChange={e => patch(active.id,{megapixels:Number(e.target.value)})}>{[.5,1,1.5].map(n => <option key={n}>{n}</option>)}</Select></Field>
            <Field label="Upscale"><Select value={active.upscaleBy ?? 1.5} onChange={e => patch(active.id,{upscaleBy:Number(e.target.value)})}>{[1,1.5,2].map(n => <option key={n}>{n}</option>)}</Select></Field>
          </div>
          <CardTitle>Shared references</CardTitle>
          <p className="text-sm text-muted">Choose original images from the Library or upload them directly. These four references are shared by every H3 segment.</p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="min-w-0 space-y-2 rounded-lg border border-border p-2">
              <p className="text-sm font-medium">P1 · Creator identity</p>
              {profile.data?.referenceFileIds?.[0] ? <LibraryImage fileId={profile.data.referenceFileIds[0]} alt="Creator identity" className="aspect-square rounded-lg" contain /> : <p className="text-xs text-bad">No canonical reference configured.</p>}
              <p className="text-xs text-muted">Inherited from the creator profile.</p>
            </div>
            {active.refs.map((id, i) => (
              <div key={i} className="min-w-0 space-y-2 rounded-lg border border-border p-2">
                <p className="text-sm font-medium">P{i+2} · {slotLabels[i]}</p>
                {id ? (
                  <>
                    <LibraryImage fileId={id} alt={slotLabels[i]!} className="aspect-square rounded-lg" contain />
                    <ProfileFileLabel fileId={id} />
                  </>
                ) : (
                  <button type="button" className="grid aspect-square w-full place-items-center rounded-lg border border-dashed border-border bg-panel2 text-sm text-muted"
                    onClick={() => setReferencePicker({ campaignId: active.id, slot: i, source: 'library' })}>
                    + Add image
                  </button>
                )}
                <p className="break-all text-xs text-muted">Expected: {active.referenceNames[i]}</p>
                <div className="flex flex-wrap gap-1">
                  <Button type="button" size="sm" onClick={() => setReferencePicker({ campaignId: active.id, slot: i, source: 'library' })}>Library</Button>
                  <Button type="button" size="sm" onClick={() => setReferencePicker({ campaignId: active.id, slot: i, source: 'upload' })}>Upload</Button>
                  {id && <Button type="button" size="sm" variant="ghost" onClick={() => patch(active.id,{refs:active.refs.map((x,j) => i===j?'':x)})}>Remove</Button>}
                </div>
              </div>
            ))}
          </div>
          <CardTitle>Campaign timeline</CardTitle>
          <div className="flex flex-wrap gap-2">
            <Button disabled={active.segments.length>=8} onClick={() => {patch(active.id,{segments:[...active.segments,{durationSec:9,continuity:'context',mode:'nat',script:'',prompt:''}]});setSegment(active.segments.length);}}>Add segment</Button>
            <Button disabled={active.segments.length<=1} onClick={() => {patch(active.id,{segments:active.segments.filter((_,i)=>i!==segment).map((item,i)=>i===0?{...item,continuity:'shot'}:item)});setSegment(0);}}>Remove selected segment</Button>
          </div>
          <div className="flex flex-wrap gap-2">{active.segments.map((item,i) => <button type="button" key={i} onClick={() => setSegment(i)} className={'rounded-lg border p-2 text-left text-sm ' + (i===segment?'border-accent bg-panel2':'border-border')}>
            <span className="block font-semibold">S{i+1} · {item.durationSec}s · {item.continuity}</span><span className="block text-xs text-muted">{modes[item.mode]}</span><span className="text-xs">{ready(item)?'Audio ready':lookupJob(item)?.status ?? 'Needs audio'}</span>
          </button>)}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Duration (1–10s)"><Input type="number" min={1} max={10} value={s.durationSec} onChange={e => {const d=Number(e.target.value);if(d>=1&&d<=10)patchSegment(active.id,segment,{durationSec:d});}}/></Field>
            <Field label="Audio mode"><Select value={s.mode} onChange={e => patchSegment(active.id,segment,{mode:e.target.value as UgcSegment['mode'],voiceJobId:undefined,voiceRequestId:undefined,audioFileId:undefined,audioDurationMs:undefined})}>{Object.entries(modes).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
          </div>
          {s.mode!=='nat' && <>
            <Field label="VoiceStudio script"><Textarea rows={3} value={s.script} onChange={e => patchSegment(active.id,segment,{script:e.target.value,voiceJobId:undefined,voiceRequestId:undefined,audioFileId:undefined,audioDurationMs:undefined})}/></Field>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!rights || !!s.audioFileId || !!s.voiceJobId} onClick={() => void action('Queueing segment speech',async () => {await queueAudio(active.id,segment);await voiceJobs.mutate();})}>Generate segment audio</Button>
              <Button disabled={!!s.voiceJobId && (!lookupJob(s) || ['QUEUED','RUNNING'].includes(lookupJob(s)!.status))} onClick={() => patchSegment(active.id,segment,{voiceJobId:undefined,voiceRequestId:undefined,audioFileId:undefined,audioDurationMs:undefined})}>Clear / regenerate audio</Button>
            </div>
            <Input value={audioQuery} placeholder="Search existing indexed audio" onChange={e => setAudioQuery(e.target.value)}/>
            <Select value={s.audioFileId ?? ''} onChange={e => void action('Measuring selected audio',() => chooseLibraryAudio(active.id,segment,e.target.value))}><option value="">Use generated speech instead</option>{s.audioFileId && !audioFiles.data?.items.some(f=>f.id===s.audioFileId) && <option value={s.audioFileId}>Selected audio</option>}{audioFiles.data?.items.map(f => <option key={f.id} value={f.id}>{f.fileName}</option>)}</Select>
            {s.audioFileId ? <audio controls preload="none" src={'/api/v1/files/'+s.audioFileId+'/stream'}/> : lookupJob(s)?.status==='SUCCEEDED' && <audio controls preload="none" src={'/api/v1/comfy/jobs/'+s.voiceJobId+'/audio'}/>}
            <p className="text-xs text-muted">{s.audioDurationMs ?? lookupJob(s)?.durationMs ?? 'Not measured'} ms · {ready(s)?'Fits segment':'Speech must fit segment before H3'} {lookupJob(s)?.error}</p>
          </>}
          <Field label="MiniMax H3 prompt"><Textarea rows={5} value={s.prompt} onChange={e => patchSegment(active.id,segment,{prompt:e.target.value})}/></Field>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!rights} onClick={() => void action('Queueing campaign audio',() => batch('audio',[active.id]))}>Generate all audio</Button>
            <Button disabled={!rights || !active.segments.every(ready)} onClick={() => void action('Queueing full campaign',() => batch('video',[active.id]))}>Generate full H3 video</Button>
          </div>
        </fieldset>
        {active.renderPending && <Notice tone="warn">Render admission uncertain. Do not resubmit until you inspect H3 history and reconcile this project.</Notice>}
        {active.renderId && <div className="mt-3 space-y-2"><p className="text-sm">H3 job {active.renderId} · {selectedJob?.status ?? 'Check H3 history'}</p>
          {selectedJob?.status==='SUCCEEDED' && <video className="max-h-96" controls preload="metadata" src={'/api/v1/comfy/jobs/'+active.renderId+'/video'}/>}
          <p className="text-xs text-muted">{selectedJob?.error} Rendered footage is not a reviewed final ad. Mix narration at its segment offset and review product and lip-sync before export.</p>
          <a className="text-accent" href="/comfy#h3">Open H3 history</a>
          {selectedJob && ['SUCCEEDED','FAILED','CANCELLED'].includes(selectedJob.status) && <Button disabled={!!busy} onClick={() => void action('Creating revision',async () => {
            const id=crypto.randomUUID();
            persist([...current.current,{...active,id,title:active.title+' (revision)',renderId:undefined,renderPending:false}]);setActiveId(id);setSegment(0);
          })}>Create revision, reuse audio</Button>}
        </div>}
        <div className="mt-3 space-y-1">{active.segments.map((item,i)=>item.mode==='vo' && ready(item) ? <a key={i} className="block text-sm text-accent" href={item.audioFileId?'/api/v1/files/'+item.audioFileId+'/stream':'/api/v1/comfy/jobs/'+item.voiceJobId+'/audio'} target="_blank" rel="noreferrer">Narration S{i+1} · starts at {active.segments.slice(0,i).reduce((n,x)=>n+x.durationSec,0)}s</a>:null)}</div>
      </Card>}
      {referencePicker && pickerCampaign && (
        <UgcReferencePicker
          key={referencePicker.campaignId + ':' + referencePicker.slot}
          brandId={brandId}
          label={'P' + (referencePicker.slot + 2) + ' · ' + slotLabels[referencePicker.slot]}
          expectedName={pickerCampaign.referenceNames[referencePicker.slot] ?? 'Original image'}
          initialSource={referencePicker.source}
          value={pickerCampaign.refs[referencePicker.slot] ?? ''}
          onBusyChange={setReferenceUploading}
          onClose={() => setReferencePicker(null)}
          onChange={(fileId) => {
            const campaign = getCampaign(referencePicker.campaignId);
            if (!editable(campaign)) throw new Error('Cannot change a submitted campaign.');
            patch(campaign.id, { refs: campaign.refs.map((id, i) => i === referencePicker.slot ? fileId : id) });
          }}
        />
      )}
    </div>
  );
}
