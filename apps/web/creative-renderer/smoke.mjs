import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const dir = await mkdtemp(join(tmpdir(), 'creative-smoke-'));
const ff = process.env.UGC_FFMPEG || 'ffmpeg';
try {
  execFileSync(ff, [
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=270x480:rate=30',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000',
    '-t',
    '1.2',
    '-c:v',
    'libx264',
    '-threads',
    '1',
    '-c:a',
    'aac',
    '-f',
    'mp4',
    join(dir, 'source-0'),
  ]);
  execFileSync(ff, [
    '-nostdin',
    '-v',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=red:s=200x300',
    '-frames:v',
    '1',
    '-threads',
    '1',
    '-f',
    'image2',
    join(dir, 'product.png'),
  ]);
  await writeFile(join(dir, 'source-1'), await readFile(join(dir, 'product.png')));
  const base = { startFrame: 0, endFrame: 36, x: 45, y: 40, width: 60, animation: 'fade' };
  const recipe = {
    composition: {
      version: 1,
      sourceExportId: '11111111-1111-4111-8111-111111111111',
      durationFrames: 36,
      style: {
        primary: '#111111',
        accent: '#FFDD11',
        text: '#FFFFFF',
        font: 'Inter',
        captions: 'karaoke',
        captionY: 76,
        captionSize: 52,
      },
      tracks: [
        {
          ...base,
          id: 'photo',
          kind: 'photo',
          assetId: 'product',
          width: 25,
          x: 30,
          y: 30,
          animation: 'zoom',
        },
        {
          ...base,
          id: 'chart',
          kind: 'chart',
          text: 'Fixture',
          bars: [
            { label: 'A', value: 2 },
            { label: 'B', value: 3 },
          ],
          width: 55,
          x: 58,
          y: 45,
        },
        { ...base, id: 'cta', kind: 'cta', text: 'Test CTA', startFrame: 20, y: 65, animation: 'beat' },
      ],
      words: [
        { text: 'Test', startFrame: 0, endFrame: 15 },
        { text: 'caption', startFrame: 15, endFrame: 30 },
      ],
      beats: [0, 20],
      autoTranscribe: false,
      autoBeats: false,
    },
    photos: [{ assetId: 'product', fileId: '22222222-2222-4222-8222-222222222222' }],
  };
  if (process.env.UGC_ANIMATION_SMOKE === '1') {
    const { animationPresets } = await import('../../../packages/domain/src/animation.ts');
    const aspect = process.env.UGC_ANIMATION_ASPECT || '9:16';
    assert(['9:16', '16:9', '1:1'].includes(aspect));
    if (process.env.UGC_ANIMATION_ASPECT) recipe.standaloneAspect = aspect;
    recipe.composition.animations = [
      {
        id: 'animation-fixture',
        startFrame: 0,
        endFrame: 36,
        mode: 'replace',
        assets: ['product'],
        config: { ...animationPresets[0].config, aspect },
      },
    ];
    recipe.composition.style.captions = 'none';
    recipe.composition.tracks = [];
    recipe.composition.words = [];
  }
  if (process.env.UGC_ANIMATION_INSERT_SMOKE === '1') {
    const { animationPresets } = await import('../../../packages/domain/src/animation.ts');
    recipe.composition.durationFrames = 66;
    recipe.composition.style.captions = 'none';
    recipe.composition.tracks = [];
    recipe.composition.words = [];
    recipe.composition.beats = [];
    recipe.composition.animations = [
      {
        id: 'insert',
        startFrame: 15,
        endFrame: 45,
        mode: 'replace',
        assets: ['product'],
        config: animationPresets[0].config,
      },
    ];
    recipe.composition.sourceGaps = [{ id: 'insert', startFrame: 15, endFrame: 45 }];
  }
  if (process.env.UGC_ANIMATION_EFFECTS_SMOKE === '1') {
    const { animationPresets, makeAnimationLayer } =
      await import('../../../packages/domain/src/animation.ts');
    execFileSync(ff, [
      '-nostdin',
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=white:s=200x300',
      '-vf',
      'drawbox=x=55:y=65:w=90:h=170:color=red:t=fill',
      '-frames:v',
      '1',
      '-threads',
      '1',
      '-f',
      'image2',
      join(dir, 'source-1.png'),
    ]);
    await writeFile(join(dir, 'source-1'), await readFile(join(dir, 'source-1.png')));
    for (let i = 2; i <= 6; i++) {
      await writeFile(join(dir, 'source-' + i), await readFile(join(dir, 'product.png')));
      recipe.photos.push({ assetId: 'face' + i, fileId: '22222222-2222-4222-8222-222222222222' });
    }
    const config = {
      ...animationPresets[0].config,
      durationFrames: 36,
      background: { kind: 'solid', color: '#000000', secondary: '#000000', angle: 0, slot: 0 },
      layers: [
        makeAnimationLayer('cutout', 'image', {
          slot: 0,
          x: 25,
          y: 50,
          width: 44,
          height: 50,
          motion: 'none',
          shadow: 0,
          startFrame: 0,
          endFrame: 36,
          cutout: { tolerance: 20, feather: 8 },
        }),
        makeAnimationLayer('box', 'box3d', {
          x: 75,
          y: 50,
          width: 26,
          height: 26,
          motion: 'none',
          startFrame: 0,
          endFrame: 36,
        }),
      ],
    };
    recipe.composition.animations = [
      {
        id: 'effects',
        startFrame: 0,
        endFrame: 36,
        mode: 'replace',
        config,
        assets: ['product', 'face2', 'face3', 'face4', 'face5', 'face6'],
      },
    ];
    recipe.composition.tracks = [];
    recipe.composition.words = [];
    recipe.composition.beats = [];
    recipe.composition.style.captions = 'none';
  }
  if (process.env.UGC_VIDEO_STUDIO_SMOKE === '1') {
    const newVideoLayer = (assetId, id, startFrame, endFrame) => ({
      assetId,
      id,
      startFrame,
      endFrame,
      trimBefore: 0,
      x: 50,
      y: 50,
      width: 100,
      height: 100,
      rotation: 0,
      opacity: 1,
      fit: 'contain',
      volume: 1,
      enter: 'none',
      exit: 'none',
      transitionFrames: 12,
    });
    const { animationPresets, makeAnimationLayer } =
      await import('../../../packages/domain/src/animation.ts');
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    recipe.standaloneAspect = '9:16';
    recipe.videoStudio = true;
    recipe.composition.style.captions = 'none';
    recipe.composition.words = [];
    recipe.composition.beats = [];
    recipe.composition.tracks = [];
    for (let i = 0; i < 2; i++) {
      execFileSync(ff, [
        '-nostdin',
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=' + ['blue', 'green'][i] + ':s=270x480:r=30',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=' + [440, 880][i] + ':sample_rate=48000',
        '-t',
        '1.2',
        '-c:v',
        'libx264',
        '-threads',
        '1',
        '-c:a',
        'aac',
        '-f',
        'mp4',
        join(dir, 'source-' + (2 + i)),
      ]);
    }
    recipe.composition.videoLayers = [
      newVideoLayer(ids[0], 'base', 0, 36),
      {
        ...newVideoLayer(ids[1], 'pip', 6, 30),
        width: 35,
        height: 35,
        x: 75,
        y: 75,
        trimBefore: 3,
        volume: 0,
        enter: 'fade',
        exit: 'fade',
        transitionFrames: 5,
      },
    ];
    const config = {
      ...animationPresets[0].config,
      durationFrames: 36,
      background: { kind: 'transparent', color: '#000000', secondary: '#000000', angle: 0, slot: 0 },
      layers: [
        makeAnimationLayer('product', 'image', {
          startFrame: 0,
          endFrame: 36,
          x: 25,
          y: 25,
          width: 30,
          height: 30,
          motion: 'none',
          shadow: 0,
        }),
      ],
    };
    recipe.composition.animations = [
      { id: 'overlay', startFrame: 0, endFrame: 36, mode: 'overlay', config, assets: ['product'] },
    ];
  }
  if (process.env.UGC_CAPTION_SMOKE === '1') {
    const { captionPresets } = await import('../../../packages/domain/src/ugc-captions.ts');
    recipe.composition.style.captionDesign = captionPresets[2].design;
  }
  if (process.env.UGC_CAPTION_P1_SMOKE === '1') {
    const { captionPresets, captionFontUploadSchema } =
      await import('../../../packages/domain/src/ugc-captions.ts');
    const font = await readFile(
      new URL('../node_modules/@fontsource/anton/files/anton-latin-400-normal.woff2', import.meta.url),
    );
    recipe.composition.style.captionDesign = {
      ...captionPresets[4].design,
      motionBlur: 0.7,
      customFont: captionFontUploadSchema.parse({
        name: 'Anton test',
        format: 'woff2',
        data: font.toString('base64'),
        use: 'both',
      }),
    };
    recipe.composition.words[0].animation = 'bounce';
    recipe.composition.words[1].icon = 'emoji-love';
    recipe.composition.words[1].animation = 'slide';
    recipe.composition.captionTranslation = {
      language: 'hi',
      mode: 'bilingual',
      cues: [{ startFrame: 0, endFrame: 30, text: 'अपनी खास खुशबू खोजें' }],
    };
  }
  if (process.env.UGC_CAPTION_P2_SMOKE === '1') {
    const { captionPresets } = await import('../../../packages/domain/src/ugc-captions.ts');
    recipe.composition.style.captionDesign = captionPresets[0].design;
    recipe.composition.words.forEach((w, i) => {
      w.speaker = i % 2;
    });
    recipe.composition.captionSpeakerStyles = [
      { speaker: 0, name: 'Host', preset: 'luxury-editorial', color: '#FFFFFF', y: 64 },
      { speaker: 1, name: 'Guest', preset: 'moving-pill', highlight: '#67E8F9', y: 77 },
    ];
    recipe.composition.captionTranslation = {
      language: 'hi',
      mode: 'bilingual',
      cues: [{ startFrame: 0, endFrame: 30, text: 'अपनी खास खुशबू खोजें' }],
    };
  }
  await writeFile(join(dir, 'creative-recipe.json'), JSON.stringify(recipe));
  execFileSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), 'render.mjs'), dir], {
    stdio: 'inherit',
    timeout: 300000,
  });
  const output = JSON.parse(
    execFileSync(
      process.env.UGC_FFPROBE || 'ffprobe',
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', join(dir, 'creative.mp4')],
      { encoding: 'utf8' },
    ),
  );
  const video = output.streams.find((s) => s.codec_type === 'video');
  const width = recipe.standaloneAspect === '16:9' ? 1920 : 1080;
  const height = recipe.standaloneAspect === '9:16' || !recipe.standaloneAspect ? 1920 : 1080;
  assert.equal(video.width, width);
  assert.equal(video.height, height);
  assert.equal(video.codec_name, 'h264');
  assert(output.streams.some((s) => s.codec_type === 'audio'));
  assert(Math.abs(Number(output.format.duration) - recipe.composition.durationFrames / 30) < 0.15);
  if (process.env.UGC_VIDEO_STUDIO_SMOKE === '1') {
    const rgb = execFileSync(
      ff,
      [
        '-v',
        'error',
        '-ss',
        '0.6',
        '-i',
        join(dir, 'creative.mp4'),
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      { maxBuffer: 1080 * 1920 * 3 + 1024 },
    );
    const at = (x, y) => [...rgb.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3)];
    const base = at(540, 960),
      pip = at(810, 1440),
      product = at(270, 480);
    assert(base[2] > 150 && base[0] < 60, 'Background video retained: ' + base);
    assert(pip[1] > 70 && pip[0] < 60, 'Picture-in-picture video visible: ' + pip);
    assert(product[0] > 150 && product[1] < 60, 'Animation overlay visible: ' + product);
    const pcm = execFileSync(
      ff,
      [
        '-v',
        'error',
        '-i',
        join(dir, 'creative.mp4'),
        '-map',
        '0:a:0',
        '-ac',
        '1',
        '-ar',
        '8000',
        '-f',
        's16le',
        '-',
      ],
      { maxBuffer: 100000 },
    );
    let energy = 0;
    for (let i = 0; i < pcm.length - 1; i += 2) energy += Math.abs(pcm.readInt16LE(i));
    assert(energy > 100000, 'Source audio retained');
    console.log('VIDEO STUDIO PIXEL/AUDIO PASS: source, second video, product animation, original audio');
  }
  if (process.env.UGC_ANIMATION_EFFECTS_SMOKE === '1') {
    const rgb = execFileSync(
      ff,
      [
        '-v',
        'error',
        '-ss',
        '0.6',
        '-i',
        join(dir, 'creative.mp4'),
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        '-',
      ],
      { maxBuffer: 1080 * 1920 * 3 + 1024 },
    );
    const sample = (x, y) => [...rgb.subarray((y * 1080 + x) * 3, (y * 1080 + x) * 3 + 3)];
    const center = sample(270, 960),
      edge = sample(100, 960);
    assert(center[0] > 150 && center[1] < 75, 'Product red center retained: ' + center);
    assert(Math.max(...edge) < 40, 'Flat white background removed: ' + edge);
    console.log('CUTOUT PIXEL PASS: center red retained, background transparent over black');
  }
  const receipt = JSON.parse(await readFile(join(dir, 'creative-result.json'), 'utf8'));
  assert.deepEqual(receipt, recipe.composition);
  console.log('CREATIVE RENDER PASS: ' + width + 'x' + height + ' H.264/AAC, duration, composition receipt');
} finally {
  await rm(dir, { recursive: true, force: true });
}
