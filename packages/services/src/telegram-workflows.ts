import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sql, type Db } from '@creatoros/db';
import { z } from 'zod';
import { composedExecutor } from './composed-agent-workflows';
import { startAgentRun } from './agent-studio';
import { importReferenceVideo, importBinaryMedia } from './gateway-media';
import {
  planningSheets,
  prepareTelegramVideo,
  sourceManifestSchema,
  TELEGRAM_MAX_BYTES,
} from './telegram-reference';
import { analysisManifestSchema } from './telegram-video-analysis';
import { anonymizeTelegramH3Video } from './telegram-face-anonymization';
import { extractTelegramSourceAudio } from './telegram-source-audio';
import { runReferenceAnalysis, readRemoteReferencePage, referenceWorkerStatus } from './ugc-video-processing';
import { validateSubjectSelection } from './reference-person-tracking';
import { audit } from './audit';
import { readAgentFileBytes } from './agent-file';
import { AppError, badRequest, conflict, notFound, type Ctx, type ServiceEnv } from './types';

const rows = <T>(r: unknown) => (r as { rows: T[] }).rows;
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const execFileAsync = promisify(execFile);
const MAX_SOCIAL_VIDEO_BYTES = 300 * 1024 * 1024;

/** Only exact creator-replacement Telegram commands authorize a protected proxy. */
export function protectedCreatorFromCommand(command: string): 'ANANYA' | 'MEHAK' | null {
  if (command === 'create ananya video') return 'ANANYA';
  if (command === 'create mehak video') return 'MEHAK';
  return null;
}

const SOCIAL_VIDEO_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'web.facebook.com',
  'fb.watch',
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);

type SocialVideoPlatform = 'Instagram/Facebook' | 'YouTube';

const socialVideoPlatform = (url: URL): SocialVideoPlatform | null => {
  const host = url.hostname.toLowerCase();
  if (host === 'youtube.com' || host === 'www.youtube.com' || host === 'm.youtube.com' || host === 'youtu.be')
    return 'YouTube';
  if (SOCIAL_VIDEO_HOSTS.has(host)) return 'Instagram/Facebook';
  return null;
};

/** Parse one Instagram, Facebook or YouTube video link from a Telegram message. */
export function parseSocialVideoLink(text: string) {
  const matches = text.match(/https?:\/\/[^\s<>]+/gi) ?? [];
  if (matches.length !== 1) return { url: null, commandText: text };
  const candidate = matches[0]!.replace(/[),.!?;]+$/, '');
  try {
    const url = new URL(candidate);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || !SOCIAL_VIDEO_HOSTS.has(host)) return { url: null, commandText: text };
    return { url: url.toString(), commandText: text.replace(matches[0]!, ' ') };
  } catch {
    return { url: null, commandText: text };
  }
}
const tokenOf = (env: ServiceEnv) => {
  const token = env.processEnv.KEMOKEM_TELEGRAM_BOT_TOKEN;
  return token && /^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token) ? token : null;
};
export const normalizeTelegramCommand = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ');
const commandSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .transform(normalizeTelegramCommand)
  .refine((s) => !s.startsWith('/'));
export const telegramTriggerInput = z
  .object({
    workflowId: z.uuid(),
    command: commandSchema,
    mediaKind: z.enum(['TEXT', 'VIDEO', 'IMAGE', 'AUDIO']),
    rightsConfirmed: z.boolean(),
    analysisOnly: z.boolean().default(false),
    enabled: z.boolean(),
  })
  .strict()
  .refine(
    (p) => (p.mediaKind === 'TEXT' || p.rightsConfirmed) && (!p.analysisOnly || p.mediaKind === 'VIDEO'),
    'Confirm permission to use incoming reference media.',
  );

type Connection = {
  bot_key: string;
  org_id: string;
  owner_id: string;
  bot_name: string;
  chat_id: string | null;
  pairing_hash: string | null;
  pairing_expires_at: Date | null;
  next_offset: string;
  enabled: boolean;
};
type InputRow = {
  id: string;
  bot_key: string;
  org_id: string;
  owner_id: string;
  chat_id: string;
  command: string;
  media_kind: string;
  analysis_only: boolean;
  telegram_file_id: string | null;
  source_url: string | null;
  media_mime: string | null;
  workflow_id: string | null;
  workflow_revision: number | null;
  brand_id: string | null;
  state: string;
  source_file_id: string | null;
  source_image_id: string | null;
  run_id: string | null;
  detail: string;
  last_notice: string | null;
  acknowledged: boolean;
  manifest: unknown;
};
type Fetcher = typeof fetch;
const TELEGRAM_VIDEO_UPLOAD_BYTES = 50 * 1024 * 1024;

/** A run stage is part of the delivery key so repeated worker polls stay quiet. */
export function telegramRunNoticeKey(state: string, stage: number | null) {
  return stage === null ? state : `${state}:${stage}`;
}

export function telegramVideoDeliveryMode(fileId: string | null, size: number | null) {
  return fileId && size !== null && size > 0 && size <= TELEGRAM_VIDEO_UPLOAD_BYTES
    ? 'VIDEO'
    : 'PROJECT_LINK';
}

const ownerCtx = (db: Db, env: ServiceEnv, c: { org_id: string; owner_id: string }): Ctx => ({
  db,
  env,
  orgId: c.org_id,
  userId: c.owner_id,
  actor: { type: 'system' },
  now: () => new Date(),
});
async function activeOwner(db: Db, c: { org_id: string; owner_id: string }) {
  return (
    rows(
      await db.execute(
        sql`select 1 from organization_memberships m join users u on u.id=m.user_id where m.org_id=${c.org_id} and m.user_id=${c.owner_id} and m.role='OWNER' and m.status='ACTIVE' and u.status='ACTIVE'`,
      ),
    ).length > 0
  );
}
export async function telegramVideo(
  token: string,
  chatId: string,
  bytes: Uint8Array,
  caption: string,
  fetcher: Fetcher,
) {
  const form = new FormData();
  form.set('chat_id', chatId);
  form.set('caption', caption.slice(0, 900));
  const videoBytes = new Uint8Array(bytes.byteLength);
  videoBytes.set(bytes);
  form.set('video', new Blob([videoBytes.buffer], { type: 'video/mp4' }), 'workflow-output.mp4');
  try {
    const response = await fetcher('https://api.telegram.org/bot' + token + '/sendVideo', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60000),
      body: form,
    });
    if (!response.ok) throw new Error();
    const text = await response.text();
    if (text.length > 2_000_000 || !(JSON.parse(text) as { ok?: boolean }).ok) throw new Error();
  } catch {
    // A timeout may follow a successful upload. Never retry or send a second copy automatically.
    throw conflict(
      'Telegram video delivery failed or its result is uncertain. Open the project link in Runs.',
    );
  }
}

