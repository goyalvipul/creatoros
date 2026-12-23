'use client';
import { useState } from 'react';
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
import { post, refresh, useApi } from '@/lib/api';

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
  }[];
  inputs: {
    id: string;
    command: string;
    mediaKind: string;
    state: string;
    detail: string;
    runId: string | null;
    sourceFileId: string | null;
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
                  }}
                >
                  <option value="VIDEO">MP4 video</option>
                  <option value="TEXT">Text message</option>
                  <option value="IMAGE">Image — index only</option>
                  <option value="AUDIO">Audio — index only</option>
                </Select>
              </Field>
              {mediaKind !== 'TEXT' && (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={rights} onChange={(e) => setRights(e.target.checked)} />I
                  will submit only reference media I have permission to use. Sending the exact caption
                  authorizes this saved workflow within its existing limits.
                </label>
              )}
              <ActionButton
                disabled={!workflowId || !command.trim() || (mediaKind !== 'TEXT' && !rights)}
                confirm="Enable this exact command to start the selected saved workflow under its existing limits?"
                onAction={async () => {
                  await post(path + '/triggers', {
                    workflowId,
                    command,
                    mediaKind,
                    rightsConfirmed: rights,
                    enabled: true,
                  });
                  setCommand('');
                  refresh(path);
                }}
              >
                Enable exact trigger
              </ActionButton>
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
                      </p>
                    </div>
                    <ActionButton
                      onAction={async () => {
                        await post(path + '/triggers/' + t.id + '/remove', {});
                        refresh(path);
                      }}
                    >
                      Remove
                    </ActionButton>
                  </div>
                ))
              )}
            </div>
            <div className="grid gap-2 border-t pt-3">
              <h3 className="font-semibold">Recent requests</h3>
              {data.inputs.length === 0 ? (
                <p className="text-sm text-muted">No Telegram requests yet.</p>
              ) : (
                data.inputs.map((i) => (
                  <div key={i.id} className="rounded-lg border border-line p-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge>{i.state}</Badge>
                      <span className="text-sm break-all">{i.command}</span>
                    </div>
                    <p className="text-sm text-muted">{i.detail}</p>
                    {i.runId && <p className="text-xs break-all">Run: {i.runId}</p>}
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
