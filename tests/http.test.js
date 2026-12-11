import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {counter} from '../counter/book.js';
import {serve} from '../counter/http.js';
import {fixture,operator,conservation,reject} from './helpers.js';

async function app(t) {
  const model=fixture(t);
  const server=serve(model,'dist/split');
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())));
  const origin='http://127.0.0.1:'+server.address().port;
  async function post(group,action,key,input) {
    const response=await fetch(origin+'/api/group/'+group+'/'+action,{
      method:'POST',headers:{'content-type':'application/json','x-operation':key},
      body:JSON.stringify(input),
    });
    return {status:response.status,data:await response.json()};
  }
  async function get(path) {
    const response=await fetch(origin+path);
    return {status:response.status,data:await response.json()};
  }
  return {model,post,get,origin};
}

test('HTTP list, preview, forecast and materials read the same group revision',async t=>{
  const {model,post,get}=await app(t);
  const overview=await get('/api/groups');
  assert.equal(overview.status,200);
  assert.equal(overview.data.groups[0].id,'morning');
  assert.equal(overview.data.groups[0].revision,0);
  const candidate=await get('/api/forecast/morning?count=4&menu=folds&label=Morning');
  assert.equal(candidate.status,200);
  assert.equal(candidate.data.ready,true);
  assert.equal(candidate.data.rows[0].needed,320);
  assert.equal(candidate.data.revision,0);
  assert.equal(model.group('morning').revision,0);
  const plan=await post('morning','plan','operation-plan',{revision:0,count:4,menu:'folds',label:'Morning'});
  assert.equal(plan.status,201);
  assert.equal(plan.data.revision,1);
  const preview=await get('/api/group/morning/preview');
  assert.equal(preview.data.revision,1);
  assert.equal(preview.data.plan.count,4);
  assert.equal(preview.data.allocation[1].grams,40);
  const locked=await post('morning','reserve','operation-lock',{revision:1});
  assert.equal(locked.status,201);
  const material=await get('/api/group/morning/materials');
  assert.equal(material.data.revision,2);
  assert.equal(material.data.rows[0].grams,320);
  assert.equal(material.data.rows[0].issued,0);
  assert.equal(material.data.rows[0].lots.length,2);
  const stages=await get('/api/group/morning/stages');
  assert.equal(stages.data.summary.outstanding,680);
  assert.equal(stages.data.steps[0].allowed,false);
  conservation(model);
});

test('simultaneous reservation requests produce one winner and accurate lot stock',async t=>{
  const {model,post}=await app(t);
  operator(model).plan(7);
  operator(model,'family').plan(7);
  const results=await Promise.all([
    post('morning','reserve','parallel-one',{revision:1}),
    post('family','reserve','parallel-two',{revision:1}),
  ]);
  assert.deepEqual(results.map(row=>row.status).sort(),[201,409]);
  const failure=results.find(row=>row.status===409);
  assert.equal(failure.data.code,'shortage');
  assert.equal(failure.data.facts.shortages.find(row=>row.food==='flour').missing,140);
  const winner=results.find(row=>row.status===201).data.id;
  const loser=winner==='morning'?'family':'morning';
  assert.equal(model.group(winner).revision,2);
  assert.equal(model.group(loser).revision,1);
  assert.equal(model.group(loser).state,'draft');
  assert.deepEqual(model.group(loser).allocation,[]);
  assert.equal(model.supply().find(row=>row.id==='flour').held,560);
  conservation(model);
  const release=await post(winner,'cancel','release-win',{revision:2});
  assert.equal(release.status,201);
  const retry=await post(loser,'reserve','retry-loser',{revision:1});
  assert.equal(retry.status,201);
  assert.equal(model.group(loser).state,'reserved');
  conservation(model);
});