async function telegram(
  token: string,
  method: 'getMe' | 'getUpdates' | 'getFile' | 'sendMessage',
  payload: object,
  fetcher: Fetcher = fetch,
) {
  try {
    const response = await fetcher('https://api.telegram.org/bot' + token + '/' + method, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error();
    const text = await response.text();
    if (text.length > 2_000_000) throw new Error();
    const data = JSON.parse(text) as { ok?: boolean; result?: unknown };
    if (!data.ok) throw new Error();
    return data.result;
  } catch {
    throw conflict(
      'Telegram request failed. Check bot connection and ensure no other poller is using this bot.',
    );
  }
}
export async function telegramStatus(ctx: Ctx) {
  const token = tokenOf(ctx.env);
  const [c] = rows<Connection>(
    await ctx.db.execute(
      sql`select * from telegram_connections where org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
    ),
  );
  const connected = !!token && c?.bot_key === hash(token) && !!c.chat_id && c.enabled;
  return {
    state: !token
      ? 'NOT_CONFIGURED'
      : connected
        ? 'PAIRED'
        : c?.enabled && c.bot_key === hash(token)
          ? c.pairing_expires_at && new Date(c.pairing_expires_at) > new Date()
            ? 'PAIRING'
            : 'PAIRING_EXPIRED'
          : 'DISCONNECTED',
    botName: c?.bot_key === (token ? hash(token) : null) ? c.bot_name : null,
    workflows: rows(
      await ctx.db.execute(
        sql`select w.id,a.name,w.revision from composed_workflows w join agent_definitions a on a.id=w.executor_id and a.org_id=w.org_id and a.owner_id=w.owner_id where w.org_id=${ctx.orgId} and w.owner_id=${ctx.userId} and a.archived_at is null order by a.name`,
      ),
    ),
    triggers: rows(
      await ctx.db.execute(
        sql`select id,workflow_id as "workflowId",workflow_revision as revision,command,media_kind as "mediaKind",rights_confirmed as "rightsConfirmed",analysis_only as "analysisOnly",enabled from telegram_workflow_triggers where org_id=${ctx.orgId} and owner_id=${ctx.userId} order by command`,
      ),
    ),
    inputs: rows(
      await ctx.db.execute(
        sql`select id,command,media_kind as "mediaKind",state,detail,run_id as "runId",source_file_id as "sourceFileId",analysis_only as "analysisOnly",created_at as "createdAt" from telegram_workflow_inputs where org_id=${ctx.orgId} and owner_id=${ctx.userId} order by created_at desc limit 30`,
      ),
    ),
  };
}
export async function beginTelegramPairing(ctx: Ctx, fetcher: Fetcher = fetch) {
  const token = tokenOf(ctx.env);
  if (!token) throw conflict('Set KEMOKEM_TELEGRAM_BOT_TOKEN in the server .env first.');
  const me = z
    .object({ username: z.string().regex(/^[A-Za-z0-9_]{5,64}$/), is_bot: z.literal(true) })
    .parse(await telegram(token, 'getMe', {}, fetcher));
  const key = hash(token),
    code = randomBytes(16).toString('hex');
  await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select id from organizations where id=${ctx.orgId} for update`);
    const [prior] = rows<Connection>(
      await tx.execute(sql`select * from telegram_connections where bot_key=${key} for update`),
    );
    if (prior && (prior.org_id !== ctx.orgId || prior.owner_id !== ctx.userId))
      throw conflict('This bot is already assigned to another owner.');
    const [old] = rows<Connection>(
      await tx.execute(
        sql`select * from telegram_connections where org_id=${ctx.orgId} and owner_id=${ctx.userId} for update`,
      ),
    );
    if (old && old.bot_key !== key)
      await tx.execute(sql`delete from telegram_connections where bot_key=${old.bot_key}`);
    await tx.execute(sql`insert into telegram_connections(bot_key,org_id,owner_id,bot_name,pairing_hash,pairing_expires_at)
      values(${key},${ctx.orgId},${ctx.userId},${me.username},${hash(code)},now()+interval '10 minutes')
      on conflict(bot_key) do update set pairing_hash=excluded.pairing_hash,pairing_expires_at=excluded.pairing_expires_at,chat_id=null,enabled=true,updated_at=now()`);
  });
  await audit(ctx, 'telegram.pair.begin', { type: 'integration', id: 'telegram' });
  return { botName: me.username, command: '/pair ' + code, expiresInSeconds: 600 };
}
export async function disconnectTelegram(ctx: Ctx) {
  await ctx.db.execute(
    sql`update telegram_connections set enabled=false,chat_id=null,pairing_hash=null,pairing_expires_at=null where org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
  );
  return { state: 'DISCONNECTED' };
}
async function validateTelegramTrigger(ctx: Ctx, p: z.infer<typeof telegramTriggerInput>) {
  const w = await composedExecutor(ctx, p.workflowId);
  if (p.enabled && !p.analysisOnly && w.definition.config.research !== 'NONE')
    throw conflict('Telegram automatic triggers must not enable paid or external research.');
  if (
    p.mediaKind === 'VIDEO' &&
    !p.analysisOnly &&
    (!['H3_SHORT', 'LTX_SHORT'].includes(w.definition.config.workflow) ||
      w.definition.config.videosPerRun !== 1)
  )
    throw badRequest('Video references require one protected H3/LTX video per run.');
  return w;
}
export async function saveTelegramTrigger(ctx: Ctx, raw: z.input<typeof telegramTriggerInput>) {
  const p = telegramTriggerInput.parse(raw);
  const w = await validateTelegramTrigger(ctx, p);
  await ctx.db
    .execute(sql`insert into telegram_workflow_triggers(org_id,owner_id,workflow_id,workflow_revision,command,media_kind,rights_confirmed,enabled,analysis_only)
    values(${ctx.orgId},${ctx.userId},${w.id},${w.revision},${p.command},${p.mediaKind},${p.rightsConfirmed},${p.enabled},${p.analysisOnly})
    on conflict(org_id,owner_id,command) do update set workflow_id=excluded.workflow_id,workflow_revision=excluded.workflow_revision,media_kind=excluded.media_kind,rights_confirmed=excluded.rights_confirmed,enabled=excluded.enabled,analysis_only=excluded.analysis_only`);
  return { saved: true };
}
export async function updateTelegramTrigger(ctx: Ctx, id: string, raw: z.input<typeof telegramTriggerInput>) {
  const p = telegramTriggerInput.parse(raw);
  const w = await validateTelegramTrigger(ctx, p);
  const [current] = rows<{ id: string }>(
    await ctx.db.execute(
      sql`select id from telegram_workflow_triggers where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
    ),
  );
  if (!current) throw notFound('Telegram trigger');
  const [collision] = rows<{ id: string }>(
    await ctx.db.execute(
      sql`select id from telegram_workflow_triggers
          where id<>${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and command=${p.command}`,
    ),
  );
  if (collision) throw conflict('Another Telegram trigger already uses that command.');
  await ctx.db.execute(
    sql`update telegram_workflow_triggers
        set workflow_id=${w.id},workflow_revision=${w.revision},command=${p.command},
            media_kind=${p.mediaKind},rights_confirmed=${p.rightsConfirmed},
            enabled=${p.enabled},analysis_only=${p.analysisOnly}
        where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
  );
  return { updated: true };
}
export async function removeTelegramTrigger(ctx: Ctx, id: string) {
  await ctx.db.execute(
    sql`delete from telegram_workflow_triggers where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`,
  );
  return { removed: true };
}
const messageSchema = z.object({
  message_id: z.number().int().nonnegative(),
  date: z.number().int(),
  chat: z.object({ id: z.number().int().safe(), type: z.string() }),
  from: z.object({ id: z.number().int().safe(), is_bot: z.boolean() }),
  text: z.string().max(4096).optional(),
  caption: z.string().max(4096).optional(),
  video: z.object({ file_id: z.string().min(1).max(512), file_size: z.number().optional() }).optional(),
  document: z
    .object({
      file_id: z.string().min(1).max(512),
      mime_type: z.string().optional(),
      file_size: z.number().optional(),
    })
    .optional(),
  audio: z
    .object({
      file_id: z.string().min(1).max(512),
      mime_type: z.string().optional(),
      file_size: z.number().optional(),
    })
    .optional(),
  photo: z
    .array(z.object({ file_id: z.string().min(1).max(512), file_size: z.number().optional() }))
    .max(20)
    .optional(),
});
export function parseTelegramMessage(raw: unknown) {
  const result = messageSchema.safeParse(raw);
  if (!result.success) return null;
  const m = result.data;
  if (m.chat.type !== 'private' || m.from.is_bot || m.chat.id !== m.from.id) return null;
  const text = m.caption ?? m.text ?? '';
  const socialLink = parseSocialVideoLink(text);
  const attachment = m.video
    ? { ...m.video, mime_type: 'video/mp4' }
    : m.photo?.length
      ? { ...m.photo.at(-1)!, mime_type: 'image/jpeg' }
      : (m.audio ?? m.document);
  const mime = attachment?.mime_type;
  const kind =
    mime === 'video/mp4'
      ? 'VIDEO'
      : mime && ['image/jpeg', 'image/png', 'image/webp'].includes(mime)
        ? 'IMAGE'
        : mime && ['audio/mpeg', 'audio/wav', 'audio/flac'].includes(mime)
          ? 'AUDIO'
          : attachment
            ? 'UNSUPPORTED'
            : 'TEXT';
  return {
    chatId: String(m.chat.id),
    text,
    command: normalizeTelegramCommand(socialLink.commandText),
    mediaUrl: socialLink.url,
    kind,
    fileId: attachment?.file_id ?? null,
    mime: mime ?? null,
    oversize: (attachment?.file_size ?? 0) > TELEGRAM_MAX_BYTES,
    date: m.date,
  };
}
/** Only an empty-caption video may satisfy a pending video request. */
export function isPendingVideoReply(message: NonNullable<ReturnType<typeof parseTelegramMessage>>) {
  return message.kind === 'VIDEO' && message.command === '' && !!message.fileId;
}
export function socialVideoCookiesFile(
  platform: SocialVideoPlatform,
  processEnv: Record<string, string | undefined>,
) {
  const platformPath =
    platform === 'YouTube'
      ? processEnv.KEMOKEM_YTDLP_YOUTUBE_COOKIES_FILE
      : processEnv.KEMOKEM_YTDLP_META_COOKIES_FILE;
  return platformPath?.trim() || processEnv.KEMOKEM_YTDLP_COOKIES_FILE?.trim() || undefined;
}

export function socialVideoDownloaderArgs(url: string, outputPath: string, cookiesFile?: string) {
  const args = [
    '--ignore-config',
    '--no-playlist',
    '--no-progress',
    '--format',
    'best',
    '--merge-output-format',
    'mp4',
    '--remux-video',
    'mp4',
    '--max-filesize',
    '300M',
    '--socket-timeout',
    '20',
    '--retries',
    '2',
    '--fragment-retries',
    '2',
  ];
  const cookiePath = cookiesFile?.trim();
  if (cookiePath) args.push('--cookies', cookiePath);
  args.push('--output', outputPath, url);
  return args;
}

export async function downloadSocialVideo(
  url: string,
  outputPath: string,
  processEnv: Record<string, string | undefined> = {},
) {
  const parsed = new URL(url);
  const platform = parsed.protocol === 'https:' ? socialVideoPlatform(parsed) : null;
  if (!platform) throw badRequest('Send an Instagram, Facebook or YouTube video link.');
  await mkdir(dirname(outputPath), { recursive: true });
  await rm(outputPath, { force: true });
  try {
    await execFileAsync(
      'yt-dlp',
      socialVideoDownloaderArgs(url, outputPath, socialVideoCookiesFile(platform, processEnv)),
      { timeout: 300000, maxBuffer: 1_000_000, windowsHide: true },
    );
    const file = await stat(outputPath);
    if (file.size <= 0 || file.size > MAX_SOCIAL_VIDEO_BYTES) throw new Error('invalid video size');
    const bytes = await readFile(outputPath);
    await rm(outputPath, { force: true });
    return bytes;
  } catch (error) {
    await rm(outputPath, { force: true }).catch(() => {});
    const detail =
      error && typeof error === 'object'
        ? [
            'message' in error && typeof error.message === 'string' ? error.message : '',
            'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '',
          ].join(' ')
        : '';
    if (platform === 'YouTube' && /login_required|sign in to confirm your age|age-restricted/i.test(detail))
      throw conflict(
        'This YouTube video requires an authenticated yt-dlp session. Configure KEMOKEM_YTDLP_COOKIES_FILE with cookies from an account authorized to access it.',
      );
    throw conflict(
      `The ${platform} video could not be downloaded. Check that the post is public and try again.`,
    );
  }
}
export async function downloadTelegramVideo(token: string, fileId: string, fetcher: Fetcher = fetch) {
  const info = z
    .object({
      file_path: z
        .string()
        .regex(/^[A-Za-z0-9_./-]+$/)
        .max(512),
      file_size: z.number().max(TELEGRAM_MAX_BYTES).optional(),
    })
    .safeParse(await telegram(token, 'getFile', { file_id: fileId }, fetcher));
  if (
    !info.success ||
    info.data.file_path.startsWith('/') ||
    info.data.file_path.split('/').some((p) => p === '..' || p === '.' || !p)
  )
    throw badRequest('Telegram file cannot be downloaded safely.');
  try {
    const response = await fetcher('https://api.telegram.org/file/bot' + token + '/' + info.data.file_path, {
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > TELEGRAM_MAX_BYTES)
      throw new Error();
    const reader = response.body.getReader();
    let size = 0;
    const chunks: Buffer[] = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > TELEGRAM_MAX_BYTES) throw new Error();
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return Buffer.concat(chunks);
  } catch {
    throw conflict('Telegram video download failed or exceeds 20 MB.');
  }
}
async function poll(db: Db, env: ServiceEnv, token: string, fetcher: Fetcher) {
  const key = hash(token);
  return db.transaction(async (tx) => {
    const [c] = rows<Connection>(
      await tx.execute(
        sql`select * from telegram_connections where bot_key=${key} and enabled for update skip locked`,
      ),
    );
    if (!c || !(await activeOwner(tx, c))) return 0;
    const updates = z
      .array(z.object({ update_id: z.number().int().safe(), message: z.unknown().optional() }))
      .max(20)
      .parse(
        await telegram(
          token,
          'getUpdates',
          { offset: Number(c.next_offset), timeout: 0, limit: 20, allowed_updates: ['message'] },
          fetcher,
        ),
      );
    let offset = Number(c.next_offset);
    for (const u of updates.sort((a, b) => a.update_id - b.update_id)) {
      if (u.update_id < offset) continue;
      offset = u.update_id + 1;
      const m = parseTelegramMessage(u.message);
      if (!m) continue;
      if (!c.chat_id) {
        const match = /^\/pair ([a-f0-9]{32})$/.exec(m.text);
        if (
          match &&
          c.pairing_hash === hash(match[1]!) &&
          c.pairing_expires_at &&
          new Date(c.pairing_expires_at) > new Date()
        ) {
          await tx.execute(
            sql`update telegram_connections set chat_id=${m.chatId},pairing_hash=null,pairing_expires_at=null where bot_key=${key}`,
          );
          c.chat_id = m.chatId;
          await tx.execute(
            sql`insert into telegram_workflow_inputs(bot_key,org_id,owner_id,update_id,chat_id,command,media_kind,state,detail) values(${key},${c.org_id},${c.owner_id},${u.update_id},${m.chatId},'pair','TEXT','UNMATCHED','Paired securely. Send an enabled workflow command.') on conflict do nothing`,
          );
        }
        continue;
      }
      if (m.chatId !== c.chat_id || m.command.startsWith('/pair')) continue;
      type Route = {
        workflow_id: string;
        workflow_revision: number;
        brand_id: string;
        analysis_only: boolean;
      };
      let command = m.command;
      const kind = m.mediaUrl ? 'VIDEO' : m.kind;
      let prompt = '';
      if (m.kind === 'TEXT' && m.command === '/cancel') {
        const cancelled = rows(
          await tx.execute(sql`delete from telegram_pending_video_requests
          where bot_key=${key} and chat_id=${m.chatId} and org_id=${c.org_id} and owner_id=${c.owner_id} returning id`),
        );
        prompt = cancelled.length
          ? 'Pending video request cancelled.'
          : 'No pending video request to cancel.';
      }
      // A configured video command sent as text asks for its attachment.
      const [videoCommand] =
        m.kind === 'TEXT' && !m.mediaUrl && !prompt
          ? rows<Route>(
              await tx.execute(sql`
        select t.workflow_id,t.workflow_revision,a.brand_id,t.analysis_only
        from telegram_workflow_triggers t join composed_workflows w on w.id=t.workflow_id and w.org_id=t.org_id and w.owner_id=t.owner_id
        join agent_definitions a on a.id=w.executor_id
        where t.org_id=${c.org_id} and t.owner_id=${c.owner_id} and t.command=${m.command}
        and t.media_kind='VIDEO' and t.enabled and t.rights_confirmed and w.revision=t.workflow_revision and a.archived_at is null`),
            )
          : [];
      if (videoCommand) {
        await tx.execute(sql`insert into telegram_pending_video_requests(bot_key,chat_id,org_id,owner_id,command,workflow_id,workflow_revision,expires_at)
          values(${key},${m.chatId},${c.org_id},${c.owner_id},${m.command},${videoCommand.workflow_id},${videoCommand.workflow_revision},now()+interval '10 minutes')
          on conflict(bot_key,chat_id) do update set command=excluded.command,workflow_id=excluded.workflow_id,
          workflow_revision=excluded.workflow_revision,expires_at=excluded.expires_at`);
        prompt =
          'Send the reference MP4 or an Instagram/Facebook video link to start this workflow. This request expires in 10 minutes. Send /cancel to cancel.';
      }
      let pendingReply = false;
      if ((isPendingVideoReply(m) || (!!m.mediaUrl && m.command === '')) && !m.oversize) {
        const [pending] = rows<{ command: string }>(
          await tx.execute(sql`select command from telegram_pending_video_requests
          where bot_key=${key} and chat_id=${m.chatId} and org_id=${c.org_id} and owner_id=${c.owner_id}
          and expires_at>now() for update`),
        );
        if (pending) {
          command = pending.command;
          pendingReply = true;
        }
      }
      const [route] = prompt
        ? []
        : rows<Route>(
            await tx.execute(
              sql`select t.workflow_id,t.workflow_revision,t.analysis_only,a.brand_id from telegram_workflow_triggers t join composed_workflows w on w.id=t.workflow_id and w.org_id=t.org_id and w.owner_id=t.owner_id join agent_definitions a on a.id=w.executor_id
            where t.org_id=${c.org_id} and t.owner_id=${c.owner_id} and t.command=${command} and t.media_kind=${kind} and t.enabled and w.revision=t.workflow_revision and a.archived_at is null and (t.media_kind='TEXT' or t.rights_confirmed)`,
            ),
          );
      if (pendingReply && route) {
        // The request must still refer to the same saved workflow revision.
        const valid = rows(
          await tx.execute(sql`select id from telegram_pending_video_requests
          where bot_key=${key} and chat_id=${m.chatId} and workflow_id=${route.workflow_id} and workflow_revision=${route.workflow_revision}`),
        );
        if (!valid.length) prompt = 'The workflow changed. Send the command again.';
      } else if (pendingReply) {
        prompt = 'The workflow trigger changed or was disabled. Send the command again.';
      }
      const [count] = rows<{ n: number }>(
        await tx.execute(
          sql`select count(*)::int as n from telegram_workflow_inputs where org_id=${c.org_id} and owner_id=${c.owner_id} and state in ('QUEUED','PREPARING','STARTING')`,
        ),
      );
      const accepted = !prompt && !!route && !m.oversize && (count?.n ?? 0) < 10;
      if (pendingReply && (accepted || prompt)) {
        await tx.execute(
          sql`delete from telegram_pending_video_requests where bot_key=${key} and chat_id=${m.chatId}`,
        );
      }
      let statusDetail = prompt || 'No enabled exact-match workflow for this message or attachment.';
      if (m.command === '/status') {
        const recent = rows<{ state: string; detail: string }>(
          await tx.execute(
            sql`select coalesce(r.state,i.state) as state,i.detail from telegram_workflow_inputs i left join agent_runs r on r.id=i.run_id and r.org_id=i.org_id and r.owner_id=i.owner_id where i.org_id=${c.org_id} and i.owner_id=${c.owner_id} and i.workflow_id is not null order by i.created_at desc limit 5`,
          ),
        );
        statusDetail = recent.length
          ? recent.map((r) => r.state + ': ' + r.detail).join('\n')
          : 'No workflow requests yet.';
      }
      if (m.command === '/help') {
        const commands = rows<{ command: string; media_kind: string }>(
          await tx.execute(
            sql`select command,media_kind from telegram_workflow_triggers where org_id=${c.org_id} and owner_id=${c.owner_id} and enabled order by command limit 20`,
          ),
        );
        statusDetail = commands.length
          ? commands.map((c) => c.media_kind + ': ' + c.command).join('\n')
          : 'No enabled workflow commands. Configure Integrations → Telegram.';
      }
      // Keep only exact commands; never retain unrelated private chat contents.
      await tx.execute(sql`insert into telegram_workflow_inputs(bot_key,org_id,owner_id,update_id,chat_id,command,media_kind,telegram_file_id,source_url,media_mime,workflow_id,workflow_revision,brand_id,state,detail,analysis_only)
        values(${key},${c.org_id},${c.owner_id},${u.update_id},${m.chatId},${accepted ? command : ['/status', '/help'].includes(m.command) ? m.command : 'unmatched'},${kind},${accepted && !m.mediaUrl ? m.fileId : null},${accepted ? m.mediaUrl : null},${accepted ? (m.mediaUrl ? 'video/mp4' : m.mime) : null},${accepted ? route.workflow_id : null},${accepted ? route.workflow_revision : null},${accepted ? route.brand_id : null},${accepted ? 'QUEUED' : 'UNMATCHED'},${accepted ? (m.mediaUrl ? 'Social video link received; queued for download.' : 'Received; queued for local preparation.') : m.oversize ? 'Attachment exceeds Telegram’s 20 MB limit.' : route && (count?.n ?? 0) >= 10 ? 'Queue full. Try again later.' : statusDetail},${accepted ? route.analysis_only : false}) on conflict do nothing`);
    }
    await tx.execute(
      sql`update telegram_connections set next_offset=${offset},updated_at=now() where bot_key=${key}`,
    );
    return updates.length;
  });
}
function sheetFolder(env: ServiceEnv, id: string) {
  return join(env.attachmentsDir, 'telegram-reference', z.uuid().parse(id));
}
export async function telegramReferenceSheets(ctx: Ctx, id: string, compact = false) {
  const [input] = rows<InputRow>(
    await ctx.db.execute(
      sql`select * from telegram_workflow_inputs where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and state in ('READY','STARTING','STARTED')`,
    ),
  );
  if (!input || input.media_kind !== 'VIDEO') throw notFound('Reference input');
  const manifest = sourceManifestSchema.parse(input.manifest);
  const folder = sheetFolder(ctx.env, id),
    names = (await readdir(folder)).filter((n) => /^sheet-\d\d\.jpg$/.test(n)).sort();
  if (!names.length || names.length > 4) throw conflict('Reference contact sheets are unavailable.');
  if (
    names.some((name, i) => name !== 'sheet-0' + (i + 1) + '.jpg') ||
    manifest.duration > names.length * 15 + 0.25
  )
    throw conflict('Incomplete reference sheets.');
  const frames = await planningSheets(
    names.map((name) => join(folder, name)),
    manifest.duration,
    compact,
  );
  return {
    frames,
    source: {
      duration: manifest.duration,
      frameCount: manifest.frameCount,
      frameRate: 4,
      candidateCuts: manifest.candidateCuts,
      motion: manifest.motion.filter(
        (_, i) => i % Math.max(1, Math.ceil(manifest.motion.length / 240)) === 0,
      ),
      poseStatus: manifest.poseStatus,
      pose: manifest.pose?.filter((_, i) => i % 4 === 0),
    },
  };
}
async function prepare(db: Db, env: ServiceEnv, token: string, fetcher: Fetcher) {
  const input = await db.transaction(async (tx) => {
    const [c] = rows<Connection>(
      await tx.execute(
        sql`select * from telegram_connections where bot_key=${hash(token)} and enabled and chat_id is not null for update skip locked`,
      ),
    );
    if (!c) return;
    const busy = rows(
      await tx.execute(
        sql`select 1 from telegram_workflow_inputs where bot_key=${c.bot_key} and state='PREPARING' limit 1`,
      ),
    ).length;
    if (busy) return;
    return rows<InputRow>(
      await tx.execute(
        sql`update telegram_workflow_inputs set state='PREPARING',updated_at=now() where id=(select i.id from telegram_workflow_inputs i where i.state='QUEUED' and i.bot_key=${c.bot_key} and i.chat_id=${c.chat_id} and i.org_id=${c.org_id} and i.owner_id=${c.owner_id} order by i.created_at limit 1 for update skip locked) returning *`,
      ),
    )[0];
  });
  if (!input) return;
  const ctx = ownerCtx(db, env, input);
  const heartbeat = setInterval(() => {
    void db
      .execute(
        sql`update telegram_workflow_inputs set updated_at=now() where id=${input.id} and state='PREPARING'`,
      )
      .catch(() => {});
  }, 60000);
  heartbeat.unref();
  let stage = 'owner_context';
  let stageStartedAt = Date.now();
  const markStage = (next: string) => {
    console.info(
      JSON.stringify({
        event: 'telegram.reference_preparation.stage',
        requestId: input.id,
        workflowId: input.workflow_id,
        previousStage: stage,
        elapsedMs: Date.now() - stageStartedAt,
        stage: next,
        at: new Date().toISOString(),
      }),
    );
    stage = next;
    stageStartedAt = Date.now();
  };
  try {
    markStage('owner_authorization');
    if (!(await activeOwner(db, input))) throw conflict('Owner access revoked.');
    markStage('composed_workflow_lookup');
    const w = await composedExecutor(ctx, input.workflow_id!);
    markStage('trigger_authorization');
    const allowed = rows(
      await db.execute(
        sql`select 1 from telegram_workflow_triggers where org_id=${ctx.orgId} and owner_id=${ctx.userId} and workflow_id=${w.id} and workflow_revision=${w.revision} and command=${input.command} and media_kind=${input.media_kind} and analysis_only=${input.analysis_only} and enabled and (media_kind='TEXT' or rights_confirmed)`,
      ),
    ).length;
    if (!allowed) throw conflict('Trigger revoked.');
    if (w.revision !== input.workflow_revision)
      throw conflict('Workflow changed; re-enable the exact trigger revision.');
    if (input.media_kind === 'VIDEO') {
      markStage('storage_configuration');
      const rootSetting = input.analysis_only
        ? 'KEMOKEM_REFERENCE_STORAGE_ROOT_ID'
        : 'AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID';
      const parsedRoot = z.uuid().safeParse(env.processEnv[rootSetting]);
      if (!parsedRoot.success)
        throw conflict('Configure ' + rootSetting + ' with an indexed storage root UUID.');
      const rootId = parsedRoot.data;
      if (input.analysis_only) {
        markStage('scanner_storage_readiness');
        const storage = await referenceStorage(ctx);
        if (!storage.ready) throw conflict(storage.detail);
      }
      markStage('video_download');
      const bytes = input.source_url
        ? await downloadSocialVideo(
            input.source_url,
            join(sheetFolder(env, input.id), 'source.mp4'),
            env.processEnv,
          )
        : await downloadTelegramVideo(token, input.telegram_file_id!, fetcher);
      const python = env.processEnv.KEMOKEM_TELEGRAM_POSE_PYTHON,
        model = env.processEnv.KEMOKEM_TELEGRAM_POSE_MODEL;
      if (input.analysis_only) {
        markStage('reference_analysis');
        const manifest = await runReferenceAnalysis(ctx, rootId, input.id, bytes, {
          personDetection: env.processEnv.KEMOKEM_REFERENCE_PERSON_DETECTION === '1',
        });
        markStage('analysis_source_import');
        const imported = await importReferenceVideo(
          ctx,
          { rootId, brandId: input.brand_id!, fileName: 'telegram-reference.mp4', mime: 'video/mp4' },
          input.id,
          bytes,
          true,
        );
        markStage('analysis_receipt');
        await db.execute(
          sql`update telegram_workflow_inputs set state='READY',telegram_file_id=null,source_url=null,manifest=${JSON.stringify(manifest)}::jsonb,source_file_id=${imported.fileId},detail='Analysis complete. Review timestamped pages in Kemokem. No generation started.',updated_at=now() where id=${input.id}`,
        );
        markStage('completed');
        return;
      }
      markStage('frame_and_pose_analysis');
      const manifest = await prepareTelegramVideo(
        bytes,
        sheetFolder(env, input.id),
        python ? { python, model: model ?? '' } : undefined,
      );
      // Source material is never silently shortened to fit the current short-video workflow.
      markStage('duration_validation');
      if (manifest.duration > 30.1)
        throw conflict(
          'Reference is longer than the current 30-second production workflow. Long-video composition is not enabled.',
        );
      // Shared creator-replacement protection: explicitly enabled Ananya and
      // Mehak video triggers only. Never apply to unrelated source-faithful flows.
      // Analyze the original first; incomplete head masking fails closed.
      const protectedCreator = protectedCreatorFromCommand(input.command);
      const protectHead = !!protectedCreator && env.processEnv.KEMOKEM_H3_FACE_ANONYMIZATION !== '0';
      markStage('head_anonymization');
      const protectedMotion = protectHead ? await anonymizeTelegramH3Video(bytes) : null;
      // Extract ORIGINAL soundtrack (not generated H3 sound) only for protected
      // creator replacement. Input trigger already requires rights confirmation.
      markStage('source_audio_extraction');
      const sourceAudio = protectHead ? await extractTelegramSourceAudio(bytes, manifest.duration) : null;
      markStage('source_video_import');
      const imported = await importReferenceVideo(
        ctx,
        { rootId, brandId: input.brand_id!, fileName: 'telegram-reference.mp4', mime: 'video/mp4' },
        input.id,
        bytes,
      );
      markStage('protected_motion_import');
      const protectedMedia = protectedMotion
        ? await importReferenceVideo(
            ctx,
            {
              rootId,
              brandId: input.brand_id!,
              fileName: 'telegram-motion-anonymized.mp4',
              mime: 'video/mp4',
            },
            input.id,
            protectedMotion.video,
          )
        : null;
      markStage('source_audio_import');
      const importedAudio = sourceAudio
        ? await importBinaryMedia(
            ctx,
            { rootId, brandId: input.brand_id!, fileName: 'telegram-source-audio.mp3', mime: 'audio/mpeg' },
            input.id,
            'AUDIO',
            sourceAudio,
          )
        : null;
      markStage('style_image_import');
      const style = await importBinaryMedia(
        ctx,
        { rootId, brandId: input.brand_id!, fileName: 'telegram-style.jpg', mime: 'image/jpeg' },
        input.id,
        'IMAGE',
        await readFile(join(sheetFolder(env, input.id), 'style.jpg')),
      );
      markStage('manifest_assembly');
      const protectedManifest = {
        ...manifest,
        ...(importedAudio ? { sourceAudioFileId: importedAudio.fileId } : {}),
        ...(protectedMedia && protectedMotion
          ? {
              anonymizedMotion: {
                motionFileId: protectedMedia.fileId,
                creator: protectedCreator!,
                mode: protectedMotion.report.mode,
                coveragePercent: protectedMotion.report.coveragePercent,
                expressionTimeline: protectedMotion.report.expressionTimeline,
                sections: protectedMotion.report.sections,
                trackingGaps: protectedMotion.report.trackingGaps,
                motionOnlySpans: protectedMotion.report.motionOnlySpans,
              },
            }
          : {}),
      };
      markStage('production_receipt');
      await db.execute(
        sql`update telegram_workflow_inputs set state='READY',telegram_file_id=null,source_url=null,manifest=${JSON.stringify(protectedManifest)}::jsonb,source_file_id=${imported.fileId},source_image_id=${style.fileId},detail=${protectedMedia ? 'Creator head/hair expression proxy indexed; original video kept only for analysis.' : 'Reference indexed and frame analysis ready.'},updated_at=now() where id=${input.id}`,
      );
    } else if (input.media_kind === 'IMAGE' || input.media_kind === 'AUDIO') {
      markStage('attachment_storage_configuration');
      const rootId = z.uuid().parse(env.processEnv.AI_GATEWAY_CHATGPT_UPLOAD_ROOT_ID);
      markStage('attachment_download');
      const bytes = await downloadTelegramVideo(token, input.telegram_file_id!, fetcher);
      markStage('attachment_validation');
      const suffix: Record<string, string> = {
        'image/jpeg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'audio/mpeg': 'mp3',
        'audio/wav': 'wav',
        'audio/flac': 'flac',
      };
      if (!input.media_mime || !suffix[input.media_mime]) throw badRequest('Unsupported attachment type.');
      markStage('attachment_import');
      const imported = await importBinaryMedia(
        ctx,
        {
          rootId,
          brandId: input.brand_id!,
          fileName: 'telegram-reference.' + suffix[input.media_mime],
          mime: input.media_mime,
        },
        input.id,
        input.media_kind,
        bytes,
      );
      markStage('attachment_receipt');
      await db.execute(
        sql`update telegram_workflow_inputs set state='READY',telegram_file_id=null,source_file_id=${imported.fileId},detail='Attachment indexed; no creative run started. Select it from the creator Library.',updated_at=now() where id=${input.id}`,
      );
    } else {
      markStage('text_receipt');
      await db.execute(
        sql`update telegram_workflow_inputs set state='READY',detail='Text trigger ready.,updated_at=now() where id=${input.id}`,
      );
    }
    markStage('completed');
  } catch (e) {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'telegram.reference_preparation.failed',
        requestId: input.id,
        workflowId: input.workflow_id,
        stage,
        elapsedMs: Date.now() - stageStartedAt,
        ...telegramAdmissionDiagnostics(e),
        at: new Date().toISOString(),
      }),
    );
    // Scanner transfer may have succeeded without a receipt. Never issue another automatic upload.
    await db.execute(
      sql`update telegram_workflow_inputs set state='BLOCKED',telegram_file_id=null,source_url=null,detail=${e instanceof AppError ? 'Reference preparation: ' + e.message.slice(0, 300) + ' No automatic retry.' : 'Reference preparation failed at ' + stage + '. Check worker logs. No automatic retry.'},updated_at=now() where id=${input.id}`,
    );
    await rm(sheetFolder(env, input.id), { recursive: true, force: true }).catch(() => {});
  } finally {
    clearInterval(heartbeat);
  }
}
/** Expose intentional application errors, while keeping unexpected errors private. */
export function telegramAdmissionFailure(error: unknown) {
  return error instanceof AppError
    ? 'Workflow admission: ' + error.message.slice(0, 300)
    : 'Workflow admission failed unexpectedly. Inspect the API and worker logs before retrying.';
}
/** Operational diagnostics only: never serialize SQL parameters, credentials, URLs or raw errors. */
export function telegramAdmissionDiagnostics(error: unknown) {
  const issue = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const cause =
    issue.cause && typeof issue.cause === 'object' ? (issue.cause as Record<string, unknown>) : {};
  const safeIdentifier = (value: unknown) =>
    typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value) ? value : undefined;
  const sqlState = (value: unknown) =>
    typeof value === 'string' && /^[0-9A-Z]{5}$/.test(value) ? value : undefined;
  const redact = (value: string) =>
    value
      .replace(/https?:\/\/\S+/gi, '[url]')
      .replace(/(?:bearer\s+|token[=:\s]+|password[=:\s]+|secret[=:\s]+)[^\s,;]+/gi, '[credential]')
      .replace(/(?:\d{5,20}:[A-Za-z0-9_-]{20,})/g, '[bot-token]')
      .replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, '[value]')
      .slice(0, 320);
  // PostgreSQL diagnostic messages can embed SQL text or user-provided values.
  // Record only SQLSTATE and classification; avoid SQL statements and bindings.
  const dbCode = sqlState(issue.code) ?? sqlState(cause.code);
  const kind =
    error instanceof z.ZodError
      ? 'validation'
      : error instanceof AppError
        ? 'application'
        : dbCode
          ? 'database'
          : 'unexpected';
  const validationIssues =
    error instanceof z.ZodError
      ? error.issues.slice(0, 20).map((issue) => ({
          path: issue.path
            .map((part) =>
              typeof part === 'number'
                ? '[index]'
                : /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(part))
                  ? String(part)
                  : '[field]',
            )
            .join('.'),
          code: issue.code,
          expected: 'expected' in issue && typeof issue.expected === 'string' ? issue.expected : undefined,
        }))
      : undefined;
  return {
    kind,
    errorName: safeIdentifier(issue.name) ?? 'UnknownError',
    appCode: error instanceof AppError ? safeIdentifier(error.code) : undefined,
    sqlState: dbCode,
    validationIssues,
    message:
      kind === 'database'
        ? '[database error: inspect SQLSTATE]'
        : kind === 'validation'
          ? '[schema validation failed: inspect issue codes and paths]'
          : error instanceof Error
            ? redact(error.message)
            : '[non-error thrown]',
  };
}
function logTelegramAdmissionFailure(input: InputRow, stage: string, error: unknown) {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'telegram.workflow_admission.failed',
      requestId: input.id,
      workflowId: input.workflow_id,
      stage,
      ...telegramAdmissionDiagnostics(error),
      at: new Date().toISOString(),
    }),
  );
}
async function start(db: Db, env: ServiceEnv, token: string) {
  const [input] = rows<InputRow>(
    await db.execute(
      sql`update telegram_workflow_inputs set state='STARTING',updated_at=now() where id=(select i.id from telegram_workflow_inputs i join telegram_connections c on c.bot_key=i.bot_key and c.chat_id=i.chat_id and c.enabled where i.state='READY' and not i.analysis_only and i.media_kind in ('TEXT','VIDEO') and i.bot_key=${hash(token)} order by i.created_at limit 1 for update of i skip locked) returning *`,
    ),
  );
  if (!input) return;
  let stage = 'owner_context';
  try {
    const ctx = ownerCtx(db, env, input);
    stage = 'owner_authorization';
    if (!(await activeOwner(db, input))) throw conflict('Owner access revoked.');
    stage = 'composed_workflow_lookup';
    const w = await composedExecutor(ctx, input.workflow_id!);
    if (w.revision !== input.workflow_revision || w.definition.config.research !== 'NONE')
      throw conflict('Trigger workflow revised or requires paid research.');
    stage = 'agent_run_admission';
    const run = await startAgentRun(ctx, w.executor_id, false, input.id);
    if (!run) throw conflict('Workflow not admitted.');
    stage = 'admission_receipt';
    await db.execute(
      sql`update telegram_workflow_inputs set state='STARTED',run_id=${run.id},detail='Workflow accepted. Check Agent Studio for execution.',updated_at=now() where id=${input.id}`,
    );
  } catch (error) {
    logTelegramAdmissionFailure(input, stage, error);
    // An admission commit can succeed even when its receipt fails. Reconcile
    // before blocking; never automatically replay a possibly accepted run.
    try {
      const [existing] = rows<{ id: string }>(
        await db.execute(sql`select id from agent_runs where org_id=${input.org_id} and owner_id=${input.owner_id}
          and snapshot->>'telegramInputId'=${input.id} limit 1`),
      );
      if (existing) {
        await db.execute(sql`update telegram_workflow_inputs set state='STARTED',run_id=${existing.id},
          detail='Workflow accepted. Check Agent Studio for execution.',updated_at=now() where id=${input.id}`);
      } else {
        await db.execute(sql`update telegram_workflow_inputs set state='BLOCKED',detail=${telegramAdmissionFailure(error)},
          updated_at=now() where id=${input.id}`);
      }
    } catch (recoveryError) {
      logTelegramAdmissionFailure(input, 'admission_reconciliation', recoveryError);
      throw recoveryError;
    }
  }
}
async function notifyInputs(db: Db, env: ServiceEnv, token: string, fetcher: Fetcher) {
  const key = hash(token);
  const pending = rows<
    InputRow & {
      run_state: string | null;
      run_stage: number | null;
      run_detail: string | null;
      project_id: string | null;
      output_file_id: string | null;
      output_size: number | null;
    }
  >(
    await db.execute(
      sql`select i.*,r.state as run_state,r.stage as run_stage,r.detail as run_detail,
          r.project_id::text as project_id,f.id::text as output_file_id,f.size::float8 as output_size
        from telegram_workflow_inputs i
        join telegram_connections c on c.bot_key=i.bot_key and c.chat_id=i.chat_id and c.enabled
        left join agent_runs r on r.id=i.run_id and r.org_id=i.org_id and r.owner_id=i.owner_id
        left join file_instances f on f.id=r.file_id and f.org_id=r.org_id
          and f.file_type='VIDEO' and f.archived_at is null
        where i.bot_key=${key} and (
          not i.acknowledged or (
            (i.state in ('BLOCKED','STARTED') or (i.state='READY' and (i.media_kind in ('IMAGE','AUDIO') or i.analysis_only)))
            and i.last_notice is distinct from case when r.id is null then i.state else r.state || ':' || r.stage::text end
          )
        )
        order by i.created_at limit 5`,
    ),
  );
  for (const i of pending) {
    if (!(await activeOwner(db, i))) continue;
    const state = i.run_state ?? i.state;
    const stage = i.run_state ? (i.run_stage ?? 0) : null;
    const noticeKey = telegramRunNoticeKey(state, stage);
    // Claim the state transition before delivery: uncertain Telegram responses must not create duplicates.
    const claimed = rows(
      await db.execute(
        sql`update telegram_workflow_inputs set acknowledged=true,last_notice=${noticeKey}
          where id=${i.id} and (not acknowledged or last_notice is distinct from ${noticeKey}) returning id`,
      ),
    );
    if (!claimed.length) continue;

    const projectUrl = i.project_id
      ? env.appBaseUrl.replace(/\/$/, '') + '/production/' + i.project_id
      : null;
    const description = (i.run_detail ?? i.detail ?? '').trim().slice(0, 700);
    const request = 'Request ' + i.id.slice(0, 8);
    const approvalUrl =
      i.analysis_only && state === 'READY'
        ? env.appBaseUrl.replace(/\/$/, '') + '/settings?tab=system&activity=telegram&subject=' + i.id
        : null;
    const text =
      state === 'COMPLETED'
        ? 'Kemokem: Workflow completed.' + (projectUrl ? '\nProject: ' + projectUrl : '')
        : i.run_state
          ? 'Kemokem: Workflow ' +
            state.toLowerCase() +
            ' at stage ' +
            (stage! + 1) +
            (description ? ': ' + description : '.') +
            (projectUrl ? '\nProject: ' + projectUrl : '') +
            '\n' +
            request
          : 'Kemokem: ' +
            i.detail +
            '\n' +
            request +
            (approvalUrl ? '\nReview reference and select the performer: ' + approvalUrl : '');
    try {
      if (state === 'COMPLETED' && telegramVideoDeliveryMode(i.output_file_id, i.output_size) === 'VIDEO') {
        try {
          const result = await readAgentFileBytes(
            db,
            env,
            i.org_id,
            i.output_file_id!,
            TELEGRAM_VIDEO_UPLOAD_BYTES,
            fetcher,
          );
          await telegramVideo(
            token,
            i.chat_id,
            result.bytes,
            'Kemokem: Workflow completed.' + (projectUrl ? '\nProject: ' + projectUrl : ''),
            fetcher,
          );
        } catch {
          await telegram(
            token,
            'sendMessage',
            { chat_id: i.chat_id, text: text + '\nOpen the Runs page to inspect delivery.' },
            fetcher,
          );
        }
      } else {
        await telegram(
          token,
          'sendMessage',
          {
            chat_id: i.chat_id,
            text:
              state === 'COMPLETED'
                ? text +
                  '\nThe output is too large or unavailable for Telegram upload; open the project to download it.'
                : text,
          },
          fetcher,
        );
      }
    } catch {
      /* uncertain delivery; do not resend automatically */
    }
  }
}
export async function runTelegramIntegration(db: Db, env: ServiceEnv, fetcher: Fetcher = fetch) {
  const token = tokenOf(env);
  if (!token) return { state: 'NOT_CONFIGURED' };
  // Interrupted external transfers are not replayed. Started native runs are reconciled by exact input id.
  await db.execute(
    sql`update telegram_workflow_inputs i set state='STARTED',run_id=r.id,detail='Recovered accepted workflow.',updated_at=now() from agent_runs r where i.state='STARTING' and r.org_id=i.org_id and r.owner_id=i.owner_id and r.snapshot->>'telegramInputId'=i.id::text`,
  );
  await db.execute(
    sql`update telegram_workflow_inputs set state='BLOCKED',detail='Interrupted preparation or admission; inspect original operation before retrying.',updated_at=now() where state in ('PREPARING','STARTING') and updated_at<now()-interval '10 minutes' and bot_key=${hash(token)}`,
  );
  await db.execute(
    sql`delete from telegram_pending_video_requests where bot_key=${hash(token)} and expires_at<=now()`,
  );
  const received = await poll(db, env, token, fetcher);
  await notifyInputs(db, env, token, fetcher);
  await prepare(db, env, token, fetcher);
  await start(db, env, token);
  await notifyInputs(db, env, token, fetcher);
  return { received };
}

