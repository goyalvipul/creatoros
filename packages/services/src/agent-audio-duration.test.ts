import { describe, expect, it, vi } from 'vitest';
import type { AgentConfig } from './agent-studio-contract';
import type { Ctx } from './types';
import { verifyCreatorAudio } from './agent-studio';

const config = { brandId: 'brand', durationSec: 13.067 } as AgentConfig;
const selected = { audioFileId: 'audio', audioStartSec: 0 };
function ctx(rows: { duration: number | null }[]) {
  return { orgId: 'org', db: { execute: vi.fn(async () => ({ rows })) } } as unknown as Ctx;
}
describe('H3 audio admission', () => {
  it('allows indexed audio with absent metadata or a short duration for padding', async () => {
    await expect(
      verifyCreatorAudio(ctx([{ duration: null }]), config, selected, undefined, true),
    ).resolves.toBeUndefined();
    await expect(
      verifyCreatorAudio(ctx([{ duration: 1000 }]), config, selected, undefined, true),
    ).resolves.toBeUndefined();
  });
  it('still rejects a missing or inaccessible file and keeps non-H3 duration checks', async () => {
    await expect(verifyCreatorAudio(ctx([]), config, selected, undefined, true)).rejects.toThrow();
    await expect(verifyCreatorAudio(ctx([{ duration: 1000 }]), config, selected)).rejects.toThrow();
  });
});
