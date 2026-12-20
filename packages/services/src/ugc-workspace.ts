import {
  applyCaptionVocabulary,
  captionDepthModeSchema,
  type CaptionDepthMode,
} from '@creatoros/domain/ugc-captions';
import { randomUUID } from 'node:crypto';
import {
  animationPlanSchema,
  animationClipSchema,
  requiredAnimationSlots,
} from '@creatoros/domain/animation';
import {
  creativeCompositionSchema,
  captionDraftsSchema,
  creativeRecipeSchema,
  newCreativeComposition,
  type CreativeRecipe,
  type CreativeComposition,
} from '@creatoros/domain/ugc-creative';
import { creativeSource, renderCreativeLocal, transcribeCreativeLocal } from './ugc-creative-media';
import { readAgentFileBytes } from './agent-file';
import { mkdir, rename, writeFile, lstat } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { sql } from '@creatoros/db';
import { z } from 'zod';
import {
  type Campaign,
  canEditUgcVisualDraft,
  canEditUgcNextVoice,
  ugcVisualDraft,
  ugcImagePlanSchema,
  ugcImageProvenanceSchema,
  validateImageDependencies,
  type Shot,
  type VoiceSelection,
  audioRoute,
  lockedH3Shot,
  needsVoice,
  routingError,
  defaultBinding,
  renderReferences,
  dialogueVerified,
  speechFits,
  selectSpeechTake,
  resolveVoiceSelection,
  smartFingerprint,
  animationRenderKey,
  animationProtected,
  remapAnimationPlan,
  canonicalAnimationJson,
  promotePhotoAnimations,
  campaignAssetsReady,
  animationAssetEditIssues,
  reconcileAssetChanges,
  smartPlanIssues,
  type SmartPlan,
  type SmartReport,
} from '@creatoros/domain/ugc-model';
import { conflict, badRequest, notFound, systemCtx, type Ctx, type Db, type ServiceEnv } from './types';
import { createDraftProject } from './projects';
import { queueVoiceStudio, voiceStudioInput } from './voicestudio';
import { generateH3 } from './h3';
import {
  animationJobInput,
  queueAnimationJob,
  standaloneRecipe,
  openAnimationExport,
} from './animation-jobs';
import { h3Form } from './h3-form';
import { openQwenAudio } from './qwen';
import { uploadLtxInput } from './comfy';
import { assembleUgc, inspectUgcAudio, ugcAssemblyInput, ugcProjectJobs } from './ugc-assembly';
import {
  beginVideoProcessing,
  advanceVideoProcessing,
  cancelVideoProcessing,
  type ProcessingRun,
} from './ugc-video-processing';
import type { SmartAssemblyOptions } from './ugc-media-core';

const uuid = z.uuid();
const id = z.string().min(1).max(120);
const asset = z
  .object({
    id,
    kind: z.string().min(1).max(80),
    path: z.string().min(1).max(500),
    fileId: uuid.optional(),
    approved: z.boolean().optional(),
    imagePlan: ugcImagePlanSchema.optional(),
    provenance: ugcImageProvenanceSchema.optional(),
    versions: z.array(uuid).max(20).optional(),
  })
  .passthrough();
const shot = z
  .object({
    id,
    startSec: z.number().min(0),
    endSec: z.number().positive(),
    durationSec: z.number().min(1).max(10),
    type: z.enum(['h3', 'photo', 'remotion']),
    animation: animationClipSchema.optional(),
    animationJob: uuid.optional(),
    animationRenderKey: z.string().max(600000).optional(),
    mode: z.enum(['dialogue', 'vo', 'nat']),
    script: z.string().max(4000),
    prompt: z.string().max(30000),
    references: z
      .array(
        z.object({
          asset_id: id,
          role: z.string().max(200),
          target: z.enum([
            'start_frame',
            'model_reference',
            'image_generation_only',
            'qa_only',
            'edit_source',
          ]),
          order: z.number(),
        }),
      )
      .max(200),
    job: uuid.optional(),
    voiceJob: uuid.optional(),
    voiceRequest: uuid.optional(),
    pending: z.boolean().optional(),
    audioDirty: z.boolean().optional(),
    imageDirty: z.boolean().optional(),
    accepted: z.boolean().optional(),
    audioLibraryId: uuid.optional(),
    audioSource: z.enum(['native', 'voice', 'library']).optional(),
    audioLock: z.boolean().optional(),
    audioPurpose: z.enum(['dialogue', 'narration', 'music', 'reference']).optional(),
    editAudio: z.enum(['clip', 'narration', 'mix', 'mute']).optional(),
    binding: z.enum(['ref', 'i2v']).optional(),
  })
  .passthrough();
const range = z.object({
  startFrame: z.number().int().min(0).max(3600),
  endFrame: z.number().int().min(0).max(3600),
});
const smartPlan = z.object({
  version: z.literal(1),
  fps: z.literal(30),
  fingerprint: z.string().max(600000),
  analysisExportId: uuid.optional(),
  normalize: z.boolean(),
  fade: z.boolean(),
  shots: z
    .array(
      z.object({
        id,
        frames: z.number().int().min(30).max(300),
        startFrame: z.number().int().min(0).max(300),
        endFrame: z.number().int().min(0).max(300),
        protected: z.boolean(),
        reason: z.string().max(500),
        activity: z.array(range).max(500),
        speechActivity: z.array(range).max(500).optional(),
        speechDetector: z.enum(['webrtc-vad', 'energy-fallback', 'not-speech']).optional(),
        black: z.array(range).max(100),
        freeze: z.array(range).max(100),
        contactSheet: z
          .string()
          .max(140000)
          .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)
          .optional(),
        narrationOffsetFrames: z.number().int().min(-15).max(15),
        meanMotion: z.number().min(0).max(1),
      }),
    )
    .max(16),
});
const campaignsSchema = z
  .array(
    z
      .object({
        id,
        brand: z.string().min(1).max(200),
        product: z.string().min(1).max(200),
        creator: z.string().max(200),
        duration: z.number().min(1).max(600),
        assets: z.array(asset).max(200),
        shots: z.array(shot).min(1).max(120),
        source: z.record(z.string(), z.unknown()),
        projectId: uuid.optional(),
        videoWorker: uuid.optional(),
        rightsConfirmed: z.boolean().optional(),
        smartPlan: smartPlan.optional(),
        creative: creativeCompositionSchema.optional(),
        creativeDrafts: z
          .record(uuid, creativeCompositionSchema)
          .refine(
            (v) =>
              Object.keys(v).length <= 8 && Object.entries(v).every(([id, s]) => s.sourceExportId === id),
          )
          .optional(),
        animationPlan: animationPlanSchema.optional(),
        captionDrafts: captionDraftsSchema.optional(),
        captionSourceId: uuid.optional(),
        music: uuid.optional(),
        roomtone: uuid.optional(),
        sfx: uuid.optional(),
      })
      .passthrough(),
  )
  .max(100);
const nextVoice = z
  .object({
    workerId: uuid,
    profileId: z.string().min(1).max(200),
    profileRevision: z.string().min(1).max(300),
  })
  .strict();
const visualDraft = shot.pick({ prompt: true, references: true, binding: true }).strict();
export const ugcSaveInput = z
  .object({
    revision: z.number().int().min(0),
    campaignsJson: z.string().max(5000000),
    draftBaseJson: z.string().max(5000000).optional(),
    visualEdit: z
      .object({ campaignId: id, shotId: id, before: visualDraft, after: visualDraft })
      .strict()
      .optional(),
    voiceEdit: z
      .object({ campaignId: id, shotId: id, before: nextVoice.optional(), after: nextVoice.optional() })
      .strict()
      .optional(),
  })
  .strict()
  .refine((input) => !(input.visualEdit && input.voiceEdit), 'Select one scoped edit.');
export const ugcStartInput = z
  .object({
    revision: z.number().int().positive(),
    campaignId: id,
    mode: z.enum([
      'complete',
      'assemble',
      'audio',
      'videos',
      'shot',
      'retake',
      'analyze',
      'smart',
      'creative',
      'caption-transcribe',
      'caption-render',
      'caption-depth-preview',
    ]),
    shotId: id.optional(),
    defaultVoice: z
      .object({
        workerId: uuid,
        profileId: z.string().min(1).max(200),
        profileRevision: z.string().min(1).max(300),
        speed: z.number().min(0.75).max(1.25),
      })
      .optional(),
  })
  .strict();
