import { describe, expect, it } from 'vitest';
import {
  parseV2,
  matchAsset,
  renderReferences,
  defaultBinding,
  dialogueVerified,
  audioRoute,
  lockedH3Shot,
  needsVoice,
  routingError,
  speechFits,
  selectSpeechTake,
  resolveVoiceSelection,
  mergeLocalUgcCampaigns,
  assemblyIssues,
  audioDifferences,
  restoreRenderedRoute,
} from './ugc-v2-model';
const fixture = () => ({
  schema_version: 'kemokem-ugc/2.0-proposed',
  campaigns: [
    {
      id: 'mehak_ysl_libre_50ml_natural_v03',
      brand: 'YSL Beauty',
      product: 'Libre Eau de Parfum — original 50 mL spray',
      creator: 'Mehak Thakur',
      aspectRatio: '9:16',
      final_duration_sec: 32,
      asset_registry: Array.from({ length: 9 }, (_, i) => ({
        id: 'A0' + (i + 1),
        kind: i === 0 ? 'creator_reference' : 'generated_scene',
        path: 'frames/a' + (i + 1) + '.png',
      })),
      shared_references: [{ asset_id: 'A01', role: 'identity', target: 'model_reference' }],
      segments: [
        ['S01', 0, 7, 'A05', 'dialogue'],
        ['S03', 12, 19, 'A06', 'dialogue'],
        ['S04', 19, 24, 'A07', 'vo'],
        ['S05', 24, 32, 'A09', 'dialogue'],
      ].map(([id, startSec, endSec, first_frame_asset_id, audio_mode]) => ({
        id,
        startSec,
        endSec,
        durationSec: Number(endSec) - Number(startSec),
        continuity: 'shot',
        inherit_shared: false,
        first_frame_asset_id,
        audio_mode,
        audio_script: 'A natural recommendation.',
        h3_prompt: 'Maintain product state.',
        references: [
          { asset_id: first_frame_asset_id, role: 'approved start', target: 'start_frame', order: 1 },
          { asset_id: 'A03', role: 'product side', target: 'model_reference', order: 2 },
          { asset_id: 'A08', role: 'expected result', target: 'qa_only', order: 3 },
        ],
      })),
      edit_inserts: [
        {
          id: 'S02',
          asset_id: 'A02',
          startSec: 7,
          endSec: 12,
          audio_mode: 'vo',
          audio_script: 'Original Libre.',
          effect: 'Fit original',
        },
      ],
    },
  ],
});
describe('V2 production contract', () => {
  it('preserves five ordered shots, nine assets and the 32 second runtime', () => {
    const c = parseV2(fixture())[0]!;
    expect(c.shots.map((s) => s.id)).toEqual(['S01', 'S02', 'S03', 'S04', 'S05']);
    expect(c.assets).toHaveLength(9);
    expect(c.shots.filter((s) => s.type === 'h3')).toHaveLength(4);
    expect(c.shots.filter((s) => s.mode !== 'nat')).toHaveLength(5);
    expect(c.duration).toBe(32);
  });
  it('retains QA-only assets without passing them to H3; requires explicit binding', () => {
    const c = parseV2(fixture())[0]!,
      s = c.shots[0]!;
    expect(() => renderReferences(c, s)).toThrow('Choose actual H3 binding');
    c.assets = c.assets.map((a) => ({ ...a, fileId: a.id, approved: true }));
    s.binding = 'ref';
    expect(renderReferences(c, s).map((r) => r.fileId)).toEqual(['A05', 'A03']);
    s.binding = 'i2v';
    expect(renderReferences(c, s).map((r) => r.fileId)).toEqual(['A05']);
  });
  it('blocks missing images, duplicate filename matches and timeline gaps', () => {
    const c = parseV2(fixture())[0]!;
    c.shots[0]!.binding = 'ref';
    expect(() => renderReferences(c, c.shots[0]!)).toThrow('Add image');
    const a = c.assets[0]!;
    expect(
      matchAsset(a, [
        { id: '1', fileName: 'a1.png' },
        { id: '2', fileName: 'A1.PNG' },
      ]),
    ).toBeUndefined();
    expect(matchAsset(a, [{ id: '1', fileName: 'a1.png' }])).toBe('1');
    const f = fixture();
    f.campaigns[0]!.edit_inserts[0]!.startSec = 8;
    expect(() => parseV2(f)).toThrow('Timeline');
  });
});

