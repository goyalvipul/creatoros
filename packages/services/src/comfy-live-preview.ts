import { sql } from '@creatoros/db';
import { randomUUID } from 'node:crypto';
import { audit } from './audit';
import { conflict, notFound, type Ctx } from './types';

type Preview = {
  media: PreviewMedia | null;
  step: number | null;
  total: number | null;
  node: string | null;
  socket: WebSocket;
  idle: ReturnType<typeof setTimeout>;
};
type PreviewMedia = {
  bytes: Buffer;
  mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'video/mp4';
  revision: string;
};
type Job = { status: string; promptId: string | null; baseUrl: string | null };
type Queue = { queue_running?: unknown[]; queue_pending?: unknown[] };
const sessions = new Map<string, Preview>();
const MAX_IMAGE = 1024 * 1024;
const MAX_ANIMATION = 12 * 1024 * 1024;

/** ComfyUI binary preview messages contain a big-endian event and image format. */
export function decodeComfyPreview(data: ArrayBuffer): string | null {
  if (data.byteLength < 12 || data.byteLength > MAX_IMAGE + 8) return null;
  const view = new DataView(data);
  if (view.getUint32(0) !== 1) return null;
  const format = view.getUint32(4);
  const bytes = Buffer.from(data, 8);
  const jpeg = format === 1 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = format === 2 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (!jpeg && !png) return null;
  return 'data:image/' + (jpeg ? 'jpeg' : 'png') + ';base64,' + bytes.toString('base64');
}

/** KJ's H3 preview widget sends encoded animated WebP or MP4 in its custom event. */
export function decodeKjPreview(data: unknown): PreviewMedia | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { node_id?: unknown; image?: unknown; mime?: unknown };
  if (
    String(d.node_id) !== '21' ||
    typeof d.image !== 'string' ||
    d.image.length > Math.ceil(MAX_ANIMATION / 3) * 4 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(d.image)
  )
    return null;
  const mime = d.mime;
  if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp' && mime !== 'video/mp4')
    return null;
  const bytes = Buffer.from(d.image, 'base64');
  if (bytes.length > MAX_ANIMATION) return null;
  const valid =
    (mime === 'image/jpeg' && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) ||
    (mime === 'image/png' && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
    (mime === 'image/webp' &&
      bytes.toString('ascii', 0, 4) === 'RIFF' &&
      bytes.toString('ascii', 8, 12) === 'WEBP') ||
    (mime === 'video/mp4' && bytes.toString('ascii', 4, 8) === 'ftyp');
  return valid ? { bytes, mime, revision: randomUUID() } : null;
}

async function jobFor(ctx: Ctx, id: string): Promise<Job> {
  const result = await ctx.db.execute(sql`
    select j.status,j.prompt_id as "promptId",w.base_url as "baseUrl"
    from generation_jobs j left join gpu_workers w on w.org_id=j.org_id and w.id::text=j.settings->>'workerId'
    where j.id=${id} and j.org_id=${ctx.orgId} and j.provider='comfyui-h3'`);
  const job = (result as unknown as { rows: Job[] }).rows[0];
  if (!job) throw notFound('H3 job');
  return job;
}

async function queue(origin: string): Promise<{ running: unknown[]; pending: unknown[] }> {
  const res = await fetch(new URL('/queue', origin), {
    signal: AbortSignal.timeout(8000),
    redirect: 'error',
  });
  if (!res.ok) throw conflict('ComfyUI queue is unavailable.');
  const body = (await res.json()) as Queue;
  if (!Array.isArray(body.queue_running) || !Array.isArray(body.queue_pending))
    throw conflict('ComfyUI returned an invalid queue.');
  return { running: body.queue_running, pending: body.queue_pending };
}
const matches = (entry: unknown, promptId: string) => Array.isArray(entry) && entry[1] === promptId;

function close(key: string) {
  const session = sessions.get(key);
  if (!session) return;
  sessions.delete(key);
  clearTimeout(session.idle);
  session.socket.close();
}