export const telegramSubjectApprovalInput = z
  .object({
    mode: z.enum(['MOTION_ONLY', 'SELECTED_PERSONS']),
    selectedTrackIds: z.array(z.string().regex(/^s[1-9]\d*-p[1-9]\d*$/)).max(360),
  })
  .strict();

/** P3 records a human choice against an immutable analysis source, not an H3 render approval. */
export async function approveTelegramReferenceSubject(
  ctx: Ctx,
  id: string,
  submission: z.infer<typeof telegramSubjectApprovalInput>,
) {
  const approved = await ctx.db.transaction(async (tx) => {
    const [input] = rows<InputRow>(
      await tx.execute(sql`
      select * from telegram_workflow_inputs where id=${id} and org_id=${ctx.orgId}
      and owner_id=${ctx.userId} and analysis_only and state='READY' for update`),
    );
    if (!input) throw notFound('Ready reference analysis');
    const manifest = analysisManifestSchema.parse(input.manifest);
    const person = manifest.personAnalysis;
    if (
      !person ||
      person.sourceSha256 !== manifest.sha256 ||
      !person.tracks ||
      (person.trackingVersion !== 1 && person.trackingVersion !== 2)
    )
      throw conflict('Person tracking evidence is unavailable. Reanalyze using the person detector.');
    if (manifest.subjectApproval)
      throw conflict('Subject selection is already approved; reanalyze to make a new choice.');
    let unique: string[];
    try {
      unique = validateSubjectSelection(person, submission);
    } catch (error) {
      throw badRequest(error instanceof Error ? error.message : 'Invalid subject selection.');
    }
    const approval = {
      status: 'APPROVED' as const,
      mode: submission.mode,
      selectedTrackIds: unique,
      sourceSha256: manifest.sha256,
      approvedAt: new Date().toISOString(),
    };
    const updated = { ...manifest, subjectApproval: approval };
    await tx.execute(sql`update telegram_workflow_inputs set manifest=${JSON.stringify(updated)}::jsonb,
      detail='Subject approved; generating the selective SAM2 mask on the RTX 3060.',
      acknowledged=false,last_notice=null,updated_at=now()
      where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`);
    return {
      approval,
      sourceFileId: input.source_file_id,
      rootId: manifest.storageRootId,
      bytesHash: manifest.sha256,
    };
  });

  if (approved.approval.mode === 'SELECTED_PERSONS' && approved.sourceFileId && approved.rootId) {
    const media = await readAgentFileBytes(
      ctx.db,
      ctx.env,
      ctx.orgId,
      approved.sourceFileId,
      TELEGRAM_MAX_BYTES,
    );
    const enriched = await runReferenceAnalysis(ctx, approved.rootId, id, media.bytes, {
      personDetection: true,
      sam2MaskTrackIds: approved.approval.selectedTrackIds,
    });
    if (
      enriched.sha256 !== approved.bytesHash ||
      !enriched.sam2Mask ||
      !enriched.artifacts?.['sam2-mask.mp4']
    )
      throw conflict('SAM2 mask generation completed without a verified mask artifact.');
    const finalManifest = {
      ...enriched,
      subjectApproval: approved.approval,
    };
    await ctx.db
      .execute(sql`update telegram_workflow_inputs set manifest=${JSON.stringify(finalManifest)}::jsonb,
      detail='Subject approved. SAM2 selective mask is ready for P4 H3 replacement.',
      acknowledged=false,last_notice=null,updated_at=now()
      where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId}`);
  }
  return approved.approval;
}

