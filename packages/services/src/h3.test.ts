import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildH3Prompt, hardenH3Prompt, h3RenderSettings } from './h3';
import { h3Form } from './h3-form';
import { findH3ShotOutput } from './h3-shot-assembly';

const graph = JSON.parse(
  readFileSync(
    new URL('../../../docs/comfy/MINIMAX H3 Motion Context FINAL API.json', import.meta.url),
    'utf8',
  ),
) as Record<string, { class_type?: string; inputs?: Record<string, unknown> }>;

describe('Serial H3 shot completion', () => {
  it('recognizes a saved MP4, prioritizes node 25 and falls back to another video node', () => {
    const preview = { node: '7', filename: 'preview.png', subfolder: '', type: 'output' };
    const alternate = { node: '12', filename: 'alternate.MP4', subfolder: '', type: 'output' };
    const finished = {
      node: '25',
      filename: 'cos1cf8db5b65bf_00001_.mp4',
      subfolder: 'easy_media/projects/out',
      type: 'output',
    };
    expect(findH3ShotOutput([preview, alternate, finished])).toEqual(finished);
    expect(findH3ShotOutput([preview, alternate])).toEqual(alternate);
    expect(findH3ShotOutput([preview])).toBeUndefined();
  });
});

describe('MiniMax H3 graph', () => {
  it('writes a fresh shot and drops the unused song trim', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'cosabc123',
      seed: 7,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'Look at <Picture 1>.',
          images: [{ name: 'mehak.png', shared: true }],
          audioName: 'a.wav',
          durationSec: 8.88,
        },
        {
          continuity: 'context',
          taskMode: 'ref',
          prompt: 'Keep talking.',
          images: [{ name: 'mehak.png', shared: true }],
          audioName: 'b.wav',
          durationSec: 8,
        },
      ],
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1,
      audioLocked: true,
    });
    expect(prompt['21']?.inputs?.suppress_default_preview).toBe(false);
    expect(graph['21']?.inputs?.suppress_default_preview).toBe(true);
    expect(prompt['37']).toBeUndefined();
    expect(prompt['38']).toBeUndefined();
    expect(prompt['11']?.inputs?.unet_name).toBe('Minimax-h3_Singularity_ref2va_v1.3_int8.safetensors');
    expect(prompt['25']?.inputs?.['input_mode.video']).toEqual(['17', 0]);
    expect(prompt['15']?.inputs?.project_name).toBe('cosabc123');
    expect(prompt['15']?.inputs?.seed).toBe(7);
    const saved = JSON.parse(String(prompt['17']?.inputs?.project_data));
    expect(saved.project_name).toBe('cosabc123');
    expect(saved.clips).toEqual([]);
    expect(JSON.stringify(saved)).not.toContain('longtake_demo');
    const track = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      total_length: number;
      tracks: {
        type: string;
        segments: { start_frame: number; end_frame: number; content: Record<string, unknown> }[];
      }[];
    };
    expect(track.total_length).toBe(Math.round(8.88 * 24) + Math.round(8 * 24));
    const task = track.tracks.find((t) => t.type === 'task')!;
    expect(task.segments[0]?.content.continuity_mode).toBe('shot');
    expect(task.segments[1]?.content.continuity_mode).toBe('context');
    expect(task.segments[0]?.content.user_prompt).toBe(hardenH3Prompt('Look at <Picture 1>.'));
    expect(prompt['29']?.inputs?.['resolution.aspect_ratio']).toBe('9:16 (Portrait Widescreen)');
    const wide = buildH3Prompt(graph, {
      projectName: 'coswide',
      seed: 1,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'Wide.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: null,
          durationSec: 8,
        },
      ],
      aspectRatio: '16:9 (Landscape Widescreen)',
      megapixels: 1,
      audioLocked: false,
    });
    expect(wide['29']?.inputs?.['resolution.aspect_ratio']).toBe('16:9 (Widescreen)');
    expect(prompt['29']?.inputs?.['resolution.megapixels']).toBe(1);
    expect(task.segments[1]?.content.user_prompt).toBe(hardenH3Prompt('Keep talking.'));
    expect(task.segments[0]?.content.ref_image_size).toBe('max');
    expect(task.segments[0]?.content.task_mode).toBe('ref');
    expect(
      (task.segments[1]?.content.images as { shared_reference_copy?: boolean }[])[0]?.shared_reference_copy,
    ).toBe(true);
    expect((task.segments[0]?.content.images as { file_name: string }[])[0]?.file_name).toBe('mehak.png');
    const audio = track.tracks.find((t) => t.type === 'audio')! as {
      audio_locked?: boolean;
      segments: { content: Record<string, unknown> }[];
    };
    expect(audio.audio_locked).toBe(true);
    expect(audio.segments.map((s) => s.content.file_name)).toEqual(['a.wav', 'b.wav']);
    expect(Number(audio.segments[0]?.content.duration)).toBeCloseTo(Math.round(8.88 * 24) / 24, 5);
    expect(graph['37']).toBeDefined();
  });

  it('leaves the audio track empty and unlocked when no file is attached', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'cosnone',
      seed: 1,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          refImageSize: 'match',
          prompt: 'She talks.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: null,
          durationSec: 8,
        },
      ],
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1,
      audioLocked: true,
    });
    const track = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      tracks: { type: string; audio_locked?: boolean; segments: unknown[] }[];
    };
    const audio = track.tracks.find((t) => t.type === 'audio')!;
    expect(audio.segments).toEqual([]);
    expect(audio.audio_locked).toBe(false);
    const task = track.tracks.find((t) => t.type === 'task')! as {
      segments: { content: { ref_image_size?: string } }[];
    };
    expect(task.segments[0]?.content.ref_image_size).toBe('match');
  });

  it('places only the trimmed audio length on the segment', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'costrim',
      seed: 1,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'She sings.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: 'slice.flac',
          durationSec: 8,
          audioSpanSec: 3,
        },
      ],
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1,
      audioLocked: true,
    });
    const track = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      tracks: {
        type: string;
        segments: {
          start_frame: number;
          end_frame: number;
          content: { duration?: number; file_name?: string };
        }[];
      }[];
    };
    const task = track.tracks.find((t) => t.type === 'task')!;
    const audio = track.tracks.find((t) => t.type === 'audio')!;
    expect(task.segments[0]?.end_frame).toBe(Math.round(8 * 24));
    expect(audio.segments[0]?.start_frame).toBe(0);
    expect(audio.segments[0]?.end_frame).toBe(Math.round(3 * 24));
    expect(audio.segments[0]?.content.file_name).toBe('slice.flac');
    const video = track.tracks.find((t) => t.type === 'video')!;
    expect(video.segments).toEqual([]);
    expect(audio.segments[0]?.content.duration).toBeCloseTo(3, 2);
  });

  it('puts a trimmed reference video on the video track and locks it only when every segment has one', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'cosmove',
      seed: 1,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'Follow the reference.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: 'a.wav',
          videoName: 'move.mp4',
          durationSec: 8,
          videoSpanSec: 4,
        },
        {
          continuity: 'context',
          taskMode: 'ref',
          prompt: 'Keep going.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: null,
          durationSec: 6,
        },
      ],
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1,
      audioLocked: true,
      videoLocked: true,
    });
    const track = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      tracks: {
        type: string;
        audio_locked?: boolean;
        segments: {
          start_frame: number;
          end_frame: number;
          content: { media_type?: string; file_name?: string };
        }[];
      }[];
    };
    const video = track.tracks.find((t) => t.type === 'video')!;
    const audio = track.tracks.find((t) => t.type === 'audio')!;
    expect(video.segments).toHaveLength(1);
    expect(video.segments[0]?.content.media_type).toBe('video');
    expect(video.segments[0]?.content.file_name).toBe('move.mp4');
    expect(video.segments[0]?.end_frame).toBe(Math.round(4 * 24));
    expect(video.audio_locked).toBe(false);
    // The first audio clip is locked even though the second task has no audio.
    // Easy-Media checks overlapping frames and lets task two generate sound.
    expect(audio.audio_locked).toBe(true);
  });

  it('sends a different song slice and a different motion clip on two segments', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'cosdance',
      seed: 3,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'First step.',
          images: [{ name: 'mehak.png', shared: true }],
          audioName: 'song-a.flac',
          audioSpanSec: 8.2,
          videoName: 'dance-a.mp4',
          videoSpanSec: 8.2,
          durationSec: 10.5,
        },
        {
          continuity: 'context',
          taskMode: 'ref',
          prompt: 'Second step.',
          images: [{ name: 'mehak.png', shared: true }],
          audioName: 'song-b.flac',
          audioSpanSec: 7.8,
          videoName: 'dance-b.mp4',
          videoSpanSec: 7.8,
          durationSec: 9,
        },
      ],
      aspectRatio: '16:9 (Widescreen)',
      megapixels: 1,
      audioLocked: true,
      videoLocked: true,
    });
    const track = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      tracks: {
        type: string;
        audio_locked?: boolean;
        segments: {
          start_frame: number;
          end_frame: number;
          content: { file_name?: string; media_type?: string };
        }[];
      }[];
    };
    const audio = track.tracks.find((item) => item.type === 'audio')!;
    const video = track.tracks.find((item) => item.type === 'video')!;
    expect(audio.segments.map((segment) => segment.content.file_name)).toEqual([
      'song-a.flac',
      'song-b.flac',
    ]);
    expect(video.segments.map((segment) => segment.content.file_name)).toEqual([
      'dance-a.mp4',
      'dance-b.mp4',
    ]);
    expect(audio.segments[0]?.end_frame).toBe(Math.round(8.2 * 24));
    expect(audio.segments[1]?.start_frame).toBe(Math.round(10.5 * 24));
    expect(video.segments[1]?.start_frame).toBe(Math.round(10.5 * 24));
    expect(audio.audio_locked).toBe(true);
    expect(video.audio_locked).toBe(true);
    expect(video.segments[0]?.content.media_type).toBe('video');
  });
  it('locks only the task with locked source audio while an empty task generates sound', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'cos-partial-lock',
      seed: 8,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'Sing.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: 'vocal.wav',
          audioLocked: true,
          durationSec: 8,
        },
        {
          continuity: 'context',
          taskMode: 'ref',
          prompt: 'Listen.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: null,
          audioLocked: false,
          durationSec: 8,
        },
      ],
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1,
      audioLocked: true,
    });
    const track = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      tracks: {
        type: string;
        audio_locked?: boolean;
        segments: { start_frame: number; end_frame: number; content: { file_name?: string } }[];
      }[];
    };
    const audio = track.tracks.find((t) => t.type === 'audio')!;
    expect(audio.audio_locked).toBe(true);
    expect(audio.segments).toHaveLength(1);
    expect(audio.segments[0]?.start_frame).toBe(0);
    expect(audio.segments[0]?.end_frame).toBe(8 * 24);
    expect(audio.segments[0]?.content.file_name).toBe('vocal.wav');
  });

  it('keeps an unlocked audio reference separate from exact locked audio', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'cos-mixed',
      seed: 9,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'Perform verse.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: 'verse.wav',
          audioLocked: true,
          durationSec: 8,
        },
        {
          continuity: 'context',
          taskMode: 'ref',
          prompt: 'React with new sound.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: 'ambient.wav',
          audioLocked: false,
          durationSec: 8,
        },
      ],
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1,
      audioLocked: true,
    });
    const data = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      tracks: {
        type: string;
        audio_locked?: boolean;
        segments: { start_frame: number; content: { file_name?: string } }[];
      }[];
    };
    const audio = data.tracks.filter((t) => t.type === 'audio');
    expect(audio).toHaveLength(2);
    expect(audio[0]?.audio_locked).toBe(true);
    expect(audio[0]?.segments.map((s) => s.content.file_name)).toEqual(['verse.wav']);
    expect(audio[1]?.audio_locked).toBe(false);
    expect(audio[1]?.segments.map((s) => s.content.file_name)).toEqual(['ambient.wav']);
    expect(audio[1]?.segments[0]?.start_frame).toBe(8 * 24);
  });

  it('unlocked audio stays a reference track and is not copied as exact output', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'cos-unlocked',
      seed: 1,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'Speak.',
          images: [{ name: 'mehak.png', shared: false }],
          audioName: 'guide.wav',
          audioLocked: false,
          durationSec: 8,
        },
      ],
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1,
      audioLocked: true,
    });
    const data = JSON.parse(String(prompt['29']?.inputs?.track_data)) as {
      tracks: { type: string; audio_locked?: boolean; segments: unknown[] }[];
    };
    const audio = data.tracks.filter((t) => t.type === 'audio');
    expect(audio).toHaveLength(1);
    expect(audio[0]?.audio_locked).toBe(false);
    expect(audio[0]?.segments).toHaveLength(1);
  });
});

