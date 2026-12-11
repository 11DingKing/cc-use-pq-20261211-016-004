import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {counter} from '../counter/book.js';
import {serve} from '../counter/http.js';
import {fixture,operator,reject,conservation} from './helpers.js';

function reservedPair(model,familyCount=3) {
  const morning=operator(model);
  const family=operator(model,'family');
  morning.plan(4);
  morning.action('reserve');
  family.plan(familyCount);
  family.action('reserve');
  return {morning,family};
}

function bind(model,key='bind-key-1') {
  const revisions=Object.fromEntries(['morning','family'].map(id=>[id,model.group(id).revision]));
  return model.bind(key,{groups:['morning','family'],revisions});
}

function sharedIssue(model,lot,key='shared-issue-'+lot) {
  const session=model.session('joint-1');
  return model.sessionSubmit('joint-1','issue',key,{lot,revision:session.revision});
}

function sharedStep(model,step,key='shared-step-'+step) {
  const session=model.session('joint-1');
  return model.sessionSubmit('joint-1','step',key,{step,revision:session.revision});
}

function sharedIssueAll(model) {
  for (const row of model.session('joint-1').allocation) {
    if (!row.issued) sharedIssue(model,row.lot,'shared-all-'+row.lot);
  }
}

test('binding refuses ineligible groups and keeps every group untouched',t=>{
  const model=fixture(t);
  const morning=operator(model);
  morning.plan(4);
  morning.action('reserve');
  const revisions=id=>model.group(id).revision;
  reject('bad_groups',()=>model.bind('key-one-',{groups:['morning'],revisions:{morning:revisions('morning')}}));
  reject('bad_groups',()=>model.bind('key-two-',{groups:['morning','morning'],revisions:{morning:revisions('morning')}}));
  reject('missing_group',()=>model.bind('key-three',{groups:['morning','unknown'],revisions:{morning:revisions('morning')}}));
  reject('not_reserved',()=>model.bind('key-four-',{groups:['morning','family'],revisions:{morning:revisions('morning'),family:revisions('family')}}));
  reject('stale_group',()=>model.bind('key-five-',{groups:['morning','family'],revisions:{morning:99,family:0}}));
  const market=operator(model,'market');
  market.action('reserve');
  reject('menu_mismatch',()=>model.bind('key-six--',{groups:['morning','market'],revisions:{morning:revisions('morning'),market:revisions('market')}}));
  assert.equal(model.sessions().length,0);
  assert.equal(model.group('morning').history.length,2);
  assert.equal(model.group('family').revision,0);
  conservation(model);
});

test('binding locks one shared teacher portion by lot arrival with exact conservation',t=>{
  const model=fixture(t);
  reservedPair(model);
  const before=model.group('morning').allocation;
  const result=bind(model);
  assert.equal(result.id,'joint-1');
  assert.equal(result.revision,0);
  const session=model.session('joint-1');
  assert.deepEqual(session.members,['morning','family']);
  assert.deepEqual(session.allocation,[
    {food:'flour',lot:'F-B',grams:80,issued:0},
    {food:'water',lot:'W-A',grams:45,issued:0},
    {food:'greens',lot:'G-A',grams:20,issued:0},
    {food:'greens',lot:'G-B',grams:20,issued:0},
    {food:'oil',lot:'O-A',grams:5,issued:0},
  ]);
  assert.deepEqual(model.group('morning').allocation,before);
  assert.equal(model.group('morning').session,'joint-1');
  assert.equal(model.group('morning').revision,3);
  assert.equal(model.group('family').revision,3);
  assert.equal(model.group('morning').history.at(-1).kind,'bind');
  const flour=model.supply().find(row=>row.id==='flour');
  assert.deepEqual([flour.held,flour.issued,flour.free],[640,0,340]);
  const detail=model.stockDetail('flour');
  assert.deepEqual(detail.lots.map(row=>[row.id,row.held,row.issued,row.free]),
    [['F-A',280,0,0],['F-B',360,0,340]]);
  const shared=detail.demand.rows.find(row=>row.group==='joint-1');
  assert.deepEqual([shared.wanted,shared.held,shared.issued],[80,80,0]);
  conservation(model);
  reject('in_session',()=>bind(model,'bind-key-2'));
  reject('in_session',()=>operator(model).plan(5));
});

