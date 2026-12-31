import { validReferenceSegmentDurations } from './agent-studio-contract';
import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  isPendingVideoReply,
  telegramAdmissionFailure,
  telegramAdmissionDiagnostics,
  normalizeTelegramCommand,
  parseTelegramMessage,
  parseSocialVideoLink,
  socialVideoDownloaderArgs,
  socialVideoCookiesFile,
  downloadTelegramVideo,
  telegramTriggerInput,
  telegramRunNoticeKey,
  telegramVideoDeliveryMode,
  telegramVideo,
} from './telegram-workflows';
import { conflict } from './types';
import { z } from 'zod';
import { candidateCuts, parseMotion, prepareTelegramVideo } from './telegram-reference';

const msg = { message_id: 1, date: 123, chat: { id: 17, type: 'private' }, from: { id: 17, is_bot: false } };
describe('Telegram workflow boundaries', () => {
  it('accepts only exact private owner messages and normalizes commands', () => {
    expect(normalizeTelegramCommand(' Create  Workout! ')).toBe('create workout');
    expect(
      parseTelegramMessage({
        ...msg,
        caption: 'Create workout',
        video: { file_id: 'video', file_size: 1024 },
      }),
    ).toMatchObject({ kind: 'VIDEO', fileId: 'video', chatId: '17', command: 'create workout' });
    expect(parseTelegramMessage({ ...msg, chat: { id: 17, type: 'group' } })).toBeNull();
    expect(parseTelegramMessage({ ...msg, from: { id: 18, is_bot: false } })).toBeNull();
    expect(
      parseTelegramMessage({ ...msg, video: { file_id: 'x', file_size: 21 * 1024 * 1024 } })?.oversize,
    ).toBe(true);
  });
  it('accepts YouTube watch, short and youtu.be links for social video downloads', () => {
    expect(parseSocialVideoLink('create a video https://www.youtube.com/watch?v=abc123').url).toBe(
      'https://www.youtube.com/watch?v=abc123',
    );
    expect(parseSocialVideoLink('create a video https://youtu.be/abc123?t=5').url).toBe(
      'https://youtu.be/abc123?t=5',
    );
    expect(parseSocialVideoLink('create a video https://www.youtube.com/shorts/abc123').url).toBe(
      'https://www.youtube.com/shorts/abc123',
    );
    expect(parseSocialVideoLink('create a video https://example.com/video').url).toBeNull();
  });
  it('selects platform-specific cookies before the fallback jar', () => {
    const env = {
      KEMOKEM_YTDLP_YOUTUBE_COOKIES_FILE: '/run/secrets/youtube.txt',
      KEMOKEM_YTDLP_META_COOKIES_FILE: '/run/secrets/meta.txt',
      KEMOKEM_YTDLP_COOKIES_FILE: '/run/secrets/all.txt',
    };
    expect(socialVideoCookiesFile('YouTube', env)).toBe('/run/secrets/youtube.txt');
    expect(socialVideoCookiesFile('Instagram/Facebook', env)).toBe('/run/secrets/meta.txt');
    expect(socialVideoCookiesFile('YouTube', { KEMOKEM_YTDLP_COOKIES_FILE: '/run/secrets/all.txt' })).toBe(
      '/run/secrets/all.txt',
    );
  });
  it('adds the optional authenticated yt-dlp cookie file without logging its contents', () => {
    const args = socialVideoDownloaderArgs(
      'https://www.youtube.com/watch?v=abc123',
      '/tmp/source.mp4',
      '/run/secrets/ytdlp-cookies.txt',
    );
    expect(args).toContain('--cookies');
    expect(args).toContain('/run/secrets/ytdlp-cookies.txt');
    expect(args.at(-1)).toBe('https://www.youtube.com/watch?v=abc123');
    expect(socialVideoDownloaderArgs('https://youtu.be/abc123', '/tmp/source.mp4')).not.toContain(
      '--cookies',
    );
  });
  it('keys notices to run stage and chooses Telegram upload only for bounded available output', () => {
    expect(telegramRunNoticeKey('ACTIVE', 2)).toBe('ACTIVE:2');
    expect(telegramRunNoticeKey('COMPLETED', 2)).not.toBe(telegramRunNoticeKey('ACTIVE', 2));
    expect(telegramRunNoticeKey('READY', null)).toBe('READY');
    const max = 50 * 1024 * 1024;
    expect(telegramVideoDeliveryMode('file-id', max)).toBe('VIDEO');
    expect(telegramVideoDeliveryMode('file-id', max + 1)).toBe('PROJECT_LINK');
    expect(telegramVideoDeliveryMode(null, max)).toBe('PROJECT_LINK');
    expect(telegramVideoDeliveryMode('file-id', null)).toBe('PROJECT_LINK');
  });
  it('uploads a video as multipart to the fixed Telegram endpoint', async () => {
    const fetcher = vi.fn(
      async (_url: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true, result: {} })),
    );
    await telegramVideo('token', '17', new Uint8Array([1, 2, 3]), 'Project ready', fetcher as typeof fetch);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0]!;
    expect(url).toBe('https://api.telegram.org/bottoken/sendVideo');
    expect(init?.redirect).toBe('error');
    const form = init?.body as FormData;
    expect(form.get('chat_id')).toBe('17');
    expect(form.get('caption')).toBe('Project ready');
    expect((form.get('video') as Blob).size).toBe(3);
  });
  it('does not retry an uncertain Telegram upload or expose the token', async () => {
    const fetcher = vi.fn(async () => {
      throw new Error('secret-token');
    });
    await expect(
      telegramVideo('secret-token', '17', new Uint8Array([1]), '', fetcher as typeof fetch),
    ).rejects.toThrow('delivery failed or its result is uncertain');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('accepts only an uncaptioned video as a pending reply', () => {
    const video = parseTelegramMessage({ ...msg, video: { file_id: 'video' } })!;
    expect(isPendingVideoReply(video)).toBe(true);
    expect(
      isPendingVideoReply(
        parseTelegramMessage({ ...msg, caption: 'other command', video: { file_id: 'video' } })!,
      ),
    ).toBe(false);
    expect(isPendingVideoReply(parseTelegramMessage({ ...msg, text: 'create workout' })!)).toBe(false);
    expect(isPendingVideoReply(parseTelegramMessage({ ...msg, photo: [{ file_id: 'photo' }] })!)).toBe(false);
  });
  it('reports safe admission errors without exposing unexpected errors', () => {
    expect(telegramAdmissionFailure(conflict('Exclusive execution is required.'))).toBe(
      'Workflow admission: Exclusive execution is required.',
    );
    expect(telegramAdmissionFailure(new Error('secret-token'))).not.toContain('secret-token');
  });
  it('records safe admission diagnostics with error classification and SQLSTATE', () => {
    expect(telegramAdmissionDiagnostics(conflict('Creator setup is incomplete.'))).toMatchObject({
      kind: 'application',
      appCode: 'CONFLICT',
      message: 'Creator setup is incomplete.',
    });
    const dbError = Object.assign(new Error('query failed: token=private-string'), {
      name: 'DatabaseError',
      code: '23505',
      query: 'insert into secret_table values (private)',
    });
    const dbDetails = telegramAdmissionDiagnostics(dbError);
    expect(dbDetails).toMatchObject({
      kind: 'database',
      sqlState: '23505',
      message: '[database error: inspect SQLSTATE]',
    });
    expect(JSON.stringify(dbDetails)).not.toContain('private-string');
    expect(JSON.stringify(dbDetails)).not.toContain('secret_table');
    const remote = telegramAdmissionDiagnostics(new Error('Failed https://example.com?token=private-token'));
    expect(JSON.stringify(remote)).not.toContain('private-token');
    expect(JSON.stringify(remote)).not.toContain('example.com');
  });
  it('extracts safe Zod paths and codes without exposing invalid payload values', () => {
    const invalid = z
      .object({ durationSec: z.number(), source: z.object({ token: z.number() }) })
      .safeParse({ durationSec: 'PRIVATE_VALUE', source: { token: 'SECRET_TOKEN' } });
    expect(invalid.success).toBe(false);
    if (invalid.success) return;
    const diagnostics = telegramAdmissionDiagnostics(invalid.error);
    expect(diagnostics.kind).toBe('validation');
    expect(diagnostics.validationIssues).toEqual([
      { path: 'durationSec', code: 'invalid_type', expected: 'number' },
      { path: 'source.token', code: 'invalid_type', expected: 'number' },
    ]);
    expect(JSON.stringify(diagnostics)).not.toContain('SECRET_TOKEN');
    expect(JSON.stringify(diagnostics)).not.toContain('PRIVATE_VALUE');
  });
  it('requires reference rights for a video trigger', () => {
    const base = {
      workflowId: '01234567-89ab-4def-8abc-0123456789ab',
      command: 'create workout',
      mediaKind: 'VIDEO',
      rightsConfirmed: false,
      enabled: true,
    };
    expect(telegramTriggerInput.safeParse(base).success).toBe(false);
    expect(telegramTriggerInput.safeParse({ ...base, rightsConfirmed: true }).success).toBe(true);
    expect(
      telegramTriggerInput.safeParse({ ...base, rightsConfirmed: true, analysisOnly: true }).success,
    ).toBe(true);
    expect(
      telegramTriggerInput.safeParse({
        ...base,
        rightsConfirmed: true,
        analysisOnly: true,
        mediaKind: 'TEXT',
      }).success,
    ).toBe(false);
    expect(telegramTriggerInput.safeParse({ ...base, command: '/pair', rightsConfirmed: true }).success).toBe(
      false,
    );
  });
  it('rejects traversal without requesting bytes and redacts transport failures', async () => {
    const fetcher = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, result: { file_path: '../secret' } }), { status: 200 }),
    );
    await expect(downloadTelegramVideo('test-token', 'file', fetcher as typeof fetch)).rejects.toThrow(
      'safely',
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    const broken = vi.fn(async () => {
      throw new Error('secret-token');
    });
    await expect(downloadTelegramVideo('secret-token', 'file', broken as typeof fetch)).rejects.toThrow(
      'Telegram request failed',
    );
  });
  it('uses only the fixed Telegram host and bounded file response', async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, result: { file_path: 'videos/file_1.mp4' } })),
      )
      .mockResolvedValueOnce(new Response('abcd'));
    expect((await downloadTelegramVideo('token', 'id', mock)).toString()).toBe('abcd');
    expect(mock.mock.calls[1]?.[0]).toBe('https://api.telegram.org/file/bottoken/videos/file_1.mp4');
    expect(mock.mock.calls[1]?.[1]).toMatchObject({ redirect: 'error' });
  });
  it('parses actual PTS and chooses provisional low motion boundaries', () => {
    expect(
      parseMotion(
        'frame:0 pts:0 pts_time:0\nlavfi.signalstats.YDIF=1\nframe:1 pts:1 pts_time:0.1\nlavfi.signalstats.YDIF=3\n',
      ),
    ).toEqual([
      { second: 0, change: 1 },
      { second: 0.1, change: 3 },
    ]);
    expect(
      candidateCuts(15, [
        { second: 7, change: 1 },
        { second: 8, change: 10 },
      ]),
    ).toEqual([7]);
  });
  it('supports semantic cut timing without relaxing duration or worker caps', () => {
    expect(validReferenceSegmentDurations(13, 8, [{ durationSec: 6 }, { durationSec: 7 }])).toBe(true);
    expect(validReferenceSegmentDurations(13, 8, [{ durationSec: 9 }, { durationSec: 4 }])).toBe(false);
    expect(validReferenceSegmentDurations(13, 8, [{ durationSec: 6 }, { durationSec: 6 }])).toBe(false);
  });
  it('decodes a real synthetic 12.5-second MP4 and makes ordered contact sheets', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'telegram-test-'));
    try {
      const path = join(dir, 'test.mp4');
      execFileSync(
        'ffmpeg',
        [
          '-nostdin',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc2=size=160x120:rate=10',
          '-t',
          '12.5',
          '-c:v',
          'mpeg4',
          '-threads',
          '1',
          path,
        ],
        { timeout: 30000 },
      );
      const m = await prepareTelegramVideo(await readFile(path), join(dir, 'sheets'));
      expect(m.frameCount).toBe(125);
      expect(m.duration).toBeCloseTo(12.5, 1);
      expect(m.motion.some((f) => f.change > 0)).toBe(true);
      expect(m.candidateCuts.length).toBeGreaterThan(0);
      expect(m.candidateCuts).toEqual([...m.candidateCuts].sort((a, b) => a - b));
      expect(m.candidateCuts.every((at) => at > 0 && at < m.duration)).toBe(true);
      expect(m.faceAnchorStatus).toBe('FALLBACK');
      expect(m.faceAnchorSecond).toBeCloseTo(6.25, 2);
      expect(m.poseStatus).toBe('NOT_CONFIGURED');
      expect((await readdir(join(dir, 'sheets'))).sort()).toEqual(['sheet-01.jpg', 'style.jpg']);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 90000);
});
