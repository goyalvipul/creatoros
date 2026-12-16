import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activityRanges,
  silenceRanges,
  mergeActivity,
  proposeTrim,
  validateSmartParts,
  remapCue,
  analyzeSmartParts,
  renderSmartParts,
  finalSmartReport,
  type SmartPart,
} from '../src/ugc-smart-edit';
import type { SmartPlan } from '@creatoros/domain/ugc-model';

const exec = promisify(execFile);
const part = (id: string, overrides: Partial<SmartPart> = {}): SmartPart => ({
  id,
  path: 'unused',
  frames: 150,
  protect: false,
  photo: false,
  spoken: true,
  independentNarration: false,
  ...overrides,
});
const shot = (id: string) => ({
  id,
  frames: 150,
  startFrame: 0,
  endFrame: 150,
  protected: false,
  reason: 'fixture',
  activity: [{ startFrame: 30, endFrame: 90 }],
  black: [],
  freeze: [],
  narrationOffsetFrames: 0,
  meanMotion: 0,
});
const plan = (): SmartPlan => ({
  version: 1,
  fps: 30,
  fingerprint: 'fixture',
  normalize: true,
  fade: true,
  shots: [
    { ...shot('S01'), endFrame: 98 },
    { ...shot('S02'), startFrame: 22, endFrame: 98 },
  ],
});
describe('Smart edit cut safeguards', () => {
  it('keeps quiet edge padding and all interior pauses', () => {
    const quiet = silenceRanges(
      'silence_start: 0\nsilence_end: 1.000042\nsilence_start: 2.999979\nsilence_end: 5.013333',
      150,
    );
    expect(activityRanges(quiet, 150)).toEqual([{ startFrame: 30, endFrame: 90 }]);
    expect(proposeTrim(150, activityRanges(quiet, 150), Array(19).fill(0), false, false)).toMatchObject({
      startFrame: 22,
      endFrame: 98,
    });
    expect(
      mergeActivity([
        { startFrame: 30, endFrame: 90 },
        { startFrame: 25, endFrame: 31 },
      ]),
    ).toEqual([{ startFrame: 25, endFrame: 90 }]);
  });
  it('retains meaningful or moving footage and refuses activity clipping', () => {
    const activity = [{ startFrame: 30, endFrame: 90 }];
    expect(proposeTrim(150, activity, Array(19).fill(0), true, false)).toMatchObject({
      startFrame: 0,
      endFrame: 150,
    });
    expect(proposeTrim(150, activity, Array(19).fill(0.1), false, false)).toMatchObject({
      startFrame: 0,
      endFrame: 150,
    });
    const p = plan();
    p.shots[1]!.startFrame = 32;
    expect(() => validateSmartParts([part('S01'), part('S02')], p)).toThrow('activity');
  });
  it('allows safe off-screen narration J/L shifts and rejects speech overlap', () => {
    const p = plan();
    p.shots[1]!.narrationOffsetFrames = -3;
    expect(() =>
      validateSmartParts([part('S01'), part('S02', { independentNarration: true })], p),
    ).not.toThrow();
    expect(() => validateSmartParts([part('S01'), part('S02')], p)).toThrow('independent narration');
    p.shots[1]!.narrationOffsetFrames = -15;
    expect(() =>
      validateSmartParts([part('S01'), part('S02', { independentNarration: true })], p),
    ).not.toThrow();
    p.shots[0]!.activity = [{ startFrame: 30, endFrame: 97 }];
    expect(() => validateSmartParts([part('S01'), part('S02', { independentNarration: true })], p)).toThrow(
      'overlaps',
    );
  });
  it('remaps cues to shortened timeline and rejects deleted cue positions', () => {
    expect(remapCue(plan(), 6)).toBeCloseTo((98 + 30 - 22) / 30, 6);
    expect(() => remapCue(plan(), 9.5)).toThrow('removed range');
  });
});
describe('Actual FFmpeg smart edit smoke fixture', () => {
  it('samples real frames, detects quiet boundaries and produces an aligned 9:16 MP4 with report', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ugc-edit-test-'));
    try {
      const parts: SmartPart[] = [];
      for (let i = 0; i < 2; i++) {
        const path = join(root, 'fixture-' + i + '.mp4');
        await exec(
          'ffmpeg',
          [
            '-nostdin',
            '-v',
            'error',
            '-y',
            '-f',
            'lavfi',
            '-i',
            'color=c=' + (i ? 'green' : 'blue') + ':s=1080x1920:r=30:d=5',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=' + (440 + i * 100) + ':sample_rate=48000:duration=2',
            '-af',
            'adelay=1000:all=1,apad=whole_dur=5',
            '-t',
            '5',
            '-c:v',
            'libx264',
            '-preset',
            'ultrafast',
            '-threads',
            '2',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-ac',
            '2',
            path,
          ],
          { timeout: 45000 },
        );
        parts.push(part('S0' + (i + 1), { path, independentNarration: i === 1 }));
      }
      const analyzed = await analyzeSmartParts(parts, root, 'fixture');
      expect(analyzed.shots.every((s) => s.contactSheet?.startsWith('data:image/jpeg;base64,'))).toBe(true);
      expect(analyzed.shots[0]!.startFrame).toBeGreaterThan(0);
      expect(analyzed.shots[1]!.startFrame).toBeGreaterThan(0);
      expect(analyzed.shots[0]!.freeze.length).toBeGreaterThan(0);
      const output = join(root, 'optimized.mp4');
      const duration = await renderSmartParts(parts, analyzed, root, output);
      expect(duration).toBeLessThan(10);
      const report = await finalSmartReport(output, duration, false);
      expect(report.durationSec).toBeCloseTo(duration, 1);
      expect(report.integratedLufs).not.toBeNull();
      expect(
        report.warnings.some(
          (w) => w.includes('Unexpected video geometry') || w.includes('audio stream missing'),
        ),
      ).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }, 120000);
});
