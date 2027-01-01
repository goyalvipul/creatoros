import { describe, expect, it } from 'vitest';
import {
  extractSafeAnonymizationReason,
  h3ExpressionTiming,
  h3TelegramMotionId,
} from './telegram-face-anonymization';
import { sourceManifestSchema } from './telegram-reference';
import { protectedCreatorFromCommand } from './telegram-workflows';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

describe('Ananya H3 expression-preserving video anonymization', () => {
  it('uses the protected motion file when recorded, but preserves legacy snapshots', () => {
    expect(h3TelegramMotionId({ sourceFileId: ID_A })).toBe(ID_A);
    expect(
      h3TelegramMotionId({
        sourceFileId: ID_A,
        anonymizedMotion: { motionFileId: ID_B },
      }),
    ).toBe(ID_B);
  });
  it('gives timed expression changes relative to the trimmed H3 segment', () => {
    const timeline = [
      { second: 0.1, labels: ['SMILE'] as const },
      { second: 8.1, labels: ['BLINK'] as const },
      { second: 9.0, labels: ['MOUTH_OPEN', 'BROW_FURROW'] as const },
      { second: 9.3, labels: ['MOUTH_OPEN', 'BROW_FURROW'] as const },
      { second: 11.0, labels: [] as const },
    ].map((value) => ({
      second: value.second,
      labels: [...value.labels] as ('SMILE' | 'BLINK' | 'MOUTH_OPEN' | 'BROW_FURROW')[],
    }));
    const segment = h3ExpressionTiming(timeline, 8, 10);
    expect(segment).toContain('0.10s: blink');
    expect(segment).toContain('1.00s: open mouth / exertion, concentrated');
    expect(segment).not.toContain('0.1s: smile');
    expect(segment).not.toContain('9.30s');
    expect(segment).toContain('NEVER the source facial shape');
  });
  it('accepts time-stamped face-free motion-only evidence in the source manifest', () => {
    const parsed = sourceManifestSchema.safeParse({
      duration: 2,
      width: 320,
      height: 240,
      sha256: 'a'.repeat(64),
      frameCount: 20,
      motion: [],
      candidateCuts: [],
      frameSeconds: [0],
      poseStatus: 'NOT_CONFIGURED',
      anonymizedMotion: {
        motionFileId: ID_B,
        mode: 'MOTION_ONLY',
        coveragePercent: 0,
        expressionTimeline: [],
        sections: [{ start: 0, end: 2, faceDetected: false }],
        trackingGaps: [{ start: 0, end: 2 }],
        motionOnlySpans: [{ start: 0, end: 2 }],
      },
    });
    expect(parsed.success).toBe(true);
  });
  it('rejects an unknown expression, invalid file ID or oversized timeline in manifest', () => {
    const base = {
      duration: 9,
      width: 1080,
      height: 1920,
      sha256: 'a'.repeat(64),
      frameCount: 270,
      motion: [],
      candidateCuts: [],
      frameSeconds: [0],
      poseStatus: 'NOT_CONFIGURED' as const,
    };
    const protectedInput = {
      motionFileId: ID_B,
      mode: 'EXPRESSION_PROXY',
      coveragePercent: 98,
      expressionTimeline: [{ second: 1.25, labels: ['BLINK', 'SMILE'] }],
    };
    expect(
      sourceManifestSchema.safeParse({
        ...base,
        anonymizedMotion: protectedInput,
      }).success,
    ).toBe(true);
    expect(
      sourceManifestSchema.safeParse({
        ...base,
        anonymizedMotion: { ...protectedInput, motionFileId: 'not-a-uuid' },
      }).success,
    ).toBe(false);
    expect(
      sourceManifestSchema.safeParse({
        ...base,
        anonymizedMotion: {
          ...protectedInput,
          expressionTimeline: [{ second: 1, labels: ['FACE_IDENTITY'] }],
        },
      }).success,
    ).toBe(false);
  });
});

describe('creator protected Telegram commands', () => {
  it('protects only exact Ananya and Mehak creator replacement commands', () => {
    expect(protectedCreatorFromCommand('create ananya video')).toBe('ANANYA');
    expect(protectedCreatorFromCommand('create mehak video')).toBe('MEHAK');
    expect(protectedCreatorFromCommand('create ananya workout video')).toBeNull();
    expect(protectedCreatorFromCommand('create my video')).toBeNull();
  });

  it('extracts only safe, path-free anonymizer stderr reason lines', () => {
    expect(
      extractSafeAnonymizationReason(
        'WARNING: xnnpack\nCreator head anonymization: Face tracking gap too long; original video will NOT be passed to H3.\n',
      ),
    ).toBe('Face tracking gap too long; original video will NOT be passed to H3.');
    expect(
      extractSafeAnonymizationReason('Creator head anonymization: Cannot open /tmp/secret/source.mp4'),
    ).toBeNull();
    expect(extractSafeAnonymizationReason('Traceback (most recent call last):')).toBeNull();
    expect(extractSafeAnonymizationReason('')).toBeNull();
    expect(extractSafeAnonymizationReason(undefined)).toBeNull();
  });
});