test('binding fails with 409 and no changes when free stock cannot cover the shared portion',t=>{
  const model=fixture(t);
  const morning=operator(model);
  const family=operator(model,'family');
  morning.plan(7);
  morning.action('reserve');
  family.plan(5);
  family.action('reserve');
  const before={morning:model.group('morning'),family:model.group('family'),supply:model.supply()};
  let failure=null;
  try {
    bind(model);
  } catch (error) {
    failure=error;
  }
  assert.equal(failure.code,'shortage');
  assert.equal(failure.status,409);
  assert.equal(failure.facts.shortages.find(row=>row.food==='flour').missing,60);
  assert.deepEqual(model.group('morning'),before.morning);
  assert.deepEqual(model.group('family'),before.family);
  assert.deepEqual(model.supply(),before.supply);
  assert.equal(model.sessions().length,0);
  conservation(model);
});

test('shared teacher lots issue exactly once, never per participating group',t=>{
  const model=fixture(t);
  reservedPair(model);
  bind(model);
  sharedIssue(model,'F-B');
  const flour=model.supply().find(row=>row.id==='flour');
  assert.deepEqual([flour.held,flour.issued,flour.free],[560,80,340]);
  reject('issued',()=>sharedIssue(model,'F-B','shared-issue-again'));
  reject('missing_lot',()=>sharedIssue(model,'F-A','shared-issue-missing'));
  assert.equal(model.supply().find(row=>row.id==='flour').issued,80);
  const detail=model.stockDetail('flour');
  assert.deepEqual(detail.lots.find(row=>row.id==='F-B').issued,80);
  assert.equal(detail.demand.rows.find(row=>row.group==='joint-1').issued,80);
  conservation(model);
});

test('teacher demo steps need shared materials issued and the previous shared step',t=>{
  const model=fixture(t);
  reservedPair(model);
  bind(model);
  reject('not_ready',()=>sharedStep(model,'mix'));
  sharedIssue(model,'F-B');
  reject('not_ready',()=>sharedStep(model,'mix'));
  sharedIssue(model,'W-A');
  reject('not_ready',()=>sharedStep(model,'fold'));
  sharedStep(model,'mix');
  assert.ok(model.session('joint-1').done.mix);
  reject('not_ready',()=>sharedStep(model,'mix','shared-step-mix-repeat'));
  reject('not_ready',()=>sharedStep(model,'tell'));
  sharedIssue(model,'G-A');
  sharedIssue(model,'O-A');
  reject('not_ready',()=>sharedStep(model,'fold'));
  sharedIssue(model,'G-B');
  sharedStep(model,'fold');
  sharedStep(model,'tell');
  assert.equal(Object.keys(model.session('joint-1').done).length,3);
  conservation(model);
});

test('member steps wait for the shared demo while faster groups move on their own',t=>{
  const model=fixture(t);
  const {morning}=reservedPair(model);
  bind(model);
  morning.issueAll();
  reject('not_ready',()=>morning.action('step',{step:'mix'}));
  const stages=model.stages('morning');
  assert.equal(stages.steps.find(row=>row.id==='mix').shared,true);
  assert.deepEqual(stages.summary.blocked.find(row=>row.id==='mix').shared,true);
  sharedIssue(model,'F-B');
  sharedIssue(model,'W-A');
  sharedStep(model,'mix');
  morning.action('step',{step:'mix'});
  assert.equal(model.stages('morning').steps.find(row=>row.id==='fold').shared,true);
  reject('not_ready',()=>morning.action('step',{step:'fold'}));
  const family=model.stages('family');
  assert.equal(family.steps.find(row=>row.id==='mix').allowed,false);
  conservation(model);
});

