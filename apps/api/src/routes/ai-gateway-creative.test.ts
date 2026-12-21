import { describe, expect, it } from 'vitest';
import {
  canExecuteCreative,
  creativeOperations,
  dailyGatewayLimit,
  generationLimit,
  imageUploadLimit,
  isDedicatedImageOperation,
  matchesDedicatedUploadRoot,
  interactiveUgcImageBindings,
} from './ai-gateway-production-policy';
describe('creative execution boundary', () => {
  it('requires the explicit execution scope', () =>
    expect(canExecuteCreative(['projects.write'], 'projects.create')).toBe(false));
  it('classifies internal operations only', () => {
    for (const name of [
      'projects.create',
      'generation.h3',
      'generation.ltx',
      'generation.autogen',
      'generation.longscene',
      'media.uploadImage',
      'media.uploadAudio',
      'publishing.draft',
      'publishing.thumbnail',
      'production.qualityReport',
      'production.finalize',
      'audio.voicestudio',
      'audio.qwenPreset',
      'audio.import',
    ])
      expect(canExecuteCreative(['production.execute'], name)).toBe(true);
    for (const name of [
      'publishing.schedule',
      'publishing.cancel',
      'publishing.reschedule',
      'replies.send',
      'generation.cancelClip',
      'generation.cancelScene',
      'media.analyze',
      'generation.image',
      'media.importGeneratedImage',
      'production.runControl',
      'production.planSubmit',
      'production.planRecover',
      'generation.localImage',
      'generation.localImageCancel',
      'ugc.start',
      'ugc.queueAssets',
      'animation.renderVideo',
      'face.refine',
      'audio.cancel',
      'unknown',
      'constructor',
      '__proto__',
    ])
      expect(canExecuteCreative(['production.execute'], name)).toBe(false);
    expect(new Set(creativeOperations).size).toBe(creativeOperations.length);
  });
});

describe('configured gateway limits and dedicated upload boundary', () => {
  const rootId = '1726b745-c863-4869-beab-700bec01b03f';
  const root = { display_path: 'D:\\ChatGPT_Uploads', path_os: 'windows' };
  it('preserves defaults and accepts explicit limits including zero', () => {
    expect(generationLimit({})).toBe(2);
    expect(imageUploadLimit({})).toBe(24);
    expect(generationLimit({ AI_GATEWAY_DAILY_GENERATION_LIMIT: '8' })).toBe(8);
    expect(generationLimit({ AI_GATEWAY_DAILY_GENERATION_LIMIT: '0' })).toBe(0);
    for (const raw of ['-1', '2.5', 'NaN', '1001', ' '])
      expect(() => dailyGatewayLimit(raw, 2, 'LIMIT')).toThrow();
  });
  it('only recognizes the configured UUID and exact dedicated Windows path', () => {
    expect(matchesDedicatedUploadRoot(rootId, rootId, root)).toBe(true);
    expect(matchesDedicatedUploadRoot(undefined, rootId, root)).toBe(false);
    expect(matchesDedicatedUploadRoot('invalid', 'invalid', root)).toBe(false);
    expect(matchesDedicatedUploadRoot(rootId, 'other', root)).toBe(false);
    expect(matchesDedicatedUploadRoot(rootId, rootId, { ...root, display_path: 'D:\\ComfyUI\\output' })).toBe(
      false,
    );
    expect(matchesDedicatedUploadRoot(rootId, rootId, { ...root, path_os: 'posix' })).toBe(false);
    expect(
      matchesDedicatedUploadRoot(rootId, rootId, { ...root, display_path: root.display_path + '-other' }),
    ).toBe(false);
    expect(matchesDedicatedUploadRoot(rootId, rootId, undefined)).toBe(false);
  });
  it('does not extend the dedicated exemption to audio or publishing', () => {
    expect(isDedicatedImageOperation('media.prepareImageUpload')).toBe(true);
    expect(isDedicatedImageOperation('media.uploadImage')).toBe(true);
    for (const op of [
      'media.prepareAudioUpload',
      'media.uploadAudio',
      'publishing.thumbnail',
      'generation.h3',
    ])
      expect(isDedicatedImageOperation(op)).toBe(false);
  });
});

