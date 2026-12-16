import { describe, expect, it, vi } from 'vitest';
import { animationPresets } from '@creatoros/domain/animation';
import { designAnimationConfiguration } from './ai';
import type { Ctx } from './types';

const config = animationPresets[0]!.config;
const brief = {
  intent: 'introduce',
  availableSlots: 1,
  researchSummary: 'Independently researched product facts.',
  creativeDirection: 'Minimal product presentation.',
  approvedText: config.layers.flatMap((l) => (l.kind === 'text' ? [l.text] : [])),
};
function mockContext() {
  const values = vi.fn().mockResolvedValue(undefined);
  const settings = {
    enabled: true,
    geminiEnabled: true,
    metadataModel: 'gemini-2.5-flash',
    timeoutSec: 30,
    dailyPromptLimit: 10,
    monthlyPromptLimit: 100,
  };
  const db = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [settings] }) }) }),
    execute: vi.fn().mockResolvedValue({ rows: [{ n: 0 }] }),
    insert: () => ({ values }),
  };
  return {
    ctx: {
      db,
      orgId: '11111111-1111-4111-8111-111111111111',
      env: { processEnv: { GEMINI_API_KEY: 'test-only' } },
    } as unknown as Ctx,
    values,
  };
}
const reply = (payload: unknown) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] }));
describe('animation research generation', () => {
  it('requires explicit consent before sending research', async () => {
    const { ctx } = mockContext();
    const provider = vi.fn<typeof fetch>();
    await expect(
      designAnimationConfiguration(ctx, { brief, acceptBillable: false }, provider),
    ).rejects.toThrow('Confirm');
    expect(provider).not.toHaveBeenCalled();
  });
  it('repairs an invalid response once, records both attempts and returns validated configuration', async () => {
    const { ctx, values } = mockContext();
    const provider = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({ code: 'not declarative' }))
      .mockResolvedValueOnce(reply(config));
    const result = await designAnimationConfiguration(ctx, { brief, acceptBillable: true }, provider);
    expect(result.attempts).toBe(2);
    expect(result.config.profile?.intent).toBe('introduce');
    expect(provider).toHaveBeenCalledTimes(2);
    expect(values.mock.calls.map(([v]) => v.status)).toEqual(['FAILED', 'COMPLETED']);
    expect(String(provider.mock.calls[1]?.[1]?.body)).toContain('validationFeedback');
  });
});