type Run = {
  id: string;
  campaignId: string;
  mode:
    | 'complete'
    | 'assemble'
    | 'audio'
    | 'videos'
    | 'shot'
    | 'retake'
    | 'analyze'
    | 'smart'
    | 'creative'
    | 'caption-transcribe'
    | 'caption-render'
    | 'caption-depth-preview';
  originalExportId?: string;
  animationExportId?: string;
  finalizingAnimation?: boolean;
  shotId?: string;
  submitted?: boolean;
  checkedJobs?: string[];
  skippedShots?: string[];
  status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'STOPPED';
  detail: string;
  defaultVoice?: VoiceSelection & { speed: number };
  exportId?: string;
  startedAt: string;
  processing?: ProcessingRun;
  stopRequested?: boolean;
  snapshot?: Campaign;
  queue?: Run[];
};
type Workspace = { revision: number; campaigns: Campaign[]; run: Run | null };
const active = (r: Run | null) => r?.status === 'QUEUED' || r?.status === 'RUNNING';
const editableRun = (r: Run | null) => active(r) && ['shot', 'videos', 'complete'].includes(r!.mode);
const equalDraft = (a: unknown, b: unknown) => canonicalAnimationJson(a) === canonicalAnimationJson(b);
// Three-way merge applies only changed draft fields; the worker's newly admitted receipts
// are never replaced by an older browser snapshot. Arrays of entities are merged by id.
export function mergeUgcDraft(base: unknown, next: unknown, live: unknown, worker = false): unknown {
  if (equalDraft(base, next)) return live;
  if (equalDraft(base, live) || equalDraft(next, live)) return next;
  const record = (x: unknown): x is Record<string, unknown> =>
    !!x && typeof x === 'object' && !Array.isArray(x);
  if (
    Array.isArray(base) &&
    Array.isArray(next) &&
    Array.isArray(live) &&
    [...base, ...next, ...live].every((x) => record(x) && typeof x.id === 'string')
  ) {
    const byId = (a: Record<string, unknown>[]) => new Map(a.map((x) => [x.id, x]));
    const b = byId(base),
      n = byId(next),
      l = byId(live);
    const ids = [...new Set([...next.map((x) => x.id), ...live.map((x) => x.id)])];
    return ids
      .map((id) => mergeUgcDraft(b.get(id), n.get(id), l.get(id), worker))
      .filter((x) => x !== undefined);
  }
  if (record(base) && record(next) && record(live)) {
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const key of new Set([...Object.keys(base), ...Object.keys(next), ...Object.keys(live)])) {
      const value = mergeUgcDraft(base[key], next[key], live[key], worker);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (worker) return live;
  throw conflict('This draft field changed during production or on another device. Reload before retrying.');
}
function markSnapshotDifferences(rendered: Campaign, draft: Campaign) {
  for (const shot of draft.shots) {
    const previous = rendered.shots.find((s) => s.id === shot.id);
    if (!previous || !shot.job || shot.type !== 'h3') continue;
    const images = (c: Campaign, s: Shot) =>
      s.references.map((r) => [r, c.assets.find((a) => a.id === r.asset_id)?.fileId]);
    if (
      !equalDraft(
        [ugcVisualDraft(previous), images(rendered, previous), previous.firstFrame, previous.durationSec],
        [ugcVisualDraft(shot), images(draft, shot), shot.firstFrame, shot.durationSec],
      )
    ) {
      shot.imageDirty = true;
      shot.accepted = false;
    }
    if (
      !equalDraft(
        [previous.script, audioRoute(previous), previous.audioLibraryId, previous.voiceJob],
        [shot.script, audioRoute(shot), shot.audioLibraryId, shot.voiceJob],
      )
    ) {
      shot.audioDirty = true;
      shot.accepted = false;
    }
  }
}
function promoteRun(run: Run, campaigns: Campaign[]): Run {
  const [next, ...queue] = run.queue ?? [];
  if (!next) return { ...run, snapshot: undefined, queue: [] };
  const current = campaigns.find((c) => c.id === next.campaignId);
  if (next.snapshot && current) {
    const snapshot = next.snapshot;
    // The previous run may have created a project or admitted media after this
    // request was queued. Reuse the project, and retain the latest video receipt.
    snapshot.projectId = current.projectId ?? snapshot.projectId;
    for (const shot of snapshot.shots) {
      const latest = current.shots.find((s) => s.id === shot.id);
      if (!latest || shot.type !== latest.type) continue;
      if (latest.job && latest.job !== shot.job) {
        shot.previousJobs = [
          ...new Set([
            ...(latest.previousJobs ?? []),
            ...(shot.previousJobs ?? []),
            ...(shot.job ? [shot.job] : []),
          ]),
        ];
        shot.job = latest.job;
        shot.diagnosticJob = latest.diagnosticJob;
        shot.diagnostic = latest.diagnostic;
        shot.imageDirty = true;
      }
      if (
        !shot.voiceJob &&
        latest.voiceJob &&
        shot.script === latest.script &&
        equalDraft(shot.voiceOverride, latest.voiceOverride)
      ) {
        shot.voiceJob = latest.voiceJob;
        shot.voiceAdmission = latest.voiceAdmission;
        shot.voiceRequest = latest.voiceRequest;
      }
    }
  }
  return { ...next, queue };
}
function parseCampaigns(raw: string): Campaign[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw badRequest('Invalid campaign JSON.');
  }
  const parsed = campaignsSchema.parse(data) as unknown as Campaign[];
  if (new Set(parsed.map((c) => c.id)).size !== parsed.length) throw badRequest('Duplicate campaign IDs.');
  for (const c of parsed) {
    if (
      new Set(c.shots.map((s) => s.id)).size !== c.shots.length ||
      new Set(c.assets.map((a) => a.id)).size !== c.assets.length
    )
      throw badRequest('Duplicate shot or asset IDs.');
    if (
      c.shots.some(
        (s, i) => s.startSec !== (i ? c.shots[i - 1]!.endSec : 0) || s.endSec - s.startSec !== s.durationSec,
      ) ||
      c.shots.at(-1)?.endSec !== c.duration
    )
      throw badRequest('Invalid campaign timeline.');
    for (const s of c.shots) {
      if (s.type === 'remotion') {
        const a = s.animation;
        if (
          !a ||
          s.mode === 'dialogue' ||
          a.mode !== 'replace' ||
          a.config.aspect !== '9:16' ||
          a.startFrame !== Math.round(s.startSec * 30) ||
          a.endFrame !== Math.round(s.endSec * 30) ||
          requiredAnimationSlots(a.config).some((i) => !c.assets.some((x) => x.id === a.assets[i]))
        )
          throw badRequest('Invalid Remotion scene: ' + s.id);
      } else if (s.animation || s.animationJob || s.animationRenderKey)
        throw badRequest('Unexpected Remotion fields on non-animation shot');
    }

    if (
      c.animationPlan?.some(
        (a) =>
          a.endFrame > Math.round(c.duration * 30) ||
          requiredAnimationSlots(a.config).some((i) => !c.assets.some((x) => x.id === a.assets[i])),
      )
    )
      throw badRequest(
        'Animation plan references unavailable campaign asset IDs or exceeds campaign duration.',
      );
  }
  return parsed;
}
async function brandCheck(ctx: Ctx, brandId: string) {
  const r = await ctx.db.execute(
    sql`select id from brands where id=${brandId} and org_id=${ctx.orgId} and active and deleted_at is null`,
  );
  if (!r.rows.length) throw notFound('Creator');
}
async function validateLinks(ctx: Ctx, brandId: string, cs: Campaign[]) {
  for (const c of cs) {
    if (c.projectId) {
      const r = await ctx.db.execute(
        sql`select id from creative_projects where id=${c.projectId} and org_id=${ctx.orgId} and brand_id=${brandId} and deleted_at is null`,
      );
      if (!r.rows.length) throw badRequest('Campaign ' + c.id + ' has a project outside this creator.');
    }
    for (const s of c.shots.filter((s) => s.animationJob)) {
      if (!c.projectId) throw badRequest('Animation job requires a production project');
      const r = await ctx.db.execute(
        sql`select id from animation_jobs where id=${s.animationJob} and org_id=${ctx.orgId} and brand_id=${brandId} and project_id=${c.projectId}`,
      );
      if (!r.rows.length) throw badRequest('Animation job belongs to another project.');
    }
    const ids = [
      ...new Set(
        c.shots.flatMap((s) =>
          [
            s.job,
            s.voiceJob,
            ...(s.previousJobs ?? []),
            ...(s.previousVoiceJobs ?? []),
            s.speechCandidate?.jobId,
          ].filter((x): x is string => !!x),
        ),
      ),
    ];
    if (ids.length) {
      if (!c.projectId || ids.some((i) => !uuid.safeParse(i).success))
        throw badRequest('Invalid job links in ' + c.id);
      const r = await ctx.db.execute(
        sql`select id from generation_jobs where org_id=${ctx.orgId} and project_id=${c.projectId} and id in (${sql.join(
          ids.map((i) => sql`${i}::uuid`),
          sql`, `,
        )})`,
      );
      if (r.rows.length !== ids.length)
        throw badRequest('Campaign job links must belong to its production project.');
    }
  }
}
async function workspace(ctx: Ctx, brandId: string, lock = false): Promise<Workspace> {
  const r = await ctx.db.execute(
    sql`select revision,campaigns,run from ugc_workspaces where org_id=${ctx.orgId} and brand_id=${brandId} ${lock ? sql`for update` : sql``}`,
  );
  return (r.rows[0] as unknown as Workspace | undefined) ?? { revision: 0, campaigns: [], run: null };
}
async function response(ctx: Ctx, brandId: string, w: Workspace) {
  const exports = await ctx.db.execute(
    sql`select id,campaign_id as "campaignId",project_id as "projectId",byte_size as "byteSize",source_revision as "sourceRevision",created_at as "createdAt",edit_kind as "editKind",report,composition from ugc_exports where org_id=${ctx.orgId} and brand_id=${brandId} and status='READY' order by created_at desc limit 100`,
  );
  const ids = [
    ...new Set(w.campaigns.flatMap((c) => c.shots.flatMap((s) => (s.animationJob ? [s.animationJob] : [])))),
  ];
  const animationJobs = ids.length
    ? (
        await ctx.db.execute(
          sql`select id,status,detail from animation_jobs where org_id=${ctx.orgId} and brand_id=${brandId} and id in (${sql.join(
            ids.map((i) => sql`${i}::uuid`),
            sql`, `,
          )})`,
        )
      ).rows
    : [];
  // Return opaque JSON: the web API client recursively camelizes object keys, including imported source manifests.
  return {
    revision: w.revision,
    campaignsJson: JSON.stringify(w.campaigns),
    run: w.run
      ? {
          ...w.run,
          snapshot: undefined,
          queue: w.run.queue?.map(({ id, campaignId, mode, shotId, status, detail, startedAt }) => ({
            id,
            campaignId,
            mode,
            shotId,
            status,
            detail,
            startedAt,
          })),
        }
      : null,
    exports: exports.rows,
    animationJobs,
  };
}
export async function getUgcWorkspace(ctx: Ctx, brandId: string) {
  await brandCheck(ctx, brandId);
  return response(ctx, brandId, await workspace(ctx, brandId));
}
export async function saveUgcWorkspace(ctx: Ctx, brandId: string, input: z.infer<typeof ugcSaveInput>) {
  await brandCheck(ctx, brandId);
  if (input.draftBaseJson !== undefined) {
    return ctx.db.transaction(async (tx) => {
      const scoped = { ...ctx, db: tx };
      const w = await workspace(scoped, brandId, true);
      if (active(w.run) && !editableRun(w.run))
        throw conflict('This production operation still requires a stable draft.');
      const base = parseCampaigns(input.draftBaseJson!);
      const next = parseCampaigns(input.campaignsJson);
      const merged = mergeUgcDraft(base, next, w.campaigns) as Campaign[];
      if (editableRun(w.run)) {
        const run = w.run!;
        run.snapshot ??= structuredClone(w.campaigns.find((c) => c.id === run.campaignId)!);
        const edited = merged.find((c) => c.id === run.campaignId);
        if (edited && run.snapshot) markSnapshotDifferences(run.snapshot, edited);
        for (const reserved of [run, ...(run.queue ?? [])]) {
          const draft = merged.find((c) => c.id === reserved.campaignId);
          if (!draft || reserved.snapshot?.shots.some((s) => !draft.shots.some((d) => d.id === s.id)))
            throw conflict('A queued or running campaign or shot cannot be deleted.');
        }
        await tx.execute(
          sql`update ugc_workspaces set run=${JSON.stringify(run)}::jsonb where org_id=${ctx.orgId} and brand_id=${brandId}`,
        );
      }
      return saveUgcWorkspaceSnapshot(
        scoped,
        brandId,
        { revision: w.revision, campaignsJson: JSON.stringify(merged) },
        true,
      );
    });
  }
  if (input.visualEdit || input.voiceEdit) {
    const edit = (input.visualEdit ?? input.voiceEdit)!;
    return ctx.db.transaction(async (tx) => {
      const scoped = { ...ctx, db: tx };
      const w = await workspace(scoped, brandId, true);
      const c = w.campaigns.find((x) => x.id === edit.campaignId);
      const target = c?.shots.find((x) => x.id === edit.shotId);
      if (!c || !target) throw conflict('The shot is no longer available.');
      if (input.visualEdit) {
        const { before, after } = input.visualEdit;
        if (!canEditUgcVisualDraft(w.run, c, target))
          throw conflict(
            'This shot is already admitted or locked by production. Your draft was not applied.',
          );
        if (canonicalAnimationJson(ugcVisualDraft(target)) !== canonicalAnimationJson(before))
          throw conflict('The shot draft changed on another device. Reload before editing.');
        if (after.references.some((r) => !c.assets.some((a) => a.id === r.asset_id)))
          throw badRequest('Shot references must belong to its campaign.');
        Object.assign(target, after, { binding: after.binding, accepted: false });
        c.review = [];
      } else if (input.voiceEdit) {
        const { before, after } = input.voiceEdit;
        if (!canEditUgcNextVoice(w.run, c, target))
          throw conflict('This recording preference is currently locked.');
        if (canonicalAnimationJson(target.voiceOverride) !== canonicalAnimationJson(before))
          throw conflict('The next recording preference changed on another device.');
        target.voiceOverride = after;
      }
      // Patch only the permitted fields on the current locked row; never copy stale job IDs
      // or snapshots supplied by the browser over worker-owned receipts.
      return saveUgcWorkspaceSnapshot(
        scoped,
        brandId,
        {
          revision: w.revision,
          campaignsJson: JSON.stringify(w.campaigns),
        },
        true,
      );
    });
  }
  return saveUgcWorkspaceSnapshot(ctx, brandId, input);
}
async function saveUgcWorkspaceSnapshot(
  ctx: Ctx,
  brandId: string,
  input: z.infer<typeof ugcSaveInput>,
  allowActive = false,
) {
  const cs = parseCampaigns(input.campaignsJson);
  for (const c of cs) {
    try {
      validateImageDependencies(c.assets);
    } catch (e) {
      throw badRequest(String(e));
    }
  }
  await validateLinks(ctx, brandId, cs);
  // The existing revision compare-and-swap prevents a concurrent save from bypassing this check.
  const previous = input.revision !== 0 ? await workspace(ctx, brandId) : undefined;
  if (previous) {
    if (previous.revision !== input.revision) throw conflict('Campaign changed on another device.');
    for (const c of cs) {
      const old = previous.campaigns.find((x) => x.id === c.id);
      if (old) {
        const errors = animationAssetEditIssues(old, c);
        if (errors.length) throw badRequest(errors[0]!);
        Object.assign(c, reconcileAssetChanges(old, c));
      }
    }
  }
  for (const c of cs) {
    const existing = new Set(c.assets.map((a) => a.id));
    // Drafts and animation bindings must never point to a removed asset. H3 historical
    // references are checked above rather than changing legacy import semantics.
    for (const draft of [
      c.creative,
      ...Object.values(c.creativeDrafts ?? {}),
      ...Object.values(c.captionDrafts ?? {}),
    ]) {
      if (
        draft?.tracks.some((t) => t.kind === 'photo' && !existing.has(t.assetId)) ||
        draft?.animations?.some((a) =>
          requiredAnimationSlots(a.config).some((i) => !existing.has(a.assets[i]!)),
        )
      )
        throw badRequest('A saved edit references a missing campaign image.');
    }
  }
  // Validate the indexed ownership and image type for newly added animation assets
  // without fetching the entire image or changing legacy imported media.
  const animationFiles = [
    ...new Set(
      cs.flatMap((c) =>
        c.assets
          .filter(
            (a) =>
              a.fileId &&
              !previous?.campaigns
                .find((x) => x.id === c.id)
                ?.assets.some((old) => old.id === a.id && old.kind === a.kind && old.fileId === a.fileId),
          )
          .map((a) => a.fileId!),
      ),
    ),
  ];
  if (animationFiles.length) {
    const r = await ctx.db.execute(
      sql`select id from file_instances where org_id=${ctx.orgId} and archived_at is null and file_type='IMAGE' and id in (${sql.join(
        animationFiles.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})`,
    );
    if (r.rows.length !== animationFiles.length)
      throw badRequest('Campaign assets must be indexed images owned by this organization.');
  }
  const data = JSON.stringify(cs);
  const r =
    input.revision === 0
      ? await ctx.db.execute(
          sql`insert into ugc_workspaces(org_id,brand_id,campaigns) values(${ctx.orgId},${brandId},${data}::jsonb) on conflict do nothing returning revision,campaigns,run`,
        )
      : await ctx.db.execute(
          sql`update ugc_workspaces set campaigns=${data}::jsonb,revision=revision+1,updated_at=now() where org_id=${ctx.orgId} and brand_id=${brandId} and revision=${input.revision} and (${allowActive} or coalesce(run->>'status','') not in ('QUEUED','RUNNING')) returning revision,campaigns,run`,
        );
  if (!r.rows.length)
    throw conflict(
      'Campaign changed on another device or production is active. Local changes retained; reload the shared copy.',
      undefined,
      'UGC_REVISION',
    );
  return response(ctx, brandId, r.rows[0] as unknown as Workspace);
}
export async function startUgcRun(
  ctx: Ctx,
  brandId: string,
  input: z.infer<typeof ugcStartInput>,
  options: { strictRevision?: boolean } = {},
) {
  await brandCheck(ctx, brandId);
  return ctx.db.transaction(async (tx) => {
    const scoped = { ...ctx, db: tx };
    const w = await workspace(scoped, brandId, true);
    const waiting = active(w.run);
    if (
      ((options.strictRevision || !waiting) && w.revision !== input.revision) ||
      (waiting && !editableRun(w.run))
    )
      throw conflict('Campaign changed or production is already active.');
    if (waiting && (w.run!.queue?.length ?? 0) >= 20) throw conflict('The production queue is full.');
    if (waiting) w.run!.snapshot ??= structuredClone(w.campaigns.find((c) => c.id === w.run!.campaignId)!);
    const pendingAssets = await scoped.db.execute(
      sql`select id from ugc_asset_jobs where org_id=${ctx.orgId} and brand_id=${brandId} and campaign_id=${input.campaignId} and state in ('WAITING','GENERATING','REVIEWING') limit 1`,
    );
    if (pendingAssets.rows.length)
      throw conflict('Finish or cancel pending image generation before rendering.');
    const c = w.campaigns.find((x) => x.id === input.campaignId);
    if (!c) throw badRequest('Select a campaign.');
    if (['complete', 'videos'].includes(input.mode)) {
      const promoted = promotePhotoAnimations(c);
      Object.assign(c, promoted);
    }
    const target = input.shotId ? c.shots.find((s) => s.id === input.shotId) : undefined;
    if (
      (input.mode === 'shot' || input.mode === 'retake') &&
      (!target || (input.mode === 'shot' && target.type === 'photo'))
    )
      throw badRequest('Choose a valid shot.');
    const captionMode = ['caption-transcribe', 'caption-render', 'caption-depth-preview'].includes(
      input.mode,
    );
    if (input.mode === 'creative' || captionMode) {
      if (!c.projectId) throw badRequest('Create a production project before creative rendering.');
      await creativeSource(scoped, brandId, c.id, recipeFor(c, input.mode));
    }
    const visual = ['complete', 'assemble', 'videos', 'shot', 'analyze', 'smart'].includes(input.mode);
    if (input.mode === 'smart' && (!c.smartPlan || smartPlanIssues(c.smartPlan, c).length))
      throw badRequest('Analyze current footage and resolve the edit plan before applying smart cuts.');
    if (
      (visual && !campaignAssetsReady(c)) ||
      (input.mode !== 'creative' && !captionMode && c.shots.some((s) => s.pending)) ||
      c.projectPending
    )
      throw badRequest('Resolve missing assets or uncertain jobs first.');
    if (['complete', 'videos', 'shot'].includes(input.mode)) {
      c.shots = c.shots.map((s) =>
        s.type === 'h3' &&
        (input.mode === 'shot' ? s.id === input.shotId : !s.job || s.audioDirty || s.imageDirty)
          ? lockedH3Shot(s)
          : s,
      );
      for (const s of c.shots) {
        const problem = routingError(s);
        if (problem) throw badRequest(s.id + ': ' + problem);
      }
    }
    if (
      input.mode !== 'retake' &&
      input.mode !== 'creative' &&
      !captionMode &&
      c.shots.some((s) => routingError(s))
    )
      throw badRequest('Resolve audio routing errors before starting.');
    if (
      input.mode !== 'retake' &&
      input.mode !== 'creative' &&
      !captionMode &&
      c.shots.some(
        (s) =>
          (s.speechCandidate && !s.speechCandidate.jobId) ||
          (s.voiceRequest && !s.voiceJob && !s.voiceAdmission),
      )
    )
      throw badRequest('Resolve uncertain speech admissions first.');
    if (input.mode === 'retake' && (!target?.script.trim() || (target.voiceRequest && !target.voiceJob)))
      throw badRequest('A speech script and resolved original admission are required.');
    const run: Run = {
      id: randomUUID(),
      campaignId: c.id,
      mode: input.mode,
      shotId: input.shotId,
      status: 'QUEUED',
      detail: 'Waiting for server worker',
      defaultVoice: input.defaultVoice,
      startedAt: new Date().toISOString(),
      snapshot:
        ['shot', 'videos', 'complete'].includes(input.mode) || waiting ? structuredClone(c) : undefined,
    };
    const admitted = waiting ? { ...w.run!, queue: [...(w.run!.queue ?? []), run] } : run;
    await tx.execute(
      sql`update ugc_workspaces set campaigns=${JSON.stringify(w.campaigns)}::jsonb,run=${JSON.stringify(admitted)}::jsonb,revision=revision+1,updated_at=now() where org_id=${ctx.orgId} and brand_id=${brandId}`,
    );
    return response(scoped, brandId, { ...w, revision: w.revision + 1, run: admitted });
  });
}
export async function stopUgcRun(ctx: Ctx, brandId: string) {
  await brandCheck(ctx, brandId);
  await ctx.db.execute(
    sql`update ugc_workspaces set run=run||'{"queue":[]}'::jsonb||case when run->'processing'->>'target'='windows' and run->'processing'->>'phase' in ('dispatch','poll','retrieve') then '{"stopRequested":true,"detail":"Cancelling remote processing; waiting for worker acknowledgement."}'::jsonb else '{"status":"STOPPED","detail":"Stopped scheduling further work; submitted GPU jobs remain in Queue."}'::jsonb end,revision=revision+1,updated_at=now() where org_id=${ctx.orgId} and brand_id=${brandId} and run->>'status' in ('QUEUED','RUNNING')`,
  );
  return getUgcWorkspace(ctx, brandId);
}
type Job = { id: string; status: string; durationMs?: number; error?: string; provider?: string };
const terminal = (j?: Job) => !!j && ['SUCCEEDED', 'FAILED', 'CANCELLED'].includes(j.status);
async function exportFile(
  ctx: Ctx,
  brandId: string,
  c: Campaign,
  run: Run,
  revision: number,
  kind: 'original' | 'optimized' = 'original',
  analyze = false,
) {
  if (!c.projectId) throw badRequest('No project.');
  const clips = await Promise.all(
    c.shots.map(async (s) => {
      const a = c.assets.find((a) => a.id === s.photo),
        route = audioRoute(s);
      if (s.type === 'h3' && (!s.job || s.audioDirty || s.imageDirty || !dialogueVerified(s)))
        throw badRequest(s.id + ' needs validated footage.');
      if (s.type === 'photo' && !a?.fileId) throw badRequest('Add original photo ' + s.id);
      if (s.type === 'remotion' && !(await readySceneAnimation(ctx, brandId, c, s)))
        throw badRequest(s.id + ' requires the current Remotion scene render.');

      return {
        id: s.id,
        duration: s.durationSec,
        jobId: s.type === 'h3' ? s.job : undefined,
        photoId: s.type === 'photo' ? a?.fileId : undefined,
        animationId: s.type === 'remotion' ? s.animationJob : undefined,
        mode: s.mode,
        editAudio: route.edit,
        voiceJobId: route.edit === 'narration' || route.edit === 'mix' ? s.voiceJob : undefined,
        clipGain: s.clipGain,
        narrationGain: s.narrationGain,
      };
    }),
  );
  const body = ugcAssemblyInput.parse({
    projectId: c.projectId,
    clips,
    musicId: c.music,
    roomtoneId: c.roomtone,
    sfxId: c.sfx,
    musicGain: c.musicGain,
    roomtoneGain: c.roomtoneGain,
    sfxGain: c.sfxGain,
    sfxAt: c.sfxAt ?? 20.8,
    productLabel: (c.brand + ' ' + c.product).slice(0, 200),
  });
  const fingerprint = smartFingerprint(c);
  const protectedIds = c.shots
    .filter(
      (s) =>
        animationProtected(c, s) ||
        (s.type === 'h3' &&
          (s.mode !== 'dialogue' ||
            /\b(spray|apply|uncap|pour|press|pick up|put down|lower|raise|twist)\b/i.test(s.prompt))) ||
        (!!c.sfx && (c.sfxAt ?? 20.8) >= s.startSec && (c.sfxAt ?? 20.8) < s.endSec),
    )
    .map((s) => s.id);
  const exportId =
    kind === 'original' && run.mode === 'complete' ? (run.originalExportId ??= randomUUID()) : run.id;
  const smart: Omit<SmartAssemblyOptions, 'onPlan' | 'onReport'> = {
    mode: kind === 'optimized' ? 'apply' : analyze ? 'analyze' : 'report',
    fingerprint,
    protectedIds,
    plan: c.smartPlan,
  };
  if (!run.processing || run.processing.jobId !== exportId) {
    run.processing = await beginVideoProcessing(ctx, exportId);
    run.detail = run.processing.label + ': ' + run.processing.stage;
    return false;
  }
  const processing = run.processing;
  let bytes: Buffer;
  let report: SmartReport | undefined;
  if (processing.target === 'windows') {
    const result = await advanceVideoProcessing(ctx, processing, body, smart);
    run.detail = processing.label + ': ' + processing.stage;
    if (!result) return false;
    bytes = result.bytes;
    report = result.report;
    if (result.plan) c.smartPlan = result.plan;
    if (report) c.smartReport = report;
  } else {
    if (processing.phase === 'prepare') {
      processing.phase = 'stage';
      processing.stage = 'Processing footage on Ubuntu (CPU)';
      run.detail = processing.label + ': ' + processing.stage;
      return false;
    }
    bytes = await assembleUgc(ctx, body, {
      ...smart,
      onPlan: (p) => {
        c.smartPlan = p;
      },
      onReport: (r) => {
        report = r;
        c.smartReport = r;
      },
    });
    processing.encoder = 'cpu';
  }
  if (analyze && c.smartPlan) c.smartPlan.analysisExportId = exportId;
  if (report && kind === 'optimized' && c.smartPlan) {
    report.originalDurationSec = c.duration;
    report.removedSec = Math.max(0, c.duration - report.durationSec);
    report.sourceExportId = c.smartPlan.analysisExportId;
    report.cuts = c.smartPlan.shots.map((s) => ({
      id: s.id,
      startFrame: s.startFrame,
      endFrame: s.endFrame,
      narrationOffsetFrames: s.narrationOffsetFrames,
    }));
  }
  const dir = join(ctx.env.attachmentsDir, 'ugc-exports', ctx.orgId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const filename = join(dir, exportId + '.mp4'),
    temp = filename + '.tmp';
  await writeFile(temp, bytes, { mode: 0o600 });
  await rename(temp, filename);
  await ctx.db.execute(
    sql`insert into ugc_exports(id,org_id,brand_id,campaign_id,project_id,status,byte_size,source_revision,edit_kind,report) values(${exportId},${ctx.orgId},${brandId},${c.id},${c.projectId},'READY',${bytes.length},${revision},${kind},${JSON.stringify(report ?? null)}::jsonb) on conflict(id) do nothing`,
  );
  run.exportId = exportId;
  c.review = [];
  processing.phase = 'done';
  processing.stage = 'Export saved and ready to play';
  return true;
}
export async function openUgcExport(ctx: Ctx, exportId: string) {
  const r = await ctx.db.execute(
    sql`select id from ugc_exports where id=${exportId} and org_id=${ctx.orgId} and status='READY'`,
  );
  const row = r.rows[0] as { id: string } | undefined;
  if (!row) throw notFound('UGC export');
  const id = uuid.parse(row.id);
  const path = storedVideoPath(ctx, 'ugc-exports', id + '.mp4');
  const info = await lstat(path).catch(() => null);
  if (!info?.isFile()) throw notFound('UGC export file');
  return { id, path, size: info.size };
}

// Generated media lives under a server-owned, organization-scoped directory.
// Reject path components rather than silently translating them to other filenames.
function storedVideoPath(ctx: Ctx, area: 'ugc-exports' | 'ugc-depth', filename: string) {
  const orgId = uuid.parse(ctx.orgId);
  const dir = resolve(ctx.env.attachmentsDir, area, orgId);
  if (filename !== basename(filename) || !/^[a-zA-Z0-9.-]+\.mp4$/.test(filename))
    throw badRequest('Invalid generated media filename.');
  const path = resolve(dir, basename(filename));
  if (!path.startsWith(dir + sep)) throw badRequest('Invalid generated media path.');
  return path;
}
function mattePath(ctx: Ctx, sourceId: string, mode: CaptionDepthMode) {
  const id = uuid.parse(sourceId);
  const quality = captionDepthModeSchema.parse(mode);
  return storedVideoPath(ctx, 'ugc-depth', id + '-' + quality + '-v1.mp4');
}
export async function openUgcMatte(ctx: Ctx, sourceId: string, mode: CaptionDepthMode) {
  const id = uuid.parse(sourceId);
  const validatedMode = captionDepthModeSchema.parse(mode);
  const source = await openUgcExport(ctx, id);
  const path = mattePath(ctx, source.id, validatedMode);
  const info = await lstat(path).catch(() => null);
  return info?.isFile() && info.size > 0 && info.size <= 64 * 1024 * 1024
    ? { path, size: info.size, revision: String(info.mtimeMs) }
    : null;
}
function recipeFor(c: Campaign, mode: Run['mode'] = 'creative'): CreativeRecipe {
  if (mode === 'caption-transcribe' || mode === 'caption-render' || mode === 'caption-depth-preview') {
    const draft = c.captionSourceId ? c.captionDrafts?.[c.captionSourceId] : undefined;
    if (!draft?.style.captionDesign) throw badRequest('Select a caption source and save its design first.');
    if (
      mode === 'caption-render' &&
      !draft.words.some((w) => !w.hidden) &&
      !draft.textOverlays?.length &&
      !draft.audioTracks?.length
    )
      throw badRequest('Add captions, text or audio before rendering.');
    return creativeRecipeSchema.parse({
      composition: {
        ...draft,
        captionAnalyzeSpeakers: mode === 'caption-transcribe' && draft.captionAnalyzeSpeakers === true,
        autoTranscribe: mode === 'caption-transcribe' && !draft.captionAnalyzeSpeakers,
        autoBeats: false,
        tracks: [],
        ...(mode === 'caption-render' ? {} : { textOverlays: undefined, audioTracks: undefined }),
      },
      photos: [],
      transcriptOnly: mode === 'caption-transcribe',
      ...(mode === 'caption-depth-preview' ? { depthPreviewOnly: true } : {}),
    });
  }

  if (!c.creative) throw badRequest('Create a composition from a completed source export first.');
  const ids = [
    ...new Set([
      ...c.creative.tracks.flatMap((t) => (t.kind === 'photo' ? [t.assetId] : [])),
      ...(c.creative.animations ?? []).flatMap((a) =>
        requiredAnimationSlots(a.config).map((i) => a.assets[i]!),
      ),
    ]),
  ];
  const photos = ids.map((assetId) => {
    const a = c.assets.find((a) => a.id === assetId && a.fileId);
    if (!a?.fileId) throw badRequest('Add the product photo before creative rendering: ' + assetId);
    return { assetId, fileId: a.fileId };
  });
  return creativeRecipeSchema.parse({ composition: c.creative, photos });
}
export async function openCreativePhoto(ctx: Ctx, brandId: string, campaignId: string, assetId: string) {
  await brandCheck(ctx, brandId);
  const w = await workspace(ctx, brandId);
  const c = w.campaigns.find((c) => c.id === campaignId);
  const a = c?.assets.find((a) => a.id === assetId && a.fileId);
  if (!a?.fileId) throw notFound('Product photo');
  const media = await readAgentFileBytes(ctx.db, ctx.env, ctx.orgId, a.fileId, 20 * 1024 * 1024);
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(media.mime))
    throw badRequest('Unsupported product photo.');
  return media;
}
async function advanceCreative(ctx: Ctx, brandId: string, c: Campaign, run: Run, revision: number) {
  if (!c.projectId) throw badRequest('Missing production project.');
  const recipe = recipeFor(c, run.mode);
  await creativeSource(ctx, brandId, c.id, recipe);
  if (!run.processing) {
    if (
      recipe.depthPreviewOnly &&
      (await openUgcMatte(
        ctx,
        recipe.composition.sourceExportId,
        recipe.composition.captionDepth?.mode ?? 'person',
      ))
    ) {
      run.status = 'SUCCEEDED';
      run.detail = 'Reused cached foreground confidence matte.';
      return;
    }
    run.processing = await beginVideoProcessing(ctx, run.id);
    run.detail = run.processing.label + ': Selecting creative renderer';
    return;
  }
  const p = run.processing;
  let result: { bytes: Buffer; creative?: CreativeComposition; report?: SmartReport } | null;
  if (p.target === 'windows') {
    result = await advanceVideoProcessing(ctx, p, recipe, {
      mode: 'report',
      fingerprint: 'creative:' + recipe.composition.sourceExportId,
      protectedIds: [],
    });
    run.detail = p.label + ': ' + p.stage;
    if (!result) return;
  } else {
    if (p.phase === 'prepare') {
      p.phase = 'stage';
      p.stage = recipe.transcriptOnly
        ? 'Transcribing captions on Ubuntu'
        : 'Rendering creative composition on Ubuntu';
      run.detail = p.label + ': ' + p.stage;
      return;
    }
    result = recipe.transcriptOnly
      ? await transcribeCreativeLocal(ctx, recipe)
      : await renderCreativeLocal(ctx, recipe);
    p.encoder = 'cpu';
  }
  if (recipe.transcriptOnly) {
    if (!result.creative || result.creative.autoTranscribe)
      throw badRequest('Transcript receipt incomplete.');
    const id = recipe.composition.sourceExportId;
    const analysis = recipe.composition.captionAnalyzeSpeakers === true;
    if (analysis) {
      const withoutSpeaker = (words: CreativeComposition['words']) =>
        words.map(({ speaker, ...rest }) => rest);
      if (
        result.creative.captionAnalyzeSpeakers ||
        JSON.stringify(withoutSpeaker(result.creative.words)) !==
          JSON.stringify(withoutSpeaker(recipe.composition.words))
      )
        throw badRequest('Speaker analysis changed the original transcript.');
    }
    c.captionDrafts = {
      ...c.captionDrafts,
      [id]: {
        ...recipe.composition,
        textOverlays: c.captionDrafts?.[id]?.textOverlays,
        audioTracks: c.captionDrafts?.[id]?.audioTracks,
        captionAnalyzeSpeakers: false,
        captionTranslation: analysis ? recipe.composition.captionTranslation : undefined,
        words: analysis
          ? result.creative.words
          : applyCaptionVocabulary(result.creative.words, recipe.composition.style.captionDesign?.vocabulary),
        autoTranscribe: false,
      },
    };
    p.phase = 'done';
    p.stage = analysis ? 'Speaker labels saved' : 'Transcript saved';
    run.status = 'SUCCEEDED';
    run.detail = analysis
      ? 'Speaker analysis complete. Review unknown and assigned words; your transcript is unchanged.'
      : result.creative.words.length
        ? result.creative.words.length + ' timed words saved. Choose a caption style and preview.'
        : 'No speech detected. Import SRT or add words manually.';
    return;
  }
  if (recipe.depthPreviewOnly) {
    if (
      !result.creative ||
      result.creative.sourceExportId !== recipe.composition.sourceExportId ||
      result.creative.durationFrames !== recipe.composition.durationFrames ||
      (result.creative.captionDepth?.mode ?? 'person') !==
        (recipe.composition.captionDepth?.mode ?? 'person') ||
      result.bytes.length <= 0 ||
      result.bytes.length > 64 * 1024 * 1024
    )
      throw badRequest('Invalid depth preview receipt.');
    const path = mattePath(
      ctx,
      recipe.composition.sourceExportId,
      recipe.composition.captionDepth?.mode ?? 'person',
    );
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const temporary = path + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, result.bytes, { mode: 0o600, flag: 'wx' });
    await rename(temporary, path);
    p.phase = 'done';
    p.stage = 'Foreground matte cached';
    run.status = 'SUCCEEDED';
    run.detail = 'Depth preview ready. Caption edits and threshold/feather changes reuse the matte.';
    return;
  }
  if (!result.creative || !result.report)
    throw badRequest('Creative renderer returned an incomplete receipt.');
  const dir = join(ctx.env.attachmentsDir, 'ugc-exports', ctx.orgId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const filename = join(dir, run.id + '.mp4');
  await writeFile(filename + '.tmp', result.bytes, { mode: 0o600 });
  await rename(filename + '.tmp', filename);
  await ctx.db.execute(
    sql`insert into ugc_exports(id,org_id,brand_id,campaign_id,project_id,status,byte_size,source_revision,edit_kind,report,composition) values(${run.id},${ctx.orgId},${brandId},${c.id},${c.projectId},'READY',${result.bytes.length},${revision},'creative',${JSON.stringify(result.report)}::jsonb,${JSON.stringify(result.creative)}::jsonb) on conflict(id) do nothing`,
  );
  if (run.mode === 'creative' && result.creative.animations?.length) c.captionSourceId = run.id;
  if (run.mode === 'caption-render')
    c.captionDrafts = { ...c.captionDrafts, [result.creative.sourceExportId]: result.creative };
  else c.creative = result.creative;
  c.review = [];
  run.exportId = run.id;
  p.phase = 'done';
  p.stage = 'Creative MP4 saved';
  run.status = 'SUCCEEDED';
  run.detail = 'Creative render ready. Review captions, timing, audio and product accuracy.';
}
function sceneAnimationInput(c: Campaign, s: Shot) {
  const a = s.animation;
  if (!a || !c.projectId) throw badRequest('Missing Remotion configuration or production project');
  return animationJobInput.parse({
    config: a.config,
    durationFrames: Math.round(s.durationSec * 30),
    projectId: c.projectId,
    bindings: a.assets.map((assetId, i) => {
      if (!requiredAnimationSlots(a.config).includes(i)) return null;
      const asset = c.assets.find((x) => x.id === assetId && x.fileId);
      if (!asset?.fileId) throw badRequest('Add animation asset ' + assetId);
      return asset.fileId;
    }),
    rightsConfirmed: true,
  });
}
async function currentSceneAnimation(ctx: Ctx, brandId: string, c: Campaign, s: Shot) {
  if (!s.animationJob || s.animationRenderKey !== animationRenderKey(c, s)) return undefined;
  const r = await ctx.db.execute(
    sql`select id,status,detail,recipe from animation_jobs where id=${s.animationJob} and org_id=${ctx.orgId} and brand_id=${brandId} and project_id=${c.projectId}`,
  );
  const row = r.rows[0] as { id: string; status: string; detail: string; recipe: unknown } | undefined;
  if (
    !row ||
    canonicalAnimationJson(creativeRecipeSchema.parse(row.recipe)) !==
      canonicalAnimationJson(standaloneRecipe(row.id, sceneAnimationInput(c, s)))
  )
    return undefined;
  return row;
}
async function readySceneAnimation(ctx: Ctx, brandId: string, c: Campaign, s: Shot) {
  const job = await currentSceneAnimation(ctx, brandId, c, s);
  if (job?.status !== 'READY') return false;
  await openAnimationExport(ctx, job.id);
  return true;
}
async function advanceSceneAnimations(ctx: Ctx, brandId: string, c: Campaign, run: Run) {
  for (const s of c.shots.filter(
    (s) => s.type === 'remotion' && (run.mode !== 'shot' || run.shotId === s.id),
  )) {
    const old = await currentSceneAnimation(ctx, brandId, c, s);
    if (run.mode === 'videos' && old && ['FAILED', 'STOPPED'].includes(old.status)) {
      run.skippedShots = [...new Set([...(run.skippedShots ?? []), s.id])];
      continue;
    }
    if (old && (old.status === 'QUEUED' || old.status === 'RUNNING')) {
      if (run.mode === 'shot') run.submitted = true;
      run.detail = s.id + ' Remotion: ' + old.detail;
      return false;
    }
    if (old?.status === 'READY' && !(run.mode === 'shot' && !run.submitted)) {
      await openAnimationExport(ctx, old.id);
      continue;
    }
    if (['assemble', 'analyze', 'smart'].includes(run.mode))
      throw badRequest(s.id + ' requires a fresh Remotion render.');
    if (old && ['FAILED', 'STOPPED'].includes(old.status) && run.submitted)
      throw badRequest(s.id + ' animation ' + old.status + ': ' + old.detail);
    if (old && ['FAILED', 'STOPPED'].includes(old.status) && run.mode !== 'shot')
      throw badRequest(s.id + ' animation ' + old.status + '; regenerate the scene: ' + old.detail);
    const input = sceneAnimationInput(c, s);
    const result = await queueAnimationJob(ctx, brandId, input);
    s.animationJob = result.id;
    s.animationRenderKey = animationRenderKey(c, s);
    s.accepted = false;
    if (run.mode === 'shot') run.submitted = true;
    run.detail = s.id + ' Remotion scene queued (no H3 generation)';
    return false;
  }
  return true;
}
async function advance(ctx: Ctx, brandId: string, w: Workspace) {
  const run = w.run!;
  if (run.stopRequested && run.processing) {
    try {
      if (!(await cancelVideoProcessing(ctx, run.processing))) {
        run.detail = 'Cancelling remote processing; waiting for worker acknowledgement.';
        return;
      }
    } catch {
      run.detail = 'Cancellation pending: waiting for processing worker connection.';
      return;
    }
    run.status = 'STOPPED';
    run.processing.stage = 'Stopped; no server export registered';
    run.detail = 'Remote processing stopped.';
    return;
  }
  const c = w.campaigns.find((c) => c.id === run.campaignId);
  if (!c) throw badRequest('Campaign missing.');
  run.status = 'RUNNING';
  if (run.finalizingAnimation && run.animationExportId) {
    const sub = { ...run, id: run.animationExportId, mode: 'creative' as const };
    await advanceCreative(ctx, brandId, c, sub, w.revision);
    run.processing = sub.processing;
    run.detail = sub.detail;
    run.status = sub.status;
    if (sub.status === 'SUCCEEDED') {
      run.exportId = sub.exportId;
      run.finalizingAnimation = false;
      run.detail = 'Final video with research animations saved. Review and apply captions.';
    }
    return;
  }
  if (['creative', 'caption-transcribe', 'caption-render', 'caption-depth-preview'].includes(run.mode)) {
    await advanceCreative(ctx, brandId, c, run, w.revision);
    return;
  }
  if (!c.projectId) {
    if (['assemble', 'analyze', 'smart'].includes(run.mode)) throw badRequest('No production project.');
    const p = await createDraftProject(ctx.db, ctx, {
      title: (c.brand + ' — ' + c.product + ' [' + c.id + ']').slice(0, 200),
      type: 'OTHER',
      brandId,
    });
    c.projectId = p.id;
    c.projectPending = false;
    run.detail = 'Production project created';
    return;
  }
  const projectId = c.projectId;
  const rows = (await ugcProjectJobs(ctx, projectId)).jobs as unknown as Job[];
  const job = (id?: string) => rows.find((j) => j.id === id);
  if (run.mode === 'retake') {
    const s = c.shots.find((s) => s.id === run.shotId)!;
    if (s.job && !terminal(job(s.job))) throw badRequest('Wait for the active video job.');
    if (s.voiceJob && !terminal(job(s.voiceJob))) throw badRequest('Wait for the original speech job.');
    if (!run.submitted) {
      let a = s.speechCandidate;
      if (a?.jobId && !terminal(job(a.jobId))) throw badRequest('An alternate take is already running.');
      if (!a || a.jobId) {
        const v = resolveVoiceSelection(c, s, run.defaultVoice);
        if (!v) throw badRequest('Choose a saved voice.');
        if (a?.jobId) s.previousVoiceJobs = [...new Set([...(s.previousVoiceJobs ?? []), a.jobId])];
        a = { ...v, requestId: randomUUID(), text: s.script, speed: run.defaultVoice?.speed ?? 1 };
      }
      const res = await queueVoiceStudio(
        ctx,
        voiceStudioInput.parse({
          requestId: a.requestId,
          workerId: a.workerId,
          profileId: a.profileId,
          profileRevision: a.profileRevision,
          text: a.text,
          speed: a.speed,
          projectId,
          brandId,
          rightsConfirmed: true,
        }),
      );
      s.speechCandidate = { ...a, jobId: res.job.id };
      run.submitted = true;
      run.detail = 'Alternate speech queued';
      return;
    }
    const j = job(s.speechCandidate?.jobId);
    if (!j) throw badRequest('Alternate speech receipt missing.');
    if (!terminal(j)) {
      run.detail = 'Waiting for alternate speech';
      return;
    }
    if (j.status !== 'SUCCEEDED')
      throw badRequest('Alternate speech ' + j.status + '; original recording retained.');
    run.status = 'SUCCEEDED';
    if (s.type === 'remotion' && !s.voiceJob && speechFits(j, s.durationSec) && s.speechCandidate?.jobId) {
      Object.assign(s, selectSpeechTake(s, s.speechCandidate.jobId));
      run.detail = 'First animation narration ready and selected. Visual render unchanged.';
      return;
    }
    run.detail = speechFits(j, s.durationSec)
      ? 'Alternate recording ready to preview and select.'
      : 'Alternate recording exceeds duration or is unverified; original retained.';
    return;
  }
  for (const s of c.shots.filter(needsVoice)) {
    if (!s.voiceJob) {
      if (!['complete', 'audio', 'videos', 'shot'].includes(run.mode))
        throw badRequest(s.id + ' speech missing. Generate audio first.');
      const v = resolveVoiceSelection(c, s, run.defaultVoice);
      const a =
        s.voiceAdmission ??
        (v
          ? {
              ...v,
              requestId: s.voiceRequest ?? randomUUID(),
              text: s.script,
              speed: run.defaultVoice?.speed ?? 1,
            }
          : undefined);
      if (!a) throw badRequest(s.id + ' select a saved voice.');
      const p = voiceStudioInput.parse({
        requestId: a.requestId,
        workerId: a.workerId,
        profileId: a.profileId,
        profileRevision: a.profileRevision,
        text: a.text,
        speed: a.speed,
        projectId,
        brandId,
        rightsConfirmed: true,
      });
      const res = await queueVoiceStudio(ctx, p);
      s.voiceJob = res.job.id;
      s.voiceRequest = a.requestId;
      s.voiceAdmission = undefined;
      run.detail = s.id + ' speech queued';
      return;
    }
    const j = job(s.voiceJob);
    if (!j || j.provider !== 'comfyui-voicestudio-tts') throw badRequest(s.id + ' speech receipt missing.');
    if (!terminal(j)) {
      run.detail = 'Waiting for ' + s.id + ' speech';
      return;
    }
    if (!speechFits(j, s.durationSec))
      throw badRequest(s.id + ' speech failed or does not fit; select a new take.');
  }
  if (run.mode === 'audio') {
    run.status = 'SUCCEEDED';
    run.detail = 'All required speech ready.';
    return;
  }
  for (const s of c.shots.filter((s) => s.type === 'h3' && (run.mode !== 'shot' || s.id === run.shotId))) {
    if (run.mode === 'videos' && s.job && ['FAILED', 'CANCELLED'].includes(job(s.job)?.status ?? '')) {
      run.skippedShots = [...new Set([...(run.skippedShots ?? []), s.id])];
      continue;
    }
    if (run.mode === 'videos' && run.skippedShots?.includes(s.id)) continue;

    if (!s.job || s.audioDirty || s.imageDirty || (run.mode === 'shot' && !run.submitted)) {
      if (['assemble', 'analyze', 'smart'].includes(run.mode)) throw badRequest(s.id + ' needs a render.');
      if (s.job && !terminal(job(s.job))) {
        run.detail = 'Waiting for prior ' + s.id + ' take';
        return;
      }
      if (!c.videoWorker) throw badRequest('Select a video worker.');
      const binding = defaultBinding(s),
        refs = renderReferences(c, { ...s, binding }),
        route = audioRoute(s);
      if (!route.lock) throw badRequest(s.id + ' requires locked audio before H3 generation.');
      const images = refs.map((r) => ({
        fileId: r.fileId,
        uploadName: null,
        uploadWorkerId: null,
        shared: false,
      }));
      let upload: string | null = null;
      if (route.source === 'voice') {
        const wav = await openQwenAudio(ctx.db, ctx.env.attachmentsDir, ctx.orgId, s.voiceJob!);
        upload = (
          await uploadLtxInput(ctx, c.videoWorker, 'audio', {
            bytes: wav.bytes,
            name: 'ugc-' + s.voiceJob + '.wav',
            mime: 'audio/wav',
          })
        ).name;
      }
      const prompt =
        'Actual attached images: ' +
        refs.map((r, i) => '<Picture ' + (i + 1) + '> ' + r.role).join('; ') +
        '. ' +
        s.prompt +
        ' AUDIO ROUTING OVERRIDE: ' +
        (route.source === 'native'
          ? 'No input; generate appropriate native audio.'
          : route.lock
            ? 'One locked audio recording.'
            : 'One unlocked audio reference.') +
        ' ' +
        (route.purpose === 'narration'
          ? route.source === 'native' && ['narration', 'mix'].includes(route.edit)
            ? 'Natural non-speech sounds only; narration added separately.'
            : 'Off-screen narration; no visible speech.'
          : route.purpose === 'dialogue'
            ? 'Natural synchronized dialogue.'
            : route.purpose === 'music'
              ? 'Music, not dialogue.'
              : 'Natural sound; no invented speech.');
      const form = h3Form.parse({
        projectId,
        workerId: c.videoWorker,
        imageFileId: images[0]!.fileId,
        imageUploadName: null,
        imageUploadWorkerId: null,
        prompt,
        aspectRatio: '9:16',
        megapixels: 1,
        upscaleBy: 1.5,
        audioLocked: route.lock,
        shareAudio: false,
        shareVideo: false,
        videoLocked: false,
        segments: [
          {
            continuity: 'shot',
            taskMode: binding,
            refImageSize: 'max',
            prompt,
            durationSec: s.durationSec,
            images,
            audioFileId: route.source === 'library' ? s.audioLibraryId : null,
            audioUploadName: upload,
            audioUploadWorkerId: upload ? c.videoWorker : null,
            audioLocked: route.lock,
          },
        ],
      });
      const res = await generateH3(ctx, form, { skipDraft: true });
      if (s.job) s.previousJobs = [...new Set([...(s.previousJobs ?? []), s.job])];
      Object.assign(s, {
        job: res.job.id,
        binding,
        audioSource: route.source,
        audioLock: route.lock,
        audioPurpose: route.purpose,
        audioDirty: undefined,
        imageDirty: undefined,
        accepted: false,
        diagnostic: undefined,
        diagnosticJob: undefined,
        audioReceipt: upload ? { name: upload, workerId: c.videoWorker, voiceJob: s.voiceJob! } : undefined,
      });
      if (run.mode === 'shot') run.submitted = true;
      run.detail = s.id + ' video queued';
      return;
    }
    const j = job(s.job);
    if (!j || j.provider !== 'comfyui-h3') throw badRequest(s.id + ' render receipt missing.');
    if (!terminal(j)) {
      run.detail = 'Waiting for ' + s.id + ' video';
      return;
    }
    if (j.status !== 'SUCCEEDED') throw badRequest(s.id + ' render ' + j.status + '; retry that shot.');
    if (!run.checkedJobs?.includes(s.job) || s.diagnosticJob !== s.job || !s.diagnostic) {
      const d = await inspectUgcAudio(ctx, {
        projectId,
        jobId: s.job,
        voiceJobId: audioRoute(s).source === 'voice' ? s.voiceJob : undefined,
      });
      s.diagnostic = d;
      s.diagnosticJob = s.job;
      run.checkedJobs = [...new Set([...(run.checkedJobs ?? []), s.job])];
      run.detail = s.id + ' audio inspected';
      return;
    }
    if (!dialogueVerified(s)) {
      if (run.mode === 'videos') {
        run.skippedShots = [...new Set([...(run.skippedShots ?? []), s.id])];
        continue;
      }
      throw badRequest(s.id + ' audio validation failed; inspect or regenerate.');
    }
  }
  if (!(await advanceSceneAnimations(ctx, brandId, c, run))) return;
  if (run.mode === 'videos' || run.mode === 'shot') {
    run.status = run.skippedShots?.length ? 'FAILED' : 'SUCCEEDED';
    run.detail = run.skippedShots?.length
      ? 'Pending render pass finished. Needs individual attention: ' +
        run.skippedShots.join(', ') +
        '. Existing takes retained.'
      : 'Selected footage rendered and checked. Review playback before final assembly.';
    return;
  }
  if (run.mode === 'complete' && (!run.originalExportId || run.exportId !== run.originalExportId)) {
    if (!(await exportFile(ctx, brandId, c, run, w.revision, 'original', true))) return;
    run.detail = 'Original preview and suggested smart edit saved.';
    return;
  }
  if (run.mode === 'smart' || run.mode === 'complete') {
    if (!c.smartPlan) throw badRequest('Analyze source footage first.');
    const issues = smartPlanIssues(c.smartPlan, c);
    if (issues.length) throw badRequest(issues.join('; '));
    if (!(await exportFile(ctx, brandId, c, run, w.revision, 'optimized'))) return;
  } else if (!(await exportFile(ctx, brandId, c, run, w.revision, 'original', run.mode === 'analyze')))
    return;
  if (run.mode !== 'analyze' && c.animationPlan?.length && run.exportId) {
    const cuts = run.mode === 'smart' || run.mode === 'complete' ? c.smartReport?.cuts : undefined;
    if ((run.mode === 'smart' || run.mode === 'complete') && !cuts)
      throw badRequest('Smart Edit cut receipt missing for animation remap.');
    const animations = remapAnimationPlan(c, cuts);
    const duration = cuts
      ? cuts.reduce((n, x) => n + x.endFrame - x.startFrame, 0)
      : Math.round(c.duration * 30);
    const draft = newCreativeComposition(run.exportId, duration);
    if (c.creative) {
      c.creativeDrafts = { ...c.creativeDrafts, [c.creative.sourceExportId]: c.creative };
      const entries = Object.entries(c.creativeDrafts);
      c.creativeDrafts = Object.fromEntries(entries.slice(-8));
    }
    c.creative = creativeCompositionSchema.parse({
      ...draft,
      style: { ...draft.style, captions: 'none' },
      animations,
    });
    run.animationExportId = randomUUID();
    run.finalizingAnimation = true;
    run.processing = undefined;
    run.detail = 'Rendering planned overlays on the assembled timeline';
    return;
  }
  if (run.mode !== 'analyze' && run.exportId && c.shots.some((s) => s.type === 'remotion')) {
    c.captionSourceId = run.exportId;
    if (c.creative?.sourceExportId !== run.exportId) {
      if (c.creative) {
        const entries = Object.entries({ ...c.creativeDrafts, [c.creative.sourceExportId]: c.creative });
        c.creativeDrafts = Object.fromEntries(entries.slice(-8));
      }
      const duration =
        (run.mode === 'smart' || run.mode === 'complete') && c.smartReport?.cuts
          ? c.smartReport.cuts.reduce((n, x) => n + x.endFrame - x.startFrame, 0)
          : Math.round(c.duration * 30);
      const draft = newCreativeComposition(run.exportId, duration);
      c.creative = { ...draft, style: { ...draft.style, captions: 'none' } };
    }
  }
  run.status = 'SUCCEEDED';
  run.detail =
    run.mode === 'analyze'
      ? 'Original preview and smart edit plan saved. Review suggested cuts before applying.'
      : 'Draft MP4 saved. Manual quality review required.';
}
/** One transaction per bounded step: job insertion and its campaign receipt commit together.
 * Row lock prevents duplicate workers and concurrent edits. GPU jobs themselves run in existing queues. */