describe('Automatic binding and audio evidence', () => {
  it('keeps all model references unless explicitly overridden', () => {
    const shot = parseV2(fixture())[0]!.shots[0]!;
    expect(defaultBinding(shot)).toBe('ref');
    expect(defaultBinding({ ...shot, binding: 'i2v' })).toBe('i2v');
  });
  it('does not treat job success or a silent stream as verified dialogue', () => {
    const shot = { ...parseV2(fixture())[0]!.shots[0]!, job: 'take-1' };
    expect(dialogueVerified(shot)).toBe(false);
    const signal = { stream: true, peakDb: -10, signal: true };
    const d = {
      status: 'SUCCEEDED',
      error: null,
      workerId: 'worker',
      audioName: 'speech.wav',
      audioFileId: null,
      uploadWorkerId: 'worker',
      lockRequested: true,
      attached: true,
      source: signal,
      output: signal,
    };
    expect(dialogueVerified({ ...shot, diagnosticJob: 'take-1', diagnostic: d })).toBe(true);
    expect(dialogueVerified({ ...shot, diagnosticJob: 'older-take', diagnostic: d })).toBe(false);
    expect(
      dialogueVerified({
        ...shot,
        diagnosticJob: 'take-1',
        diagnostic: { ...d, output: { stream: true, peakDb: -91, signal: false } },
      }),
    ).toBe(false);
    expect(
      dialogueVerified({ ...shot, diagnosticJob: 'take-1', diagnostic: { ...d, attached: false } }),
    ).toBe(false);
    expect(dialogueVerified({ ...shot, mode: 'vo' })).toBe(true);
  });
});

describe('Independent H3 routing', () => {
  it('locks new H3 narration and keeps photo post-narration', () => {
    const c = parseV2(fixture())[0]!;
    expect(audioRoute(c.shots[0]!)).toMatchObject({ source: 'voice', lock: true, edit: 'clip' });
    expect(audioRoute(c.shots[3]!)).toMatchObject({ source: 'voice', lock: true, edit: 'clip' });
    expect(audioRoute(c.shots[1]!)).toMatchObject({ source: 'native', lock: false, edit: 'narration' });
  });
  it('allows locked offscreen narration and unlocked reference without requiring a second audio track', () => {
    const s = {
      ...parseV2(fixture())[0]!.shots[3]!,
      audioSource: 'voice' as const,
      audioLock: true,
      editAudio: 'clip' as const,
    };
    expect(audioRoute(s)).toMatchObject({ source: 'voice', lock: true, purpose: 'narration', edit: 'clip' });
    expect(needsVoice(s)).toBe(true);
    expect(routingError(s)).toBeNull();
    expect(audioRoute({ ...s, audioLock: false }).lock).toBe(false);
    expect(routingError({ ...s, editAudio: 'mix' })).toContain('duplicate');
  });
  it('upgrades legacy offscreen audio for rerender and requires an explicit natural bed', () => {
    const s = {
      ...parseV2(fixture())[0]!.shots[3]!,
      job: 'old',
      audioSource: 'native' as const,
      audioLock: false,
    };
    const next = lockedH3Shot(s);
    expect(audioRoute(next)).toMatchObject({ source: 'voice', lock: true, purpose: 'narration' });
    expect(next.audioDirty).toBe(true);
    const natural = lockedH3Shot({ ...s, mode: 'nat', script: '' });
    expect(audioRoute(natural)).toMatchObject({ source: 'library', lock: true });
    expect(routingError(natural)).toContain('library');
    const photo = parseV2(fixture())[0]!.shots[1]!;
    expect(lockedH3Shot(photo)).toEqual(photo);
  });
  it('does not request VoiceStudio speech for native clip audio', () => {
    const s = {
      ...parseV2(fixture())[0]!.shots[0]!,
      audioSource: 'native' as const,
      editAudio: 'clip' as const,
      audioLock: true,
    };
    expect(audioRoute(s).lock).toBe(false);
    expect(needsVoice(s)).toBe(false);
    expect(dialogueVerified(s)).toBe(false);
  });
  it('does not verify a changed route against a previous take', () => {
    const s = { ...parseV2(fixture())[0]!.shots[3]!, audioDirty: true, job: 'prior' };
    expect(dialogueVerified(s)).toBe(false);
  });
  it('requires a library file and permits native ambience under post narration', () => {
    const s = parseV2(fixture())[0]!.shots[3]!;
    expect(routingError({ ...s, audioSource: 'library' })).toContain('library');
    expect(routingError({ ...s, audioSource: 'native', editAudio: 'mix' })).toBeNull();
  });
});