describe('project render settings', () => {
  const segments = [
    {
      continuity: 'shot' as const,
      taskMode: 'ref' as const,
      prompt: 'Test',
      images: [],
      audioName: null,
      durationSec: 4,
    },
  ];
  it('forwards selected megapixels, aspect and upscale and writes matching combine dimensions', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'wide',
      seed: 7,
      segments,
      aspectRatio: '16:9 (Widescreen)',
      megapixels: 1.2,
      upscaleBy: 1.25,
      samplingMode: 'dual',
      audioLocked: false,
    });
    expect(prompt['29']?.inputs?.resolution).toBe('width x height (megapixels)');
    expect(prompt['29']?.inputs?.['resolution.megapixels']).toBe(1.2);
    expect(prompt['29']?.inputs?.['resolution.aspect_ratio']).toBe('16:9 (Widescreen)');
    expect(prompt['15']?.inputs?.upscale_by).toBe(1.25);
    expect(prompt['15']?.inputs?.sampling_mode).toBe('dual');
    expect(JSON.parse(String(prompt['17']?.inputs?.project_data))).toMatchObject({
      width: 1888,
      height: 1024,
    });
  });
  it('passes the fixed portrait preset without inactive megapixel widgets', () => {
    const prompt = buildH3Prompt(graph, {
      projectName: 'portrait',
      seed: 7,
      segments,
      aspectRatio: '9:16 (Portrait Widescreen)',
      megapixels: 1.5,
      resolution: '864 x 1536 (9:16)',
      upscaleBy: 1.1,
      samplingMode: 'single',
      audioLocked: false,
    });
    expect(prompt['29']?.inputs?.resolution).toBe('864 x 1536 (9:16)');
    expect(prompt['29']?.inputs?.['resolution.megapixels']).toBeUndefined();
    expect(prompt['15']?.inputs?.upscale_by).toBe(1.1);
    expect(JSON.parse(String(prompt['17']?.inputs?.project_data))).toMatchObject({
      width: 864,
      height: 1536,
    });
    expect(graph['15']?.inputs?.upscale_by).toBe(1.5);
  });
});