/** Owner-scoped analysis pages, never exposed through the generation executor. */
export async function telegramAnalysisPage(ctx: Ctx, id: string, page: number) {
  const [input] = rows<InputRow>(
    await ctx.db.execute(
      sql`select * from telegram_workflow_inputs where id=${id} and org_id=${ctx.orgId} and owner_id=${ctx.userId} and analysis_only and state='READY'`,
    ),
  );
  if (!input) throw notFound('Analysis');
  const manifest = analysisManifestSchema.parse(input.manifest);
  return {
    duration: manifest.duration,
    width: manifest.width,
    height: manifest.height,
    frameCount: manifest.frameCount,
    pageCount: manifest.pages.length,
    candidateCuts: manifest.candidateCuts.filter((t) => t >= page * 5 && t < (page + 1) * 5),
    poseStatus: manifest.poseStatus,
    personAnalysis: manifest.personAnalysis
      ? {
          sourceSha256: manifest.personAnalysis.sourceSha256,
          status: manifest.personAnalysis.status,
          trackingVersion: manifest.personAnalysis.trackingVersion ?? null,
          sceneCuts: manifest.personAnalysis.sceneCuts ?? [],
          tracks: manifest.personAnalysis.tracks ?? [],
          sections: manifest.personAnalysis.sections.filter(
            (section) => section.start < (page + 1) * 5 && section.end > page * 5,
          ),
          observations: manifest.personAnalysis.observations.filter(
            (observation) => observation.second >= page * 5 && observation.second < (page + 1) * 5,
          ),
        }
      : null,
    subjectApproval: manifest.subjectApproval ?? null,
    motion: manifest.seconds.filter((t) => t.second >= page * 5 && t.second < (page + 1) * 5),
    page: await readRemoteReferencePage(ctx, z.uuid().parse(manifest.storageRootId), id, manifest, page),
  };
}

