'use client';

import { Plus } from 'lucide-react';
import { useState } from 'react';
import {
  ActionButton,
  Async,
  Badge,
  Button,
  Card,
  CardTitle,
  EmptyState,
  Field,
  FormDialog,
  Input,
  KV,
  Notice,
  PageHeader,
  Select,
  StateBadge,
  Table,
  Tabs,
  Td,
  useToast,
} from '@/components/ui';
import { del, patch, post, refresh, useApi } from '@/lib/api';
import { ago, bytes, copy, title as titleCase, when } from '@/lib/format';
import { useRoots } from '@/lib/options';

export default function StoragePage() {
  const [tab, setTab] = useState<'devices' | 'folders' | 'runs'>('devices');
  return (
    <>
      <PageHeader
        title="Storage & Devices"
        subtitle="The PCs that hold your media and the folders being indexed. Indexing is read-only."
      />
      <Tabs
        tabs={[
          { id: 'devices', label: 'Devices' },
          { id: 'folders', label: 'Folders' },
          { id: 'runs', label: 'Scan history' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'devices' && <Devices />}
      {tab === 'folders' && <Folders />}
      {tab === 'runs' && <Runs />}
    </>
  );
}

function scannerRestartPending(device: any) {
  const r = device.load?._scannerRestart;
  return r?.state === 'PENDING' && Date.parse(r.expiresAt) > Date.now();
}

function ScannerConnectivity({ device: d }: { device: any }) {
  const info = d.load?._scannerConnectivity;
  const restart = d.load?._scannerRestart;
  const fresh = info?.checkedAt && Date.now() - Date.parse(info.checkedAt) < 120_000;
  const reachable = d.state === 'ONLINE' && fresh && info.status === 'REACHABLE';
  const failed = d.state === 'ONLINE' && fresh && info.status === 'UNREACHABLE';
  const label =
    d.state !== 'ONLINE'
      ? 'Offline — last known result'
      : !fresh
        ? 'Not recently checked'
        : reachable
          ? 'Reachable'
          : failed
            ? 'Unreachable'
            : 'No supported endpoint';
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-sm font-medium">Media connectivity</span>
        <span className={failed ? 'text-xs text-warn' : 'text-xs text-muted'}>{label}</span>
      </div>
      <KV
        items={[
          [
            'Local listener',
            typeof d.load?.scannerListenerReady === 'boolean'
              ? d.load.scannerListenerReady
                ? 'Ready'
                : 'Recovering'
              : 'Agent update required for watchdog',
          ],
          ['Tailscale hint', d.tailscaleHint ?? 'Not reported'],
          ['Selected endpoint', reachable ? info.selectedEndpoint : '—'],
          ['Last health check', info?.checkedAt ? ago(info.checkedAt) : 'never'],
          ['Last successful check', info?.lastSuccessAt ? ago(info.lastSuccessAt) : 'never'],
        ]}
      />
      {Array.isArray(info?.endpoints) && info.endpoints.length > 0 && (
        <div className="space-y-1 text-xs">
          {info.endpoints.map((e: any) => (
            <div className="flex flex-wrap items-center justify-between gap-x-2" key={e.endpoint}>
              <span className="break-all text-muted">
                {e.kind} · {e.endpoint}
              </span>
              <span className={e.reachable === false ? 'text-warn' : 'text-muted'}>
                {e.reachable === null ? 'Not probed' : e.reachable ? `OK · ${e.latencyMs} ms` : 'Failed'}
              </span>
            </div>
          ))}
        </div>
      )}
      {restart?.state === 'PENDING' && (
        <p className="text-xs text-muted">
          {scannerRestartPending(d)
            ? 'Listener restart requested; waiting for the scanner and idle transfers.'
            : 'Restart request expired without confirmation. Check the scanner before retrying.'}
        </p>
      )}
      {restart?.state === 'SUCCEEDED' && (
        <p className="text-xs text-muted">
          Listener restarted {ago(restart.completedAt)}. Test the connection to verify server access.
        </p>
      )}
      <p className="text-xs text-muted">
        Health checks test the scanner HTTP endpoint, not signed access to an individual file.
      </p>
    </div>
  );
}

function Devices() {
  const devices = useApi<any[]>('/devices', { refreshInterval: 10_000 });
  const codes = useApi<any[]>('/pairing-codes');
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [rename, setRename] = useState<any>(null);
  const [name, setName] = useState('');
  const toast = useToast();
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const windowsCmd = code
    ? `.\\creatoros-agent-windows-amd64.exe pair --server ${origin} --code ${code.code}\n.\\creatoros-agent-windows-amd64.exe install`
    : '';
  const macCmd = code
    ? `chmod +x creatoros-agent-darwin-arm64\n./creatoros-agent-darwin-arm64 pair --server ${origin} --code ${code.code} --label "Mac"\n./creatoros-agent-darwin-arm64 run`
    : '';
  return (
    <div className="space-y-4">
      <Async
        res={devices}
        empty={
          <EmptyState title="No devices paired">
            Create a pairing code below and run the agent on the PC that holds your files.
          </EmptyState>
        }
      >
        {(rows) => (
          <ul className="grid gap-3 md:grid-cols-2">
            {rows.map((d) => (
              <li key={d.id}>
                <Card className="h-full">
                  <div className="flex items-start gap-2">
                    <h3 className="flex-1 font-medium">{d.displayName}</h3>
                    <StateBadge state={d.state} />
                  </div>
                  <div className="mt-2">
                    <KV
                      items={[
                        ['Host', `${d.hostname} (${d.os})`],
                        ['Hardware', d.hardwareLabel ?? '—'],
                        ['Agent', d.agentVersion ?? '—'],
                        ['Last heartbeat', d.lastSeenAt ? ago(d.lastSeenAt) : 'never'],
                        ['Folders', String(d.rootCount)],
                        ['Files', `${d.fileCount} (${bytes(d.totalBytes)})`],
                        ...(d.lastError ? [['Last error', d.lastError] as [string, string]] : []),
                      ]}
                    />
                  </div>
                  <ScannerConnectivity device={d} />
                  {d.state === 'OFFLINE' && (
                    <p className="mt-2 text-xs text-muted">
                      Offline devices are “temporarily unavailable”: their files are never reported missing
                      just because the PC is off.
                    </p>
                  )}
                  {d.state !== 'REVOKED' && (
                    <div className="mt-3 flex flex-wrap gap-2">
                      {d.state === 'ONLINE' && (
                        <>
                          <ActionButton
                            size="sm"
                            onAction={async () => {
                              await post(`/devices/${d.id}/connectivity`, {});
                              await refresh('/devices');
                            }}
                          >
                            Test connection
                          </ActionButton>
                          {typeof d.load?.scannerListenerReady === 'boolean' && (
                            <ActionButton
                              size="sm"
                              disabled={scannerRestartPending(d)}
                              confirm="Restart this scanner's media listener when active transfers finish? Scanning and other agents continue running."
                              success="Restart requested. Completion will appear after the scanner reports a healthy replacement listener."
                              onAction={async () => {
                                await post(`/devices/${d.id}/scanner-restart`, {});
                                await refresh('/devices');
                              }}
                            >
                              Restart scanner listener
                            </ActionButton>
                          )}
                        </>
                      )}
                      <Button
                        size="sm"
                        onClick={() => {
                          setName(d.displayName);
                          setRename(d);
                        }}
                      >
                        Rename
                      </Button>
                      <ActionButton
                        size="sm"
                        variant="danger"
                        confirm={`Revoke ${d.displayName}? The agent will stop syncing and must be paired again.`}
                        onAction={async () => {
                          await post(`/devices/${d.id}/revoke`, {});
                          await refresh('/devices', '/roots');
                        }}
                      >
                        Revoke
                      </ActionButton>
                    </div>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </Async>

      <Card>
        <CardTitle>Pair another computer</CardTitle>
        <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-muted">
          <li>
            Build it with <code className="rounded bg-panel2 px-1">pnpm agent:build</code>. That writes the
            Windows program and <code className="rounded bg-panel2 px-1">creatoros-agent-darwin-arm64</code>{' '}
            for an Apple silicon Mac.
          </li>
          <li>Create a one-time code here.</li>
          <li>
            On Windows, run the PowerShell commands as Administrator. On a Mac, run the Terminal commands and
            leave that window open.
          </li>
        </ol>
        <ActionButton
          variant="primary"
          onAction={async () => {
            setCode(await post('/pairing-codes', { label: 'Storage page' }));
            await codes.mutate();
          }}
        >
          Create pairing code
        </ActionButton>
        {code && (
          <div className="mt-3 space-y-2">
            <div className="font-mono text-2xl tracking-widest" aria-label="Pairing code">
              {code.code}
            </div>
            <p className="text-xs font-medium">Windows</p>
            <pre className="overflow-x-auto rounded-lg bg-panel2 p-3 text-xs">{windowsCmd}</pre>
            <Button
              size="sm"
              onClick={async () => {
                await copy(windowsCmd);
                toast.ok('Copied');
              }}
            >
              Copy Windows commands
            </Button>
            <p className="pt-2 text-xs font-medium">Mac</p>
            <pre className="overflow-x-auto rounded-lg bg-panel2 p-3 text-xs">{macCmd}</pre>
            <Button
              size="sm"
              onClick={async () => {
                await copy(macCmd);
                toast.ok('Copied');
              }}
            >
              Copy Mac commands
            </Button>
            <p className="text-xs text-muted">
              The Mac program does not install a Windows service. Leave{' '}
              <code className="rounded bg-panel2 px-1">run</code> open while you want those files available,
              then add the folder on the Folders tab.
            </p>
            <p className="text-xs text-muted">
              Valid once, expires {when(code.expiresAt)}. It will not be shown again.
            </p>
          </div>
        )}
      </Card>

      <FormDialog
        open={Boolean(rename)}
        onClose={() => setRename(null)}
        title="Rename device"
        onSubmit={async () => {
          await patch(`/devices/${rename.id}`, { displayName: name.trim() });
          await refresh('/devices');
        }}
      >
        <Field label="Name">
          <Input required autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </FormDialog>
    </div>
  );
}

function Folders() {
  const roots = useRoots(10_000);
  const devices = useApi<any[]>('/devices');
  const [adding, setAdding] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [f, setF] = useState({
    deviceId: '',
    label: '',
    displayPath: '',
    smbPath: '',
    mountPath: '',
    extensions: '',
    interval: '360',
    settle: '60',
    hashMode: 'all',
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  const usable = (devices.data ?? []).filter((d) => d.state !== 'REVOKED');
  return (
    <div className="space-y-4">
      <div className="flex">
        <Button
          variant="primary"
          className="ml-auto"
          onClick={() => {
            setF((s) => ({ ...s, deviceId: s.deviceId || usable[0]?.id || '' }));
            setAdding(true);
          }}
          disabled={usable.length === 0}
        >
          <Plus className="size-4" /> Add folder
        </Button>
      </div>
      {usable.length === 0 && <Notice tone="info">Pair a device first.</Notice>}
      <Async
        res={roots}
        empty={
          <EmptyState title="No folders yet">
            Add a folder such as <code>D:\Creator\Renders</code> on a paired PC.
          </EmptyState>
        }
      >
        {(rows) => (
          <Table head={['Folder', 'Device', 'State', 'Files', 'Size', 'Last full scan', '']}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td>
                  <div className="font-medium">{r.label}</div>
                  <div className="max-w-64 truncate text-xs text-muted" title={r.displayPath}>
                    {r.displayPath}
                  </div>
                </Td>
                <Td>{r.deviceName}</Td>
                <Td>
                  <StateBadge state={r.state} />
                  {r.stillWritingCount > 0 && <Badge tone="warn">{r.stillWritingCount} still writing</Badge>}
                </Td>
                <Td>
                  {r.fileCount}
                  {r.missingCount > 0 && <span className="ml-1 text-warn">({r.missingCount} missing?)</span>}
                </Td>
                <Td>{bytes(r.totalBytes)}</Td>
                <Td>{r.lastSuccessfulScanAt ? ago(r.lastSuccessfulScanAt) : 'not yet'}</Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {r.state !== 'RETIRED' && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setEditId(r.id);
                          setF({
                            deviceId: r.deviceId,
                            label: r.label ?? '',
                            displayPath: r.displayPath ?? '',
                            smbPath: r.smbPath ?? '',
                            mountPath: r.mountPath ?? '',
                            extensions: Array.isArray(r.extensions) ? r.extensions.join(', ') : '',
                            interval: String(r.scanIntervalMinutes ?? 360),
                            settle: String(r.settleSeconds ?? 60),
                            hashMode: r.hashMode ?? 'all',
                          });
                          setAdding(true);
                        }}
                      >
                        Edit
                      </Button>
                    )}
                    {r.state !== 'RETIRED' && r.state !== 'PAUSED' && (
                      <ActionButton
                        size="sm"
                        success="Scan requested. It starts on the next check from that computer, within a few seconds if it is on."
                        onAction={async () => {
                          await post(`/roots/${r.id}/scan`, {});
                          await refresh('/roots');
                        }}
                      >
                        Scan now
                      </ActionButton>
                    )}
                    {r.state === 'PAUSED' ? (
                      <ActionButton
                        size="sm"
                        onAction={async () => {
                          await post(`/roots/${r.id}/state`, { state: 'ACTIVE' });
                          await refresh('/roots');
                        }}
                      >
                        Resume
                      </ActionButton>
                    ) : (
                      r.state !== 'RETIRED' && (
                        <ActionButton
                          size="sm"
                          onAction={async () => {
                            await post(`/roots/${r.id}/state`, { state: 'PAUSED' });
                            await refresh('/roots');
                          }}
                        >
                          Pause
                        </ActionButton>
                      )
                    )}
                    {r.state !== 'RETIRED' && (
                      <ActionButton
                        size="sm"
                        variant="danger"
                        confirm="Retire this folder? Its files are kept in the catalogue but no longer scanned."
                        onAction={async () => {
                          await post(`/roots/${r.id}/state`, { state: 'RETIRED' });
                          await refresh('/roots');
                        }}
                      >
                        Retire
                      </ActionButton>
                    )}
                    {r.state === 'RETIRED' && (
                      <ActionButton
                        size="sm"
                        variant="danger"
                        confirm="Remove this retired folder from the list? Only Creator OS's records of it are deleted. The files on the machine are never touched. This cannot be undone."
                        onAction={async () => {
                          await del(`/roots/${r.id}`);
                          await refresh('/roots');
                        }}
                        success="Folder removed"
                      >
                        Remove
                      </ActionButton>
                    )}{' '}
                  </div>
                </Td>
              </tr>
            ))}
          </Table>
        )}
      </Async>
      <FormDialog
        open={adding}
        onClose={() => {
          setAdding(false);
          setEditId(null);
        }}
        wide
        title={editId ? 'Edit folder' : 'Add folder'}
        submitLabel={editId ? 'Save' : 'Add'}
        onSubmit={async () => {
          const body = {
            label: f.label.trim(),
            displayPath: f.displayPath.trim(),
            hashMode: f.hashMode,
            smbPath: f.smbPath.trim() || null,
            mountPath: f.mountPath.trim() || null,
            accessMethod: f.smbPath.trim() ? 'SMB' : 'LOCAL',
            extensions: f.extensions
              .split(',')
              .map((s) => s.trim().replace(/^\./, ''))
              .filter(Boolean),
            scanIntervalMinutes: Number(f.interval) || 360,
            settleSeconds: Number(f.settle) || 60,
          };
          if (editId) await patch(`/roots/${editId}`, body);
          else
            await post('/roots', {
              ...body,
              deviceId: f.deviceId,
              smbPath: body.smbPath ?? undefined,
              mountPath: body.mountPath ?? undefined,
            });
          setEditId(null);
          setF({ ...f, label: '', displayPath: '', smbPath: '', mountPath: '' });
          await refresh('/roots');
        }}
      >
        <Field label="Device">
          <Select required value={f.deviceId} onChange={set('deviceId')} disabled={Boolean(editId)}>
            {usable.map((d) => (
              <option key={d.id} value={d.id}>
                {d.displayName}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <Input required value={f.label} onChange={set('label')} />
          </Field>
          <Field label="Folder path on that PC">
            <Input
              required
              value={f.displayPath}
              onChange={set('displayPath')}
              placeholder="D:\Creator\Renders"
            />
          </Field>
          <Field label="Network (SMB) path" hint="Optional. Lets you copy a path that works from other PCs.">
            <Input value={f.smbPath} onChange={set('smbPath')} placeholder="\\PC-NAME\Renders" />
          </Field>
          <Field label="Server mount path" hint="Optional. For Linux/Docker hosts.">
            <Input value={f.mountPath} onChange={set('mountPath')} placeholder="/mnt/renders" />
          </Field>
          <Field label="Only these file types" hint="Comma separated, empty = all types.">
            <Input value={f.extensions} onChange={set('extensions')} placeholder="mp4, mov, wav, png" />
          </Field>
          <Field label="Fingerprinting">
            <Select value={f.hashMode} onChange={set('hashMode')}>
              <option value="all">All files</option>
              <option value="candidates">Likely duplicates only</option>
              <option value="off">Off</option>
            </Select>
          </Field>
          <Field label="Scan every (minutes)">
            <Input type="number" min={1} value={f.interval} onChange={set('interval')} />
          </Field>
          <Field
            label="Wait until file is idle (seconds)"
            hint="Prevents indexing files still being rendered."
          >
            <Input type="number" min={0} value={f.settle} onChange={set('settle')} />
          </Field>
        </div>
      </FormDialog>
    </div>
  );
}

function Runs() {
  const runs = useApi<any[]>('/scan-runs', { query: { limit: 50 }, refreshInterval: 15_000 });
  const roots = useRoots();
  const label = (id: string) => roots.data?.find((r) => r.id === id)?.label ?? id.slice(0, 8);
  return (
    <Async
      res={runs}
      empty={
        <EmptyState title="No scans yet">Scan results appear here after the agent's first pass.</EmptyState>
      }
    >
      {(rows) => (
        <Table head={['Started', 'Folder', 'Type', 'Result', 'Files seen', 'Complete?']}>
          {rows.map((r) => (
            <tr key={r.id}>
              <Td>{when(r.startedAt)}</Td>
              <Td>{label(r.rootId)}</Td>
              <Td>{titleCase(r.jobType)}</Td>
              <Td>
                <StateBadge state={r.status} />
              </Td>
              <Td>{r.filesSeen ?? r.stats?.filesSeen ?? '—'}</Td>
              <Td>{r.completeSuccess ? 'Yes' : 'No'}</Td>
            </tr>
          ))}
        </Table>
      )}
    </Async>
  );
}
