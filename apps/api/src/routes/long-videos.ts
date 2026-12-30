import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  addLongVideoFromLibrary,
  listLongVideoAnimationRenders,
  useLongVideoAnimation,
  addLongVideoRef,
  cancelLongVideoScene,
  resetLongVideoGpuAssignments,
  createLongVideo,
  deleteLongVideo,
  deleteLongVideoScene,
  badRequest,
  forbidden,
  getLongVideo,
  importLongVideoPlan,
  listLongVideos,
  longVideoClipParts,
  openLongVideoFile,
  repairLongVideoPreview,
  openLtxVideo,
  queueLongVideoScene,
  rebalanceLongVideo,
  removeLongVideoRef,
  requestLongVideoExport,
  saveLongVideoAudio,
  saveLongVideoSceneAudio,
  openLongVideoSceneAudio,
  setLongVideoBatch,
  splitLongVideoScene,
  unauthorized,
  updateLongVideo,
  updateLongVideoScene,
  undoLongVideoResize,
  addLongVideoMotion,
} from '@creatoros/services';
import { attachmentHeaders } from '../attachment';
import { ctxFor, originAllowed, type AppDeps } from '../http';
import { zipStored } from '../zip-store';
import { videoByteRange } from '../video-byte-range';

const idParam = z.object({ id: z.string().uuid() });
const sceneParam = z.object({ id: z.string().uuid(), sceneId: z.string().uuid() });

function editor(req: FastifyRequest, deps: AppDeps) {
  if (!req.session) throw unauthorized();
  if (req.session.role === 'VIEWER') throw forbidden();
  if (req.headers['x-requested-with'] !== 'creatoros' || !originAllowed(req, deps))
    throw forbidden('Cross-site request blocked (CSRF protection).');
}

