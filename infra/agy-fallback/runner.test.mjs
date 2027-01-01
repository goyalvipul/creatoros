import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertOveragesDisabledInSettings,
  buildAgyArgs,
  detectImageMime,
  extractStructuredJson,
  parseAgyUsage,
  quotaAllowsClaim,
} from './runner.mjs';

test('parseAgyUsage extracts 5-hour and weekly percentages', () => {
  const sample = `
Quota:
Gemini Models  Weekly Limit Remaining     82%  2027-01-01 15:28 MST
Gemini Models  Five Hour Limit Remaining  94%  2026-12-31 20:04 MST
`;
  assert.deepEqual(parseAgyUsage(sample), {
    fiveHourRemainingPct: 94,
    weeklyRemainingPct: 82,
  });
});

test('quotaAllowsClaim blocks when percentages are missing or below floor', () => {
  assert.equal(quotaAllowsClaim({ fiveHourRemainingPct: 94, weeklyRemainingPct: 82 }, 10, 5).allowed, true);
  assert.equal(quotaAllowsClaim({ fiveHourRemainingPct: 8, weeklyRemainingPct: 82 }, 10, 5).allowed, false);
  assert.equal(quotaAllowsClaim({ fiveHourRemainingPct: 94, weeklyRemainingPct: 3 }, 10, 5).allowed, false);
  assert.equal(
    quotaAllowsClaim({ fiveHourRemainingPct: null, weeklyRemainingPct: 82 }, 10, 5).allowed,
    false,
  );
});

test('assertOveragesDisabledInSettings rejects useG1Credits: true and invalid JSON', () => {
  assert.equal(assertOveragesDisabledInSettings(null).ok, true);
  assert.equal(assertOveragesDisabledInSettings('{"useG1Credits":false}').ok, true);
  assert.equal(assertOveragesDisabledInSettings('{"useG1Credits":true}').ok, false);
  assert.equal(assertOveragesDisabledInSettings('{bad').ok, false);
});

test('buildAgyArgs always locks useG1Credits false per session', () => {
  const args = buildAgyArgs({
    prompt: 'hello',
    addDirs: ['/tmp/t1'],
    schemaPath: '/tmp/t1/schema.json',
    model: 'gemini-helium-medium',
    effort: 'medium',
    timeoutSec: 120,
  });
  const settingsIdx = args.indexOf('--settings');
  assert.ok(settingsIdx >= 0);
  assert.deepEqual(JSON.parse(args[settingsIdx + 1]), { useG1Credits: false });
  assert.ok(args.includes('--output-format'));
  assert.ok(args.includes('--json-schema'));
  assert.ok(args.includes('--add-dir'));
});

test('detectImageMime checks PNG, JPEG, and WebP magic bytes', () => {
  assert.equal(detectImageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/png');
  assert.equal(detectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(detectImageMime(Buffer.from('RIFFxxxxWEBP')), 'image/webp');
  assert.equal(detectImageMime(Buffer.from('not an image at all')), null);
});

test('extractStructuredJson prefers structured_output and falls back to fenced JSON', () => {
  assert.deepEqual(
    extractStructuredJson({ status: 'SUCCESS', structured_output: { ok: true }, response: 'ignored' }),
    { ok: true },
  );
  assert.deepEqual(
    extractStructuredJson({ status: 'SUCCESS', response: '```json\n{"ok":true,"n":2}\n```' }),
    { ok: true, n: 2 },
  );
  assert.throws(() => extractStructuredJson({ status: 'ERROR', response: '{"ok":false}' }));
});
