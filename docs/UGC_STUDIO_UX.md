# UGC Studio UX redesign

Scope: only the five UGC subpages. Existing global theme, app shell, navigation, media, campaign state and backend production interfaces are unchanged.

- Assets: three-column desktop gallery, responsive cards and creator/product/shot-frame filters.
- Audio & Voice: campaign voice identity and consistency beside individual recording controls.
- Storyboard: shot selector, central preview and contextual audio inspector; horizontally scrollable mobile selector.
- Render Queue: All / Needs review / Verified filters and existing audio diagnostics.
- Final Edit: compact two-column cut plan and timeline, single Original / Proposed / Optimized preview selector, tabbed audio mixer / quality / exports. Narrow layouts show preview first and mix the selected shot. Original and optimized MP4 use native video; proposed cuts use Remotion with an absolute same-origin source URL and explicit original-source fallback. Proposed preview remains muted, not the mastered soundtrack.
- Shared operation status shows actual persisted run detail, elapsed time, last poll, polling errors and cancellation entry point. It does not invent worker percentages or granular FFmpeg stages.

## Acceptance evidence

Local Chromium with a disposable Next.js route using the actual UGC components, synthetic MP4 and stubbed UGC APIs. Tested desktop 1920, 1440, 1280; tablet 768; phones 390 and 360. Both existing theme variants exercised, including the deployed green/peach v5 theme. Five pages navigated at each size; actual proposed video decoded; asset filtering, report/mixer tabs and mocked analysis status exercised. Mobile overflow identified and fixed. Screenshots in this directory are from the disposable fixture, not live YSL footage or the entire application shell.

Web TypeScript, targeted ESLint and 17 UGC model regression tests passed locally. Full repository CI, production media playback, actual PWA on-device testing, backend execution and exact visual comparison in the deployed shell remain required. No new DB migration, worker generation or production data changes. Fine-grained worker processing stages and timeline seek/playhead synchronization are not part of this frontend change. No new dependencies.
