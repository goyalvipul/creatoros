'use client';

import { useEffect, useMemo, useState } from 'react';
import { Button, Card, CardTitle, Dialog, Input, Notice } from '@/components/ui';
import { VideoThumb } from '@/components/video-thumb';
import { SocialThumbnailStudio } from '@/components/social-thumbnail-studio';
import { post, refresh, useApi } from '@/lib/api';

type SocialRow = {
  itemId: string;
  fileInstanceId: string;
  fileName: string;
  accountId: string;
  platform: string;
  handle: string;
  title: string | null;
  caption: string | null;
  hashtags: string[];
  privacy: string | null;
  contentForm: string | null;
  playlistIds: string[];
  aiUse: string | null;
  uploadState: string;
};
type DriveStatus = {
  configured: boolean;
  folderUrl: string | null;
  job: { id: string; status: string; total: number; completed: number; error?: string | null } | null;
};

function tomorrowByZone(zone: string, afterDays: number) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (key: string) => Number(parts.find((part) => part.type === key)?.value ?? 0);
  const date = new Date(Date.UTC(get('year'), get('month') - 1, get('day') + afterDays));
  return date.toISOString().slice(0, 10) + 'T10:00';
}

const keyOf = (r: SocialRow) => `${r.itemId}:${r.accountId}`;
const canPrepare = (r: SocialRow) =>
  ['DRAFT', 'FAILED'].includes(r.uploadState) && !!(r.title?.trim() || r.caption?.trim());

