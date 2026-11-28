// Serialize only a tiny formatting language. Never copy input tags or attributes to HTML.
const ALLOWED = new Set(['b', 'strong', 'i', 'em', 'u', 'br', 'p', 'div', 'ul', 'ol', 'li']);
const ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
]);

export function decodeTextEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.charAt(0) === '#') {
      const hex = entity.charAt(1).toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      if (code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) return String.fromCodePoint(code);
    }
    return ENTITIES.get(entity.toLowerCase()) ?? match;
  });
}

function escapeText(text: string): string {
  return text.replace(/[&<>\u00a0]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&nbsp;',
  );
}

type HtmlPart = { text: string } | { tag: string; closing: boolean };

/** Linear token reader. Invalid markup is text; raw script and style blocks are dropped. */
function readParts(input: string): HtmlPart[] {
  const parts: HtmlPart[] = [];
  const lower = input.replace(/[A-Z]/g, (c) => c.toLowerCase());
  let cursor = 0;
  while (cursor < input.length) {
    const start = input.indexOf('<', cursor);
    if (start < 0) {
      parts.push({ text: input.slice(cursor) });
      break;
    }
    if (start > cursor) parts.push({ text: input.slice(cursor, start) });
    if (input.startsWith('<!--', start)) {
      const end = input.indexOf('-->', start + 4);
      if (end < 0) break;
      cursor = end + 3;
      continue;
    }
    let end = start + 1;
    let quote = '';
    for (; end < input.length; end++) {
      const char = input.charAt(end);
      if (quote) {
        if (char === quote) quote = '';
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '>' || char === '<') break;
    }
    if (end === input.length) {
      parts.push({ text: input.slice(start) });
      break;
    }
    if (input.charAt(end) === '<') {
      parts.push({ text: input.slice(start, end) });
      cursor = end;
      continue;
    }
    const token = input.slice(start, end + 1);
    cursor = end + 1;
    const match = /^<(\/?)([a-z0-9]+)(?=[\s/>])/i.exec(token);
    if (!match) {
      parts.push({ text: token });
      continue;
    }
    const tag = match[2]!.toLowerCase();
    const closing = match[1] === '/';
    if (!closing && (tag === 'script' || tag === 'style')) {
      let close = lower.indexOf('</' + tag, cursor);
      while (close >= 0 && !/[\s/>]/.test(input.charAt(close + tag.length + 2)))
        close = lower.indexOf('</' + tag, close + tag.length + 2);
      if (close < 0) break;
      const finish = input.indexOf('>', close + tag.length + 2);
      if (finish < 0) break;
      cursor = finish + 1;
      continue;
    }
    parts.push({ tag, closing });
  }
  return parts;
}

export function sanitizeRichHtml(input: string): string {
  let visible = false;
  const result: string[] = [];
  for (const part of readParts(input)) {
    if ('text' in part) {
      const text = decodeTextEntities(part.text);
      if (text.trim()) visible = true;
      result.push(escapeText(text));
    } else if (ALLOWED.has(part.tag)) {
      if (part.tag === 'br') result.push('<br>');
      else result.push(part.closing ? '</' + part.tag + '>' : '<' + part.tag + '>');
    }
  }
  return visible ? result.join('').trim() : '';
}

/** Plain text only; never interpret this output as markup. */
export function richHtmlToText(input: string): string {
  const result: string[] = [];
  for (const part of readParts(input)) {
    if ('text' in part) result.push(decodeTextEntities(part.text).replaceAll('\u00a0', ' '));
    else if (part.tag === 'br' || (part.closing && ['p', 'div', 'li'].includes(part.tag))) result.push('\n');
  }
  return result
    .join('')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function emailHtmlToText(input: string): string {
  const result: string[] = [];
  for (const part of readParts(input)) {
    if ('text' in part) result.push(decodeTextEntities(part.text).replaceAll('\u00a0', ' '));
    else if (part.closing && part.tag === 'p') result.push('\n\n');
    else if (
      part.tag === 'br' ||
      (part.closing && ['div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'].includes(part.tag))
    )
      result.push('\n');
    else result.push(' ');
  }
  return result
    .join('')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
