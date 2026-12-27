import { describe, expect, it } from 'vitest';
import {
  telegramH3ImageIds,
  telegramH3Prompt,
  telegramQAFrameSeconds,
  telegramQAReferenceIds,
} from './h3-reference-policy';

describe('Telegram creator replacement reference policy', () => {
  it('keeps identity and approved scene references ordered, never the source performer still', () => {
    expect(
      telegramH3ImageIds(['canonical', 'canonical2'], ['source', 'scene', 'canonical'], 'source'),
    ).toEqual(['canonical', 'canonical2', 'scene']);
  });
  it('retains action, facial expression and camera motion without source identity', () => {
    const prompt = telegramH3Prompt('perform a press naturally', 2);
    expect(prompt).toContain('first 2 picture(s)');
    expect(prompt).toContain('facial expression changes');
    expect(prompt).toContain('Never adopt the source performer');
    expect(prompt).toContain('opening frame');
    expect(prompt).toContain('perform a press naturally');
  });
  it('reserves one QA slot for the exact source, separately from creator authority', () => {
    expect(telegramQAReferenceIds(['canonical'], ['source', 'scene'], 'source')).toEqual([
      'canonical',
      'scene',
      'source',
    ]);
    expect(
      telegramQAReferenceIds(
        ['canonical'],
        Array.from({ length: 10 }, (_, i) => String(i)),
        'source',
      ),
    ).toHaveLength(8);
    expect(
      telegramQAReferenceIds(
        ['canonical'],
        Array.from({ length: 10 }, (_, i) => String(i)),
        'source',
      ).at(-1),
    ).toBe('source');
  });
  it('samples the opening, early performance, cut and end of a 6+3 second render', () => {
    expect(telegramQAFrameSeconds([6, 3])).toEqual([0.05, 1.5, 6.1, 8.75]);
    expect(telegramQAFrameSeconds([8])).toEqual([0.05, 2.8, 5.2, 7.75]);
    expect(telegramQAFrameSeconds([3, 3, 3])).toEqual([0.05, 3.1, 6.1, 8.75]);
  });
});
