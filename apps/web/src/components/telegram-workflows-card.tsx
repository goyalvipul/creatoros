'use client';
import { useState } from 'react';
import Image from 'next/image';
import {
  ActionButton,
  Async,
  Badge,
  Button,
  Card,
  CardTitle,
  Field,
  Input,
  Notice,
  Select,
} from '@/components/ui';
import { patch, post, refresh, useApi } from '@/lib/api';

type Status = {
  state: string;
  botName: string | null;
  workflows: { id: string; name: string; revision: number }[];
  triggers: {
    id: string;
    workflowId: string;
    revision: number;
    command: string;
    mediaKind: string;
    enabled: boolean;
    rightsConfirmed: boolean;
    analysisOnly: boolean;
  }[];
  inputs: {
    id: string;
    command: string;
    mediaKind: string;
    state: string;
    detail: string;
    runId: string | null;
    sourceFileId: string | null;
    analysisOnly: boolean;
  }[];
};
const path = '/integrations/telegram';
export function TelegramWorkflowsCard() {
  const response = useApi<Status>(path);
  const [pair, setPair] = useState<{ botName: string; command: string } | null>(null);
  const [command, setCommand] = useState('');
  const [workflowId, setWorkflowId] = useState('');
  const [mediaKind, setMediaKind] = useState<'VIDEO' | 'TEXT' | 'IMAGE' | 'AUDIO'>('VIDEO');
  const [rights, setRights] = useState(false);
  const [analysisOnly, setAnalysisOnly] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const clearForm = () => {
    setEditingId(null);
    setCommand('');
    setWorkflowId('');
    setMediaKind('VIDEO');
    setRights(false);
    setAnalysisOnly(false);
  };
  const beginEdit = (trigger: Status['triggers'][number]) => {
    setEditingId(trigger.id);
    setCommand(trigger.command);
    setWorkflowId(trigger.workflowId);
    setMediaKind(trigger.mediaKind as 'VIDEO' | 'TEXT' | 'IMAGE' | 'AUDIO');
    setRights(trigger.rightsConfirmed);
    setAnalysisOnly(trigger.analysisOnly);
  };
  return (
    <Card>
      <CardTitle>Telegram workflows</CardTitle>
      <Async res={response}>
        {(data) => (
          <div className="grid gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge>{data.state}</Badge>
              {data.botName && <span>@{data.botName}</span>}
            </div>
            {data.state === 'NOT_CONFIGURED' ? (
              <Notice tone="info" title="Server configuration required">
                Set KEMOKEM_TELEGRAM_BOT_TOKEN in the server environment. Stop any other poller using this bot
                before pairing. No token is entered in this page.
              </Notice>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    onAction={async () => {
                      setPair(await post(path + '/pair', {}));
                      refresh(path);
                    }}
                  >
                    Start pairing
                  </ActionButton>
                  <ActionButton
                    onAction={async () => {
                      await post(path + '/disconnect', {});
                      setPair(null);
                      refresh(path);
                    }}
                  >
                    Disconnect
                  </ActionButton>
                  <Button onClick={() => refresh(path)}>Refresh status</Button>
                </div>
                {pair && (
                  <Notice tone="info" title="Pair your private chat">
                    Open @{pair.botName} and send this one-time command within 10 minutes:
                    <div className="mt-2 break-all font-mono">{pair.command}</div>
                  </Notice>
                )}
              </>
            )}
            <div className="grid gap-2 border-t pt-3">
              <h3 className="font-semibold">Workflow trigger</h3>
              <p className="text-sm text-muted">
                For MP4 video triggers, send the exact text command first. The bot will ask for the video in a
                separate message. A video with the command as its caption also works.
              </p>
              <Field label="Exact Telegram message or caption">
                <Input
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder="Describe your workflow command"
                  maxLength={200}
                />
              </Field>
              <Field label="Workflow">
                <Select value={workflowId} onChange={(e) => setWorkflowId(e.target.value)}>
                  <option value="">Choose a saved workflow</option>
                  {data.workflows.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · revision {w.revision}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Input">
                <Select
                  value={mediaKind}
                  onChange={(e) => {
                    setMediaKind(e.target.value as 'TEXT' | 'VIDEO');
                    setRights(false);
                    setAnalysisOnly(false);
                  }}
                >
                  <option value="VIDEO">MP4 video</option>
                  <option value="TEXT">Text message</option>
                  <option value="IMAGE">Image — index only</option>
                  <option value="AUDIO">Audio — index only</option>
                </Select>
              </Field>
              {mediaKind === 'VIDEO' && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={analysisOnly}
                    onChange={(e) => setAnalysisOnly(e.target.checked)}
                  />
                  Analyze only. Do not start a creative workflow.
                </label>
              )}
              {mediaKind === 'VIDEO' && analysisOnly && <ReferenceStorageStatus />}
              {mediaKind !== 'TEXT' && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />I
                  will submit only reference media I have permission to use. Sending the exact caption
                  authorizes the selected processing mode.
                </label>
              )}
              {editingId && <p className="text-sm text-accent">Editing this Telegram trigger.</p>}
              <div className="flex flex-wrap gap-2">
                <ActionButton
                  disabled={!workflowId || !command.trim() || (mediaKind !== 'TEXT' && !rights)}
                  confirm={
                    editingId
                      ? 'Update this Telegram trigger with the selected workflow and input mode?'
                      : 'Enable this exact command with the selected processing mode?'
                  }
                  onAction={async () => {
                    const payload = {
                      workflowId,
                      command,
                      mediaKind,
                      rightsConfirmed: rights,
                      analysisOnly: mediaKind === 'VIDEO' && analysisOnly,
                      enabled: true,
                    };
                    if (editingId) await patch(path + '/triggers/' + editingId, payload);
                    else await post(path + '/triggers', payload);
                    clearForm();
                    refresh(path);
                  }}
                >
                  {editingId ? 'Update trigger' : 'Enable exact trigger'}
                </ActionButton>
                {editingId && <Button onClick={clearForm}>Cancel edit</Button>}
              </div>
            </div>
            <div className="grid gap-2 border-t pt-3">
              <h3 className="font-semibold">Enabled commands</h3>
              {data.triggers.length === 0 ? (
                <p className="text-sm text-muted">No commands configured.</p>
              ) : (
                data.triggers.map((t) => (
                  <div className="flex flex-wrap items-center justify-between gap-2" key={t.id}>
                    <div className="min-w-0 break-words">
                      <p>{t.command}</p>
                      <p className="text-xs text-muted">
                        {t.mediaKind} · revision {t.revision}
                        {t.analysisOnly ? ' · analysis only' : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => beginEdit(t)}>
                        Edit
                      </Button>
                      <ActionButton
                        size="sm"
                        variant="danger"
                        confirm="Delete this Telegram trigger?"
                        onAction={async () => {
                          await post(path + '/triggers/' + t.id + '/remove', {});
                          if (editingId === t.id) clearForm();
                          refresh(path);
                        }}
                      >
                        Delete
                      </ActionButton>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Async>
    </Card>
  );
}

type AnalysisPage = {
  duration: number;
  width: number;
  height: number;
  frameCount: number;
  pageCount: number;
  candidateCuts: number[];
  motion: { second: number; change: number }[];
  poseStatus: string;
  personAnalysis: null | {
    sourceSha256: string;
    status: 'NO_PERSON' | 'SINGLE_PERSON' | 'MULTIPLE_PEOPLE';
    trackingVersion: number | null;
    sceneCuts: number[];
    tracks: {
      trackId: string;
      shotIndex: number;
      start: number;
      end: number;
      observations: number;
      meanConfidence: number;
    }[];
    sections: { start: number; end: number; maxPeople: number }[];
    observations: {
      second: number;
      box: [number, number, number, number];
      confidence: number;
      trackId?: string;
    }[];
  };
  subjectApproval: null | {
    status: 'APPROVED';
    mode: string;
    selectedTrackIds: string[];
    approvedAt: string;
  };
  page: {
    start: number;
    end: number;
    fps: number;
    sheets: string[];
    detail: string;
    pose?: { second: number; leftKnee: number | null; rightKnee: number | null }[];
  };
};
export function AnalysisReview({ id }: { id: string }) {
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<Record<number, string>>({});
  const response = useApi<AnalysisPage>(path + '/analysis/' + id + '/' + page, { keepPreviousData: false });
  return (
    <Async res={response}>
      {(data) => (
        <div className="grid gap-2 pt-2">
          <p className="text-sm">
            {data.duration.toFixed(1)}s · {data.width} × {data.height} · {data.frameCount} frames
          </p>
          <p className="text-sm">
            Page {page + 1} of {data.pageCount} · {data.page.start.toFixed(1)}–{data.page.end.toFixed(1)}s ·{' '}
            {data.page.fps} fps
          </p>
          <p className="text-xs text-muted">
            Pose evidence {data.poseStatus}. Candidate cuts are provisional. Tiles run left to right, then top
            to bottom.
          </p>
          {data.personAnalysis && (
            <section className="space-y-2 rounded-xl border border-border bg-panel p-3">
              <h4 className="text-sm font-semibold">P3 · Approve reference performer</h4>
              <p className="text-xs text-muted">
                Detector result: {data.personAnalysis.status.replaceAll('_', ' ').toLowerCase()}. Track IDs
                are valid only within each shot; they do not prove the same identity across cuts.
              </p>
              {data.subjectApproval ? (
                <Notice tone="info" title="Reference selection approved">
                  {data.subjectApproval.mode === 'MOTION_ONLY'
                    ? 'Motion-only reference selected.'
                    : 'Selected tracks: ' + data.subjectApproval.selectedTrackIds.join(', ')}{' '}
                  This approval stores selection evidence and starts the selective SAM2 mask stage.
                </Notice>
              ) : ![1, 2].includes(data.personAnalysis.trackingVersion ?? 0) ? (
                <Notice tone="warn" title="Person association unavailable">
                  Reanalyze with the P2 tracker enabled before subject approval.
                </Notice>
              ) : data.personAnalysis.status === 'NO_PERSON' ? (
                <ActionButton
                  confirm="Approve a motion-only reference with no detected people? This does not start generation."
                  onAction={async () => {
                    await post(path + '/analysis/' + id + '/subject-approval', {
                      mode: 'MOTION_ONLY',
                      selectedTrackIds: [],
                    });
                    refresh(path + '/analysis/' + id + '/' + page);
                  }}
                >
                  Approve motion-only reference
                </ActionButton>
              ) : (
                <>
                  <p className="text-xs text-muted">
                    Select one tracked performer in every occupied shot. Uncertain matches must be reviewed
                    manually.
                  </p>
                  {[...new Set(data.personAnalysis.tracks.map((t) => t.shotIndex))]
                    .sort((a, b) => a - b)
                    .map((shot) => {
                      const tracks = data.personAnalysis!.tracks.filter((t) => t.shotIndex === shot);
                      return (
                        <Field key={shot} label={'Shot ' + (shot + 1) + ' · select person'}>
                          <Select
                            value={selection[shot] ?? ''}
                            onChange={(event) =>
                              setSelection((prev) => ({ ...prev, [shot]: event.target.value }))
                            }
                          >
                            <option value="">Choose the person to replace</option>
                            {tracks.map((track) => (
                              <option key={track.trackId} value={track.trackId}>
                                {track.trackId} · {track.start.toFixed(1)}–{track.end.toFixed(1)}s ·
                                {track.observations} samples
                              </option>
                            ))}
                          </Select>
                        </Field>
                      );
                    })}
                  <ActionButton
                    disabled={[...new Set(data.personAnalysis.tracks.map((t) => t.shotIndex))].some(
                      (shot) => !selection[shot],
                    )}
                    confirm="Save the selected performer for each shot? This approval does not start generation."
                    onAction={async () => {
                      const shots = [...new Set(data.personAnalysis!.tracks.map((t) => t.shotIndex))].sort(
                        (a, b) => a - b,
                      );
                      await post(path + '/analysis/' + id + '/subject-approval', {
                        mode: 'SELECTED_PERSONS',
                        selectedTrackIds: shots.map((shot) => selection[shot]),
                      });
                      refresh(path + '/analysis/' + id + '/' + page);
                    }}
                  >
                    Approve selected performers
                  </ActionButton>
                </>
              )}
            </section>
          )}
          {data.candidateCuts.length > 0 && (
            <p className="text-xs">Candidate cuts: {data.candidateCuts.join(', ')}s</p>
          )}
          {data.page.sheets.map((sheet, i) => (
            <Image
              key={i}
              unoptimized
              src={'data:image/jpeg;base64,' + sheet}
              width={1200}
              height={720}
              alt={'Reference contact sheet ' + (i + 1)}
              className="h-auto w-full"
            />
          ))}
          <details>
            <summary className="cursor-pointer text-sm">Detailed frame and motion evidence</summary>
            <div className="relative">
              <Image
                unoptimized
                src={'data:image/jpeg;base64,' + data.page.detail}
                width={960}
                height={720}
                alt="Reference frame at page midpoint with detected performer tracks"
                className="h-auto w-full"
              />
              {data.personAnalysis?.observations
                .filter(
                  (item) =>
                    item.trackId && Math.abs(item.second - (data.page.start + data.page.end) / 2) <= 0.6,
                )
                .filter(
                  (item, _, items) =>
                    item.second ===
                    items.reduce(
                      (best, other) =>
                        Math.abs(other.second - (data.page.start + data.page.end) / 2) <
                        Math.abs(best - (data.page.start + data.page.end) / 2)
                          ? other.second
                          : best,
                      items[0]?.second ?? 0,
                    ),
                )
                .map((item) => (
                  <button
                    key={item.trackId}
                    type="button"
                    disabled={!!data.subjectApproval}
                    aria-label={'Choose ' + item.trackId + ' for replacement'}
                    title={item.trackId + ' · confidence ' + Math.round(item.confidence * 100) + '%'}
                    className="absolute border-2 border-yellow-300 bg-yellow-300/10 text-left text-[10px] text-yellow-50"
                    style={{
                      left: item.box[0] * 100 + '%',
                      top: item.box[1] * 100 + '%',
                      width: (item.box[2] - item.box[0]) * 100 + '%',
                      height: (item.box[3] - item.box[1]) * 100 + '%',
                    }}
                    onClick={() => {
                      const track = data.personAnalysis?.tracks.find((t) => t.trackId === item.trackId);
                      if (track)
                        setSelection((previous) => ({ ...previous, [track.shotIndex]: track.trackId }));
                    }}
                  >
                    <span className="bg-black/70 px-1">{item.trackId}</span>
                  </button>
                ))}
            </div>
            <p className="text-xs">Mean luminance change per second</p>
            {data.motion.map((t) => (
              <p className="text-xs" key={t.second}>
                {t.second}s · {t.change}
              </p>
            ))}
            {data.page.pose
              ?.filter((_, i) => i % 4 === 0)
              .map((t) => (
                <p className="text-xs" key={t.second}>
                  {t.second}s · knee angles {t.leftKnee ?? '—'}° / {t.rightKnee ?? '—'}°
                </p>
              ))}
          </details>
          <div className="flex gap-2">
            <Button disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <Button disabled={page + 1 >= data.pageCount} onClick={() => setPage((p) => p + 1)}>
              Next
            </Button>
          </div>
        </div>
      )}
    </Async>
  );
}

function ReferenceStorageStatus() {
  const response = useApi<{ ready: boolean; detail: string }>(path + '/reference-storage');
  return (
    <Async res={response}>
      {(data) => (
        <Notice tone="info" title={data.ready ? 'Storage configured' : 'Storage setup required'}>
          {data.detail}
        </Notice>
      )}
    </Async>
  );
}
