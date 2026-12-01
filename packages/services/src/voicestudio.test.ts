import { describe, expect, it } from 'vitest';
import { voiceStudioGpuReady, voiceStudioCleanupVerified, voiceStudioInput, validateVoiceStudioWav } from './voicestudio';

describe('VoiceStudio agent contract', () => {
  it('blocks resident, unavailable and low-memory devices', () => {
    const ready = { available: true, blocked: false, resident: false, freeMiB: 11184 };
    expect(voiceStudioGpuReady(ready)).toBe(true);
    expect(voiceStudioGpuReady({ ...ready, blocked: true })).toBe(false);
    expect(voiceStudioGpuReady({ ...ready, resident: true })).toBe(false);
    expect(voiceStudioGpuReady({ ...ready, available: false })).toBe(false);
    expect(voiceStudioGpuReady({ ...ready, freeMiB: 5397 })).toBe(false);
  });
  it('requires unload and recovered memory before releasing a started reservation', () => {
    expect(voiceStudioCleanupVerified(11184, 11184, true)).toBe(true);
    expect(voiceStudioCleanupVerified(11184, 5397, true)).toBe(false);
    expect(voiceStudioCleanupVerified(11184, 11184, false)).toBe(false);
    expect(voiceStudioCleanupVerified(undefined, 11184, true)).toBe(false);
  });
  it('rejects URLs, unsafe profiles and missing rights', () => {
    const input = { requestId: '00000000-0000-4000-8000-000000000001',
      workerId: '00000000-0000-4000-8000-000000000002', projectId: null,
      profileId: 'test-voice', profileRevision: 'a'.repeat(64), text: 'Hello.', speed: 1,
      rightsConfirmed: true };
    expect(voiceStudioInput.safeParse(input).success).toBe(true);
    expect(voiceStudioInput.safeParse({ ...input, url: 'http://localhost' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, profileId: '../secret' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, rightsConfirmed: false }).success).toBe(false);
  });
  it('rejects invalid or truncated WAVs', () => {
    expect(() => validateVoiceStudioWav(Buffer.from('not a wav'))).toThrow();
    const wav = Buffer.alloc(48044);
    wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(48000, 40);
    expect(validateVoiceStudioWav(wav).durationMs).toBe(1000);
    expect(() => validateVoiceStudioWav(wav.subarray(0, 45))).toThrow();
  });
});