export async function runDueUgc(db: Db, env: ServiceEnv) {
  const due = await db.execute(
    sql`select org_id,brand_id from ugc_workspaces where run->>'status' in ('QUEUED','RUNNING') order by updated_at limit 10`,
  );
  for (const row of due.rows as { org_id: string; brand_id: string }[]) {
    const ctx = systemCtx({ db, env }, row.org_id);
    await db.transaction(async (tx) => {
      const scoped = { ...ctx, db: tx };
      const found = await tx.execute(
        sql`select revision,campaigns,run from ugc_workspaces where org_id=${row.org_id} and brand_id=${row.brand_id} and run->>'status' in ('QUEUED','RUNNING') for update skip locked`,
      );
      const original = found.rows[0] as unknown as Workspace | undefined;
      if (!original || !active(original.run)) return;
      const w = structuredClone(original);
      const snapshot = w.run?.snapshot;
      if (snapshot)
        w.campaigns = w.campaigns.map((c) => (c.id === snapshot.id ? structuredClone(snapshot) : c));
      try {
        // Savepoint rolls back a partially admitted step without releasing the workspace lock.
        // The outer transaction records either its committed receipt or the failure, never both.
        await tx.transaction(async (step) => {
          await advance({ ...scoped, db: step }, row.brand_id, w);
        });
        if (snapshot && w.run) {
          const updated = w.campaigns.find((c) => c.id === snapshot.id)!;
          const live = original.campaigns.find((c) => c.id === snapshot.id)!;
          const merged = mergeUgcDraft(snapshot, updated, live, true) as Campaign;
          markSnapshotDifferences(updated, merged);
          w.campaigns = original.campaigns.map((c) => (c.id === snapshot.id ? merged : c));
          w.run.snapshot = updated;
        }
        if (w.run && !active(w.run)) w.run = promoteRun(w.run, w.campaigns);
        await tx.execute(
          sql`update ugc_workspaces set campaigns=${JSON.stringify(w.campaigns)}::jsonb,run=${JSON.stringify(w.run)}::jsonb,revision=revision+1,updated_at=now() where org_id=${row.org_id} and brand_id=${row.brand_id}`,
        );
      } catch (e) {
        await tx.execute(
          sql`update ugc_workspaces set run=${JSON.stringify(promoteRun({ ...original.run!, status: 'FAILED', detail: e instanceof Error ? e.message.slice(0, 1500) : 'Production step failed' }, original.campaigns))}::jsonb,revision=revision+1,updated_at=now() where org_id=${row.org_id} and brand_id=${row.brand_id}`,
        );
      }
    });
  }
  return { checked: due.rows.length };
}
