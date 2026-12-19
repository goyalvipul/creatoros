import { MEHAK_REPLY_BANK } from './mehak-reply-bank';
import { isOptOut, sensitiveTopics } from './workflow';

export const MEHAK_REPLY_VARIABLE = 'mehak.reply';
export const MEHAK_REPLY_TEMPLATE = '{{mehak.reply}}';
export const MEHAK_SPOTIFY = 'https://open.spotify.com/artist/4EZRIbz4koYSOxDXVQeTCu';
export const MEHAK_YOUTUBE = 'https://music.youtube.com/channel/UC-8dp5qeDrRCvoahQ-uzIOw';

const heartOnly = /^[\s❤🩷🧡💛💚💙🩵💜🤎🖤🩶🤍💗💓💕💖💞💝💘♥]+$/u;
const approvedNonEnglish =
  /^(?:bahut (?:vadiya|vadia|sundar|acha|accha|achha)|bohot (?:vadiya|acha|sundar)|bahut sundar|har har mahadev|waheguru|kya baat hai|बहुत सुंदर|बहुत अच्छी आवाज़|बहुत अच्छा|très belle chanson|hermosa canción|جميل جدا)$/iu;
const positiveEmoji = /[❤🩷🧡💛💚💙🩵💜🤎🖤🩶🤍💗💓💕💖💞💝💘♥🔥👏🙌😊🥰😍✨🎶🌹👍🙏🫶💯]/gu;
const risky =
  /\b(?:not|never|bad|ugly|fake|hate|terrible|worst|awful|sarcasm|cringe|stupid|married|boyfriend|girlfriend|phone|address|live where|meet you|dating|love you|sexy|collab|sponsor|booking|download|permission|remix|use your song|lyrics meaning|translate|depress|grief|died|crying|cry|hurt|suicide)\b/i;
const discovery =
  /(?:\bwhere (?:can|do|could) i (?:listen|hear|find|stream)\b|\b(?:spotify|youtube music) (?:link|profile|page)\b|\b(?:full song|song link|music link|artist link|streaming link)\b|\b(?:send|share|give) (?:me )?(?:your |the )?(?:song|music|spotify|youtube) (?:link|profile)\b|\b(?:on spotify|on youtube music)\??$|\b(?:more|other) songs\??$)/i;
const standaloneDiscovery =
  /^(?:spotify|youtube music|song link|music link|full song|where to listen|where is the full song|where can i listen|where can i find (?:this|the) song)$/i;
const phrases: ReadonlyArray<readonly [string, RegExp]> = [
  [
    'voice',
    /^(?:(?:very |so |really |such a |what a )?(?:great|beautiful|amazing|nice|wonderful|powerful|lovely|incredible|superb) (?:voice|vocals|singing)|(?:your )?voice is (?:so )?(?:beautiful|amazing|great|powerful|lovely|nice)|love (?:your|the) (?:voice|vocals|singing))$/i,
  ],
  [
    'lyrics',
    /^(?:(?:beautiful|great|amazing|nice|meaningful|lovely|powerful) lyrics|love (?:the|your) lyrics|(?:the )?lyrics are (?:beautiful|amazing|great))$/i,
  ],
  [
    'beat',
    /^(?:(?:great|amazing|nice|awesome|incredible) beat|love (?:the|this) beat|(?:the )?beat is (?:amazing|great|incredible|fire))$/i,
  ],
  [
    'song',
    /^(?:(?:what a |such a |very )?(?:beautiful|great|amazing|nice|good|wonderful|lovely|incredible|awesome|superb) (?:song|track|music)|love (?:this|the|your) (?:song|track|music)|(?:this|the) song is (?:beautiful|amazing|great|fire))$/i,
  ],
  ['visuals', /^(?:(?:beautiful|great|amazing|nice|wonderful) (?:video|visuals)|love (?:the|this) video)$/i],
  [
    'style',
    /^(?:(?:beautiful|great|nice|amazing) (?:outfit|look|style)|love (?:your|the) (?:outfit|look|style)|you look (?:beautiful|gorgeous|amazing|lovely))$/i,
  ],
  ['favorite', /^(?:my favou?rite(?: song)?|this is my favou?rite song)$/i],
  ['loop', /^(?:on repeat|love this on repeat|i keep playing this song|this song is on repeat)$/i],
  ['support', /^(?:keep it up|keep going|keep making (?:great )?music|great work|well done)$/i],
  [
    'thanks',
    /^(?:thanks|thank you|thankyou|thanks so much|thank you so much|thank you for (?:this|the) song)$/i,
  ],
  ['hello', /^(?:hi|hello|hey|good morning|good afternoon|good evening)$/i],
  [
    'praise',
    /^(?:(?:very |so |really )?(?:nice|good|great|super|awesome|wow|amazing|fantastic|superb|excellent|beautiful)|love it|love this|great job)$/i,
  ],
];

export type MehakReplyResult = { intent: string; text: string } | null;
export function normalizeMehakReply(text: string): string {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\p{P}\p{S}\p{M}\s]+/gu, ' ')
      .trim() || text.replace(/\uFE0F/g, '').trim()
  );
}

/** Only high-confidence, bounded rules. Unrecognized languages and ambiguous messages are withheld. */
export function selectMehakReply(
  input: string,
  key: string,
  recent: readonly string[] = [],
): MehakReplyResult {
  const text = input.trim().replace(/\uFE0F/g, '');
  if (!text || text.length > 500 || isOptOut(text) || sensitiveTopics(text).length || risky.test(text))
    return null;
  if (heartOnly.test(text)) return { intent: 'heart', text: '❤️' };
  const clean = text
    .normalize('NFKC')
    .replace(positiveEmoji, '')
    .replace(/[!.,]+$/g, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (
    /^(?:gana kaha milega|gaana kahan milega|song kaha milega|gana kaha sun sakte hain|गाना कहाँ मिलेगा|गाना कहाँ सुन सकते हैं)\?*$/iu.test(
      clean,
    )
  )
    return pick('discovery', key, recent);
  if (approvedNonEnglish.test(clean)) return { intent: 'positive_non_english', text: '❤️' };
  if (/^🔥+$/u.test(text)) return pick('fire', key, recent);
  if (/^👏+$/u.test(text)) return pick('applause', key, recent);
  if (/^[😊🥰😍]+$/u.test(text)) return pick('smiles', key, recent);
  // English availability questions may be combined with a clearly positive compliment.
  // These are artist profiles, not claims that an individual track has been released.
  if (
    /^[\p{L}\p{N}\s"'’?!.,-]+$/u.test(clean) &&
    /^[a-zA-Z0-9\s"'’?!.,-]+$/.test(clean) &&
    (standaloneDiscovery.test(clean) || discovery.test(clean))
  ) {
    return pick('discovery', key, recent);
  }
  const match = phrases.find(([, pattern]) => pattern.test(clean));
  return match ? pick(match[0], key, recent) : null;
}

function pick(intent: string, key: string, recent: readonly string[]): MehakReplyResult {
  const seen = new Set(recent.map(normalizeMehakReply));
  const suffix =
    intent === 'discovery' ? '\n\nSpotify: ' + MEHAK_SPOTIFY + '\nYouTube Music: ' + MEHAK_YOUTUBE : '';
  const candidates = (MEHAK_REPLY_BANK[intent] ?? [])
    .map((value) => value + suffix)
    .filter((value) => !seen.has(normalizeMehakReply(value)));
  if (!candidates.length) return null;
  let hash = 2166136261;
  for (const char of key) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return { intent, text: candidates[(hash >>> 0) % candidates.length]! };
}
