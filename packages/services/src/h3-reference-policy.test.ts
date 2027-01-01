import { describe, expect, it } from 'vitest';
import {
  telegramScenePoseDirection,
  telegramH3ImageIds,
  telegramH3Prompt,
  creatorAppearanceContract,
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
    expect(prompt).toContain('Match the source wardrobe');
    expect(prompt).toContain('additional source tattoos are allowed');
    expect(prompt).not.toContain('tattoos or wardrobe');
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

describe('Telegram scene pose direction', () => {
  it('uses the earliest assigned scene and preserves identity authority', () => {
    const direction = telegramScenePoseDirection(
      [
        {
          startingPose: 'hands low',
          camera: 'vertical medium',
          environment: 'brick street',
          sourceStartSec: 0,
        },
        { startingPose: 'hand near face', sourceStartSec: 6 },
      ],
      [1, 0],
    );
    expect(direction).toContain('opening pose: hands low');
    expect(direction).toContain('vertical medium');
    expect(direction).toContain('source clothing');
    expect(direction).toContain('Additional source tattoos are allowed');
    expect(direction).toContain('brick street');
    expect(direction).toContain('0 seconds');
    expect(direction).not.toContain('hand near face');
    expect(direction).toContain('Do not copy the source performer identity');
  });
  it('rejects an unassigned scene', () => {
    expect(() => telegramScenePoseDirection([], [0])).toThrow('Missing source scene');
  });
});

describe('creator appearance contracts', () => {
  it('locks Ananya hair and neck tattoo, and Mehak hair and temple/chest tattoos', () => {
    expect(telegramH3Prompt('perform a dance', 1, 'ANANYA')).toContain('underlying hair type');
    expect(telegramH3Prompt('perform a dance', 1, 'ANANYA')).toContain(
      'allow the hairstyle and arrangement to adapt',
    );
    expect(telegramH3Prompt('perform a dance', 1, 'ANANYA')).not.toContain(
      'Never adopt the source hairstyle',
    );
    expect(creatorAppearanceContract('ANANYA')).toContain('coiled-snake-and-leaves');
    expect(telegramH3Prompt('perform a dance', 1, 'MEHAK')).toContain('temple tattoo');
    expect(creatorAppearanceContract('MEHAK')).toContain('upper chest');
    expect(telegramH3Prompt('move', 1)).not.toContain('ANANYA');
  });
});