describe('SelfLift and Passthrough project modes', () => {
  const segment = {
    continuity: 'shot' as const,
    taskMode: 'ref' as const,
    prompt: 'Test',
    images: [],
    audioName: null,
    durationSec: 4,
  };
  const base = { projectName: 'test', seed: 7, aspectRatio: '16:9', megapixels: 1, audioLocked: false };
  it('passes the active SelfLift dynamic inputs and shared tiling', () => {
    const prompt = buildH3Prompt(graph, {
      ...base,
      segments: [segment],
      samplingMode: 'selflift',
      transitionRatio: 0.75,
      lowresScale: 0.5,
      highresTiling: true,
      tileCount: 3,
    });
    expect(prompt['15']?.inputs).toMatchObject({
      sampling_mode: 'selflift',
      'sampling_mode.transition_ratio': 0.75,
      'sampling_mode.lowres_scale': 0.5,
      enabled_tiling: 'true',
      'enabled_tiling.tile_count': 3,
    });
    const single = buildH3Prompt(prompt, {
      ...base,
      segments: [segment],
      samplingMode: 'single',
      highresTiling: true,
    });
    expect(single['15']?.inputs?.['sampling_mode.lowres_scale']).toBeUndefined();
    expect(single['15']?.inputs?.['enabled_tiling.tile_count']).toBeUndefined();
  });
  it('requires footage and accepts a video-only passthrough segment', () => {
    expect(() =>
      buildH3Prompt(graph, { ...base, segments: [segment], samplingMode: 'passthrough' }),
    ).toThrow();
    const prompt = buildH3Prompt(graph, {
      ...base,
      segments: [{ ...segment, videoName: 'existing.mp4' }],
      samplingMode: 'passthrough',
      videoLocked: true,
    });
    expect(prompt['15']?.inputs?.sampling_mode).toBe('passthrough');
    expect(prompt['29']?.inputs?.track_data).toContain('existing.mp4');
  });
});

