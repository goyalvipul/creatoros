import type { PROJECT_STAGE } from '@creatoros/domain';

export type StudioProject = { id: string; title: string; stage: (typeof PROJECT_STAGE)[number] };

/** Only unfinished production projects are eligible for new Studio generations. */
export function studioProjectChoices(
  listed: readonly StudioProject[],
  justCreated: readonly StudioProject[] = [],
) {
  // The server's latest stage overrides any optimistic creation record.
  return [
    ...justCreated.filter((item) => !listed.some((project) => project.id === item.id)),
    ...listed,
  ].filter((project) => project.stage === 'DRAFT' || project.stage === 'IN_PROGRESS');
}
