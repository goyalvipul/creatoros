import { describe, it, expect } from 'vitest';
import {
  captionDesignSchema,
  defaultCaptionDesign,
  captionFontUploadSchema,
  captionPhrases,
  isCaptionFiller,
  applyCaptionVocabulary,
  captionTranslationCues,
  importTranslationSrt,
  exportTranslationSrt,
  captionDownloadDecision,
} from './ugc-captions';
import { creativeCompositionSchema, newCreativeComposition } from './ugc-creative';
const words = [
  { text: 'Um,', startFrame: 0, endFrame: 8 },
  { text: 'yessel!', startFrame: 8, endFrame: 18 },
  { text: 'perfume', startFrame: 18, endFrame: 30 },
];
const source = '11111111-1111-4111-8111-111111111111';
describe('Caption Studio P1', () => {
  it('keeps old designs valid and allows independent motion effects', () => {
    expect(captionDesignSchema.parse(defaultCaptionDesign)).toEqual(defaultCaptionDesign);
    expect(captionDesignSchema.parse({ ...defaultCaptionDesign, motionBlur: 0.8 }).motionBlur).toBe(0.8);
    expect(captionDesignSchema.safeParse({ ...defaultCaptionDesign, motionBlur: 2 }).success).toBe(false);
    const c = newCreativeComposition(source, 90);
    c.words = [{ ...words[0]!, animation: 'shake', icon: 'emoji-fire', hidden: true }];
    expect(creativeCompositionSchema.safeParse(c).success).toBe(true);
  });
  it('detects and reversibly hides only filler candidates', () => {
    expect(isCaptionFiller('UM,')).toBe(true);
    expect(isCaptionFiller('umbrella')).toBe(false);
    expect(isCaptionFiller('हम्म')).toBe(true);
    const hidden = words.map((w) => ({ ...w, hidden: isCaptionFiller(w.text) }));
    expect(
      captionPhrases(hidden, 5)
        .flat()
        .map((w) => w.text),
    ).toEqual(['yessel!', 'perfume']);
    expect(hidden).toHaveLength(3);
    expect(
      captionPhrases(
        hidden.map((w) => ({ ...w, hidden: false })),
        5,
      ).flat(),
    ).toHaveLength(3);
  });
  it('corrects exact vocabulary without changing timestamps or punctuation', () => {
    const result = applyCaptionVocabulary(words, [{ heard: 'Yessel', preferred: 'YSL' }]);
    expect(result[1]).toEqual({ ...words[1], text: 'YSL!' });
    expect(result[2]).toEqual(words[2]);
  });
  it('creates non-overlapping translation cues and imports exact cue timing without fake word timing', () => {
    const cues = captionTranslationCues(
      [
        { text: 'Hello', startFrame: 0, endFrame: 14 },
        { text: 'world', startFrame: 10, endFrame: 25 },
      ],
      1,
    );
    expect(cues[0]?.endFrame).toBe(10);
    const imported = importTranslationSrt(
      '1\n00:00:00,000 --> 00:00:00,100\nयह एक सुंदर खुशबू है\n\n2\n00:00:01,000 --> 00:00:02,000\nਸਤਿ ਸ੍ਰੀ ਅਕਾਲ',
      90,
    );
    expect(imported[0]).toEqual({ startFrame: 0, endFrame: 3, text: 'यह एक सुंदर खुशबू है' });
    expect(importTranslationSrt(exportTranslationSrt(imported), 90)).toEqual(imported);
    expect(() => importTranslationSrt(exportTranslationSrt(imported), 20)).toThrow();
    const c = newCreativeComposition(source, 90);
    c.captionTranslation = { language: 'hi', mode: 'bilingual', cues: imported };
    expect(creativeCompositionSchema.safeParse(c).success).toBe(true);
    c.captionTranslation.cues[1]!.startFrame = 2;
    expect(creativeCompositionSchema.safeParse(c).success).toBe(false);
  });
  it('rejects non-font data and malformed WOFF2 header lengths', () => {
    expect(
      captionFontUploadSchema.safeParse({
        name: 'x.woff2',
        format: 'woff2',
        data: btoa('not a real font'.repeat(8)),
        use: 'both',
      }).success,
    ).toBe(false);
    const b = new Uint8Array(48);
    b.set([119, 79, 70, 50], 0);
    b[11] = 48;
    expect(
      captionFontUploadSchema.safeParse({
        name: 'fixture.woff2',
        format: 'woff2',
        data: btoa(String.fromCharCode(...b)),
        use: 'both',
      }).success,
    ).toBe(true);
    b[11] = 49;
    expect(
      captionFontUploadSchema.safeParse({
        name: 'fixture.woff2',
        format: 'woff2',
        data: btoa(String.fromCharCode(...b)),
        use: 'both',
      }).success,
    ).toBe(false);
  });
  it('downloads only the requested successful caption job with its published export', () => {
    const intent = { runId: 'requested', campaignId: 'c' },
      job = {
        id: 'requested',
        campaignId: 'c',
        status: 'SUCCEEDED',
        mode: 'caption-render',
        exportId: 'new',
      },
      exports = [{ id: 'new', campaignId: 'c' }];
    expect(captionDownloadDecision(intent, job, exports)).toEqual({ action: 'download', id: 'new' });
    expect(captionDownloadDecision(intent, { ...job, id: 'old' }, exports)).toEqual({ action: 'wait' });
    expect(captionDownloadDecision(intent, { ...job, status: 'RUNNING' }, exports)).toEqual({
      action: 'wait',
    });
    expect(captionDownloadDecision(intent, { ...job, status: 'FAILED' }, exports)).toEqual({
      action: 'clear',
    });
    expect(captionDownloadDecision(intent, { ...job, mode: 'caption-transcribe' }, exports)).toEqual({
      action: 'wait',
    });
    expect(captionDownloadDecision(intent, job, [{ id: 'new', campaignId: 'other' }])).toEqual({
      action: 'wait',
    });
    expect(captionDownloadDecision(null, job, exports)).toEqual({ action: 'wait' });
  });
});