test('same operation replay returns the original result after later actions',async t=>{
  const {model,post}=await app(t);
  const first=await post('morning','reserve','receipt-reserve',{revision:0});
  const second=await post('morning','issue','receipt-issue',{revision:1,lot:'F-A'});
  assert.equal(first.status,201);
  assert.equal(second.status,201);
  const before=model.group('morning');
  const duplicate=await post('morning','reserve','receipt-reserve',{revision:0});
  assert.equal(duplicate.status,200);
  assert.deepEqual(duplicate.data,{...first.data,reused:true});
  const repeated=await post('morning','issue','receipt-issue',{lot:'F-A',revision:1});
  assert.equal(repeated.status,200);
  assert.deepEqual(repeated.data,{...second.data,reused:true});
  assert.deepEqual(model.group('morning'),before);
  const changed=await post('morning','issue','receipt-issue',{lot:'W-A',revision:1});
  assert.equal(changed.status,409);
  assert.equal(changed.data.code,'different_request');
  const other=await post('family','reserve','receipt-reserve',{revision:0});
  assert.equal(other.status,409);
  assert.equal(other.data.code,'different_request');
  assert.deepEqual(model.group('morning'),before);
  conservation(model);
});

test('stale group revision has no effect, retry using the current one works',async t=>{
  const {model,post,get}=await app(t);
  const first=await post('morning','reserve','revision-reserve',{revision:0});
  assert.equal(first.status,201);
  const stale=await post('morning','issue','revision-issue',{revision:0,lot:'F-A'});
  assert.equal(stale.status,409);
  assert.equal(stale.data.code,'stale_group');
  assert.equal(stale.data.facts.revision,1);
  assert.equal(model.group('morning').revision,1);
  assert.equal(model.history('morning').length,1);
  const current=await get('/api/group/morning/materials');
  assert.equal(current.data.revision,1);
  const issued=await post('morning','issue','revision-issue',{revision:current.data.revision,lot:'F-A'});
  assert.equal(issued.status,201);
  assert.equal(issued.data.revision,2);
  assert.equal(model.history('morning').length,2);
  conservation(model);
});

test('database reopen retains unfinished commitments, exact receipts and later record',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'workshop-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const database=join(directory,'work.sqlite');
  const first=counter(database);
  const lock=first.submit('morning','reserve','persist-lock',{revision:0});
  const issue=first.submit('morning','issue','persist-issue',{revision:1,lot:'F-A'});
  const group=first.group('morning');
  const supply=first.supply();
  first.close();
  const second=counter(database);
  assert.deepEqual(second.group('morning'),group);
  assert.deepEqual(second.supply(),supply);
  assert.deepEqual(second.submit('morning','reserve','persist-lock',{revision:0}),{...lock,reused:true});
  assert.deepEqual(second.submit('morning','issue','persist-issue',{revision:1,lot:'F-A'}),{...issue,reused:true});
  assert.equal(second.history('morning').length,2);
  operator(second).finish();
  const record=second.record('morning');
  const printable=second.printable('morning');
  conservation(second);
  second.close();
  const last=counter(database);
  try {
    assert.deepEqual(last.record('morning'),record);
    assert.equal(last.printable('morning'),printable);
    assert.equal(last.group('morning').state,'finished');
    assert.equal(last.records().length,1);
    assert.equal(last.stages('morning').summary.completedSteps,3);
    assert.deepEqual(last.stages('morning').summary.available,[]);
    reject('inactive',()=>last.submit('morning','cancel','persist-cancel',{revision:last.group('morning').revision}));
    conservation(last);
  } finally {
    last.close();
  }
});

test('HTTP returns the explicit business errors without changing records',async t=>{
  const {model,get,post}=await app(t);
  const cases=[
    ['/api/group/unknown/preview',404,'missing_group'],
    ['/api/group/morning/record',404,'no_record'],
    ['/api/group/morning/lesson/identify',404,'missing_step'],
    ['/api/supply/unknown',404,'missing_food'],
    ['/api/forecast/morning?menu=folds&count=0&label=Group',422,'bad_number'],
  ];
  for (const [path,status,code] of cases) {
    const result=await get(path);
    assert.equal(result.status,status,path);
    assert.equal(result.data.code,code,path);
  }
  const result=await post('morning','reserve','short',{revision:0});
  assert.equal(result.status,400);
  assert.equal(result.data.code,'bad_key');
  assert.equal(model.group('morning').revision,0);
  assert.equal(model.group('morning').history.length,0);
  conservation(model);
});
