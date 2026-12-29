import { describe, expect, it } from 'vitest';
import { personAnalysisSchema } from './reference-person-analysis';

const basic = {
  version: 1 as const,
  sourceSha256: 'a'.repeat(64),
  modelSha256: 'b'.repeat(64),
  backend: 'CUDAExecutionProvider' as const,
  sampledFps: 2,
  duration: 2,
  framesEvaluated: 4,
  sections: [
    { start: 0, end: 1, maxPeople: 0, framesWithPeople: 0, evaluatedFrames: 2 },
    { start: 1, end: 2, maxPeople: 0, framesWithPeople: 0, evaluatedFrames: 2 },
  ],
  observations: [],
  status: 'NO_PERSON' as const,
};

describe('universal reference person analysis contract', () => {
  it('accepts correctly reported videos without visible people', () => {
    expect(personAnalysisSchema.safeParse(basic).success).toBe(true);
  });
  it('accepts single and multiple person cases with bounded boxes', () => {
    const single = {
      ...basic,
      status: 'SINGLE_PERSON',
      sections: [{ ...basic.sections[0], maxPeople: 1, framesWithPeople: 1 }, basic.sections[1]],
      observations: [{ second: 0, box: [0.1, 0.1, 0.5, 0.9], confidence: 0.93 }],
    };
    expect(personAnalysisSchema.safeParse(single).success).toBe(true);
    expect(
      personAnalysisSchema.safeParse({
        ...single,
        status: 'MULTIPLE_PEOPLE',
        sections: [{ ...single.sections[0], maxPeople: 2 }, single.sections[1]],
      }).success,
    ).toBe(true);
  });
  it('rejects inconsistent counts, malformed boxes and unbound timing', () => {
    expect(personAnalysisSchema.safeParse({ ...basic, status: 'MULTIPLE_PEOPLE' }).success).toBe(false);
    expect(
      personAnalysisSchema.safeParse({
        ...basic,
        observations: [{ second: 0, box: [0.7, 0.3, 0.2, 0.8], confidence: 0.9 }],
      }).success,
    ).toBe(false);
    expect(
      personAnalysisSchema.safeParse({
        ...basic,
        observations: [{ second: 4, box: [0.1, 0.1, 0.2, 0.8], confidence: 0.9 }],
      }).success,
    ).toBe(false);
  });
});
