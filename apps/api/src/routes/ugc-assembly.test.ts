import { describe, expect, it } from 'vitest';
import { ugcAssemblyInput, comparePcm, savedAudioPurpose } from './ugc-assembly';

const id = '11111111-1111-4111-8111-111111111111';
const base = {
  projectId: id,
  musicId: id,
  sfxAt: 0,
  productLabel: 'YSL Libre',
};
describe('UGC assembly input', () => {
  it('does not inject any disclosure by default and accepts explicit user text', () => {
    const input = { ...base, clips: [{ id: 'S01', duration: 7, jobId: id, mode: 'dialogue' }] };
    expect(ugcAssemblyInput.parse(input).disclosure).toBeUndefined();
    expect(ugcAssemblyInput.parse({ ...input, disclosure: '' }).disclosure).toBe('');
    expect(ugcAssemblyInput.parse({ ...input, disclosure: 'User supplied text' }).disclosure).toBe(
      'User supplied text',
    );
  });
  it('accepts an independently rendered dialogue clip and original photo with narration', () => {
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        clips: [
          { id: 'S01', duration: 7, jobId: id, mode: 'dialogue' },
          { id: 'S02', duration: 5, photoId: id, mode: 'vo', voiceJobId: id },
        ],
      }).success,
    ).toBe(true);
  });
  it('rejects ambiguous sources and missing or duplicate speech', () => {
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        clips: [{ id: 'S01', duration: 7, jobId: id, photoId: id, mode: 'dialogue' }],
      }).success,
    ).toBe(false);
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        clips: [{ id: 'S01', duration: 7, jobId: id, mode: 'vo' }],
      }).success,
    ).toBe(false);
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        clips: [{ id: 'S01', duration: 7, jobId: id, mode: 'dialogue', voiceJobId: id }],
      }).success,
    ).toBe(false);
  });
});

it('allows a speech-only export without background music', () => {
  const { musicId: _musicId, ...withoutMusic } = base;
  expect(
    ugcAssemblyInput.safeParse({
      ...withoutMusic,
      clips: [{ id: 'S01', duration: 7, jobId: id, mode: 'dialogue' }],
    }).success,
  ).toBe(true);
});

describe('Independent final audio routing', () => {
  it('retains rendered narration without adding another voice file', () => {
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        clips: [{ id: 'S04', duration: 5, jobId: id, mode: 'vo', editAudio: 'clip' }],
      }).success,
    ).toBe(true);
  });
  it('mixes native sound with narration and bounded gain controls', () => {
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        musicGain: 0.2,
        clips: [
          {
            id: 'S04',
            duration: 5,
            jobId: id,
            mode: 'vo',
            editAudio: 'mix',
            voiceJobId: id,
            clipGain: 0.25,
            narrationGain: 1,
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        musicGain: 3,
        clips: [{ id: 'S04', duration: 5, jobId: id, mode: 'vo', editAudio: 'clip' }],
      }).success,
    ).toBe(false);
  });
  it('rejects duplicate narration on retained clip audio and invalid photo mix', () => {
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        clips: [{ id: 'S04', duration: 5, jobId: id, mode: 'vo', editAudio: 'clip', voiceJobId: id }],
      }).success,
    ).toBe(false);
    expect(
      ugcAssemblyInput.safeParse({
        ...base,
        clips: [{ id: 'S02', duration: 5, photoId: id, mode: 'vo', editAudio: 'mix', voiceJobId: id }],
      }).success,
    ).toBe(false);
  });
});

describe('Decoded waveform comparison', () => {
  const rate = 4000;
  function pcm(samples: number, seed: number) {
    const out = Buffer.alloc(samples * 2);
    let state = seed;
    for (let i = 0; i < samples; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      out.writeInt16LE((state >>> 16) - 32768, i * 2);
    }
    return out;
  }
  it('recognizes a gain-adjusted source with a small delay', () => {
    const src = pcm(8000, 7),
      out = Buffer.alloc(9000 * 2);
    for (let i = 0; i < 8000; i++) out.writeInt16LE(Math.round(src.readInt16LE(i * 2) * 0.6), (i + 400) * 2);
    expect(comparePcm(src, out, rate)).toMatchObject({ correlation: 1, offsetMs: 100 });
  });
  it('does not report identical waveform for unrelated audio or silence', () => {
    expect(comparePcm(pcm(8000, 7), pcm(8000, 13), rate)?.correlation ?? 0).toBeLessThan(0.2);
    expect(comparePcm(Buffer.alloc(16000), Buffer.alloc(16000), rate)).toBeNull();
  });
});

describe('Routing receipt compatibility after PR65', () => {
  it('recovers the durable worker routing suffix as well as the legacy browser suffix', () => {
    expect(
      savedAudioPurpose(
        'Scene AUDIO ROUTING OVERRIDE: One locked audio recording. Natural synchronized dialogue.',
      ),
    ).toBe('dialogue');
    expect(
      savedAudioPurpose(
        'Scene AUDIO ROUTING OVERRIDE: No input; generate appropriate native audio. Natural non-speech sounds only; narration added separately.',
      ),
    ).toBe('narration');
    expect(
      savedAudioPurpose(
        'Scene AUDIO ROUTING OVERRIDE (supersedes earlier audio directions only): One attached audio recording is locked. Speech is off-screen narration; no visible person speaks.',
      ),
    ).toBe('narration');
    expect(
      savedAudioPurpose('Scene AUDIO ROUTING OVERRIDE: One locked audio recording. Music, not dialogue.'),
    ).toBe('music');
    expect(
      savedAudioPurpose(
        'Scene AUDIO ROUTING OVERRIDE: No input; generate appropriate native audio. Natural sound; no invented speech.',
      ),
    ).toBe('reference');
    expect(savedAudioPurpose('Natural synchronized dialogue.')).toBeNull();
  });
});
