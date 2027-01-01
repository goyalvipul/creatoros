import test from 'node:test';
import assert from 'node:assert/strict';
import { rankedShotCuts } from './h3-cut-scoring';

test('ranks camera changes ahead of weaker uncorroborated low motion', () => {
  const motion = Array.from({ length: 240 }, (_, i) => ({
    second: i / 24,
    change: i >= 120 && i <= 127 ? 3 : 6,
  }));
  const ranked = rankedShotCuts({
    duration: 10,
    motion,
    sceneCuts: [5],
    audioOnsets: [],
  });
  assert.equal(ranked[0]?.second, 5);
  assert.equal(ranked[0]?.scene, 1);
});
test('uses detected audio onsets for candidates without fabricating other evidence', () => {
  const ranked = rankedShotCuts({
    duration: 9,
    motion: [],
    sceneCuts: [],
    audioOnsets: [4],
  });
  assert.equal(ranked[0]?.second, 4);
  assert.equal(ranked[0]?.audio, 1);
  assert.equal(ranked[0]?.scene, 0);
  assert.equal(ranked[0]?.visibility, 0);
});
test('keeps evidence inside source boundaries', () => {
  const ranked = rankedShotCuts({
    duration: 6.5,
    motion: [{ second: 2, change: 2 }],
    sceneCuts: [0.1, 6.2],
    audioOnsets: [0.1, 6.2],
  });
  assert.ok(ranked.every((c) => c.second >= 2 && c.second <= 5));
});

test('retains fractional beat boundaries instead of rounding music to whole seconds', () => {
  const ranked = rankedShotCuts({
    duration: 8.5,
    motion: [],
    sceneCuts: [],
    audioOnsets: [3.375],
  });
  assert.ok(ranked.some((cut) => Math.abs(cut.second - 3.375) < 1 / 24 && cut.audio === 1));
});
