import { describe, it, expect } from 'vitest';
import {
  animationPresets,
  animationConfigSchema,
  animationClipSchema,
  requiredAnimationSlots,
  recommendAnimations,
} from './animation';
describe('shared animations', () => {
  it('ships 25 unique valid editable configurations', () => {
    expect(animationPresets).toHaveLength(25);
    expect(new Set(animationPresets.map((p) => p.id)).size).toBe(25);
    for (const p of animationPresets)
      expect(animationConfigSchema.safeParse(p.config).success, p.id).toBe(true);
  });
  it('matches independent research intent and available real images; never forces a preset', () => {
    expect(recommendAnimations({ intent: 'comparison', availableSlots: 1 })).toEqual([]);
    expect(recommendAnimations({ intent: 'comparison', availableSlots: 2 }).map((p) => p.id)).toEqual([
      'compare',
    ]);
    expect(recommendAnimations({ intent: 'unmatched', availableSlots: 6 })).toEqual([]);
  });
  it('rejects missing assets, invalid timing, untrusted config fields and overlapping keyframes', () => {
    const a = animationPresets[0]!.config;
    expect(requiredAnimationSlots(a)).toEqual([0]);
    expect(
      animationClipSchema.safeParse({
        id: 'a',
        startFrame: 0,
        endFrame: 150,
        mode: 'replace',
        config: a,
        assets: [],
      }).success,
    ).toBe(false);
    expect(
      animationClipSchema.safeParse({
        id: 'a',
        startFrame: 0,
        endFrame: 150,
        mode: 'replace',
        config: a,
        assets: ['approved'],
      }).success,
    ).toBe(true);
    expect(animationConfigSchema.safeParse({ ...a, code: 'alert(1)' }).success).toBe(false);
    expect(
      animationConfigSchema.safeParse({ ...a, layers: [{ ...a.layers[0], endFrame: 151 }] }).success,
    ).toBe(false);
  });
});

import {
  animationCatalog,
  rankAnimations,
  validateGeneratedAnimation,
  animationResearchBriefSchema,
} from './animation';
describe('research-first resolver', () => {
  it('ranks creator-saved configs alongside built-ins and rejects unavailable slots', () => {
    const c = {
      ...animationPresets[0]!.config,
      profile: { intent: 'introduce', category: 'Showcase', visualTags: ['technical', 'clean'] },
    };
    const brief = {
      intent: 'introduce',
      availableSlots: 1,
      visualTags: ['technical', 'clean'],
      palette: [c.background.color],
      durationFrames: 150,
    };
    const ranked = rankAnimations(
      brief,
      animationCatalog([{ id: '11111111-1111-4111-8111-111111111111', config: c }]),
    );
    expect(ranked[0]?.candidate.id).toBe('saved:11111111-1111-4111-8111-111111111111');
    expect(ranked[0]?.decision).toBe('reuse');
    expect(rankAnimations({ ...brief, availableSlots: 0 })).toEqual([]);
    expect(rankAnimations({ ...brief, requiredEffects: ['rotate'] })).toEqual([]);
  });
  it('rejects malformed research and unsupported generated copy', () => {
    expect(animationResearchBriefSchema.safeParse({ intent: 'hook', availableSlots: 7 }).success).toBe(false);
    const c = animationPresets[0]!.config;
    expect(() =>
      validateGeneratedAnimation(c, { intent: 'introduce', availableSlots: 1, approvedText: [] }),
    ).toThrow('approved research copy');
    expect(
      validateGeneratedAnimation(c, {
        intent: 'introduce',
        availableSlots: 1,
        approvedText: c.layers.filter((l) => l.kind === 'text').map((l) => l.text),
      }).profile?.intent,
    ).toBe('introduce');
  });
});