function connect(key: string, origin: string, clientId: string, promptId: string): Preview | null {
  const existing = sessions.get(key);
  if (existing) {
    clearTimeout(existing.idle);
    existing.idle = setTimeout(() => close(key), 15000);
    existing.idle.unref();
    return existing;
  }
  if (sessions.size >= 8) return null;
  const url = new URL('/ws', origin);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('clientId', clientId);
  let socket: WebSocket;
  try {
    socket = new WebSocket(url);
  } catch {
    return null;
  }
  socket.binaryType = 'arraybuffer';
  const idle = setTimeout(() => close(key), 15000);
  idle.unref();
  const session: Preview = { media: null, step: null, total: null, node: null, socket, idle };
  sessions.set(key, session);
  socket.onmessage = (event) => {
    if (event.data instanceof ArrayBuffer) {
      const image = decodeComfyPreview(event.data);
      if (image) {
        const mime = image.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png';
        // Keep an animated KJ preview if the standard sampler also emits a still.
        if (!session.media || !['image/webp', 'video/mp4'].includes(session.media.mime))
          session.media = {
            bytes: Buffer.from(image.split(',')[1]!, 'base64'),
            mime,
            revision: randomUUID(),
          };
      }
      return;
    }
    if (typeof event.data !== 'string') return;
    try {
      const message = JSON.parse(event.data) as {
        type?: string;
        data?: {
          prompt_id?: string;
          value?: number;
          max?: number;
          node?: string | null;
          step?: number;
          total?: number;
        };
      };
      if (message.data?.prompt_id && message.data.prompt_id !== promptId) return;
      if (message.type === 'kj_preview_override') {
        const media = decodeKjPreview(message.data);
        if (media) session.media = media;
        if (
          typeof message.data?.step === 'number' &&
          typeof message.data.total === 'number' &&
          message.data.total > 0
        ) {
          session.step = message.data.step;
          session.total = message.data.total;
          session.node = '21';
        }
      }
      if (
        message.type === 'progress' &&
        typeof message.data?.value === 'number' &&
        typeof message.data.max === 'number' &&
        message.data.max > 0
      ) {
        session.step = Math.max(0, message.data.value);
        session.total = message.data.max;
      }
      if (message.type === 'executing' && message.data?.prompt_id === promptId)
        session.node = message.data.node?.slice(0, 120) ?? null;
    } catch {
      // Ignore unrelated or malformed ComfyUI events.
    }
  };
  socket.onclose = () => {
    if (sessions.get(key) === session) {
      clearTimeout(session.idle);
      sessions.delete(key);
    }
  };
  socket.onerror = () => socket.close();
  return session;
}

export async function h3LivePreview(ctx: Ctx, id: string) {
  const job = await jobFor(ctx, id);
  const key = ctx.orgId + ':' + id;
  const empty = { revision: null, mime: null, step: null, total: null, node: null };
  if (job.status !== 'RUNNING' || !job.promptId || !job.baseUrl) {
    close(key);
    return { ...empty, state: job.status === 'QUEUED' ? 'queued' : 'inactive' };
  }
  try {
    const q = await queue(job.baseUrl);
    if (q.running.length !== 1 || !matches(q.running[0], job.promptId)) {
      close(key);
      return { ...empty, state: 'waiting' };
    }
  } catch {
    close(key);
    return { ...empty, state: 'unavailable' };
  }
  const session = connect(key, job.baseUrl, id, job.promptId);
  if (!session) return { ...empty, state: 'unavailable' };
  return {
    revision: session.media?.revision ?? null,
    mime: session.media?.mime ?? null,
    step: session.step,
    total: session.total,
    node: session.node,
    state: session.media ? 'preview' : 'waiting',
  };
}

export async function h3LiveFrame(ctx: Ctx, id: string) {
  const preview = await h3LivePreview(ctx, id);
  const media = sessions.get(ctx.orgId + ':' + id)?.media;
  if (preview.state !== 'preview' || !media) throw notFound('Live preview frame');
  return { bytes: media.bytes, mime: media.mime };
}

/** Stop only the selected H3 job. ComfyUI interrupt may be global, so require one running prompt. */
export async function stopH3LiveRender(ctx: Ctx, id: string) {
  const job = await jobFor(ctx, id);
  if (job.status === 'QUEUED') {
    const result = await ctx.db.execute(sql`update generation_jobs set status='CANCELLED',
      error='Cancelled by owner before dispatch',finished_at=now(),updated_at=now()
      where id=${id} and org_id=${ctx.orgId} and status='QUEUED' returning id`);
    if (!(result as unknown as { rows: unknown[] }).rows.length)
      throw conflict('Job changed while stopping. Refresh and try again.');
  } else if (job.status === 'RUNNING' && job.promptId && job.baseUrl) {
    const q = await queue(job.baseUrl);
    let response: Response;
    if (q.pending.some((item) => matches(item, job.promptId!))) {
      response = await fetch(new URL('/queue', job.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ delete: [job.promptId] }),
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      });
    } else if (q.running.length === 1 && matches(q.running[0], job.promptId)) {
      response = await fetch(new URL('/interrupt', job.baseUrl), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt_id: job.promptId }),
        signal: AbortSignal.timeout(8000),
        redirect: 'error',
      });
    } else throw conflict('Cannot identify this job as the sole running prompt. No interrupt sent.');
    if (!response.ok) throw conflict('ComfyUI refused the stop request.');
    await ctx.db.execute(sql`update generation_jobs set settings=settings||
      '{"cancelRequested":true,"dispatchPaused":true}'::jsonb,updated_at=now()
      where id=${id} and org_id=${ctx.orgId} and status='RUNNING'`);
  } else throw conflict('The render is not confirmed running or queued.');
  close(ctx.orgId + ':' + id);
  await audit(ctx, 'comfy.h3.stop', { type: 'generation_job', id });
  return { accepted: true };
}
