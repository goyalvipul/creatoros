import { describe, expect, it } from 'vitest';
import { voiceStudioExportName, voiceStudioOutputRoot } from './voicestudio-export';

describe('VoiceStudio project export destination', () => {
  const root = {
    id: 'root',
    displayPath: String.raw`D:\VoiceStudio\sounds`,
    state: 'ACTIVE',
    deviceState: 'ONLINE',
  };
  it('selects the exact indexed Windows output folder', () => {
    expect(voiceStudioOutputRoot([root]).root).toEqual(root);
    expect(voiceStudioOutputRoot([{ ...root, displayPath: 'd:/voicestudio/sounds/' }]).root).not.toBeNull();
    expect(voiceStudioOutputRoot([{ ...root, displayPath: root.displayPath + '-other' }]).root).toBeNull();
  });
  it('does not guess when the folder is missing, ambiguous or offline', () => {
    expect(voiceStudioOutputRoot([]).root).toBeNull();
    expect(voiceStudioOutputRoot([root, { ...root, id: 'second' }]).root).toBeNull();
    expect(voiceStudioOutputRoot([{ ...root, deviceState: 'OFFLINE' }]).root).toBeNull();
  });
  it('sanitizes the project title without exposing arbitrary paths', () => {
    expect(voiceStudioExportName('Subscription')).toBe('voice-Subscription.wav');
    expect(voiceStudioExportName('../a/b')).toBe('voice-___a_b.wav');
    expect(voiceStudioExportName('a'.repeat(500)).length).toBeLessThan(120);
  });
});
