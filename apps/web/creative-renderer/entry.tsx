import React from 'react';
import { Composition, registerRoot } from 'remotion';
import { CreativeComposition, type CreativeProps } from './CreativeComposition';
const defaults: CreativeProps = {
  src: '',
  photos: {},
  spec: {
    version: 1,
    sourceExportId: '11111111-1111-4111-8111-111111111111',
    durationFrames: 30,
    style: {
      primary: '#111111',
      accent: '#F4C95D',
      text: '#FFFFFF',
      font: 'Inter',
      captions: 'none',
      captionY: 76,
      captionSize: 52,
    },
    tracks: [],
    words: [],
    beats: [],
    autoTranscribe: false,
    autoBeats: false,
  },
};
function Root() {
  return (
    <Composition
      id="KemokemCreative"
      component={CreativeComposition}
      width={1080}
      height={1920}
      fps={30}
      durationInFrames={30}
      defaultProps={defaults}
      calculateMetadata={({ props }) => ({
        durationInFrames: props.spec.durationFrames,
        width: props.outputAspect === '16:9' ? 1920 : 1080,
        height: props.outputAspect === '16:9' || props.outputAspect === '1:1' ? 1080 : 1920,
      })}
    />
  );
}
registerRoot(Root);
