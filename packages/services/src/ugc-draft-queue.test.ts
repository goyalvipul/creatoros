import { describe, expect, it } from 'vitest';
import { mergeUgcDraft } from './ugc-workspace';

describe('UGC background draft merge', () => {
  const base = [
    {
      id: 'C',
      shots: [
        { id: 'S01', prompt: 'old', job: 'prior' },
        { id: 'S02', prompt: 'untouched' },
      ],
    },
  ];
  it('merges an edit from a stale browser without replacing the worker receipt', () => {
    const next = [{ ...base[0]!, shots: [{ ...base[0]!.shots[0]!, prompt: 'new' }, base[0]!.shots[1]!] }];
    const live = [{ ...base[0]!, shots: [{ ...base[0]!.shots[0]!, job: 'admitted' }, base[0]!.shots[1]!] }];
    expect(mergeUgcDraft(base, next, live)).toEqual([
      { ...base[0]!, shots: [{ id: 'S01', prompt: 'new', job: 'admitted' }, base[0]!.shots[1]!] },
    ]);
  });
  it('preserves a newer draft while merging the frozen worker result', () => {
    const next = [{ ...base[0]!, shots: [{ ...base[0]!.shots[0]!, job: 'admitted' }, base[0]!.shots[1]!] }];
    const live = [{ ...base[0]!, shots: [{ ...base[0]!.shots[0]!, prompt: 'new' }, base[0]!.shots[1]!] }];
    expect(mergeUgcDraft(base, next, live, true)).toEqual([
      { ...base[0]!, shots: [{ id: 'S01', prompt: 'new', job: 'admitted' }, base[0]!.shots[1]!] },
    ]);
  });
  it('rejects concurrent edits to the same draft field rather than silently overwriting', () => {
    expect(() => mergeUgcDraft({ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' })).toThrow(/changed/);
  });
});
