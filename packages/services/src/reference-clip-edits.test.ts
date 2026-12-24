import { describe, expect, it } from 'vitest';
import { applyReferenceClipRevisions, referenceClipInput } from './reference-clip-edits';
import type { resolvePlanForm } from './production-plan';

describe('reference clip revisions', () => {
  it('retains prior clip prompts and images when applying later edits', () => {
    const image = (id: string) => ({ fileId: id, uploadName: null, uploadWorkerId: null, shared: false });
    const form = {
      segments: [
        { prompt: 'first', images: [image('a')] },
        { prompt: 'second', images: [image('b')] },
        { prompt: 'third', images: [image('c')] },
      ],
    } as unknown as ReturnType<typeof resolvePlanForm>;
    const updated = applyReferenceClipRevisions(form, [
      { index: 1, prompt: 'second latest', imageFileId: null },
      { index: 1, prompt: 'second earlier', imageFileId: 'new-b' },
      { index: 0, prompt: 'first revised', imageFileId: null },
    ]);
    expect(updated.segments.map((s) => s.prompt)).toEqual(['first revised', 'second latest', 'third']);
    expect(updated.segments.map((s) => s.images[0]?.fileId)).toEqual(['a', 'new-b', 'c']);
  });
  it('requires explicit confirmation and rejects invalid segment indexes', () => {
    expect(referenceClipInput.safeParse({ index: 0, prompt: 'test' }).success).toBe(false);
    expect(referenceClipInput.safeParse({ index: 8, prompt: 'test', confirm: true }).success).toBe(false);
  });
});
