import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackBeats } from './beat-grid.mjs';
test('tracks 120 BPM synthetic percussion and rejects silence', () => {
  const sr = 16000,
    sec = 8,
    b = Buffer.alloc(sr * sec * 2);
  for (let beat = 0; beat < sec; beat += 0.5)
    for (let i = 0; i < 640; i++) {
      const v = Math.sin(i * 0.07) * Math.exp(-i / 130) * 25000;
      b.writeInt16LE(Math.round(v), (Math.round(beat * sr) + i) * 2);
    }
  const result = trackBeats(b, sec * 30, sr);
  assert(result.bpm !== null && Math.abs(result.bpm - 120) < 4, JSON.stringify(result));
  assert(result.beats.length >= 14);
  assert.equal(trackBeats(Buffer.alloc(sr * sec * 2), sec * 30, sr).beats.length, 0);
});
