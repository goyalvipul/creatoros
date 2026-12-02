import { describe, expect, it } from 'vitest';
import { agentResultSchema, agentTaskInput, validateAgentResult } from './agent-task-contract';
import {
  facebookResearchConfig,
  facebookVideoId,
  facebookChannelKey,
  facebookResearchResult,
  validateFacebookSelection,
  researchSourceId,
} from './facebook-research';

const url = 'https://www.facebook.com/reel/2267942260469969';
const second = 'https://www.facebook.com/reel/2267942260469970';
const channel = 'https://www.facebook.com/DrCBryant/reels/';
const exact = facebookResearchConfig.parse({ sourceMode: 'REEL', sourceUrls: [url] });
const result = facebookResearchResult.parse({
  taskType: 'RESEARCH',
  provider: 'FACEBOOK',
  selectedVideoId: '2267942260469969',
  candidates: [
    {
      videoId: '2267942260469969',
      url,
      channelUrl: channel,
      title: 'Fixture',
      publishedAt: '2026-11-20T00:00:00Z',
      views: 100,
      likes: 5,
      comments: 1,
      shares: 2,
    },
  ],
  analysis: {
    videoId: '2267942260469969',
    observedAt: '2026-12-01T00:00:00Z',
    access: 'VIDEO_AND_CAPTIONS',
    evidence: 'Fixture playback and captions',
    durationSeconds: 16,
    transcript: 'Original fixture transcript.',
    visualStyle: {
      wardrobe: 'Blazer',
      setting: 'Studio',
      props: ['Mic'],
      framing: 'Chest-up',
      lighting: 'Soft',
      cameraMovement: 'Static',
    },
    delivery: { emotion: 'Warm', pace: 'Slow', gestures: 'Restrained', tone: 'Calm' },
    hook: 'Fixture hook',
    transferableTheme: 'Resilience',
  },
  limitations: [],
});
describe('Facebook reference research', () => {
  it('validates canonical sources and denies arbitrary or ambiguous URLs', () => {
    expect(facebookVideoId(url)).toBe('2267942260469969');
    expect(facebookVideoId('https://www.facebook.com/watch/?v=2267942260469969')).toBe('2267942260469969');
    expect(facebookVideoId('https://www.facebook.com.evil.test/reel/2267942260469969')).toBeNull();
    expect(facebookVideoId('https://www.facebook.com/share/r/abc')).toBeNull();
    expect(facebookChannelKey(channel)).toBe('page:drcbryant');
    expect(facebookResearchConfig.safeParse({ sourceMode: 'REEL', sourceUrls: [url, second] }).success).toBe(
      false,
    );
    expect(researchSourceId.safeParse('facebook:2267942260469969').success).toBe(true);
  });
  it('uses the exact saved source and rejects source substitution', () => {
    expect(validateFacebookSelection(exact, result).videoId).toBe('2267942260469969');
    expect(() =>
      validateFacebookSelection(
        facebookResearchConfig.parse({ sourceMode: 'REEL', sourceUrls: [second] }),
        result,
      ),
    ).toThrow('agent_facebook_unassigned_video');
    expect(
      facebookResearchResult.safeParse({ ...result, analysis: { ...result.analysis, transcript: '' } })
        .success,
    ).toBe(false);
  });
  it('requires comparable ranking and matching channel/window evidence', () => {
    const config = facebookResearchConfig.parse({ sourceMode: 'CHANNEL', sourceUrls: [channel] });
    const other = { ...result.candidates[0]!, videoId: '2267942260469970', url: second, views: 200 };
    expect(() =>
      validateFacebookSelection(config, { ...result, candidates: [...result.candidates, other] }),
    ).toThrow('agent_facebook_ranking_missing_or_incorrect');
    expect(() =>
      validateFacebookSelection(config, {
        ...result,
        candidates: [{ ...result.candidates[0]!, views: null }],
      }),
    ).toThrow('agent_facebook_ranking_missing_or_incorrect');
    expect(() =>
      validateFacebookSelection(config, {
        ...result,
        candidates: [{ ...result.candidates[0]!, channelUrl: 'https://www.facebook.com/other/reels/' }],
      }),
    ).toThrow('agent_facebook_channel_or_window_mismatch');
  });
  it('dispatches and validates provider-specific results with zero vidIQ credits', () => {
    const input = agentTaskInput.parse({
      taskType: 'RESEARCH',
      provider: 'FACEBOOK',
      source: exact,
      reservedCredits: 0,
      instructions: 'Fixture',
      brandId: '11111111-1111-4111-8111-111111111111',
      projectId: null,
    });
    expect(validateAgentResult(input, result)).toEqual(result);
    expect(agentResultSchema('RESEARCH', 'FACEBOOK').type).toBe('object');
    expect(agentTaskInput.safeParse({ ...input, reservedCredits: 5 }).success).toBe(false);
  });
});