import { operations } from './ai-gateway-operations';
describe('production finalization catalogue', () => {
  it('accepts exactly one thumbnail source and exposes scoped finalization', () => {
    const itemId = '00000000-0000-4000-8000-000000000001',
      socialAccountId = '00000000-0000-4000-8000-000000000002',
      fileId = '00000000-0000-4000-8000-000000000003';
    const schema = operations['publishing.thumbnail']!.schema;
    expect(schema.safeParse({ itemId, socialAccountId, fileId }).success).toBe(true);
    expect(schema.safeParse({ itemId, socialAccountId, base64: 'YWJj' }).success).toBe(true);
    expect(schema.safeParse({ itemId, socialAccountId, fileId, base64: 'YWJj' }).success).toBe(false);
    expect(schema.safeParse({ itemId, socialAccountId }).success).toBe(false);
    expect(operations['production.readiness']).toMatchObject({ write: false, scope: 'projects.read' });
    expect(operations['production.finalize']).toMatchObject({ write: true, scope: 'projects.update' });
  });
});

describe('interactive production catalogue', () => {
  it('exposes typed, least-privilege operations over the existing services', () => {
    expect(operations['audio.voices']).toMatchObject({ scope: 'audio.read', write: false });
    expect(operations['audio.voicestudio']).toMatchObject({ scope: 'audio.write', write: true });
    expect(operations['audio.import']).toMatchObject({ scope: 'media.upload.audio', write: true });
    expect(operations['ugc.workspace']).toMatchObject({ scope: 'ugc.read', write: false });
    expect(operations['ugc.start']).toMatchObject({ scope: 'ugc.execute', write: true });
    expect(operations['animation.renderVideo']).toMatchObject({ scope: 'animation.write', write: true });
    expect(operations['face.refine']).toMatchObject({ scope: 'face.write', write: true });
    expect(operations['media.downloadInfo']).toMatchObject({ scope: 'media.download', write: false });
    expect(operations['generation.job']).toMatchObject({ scope: 'generation.read', write: false });
    const id = '00000000-0000-4000-8000-000000000001';
    const voice = {
      requestId: id,
      workerId: id,
      projectId: id,
      profileId: 'mehak',
      profileRevision: 'a'.repeat(64),
      text: 'Original narration',
      rightsConfirmed: true,
    };
    expect(operations['audio.voicestudio']!.schema.safeParse(voice).success).toBe(true);
    expect(
      operations['audio.voicestudio']!.schema.safeParse({ ...voice, rightsConfirmed: false }).success,
    ).toBe(false);
    expect(
      operations['audio.voicestudio']!.schema.safeParse({ ...voice, url: 'http://localhost' }).success,
    ).toBe(false);
    expect(
      operations['ugc.start']!.schema.safeParse({
        brandId: id,
        input: { revision: 1, campaignId: 'campaign', mode: 'shot', shotId: 's1' },
      }).success,
    ).toBe(true);
    expect(operations['media.downloadInfo']!.schema.safeParse({ id, kind: '../../etc/passwd' }).success).toBe(
      false,
    );
  });
});

describe('interactive UGC image replacement policy', () => {
  const projectId = '00000000-0000-4000-8000-000000000001';
  const fileId = '00000000-0000-4000-8000-000000000002';
  const oldId = '00000000-0000-4000-8000-000000000003';
  const current = [
    {
      id: 'campaign',
      projectId,
      shots: [{ id: 'S01' }],
      assets: [{ id: 'S01_START', kind: 'generated_scene', fileId: oldId }],
    },
  ];
  const changed = () => structuredClone(current);
  it('allows only a same-project existing image slot replacement', () => {
    const next = changed();
    next[0]!.assets[0]!.fileId = fileId;
    expect(interactiveUgcImageBindings(current, next)).toEqual([{ projectId, fileId }]);
    expect(interactiveUgcImageBindings(current, current)).toBeNull();
    expect(interactiveUgcImageBindings(current, [])).toBeNull();
  });
  it('rejects changes to non-binding fields, removal, and identity substitutions', () => {
    const next = changed();
    next[0]!.assets[0]!.fileId = fileId;
    next[0]!.shots = [];
    expect(interactiveUgcImageBindings(current, next)).toBeNull();
    const removed = changed();
    removed[0]!.assets = [];
    expect(interactiveUgcImageBindings(current, removed)).toBeNull();
    const identity = changed();
    identity[0]!.assets[0]!.kind = 'creator_reference';
    const replacement = structuredClone(identity);
    replacement[0]!.assets[0]!.fileId = fileId;
    expect(interactiveUgcImageBindings(identity, replacement)).toBeNull();
  });
});
