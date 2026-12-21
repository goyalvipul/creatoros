import { describe, expect, it } from 'vitest';
import { studioProjectChoices, type StudioProject } from './studio-projects';

const projects: StudioProject[] = [
  { id: 'draft', title: 'Draft', stage: 'DRAFT' },
  { id: 'progress', title: 'In progress', stage: 'IN_PROGRESS' },
  { id: 'ready', title: 'Ready', stage: 'READY' },
  { id: 'published', title: 'Published', stage: 'PUBLISHED' },
  { id: 'archive', title: 'Archived', stage: 'ARCHIVED' },
];

describe('Studio project choices', () => {
  it('offers only draft and in-progress projects', () => {
    expect(studioProjectChoices(projects).map((p) => p.id)).toEqual(['draft', 'progress']);
  });

  it('keeps a new optimistic draft until it is returned, but never resurrects a finished project', () => {
    const created: StudioProject = { id: 'new', title: 'New', stage: 'DRAFT' };
    expect(studioProjectChoices(projects, [created]).map((p) => p.id)).toEqual(['new', 'draft', 'progress']);
    expect(
      studioProjectChoices([...projects, { ...created, stage: 'ARCHIVED' }], [created]).map((p) => p.id),
    ).toEqual(['draft', 'progress']);
    expect(
      studioProjectChoices([...projects, created], [created]).filter((p) => p.id === 'new'),
    ).toHaveLength(1);
  });
});
