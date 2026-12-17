import { animationRenderKey, audioRoute, dialogueVerified, type Campaign, type Shot } from './ugc-v2-model';
import type { StoryboardStatus } from './ugc-storyboard-ui';
export function queueStatus(c: Campaign, s: Shot, status?: string): StoryboardStatus {
  if (s.pending) return { label: 'Submission uncertain', tone: 'warning' };
  if (status === 'QUEUED' || status === 'RUNNING')
    return { label: status === 'QUEUED' ? 'Queued' : 'Rendering', tone: 'active' };
  if (s.type === 'remotion' && s.animationRenderKey !== animationRenderKey(c, s))
    return { label: 'Needs render', tone: 'animation' };
  if (status === 'FAILED') return { label: 'Render failed', tone: 'error' };
  if (status === 'CANCELLED') return { label: 'Cancelled', tone: 'warning' };
  if (s.audioDirty || s.imageDirty) return { label: 'Needs rerender', tone: 'warning' };
  if (!s.job && !s.animationJob)
    return { label: s.type === 'remotion' ? 'Needs render' : 'Not submitted', tone: 'neutral' };
  if (!status) return { label: 'Status unavailable', tone: 'warning' };
  if (status === 'SUCCEEDED')
    return s.type === 'h3' && !dialogueVerified(s)
      ? { label: 'Audio check needed', tone: 'warning' }
      : { label: s.type === 'h3' ? 'Verified' : 'Render ready', tone: 'success' };
  return { label: status, tone: 'neutral' };
}
export function finalAudioLabel(s: Shot) {
  const r = audioRoute(s);
  return r.edit === 'clip'
    ? 'Keep generated soundtrack'
    : r.edit === 'narration'
      ? 'VoiceStudio narration'
      : r.edit === 'mix'
        ? 'Mix clip sound and narration'
        : 'No scene speech / clip audio';
}
export function pendingQueueShot(c: Campaign, s: Shot, status?: string) {
  if (s.pending || s.type === 'photo' || status === 'QUEUED' || status === 'RUNNING') return false;
  if (s.type === 'remotion') return !s.animationJob || s.animationRenderKey !== animationRenderKey(c, s);
  return !s.job || ((s.audioDirty || s.imageDirty) && status === 'SUCCEEDED');
}
