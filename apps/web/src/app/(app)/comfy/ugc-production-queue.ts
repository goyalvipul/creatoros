import type { StoryboardStatus } from './ugc-storyboard-ui';

type Request = { campaignId: string; mode?: string; shotId?: string; status: string };
type Run = Request & { queue?: Request[] };

export type ShotProductionState = {
  status: StoryboardStatus;
  message: string;
};

export function shotProductionState(
  run: Run | null | undefined,
  campaignId: string,
  shotId: string,
  providerStatus?: string,
  submitting = false,
): ShotProductionState | undefined {
  if (submitting)
    return { status: { label: 'Submitting…', tone: 'active' }, message: 'Sending generation request…' };
  if (!run || !['QUEUED', 'RUNNING'].includes(run.status)) return;
  const matches = (request: Request) =>
    request.campaignId === campaignId && request.mode === 'shot' && request.shotId === shotId;
  const positions = (run.queue ?? []).flatMap((request, index) =>
    matches(request) && request.status === 'QUEUED' ? [index + 1] : [],
  );
  const joined = positions.map((n) => '#' + n).join(', ');
  const waiting =
    positions.length > 0
      ? 'Waiting in production queue at ' +
        (positions.length === 1 ? 'position ' : 'positions ') +
        joined +
        '.'
      : '';
  if (matches(run)) {
    const rendering = providerStatus === 'RUNNING';
    return {
      status: {
        label:
          (rendering ? 'Rendering' : 'Generation scheduled') +
          (positions.length ? ' · ' + positions.length + ' queued' : ''),
        tone: rendering ? 'active' : 'queued',
      },
      message: 'Generation is scheduled for this shot.' + (waiting ? ' ' + waiting : ''),
    };
  }
  if (positions.length)
    return {
      status: { label: 'Queued · ' + joined, tone: 'queued' },
      message: waiting + ' Starts automatically after earlier requests.',
    };
}