describe('Speech retakes', () => {
  it('requires a successful recording with a measured duration that fits', () => {
    expect(speechFits({ status: 'SUCCEEDED', durationMs: 4043 }, 7)).toBe(true);
    expect(speechFits({ status: 'FAILED', durationMs: 4043 }, 7)).toBe(false);
    expect(speechFits({ status: 'SUCCEEDED', durationMs: 7001 }, 7)).toBe(false);
    expect(speechFits({ status: 'SUCCEEDED' }, 7)).toBe(false);
  });
  it('retains previous voice and video IDs when replacing H3 speech', () => {
    const s = {
      ...parseV2(fixture())[0]!.shots[0]!,
      voiceJob: 'original',
      job: 'video',
      accepted: true,
      speechCandidate: {
        requestId: 'req',
        workerId: 'w',
        profileId: 'p',
        profileRevision: 'r',
        text: 'Speech',
        speed: 1,
        jobId: 'new',
      },
    };
    const result = { ...s, ...selectSpeechTake(s, 'new') };
    expect(result.voiceJob).toBe('new');
    expect(result.job).toBe('video');
    expect(result.previousVoiceJobs).toEqual(['original']);
    expect(result.audioDirty).toBe(true);
    expect(result.accepted).toBe(false);
    expect(result.speechCandidate).toBeUndefined();
    expect({ ...result, ...selectSpeechTake(result, 'original') }).toMatchObject({
      voiceJob: 'original',
      previousVoiceJobs: ['new'],
      job: 'video',
    });
  });
  it('changes post-production narration without requiring a new H3 render', () => {
    const s = { ...parseV2(fixture())[0]!.shots[3]!, voiceJob: 'original', job: 'video', accepted: true };
    const result = { ...s, ...selectSpeechTake(s, 'new') };
    expect(result.audioDirty).toBe(false);
    expect(result.job).toBe('video');
    expect(result.previousVoiceJobs).toEqual(['original']);
  });
});

describe('Selectable saved voices', () => {
  const defaults = { workerId: '3060', profileId: 'default', profileRevision: 'r1' };
  it('inherits creator defaults and respects campaign and shot choices', () => {
    const c = parseV2(fixture())[0]!,
      s = c.shots[0]!;
    expect(resolveVoiceSelection(c, s, defaults)).toEqual(defaults);
    const chosen = { workerId: '3090', profileId: 'selected', profileRevision: 'r2' };
    const campaign = {
      ...c,
      voiceWorker: chosen.workerId,
      voiceId: chosen.profileId,
      voiceRevision: chosen.profileRevision,
    };
    expect(resolveVoiceSelection(campaign, s, defaults)).toEqual(chosen);
    expect(resolveVoiceSelection(campaign, { ...s, voiceOverride: defaults }, defaults)).toEqual(defaults);
    expect(resolveVoiceSelection({ ...campaign, voiceId: '' }, s, defaults)).toBeUndefined();
  });
});

describe('UGC browser migration', () => {
  it('preserves server edits and adds missing local campaign IDs only once', () => {
    const old = parseV2(fixture())[0]!;
    const server = { ...old, product: 'Server edit', rightsConfirmed: true };
    const extra = { ...old, id: 'another-campaign' };
    expect(mergeLocalUgcCampaigns([server], [old, extra, extra])).toEqual([server, extra]);
    expect(mergeLocalUgcCampaigns([], [old])).toEqual([old]);
  });
});