test('a member finishing keeps the session for slower groups and snapshots the shared evidence',t=>{
  const model=fixture(t);
  const {morning}=reservedPair(model);
  bind(model);
  sharedIssueAll(model);
  for (const step of ['mix','fold','tell']) sharedStep(model,step);
  morning.issueAll();
  for (const step of ['mix','fold','tell']) morning.action('step',{step});
  morning.action('finish');
  const record=model.record('morning');
  assert.equal(record.session.id,'joint-1');
  assert.deepEqual(record.session.materials.map(row=>[row.food,row.grams]),
    [['flour',80],['water',45],['greens',40],['oil',5]]);
  assert.deepEqual(record.session.materials[0].lots,[{lot:'F-B',issued:80}]);
  assert.ok(record.session.completed.every(row=>row.at));
  assert.deepEqual(record.materials[0].lots,[{lot:'F-A',issued:280},{lot:'F-B',issued:40}]);
  const slip=model.printable('morning');
  assert.ok(slip.includes('备料明细（本组学员实操）'));
  assert.ok(slip.includes('F-A · 280 g'));
  assert.ok(slip.includes('联堂合演 · joint-1（面团折叠示范）'));
  assert.ok(slip.includes('讲台共用示范料'));
  assert.ok(slip.includes('F-B · 80 g'));
  assert.ok(slip.includes('讲台示范环节'));
  assert.ok(slip.includes('辨识面团 · '+record.session.completed[0].at));
  assert.equal(model.group('family').state,'reserved');
  assert.equal(model.session('joint-1').members.length,2);
  const flour=model.supply().find(row=>row.id==='flour');
  assert.deepEqual([flour.held,flour.issued,flour.free],[240,400,340]);
  conservation(model);
});

test('a member with no issued student lots exits and releases only its own reservation',t=>{
  const model=fixture(t);
  reservedPair(model);
  bind(model);
  sharedIssue(model,'F-B');
  sharedIssue(model,'W-A');
  sharedStep(model,'mix');
  const family=operator(model,'family');
  family.action('cancel');
  assert.equal(model.group('family').state,'draft');
  assert.equal(model.group('family').session,null);
  assert.deepEqual(model.group('family').allocation,[]);
  const session=model.session('joint-1');
  assert.deepEqual(session.members,['morning']);
  assert.deepEqual(session.done.mix,model.session('joint-1').done.mix);
  assert.equal(session.allocation.find(row=>row.lot==='F-B').issued,80);
  const flour=model.supply().find(row=>row.id==='flour');
  assert.deepEqual([flour.held,flour.issued,flour.free],[320,80,580]);
  const water=model.supply().find(row=>row.id==='water');
  assert.deepEqual([water.held,water.issued,water.free],[180,45,1275]);
  conservation(model);
  const history=model.history('family').map(row=>row.kind);
  assert.deepEqual(history.slice(-2),['leave','cancel']);
});

test('the last exit dissolves the session only while no shared lot was issued',t=>{
  const model=fixture(t);
  reservedPair(model);
  bind(model);
  operator(model,'family').action('cancel');
  assert.deepEqual(model.session('joint-1').members,['morning']);
  operator(model).action('cancel');
  assert.equal(model.session('joint-1'),null);
  assert.equal(model.supply().find(row=>row.id==='flour').held,0);
  assert.equal(model.supply().find(row=>row.id==='water').held,0);
  conservation(model);
});

test('shared commitments survive the last exit once any shared lot was issued',t=>{
  const model=fixture(t);
  reservedPair(model);
  bind(model);
  sharedIssue(model,'F-B');
  operator(model,'family').action('cancel');
  operator(model).action('cancel');
  const session=model.session('joint-1');
  assert.deepEqual(session.members,[]);
  const flour=model.supply().find(row=>row.id==='flour');
  assert.deepEqual([flour.held,flour.issued,flour.free],[0,80,900]);
  const water=model.supply().find(row=>row.id==='water');
  assert.deepEqual([water.held,water.issued,water.free],[45,0,1455]);
  conservation(model);
});

