import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { animationJobInput, standaloneRecipe } from './animation-jobs';
import { animationPresets } from '@creatoros/domain/animation';
import { ugcAssemblyInput, processUgcMedia, probe, audioSignal } from './ugc-media-core';
import { processCreativeMedia } from './ugc-creative-core';
const id = '11111111-1111-4111-8111-111111111111',
  photo = '22222222-2222-4222-8222-222222222222',
  voice = '33333333-3333-4333-8333-333333333333',
  anim = '44444444-4444-4444-8444-444444444444';
const config = animationPresets[0]!.config;
const body = {
  projectId: id,
  productLabel: 'Fixture',
  sfxAt: 0,
  clips: [
    { id: 'h3', duration: 1, jobId: id, mode: 'dialogue' as const, editAudio: 'clip' as const },
    {
      id: 'remotion',
      duration: 2,
      animationId: anim,
      mode: 'vo' as const,
      voiceJobId: voice,
      editAudio: 'narration' as const,
    },
  ],
};
describe('native Remotion assembly contract', () => {
  it('validates exactly one visual engine and forbids using silent Remotion output as speech', () => {
    expect(ugcAssemblyInput.safeParse(body).success).toBe(true);
    expect(
      ugcAssemblyInput.safeParse({ ...body, clips: [{ ...body.clips[1], photoId: photo }] }).success,
    ).toBe(false);
    expect(
      ugcAssemblyInput.safeParse({ ...body, clips: [{ ...body.clips[1], mode: 'dialogue' }] }).success,
    ).toBe(false);
    expect(
      ugcAssemblyInput.safeParse({
        ...body,
        clips: [{ ...body.clips[1], editAudio: 'clip', voiceJobId: undefined }],
      }).success,
    ).toBe(false);
  });
  it('renders scene duration independently of the reusable preset duration', () => {
    const recipe = standaloneRecipe(
      anim,
      animationJobInput.parse({ config, bindings: [photo], durationFrames: 60, rightsConfirmed: true }),
    );
    expect(recipe.composition.durationFrames).toBe(60);
    expect(recipe.composition.animations?.[0]?.config.durationFrames).toBe(config.durationFrames);
    expect(recipe.composition.audioTracks).toBeUndefined();
  });
  it.skipIf(process.env.UGC_HYBRID_SMOKE !== '1')(
    'renders a real Remotion shot then assembles H3 fixture and original narration',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'kk-hybrid-'));
      const old = process.env.UGC_CREATIVE_RENDERER;
      try {
        const ff = process.env.UGC_FFMPEG || 'ffmpeg';
        const make = (args: string[]) => execFileSync(ff, ['-nostdin', '-v', 'error', '-y', ...args]);
        make([
          '-f',
          'lavfi',
          '-i',
          'color=blue:s=270x480:r=30',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:sample_rate=48000',
          '-t',
          '1',
          '-c:v',
          'libx264',
          '-threads',
          '1',
          '-c:a',
          'aac',
          join(dir, 'h3.mp4'),
        ]);
        make([
          '-f',
          'lavfi',
          '-i',
          'color=black:s=270x480:r=30',
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=48000:cl=stereo',
          '-t',
          '2',
          '-c:v',
          'libx264',
          '-threads',
          '1',
          '-c:a',
          'aac',
          join(dir, 'blank.mp4'),
        ]);
        make([
          '-f',
          'lavfi',
          '-i',
          'color=red:s=200x300',
          '-frames:v',
          '1',
          '-threads',
          '1',
          join(dir, 'product.png'),
        ]);
        make([
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=880:sample_rate=48000',
          '-t',
          '1.7',
          '-c:a',
          'pcm_s16le',
          join(dir, 'speech.wav'),
        ]);
        process.env.UGC_CREATIVE_RENDERER = resolve('../../apps/web/creative-renderer/render.mjs');
        const recipe = standaloneRecipe(
          anim,
          animationJobInput.parse({ config, bindings: [photo], durationFrames: 60, rightsConfirmed: true }),
        );
        const clip = await processCreativeMedia(dir, recipe, (n, d) =>
          copyFile(join(dir, n === 'source-0' ? 'blank.mp4' : 'product.png'), d),
        );
        expect(clip.report?.durationSec).toBeCloseTo(2, 1);
        const render = await processUgcMedia(
          dir,
          ugcAssemblyInput.parse(body),
          async (n, d) => {
            const names: Record<string, string> = {
              'source-0': 'h3.mp4',
              'source-1': 'creative.mp4',
              'voice-1': 'speech.wav',
            };
            await copyFile(join(dir, names[n]!), d);
          },
          undefined,
          'cpu',
          undefined,
          process.env.UGC_TEST_FONT || '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
        );
        expect(Number((await probe(render)).format.duration)).toBeCloseTo(3, 1);
        expect((await audioSignal(render)).signal).toBe(true);
        // Read only the second shot's audio and confirm original narration frequency survives assembly.
        const pcm = make([
          '-ss',
          '1.2',
          '-i',
          render,
          '-t',
          '0.8',
          '-map',
          '0:a:0',
          '-ac',
          '1',
          '-ar',
          '8000',
          '-f',
          's16le',
          '-',
        ]);
        function tone(f: number) {
          let x = 0,
            y = 0;
          for (let i = 0; i < pcm.length / 2; i++) {
            const v = pcm.readInt16LE(i * 2);
            x += v * Math.cos((2 * Math.PI * f * i) / 8000);
            y += v * Math.sin((2 * Math.PI * f * i) / 8000);
          }
          return Math.hypot(x, y);
        }
        expect(tone(880)).toBeGreaterThan(tone(440) * 5);
        console.log(
          'HYBRID PASS: actual Remotion scene, H3 fixture, 3s assembled runtime, original narration retained',
        );
      } finally {
        if (old) process.env.UGC_CREATIVE_RENDERER = old;
        else delete process.env.UGC_CREATIVE_RENDERER;
        await rm(dir, { recursive: true, force: true });
      }
    },
    180000,
  );
});