describe('standalone H3 render configuration', () => {
  it('preserves the legacy automation defaults when fields are omitted', () => {
    expect(h3RenderSettings({ aspectRatio: '9:16', megapixels: 1 })).toMatchObject({
      samplingMode: 'single',
      upscaleBy: 1.5,
      highresTiling: false,
      resolution: 'width x height (megapixels)',
    });
  });
  it('passes standalone controls through the shared API schema to the graph', () => {
    const form = h3Form.parse({
      projectId: null,
      workerId: null,
      imageFileId: null,
      imageUploadName: null,
      imageUploadWorkerId: null,
      prompt: '',
      aspectRatio: '16:9',
      megapixels: 1.2,
      audioLocked: true,
      shareAudio: false,
      segments: [],
      resolution: '1536 x 864 (16:9)',
      samplingMode: 'selflift',
      upscaleBy: 1.7,
      transitionRatio: 0.4,
      lowresScale: 0.5,
      highresTiling: true,
      tileCount: 3,
    });
    const config = h3RenderSettings(form);
    const prompt = buildH3Prompt(graph, {
      ...config,
      projectName: 'standalone',
      seed: 7,
      segments: [
        {
          continuity: 'shot',
          taskMode: 'ref',
          prompt: 'Test',
          images: [{ name: 'ref.png', shared: false }],
          audioName: null,
          durationSec: 5,
        },
      ],
      audioLocked: true,
    });
    expect(prompt['15']?.inputs).toMatchObject({
      sampling_mode: 'selflift',
      upscale_by: 1.7,
      'sampling_mode.transition_ratio': 0.4,
      'sampling_mode.lowres_scale': 0.5,
      enabled_tiling: 'true',
      'enabled_tiling.tile_count': 3,
    });
    expect(prompt['29']?.inputs?.resolution).toBe('1536 x 864 (16:9)');
    expect(prompt['29']?.inputs?.['resolution.megapixels']).toBeUndefined();
  });
  it('rejects incompatible fixed dimensions and preserves other supported aspect ratios', () => {
    expect(() =>
      h3RenderSettings({ aspectRatio: '9:16', megapixels: 1, resolution: '1536 x 864 (16:9)' }),
    ).toThrow();
    expect(h3RenderSettings({ aspectRatio: '1:1 (Square)', megapixels: 0.8 }).aspectRatio).toBe(
      '1:1 (Square)',
    );
  });
});

describe('H3 prompt timing contract', () => {
  it('uses positive cadence language without slow-motion trigger wording', () => {
    const prompt = hardenH3Prompt('Match the attached motion reference.');
    expect(prompt).toContain('one-to-one real-time playback');
    expect(prompt).toContain('\n\nH3 TIMING CONTRACT:');
    expect(prompt).not.toMatch(/slow motion|normal human speed|time stretching/i);
  });
});