describe('Assembly preflight and audio recovery', () => {
  it('reports all blocking shots and does not require manual approval for preview', () => {
    const c = { ...parseV2(fixture())[0]!, projectId: 'project' };
    const issues = assemblyIssues(
      c,
      () => true,
      () => undefined,
    );
    expect(issues.filter((x) => x.action === 'render').map((x) => x.shotId)).toEqual([
      'S01',
      'S03',
      'S04',
      'S05',
    ]);
    expect(issues.some((x) => x.message.includes('manual approval'))).toBe(false);
  });
  it('identifies an outdated recording and only restores proven settings', () => {
    const s = { ...parseV2(fixture())[0]!.shots[0]!, job: 'render', voiceJob: 'new', audioDirty: true };
    expect(restoreRenderedRoute(s)).toBeNull();
    const signal = { stream: true, peakDb: -5, signal: true };
    const d = {
      status: 'SUCCEEDED',
      error: null,
      workerId: 'w',
      audioName: 'audio.wav',
      audioFileId: null,
      uploadWorkerId: 'w',
      lockRequested: true,
      attached: true,
      source: signal,
      output: signal,
      savedPurpose: 'dialogue' as const,
      attachedVoiceJobId: 'original',
      dispatch: { expectedName: 'audio.wav', expectedLock: true, inputs: [], matches: true },
    };
    const checked = { ...s, diagnostic: d, diagnosticJob: 'render' };
    expect(audioDifferences(checked)).toContain('Speech take changed (rendered original → selected new)');
    expect(restoreRenderedRoute(checked)).toMatchObject({
      voiceJob: 'original',
      audioDirty: false,
      accepted: false,
    });
    expect(dialogueVerified({ ...checked, ...restoreRenderedRoute(checked) })).toBe(true);
    expect(restoreRenderedRoute({ ...checked, diagnostic: { ...d, savedPurpose: null } })).toBeNull();
  });
});

import { animationPresets } from '@creatoros/domain/animation';
import {
  animationProtected,
  animationRenderKey,
  promotePhotoAnimations,
  remapAnimationPlan,
  smartFingerprint,
} from './ugc-v2-model';
describe('research-driven native Remotion scenes', () => {
  const clip = {
    id: 'research-product',
    startFrame: 210,
    endFrame: 360,
    mode: 'replace' as const,
    config: animationPresets[0]!.config,
    assets: ['A02'],
  };
  it('promotes an exact legacy photo replacement and retains existing speech and H3 scenes', () => {
    const legacy = parseV2(fixture())[0]!;
    const c = promotePhotoAnimations({ ...legacy, animationPlan: [clip] });
    const s = c.shots[1]!;
    expect(s.type).toBe('remotion');
    expect(s.script).toBe(legacy.shots[1]!.script);
    expect(audioRoute(s)).toMatchObject({ source: 'native', lock: false, edit: 'narration' });
    expect(needsVoice(s)).toBe(true);
    expect(c.animationPlan).toEqual([]);
    expect(c.shots.filter((s) => s.type === 'h3')).toHaveLength(4);
    expect(animationProtected(c, s)).toBe(true);
    expect(promotePhotoAnimations(c)).toEqual(c);
  });
  it('imports a Remotion insert without audio and allows narration later without changing the visual render key', () => {
    const f = fixture();
    Object.assign(f.campaigns[0]!.edit_inserts[0]!, {
      type: 'remotion',
      animation: clip,
      audio_mode: undefined,
      audio_script: undefined,
    });
    const c = parseV2(f)[0]!,
      s = c.shots[1]!;
    expect(s.mode).toBe('nat');
    expect(needsVoice(s)).toBe(false);
    const narrated = {
      ...s,
      mode: 'vo' as const,
      editAudio: 'narration' as const,
      script: 'The next benefit.',
    };
    expect(needsVoice(narrated)).toBe(true);
    expect(routingError(narrated)).toBeNull();
    expect(animationRenderKey(c, narrated)).toBe(animationRenderKey(c, s));
    expect(routingError({ ...narrated, script: '' })).toContain('script');
    Object.assign(f.campaigns[0]!.edit_inserts[0]!, { audio_mode: 'vo', audio_script: undefined });
    expect(parseV2(f)[0]!.shots[1]!.script).toBe('');
  });
  it('imports explicit native scene and rejects unknown assets or mismatched intervals', () => {
    const f = fixture();
    const c = f.campaigns[0]!;
    Object.assign(c.edit_inserts[0]!, { type: 'remotion', animation: clip });
    const parsed = parseV2(f)[0]!;
    expect(parsed.shots[1]!.animation).toEqual(clip);
    Object.assign(c.edit_inserts[0]!, { animation: { ...clip, assets: ['missing'] } });
    expect(() => parseV2(f)).toThrow('known assets');
  });
  it('invalidates a rendered take after changes to its configuration or approved source', () => {
    const c = promotePhotoAnimations({ ...parseV2(fixture())[0]!, animationPlan: [clip] });
    const s = c.shots[1]!;
    const a = c.assets.find((a) => a.id === 'A02')!;
    a.approved = true;
    a.fileId = 'first';
    const key = animationRenderKey(c, s);
    expect(animationRenderKey(JSON.parse(JSON.stringify(c)), s)).toBe(key);
    const fingerprint = smartFingerprint(c);
    a.fileId = 'replacement';
    expect(animationRenderKey(c, s)).not.toBe(key);
    expect(smartFingerprint(c)).not.toBe(fingerprint);
  });
  it('remaps an overlay through earlier cuts without changing its duration; refuses to truncate it', () => {
    const c = parseV2(fixture())[0]!;
    c.animationPlan = [{ ...clip, mode: 'overlay' }];
    const cuts = c.shots.map((s) => ({
      id: s.id,
      startFrame: s.id === 'S01' ? 30 : 0,
      endFrame: Math.round(s.durationSec * 30),
      narrationOffsetFrames: 0,
    }));
    expect(remapAnimationPlan(c, cuts)[0]).toMatchObject({ startFrame: 180, endFrame: 330 });
    expect(animationProtected(c, c.shots[1]!)).toBe(true);
    expect(() =>
      remapAnimationPlan(
        c,
        cuts.map((x) => (x.id === 'S02' ? { ...x, startFrame: 5 } : x)),
      ),
    ).toThrow('removed planned animation frames');
  });
});

