import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareStudioVideo } from './animation-video-projects';
import { newCreativeComposition, newVideoLayer, creativeRecipeSchema } from '@creatoros/domain/ugc-creative';
import { creativeMediaNames } from './ugc-creative-core';

const source = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
describe('video studio preparation and staging', () => {
  it('stages each unique video after image and audio assets', () => {
    const spec = newCreativeComposition(source, 90);
    spec.videoLayers = [
      newVideoLayer(source, 'v1', 0, 45),
      newVideoLayer(source, 'v2', 45, 90),
      newVideoLayer(other, 'v3', 0, 90),
    ];
    spec.audioTracks = [
      { id: 'audio', fileId: other, startFrame: 0, endFrame: 90, trimBefore: 0, volume: 0.5 },
    ];
    const r = creativeRecipeSchema.parse({
      composition: spec,
      standaloneAspect: '16:9',
      videoStudio: true,
      photos: [{ assetId: 'image', fileId: other }],
    });
    expect(creativeMediaNames(r)).toEqual(['source-0', 'source-1', 'source-2', 'source-3', 'source-4']);
    expect(creativeRecipeSchema.safeParse({ ...r, videoStudio: undefined }).success).toBe(false);
  });
  it('prepares an actual source with thumbnails and decoded waveform', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'video-studio-test-'));
    try {
      const file = join(dir, 'fixture.mov');
      execFileSync(process.env.UGC_FFMPEG || 'ffmpeg', [
        '-nostdin',
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=red:s=320x240:r=24',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:sample_rate=48000',
        '-t',
        '1.2',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-c:a',
        'aac',
        file,
      ]);
      const m = await prepareStudioVideo(file, dir);
      expect(m.originalWidth).toBe(320);
      expect(m.originalHeight).toBe(240);
      expect(m.aspect).toBe('16:9');
      expect(m.durationFrames).toBeGreaterThan(30);
      expect(m.hasAudio).toBe(true);
      expect(m.peaks).toHaveLength(120);
      expect(Math.max(...m.peaks)).toBeGreaterThan(0.01);
      expect((await stat(join(dir, 'video.mp4'))).size).toBeGreaterThan(0);
      for (let i = 0; i < m.thumbnailCount; i++)
        expect((await stat(join(dir, 'thumb-' + i + '.jpg'))).size).toBeGreaterThan(0);
      expect((await stat(file)).size).toBeGreaterThan(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60000);
});
