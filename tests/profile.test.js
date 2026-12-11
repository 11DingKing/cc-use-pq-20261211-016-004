import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {bundle} from '../profile/build.js';
import {budget} from '../profile/budget.js';
import {phases,kind,stability,waterfall} from '../profile/trace.js';

test('both generated bundles have real source mapping, deterministic digests and delayed graph',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'prep-build-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const manifest=await bundle(directory);
  assert.equal(manifest.single.length,1);
  assert.ok(manifest.split.length>1);
  const json=JSON.parse(await readFile(join(directory,'manifest.json'),'utf8'));
  assert.deepEqual(json,manifest);
  for (const [name,list] of Object.entries(manifest)) {
    const urls=new Set(list.map(item=>item.url));
    for (const file of list) {
      const contents=await readFile(join(directory,name,file.url));
      assert.equal(contents.length,file.bytes);
      assert.equal(createHash('sha256').update(contents).digest('hex'),file.sha256);
      assert.ok(file.sources.length>0);
      assert.ok(file.staticImports.every(path=>urls.has(path)));
      assert.ok(file.dynamicImports.every(path=>urls.has(path)));
    }
    const page=await readFile(join(directory,name,'index.html'),'utf8');
    assert.ok(page.includes('src="/main.js"'));
  }
  const comparison=budget(manifest);
  assert.ok(comparison.split.bytes<comparison.single.bytes*.7);
  assert.ok(comparison.split.gzip<comparison.single.gzip);
  assert.deepEqual(comparison.single.urls,['main.js']);
  const initial=manifest.split.filter(file=>comparison.split.urls.includes(file.url));
  assert.ok(initial.every(file=>!file.sources.includes('client/records.js')));
  assert.ok(initial.every(file=>!file.sources.includes('client/forecast.js')));
  const next=await bundle(directory);
  assert.deepEqual(next,manifest);
});

test('traffic aggregation retains unsuccessful requests and correct phase counters',()=>{
  const input=[
    {phase:'entry',path:'/main.js',category:'script',wire:1000,status:200,started:1,durationMs:10},
    {phase:'entry',path:'/api/groups',category:'api',wire:200,status:200,started:1.02,durationMs:4},
    {phase:'materials',path:'/api/group/morning/issue',category:'api',wire:0,error:'aborted',started:4,durationMs:5},
    {phase:'materials',path:'/api/group/morning/issue',category:'api',wire:400,status:200,started:5,durationMs:7},
    {phase:'materials',path:'/api/group/morning/issue',category:'api',wire:100,status:409,started:6,durationMs:8},
  ];
  assert.deepEqual(phases(input),{
    entry:{script:{wire:1000,count:1,failed:0},api:{wire:200,count:1,failed:0}},
    materials:{api:{wire:500,count:3,failed:2}},
  });
  const sorted=waterfall(input.slice().reverse());
  assert.deepEqual(sorted.map(row=>row.atMs),[0,20,3000,4000,5000]);
  assert.equal(sorted[2].error,'aborted');
  assert.equal(sorted.at(-1).status,409);
  assert.equal(sorted[0].started,undefined);
  assert.deepEqual(waterfall([]),[]);
  assert.equal(kind('/api/group/morning/preview'),'plan');
  assert.equal(kind('/api/forecast/morning'),'plan');
  assert.equal(kind('/api/group/morning/materials'),'supply');
  assert.equal(kind('/api/group/morning/stages'),'stages');
  assert.equal(kind('/api/group/morning/lesson/mix'),'lesson');
  assert.equal(kind('/api/group/morning/record'),'record');
  assert.equal(kind('/chunks/records.js'),'script');
});

test('layout metric resets after idle gap and limits long session windows',()=>{
  assert.equal(stability([]),0);
  assert.ok(Math.abs(stability([
    {at:0,value:.01},{at:500,value:.02},{at:1900,value:.04},{at:2000,value:.03},
  ])-.07)<1e-9);
  assert.ok(Math.abs(stability(Array.from({length:12},(_,i)=>({at:i*500,value:.01})))-.1)<1e-9);
  assert.equal(stability([{at:100,value:.03},{at:1100,value:.04}]),.04);
});