import {
  campaignAssetUsage,
  campaignAssetsReady,
  animationAssetEditIssues,
  reconcileAssetChanges,
} from './ugc-v2-model';
describe('animation-only campaign image edits', () => {
  it('adds pending optional images without changing footage or narration and blocks only when bound', () => {
    const c = parseV2(fixture())[0]!;
    c.assets = c.assets.map((a) => ({ ...a, fileId: a.id, approved: true }));
    c.shots[0]!.job = 'original-h3';
    c.shots[0]!.voiceJob = 'voice';
    const old = structuredClone(c);
    c.assets.push({
      id: 'new-bg',
      kind: 'animation_background',
      path: 'bedroom.png',
      fileId: 'bg-file',
      approved: false,
    });
    expect(campaignAssetsReady(c)).toBe(true);
    expect(animationAssetEditIssues(old, c)).toEqual([]);
    expect(c.shots).toEqual(old.shots);
    const photo = c.shots.find((s) => s.type === 'photo')!;
    photo.type = 'remotion';
    const config = structuredClone(animationPresets[0]!.config);
    config.background = { ...config.background, kind: 'image', slot: 1 };
    photo.animation = {
      id: 'anim',
      startFrame: 210,
      endFrame: 360,
      mode: 'replace',
      config,
      assets: ['A02', 'new-bg'],
    };
    expect(campaignAssetsReady(c)).toBe(true);
    expect(campaignAssetUsage(c).used.has('new-bg')).toBe(true);
    c.assets.at(-1)!.fileId = undefined;
    expect(campaignAssetsReady(c)).toBe(false);
    c.assets.at(-1)!.fileId = 'bg-file';
    expect(campaignAssetsReady(c)).toBe(true);
    const bound = structuredClone(c);
    const key = animationRenderKey(c, photo);
    c.assets.push({ id: 'unused', kind: 'animation_detail', path: 'extra.png', fileId: 'extra' });
    expect(animationRenderKey(c, photo)).toBe(key);
    expect(campaignAssetsReady(c)).toBe(true);
    c.assets = c.assets.filter((a) => a.id !== 'new-bg');
    expect(animationAssetEditIssues(bound, c)).toContain(
      'Asset bedroom.png is used by a scene or saved edit.',
    );
  });
  it('allows original inputs to be replaced after rendering and protects only uncertain submissions', () => {
    const c = parseV2(fixture())[0]!;
    c.shots[0]!.job = 'old-job';
    c.assets = c.assets.map((a) => ({ ...a, fileId: a.id, approved: true }));
    const next = structuredClone(c);
    next.assets[0]!.fileId = 'replaced';
    expect(animationAssetEditIssues(c, next)).toEqual([]);
    expect(reconcileAssetChanges(c, next).shots).toEqual(c.shots);
    next.assets.find((a) => a.id === 'A05')!.fileId = 'new-start';
    c.shots[0]!.voiceJob = 'old-voice';
    next.shots[0]!.voiceJob = 'old-voice';
    const changed = reconcileAssetChanges(c, next);
    expect(changed.shots[0]).toMatchObject({
      job: 'old-job',
      voiceJob: 'old-voice',
      imageDirty: true,
      accepted: false,
    });
    expect(changed.shots.slice(1)).toEqual(c.shots.slice(1));
    expect(changed.assets.find((a) => a.id === 'A05')?.versions).toEqual(['A05']);
    expect(renderReferences(changed, { ...changed.shots[0]!, binding: 'ref' })[0]?.fileId).toBe('new-start');
    expect(
      assemblyIssues(
        changed,
        () => true,
        () => 'SUCCEEDED',
      ),
    ).toContainEqual(
      expect.objectContaining({
        shotId: 'S01',
        action: 'render',
        message: expect.stringContaining('Reference images changed'),
      }),
    );
    const pending = structuredClone(c);
    pending.shots[0]!.pending = true;
    expect(animationAssetEditIssues(pending, next)).toEqual([
      expect.stringContaining('uncertain submission'),
    ]);

    const safe = structuredClone(c);
    safe.assets.push({
      id: 'a',
      kind: 'animation_product',
      path: 'product.png',
      fileId: 'new',
      approved: true,
    });
    expect(animationAssetEditIssues(c, safe)).toEqual([]);
    expect(safe.shots).toEqual(c.shots);
  });
});