export function ProjectDriveWorkflow({
  projectId,
  tz,
  variantIds = [],
}: {
  projectId: string;
  tz?: string;
  variantIds?: string[];
}) {
  const zone = tz || 'America/Vancouver';
  const seo = useApi<{
    files: { fileId: string; fileName: string }[];
    accounts: { accountId: string; platform: string }[];
    tasks: {
      requestId: string;
      fileId: string;
      state: string;
      errorCode: string | null;
      progress: string | null;
      audio: string | null;
    }[];
  }>(`/projects/${projectId}/seo`, { refreshInterval: 3000 });
  const [seoFile, setSeoFile] = useState('');
  const [seoBusy, setSeoBusy] = useState(false);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const selectedSeoFile = seo.data?.files.some((f) => f.fileId === seoFile)
    ? seoFile
    : seo.data?.files[0]?.fileId || '';
  const selectedTask = seo.data?.tasks.find((t) => t.fileId === selectedSeoFile);
  const seoRunning =
    !!selectedTask &&
    ['QUEUED', 'DISPATCHED', 'DELIVERED', 'CLAIMED', 'RUNNING'].includes(selectedTask.state);
  useEffect(() => {
    if (selectedTask?.state === 'COMPLETED')
      void refresh(`/projects/${projectId}`, '/publishing/matrix', '/variants');
  }, [selectedTask?.requestId, selectedTask?.state, projectId]);
  async function generateSeo() {
    setSeoBusy(true);
    setError('');
    setNotice('');
    try {
      await post(`/projects/${projectId}/seo`, { fileId: selectedSeoFile, requestId: crypto.randomUUID() });
      await seo.mutate();
      setNotice('SEO queued. Review publishing drafts when complete.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'SEO could not start.');
    } finally {
      setSeoBusy(false);
    }
  }
  const drive = useApi<DriveStatus>(`/projects/${projectId}/drive`);
  const drafts = useApi<SocialRow[]>(`/projects/${projectId}/social-drafts`);
  const assets = useApi<{ itemId: string; fileInstanceId: string; fileName: string }[]>(
    `/projects/${projectId}/drive/assets`,
  );
  const [selection, setSelection] = useState<string[]>([]);
  const [busy, setBusy] = useState<'sync' | 'prefill' | 'connect' | 'schedule' | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [prefillResult, setPrefillResult] = useState<{
    imported: number;
    skipped: number;
    coversImported?: number;
    existingCoversPreserved?: number;
    errors: string[];
  } | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [selectedTargets, setSelectedTargets] = useState<string[]>([]);
  const [metadataBusy, setMetadataBusy] = useState(false);
  const [coverFor, setCoverFor] = useState<SocialRow | null>(null);
  const [savedCovers, setSavedCovers] = useState<string[]>([]);
  const items = useMemo(() => assets.data ?? [], [assets.data]);
  const scheduledRows = (drafts.data ?? []).filter(canPrepare);
  const readyVideos = items.filter((video) => scheduledRows.some((row) => row.itemId === video.itemId));
  const running = drive.data?.job?.status === 'QUEUED' || drive.data?.job?.status === 'RUNNING';

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void refresh(`/projects/${projectId}/drive`), 2500);
    return () => clearInterval(timer);
  }, [projectId, running]);

  async function connect() {
    setBusy('connect');
    setError('');
    try {
      const result = await post<{ status: string; authorizeUrl?: string | null }>(
        '/integrations/google/oauth/start',
        {},
      );
      if (!result.authorizeUrl)
        throw new Error('Google OAuth is not configured. Check GOOGLE_CLIENT_ID and GOOGLE_REDIRECT_URI.');
      window.location.assign(result.authorizeUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Drive connection could not start.');
      setBusy(null);
    }
  }

  async function sync() {
    setBusy('sync');
    setError('');
    setNotice('');
    try {
      await post(`/projects/${projectId}/drive/sync`, { itemIds: selection });
      await refresh(`/projects/${projectId}/drive`);
      setNotice('Drive Sync queued. Uploads continue on the server until finished.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Drive Sync did not start.');
    } finally {
      setBusy(null);
    }
  }

  async function uploadJsonFiles(input: FileList | null) {
    if (!input?.length) return;
    setMetadataBusy(true);
    setError('');
    setNotice('');
    try {
      if (input.length > 40) throw new Error('Upload no more than 40 metadata JSON files at once.');
      const files = await Promise.all(
        Array.from(input).map(async (file) => {
          if (file.size > 100_000) throw new Error(`${file.name} is too large.`);
          return { name: file.name, data: JSON.parse(await file.text()) };
        }),
      );
      const result = await post<{ uploaded: number }>(`/projects/${projectId}/drive/metadata`, { files });
      setNotice(
        `Saved ${result.uploaded} analyzed JSON files into the Drive project folder. Press Prefill socials to import.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload the JSON analysis.');
    } finally {
      setMetadataBusy(false);
    }
  }

  async function prefill() {
    setBusy('prefill');
    setError('');
    setNotice('');
    setPrefillResult(null);
    try {
      const result = await post<{
        imported: number;
        skipped: number;
        coversImported?: number;
        existingCoversPreserved?: number;
        errors: string[];
      }>(`/projects/${projectId}/drive/prefill`, {});
      await refresh(
        `/projects/${projectId}/social-drafts`,
        '/publishing/matrix',
        ...variantIds.map((id) => `/variants/${id}/publish`),
      );
      setPrefillResult(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Social prefill failed.');
    } finally {
      setBusy(null);
    }
  }

  async function schedule() {
    setBusy('schedule');
    setError('');
    setNotice('');
    const chosen = scheduledRows.filter((row) => selectedTargets.includes(keyOf(row)));
    if (!chosen.length) {
      setError('Select at least one prepared social post.');
      setBusy(null);
      return;
    }
    let count = 0;
    const problems: string[] = [];
    for (const row of chosen) {
      const idx = readyVideos.findIndex((video) => video.itemId === row.itemId);
      const plannedLocal = dates[row.itemId] ?? tomorrowByZone(zone, idx + 1);
      try {
        await post('/publishing/schedule', {
          itemId: row.itemId,
          socialAccountId: row.accountId,
          requestId: crypto.randomUUID(),
          title: row.title,
          caption: row.caption,
          hashtags: row.hashtags,
          privacy: row.privacy || (row.platform === 'youtube' ? 'PRIVATE' : null),
          contentForm: row.contentForm,
          playlistIds: row.playlistIds ?? [],
          aiUse: row.aiUse,
          plannedLocal,
          timezone: zone,
        });
        count++;
      } catch (e) {
        problems.push(
          `${row.fileName} / ${row.platform}: ${e instanceof Error ? e.message : 'Scheduling failed'}`,
        );
      }
    }
    await refresh(`/projects/${projectId}/social-drafts`, '/publishing/matrix');
    setNotice(`${count} post(s) scheduled. No videos were published immediately.`);
    if (problems.length) setError(problems.slice(0, 8).join(' | '));
    setBusy(null);
    if (!problems.length) setScheduleOpen(false);
  }

  return (
    <Card>
      <CardTitle>Generate SEO</CardTitle>
      <div className="mb-3 space-y-2">
        <p className="text-sm text-muted">
          Analyze a linked video with ChatGPT and fill missing metadata for this creator's connected socials.
          Nothing is scheduled or published.
        </p>
        <label className="block text-sm">
          Video
          <select
            className="block w-full rounded border border-border bg-transparent p-2"
            value={selectedSeoFile}
            onChange={(e) => setSeoFile(e.target.value)}
          >
            {!seo.data?.files.length && <option value="">No available videos</option>}
            {seo.data?.files.map((f) => (
              <option key={f.fileId} value={f.fileId}>
                {f.fileName}
              </option>
            ))}
          </select>
        </label>
        <Button
          variant="primary"
          busy={seoBusy}
          disabled={!selectedSeoFile || !seo.data?.accounts.length || seoRunning}
          onClick={() => void generateSeo()}
        >
          {seoRunning
            ? 'SEO running…'
            : selectedTask?.state === 'FAILED' ||
                selectedTask?.state === 'TIMED_OUT' ||
                selectedTask?.state === 'BLOCKED'
              ? 'Retry SEO'
              : 'Generate SEO'}
        </Button>
        <p className="text-sm text-muted">{seo.data?.accounts.length ?? 0} connected social accounts</p>
        {seo.error && <p className="text-sm text-bad">{seo.error.message}</p>}
        {seo.data?.tasks.map((t) => (
          <div key={t.requestId} className="rounded border border-border p-2 text-sm" role="status">
            <p className="break-all">
              {seo.data?.files.find((f) => f.fileId === t.fileId)?.fileName ?? t.fileId}: {t.state}
            </p>
            {t.errorCode && <p className="text-bad">{t.errorCode}</p>}
            {t.progress && <p className="break-words">{t.progress}</p>}
            {t.audio && <p className="text-muted">Audio: {t.audio.replaceAll('_', ' ').toLowerCase()}</p>}
          </div>
        ))}
      </div>
      <Button onClick={() => setLegacyOpen((v) => !v)}>
        {legacyOpen ? 'Hide legacy Drive tools' : 'Legacy Drive tools'}
      </Button>
      {legacyOpen && (
        <div className="mt-3">
          <p className="mb-3 text-sm text-muted">
            Select the videos to export. Nothing selected means every linked video. Drive Sync preserves a
            project folder and creates one editable JSON template per video and social account; ChatGPT can
            analyze the files and populate those templates.
          </p>
          {!drive.data?.configured ? (
            <div className="mb-3 space-y-2">
              <Notice tone="warn">
                Kemokem needs a separate Google Drive authorization. It requests access only to files it
                creates or that you explicitly grant to it.
              </Notice>
              <Button busy={busy === 'connect'} onClick={() => void connect()}>
                Connect Drive
              </Button>
            </div>
          ) : null}
          {items.length ? (
            <div className="mb-3 flex flex-wrap gap-2">
              {items.map((item) => (
                <label
                  key={item.itemId}
                  className="flex max-w-64 items-center gap-2 rounded border border-border p-2 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={selection.includes(item.itemId)}
                    onChange={(e) =>
                      setSelection((current) =>
                        e.target.checked
                          ? [...current, item.itemId]
                          : current.filter((id) => id !== item.itemId),
                      )
                    }
                    disabled={Boolean(running)}
                  />
                  <span className="truncate" title={item.fileName}>
                    {item.fileName}
                  </span>
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted">Link videos to this project before syncing.</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              busy={busy === 'sync' || Boolean(running)}
              disabled={!drive.data?.configured || items.length === 0 || Boolean(running)}
              onClick={() => void sync()}
            >
              {running
                ? `Processing ${drive.data?.job?.completed ?? 0}/${drive.data?.job?.total ?? 0}`
                : 'Drive Sync'}
            </Button>
            <label
              className={`cursor-pointer rounded-md border border-border px-3 py-2 text-sm ${drive.data?.job?.status !== 'COMPLETE' || metadataBusy ? 'opacity-50' : ''}`}
            >
              {metadataBusy ? 'Uploading JSON…' : 'Upload analysis JSON'}
              <input
                type="file"
                multiple
                accept=".json,application/json"
                className="sr-only"
                disabled={drive.data?.job?.status !== 'COMPLETE' || metadataBusy}
                onChange={(e) => {
                  const files = e.target.files;
                  void uploadJsonFiles(files);
                  e.target.value = '';
                }}
              />
            </label>
            <Button
              busy={busy === 'prefill'}
              disabled={drive.data?.job?.status !== 'COMPLETE' || Boolean(running)}
              onClick={() => void prefill()}
            >
              Prefill socials
            </Button>

            {drive.data?.folderUrl ? (
              <a
                href={drive.data.folderUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-accent underline"
              >
                Open Drive folder
              </a>
            ) : null}
          </div>
          {drive.data?.job?.status === 'FAILED' ? (
            <p className="mt-2 text-sm text-bad">{drive.data.job.error}</p>
          ) : null}

          {prefillResult
            ? (() => {
                const protectedSkips = prefillResult.errors.filter((message) =>
                  /already (?:PUBLISHED|SCHEDULED|QUEUED|UPLOADING|UNCERTAIN)/i.test(message),
                );
                const otherFailures = prefillResult.errors.filter(
                  (message) => !/already (?:PUBLISHED|SCHEDULED|QUEUED|UPLOADING|UNCERTAIN)/i.test(message),
                );
                const unexplainedSkips = Math.max(0, prefillResult.skipped - prefillResult.errors.length);
                const successful = prefillResult.imported > 0 && otherFailures.length === 0;
                return (
                  <div
                    className="mt-3 space-y-2 rounded-lg border border-border p-3"
                    role="status"
                    aria-live="polite"
                  >
                    <p className="text-sm font-semibold">
                      Prefill results —{' '}
                      {successful
                        ? 'Completed with protected skips'
                        : otherFailures.length
                          ? 'Needs attention'
                          : 'Completed'}
                    </p>
                    <ul className="space-y-1 text-sm">
                      <li className="font-medium text-green-700 dark:text-green-400">
                        ✓ {prefillResult.imported} drafts imported successfully
                      </li>
                      <li className="font-medium text-amber-700 dark:text-amber-400">
                        ⚠ {prefillResult.skipped} drafts skipped ({protectedSkips.length} protected existing
                        posts)
                      </li>
                      <li className="font-medium text-green-700 dark:text-green-400">
                        ✓ {prefillResult.coversImported ?? 0} custom social thumbnails imported
                      </li>
                      {(prefillResult.existingCoversPreserved ?? 0) > 0 ? (
                        <li className="font-medium text-amber-700 dark:text-amber-400">
                          ⚠ {prefillResult.existingCoversPreserved} existing custom thumbnails preserved
                        </li>
                      ) : null}
                      <li
                        className={
                          otherFailures.length
                            ? 'font-medium text-red-700 dark:text-red-400'
                            : 'font-medium text-green-700 dark:text-green-400'
                        }
                      >
                        {otherFailures.length ? '✕' : '✓'} {otherFailures.length} import errors
                      </li>
                    </ul>
                    {prefillResult.imported ? (
                      <p className="text-xs text-muted">
                        Open this project's Publishing tab to review the imported fields. Nothing has been
                        published by this action.
                      </p>
                    ) : null}
                    {protectedSkips.length ? (
                      <details className="text-xs text-amber-700 dark:text-amber-400">
                        <summary className="cursor-pointer font-semibold">
                          Protected drafts ({protectedSkips.length}) — not overwritten
                        </summary>
                        <ul className="mt-2 list-inside list-disc space-y-1">
                          {protectedSkips.map((message, index) => (
                            <li key={index} className="break-all">
                              {message}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                    {unexplainedSkips ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        {unexplainedSkips} incomplete templates were skipped (for example, ready=false).
                      </p>
                    ) : null}
                    {otherFailures.length ? (
                      <details open className="text-xs text-red-700 dark:text-red-400">
                        <summary className="cursor-pointer font-semibold">
                          Import errors ({otherFailures.length})
                        </summary>
                        <ul className="mt-2 list-inside list-disc space-y-1">
                          {otherFailures.map((message, index) => (
                            <li key={index} className="break-all">
                              {message}
                            </li>
                          ))}
                        </ul>
                      </details>
                    ) : null}
                  </div>
                );
              })()
            : null}
        </div>
      )}
      <div className="mt-3">
        <Button disabled={!scheduledRows.length} onClick={() => setScheduleOpen(true)}>
          Schedule videos
        </Button>
      </div>
      {notice ? <p className="mt-2 text-sm text-muted">{notice}</p> : null}
      {error ? <p className="mt-2 text-sm text-bad">{error}</p> : null}
      <Dialog
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        title="Review and schedule videos"
        wide
      >
        <div className="space-y-4 p-4">
          <p className="text-sm text-muted">
            Defaults: first video tomorrow, next video the following day, and so on at 10:00 AM ({zone}).
            Every social account for the same video shares its date; uncheck any account you do not want to
            schedule. Scheduling is final only when you press Confirm schedule.
          </p>
          {readyVideos.map((video, idx) => {
            const options = scheduledRows.filter((row) => row.itemId === video.itemId);
            if (!options.length) return null;
            return (
              <div
                key={video.itemId}
                className="grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-[115px_1fr]"
              >
                <VideoThumb fileId={video.fileInstanceId} online interactive={false} className="w-full" />
                <div className="min-w-0 space-y-2">
                  <p className="truncate text-sm font-semibold" title={video.fileName}>
                    {video.fileName}
                  </p>
                  <label className="block text-xs text-muted">
                    Scheduled date and time
                    <Input
                      type="datetime-local"
                      value={dates[video.itemId] ?? tomorrowByZone(zone, idx + 1)}
                      onChange={(e) => setDates((d) => ({ ...d, [video.itemId]: e.target.value }))}
                    />
                  </label>
                  <div className="flex flex-wrap gap-3">
                    {options.map((row) => (
                      <div
                        key={keyOf(row)}
                        className="flex items-center gap-2 rounded-md border border-border p-1.5"
                      >
                        <label className="flex items-center gap-1 text-xs">
                          <input
                            type="checkbox"
                            checked={selectedTargets.includes(keyOf(row))}
                            onChange={(e) =>
                              setSelectedTargets((old) =>
                                e.target.checked
                                  ? [...old, keyOf(row)]
                                  : old.filter((key) => key !== keyOf(row)),
                              )
                            }
                          />
                          {row.platform} · {row.handle}
                        </label>
                        <Button size="sm" type="button" onClick={() => setCoverFor(row)}>
                          {savedCovers.includes(keyOf(row)) ? 'Edit cover ✓' : 'Design cover'}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
          {error ? <p className="text-sm text-bad">{error}</p> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <Button onClick={() => setScheduleOpen(false)} disabled={busy === 'schedule'}>
              Cancel
            </Button>
            <Button variant="primary" busy={busy === 'schedule'} onClick={() => void schedule()}>
              Confirm schedule
            </Button>
          </div>
        </div>
      </Dialog>
      {coverFor && (
        <SocialThumbnailStudio
          projectId={projectId}
          itemId={coverFor.itemId}
          accountId={coverFor.accountId}
          fileId={coverFor.fileInstanceId}
          fileName={coverFor.fileName}
          title={coverFor.title || ''}
          platform={coverFor.platform}
          contentForm={coverFor.contentForm ?? undefined}
          onClose={() => setCoverFor(null)}
          onSaved={() => {
            setSavedCovers((items) => [...new Set([...items, keyOf(coverFor)])]);
            setCoverFor(null);
            setNotice(
              'Custom social thumbnail saved. It will be used where that platform supports an uploaded cover.',
            );
          }}
        />
      )}
    </Card>
  );
}