test('unbinding returns the unissued shared portion and keeps member reservations',t=>{
  const model=fixture(t);
  reservedPair(model);
  bind(model);
  const session=model.session('joint-1');
  const result=model.sessionSubmit('joint-1','unbind','unbind-key',{revision:session.revision});
  assert.equal(result.dissolved,true);
  assert.equal(model.session('joint-1'),null);
  for (const id of ['morning','family']) {
    assert.equal(model.group(id).state,'reserved');
    assert.equal(model.group(id).session,null);
    assert.ok(model.group(id).allocation.length>0);
    assert.equal(model.history(id).at(-1).kind,'unbind');
  }
  const flour=model.supply().find(row=>row.id==='flour');
  assert.deepEqual([flour.held,flour.issued,flour.free],[560,0,420]);
  conservation(model);
});

test('unbinding is refused once any shared lot was issued',t=>{
  const model=fixture(t);
  reservedPair(model);
  bind(model);
  sharedIssue(model,'F-B');
  const session=model.session('joint-1');
  reject('shared_issued',()=>model.sessionSubmit('joint-1','unbind','unbind-late',{revision:session.revision}));
  assert.ok(model.session('joint-1'));
  conservation(model);
});

test('bind and shared actions replay their original receipts',t=>{
  const model=fixture(t);
  reservedPair(model);
  const input={groups:['morning','family'],
    revisions:Object.fromEntries(['morning','family'].map(id=>[id,model.group(id).revision]))};
  const first=model.bind('bind-key-1',input);
  const replay=model.bind('bind-key-1',input);
  assert.deepEqual(replay,{...first,reused:true});
  assert.equal(model.sessions().length,1);
  const issueInput={lot:'F-B',revision:0};
  const issue=model.sessionSubmit('joint-1','issue','shared-issue-F-B',issueInput);
  const again=model.sessionSubmit('joint-1','issue','shared-issue-F-B',issueInput);
  assert.deepEqual(again,{...issue,reused:true});
  assert.equal(model.supply().find(row=>row.id==='flour').issued,80);
  reject('different_request',()=>model.bind('bind-key-1',{groups:['morning','market'],revisions:{}}));
  reject('different_request',()=>model.sessionSubmit('joint-1','issue','shared-issue-F-B',{lot:'W-A',revision:0}));
  conservation(model);
});

test('joint state and records survive a service restart',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'workshop-joint-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const database=join(directory,'work.sqlite');
  const first=counter(database,()=>new Date(Date.UTC(2026,11,11)));
  const morning=operator(first);
  const family=operator(first,'family');
  morning.plan(4);
  morning.action('reserve');
  family.plan(3);
  family.action('reserve');
  const revisions=Object.fromEntries(['morning','family'].map(id=>[id,first.group(id).revision]));
  const locked=first.bind('persist-bind',{groups:['morning','family'],revisions});
  first.sessionSubmit('joint-1','issue','persist-issue',{lot:'F-B',revision:0});
  first.sessionSubmit('joint-1','issue','persist-issue-w',{lot:'W-A',revision:1});
  first.sessionSubmit('joint-1','step','persist-step',{step:'mix',revision:2});
  const before={session:first.session('joint-1'),supply:first.supply(),group:first.group('morning')};
  first.close();
  const second=counter(database,()=>new Date(Date.UTC(2026,11,11)));
  assert.deepEqual(second.session('joint-1'),before.session);
  assert.deepEqual(second.supply(),before.supply);
  assert.deepEqual(second.group('morning'),before.group);
  assert.deepEqual(second.bind('persist-bind',{groups:['morning','family'],revisions}),
    {...locked,reused:true});
  const next=operator(second);
  for (const row of second.session('joint-1').allocation) {
    if (!row.issued) {
      const session=second.session('joint-1');
      second.sessionSubmit('joint-1','issue','persist-'+row.lot,{lot:row.lot,revision:session.revision});
    }
  }
  for (const step of ['fold','tell']) {
    const session=second.session('joint-1');
    second.sessionSubmit('joint-1','step','persist-step-'+step,{step,revision:session.revision});
  }
  next.issueAll();
  for (const step of ['mix','fold','tell']) next.action('step',{step});
  next.action('finish');
  const record=second.record('morning');
  const slip=second.printable('morning');
  conservation(second);
  second.close();
  const last=counter(database);
  try {
    assert.deepEqual(last.record('morning'),record);
    assert.equal(last.printable('morning'),slip);
    assert.equal(last.session('joint-1').members.length,2);
    conservation(last);
  } finally {
    last.close();
  }
});