/** Check configured storage metadata without claiming a live write or GPU test. */
export async function referenceStorage(ctx: Ctx) {
  const rootId = z.uuid().safeParse(ctx.env.processEnv.KEMOKEM_REFERENCE_STORAGE_ROOT_ID);
  if (!rootId.success) return { ready: false, detail: 'Configure KEMOKEM_REFERENCE_STORAGE_ROOT_ID.' };
  const [root] = rows<{ path: string; os: string; state: string; device: string }>(
    await ctx.db.execute(
      sql`select r.display_path as path,r.path_os as os,r.state,d.state as device from storage_roots r
    join devices d on d.id=r.device_id and d.org_id=r.org_id
    where r.id=${rootId.data} and r.org_id=${ctx.orgId} and r.retired_at is null`,
    ),
  );
  if (!root || root.state !== 'ACTIVE' || root.device !== 'ONLINE')
    return { ready: false, detail: 'Reference storage root or scanner is offline.' };
  if (
    root.os !== 'windows' ||
    root.path
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .at(-1)
      ?.toLowerCase() !== 'kemokemprocessing'
  )
    return { ready: false, detail: 'Select the indexed Windows KemokemProcessing root.' };
  try {
    const status = await referenceWorkerStatus(ctx, rootId.data);
    if (!status.referenceAnalysis || status.version < 2)
      return { ready: false, detail: 'Upgrade the Windows processing agent.' };
    return {
      ready: true,
      detail: 'Windows processing agent is reachable. A real analysis verifies execution.',
    };
  } catch {
    return { ready: false, detail: 'Windows processing agent is offline or requires an upgrade.' };
  }
}
