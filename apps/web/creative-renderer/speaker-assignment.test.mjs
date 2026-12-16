import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assignSpeakers } from './speaker-assignment.mjs';
test('worker assignment preserves words, corrections, hidden flags, timings and custom animation', () => {
  const words = [
    {
      text: 'Corrected brand',
      startFrame: 0,
      endFrame: 20,
      color: '#FFFFFF',
      animation: 'bounce',
      speaker: 6,
    },
    { text: 'overlap', startFrame: 20, endFrame: 40, hidden: true, speaker: 6 },
    { text: 'guest', startFrame: 40, endFrame: 60 },
  ];
  const result = assignSpeakers(
    words,
    [
      { speaker: 0, startFrame: 0, endFrame: 40 },
      { speaker: 1, startFrame: 20, endFrame: 60 },
    ],
    90,
  );
  assert.deepEqual(
    result.map((w) => w.speaker),
    [0, undefined, 1],
  );
  const without = (items) =>
    items.map((w) => {
      const r = { ...w };
      delete r.speaker;
      return r;
    });
  assert.deepEqual(without(result), without(words));
  assert.equal(words[0].speaker, 6);
  assert.throws(() => assignSpeakers(words, [{ speaker: 99, startFrame: 0, endFrame: 20 }], 90));
  assert.throws(() => assignSpeakers(words, [{ speaker: 0, startFrame: 0, endFrame: 100 }], 90));
});
