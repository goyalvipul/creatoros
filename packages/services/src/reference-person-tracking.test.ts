import { describe, expect, it } from 'vitest';
import { attachPersonTracks, validateSubjectSelection } from './reference-person-tracking';
import type { PersonAnalysis } from '@creatoros/domain';

const base: PersonAnalysis = {
  version: 1,
  sourceSha256: 'a'.repeat(64),
  modelSha256: 'b'.repeat(64),
  backend: 'CUDAExecutionProvider',
  sampledFps: 2,
  duration: 4,
  framesEvaluated: 8,
  sections: [{ start: 0, end: 4, maxPeople: 2, framesWithPeople: 8, evaluatedFrames: 8 }],
  status: 'MULTIPLE_PEOPLE',
  observations: [],
};
const person = (second: number, left: number) => ({
  second,
  box: [left, 0.1, left + 0.2, 0.8] as [number, number, number, number],
  confidence: 0.9,
});

describe('P2 conservative person association', () => {
  it('preserves BoT-SORT IDs and aggregates face/pose evidence per track', () => {
    const result = attachPersonTracks(
      {
        ...base,
        trackingVersion: 2,
        trackingBackend: 'botsort',
        observations: [
          {
            ...person(0, 0.1),
            trackId: 's1-p7',
            face: { detected: true, confidence: 0.92 },
            pose: { detected: true, orientation: 'FRONT', keypoints: [] },
          },
          {
            ...person(0.5, 0.12),
            trackId: 's1-p7',
            face: { detected: false },
            pose: { detected: false, orientation: 'UNKNOWN', keypoints: [] },
          },
          {
            ...person(0, 0.7),
            trackId: 's1-p8',
            face: { detected: true, confidence: 0.88 },
            pose: { detected: true, orientation: 'SIDE', keypoints: [] },
          },
        ],
      },
      [],
    );
    expect(result.trackingVersion).toBe(2);
    expect(result.trackingBackend).toBe('botsort');
    expect(result.observations.map((o) => o.trackId)).toEqual(['s1-p7', 's1-p7', 's1-p8']);
    expect(result.tracks?.map((track) => [track.trackId, track.observations])).toEqual([
      ['s1-p7', 2],
      ['s1-p8', 1],
    ]);
  });
  it('treats zero people as a valid tracked case', () => {
    const result = attachPersonTracks({ ...base, status: 'NO_PERSON', observations: [] }, []);
    expect(result.tracks).toEqual([]);
    expect(result.trackingVersion).toBe(1);
  });
  it('associates two moving people consistently inside a single shot', () => {
    const result = attachPersonTracks(
      {
        ...base,
        observations: [
          person(0, 0.1),
          person(0, 0.7),
          person(0.5, 0.12),
          person(0.5, 0.68),
          person(1, 0.14),
          person(1, 0.66),
        ],
      },
      [],
    );
    expect(result.tracks).toHaveLength(2);
    expect(result.observations.map((o) => o.trackId)).toEqual([
      's1-p1',
      's1-p2',
      's1-p1',
      's1-p2',
      's1-p1',
      's1-p2',
    ]);
  });
  it('starts new IDs across cuts even when boxes look identical', () => {
    const result = attachPersonTracks(
      { ...base, observations: [person(0, 0.1), person(0.5, 0.12), person(2, 0.1), person(2.5, 0.12)] },
      [2],
    );
    expect(result.observations.map((o) => o.trackId)).toEqual(['s1-p1', 's1-p1', 's2-p1', 's2-p1']);
  });
  it('requires explicit and unique selection in every occupied shot', () => {
    const tracked = attachPersonTracks(
      { ...base, observations: [person(0, 0.1), person(0, 0.7), person(2, 0.3)] },
      [2],
    );
    expect(
      validateSubjectSelection(tracked, {
        mode: 'SELECTED_PERSONS',
        selectedTrackIds: ['s1-p2', 's2-p1'],
      }),
    ).toEqual(['s1-p2', 's2-p1']);
    expect(() =>
      validateSubjectSelection(tracked, {
        mode: 'SELECTED_PERSONS',
        selectedTrackIds: ['s1-p1', 's1-p2'],
      }),
    ).toThrow('Exactly one performer');
    expect(() =>
      validateSubjectSelection(tracked, {
        mode: 'SELECTED_PERSONS',
        selectedTrackIds: ['s1-p1'],
      }),
    ).toThrow('Exactly one performer');
    expect(() =>
      validateSubjectSelection(tracked, {
        mode: 'SELECTED_PERSONS',
        selectedTrackIds: ['s1-p1', 's2-p9'],
      }),
    ).toThrow('Unknown person track');
  });
  it('permits no-person motion selection but never on videos with detectable people', () => {
    const none = attachPersonTracks({ ...base, status: 'NO_PERSON', observations: [] }, []);
    expect(validateSubjectSelection(none, { mode: 'MOTION_ONLY', selectedTrackIds: [] })).toEqual([]);
    const one = attachPersonTracks({ ...base, status: 'SINGLE_PERSON', observations: [person(0, 0.1)] }, []);
    expect(() =>
      validateSubjectSelection(one, {
        mode: 'MOTION_ONLY',
        selectedTrackIds: [],
      }),
    ).toThrow('Motion-only');
  });
  it('does not silently attach a different distant subject after a tracking gap', () => {
    const result = attachPersonTracks({ ...base, observations: [person(0, 0.1), person(1.5, 0.65)] }, []);
    expect(result.tracks).toHaveLength(2);
  });
});
