import { Readable } from 'node:stream';
import { createReadStream } from 'node:fs';
import { sendUgcVideo } from '../ugc-export-media';
import { prepareUgcPreview } from '../ugc-preview-media';
import { attachmentHeaders } from '../attachment';
import multipart from '@fastify/multipart';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { animationResearchBriefSchema } from '@creatoros/domain/animation';
import { creativeTemplateSchema } from '@creatoros/domain/ugc-creative';
import { captionDepthModeSchema } from '@creatoros/domain/ugc-captions';
import {
  productionRunBoard,
  animationJobInput,
  animationUsage,
  projectAnimationRenders,
  animationDesignInput,
  getAnimationCatalog,
  matchAnimationCatalog,
  generateAnimationDraft,
  listAnimationJobs,
  queueAnimationJob,
  stopAnimationJob,
  openAnimationExport,
  listVideoSources,
  studioAudioWaveform,
  addVideoSource,
  openVideoSource,
  listProjectVideoSources,
  importVideoSource,
  videoImportSchema,
  listVideoProjects,
  saveVideoProject,
  videoProjectInput,
  queueStudioVideo,
  videoRenderInput,
  controlProductionRun,
  recoverProductionPlan,
  productionPlanStatus,
  setProductionPreference,
  controlProductionJob,
  productionPackageForItem,
  getProductionCover,
  machineMonitor,
  freeIdleComfyMemory,
  restartMonitoredComfy,
  AppError,
  checkGpuWorker,
  createAutogenRun,
  cancelAutogenClip,
  forbidden,
  generateH3,
  h3Form,
  generateLtx,
  generateQwen,
  queueQwenPreset,
  qwenPresetInput,
  qwenPresetStatus,
  getH3Studio,
  h3LivePreview,
  h3LiveFrame,
  stopH3LiveRender,
  faceStudio,
  faceIdentityProfile,
  ltxFaceSource,
  saveFaceToLibrary,
  cleanupFaceIntermediates,
  queueFaceRefine,
  uploadFaceSource,
  faceControl,
  openFaceVideo,
  getFaceExecution,
  getLtxStudio,
  getQwenStudio,
  getVoiceStudioProfiles,
  queueVoiceStudio,
  voiceStudioInput,
  voiceStudioWorkers,
  voiceStudioJobs,
  cancelQueuedVoiceStudio,
  listAutogen,
  listWorkerLoras,
  openLtxVideo,
  openQwenAudio,
  sliceAudioRange,
  toPlayableAudio,
  openWorkerInput,
  workerQueue,
  inspectWorkerRender,
  stopWorkerRender,
  removeGpuWorker,
  saveGpuWorker,
  saveH3Draft,
  saveLtxDraft,
  saveQwenDraft,
  unauthorized,
  uploadLtxInput,
  validateLtx,
  listWindowsTasks,
  addWindowsTask,
  removeWindowsTask,
  requestWindowsTaskRestart,
} from '@creatoros/services';
import {
  getUgcWorkspace,
  ugcAssetJobs,
  queueUgcAssets,
  controlUgcAsset,
  ugcAssetQueueInput,
  ugcAssetControlInput,
  translateCaptionPhrases,
  getCreativeTemplates,
  saveCreativeTemplate,
  deleteCreativeTemplate,
  openCreativePhoto,
  saveUgcWorkspace,
  startUgcRun,
  stopUgcRun,
  openUgcExport,
  openUgcMatte,
  notFound,
  ugcSaveInput,
  ugcStartInput,
  getVideoProcessingSettings,
  saveVideoProcessingSettings,
  videoProcessingInput,
} from '@creatoros/services';
import type { AppDeps } from '../http';
import { ctxFor, makeRouter, originAllowed } from '../http';
import {
  assembleUgc,
  ugcAssemblyInput,
  inspectUgcAudio,
  ugcDiagnosticInput,
  ugcProjectJobs,
} from './ugc-assembly';

const uuid = z.uuid();

const form = z.object({
  projectId: uuid.nullable(),
  workerId: uuid.nullable(),
  imageFileId: uuid.nullable(),
  audioFileId: uuid.nullable(),
  audioStartSec: z.number().min(0).max(3600),
  durationSec: z.number().positive().max(120),
  prompt: z.string(),
  negativePrompt: z.string(),
  width: z.number().int().min(64).max(2048),
  height: z.number().int().min(64).max(2048),
  fps: z.number().int().min(1).max(60),
  loraName: z.string().min(1).max(180),
  loraStrength: z.number().min(0).max(2),
  upscaleWidth: z.number().int().min(64).max(4096),
  upscaleHeight: z.number().int().min(64).max(4096),
  upscaleResizeType: z
    .enum(['target dimensions', 'scale by multiplier'])
    .optional()
    .default('target dimensions'),
  upscaleQuality: z.enum(['LOW', 'MEDIUM', 'HIGH', 'ULTRA']).optional().default('ULTRA'),
  upscaleScale: z.number().min(1).max(4).optional().default(2),
  wantUpscale: z.boolean(),
  imageUploadName: z.string().max(300).nullable(),
  imageUploadWorkerId: uuid.nullable(),
  audioUploadName: z.string().max(300).nullable(),
  audioUploadWorkerId: uuid.nullable(),
});

