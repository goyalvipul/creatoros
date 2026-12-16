import { describe, expect, it } from 'vitest';
import {
  voiceStudioGpuReady,
  voiceStudioCleanupVerified,
  voiceStudioInput,
  voiceDesignSupported,
  voiceDesignReason,
  voiceStudioPollInput,
  validateVoiceStudioWav,
  enhanceVoiceStudioWav,
} from './voicestudio';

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
    const input = {
      requestId: '00000000-0000-4000-8000-000000000001',
      workerId: '00000000-0000-4000-8000-000000000002',
      projectId: null,
      profileId: 'test-voice',
      profileRevision: 'a'.repeat(64),
      text: 'Hello.',
      speed: 1,
      rightsConfirmed: true,
    };
    expect(voiceStudioInput.safeParse(input).success).toBe(true);
    expect(voiceStudioInput.safeParse({ ...input, url: 'http://localhost' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, profileId: '../secret' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, rightsConfirmed: false }).success).toBe(false);
  });
  it('accepts standalone original voice design and rejects mixed or invalid requests', () => {
    const input = {
      requestId: '00000000-0000-4000-8000-000000000001',
      workerId: '00000000-0000-4000-8000-000000000002',
      mode: 'design',
      voiceDescription: '  Deep, warm narrator with a measured pace.  ',
      text: 'Hello.',
      speed: 1,
      rightsConfirmed: true,
    };
    expect(voiceStudioInput.parse(input).voiceDescription).toBe('Deep, warm narrator with a measured pace.');
    expect(voiceStudioInput.safeParse({ ...input, voiceDescription: '   ' }).success).toBe(false);
    expect(voiceStudioInput.parse({ ...input, voiceDescription: 'x'.repeat(8000) }).voiceDescription).toBe(
      'x'.repeat(8000),
    );
    expect(voiceStudioInput.safeParse({ ...input, profileId: 'test-voice' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, profileRevision: 'a'.repeat(64) }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, brandId: input.workerId }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, projectId: input.workerId }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, mode: 'saved' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, rightsConfirmed: false }).success).toBe(false);
  });
  it('rejects old positive capability reports and distinguishes explicit failures', () => {
    const base = {
      operation: 'voicestudio.poll',
      available: true,
      blocked: false,
      resident: false,
      freeMiB: 11000,
      profiles: [],
    };
    const old = voiceStudioPollInput.parse({ ...base, voiceDesign: true });
    expect(voiceDesignSupported(old)).toBe(false);
    expect(voiceDesignReason(old)).toContain('Update the Windows scanner agent');
    const missing = voiceStudioPollInput.parse({
      ...base,
      voiceDesign: false,
      designProtocol: 2,
      designStatus: 'description_missing',
      voiceStudioVersion: '0.5.8',
    });
    expect(voiceDesignSupported(missing)).toBe(false);
    expect(voiceDesignReason(missing)).toContain('description field');
    const unavailable = voiceStudioPollInput.parse({
      ...base,
      voiceDesign: false,
      designProtocol: 2,
      designStatus: 'schema_unavailable',
    });
    expect(voiceDesignReason(unavailable)).toContain('OpenAPI');
    const current = voiceStudioPollInput.parse({
      ...base,
      voiceDesign: true,
      designProtocol: 2,
      designStatus: 'compatible',
    });
    expect(voiceDesignSupported(current)).toBe(true);
    expect(voiceDesignReason(current)).toBeNull();
  });
  it('rejects invalid or truncated WAVs', () => {
    expect(() => validateVoiceStudioWav(Buffer.from('not a wav'))).toThrow();
    const wav = Buffer.alloc(48044);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(24000, 24);
    wav.writeUInt32LE(48000, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(48000, 40);
    expect(validateVoiceStudioWav(wav).durationMs).toBe(1000);
    expect(() => validateVoiceStudioWav(wav.subarray(0, 45))).toThrow();
  });
});

describe('VoiceStudio automatic noise reduction', () => {
  it('reduces low-frequency rumble while preserving WAV duration and the input', async () => {
    const rate = 24000;
    const samples = rate * 2;
    const wav = Buffer.alloc(44 + samples * 2);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) {
      wav.writeInt16LE(
        Math.round(
          5000 * Math.sin((2 * Math.PI * 30 * i) / rate) + 10000 * Math.sin((2 * Math.PI * 440 * i) / rate),
        ),
        44 + i * 2,
      );
    }
    const before = Buffer.from(wav);
    const cleaned = await enhanceVoiceStudioWav(wav);
    expect(wav.equals(before)).toBe(true);
    expect(validateVoiceStudioWav(cleaned).durationMs).toBe(2000);
    // Find the PCM data chunk even if FFmpeg includes ancillary chunks.
    let offset = 12;
    while (offset + 8 <= cleaned.length && cleaned.toString('ascii', offset, offset + 4) !== 'data') {
      const size = cleaned.readUInt32LE(offset + 4);
      offset += 8 + size + (size % 2);
    }
    expect(cleaned.toString('ascii', offset, offset + 4)).toBe('data');
    const amplitude = (audio: Buffer, start: number, hz: number) => {
      let real = 0,
        imaginary = 0;
      for (let i = rate; i < samples; i++) {
        const sample = audio.readInt16LE(start + i * 2);
        const phase = (2 * Math.PI * hz * i) / rate;
        real += sample * Math.cos(phase);
        imaginary += sample * Math.sin(phase);
      }
      return Math.hypot(real, imaginary);
    };
    expect(amplitude(cleaned, offset + 8, 30)).toBeLessThan(amplitude(wav, 44, 30) * 0.4);
    expect(amplitude(cleaned, offset + 8, 440)).toBeGreaterThan(amplitude(wav, 44, 440) * 0.7);
  }, 40_000);

  it('rejects invalid input before running the filter', async () => {
    await expect(enhanceVoiceStudioWav(Buffer.from('not a wav'))).rejects.toThrow();
  });
});
