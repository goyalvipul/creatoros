import { describe, expect, it } from 'vitest';
import { parseSkillJson } from './skill-json';

describe('shared skill JSON import', () => {
  it('accepts the starter kit file shape and preserves multiline instructions', () => {
    const skill = { name: 'Short video direction and motion', instructions: 'Plan shots.\nReview motion.' };
    expect(parseSkillJson(JSON.stringify(skill))).toEqual(skill);
    expect(parseSkillJson('\uFEFF' + JSON.stringify(skill))).toEqual(skill);
  });

  it('normalizes surrounding whitespace just like the API', () => {
    expect(parseSkillJson('{"name":"  Example  ","instructions":"  Do this.  "}')).toEqual({
      name: 'Example',
      instructions: 'Do this.',
    });
  });

  it.each([
    'not JSON',
    'null',
    '[]',
    '{"name":"a"}',
    '{"name":"a","instructions":123}',
    '{"name":"a","instructions":" "}',
    '{"name":" ","instructions":"a"}',
    '{"name":"a","instructions":"b","skillId":"existing"}',
    '{"name":"a","instructions":"b","__proto__":{}}',
    JSON.stringify({ name: 'x'.repeat(101), instructions: 'a' }),
    JSON.stringify({ name: 'a', instructions: 'x'.repeat(4001) }),
  ])('rejects invalid or unexpected skill JSON: %.60s', (input) => {
    expect(() => parseSkillJson(input)).toThrow();
  });

  it('allows the exact API field limits', () => {
    const skill = { name: 'x'.repeat(100), instructions: 'x'.repeat(4000) };
    expect(parseSkillJson(JSON.stringify(skill))).toEqual(skill);
  });
});
