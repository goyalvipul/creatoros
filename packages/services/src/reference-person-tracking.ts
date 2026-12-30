/** P2: conservative, deterministic per-shot detection association.
 * No face recognition and no claim of cross-cut person continuity.
 * Human approval is required for all subjects in P3.
 */
import type { PersonAnalysis } from '@creatoros/domain';

type Box = [number, number, number, number];
const overlap = (a: Box, b: Box) => {
  const area = (x: Box) => (x[2] - x[0]) * (x[3] - x[1]);
  const intersection =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return intersection / Math.max(1e-9, area(a) + area(b) - intersection);
};
const distance = (a: Box, b: Box) =>
  Math.hypot((a[0] + a[2] - b[0] - b[2]) / 2, (a[1] + a[3] - b[1] - b[3]) / 2);

function attachBotSortTracks(input: PersonAnalysis, cuts: number[]) {
  const grouped = new Map<string, typeof input.observations>();
  for (const observation of input.observations) {
    const trackId = observation.trackId;
    if (!trackId) throw Error('BoT-SORT observation is missing trackId');
    const group = grouped.get(trackId) ?? [];
    group.push(observation);
    grouped.set(trackId, group);
  }
  const shotAt = (time: number) => {
    let low = 0,
      high = cuts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (time >= cuts[middle]!) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const tracks = [...grouped.entries()]
    .map(([trackId, observations]) => {
      const shotIndex = shotAt(observations[0]!.second);
      return {
        trackId,
        shotIndex,
        start: Math.min(...observations.map((o) => o.second)),
        end: Math.max(...observations.map((o) => o.second)),
        observations: observations.length,
        meanConfidence: observations.reduce((sum, o) => sum + o.confidence, 0) / observations.length,
      };
    })
    .sort((a, b) => a.shotIndex - b.shotIndex || a.start - b.start || a.trackId.localeCompare(b.trackId));
  return {
    ...input,
    trackingVersion: 2 as const,
    trackingBackend: 'botsort' as const,
    sceneCuts: cuts,
    tracks,
  };
}

export function attachPersonTracks(input: PersonAnalysis, sceneCuts: number[]) {
  if (
    input.trackingBackend === 'botsort' &&
    input.observations.length > 0 &&
    input.observations.every((o) => Boolean(o.trackId))
  )
    return attachBotSortTracks(
      input,
      [...new Set(sceneCuts.filter((s) => Number.isFinite(s) && s > 0 && s < input.duration))].sort(
        (a, b) => a - b,
      ),
    );

  const cuts = [...new Set(sceneCuts.filter((s) => Number.isFinite(s) && s > 0 && s < input.duration))].sort(
    (a, b) => a - b,
  );
  const shotAt = (time: number) => {
    let low = 0,
      high = cuts.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (time >= cuts[middle]!) low = middle + 1;
      else high = middle;
    }
    return low;
  };
  const observations = input.observations.map((o) => ({ ...o, trackId: '' }));
  const tracks: {
    trackId: string;
    shotIndex: number;
    start: number;
    end: number;
    observations: number;
    meanConfidence: number;
  }[] = [];
  const active: { id: string; index: number; box: Box; second: number; shot: number }[] = [];
  const usedIds = new Map<number, number>();
  const frameGroups = new Map<number, number[]>();
  observations.forEach((observation, index) => {
    // Detection timestamps are quantized to milliseconds by the P1 worker.
    const key = Math.round(observation.second * 1000);
    const group = frameGroups.get(key) ?? [];
    group.push(index);
    frameGroups.set(key, group);
  });
  for (const [key, ids] of [...frameGroups.entries()].sort((a, b) => a[0] - b[0])) {
    const second = key / 1000;
    const shot = shotAt(second);
    const candidates: { match: number; observation: number; score: number }[] = [];
    for (const id of ids) {
      const box = observations[id]!.box;
      active.forEach((candidate, match) => {
        const delta = second - candidate.second;
        if (candidate.shot !== shot || delta <= 0 || delta > 1.25) return;
        const iou = overlap(candidate.box, box);
        const near = distance(candidate.box, box);
        if (iou >= 0.15 || (near <= 0.12 && iou > 0.02))
          candidates.push({ match, observation: id, score: iou - near * 0.05 });
      });
    }
    const matchedObservations = new Set<number>(),
      matchedTracks = new Set<number>();
    for (const candidate of candidates.sort((a, b) => b.score - a.score)) {
      if (matchedObservations.has(candidate.observation) || matchedTracks.has(candidate.match)) continue;
      const current = active[candidate.match]!;
      const item = observations[candidate.observation]!;
      item.trackId = current.id;
      current.box = item.box;
      current.second = second;
      const track = tracks[current.index]!;
      track.end = second;
      track.meanConfidence =
        (track.meanConfidence * track.observations + item.confidence) / (track.observations + 1);
      track.observations += 1;
      matchedObservations.add(candidate.observation);
      matchedTracks.add(candidate.match);
    }
    for (const id of ids) {
      if (matchedObservations.has(id)) continue;
      const current = observations[id]!;
      const next = (usedIds.get(shot) ?? 0) + 1;
      usedIds.set(shot, next);
      const trackId = `s${shot + 1}-p${next}`;
      current.trackId = trackId;
      const index = tracks.length;
      tracks.push({
        trackId,
        shotIndex: shot,
        start: second,
        end: second,
        observations: 1,
        meanConfidence: current.confidence,
      });
      active.push({ id: trackId, index, box: current.box, second, shot });
    }
    // Old tracks cannot be matched beyond 1.25s or across a shot cut.
    for (let i = active.length - 1; i >= 0; i--)
      if (active[i]!.shot !== shot || second - active[i]!.second > 1.25) active.splice(i, 1);
  }
  return {
    ...input,
    trackingVersion: 1 as const,
    trackingBackend: 'deterministic' as const,
    sceneCuts: cuts,
    observations,
    tracks,
  };
}

/** Validate P3 approval without trusting UI-supplied track labels or guessing across cuts. */
export function validateSubjectSelection(
  person: PersonAnalysis,
  choice: { mode: 'MOTION_ONLY' | 'SELECTED_PERSONS'; selectedTrackIds: string[] },
): string[] {
  if ((person.trackingVersion !== 1 && person.trackingVersion !== 2) || !person.tracks)
    throw Error('Tracking evidence unavailable');
  const unique = [...new Set(choice.selectedTrackIds)];
  if (unique.length !== choice.selectedTrackIds.length) throw Error('Duplicate track selection');
  if (choice.mode === 'MOTION_ONLY') {
    if (person.status !== 'NO_PERSON' || unique.length)
      throw Error('Motion-only approval requires no detected people');
    return [];
  }
  if (person.status === 'NO_PERSON' || !unique.length)
    throw Error('Select a performer in every occupied shot');
  const index = new Map(person.tracks.map((track) => [track.trackId, track]));
  const selected = unique.map((trackId) => index.get(trackId));
  if (selected.some((track) => !track)) throw Error('Unknown person track');
  const occupied = new Set(person.tracks.map((track) => track.shotIndex));
  const selectedShots = selected.map((track) => track!.shotIndex);
  if (
    new Set(selectedShots).size !== selectedShots.length ||
    selectedShots.length !== occupied.size ||
    selectedShots.some((shot) => !occupied.has(shot))
  )
    throw Error('Exactly one performer required per occupied shot');
  return unique;
}