export async function comfyRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  await app.register(multipart, { limits: { fileSize: 250 * 1024 * 1024, files: 41 } });
  const route = makeRouter(app, deps);
  const idParam = z.object({ id: uuid });
  const ugcBrand = z.object({ brandId: uuid });
  route(
    {
      method: 'GET',
      url: '/comfy/animations/audio-waveform/:id',
      tag: 'ComfyUI',
      summary: 'Decode indexed audio waveform',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => studioAudioWaveform(ctx, params.id),
  );

  route(
    {
      method: 'GET',
      url: '/comfy/animations/:brandId/video-sources',
      tag: 'ComfyUI',
      summary: 'List reusable video sources',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => listVideoSources(ctx, params.brandId),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/animations/:brandId/production-videos',
      tag: 'ComfyUI',
      summary: 'List generated production videos',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => listProjectVideoSources(ctx, params.brandId),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/animations/:brandId/video-sources/import',
      tag: 'ComfyUI',
      summary: 'Import Library or production video',
      role: 'OWNER',
      params: ugcBrand,
      body: videoImportSchema,
    },
    ({ ctx, params, body }) => importVideoSource(ctx, params.brandId, body),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/animations/:brandId/video-projects',
      tag: 'ComfyUI',
      summary: 'List saved editable video projects',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => listVideoProjects(ctx, params.brandId),
  );
  route(
    {
      method: 'PUT',
      url: '/comfy/animations/:brandId/video-projects',
      tag: 'ComfyUI',
      summary: 'Save video project with revision check',
      role: 'OWNER',
      params: ugcBrand,
      body: videoProjectInput,
    },
    ({ ctx, params, body }) => saveVideoProject(ctx, params.brandId, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/animations/:brandId/video-render',
      tag: 'ComfyUI',
      summary: 'Queue full video composition render',
      role: 'OWNER',
      params: ugcBrand,
      body: videoRenderInput,
    },
    ({ ctx, params, body }) => queueStudioVideo(ctx, params.brandId, body),
  );
  app.post(
    '/comfy/animations/:brandId/video-sources/upload',
    { bodyLimit: 161 * 1024 * 1024 },
    async (req, reply) => {
      if (!req.session) throw unauthorized();
      if (
        req.session.role !== 'OWNER' ||
        req.headers['x-requested-with'] !== 'creatoros' ||
        !originAllowed(req, deps)
      )
        throw forbidden();
      const { brandId } = ugcBrand.parse(req.params);
      const incoming = await req.file({ limits: { fileSize: 160 * 1024 * 1024, files: 1 } });
      if (!incoming) throw new AppError(400, 'BAD_REQUEST', 'Choose a video.');
      const bytes = await incoming.toBuffer();
      if (incoming.file.truncated) throw new AppError(413, 'MEDIA_TOO_LARGE', 'Video exceeds 160 MiB.');
      const data = await addVideoSource(ctxFor(deps, req), brandId, incoming.filename, bytes);
      return reply.send({ data, meta: { requestId: req.correlationId }, error: null });
    },
  );
  app.get('/comfy/animations/video-sources/:id/stream', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    return sendUgcVideo(reply, req.headers.range, await openVideoSource(ctxFor(deps, req), id));
  });
  app.get('/comfy/animations/video-sources/:id/thumb/:index', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id, index } = z
      .object({ id: uuid, index: z.coerce.number().int().min(0).max(7) })
      .parse(req.params);
    const file = await openVideoSource(ctxFor(deps, req), id, index);
    return reply
      .header('cache-control', 'private, max-age=3600')
      .type('image/jpeg')
      .send(createReadStream(file.path));
  });

  route(
    {
      method: 'GET',
      url: '/comfy/animations/:brandId/usage',
      tag: 'ComfyUI',
      summary: 'Animation usage and render reliability',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => animationUsage(ctx, params.brandId),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/animations/projects/:id/renders',
      tag: 'ComfyUI',
      summary: 'Production project animation assets',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => projectAnimationRenders(ctx, params.id),
  );

  route(
    {
      method: 'GET',
      url: '/comfy/animations/:brandId/catalog',
      tag: 'ComfyUI',
      summary: 'AI-readable animation capabilities and creator configuration catalog',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => getAnimationCatalog(ctx, params.brandId),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/animations/:brandId/match',
      tag: 'ComfyUI',
      summary: 'Rank animations against independent research',
      role: 'OWNER',
      params: ugcBrand,
      body: animationResearchBriefSchema,
    },
    ({ ctx, params, body }) => matchAnimationCatalog(ctx, params.brandId, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/animations/:brandId/design',
      tag: 'ComfyUI',
      summary: 'Generate or adapt a validated animation draft from supplied research (billable)',
      role: 'OWNER',
      params: ugcBrand,
      body: animationDesignInput,
    },
    ({ ctx, params, body }) => generateAnimationDraft(ctx, params.brandId, body),
  );

  route(
    {
      method: 'GET',
      url: '/comfy/animations/:brandId/jobs',
      tag: 'ComfyUI',
      summary: 'Animation render history',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => listAnimationJobs(ctx, params.brandId),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/animations/:brandId/jobs',
      tag: 'ComfyUI',
      summary: 'Queue standalone animation MP4',
      role: 'OWNER',
      params: ugcBrand,
      body: animationJobInput,
    },
    ({ ctx, params, body }) => queueAnimationJob(ctx, params.brandId, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/animations/:brandId/jobs/:id/stop',
      tag: 'ComfyUI',
      summary: 'Cancel animation render',
      role: 'OWNER',
      params: z.object({ brandId: uuid, id: uuid }),
    },
    ({ ctx, params }) => stopAnimationJob(ctx, params.brandId, params.id),
  );
  app.get('/comfy/animations/exports/:id', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const file = await openAnimationExport(ctxFor(deps, req), id);
    if ((req.query as { download?: string })?.download === '1')
      reply.header('content-disposition', 'attachment; filename="animation-' + id + '.mp4"');
    return sendUgcVideo(reply, req.headers.range, file);
  });

  route(
    {
      method: 'GET',
      url: '/comfy/video-processing/settings',
      tag: 'ComfyUI',
      summary: 'Kemokem video processing settings',
      role: 'OWNER',
    },
    ({ ctx }) => getVideoProcessingSettings(ctx),
  );
  route(
    {
      method: 'PUT',
      url: '/comfy/video-processing/settings',
      tag: 'ComfyUI',
      summary: 'Save Kemokem video processing settings',
      role: 'OWNER',
      body: videoProcessingInput,
    },
    ({ ctx, body }) => saveVideoProcessingSettings(ctx, body),
  );

  route(
    {
      method: 'GET',
      url: '/comfy/ugc/workspaces/:brandId',
      tag: 'ComfyUI',
      summary: 'Shared UGC campaign workspace',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params, reply }) => {
      reply.header('cache-control', 'private, no-store');
      return getUgcWorkspace(ctx, params.brandId);
    },
  );
  route(
    {
      method: 'PUT',
      url: '/comfy/ugc/workspaces/:brandId',
      tag: 'ComfyUI',
      summary: 'Save UGC workspace using expected revision',
      role: 'OWNER',
      params: ugcBrand,
      body: ugcSaveInput,
      bodyLimit: 12 * 1024 * 1024,
    },
    ({ ctx, params, body }) => saveUgcWorkspace(ctx, params.brandId, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/workspaces/:brandId/start',
      tag: 'ComfyUI',
      summary: 'Queue durable UGC production',
      role: 'OWNER',
      params: ugcBrand,
      body: ugcStartInput,
    },
    ({ ctx, params, body }) => startUgcRun(ctx, params.brandId, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/workspaces/:brandId/stop',
      tag: 'ComfyUI',
      summary: 'Stop scheduling further UGC work',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => stopUgcRun(ctx, params.brandId),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/ugc/workspaces/:brandId/asset-jobs',
      tag: 'ComfyUI',
      summary: 'UGC image generation queue and usage',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => ugcAssetJobs(ctx, params.brandId),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/workspaces/:brandId/asset-jobs',
      tag: 'ComfyUI',
      summary: 'Queue UGC image generation or product cutout',
      role: 'OWNER',
      params: ugcBrand,
      body: ugcAssetQueueInput,
    },
    ({ ctx, params, body }) => queueUgcAssets(ctx, params.brandId, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/workspaces/:brandId/asset-jobs/control',
      tag: 'ComfyUI',
      summary: 'Cancel or select UGC image candidate',
      role: 'OWNER',
      params: ugcBrand,
      body: ugcAssetControlInput,
    },
    ({ ctx, params, body }) => controlUgcAsset(ctx, params.brandId, body),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/ugc/templates/:brandId',
      tag: 'ComfyUI',
      summary: 'Creator creative template library',
      role: 'OWNER',
      params: ugcBrand,
    },
    ({ ctx, params }) => getCreativeTemplates(ctx, params.brandId),
  );
  route(
    {
      method: 'PUT',
      url: '/comfy/ugc/templates/:brandId',
      tag: 'ComfyUI',
      summary: 'Save reusable creative template',
      role: 'OWNER',
      params: ugcBrand,
      body: creativeTemplateSchema,
    },
    ({ ctx, params, body }) => saveCreativeTemplate(ctx, params.brandId, body),
  );
  route(
    {
      method: 'DELETE',
      url: '/comfy/ugc/templates/:brandId/:id',
      tag: 'ComfyUI',
      summary: 'Delete saved creative template',
      role: 'OWNER',
      params: z.object({ brandId: uuid, id: uuid }),
    },
    ({ ctx, params }) => deleteCreativeTemplate(ctx, params.brandId, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/captions/translate',
      tag: 'ComfyUI',
      summary: 'Translate caption text with explicit Gemini consent',
      role: 'OWNER',
      body: z
        .object({
          language: z.enum(['en', 'hi', 'pa', 'es', 'fr', 'de']),
          phrases: z.array(z.string().trim().min(1).max(300)).min(1).max(400),
          acceptBillable: z.literal(true),
        })
        .strict(),
      bodyLimit: 128 * 1024,
    },
    ({ ctx, body }) => translateCaptionPhrases(ctx, body),
  );
  app.get('/comfy/ugc/workspaces/:brandId/creative-photo/:campaignId/:assetId', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { brandId, campaignId, assetId } = z
      .object({ brandId: uuid, campaignId: z.string().min(1).max(120), assetId: z.string().min(1).max(120) })
      .parse(req.params);
    const photo = await openCreativePhoto(ctxFor(deps, req), brandId, campaignId, assetId);
    return reply
      .header('content-type', photo.mime)
      .header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff')
      .send(photo.bytes);
  });
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/exports/:id/prepare-preview',
      tag: 'ComfyUI',
      summary: 'Prepare a private low-resolution playback proxy',
      role: 'OWNER',
      params: idParam,
      body: z.object({}).strict(),
    },
    async ({ ctx, params }) => {
      await prepareUgcPreview(await openUgcExport(ctx, params.id));
      return { ready: true };
    },
  );
  const matteParams = z.object({ id: uuid, mode: captionDepthModeSchema });
  route(
    {
      method: 'GET',
      url: '/comfy/ugc/exports/:id/depth/:mode/status',
      tag: 'ComfyUI',
      summary: 'Check private cached foreground confidence matte',
      role: 'OWNER',
      params: matteParams,
    },
    async ({ ctx, params }) => {
      const matte = await openUgcMatte(ctx, params.id, params.mode);
      return { ready: !!matte, revision: matte?.revision };
    },
  );
  app.get('/comfy/ugc/exports/:id/depth/:mode', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id, mode } = matteParams.parse(req.params);
    const matte = await openUgcMatte(ctxFor(deps, req), id, mode);
    if (!matte) throw notFound('Cached foreground matte');
    return sendUgcVideo(reply, req.headers.range, matte);
  });
  // Streaming replies must bypass the JSON-envelope router. Fastify does not
  // mark a streaming response sent until its headers are written.
  app.get('/comfy/ugc/exports/:id', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const original = await openUgcExport(ctxFor(deps, req), id);
    const query = z
      .object({ download: z.literal('1').optional(), preview: z.literal('1').optional() })
      .passthrough()
      .parse(req.query);
    // Download always refers to the original immutable export, never a playback proxy.
    const file =
      query.preview === '1' && query.download !== '1' ? await prepareUgcPreview(original) : original;
    if (query.download === '1')
      reply.header('content-disposition', 'attachment; filename="kemokem-' + id + '.mp4"');
    return sendUgcVideo(reply, req.headers.range, file);
  });

  const faceMedia = z
    .object({
      fileId: uuid.optional(),
      uploadName: z.string().max(300).optional(),
      uploadWorkerId: uuid.optional(),
      longVideoId: uuid.optional(),
      sceneId: uuid.optional(),
      ltxJobId: uuid.optional(),
    })
    .strict();
  route(
    {
      method: 'GET',
      url: '/comfy/face-refinement',
      tag: 'ComfyUI',
      summary: 'Face refinement history',
      role: 'OWNER',
    },
    ({ ctx }) => faceStudio(ctx),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/face-refinement/ltx/:id',
      tag: 'ComfyUI',
      summary: 'Completed LTX source and linked refinements',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => ltxFaceSource(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/face-refinement/identity',
      tag: 'ComfyUI',
      summary: 'Approved creator identity images for face refinement',
      role: 'OWNER',
      query: z.object({ creatorId: uuid }),
    },
    ({ ctx, query }) => faceIdentityProfile(ctx, query.creatorId),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/face-refinement',
      tag: 'ComfyUI',
      summary: 'Queue independent face refinement',
      role: 'OWNER',
      body: z
        .object({
          workerId: uuid,
          source: faceMedia,
          reference: faceMedia.optional(),
          replacementMask: faceMedia.optional(),
          creatorId: uuid.optional(),
          identityFileId: uuid.optional(),
          seed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
          library: z.object({ rootId: uuid, brandId: uuid }).strict().optional(),
          options: z
            .object({
              mode: z.enum(['face', 'both', 'upscale']),
              denoise: z.number().min(0.1).max(0.65),
              blend: z.number().min(0.3).max(1),
              crop: z.union([z.literal(512), z.literal(768)]),
              vosr: z.boolean(),
              scale: z.union([z.literal(1.25), z.literal(1.5), z.literal(2)]),
              crf: z.union([z.literal(14), z.literal(16), z.literal(18), z.literal(20)]),
              blockSparseAttention: z.boolean().default(true),
              undetectedFrames: z.enum(['fade_out', 'skip']).default('fade_out'),
              explicitIdentityReference: z.boolean().default(false),
              absentShots: z.enum(['off', 'by_identity']).default('off'),
              strategy: z.enum(['auto', 'single', 'chunk']).default('auto'),
              singlePassFrames: z.number().int().min(24).max(243).default(243),
              overlapFrames: z.number().int().min(0).max(48).default(12),
              retryOnOom: z.boolean().default(true),
              replacementMaskVideo: z.string().max(300).optional(),
            })
            .strict(),
        })
        .strict(),
    },
    ({ ctx, body }) => queueFaceRefine(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/face-refinement/:id/control',
      tag: 'ComfyUI',
      summary: 'Cancel after the current chunk or retry',
      role: 'OWNER',
      params: idParam,
      body: z.object({ action: z.enum(['retry', 'cancel']) }).strict(),
    },
    ({ ctx, params, body }) => faceControl(ctx, params.id, body.action),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/face-refinement/:id/library',
      tag: 'ComfyUI',
      summary: 'Save completed refinement to indexed Library',
      role: 'OWNER',
      params: idParam,
      body: z.object({ rootId: uuid, brandId: uuid }).strict(),
    },
    ({ ctx, params, body }) => saveFaceToLibrary(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/face-refinement/:id/cleanup',
      tag: 'ComfyUI',
      summary: 'Remove disposable refinement scratch files',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => cleanupFaceIntermediates(ctx, params.id),
  );
  app.get('/comfy/face-refinement/:id/workflow', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const query = z
      .object({ attempt: z.coerce.number().int().min(0).max(10000).optional() })
      .parse(req.query);
    const data = await getFaceExecution(ctxFor(deps, req), id, query.attempt);
    for (const [key, value] of Object.entries(
      attachmentHeaders(query.attempt === undefined ? 'refinement-execution.json' : 'refinement-graph.json'),
    ))
      reply.header(key, value);
    return reply
      .header('content-type', 'application/json')
      .header('cache-control', 'private, no-store')
      .send(data);
  });
  app.get('/comfy/face-refinement/:id/video', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const query = req.query as { original?: string; download?: string };
    const video = await openFaceVideo(ctxFor(deps, req), id, query.original === '1', req.headers.range);
    reply.header('content-type', video.type);
    reply.header('accept-ranges', 'bytes');
    reply.header('cache-control', 'private, no-store');
    reply.header('content-length', String(video.end - video.start + 1));
    if (video.partial) reply.header('content-range', `bytes ${video.start}-${video.end}/${video.size}`);
    if (query.download === '1') {
      for (const [key, value] of Object.entries(attachmentHeaders(video.name))) reply.header(key, value);
    }
    return reply.status(video.partial ? 206 : 200).send(video.stream);
  });
  route(
    {
      method: 'GET',
      url: '/comfy/production-runs',
      tag: 'ComfyUI',
      summary: 'Production runs and execution history',
      role: 'OWNER',
    },
    ({ ctx }) => productionRunBoard(ctx),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/production-runs/:id',
      tag: 'ComfyUI',
      summary: 'Detailed production run',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => productionRunBoard(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/production-runs/:id/control',
      tag: 'ComfyUI',
      summary: 'Pause, resume or stop a daily run',
      role: 'OWNER',
      params: idParam,
      body: z.object({ action: z.enum(['pause', 'resume', 'stop']) }).strict(),
    },
    ({ ctx, params, body }) => controlProductionRun(ctx, params.id, body.action),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/production-plans/:id',
      tag: 'ComfyUI',
      summary: 'Inspect executable plan, assets and attempts',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => productionPlanStatus(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/production-plans/:id/recover',
      tag: 'ComfyUI',
      summary: 'Resume a safely recoverable production plan',
      role: 'OWNER',
      params: idParam,
      body: z.object({ action: z.enum(['resume', 'retry_inspection']) }).strict(),
    },
    ({ ctx, params, body }) => recoverProductionPlan(ctx, params.id, body.action),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/production-preferences/:id',
      tag: 'ComfyUI',
      summary: 'Authorize bounded billable postprocessing or pause future runs',
      role: 'OWNER',
      params: idParam,
      body: z
        .object({ paused: z.boolean().optional(), billablePostprocess: z.boolean().optional() })
        .strict(),
    },
    ({ ctx, params, body }) => setProductionPreference(ctx, params.id, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/production-jobs/:id/control',
      tag: 'ComfyUI',
      summary: 'Manage a specific production job',
      role: 'OWNER',
      params: idParam,
      body: z
        .object({ action: z.enum(['adopt', 'pause', 'resume', 'stop', 'retry', 'cancel_render']) })
        .strict(),
    },
    ({ ctx, params, body }) => controlProductionJob(ctx, params.id, body.action),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/production-package/:id',
      tag: 'ComfyUI',
      summary: 'Review SEO and cover package for a publishing item',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => productionPackageForItem(ctx, params.id),
  );
  app.get('/comfy/production-covers/:id/:platform', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const p = z
      .object({ id: uuid, platform: z.enum(['youtube', 'instagram', 'facebook', 'tiktok', 'threads', 'x']) })
      .parse(req.params);
    const bytes = await getProductionCover(ctxFor(deps, req), p.id, p.platform);
    return reply
      .header('cache-control', 'private, no-store')
      .header('x-content-type-options', 'nosniff')
      .type('image/jpeg')
      .send(bytes);
  });
  route(
    {
      method: 'GET',
      url: '/comfy/machine-monitor',
      tag: 'ComfyUI',
      summary: 'Read live queues, memory and current machine work',
      role: 'OWNER',
    },
    async ({ ctx, reply }) => {
      reply.header('cache-control', 'no-store');
      return machineMonitor(ctx);
    },
  );
  route(
    {
      method: 'POST',
      url: '/comfy/machine-monitor/:id/free-memory',
      tag: 'ComfyUI',
      summary: 'Unload models from an idle GPU without restarting',
      role: 'OWNER',
      params: idParam,
      body: z.object({}).strict(),
    },
    ({ ctx, params }) => freeIdleComfyMemory(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/machine-monitor/:id/restart',
      tag: 'ComfyUI',
      summary: 'Request an idle ComfyUI task restart',
      role: 'OWNER',
      params: idParam,
      body: z.object({ taskId: uuid }).strict(),
    },
    ({ ctx, params, body }) => restartMonitoredComfy(ctx, params.id, body.taskId),
  );

  route(
    {
      method: 'GET',
      url: '/comfy/ltx',
      tag: 'ComfyUI',
      summary: 'LTX studio: saved graph, machines, draft and jobs',
      role: 'OWNER',
    },
    ({ ctx }) => getLtxStudio(ctx),
  );
  const qwenForm = z.object({
    projectId: uuid.nullable().optional(),
    workerId: uuid.nullable(),
    audioFileId: uuid.nullable(),
    audioUploadName: z.string().max(300).nullable(),
    audioUploadWorkerId: uuid.nullable(),
    useBuiltin: z.boolean(),
    builtinClip: z
      .enum(['mehakdeepvoice.wav', 'MehakDeep.wav', 'MehakNormal.wav', 'MehakNatural.wav'])
      .default('mehakdeepvoice.wav'),
    referenceText: z.string(),
    targetText: z.string(),
  });
  route(
    {
      method: 'GET',
      url: '/comfy/audio',
      tag: 'ComfyUI',
      summary: 'Voice clone studio: machines, draft and recent jobs',
      role: 'OWNER',
    },
    ({ ctx }) => getQwenStudio(ctx),
  );
  route(
    {
      method: 'PUT',
      url: '/comfy/audio/draft',
      tag: 'ComfyUI',
      summary: 'Save the voice form without starting a job',
      role: 'OWNER',
      body: qwenForm,
    },
    ({ ctx, body }) => saveQwenDraft(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/audio/generate',
      tag: 'ComfyUI',
      summary: 'Queue a Qwen3 voice clone on the selected PC',
      role: 'OWNER',
      body: qwenForm,
    },
    async ({ ctx, body }) => {
      const result = await generateQwen(ctx, body);
      if (deps.enqueue) {
        try {
          await deps.enqueue('requests', 'qwen', { jobId: result.job.id });
        } catch {
          // The scheduler picks up a job that is still queued.
        }
      }
      return result;
    },
  );
  route(
    {
      method: 'POST',
      url: '/comfy/audio/preset',
      tag: 'ComfyUI',
      summary: 'Generate speech using a server-owned voice preset and its reference transcript',
      role: 'OWNER',
      body: qwenPresetInput,
    },
    ({ ctx, body }) => queueQwenPreset(ctx, body),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/audio/preset/:id',
      tag: 'ComfyUI',
      summary: 'Read a preset narration job',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => qwenPresetStatus(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/audio/voicestudio/:id',
      tag: 'ComfyUI',
      summary: 'Discover saved VoiceStudio profiles on an enabled GPU worker',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => getVoiceStudioProfiles(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/audio/voicestudio',
      tag: 'ComfyUI',
      summary: 'Queue local VoiceStudio speech on the shared GPU queue',
      role: 'OWNER',
      body: voiceStudioInput,
    },
    ({ ctx, body }) => queueVoiceStudio(ctx, body),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/voicestudio/workers',
      tag: 'ComfyUI',
      summary: 'Discover VoiceStudio-capable workers and saved voice profiles',
      role: 'OWNER',
    },
    ({ ctx }) => voiceStudioWorkers(ctx),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/voicestudio/standalone/jobs',
      tag: 'ComfyUI',
      summary: 'VoiceStudio standalone designed voice history',
      role: 'OWNER',
    },
    ({ ctx }) => voiceStudioJobs(ctx, null),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/voicestudio/creators/:id/jobs',
      tag: 'ComfyUI',
      summary: 'VoiceStudio job history for a creator',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => voiceStudioJobs(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/voicestudio/jobs/:id/cancel',
      tag: 'ComfyUI',
      summary: 'Cancel a queued manual VoiceStudio job',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => cancelQueuedVoiceStudio(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/h3',
      tag: 'ComfyUI',
      summary: 'MiniMax H3 studio: machines, draft and recent jobs',
      role: 'OWNER',
    },
    ({ ctx }) => getH3Studio(ctx),
  );
  route(
    {
      method: 'PUT',
      url: '/comfy/h3/draft',
      tag: 'ComfyUI',
      summary: 'Save the MiniMax form without starting a render',
      role: 'OWNER',
      body: h3Form,
    },
    ({ ctx, body }) => saveH3Draft(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/h3/generate',
      tag: 'ComfyUI',
      summary: 'Queue a MiniMax H3 video on the selected PC',
      role: 'OWNER',
      body: h3Form,
    },
    async ({ ctx, body }) => {
      const result = await generateH3(ctx, body);
      if (deps.enqueue) {
        try {
          await deps.enqueue('requests', 'h3', { jobId: result.job.id });
        } catch {
          // The scheduler picks up a job that is still queued.
        }
      }
      return result;
    },
  );
  route(
    {
      method: 'GET',
      url: '/comfy/ugc/projects/:id/jobs',
      tag: 'ComfyUI',
      summary: 'List campaign project audio and render jobs',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => ugcProjectJobs(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/audio-diagnostics',
      tag: 'ComfyUI',
      summary: 'Inspect saved H3 audio routing and actual rendered signal',
      role: 'OWNER',
      body: ugcDiagnosticInput,
      rateLimit: { max: 12, timeWindow: '1 minute' },
    },
    ({ ctx, body }) => inspectUgcAudio(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/assemble',
      tag: 'ComfyUI',
      summary: 'Assemble approved independent UGC shots and soundtrack into a downloadable MP4',
      role: 'OWNER',
      body: ugcAssemblyInput,
      rateLimit: { max: 3, timeWindow: '1 minute' },
    },
    async ({ ctx, body, reply }) => {
      const result = await assembleUgc(ctx, body);
      reply.header('content-type', 'video/mp4');
      reply.header('cache-control', 'private, no-store');
      return reply.send(result);
    },
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ugc/h3/generate',
      tag: 'ComfyUI',
      summary: 'Queue a complete UGC H3 timeline without modifying the manual H3 draft',
      role: 'OWNER',
      body: h3Form,
    },
    async ({ ctx, body }) => {
      if (!body.projectId) throw new AppError(400, 'BAD_REQUEST', 'Choose a production project.');
      if (body.segments.some((segment) => !segment.durationSec || segment.durationSec > 10))
        throw new AppError(400, 'BAD_REQUEST', 'UGC segments must be at most ten seconds.');
      if (body.shareAudio) throw new AppError(400, 'BAD_REQUEST', 'UGC audio must be segment-specific.');
      const result = await generateH3(ctx, body, { skipDraft: true });
      if (deps.enqueue) {
        try {
          await deps.enqueue('requests', 'h3', { jobId: result.job.id });
        } catch {
          // Existing scheduler reconciles queued jobs.
        }
      }
      return result;
    },
  );
  route(
    {
      method: 'PUT',
      url: '/comfy/ltx/draft',
      tag: 'ComfyUI',
      summary: 'Save the LTX form without starting a render',
      role: 'OWNER',
      body: form,
    },
    ({ ctx, body }) => saveLtxDraft(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ltx/validate',
      tag: 'ComfyUI',
      summary: 'Check the LTX form locally. Does not contact a GPU.',
      role: 'OWNER',
      body: form,
    },
    ({ ctx, body }) => validateLtx(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/ltx/generate',
      tag: 'ComfyUI',
      summary: 'Queue an LTX video on the selected PC',
      role: 'OWNER',
      body: form,
    },
    async ({ ctx, body }) => {
      const result = await generateLtx(ctx, body);
      if (deps.enqueue) {
        try {
          await deps.enqueue('requests', 'ltx', { jobId: result.job.id });
        } catch {
          // The scheduler picks up a job that is still queued.
        }
      }
      return result;
    },
  );
  route(
    {
      method: 'GET',
      url: '/comfy/workers/:id/current-render',
      tag: 'ComfyUI',
      summary: 'Inspect the running prompt on one selected PC',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => inspectWorkerRender(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/workers/:id/current-render/interrupt',
      tag: 'ComfyUI',
      summary: 'Interrupt the confirmed running prompt on one selected PC',
      role: 'OWNER',
      params: idParam,
      body: z.object({ promptId: z.string().min(1).max(200) }).strict(),
    },
    ({ ctx, params, body }) => stopWorkerRender(ctx, params.id, body.promptId),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/workers',
      tag: 'ComfyUI',
      summary: 'Add a ComfyUI machine by its private address',
      role: 'OWNER',
      body: z.object({
        label: z.string().min(1).max(80),
        baseUrl: z.string().min(1).max(300),
        role: z.enum(['primary', 'secondary']),
        expectedVramGb: z.number().int().min(1).max(128).nullable(),
      }),
    },
    ({ ctx, body }) => saveGpuWorker(ctx, body),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/workers/:id/check',
      tag: 'ComfyUI',
      summary: 'Ask that ComfyUI for its stats and model list. Does not render.',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => checkGpuWorker(ctx, params.id),
  );
  route(
    {
      method: 'DELETE',
      url: '/comfy/workers/:id',
      tag: 'ComfyUI',
      summary: 'Remove a ComfyUI machine from the list',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => removeGpuWorker(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/workers/:id/loras',
      tag: 'ComfyUI',
      summary: 'List LoRA files installed on that PC',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => listWorkerLoras(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/autogen',
      tag: 'ComfyUI',
      summary: 'AutoGen runs and the PCs that can render them',
      role: 'OWNER',
    },
    ({ ctx }) => listAutogen(ctx),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/autogen',
      tag: 'ComfyUI',
      summary: 'Queue LTX clips from one song, one image, and one prompt',
      role: 'OWNER',
      body: z.object({
        prompt: z.string().max(20000),
        timestamps: z.string().max(2000),
        songName: z.string().min(1).max(300),
        audioLengthSec: z.number().positive().max(7200).nullable().optional(),
        audioFileId: uuid.nullable().optional(),
        imageFileId: uuid.nullable().optional(),
        audioUploadName: z.string().max(300).nullable().optional(),
        audioUploadWorkerId: uuid.nullable().optional(),
        imageUploadName: z.string().max(300).nullable().optional(),
        imageUploadWorkerId: uuid.nullable().optional(),
      }),
    },
    async ({ ctx, body }) => {
      const created = await createAutogenRun(ctx, body);
      if (deps.enqueue) {
        try {
          await deps.enqueue('requests', 'ltx', { autogen: created.id });
        } catch {
          // The LTX pass still picks the clips up on its next run.
        }
      }
      return created;
    },
  );
  route(
    {
      method: 'POST',
      url: '/comfy/autogen/clips/:id/cancel',
      tag: 'ComfyUI',
      summary: 'Cancel exactly one waiting or running AutoGen clip',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => cancelAutogenClip(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/windows-tasks',
      tag: 'ComfyUI',
      summary: 'Windows scheduled tasks the owner can see and restart',
      role: 'OWNER',
    },
    ({ ctx }) => listWindowsTasks(ctx),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/windows-tasks',
      tag: 'ComfyUI',
      summary: 'Remember a Task Scheduler name on a paired PC',
      role: 'OWNER',
      body: z.object({
        deviceId: uuid,
        label: z.string().min(1).max(80),
        taskName: z.string().min(1).max(200),
      }),
    },
    ({ ctx, body }) => addWindowsTask(ctx, body),
  );
  route(
    {
      method: 'DELETE',
      url: '/comfy/windows-tasks/:id',
      tag: 'ComfyUI',
      summary: 'Stop watching a scheduled task',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => removeWindowsTask(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/windows-tasks/:id/restart',
      tag: 'ComfyUI',
      summary: 'Ask that PC to stop and start this scheduled task',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => requestWindowsTaskRestart(ctx, params.id),
  );
  route(
    {
      method: 'GET',
      url: '/comfy/workers/:id/queue',
      tag: 'ComfyUI',
      summary: 'Whether that PC is rendering right now. Does not start a job.',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => workerQueue(ctx, params.id),
  );
  app.get('/comfy/workers/:id/input', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const name = z
      .string()
      .min(1)
      .max(300)
      .parse((req.query as { name?: string }).name);
    const { upstream, filename } = await openWorkerInput(ctxFor(deps, req), id, name);
    const type = upstream.headers.get('content-type');
    if (type) reply.header('content-type', type);
    reply.header('cache-control', 'private, max-age=3600');
    reply.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(filename)}`);
    reply.status(upstream.status);
    return reply.send(Readable.fromWeb(upstream.body as import('stream/web').ReadableStream));
  });

  app.post('/comfy/face-refinement/upload/:id', { bodyLimit: 260 * 1024 * 1024 }, async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    if (req.headers['x-requested-with'] !== 'creatoros' || !originAllowed(req, deps))
      throw forbidden('Cross-site request blocked (CSRF protection).');
    const { id } = idParam.parse(req.params);
    const kind = z.enum(['video', 'image']).parse((req.query as { kind?: string }).kind);
    const incoming = await req.file();
    if (!incoming) throw new AppError(400, 'BAD_REQUEST', 'Choose a file to upload.');
    const saved = await uploadFaceSource(ctxFor(deps, req), id, kind, {
      bytes: await incoming.toBuffer(),
      name: incoming.filename,
    });
    return reply.send({ data: saved, meta: { requestId: req.correlationId }, error: null });
  });

  app.post('/comfy/workers/:id/upload', { bodyLimit: 260 * 1024 * 1024 }, async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    if (req.headers['x-requested-with'] !== 'creatoros' || !originAllowed(req, deps))
      throw forbidden('Cross-site request blocked (CSRF protection).');
    const { id } = idParam.parse(req.params);
    const kind = z.enum(['image', 'audio', 'video']).parse((req.query as { kind?: string }).kind);
    const incoming = await req.file();
    if (!incoming) throw new AppError(400, 'BAD_REQUEST', 'Choose a file to upload.');
    const bytes = await incoming.toBuffer();
    const saved = await uploadLtxInput(ctxFor(deps, req), id, kind, {
      bytes,
      name: incoming.filename,
      mime: incoming.mimetype,
    });
    return reply.send({ data: saved, meta: { requestId: req.correlationId }, error: null });
  });

  route(
    {
      method: 'GET',
      url: '/comfy/h3/jobs/:id/live-preview',
      tag: 'ComfyUI',
      summary: 'Read the live sampler preview for one H3 job',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => h3LivePreview(ctx, params.id),
  );
  route(
    {
      method: 'POST',
      url: '/comfy/h3/jobs/:id/live-stop',
      tag: 'ComfyUI',
      summary: 'Stop one confirmed H3 render',
      role: 'OWNER',
      params: idParam,
    },
    ({ ctx, params }) => stopH3LiveRender(ctx, params.id),
  );

  app.get('/comfy/h3/jobs/:id/live-frame', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const frame = await h3LiveFrame(ctxFor(deps, req), id);
    return reply.header('cache-control', 'private, no-store').type(frame.mime).send(frame.bytes);
  });

  app.get('/comfy/jobs/:id/audio', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const { bytes, filename } = await openQwenAudio(
      deps.db,
      deps.config.env.attachmentsDir,
      req.session.orgId,
      id,
    );
    const playable = toPlayableAudio(filename, bytes);
    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const sliced = sliceAudioRange(playable.body, range);
    reply.header('content-type', playable.type);
    reply.header('accept-ranges', 'bytes');
    reply.header('cache-control', 'private, max-age=3600');
    if (sliced.contentRange) reply.header('content-range', sliced.contentRange);
    reply.header('content-length', String(sliced.body.length));
    return reply.status(sliced.status).send(sliced.body);
  });

  app.get('/comfy/jobs/:id/video', async (req, reply) => {
    if (!req.session) throw unauthorized();
    if (req.session.role !== 'OWNER') throw forbidden();
    const { id } = idParam.parse(req.params);
    const range = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const { upstream, filename } = await openLtxVideo(deps.db, req.session.orgId, id, range);
    if (upstream.status >= 400 && upstream.status !== 416) {
      throw new AppError(502, 'COMFY_VIDEO', 'The video is not ready to play from that PC.');
    }
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) reply.header(h, v);
    }
    const download = (req.query as { download?: string }).download === '1';
    if (download) {
      for (const [key, value] of Object.entries(attachmentHeaders(filename))) reply.header(key, value);
    } else {
      reply.header('cache-control', 'private, no-store');
      reply.header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(filename)}`);
    }
    reply.status(upstream.status);
    if (!upstream.body) return reply.send();
    return reply.send(Readable.fromWeb(upstream.body as import('stream/web').ReadableStream));
  });
}