export function longVideoRoutes(app: FastifyInstance, deps: AppDeps) {
  app.get('/long-videos/:id/animations', async (req) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    return {
      data: await listLongVideoAnimationRenders(ctxFor(deps, req), id),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });
  app.post('/long-videos/:id/scenes/:sceneId/animation', async (req) => {
    editor(req, deps);
    if (req.session?.role !== 'OWNER') throw forbidden();
    const { id, sceneId } = sceneParam.parse(req.params);
    const { animationId } = z.object({ animationId: z.uuid() }).strict().parse(req.body);
    return {
      data: await useLongVideoAnimation(ctxFor(deps, req), id, sceneId, animationId),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.get('/long-videos', async (req) => {
    if (!req.session) throw unauthorized();
    const rows = await listLongVideos(ctxFor(deps, req));
    return { data: rows, meta: { requestId: req.correlationId }, error: null };
  });

  app.post('/long-videos', async (req) => {
    editor(req, deps);
    const body = z
      .object({
        title: z.string().min(1).max(160),
        sceneAudioMode: z.boolean().optional(),
        brandId: z.string().uuid().nullable().optional(),
        aspect: z.string().max(80).optional(),
        resolution: z.string().max(80).optional(),
        megapixels: z.number().min(0.5).max(1.5).optional(),
        upscaleBy: z.number().min(1).max(2).optional(),
        samplingMode: z.enum(['single', 'dual', 'selflift', 'passthrough']).optional(),
        transitionRatio: z.number().min(0.05).max(0.95).optional(),
        lowresScale: z.number().min(0.25).max(1).optional(),
        highresTiling: z.boolean().optional(),
        tileCount: z.number().int().min(2).max(8).optional(),
      })
      .parse(req.body);
    const row = await createLongVideo(ctxFor(deps, req), body);
    return { data: row, meta: { requestId: req.correlationId }, error: null };
  });

  app.get('/long-videos/:id', async (req) => {
    if (!req.session) throw unauthorized();
    const { id } = idParam.parse(req.params);
    return {
      data: await getLongVideo(ctxFor(deps, req), id),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.patch('/long-videos/:id', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    const body = z
      .object({
        title: z.string().min(1).max(160).optional(),
        aspect: z.string().max(80).optional(),
        resolution: z.string().max(80).optional(),
        megapixels: z.number().min(0.5).max(1.5).optional(),
        upscaleBy: z.number().min(1).max(2).optional(),
        samplingMode: z.enum(['single', 'dual', 'selflift', 'passthrough']).optional(),
        transitionRatio: z.number().min(0.05).max(0.95).optional(),
        lowresScale: z.number().min(0.25).max(1).optional(),
        highresTiling: z.boolean().optional(),
        tileCount: z.number().int().min(2).max(8).optional(),
        taskMode: z.enum(['i2v', 'ref', 'v2v', 'l2v']).optional(),
        continuity: z.enum(['shot', 'context', 'context_swap']).optional(),
        refSize: z.enum(['max', 'match']).optional(),
        fps: z.union([z.literal(24), z.literal(30)]).optional(),
        workerId: z.string().uuid().nullable().optional(),
        targetSceneMs: z.number().int().optional(),
      })
      .parse(req.body);
    return {
      data: await updateLongVideo(ctxFor(deps, req), id, body),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/audio', { bodyLimit: 90 * 1024 * 1024 }, async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    const incoming = await req.file();
    if (!incoming) throw badRequest('Choose a song file.');
    const saved = await saveLongVideoAudio(ctxFor(deps, req), id, {
      bytes: await incoming.toBuffer(),
      name: incoming.filename,
    });
    return { data: saved, meta: { requestId: req.correlationId }, error: null };
  });

  app.post('/long-videos/:id/scenes/:sceneId/audio', { bodyLimit: 90 * 1024 * 1024 }, async (req) => {
    editor(req, deps);
    const { id, sceneId } = sceneParam.parse(req.params);
    const incoming = await req.file();
    if (!incoming) throw badRequest('Choose an audio file for this scene.');
    const saved = await saveLongVideoSceneAudio(ctxFor(deps, req), id, sceneId, {
      bytes: await incoming.toBuffer(),
      name: incoming.filename,
    });
    return { data: saved, meta: { requestId: req.correlationId }, error: null };
  });

  app.get('/long-videos/:id/scenes/:sceneId/audio', async (req, reply) => {
    if (!req.session) throw unauthorized();
    const { id, sceneId } = sceneParam.parse(req.params);
    const file = await openLongVideoSceneAudio(ctxFor(deps, req), id, sceneId);
    const info = await stat(file.abs);
    reply.header('content-type', file.mime).header('accept-ranges', 'bytes');
    const match = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
    if (match) {
      const start = Number(match[1]);
      const end = Math.min(match[2] ? Number(match[2]) : info.size - 1, info.size - 1);
      if (start > end || start >= info.size)
        return reply.status(416).header('content-range', `bytes */${info.size}`).send();
      return reply
        .status(206)
        .header('content-range', `bytes ${start}-${end}/${info.size}`)
        .header('content-length', String(end - start + 1))
        .send(createReadStream(file.abs, { start, end }));
    }
    return reply.header('content-length', String(info.size)).send(createReadStream(file.abs));
  });

  app.get('/long-videos/:id/audio', async (req, reply) => {
    if (!req.session) throw unauthorized();
    const { id } = idParam.parse(req.params);
    const file = await openLongVideoFile(ctxFor(deps, req), id, 'audio');
    const info = await stat(file.abs);
    const ext = file.abs.split('.').pop();
    const type =
      ext === 'wav'
        ? 'audio/wav'
        : ext === 'flac'
          ? 'audio/flac'
          : ext === 'm4a' || ext === 'aac'
            ? 'audio/mp4'
            : 'audio/mpeg';
    reply.header('content-type', type);
    reply.header('accept-ranges', 'bytes');
    const range = req.headers.range;
    const match = range ? /bytes=(\d+)-(\d*)/.exec(range) : null;
    if (match) {
      const start = Number(match[1]);
      const end = match[2] ? Number(match[2]) : info.size - 1;
      reply.status(206);
      reply.header('content-range', `bytes ${start}-${end}/${info.size}`);
      reply.header('content-length', String(end - start + 1));
      return reply.send(createReadStream(file.abs, { start, end }));
    }
    reply.header('content-length', String(info.size));
    return reply.send(createReadStream(file.abs));
  });

  app.get('/long-videos/:id/export', async (req, reply) => {
    if (!req.session) throw unauthorized();
    const { id } = idParam.parse(req.params);
    const file = await openLongVideoFile(ctxFor(deps, req), id, 'export');
    for (const [key, value] of Object.entries(attachmentHeaders(file.name))) reply.header(key, value);
    return reply.send(createReadStream(file.abs));
  });

  app.get('/long-videos/:id/scenes.zip', async (req, reply) => {
    if (!req.session) throw unauthorized();
    const { id } = idParam.parse(req.params);
    const pack = await longVideoClipParts(ctxFor(deps, req), id);
    const files: { name: string; open: () => Readable }[] = [];
    const missing: string[] = [];
    for (const part of pack.parts) {
      let bytes: Buffer | null = null;
      if (part.abs) {
        try {
          const local = await readFile(part.abs);
          if (local.length) bytes = local;
        } catch {
          bytes = null;
        }
      }
      if (!bytes && part.jobId) {
        try {
          const opened = await openLtxVideo(deps.db, req.session.orgId, part.jobId);
          if (opened.upstream.ok) {
            const remote = Buffer.from(await opened.upstream.arrayBuffer());
            if (remote.length) bytes = remote;
          }
        } catch {
          bytes = null;
        }
      }
      if (!bytes) {
        missing.push(part.name);
        continue;
      }
      const body = bytes;
      files.push({ name: part.name, open: () => Readable.from(body) });
    }
    if (!files.length)
      throw badRequest(
        missing.length
          ? `No section video could be read. Missing: ${missing.join(', ')}`
          : 'No section video could be read.',
      );
    const safe =
      pack.title
        .replace(/[^\w.-]+/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 60) || 'long-video';
    for (const [key, value] of Object.entries(attachmentHeaders(`${safe}.zip`))) reply.header(key, value);
    return reply.send(zipStored(files));
  });

  app.post('/long-videos/:id/scenes/:sceneId/repair-preview', async (req) => {
    editor(req, deps);
    const { id, sceneId } = sceneParam.parse(req.params);
    const body = z.object({ prior: z.boolean().default(false) }).parse(req.body ?? {});
    return {
      data: await repairLongVideoPreview(ctxFor(deps, req), id, sceneId, body.prior),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.get('/long-videos/:id/scenes/:sceneId/video', async (req, reply) => {
    if (!req.session) throw unauthorized();
    const params = sceneParam.parse(req.params);
    const query = z
      .object({ take: z.enum(['current', 'prior']).optional(), download: z.string().optional() })
      .parse(req.query);
    const file = await openLongVideoFile(
      ctxFor(deps, req),
      params.id,
      query.take === 'prior' ? 'prior-take' : 'take',
      params.sceneId,
    );
    const info = await stat(file.abs);
    if (query.download === '1') {
      for (const [key, value] of Object.entries(attachmentHeaders(file.name))) reply.header(key, value);
    }
    reply.header('content-type', 'video/mp4');
    reply.header('accept-ranges', 'bytes');
    reply.header('cache-control', 'private, no-store');
    const range = videoByteRange(req.headers.range, info.size);
    if (range.status === 416) return reply.code(416).header('content-range', `bytes */${info.size}`).send();
    if (range.status === 206)
      reply.code(206).header('content-range', `bytes ${range.start}-${range.end}/${info.size}`);
    reply.header('content-length', String(range.end - range.start + 1));
    return reply.send(createReadStream(file.abs, { start: range.start, end: range.end }));
  });

  app.get('/long-videos/:id/refs/:refId', async (req, reply) => {
    if (!req.session) throw unauthorized();
    const params = z.object({ id: z.string().uuid(), refId: z.string().uuid() }).parse(req.params);
    const file = await openLongVideoFile(ctxFor(deps, req), params.id, 'ref', params.refId);
    const ext = file.abs.split('.').pop()?.toLowerCase();
    const type =
      ext === 'png'
        ? 'image/png'
        : ext === 'webp'
          ? 'image/webp'
          : ext === 'mp4'
            ? 'video/mp4'
            : ext === 'webm'
              ? 'video/webm'
              : ext === 'mov'
                ? 'video/quicktime'
                : 'image/jpeg';
    reply.header('content-type', type);
    reply.header('cache-control', 'private, max-age=3600');
    return reply.send(createReadStream(file.abs));
  });

  app.post('/long-videos/:id/rebalance', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    const body = z.object({ seconds: z.number().min(4).max(15).optional() }).parse(req.body ?? {});
    return {
      data: await rebalanceLongVideo(ctxFor(deps, req), id, body.seconds),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.patch('/long-videos/:id/scenes/:sceneId', async (req) => {
    editor(req, deps);
    const params = sceneParam.parse(req.params);
    const body = z
      .object({
        label: z.string().max(160).optional(),
        prompt: z.string().optional(),
        mode: z.enum(['vocal', 'broll']).optional(),
        continuity: z.enum(['shot', 'context']).optional(),
        durationSec: z.number().min(1).max(120).optional(),
        workerId: z.string().uuid().nullable().optional(),
      })
      .parse(req.body);
    return {
      data: await updateLongVideoScene(ctxFor(deps, req), params.id, params.sceneId, body),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/scenes/:sceneId/split', async (req) => {
    editor(req, deps);
    const params = sceneParam.parse(req.params);
    return {
      data: await splitLongVideoScene(ctxFor(deps, req), params.id, params.sceneId),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.delete('/long-videos/:id/scenes/:sceneId', async (req) => {
    editor(req, deps);
    const params = sceneParam.parse(req.params);
    return {
      data: await deleteLongVideoScene(ctxFor(deps, req), params.id, params.sceneId),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/library', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    const body = z
      .object({ fileId: z.string().uuid(), sceneId: z.string().uuid().nullable().optional() })
      .parse(req.body);
    return {
      data: await addLongVideoFromLibrary(ctxFor(deps, req), id, body.fileId, body.sceneId ?? null),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/plan', { bodyLimit: 220 * 1024 * 1024 }, async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    let jsonText = '';
    const files: { name: string; bytes: Buffer }[] = [];
    for await (const part of req.parts()) {
      if (part.type !== 'file') continue;
      const bytes = await part.toBuffer();
      if (part.fieldname === 'plan') jsonText = bytes.toString('utf8');
      else files.push({ name: part.filename, bytes });
    }
    if (!jsonText.trim()) throw badRequest('Choose the clip JSON file.');
    const saved = await importLongVideoPlan(ctxFor(deps, req), id, jsonText, files);
    return { data: saved, meta: { requestId: req.correlationId }, error: null };
  });

  app.post('/long-videos/:id/motion', { bodyLimit: 260 * 1024 * 1024 }, async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    const incoming = await req.file();
    if (!incoming) throw badRequest('Choose a video.');
    const saved = await addLongVideoMotion(ctxFor(deps, req), id, {
      bytes: await incoming.toBuffer(),
      name: incoming.filename,
    });
    return { data: saved, meta: { requestId: req.correlationId }, error: null };
  });

  app.post('/long-videos/:id/undo', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    return {
      data: await undoLongVideoResize(ctxFor(deps, req), id),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/refs', { bodyLimit: 25 * 1024 * 1024 }, async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    const sceneId = z
      .string()
      .uuid()
      .optional()
      .parse((req.query as { sceneId?: string }).sceneId);
    const incoming = await req.file();
    if (!incoming) throw badRequest('Choose a picture.');
    const saved = await addLongVideoRef(ctxFor(deps, req), id, sceneId ?? null, {
      bytes: await incoming.toBuffer(),
      name: incoming.filename,
    });
    return { data: saved, meta: { requestId: req.correlationId }, error: null };
  });

  app.delete('/long-videos/:id/refs/:refId', async (req) => {
    editor(req, deps);
    const params = z.object({ id: z.string().uuid(), refId: z.string().uuid() }).parse(req.params);
    await removeLongVideoRef(ctxFor(deps, req), params.id, params.refId);
    return { data: { ok: true }, meta: { requestId: req.correlationId }, error: null };
  });

  app.post('/long-videos/:id/scenes/:sceneId/cancel', async (req) => {
    editor(req, deps);
    const params = sceneParam.parse(req.params);
    return {
      data: await cancelLongVideoScene(ctxFor(deps, req), params.id, params.sceneId),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.delete('/long-videos/:id', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    return {
      data: await deleteLongVideo(ctxFor(deps, req), id),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/scenes/:sceneId/generate', async (req) => {
    editor(req, deps);
    const params = sceneParam.parse(req.params);
    return {
      data: await queueLongVideoScene(ctxFor(deps, req), params.id, params.sceneId),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/reset-gpu-assignments', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    return {
      data: await resetLongVideoGpuAssignments(ctxFor(deps, req), id),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/batch', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    const body = z.object({ state: z.enum(['run', 'pause', 'off', 'stop']) }).parse(req.body);
    return {
      data: await setLongVideoBatch(ctxFor(deps, req), id, body.state),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });

  app.post('/long-videos/:id/export', async (req) => {
    editor(req, deps);
    const { id } = idParam.parse(req.params);
    return {
      data: await requestLongVideoExport(ctxFor(deps, req), id),
      meta: { requestId: req.correlationId },
      error: null,
    };
  });
}
