import { z } from 'zod';

const fbHosts = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com']);
const idPattern = /^[0-9]{5,32}$/;
function facebookUrl(raw: string) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' &&
      fbHosts.has(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.port
      ? url
      : null;
  } catch {
    return null;
  }
}

/** Accept stable platform identity, not share redirects or arbitrary URLs. */
export function facebookVideoId(raw: string): string | null {
  const url = facebookUrl(raw);
  if (!url) return null;
  const path = url.pathname.split('/').filter(Boolean);
  const id =
    path[0] === 'reel' && path.length === 2
      ? path[1]
      : path[0] === 'watch' && path.length === 1
        ? url.searchParams.get('v')
        : path.length === 2 && path[0] === 'videos'
          ? path[1]
          : path.length === 3 && path[1] === 'videos'
            ? path[2]
            : null;
  return id && idPattern.test(id) ? id : null;
}
export function facebookChannelKey(raw: string): string | null {
  const url = facebookUrl(raw);
  if (!url) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length === 1 && parts[0] === 'profile.php') {
    const id = url.searchParams.get('id');
    return id && idPattern.test(id) ? 'id:' + id : null;
  }
  if (parts.length === 2 && parts[1] === 'reels' && /^[A-Za-z0-9.]{1,100}$/.test(parts[0]!))
    return 'page:' + parts[0]!.toLowerCase();
  return null;
}
const sourceUrl = z.string().trim().max(500).url();
const videoUrl = sourceUrl.refine(
  (s) => facebookVideoId(s) !== null,
  'Use a canonical Facebook reel or video URL.',
);
const channelUrl = sourceUrl.refine(
  (s) => facebookChannelKey(s) !== null,
  'Use a Facebook profile.php?id= URL or page /reels URL.',
);
export const researchSourceId = z.string().regex(/^(?:[A-Za-z0-9_-]{11}|facebook:[0-9]{5,32})$/);
export const facebookResearchConfig = z
  .object({
    sourceMode: z.enum(['REEL', 'CHANNEL', 'LIST']),
    sourceUrls: z.array(sourceUrl).min(1).max(10),
    selection: z.enum(['VIEWS', 'ENGAGEMENT', 'RECENT']).default('VIEWS'),
    lookbackDays: z.number().int().min(1).max(90).default(30),
    retainAuthorizedVideo: z.boolean().default(false),
  })
  .strict()
  .superRefine((c, ctx) => {
    const keys = c.sourceUrls.map(c.sourceMode === 'CHANNEL' ? facebookChannelKey : facebookVideoId);
    if (
      keys.some((id) => !id) ||
      new Set(keys).size !== keys.length ||
      (c.sourceMode !== 'LIST' && keys.length !== 1)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['sourceUrls'],
        message: 'Provide distinct canonical Facebook URLs matching the chosen source mode.',
      });
  });
const nonempty = (max: number) => z.string().trim().min(1).max(max);
const metric = z.number().int().nonnegative().nullable();
const candidate = z
  .object({
    videoId: z.string().regex(idPattern),
    url: videoUrl,
    channelUrl: channelUrl.nullable(),
    title: nonempty(300),
    publishedAt: z.iso.datetime({ offset: true }).nullable(),
    views: metric,
    likes: metric,
    comments: metric,
    shares: metric,
  })
  .strict()
  .refine((v) => facebookVideoId(v.url) === v.videoId, 'Video ID does not match URL.');
export const facebookResearchResult = z
  .object({
    taskType: z.literal('RESEARCH'),
    provider: z.literal('FACEBOOK'),
    candidates: z.array(candidate).min(1).max(10),
    selectedVideoId: z.string().regex(idPattern),
    analysis: z
      .object({
        videoId: z.string().regex(idPattern),
        observedAt: z.iso.datetime({ offset: true }),
        access: z.enum(['VIDEO_AND_CAPTIONS', 'VIDEO_AND_AUDIO']),
        evidence: nonempty(1000),
        durationSeconds: z.number().positive().max(600),
        transcript: nonempty(6000),
        visualStyle: z
          .object({
            wardrobe: nonempty(500),
            setting: nonempty(500),
            props: z.array(nonempty(200)).max(10),
            framing: nonempty(500),
            lighting: nonempty(500),
            cameraMovement: nonempty(500),
          })
          .strict(),
        delivery: z
          .object({
            emotion: nonempty(500),
            pace: nonempty(500),
            gestures: nonempty(500),
            tone: nonempty(500),
          })
          .strict(),
        hook: nonempty(500),
        transferableTheme: nonempty(1000),
      })
      .strict(),
    limitations: z.array(z.string().max(1000)).max(10),
  })
  .strict();
export type FacebookResearchConfig = z.infer<typeof facebookResearchConfig>;
export type FacebookResearchResult = z.infer<typeof facebookResearchResult>;

/** Host-reported observations; validate identity, eligibility and ranking, not independent playback. */
export function validateFacebookSelection(config: FacebookResearchConfig, result: FacebookResearchResult) {
  const { candidates, selectedVideoId, analysis } = result;
  const selected = candidates.find((c) => c.videoId === selectedVideoId);
  if (
    !selected ||
    analysis.videoId !== selectedVideoId ||
    new Set(candidates.map((c) => c.videoId)).size !== candidates.length
  )
    throw new Error('agent_facebook_selection_mismatch');
  if (config.sourceMode === 'CHANNEL') {
    const key = facebookChannelKey(config.sourceUrls[0]!);
    const observed = Date.parse(analysis.observedAt);
    for (const c of candidates) {
      if (
        !c.channelUrl ||
        facebookChannelKey(c.channelUrl) !== key ||
        !c.publishedAt ||
        Date.parse(c.publishedAt) > observed ||
        Date.parse(c.publishedAt) < observed - config.lookbackDays * 86400000
      )
        throw new Error('agent_facebook_channel_or_window_mismatch');
    }
  } else {
    const ids = new Set(config.sourceUrls.map(facebookVideoId));
    if (candidates.some((c) => !ids.has(c.videoId))) throw new Error('agent_facebook_unassigned_video');
  }
  if (config.sourceMode !== 'REEL') {
    const score = (c: z.infer<typeof candidate>): number | null => {
      if (config.selection === 'RECENT') return c.publishedAt ? Date.parse(c.publishedAt) : null;
      if (config.selection === 'VIEWS') return c.views;
      return c.likes !== null && c.comments !== null && c.shares !== null
        ? c.likes + c.comments + c.shares
        : null;
    };
    const chosen = score(selected);
    if (chosen === null || candidates.some((c) => score(c) === null || score(c)! > chosen))
      throw new Error('agent_facebook_ranking_missing_or_incorrect');
  }
  return selected;
}
export function facebookCreativeEvidence(result: FacebookResearchResult) {
  const a = result.analysis;
  return {
    selected: result.candidates.find((c) => c.videoId === result.selectedVideoId),
    durationSeconds: a.durationSeconds,
    visualStyle: a.visualStyle,
    delivery: a.delivery,
    hook: a.hook,
    transferableTheme: a.transferableTheme,
    transcript: a.transcript.slice(0, 3500),
    limitations: result.limitations,
  };
}
