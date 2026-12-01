import { describe, expect, it } from 'vitest';
import { voiceStudioGraph, voiceStudioInput, voiceStudioOutputMatches, VOICESTUDIO_ENGINE } from './voicestudio';

const input = {
  requestId: '00000000-0000-4000-8000-000000000001',
  workerId: '00000000-0000-4000-8000-000000000002',
  projectId: null,
  profileId: 'test-voice',
  profileRevision: 'a'.repeat(64),
  text: 'Hey, beautiful people!',
  speed: 0.95,
  rightsConfirmed: true as const,
};

describe('VoiceStudio bridge contract', () => {
  it('submits only the fixed local bridge node with the approved voice revision', () => {
    expect(VOICESTUDIO_ENGINE).toBe('voxcpm2');
    expect(voiceStudioGraph(voiceStudioInput.parse(input))).toEqual({
      '1': {
        class_type: 'KemokemVoiceStudioSpeech',
        inputs: {
          request_id: input.requestId,
          profile_id: input.profileId,
          profile_revision: input.profileRevision,
          text: input.text,
          speed: input.speed,
        },
      },
    });
  });

  it('accepts only the exact job WAV and rejects preview or unrelated output', () => {
    const output = { filename: 'voicestudio_' + input.requestId + '.wav', subfolder: 'CreatorOS', type: 'output' };
    expect(voiceStudioOutputMatches(input.requestId, output)).toBe(true);
    expect(voiceStudioOutputMatches(input.requestId, { ...output, type: 'temp' })).toBe(false);
    expect(voiceStudioOutputMatches(input.requestId, { ...output, subfolder: '../elsewhere' })).toBe(false);
    expect(voiceStudioOutputMatches(input.requestId, { ...output, filename: 'other.wav' })).toBe(false);
  });

  it('requires rights, a safe profile ID, a fixed revision, and bounded speed', () => {
    expect(voiceStudioInput.safeParse({ ...input, rightsConfirmed: false }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, profileId: '../secret' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, profileRevision: 'changed' }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, speed: 2 }).success).toBe(false);
    expect(voiceStudioInput.safeParse({ ...input, url: 'http://localhost' }).success).toBe(false);
  });
});