test('HTTP exposes binding, shared issuing, steps and the joint record text',async t=>{
  const model=fixture(t);
  const server=serve(model,'dist/split');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
  const origin='http://127.0.0.1:'+server.address().port;
  const post=async(path,key,input)=>{
    const response=await fetch(origin+path,{method:'POST',
      headers:{'content-type':'application/json','x-operation':key},body:JSON.stringify(input)});
    return {status:response.status,data:await response.json()};
  };
  const get=async path=>{
    const response=await fetch(origin+path);
    return {status:response.status,data:await response.json()};
  };
  const morning=operator(model);
  const family=operator(model,'family');
  morning.plan(4);
  morning.action('reserve');
  family.plan(3);
  family.action('reserve');
  const empty=await get('/api/sessions');
  assert.deepEqual(empty.data,[]);
  const revisions=Object.fromEntries(['morning','family'].map(id=>[id,model.group(id).revision]));
  const bound=await post('/api/sessions','http-bind',{groups:['morning','family'],revisions});
  assert.equal(bound.status,201);
  assert.equal(bound.data.id,'joint-1');
  const listed=await get('/api/sessions');
  assert.equal(listed.data.length,1);
  assert.equal(listed.data[0].members.length,2);
  assert.equal(listed.data[0].materials.find(row=>row.food==='flour').grams,80);
  assert.equal(listed.data[0].steps.find(row=>row.id==='mix').allowed,false);
  const duplicate=await post('/api/sessions','http-bind',{groups:['morning','family'],revisions});
  assert.equal(duplicate.status,200);
  assert.equal(duplicate.data.reused,true);
  const shortage=await post('/api/sessions','http-bind-2',{groups:['morning','family'],revisions});
  assert.equal(shortage.status,409);
  assert.equal(shortage.data.code,'in_session');
  const issue=await post('/api/session/joint-1/issue','http-issue',{lot:'F-B',revision:0});
  assert.equal(issue.status,201);
  const reissue=await post('/api/session/joint-1/issue','http-issue-2',{lot:'F-B',revision:1});
  assert.equal(reissue.status,409);
  assert.equal(reissue.data.code,'issued');
  const stale=await post('/api/session/joint-1/step','http-step-stale',{step:'mix',revision:0});
  assert.equal(stale.status,409);
  assert.equal(stale.data.code,'stale_group');
  await post('/api/session/joint-1/issue','http-issue-w',{lot:'W-A',revision:1});
  const step=await post('/api/session/joint-1/step','http-step',{step:'mix',revision:2});
  assert.equal(step.status,201);
  const missing=await post('/api/session/joint-9/issue','http-missing',{lot:'F-B',revision:0});
  assert.equal(missing.status,404);
  assert.equal(missing.data.code,'missing_session');
  const stages=await get('/api/group/morning/stages');
  assert.equal(stages.data.session,'joint-1');
  assert.equal(stages.data.steps.find(row=>row.id==='mix').shared,false);
  assert.equal(stages.data.steps.find(row=>row.id==='fold').shared,true);
  for (const row of model.session('joint-1').allocation) {
    if (!row.issued) {
      const session=model.session('joint-1');
      await post('/api/session/joint-1/issue','http-issue-'+row.lot,{lot:row.lot,revision:session.revision});
    }
  }
  for (const stepId of ['fold','tell']) {
    const session=model.session('joint-1');
    await post('/api/session/joint-1/step','http-step-'+stepId,{step:stepId,revision:session.revision});
  }
  morning.issueAll();
  for (const stepId of ['mix','fold','tell']) morning.action('step',{step:stepId});
  morning.action('finish');
  const record=await get('/api/group/morning/record');
  assert.equal(record.data.session.id,'joint-1');
  const slip=await fetch(origin+'/api/group/morning/record.txt');
  const text=await slip.text();
  assert.ok(text.includes('讲台共用示范料'));
  assert.ok(text.includes('F-B · 80 g'));
  conservation(model);
});