import {
  hydrateImagePlans,
  mergeImagePlans,
  imageAssetSnapshot,
  imageDependencyReady,
  replaceAssetFile,
  validateImageDependencies,
  ugcImagePlanSchema,
} from './ugc-v2-model';
describe('executable image plans and pre-render replacement', () => {
  it('recovers V3 prompt metadata without changing existing take IDs or file links', () => {
    const f = fixture(),
      raw = f.campaigns[0]!;
    const registry = raw.asset_registry as Record<string, unknown>[];
    Object.assign(registry[2]!, {
      kind: 'original_product_photo',
      source: 'https://example.com/real',
      role: 'Exact product front',
    });
    Object.assign(registry[3]!, { image_prompt: 'Empty bathroom', depends_on: [] });
    Object.assign(registry[4]!, {
      image_prompt: 'Show product at vanity',
      depends_on: ['A01', 'A03', 'A04'],
    });
    const imported = parseV2(f)[0]!;
    const old = structuredClone(imported);
    old.assets = old.assets.map((a) => ({ ...a, fileId: a.id, approved: true, imagePlan: undefined }));
    old.shots[0]!.job = 'old-h3';
    old.shots[0]!.voiceJob = 'old-voice';
    old.projectId = 'existing';
    const hydrated = hydrateImagePlans(old);
    expect(hydrated.assets[4]!.imagePlan?.prompt).toBe('Show product at vanity');
    expect(mergeImagePlans(old, imported)).toEqual(hydrated);
    expect(hydrated.shots).toEqual(old.shots);
    expect(hydrated.projectId).toBe('existing');
    expect(hydrated.assets[4]!.fileId).toBe('A05');
    hydrated.assets[2]!.approved = false;
    expect(imageDependencyReady(hydrated, hydrated.assets[4]!)).toBe(true);
    expect(hydrated.assets[2]!.provenance).toBeUndefined();
    const oldKey = imageAssetSnapshot(hydrated, hydrated.assets[4]!);
    hydrated.assets[3] = replaceAssetFile(hydrated.assets[3]!, 'new-bg');
    expect(hydrated.assets[3]!.versions).toEqual(['A04']);
    expect(hydrated.assets[3]!.approved).toBe(true);
    expect(imageAssetSnapshot(hydrated, hydrated.assets[4]!)).not.toBe(oldKey);
  });
  it('rejects cycles, unknown dependencies and generation of original packshots', () => {
    const original = {
      id: 'P',
      kind: 'original_product_photo',
      path: 'p.png',
      imagePlan: ugcImagePlanSchema.parse({ action: 'generate', prompt: 'draw' }),
    };
    expect(() => validateImageDependencies([original])).toThrow('Original product');
    const a = {
      id: 'A',
      kind: 'generated_scene',
      path: 'a.png',
      imagePlan: ugcImagePlanSchema.parse({ action: 'generate', references: ['B'] }),
    };
    expect(() => validateImageDependencies([a])).toThrow('Unknown');
    const b = {
      ...a,
      id: 'B',
      imagePlan: ugcImagePlanSchema.parse({ action: 'generate', references: ['A'] }),
    };
    expect(() => validateImageDependencies([a, b])).toThrow('cycle');
  });
  it('replaces a bound Remotion image before and after rendering, preserving its previous render', () => {
    const c = parseV2(fixture())[0]!,
      photo = c.shots.find((s) => s.type === 'photo')!;
    c.assets.push({ id: 'bg', kind: 'animation_background', path: 'bg.png', fileId: 'old', approved: true });
    photo.type = 'remotion';
    const config = structuredClone(animationPresets[0]!.config);
    config.background = { ...config.background, kind: 'image', slot: 1 };
    photo.animation = {
      id: 'anim',
      startFrame: 210,
      endFrame: 360,
      mode: 'replace',
      config,
      assets: ['A02', 'bg'],
    };
    const before = structuredClone(c);
    c.assets[c.assets.length - 1] = replaceAssetFile(c.assets.at(-1)!, 'new');
    expect(animationAssetEditIssues(before, c)).toEqual([]);
    expect(c.assets.at(-1)?.versions).toEqual(['old']);
    before.shots.find((s) => s.id === photo.id)!.animationJob = 'rendered';
    c.shots.find((s) => s.id === photo.id)!.animationJob = 'rendered';
    expect(animationAssetEditIssues(before, c)).toEqual([]);
    const replaced = reconcileAssetChanges(before, c);
    expect(replaced.shots.find((s) => s.id === photo.id)?.animationJob).toBe('rendered');
    expect(
      animationRenderKey(
        before,
        before.shots.find((s) => s.id === photo.id)!,
      ),
    ).not.toBe(
      animationRenderKey(
        replaced,
        replaced.shots.find((s) => s.id === photo.id)!,
      ),
    );
  });
});

