import React from 'react';
import { AbsoluteFill, Composition, Sequence, registerRoot, useCurrentFrame } from 'remotion';
import { CaptionLayer } from './CaptionLayer';
import { captionPresets, defaultCaptionDesign } from '@creatoros/domain/ugc-captions';
const phrases = [
  [
    { text: 'Find', startFrame: 0, endFrame: 8 },
    { text: 'your', startFrame: 8, endFrame: 16 },
    { text: 'signature', startFrame: 16, endFrame: 30, emphasis: true },
  ],
  [
    { text: 'आपकी', startFrame: 0, endFrame: 8 },
    { text: 'खास', startFrame: 8, endFrame: 16 },
    { text: 'खुशबू', startFrame: 16, endFrame: 30, emphasis: true },
  ],
  [
    { text: 'ਤੁਹਾਡੀ', startFrame: 0, endFrame: 8 },
    { text: 'ਖ਼ਾਸ', startFrame: 8, endFrame: 16 },
    { text: 'ਖੁਸ਼ਬੂ', startFrame: 16, endFrame: 30, emphasis: true },
  ],
];
function Fixture() {
  const frame = useCurrentFrame();
  const i = Math.floor(frame / 30);
  const preset = captionPresets[i];
  return (
    <AbsoluteFill style={{ backgroundColor: '#20242c' }}>
      <Sequence from={i * 30} durationInFrames={30}>
        <CaptionLayer
          words={phrases[i < 17 ? 0 : i - 16]!}
          design={{ ...(preset?.design ?? defaultCaptionDesign), y: 50 }}
        />
      </Sequence>
    </AbsoluteFill>
  );
}
registerRoot(() => (
  <Composition
    id="CaptionAcceptance"
    component={Fixture}
    width={360}
    height={640}
    fps={30}
    durationInFrames={570}
  />
));
