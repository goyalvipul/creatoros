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
            <Image
              unoptimized
              src={'data:image/jpeg;base64,' + data.page.detail}
              width={960}
              height={720}
              alt="Reference frame at page midpoint"
              className="h-auto w-full"
            />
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
