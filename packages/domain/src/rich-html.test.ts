import { describe, expect, it } from 'vitest';
import { richHtmlToText, sanitizeRichHtml } from './rich-html';

describe('sanitizeRichHtml', () => {
  it('keeps bold, italic, and emoji', () => {
    expect(sanitizeRichHtml('<b class="x" onclick="alert(1)">Hook</b> 🔥 <i>now</i>')).toBe(
      '<b>Hook</b> 🔥 <i>now</i>',
    );
  });

  it('drops scripts and unknown tags', () => {
    expect(sanitizeRichHtml('<script>alert(1)</script><p>Safe</p><img src=x>')).toBe('<p>Safe</p>');
  });

  it('treats an empty editor as blank', () => {
    expect(sanitizeRichHtml('<p><br></p>')).toBe('');
  });

  it('reads the words out of a detailed concept', () => {
    expect(richHtmlToText('<p>One take, <b>golden</b> hour.</p>')).toBe('One take, golden hour.');
  });
});

describe('formatting input security', () => {
  it('never emits attributes, script tags, or malformed markup', () => {
    expect(sanitizeRichHtml('<p title=">"><svg/onload=alert(1)>hello</p>')).toBe('<p>hello</p>');
    expect(sanitizeRichHtml('<scr<script>ipt>alert(1)</scr</script>ipt>')).not.toContain('<script>');
    expect(sanitizeRichHtml('<p>&lt;img src=x onerror=alert(1)&gt;</p>')).toBe(
      '<p>&lt;img src=x onerror=alert(1)&gt;</p>',
    );
    expect(sanitizeRichHtml('<p>&amp;lt; &amp;gt;</p>')).toBe('<p>&amp;lt; &amp;gt;</p>');
    expect(richHtmlToText('<p>&amp;lt;</p>')).toBe('&lt;');
    expect(sanitizeRichHtml('<style>evil</style><script>evil</script><b>hello</b>')).toBe('<b>hello</b>');
  });

  it('handles long incomplete markup without regex backtracking', () => {
    expect(sanitizeRichHtml('<'.repeat(50_000))).toBe('&lt;'.repeat(50_000));
  });
});
