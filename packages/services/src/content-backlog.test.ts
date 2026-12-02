import { describe, expect, it } from 'vitest';
import { backlogFields, backlogBriefForIndex, backlogPrompt, backlogQuotedDialogue } from './content-backlog';
const brief = {
  id: 'fixture',
  concept: 'Self worth',
  details: 'Gentle delivery',
  imageDetails: 'A red blazer and mic',
  dialogueExplanation: 'Build around confidence. "You are enough." Then close with “I believe in you.”',
};
describe('Content backlog', () => {
  it('accepts quick capture and rejects empty or oversized concepts', () => {
    expect(backlogFields.parse({ concept: ' A good idea ' })).toEqual({
      concept: 'A good idea',
      details: '',
      imageDetails: '',
      dialogueExplanation: '',
    });
    expect(backlogFields.safeParse({ concept: '  ' }).success).toBe(false);
    expect(backlogFields.safeParse({ ...brief, id: undefined }).success).toBe(false);
    expect(backlogFields.safeParse({ concept: 'Test', details: 'x'.repeat(2001) }).success).toBe(false);
  });
  it('keeps quoted phrases optional and exact and distinguishes guidance', () => {
    expect(backlogQuotedDialogue(brief.dialogueExplanation)).toEqual([
      'You are enough.',
      'I believe in you.',
    ]);
    expect(backlogQuotedDialogue('A topic, not a script.')).toEqual([]);
    expect(backlogPrompt(brief)).toContain('optional exact dialogue');
    expect(backlogPrompt(brief)).toContain('No external research');
    expect(backlogPrompt(brief)).toContain(JSON.stringify(brief));
  });
  it('uses the reserved per-video snapshot and never substitutes another idea', () => {
    const next = { ...brief, id: 'second' };
    expect(backlogBriefForIndex([brief, next], 2)).toEqual(next);
    expect(() => backlogBriefForIndex([brief], 2)).toThrow('Missing reserved');
  });
});
