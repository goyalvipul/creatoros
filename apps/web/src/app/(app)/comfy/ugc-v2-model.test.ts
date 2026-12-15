import { describe, expect, it } from 'vitest';
import { parseV2, matchAsset, renderReferences } from './ugc-v2-model';
const fixture=()=>({schema_version:'kemokem-ugc/2.0-proposed',campaigns:[{
 id:'mehak_ysl_libre_50ml_natural_v03',brand:'YSL Beauty',product:'Libre Eau de Parfum — original 50 mL spray',creator:'Mehak Thakur',aspectRatio:'9:16',final_duration_sec:32,
 asset_registry:Array.from({length:9},(_,i)=>({id:'A0'+(i+1),kind:i===0?'creator_reference':'generated_scene',path:'frames/a'+(i+1)+'.png'})),
 shared_references:[{asset_id:'A01',role:'identity',target:'model_reference'}],
 segments:[['S01',0,7,'A05','dialogue'],['S03',12,19,'A06','dialogue'],['S04',19,24,'A07','vo'],['S05',24,32,'A09','dialogue']].map(([id,startSec,endSec,first_frame_asset_id,audio_mode])=>({id,startSec,endSec,durationSec:Number(endSec)-Number(startSec),continuity:'shot',inherit_shared:false,first_frame_asset_id,audio_mode,audio_script:'A natural recommendation.',h3_prompt:'Maintain product state.',references:[{asset_id:first_frame_asset_id,role:'approved start',target:'start_frame',order:1},{asset_id:'A03',role:'product side',target:'model_reference',order:2},{asset_id:'A08',role:'expected result',target:'qa_only',order:3}]})),
 edit_inserts:[{id:'S02',asset_id:'A02',startSec:7,endSec:12,audio_mode:'vo',audio_script:'Original Libre.',effect:'Fit original'}]
}]});
describe('V2 production contract',()=>{
 it('preserves five ordered shots, nine assets and the 32 second runtime',()=>{
  const c=parseV2(fixture())[0]!;
  expect(c.shots.map(s=>s.id)).toEqual(['S01','S02','S03','S04','S05']);
  expect(c.assets).toHaveLength(9);expect(c.shots.filter(s=>s.type==='h3')).toHaveLength(4);expect(c.shots.filter(s=>s.mode!=='nat')).toHaveLength(5);expect(c.duration).toBe(32);
 });
 it('retains QA-only assets without passing them to H3; requires explicit binding',()=>{
  const c=parseV2(fixture())[0]!,s=c.shots[0]!;
  expect(()=>renderReferences(c,s)).toThrow('Choose actual H3 binding');
  c.assets=c.assets.map(a=>({...a,fileId:a.id,approved:true}));s.binding='ref';
  expect(renderReferences(c,s).map(r=>r.fileId)).toEqual(['A05','A03']);
  s.binding='i2v';expect(renderReferences(c,s).map(r=>r.fileId)).toEqual(['A05']);
 });
 it('blocks missing approvals, duplicate filename matches and timeline gaps',()=>{
  const c=parseV2(fixture())[0]!;c.shots[0]!.binding='ref';expect(()=>renderReferences(c,c.shots[0]!)).toThrow('Approve');
  const a=c.assets[0]!;expect(matchAsset(a,[{id:'1',fileName:'a1.png'},{id:'2',fileName:'A1.PNG'}])).toBeUndefined();
  expect(matchAsset(a,[{id:'1',fileName:'a1.png'}])).toBe('1');
  const f=fixture();f.campaigns[0]!.edit_inserts[0]!.startSec=8;expect(()=>parseV2(f)).toThrow('Timeline');
 });
});
