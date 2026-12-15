import { describe, expect, it } from 'vitest';
import { ugcAssemblyInput } from './ugc-assembly';

const id = '11111111-1111-4111-8111-111111111111';
const base = {
  projectId: id,
  musicId: id,
  sfxAt: 0,
  disclosure: 'Independent AI-generated concept ad',
  productLabel: 'YSL Libre',
};
describe('UGC assembly input', () => {
  it('accepts an independently rendered dialogue clip and original photo with narration', () => {
    expect(ugcAssemblyInput.safeParse({
      ...base,
      clips: [
        { id: 'S01', duration: 7, jobId: id, mode: 'dialogue' },
        { id: 'S02', duration: 5, photoId: id, mode: 'vo', voiceJobId: id },
      ],
    }).success).toBe(true);
  });
  it('rejects ambiguous sources and missing or duplicate speech', () => {
    expect(ugcAssemblyInput.safeParse({
      ...base, clips: [{ id: 'S01', duration: 7, jobId: id, photoId: id, mode: 'dialogue' }],
    }).success).toBe(false);
    expect(ugcAssemblyInput.safeParse({
      ...base, clips: [{ id: 'S01', duration: 7, jobId: id, mode: 'vo' }],
    }).success).toBe(false);
    expect(ugcAssemblyInput.safeParse({
      ...base, clips: [{ id: 'S01', duration: 7, jobId: id, mode: 'dialogue', voiceJobId: id }],
    }).success).toBe(false);
  });
});

it('allows a speech-only export without background music',()=>{
  const {musicId: _musicId,...withoutMusic}=base;
  expect(ugcAssemblyInput.safeParse({...withoutMusic,clips:[{id:'S01',duration:7,jobId:id,mode:'dialogue'}]}).success).toBe(true);
});

describe('Independent final audio routing',()=>{
  it('retains rendered narration without adding another voice file',()=>{
    expect(ugcAssemblyInput.safeParse({...base,clips:[{id:'S04',duration:5,jobId:id,mode:'vo',editAudio:'clip'}]}).success).toBe(true);
  });
  it('mixes native sound with narration and bounded gain controls',()=>{
    expect(ugcAssemblyInput.safeParse({...base,musicGain:0.2,clips:[{id:'S04',duration:5,jobId:id,mode:'vo',editAudio:'mix',voiceJobId:id,clipGain:0.25,narrationGain:1}]}).success).toBe(true);
    expect(ugcAssemblyInput.safeParse({...base,musicGain:3,clips:[{id:'S04',duration:5,jobId:id,mode:'vo',editAudio:'clip'}]}).success).toBe(false);
  });
  it('rejects duplicate narration on retained clip audio and invalid photo mix',()=>{
    expect(ugcAssemblyInput.safeParse({...base,clips:[{id:'S04',duration:5,jobId:id,mode:'vo',editAudio:'clip',voiceJobId:id}]}).success).toBe(false);
    expect(ugcAssemblyInput.safeParse({...base,clips:[{id:'S02',duration:5,photoId:id,mode:'vo',editAudio:'mix',voiceJobId:id}]}).success).toBe(false);
  });
});