import { defaultH3Worker, mehakVoiceDefault } from './ugc-v2-model';
describe('campaign production defaults', () => {
  const workers = [
    { id: '3090', label: 'RTX 3090', enabled: true },
    { id: '3060', label: 'RTX 3060', enabled: true },
  ];
  it('prefers RTX 3090 and remembers explicit overrides without rerouting a disabled choice', () => {
    expect(defaultH3Worker(undefined, undefined, workers)).toBe('3090');
    expect(defaultH3Worker(undefined, '3060', workers)).toBe('3060');
    expect(defaultH3Worker('3090', '3060', workers)).toBe('3090');
    expect(defaultH3Worker('offline', '3060', workers)).toBeUndefined();
    expect(defaultH3Worker(undefined, undefined, [workers[1]!])).toBe('3060');
    expect(
      defaultH3Worker(undefined, undefined, [
        { id: 'a', label: 'A', enabled: true },
        { id: 'b', label: 'B', enabled: true },
      ]),
    ).toBeUndefined();
  });
  it('uses only the pinned Mehak voice on the available RTX 3060', () => {
    const voice = { id: 'voice', name: 'mehak-sound', revision: 'fa5658dc0000' };
    const voices = [{ id: '3060', label: 'RTX 3060', available: true, profiles: [voice] }];
    expect(mehakVoiceDefault('Mehak', voices)).toEqual({
      workerId: '3060',
      profileId: 'voice',
      profileRevision: voice.revision,
      speed: 1,
    });
    expect(mehakVoiceDefault('Ananya', voices)).toBeUndefined();
    expect(mehakVoiceDefault('Mehak', [{ ...voices[0]!, available: false }])).toBeUndefined();
    expect(
      mehakVoiceDefault('Mehak', [{ ...voices[0]!, profiles: [{ ...voice, revision: 'different' }] }]),
    ).toBeUndefined();
  });
});
