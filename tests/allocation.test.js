import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inventory,allocate,materialStatus} from '../ingredients/allocation.js';
import {stock,foods} from '../ingredients/pantry.js';
import {groupPlan,recipe} from '../workshop/menu.js';
import {fixture,operator,reject,conservation} from './helpers.js';

test('catalogue and quantity model agree for every demonstration menu',()=>{
  for (const menu of ['folds','cold']) {
    for (const count of [1,3,10]) {
      const plan=groupPlan({menu,count,label:' 体验组 '});
      assert.equal(plan.label,'体验组');
      assert.equal(plan.count,count);
      assert.equal(plan.menu,menu);
      assert.equal(plan.steps.length,recipe(menu).steps.length);
      assert.equal(new Set(plan.rows.map(row=>row.food)).size,plan.rows.length);
      for (const row of plan.rows) {
        assert.equal(row.grams,row.each*count);
        assert.equal(row.name,foods[row.food].name);
      }
      for (const step of plan.steps) {
        assert.ok(step.uses.every(id=>plan.rows.some(row=>row.food===id)));
        assert.ok(step.after.every(id=>plan.steps.findIndex(row=>row.id===id)<plan.steps.indexOf(step)));
      }
    }
  }
});

test('unknown menu and invalid count or label are refused before allocation',()=>{
  const base={menu:'folds',count:4,label:'甲组'};
  for (const menu of ['no','constructor','__proto__','']) {
    reject('missing_menu',()=>groupPlan({...base,menu}));
  }
  for (const count of [0,11,1.5,'4',null,Infinity,NaN]) {
    reject('bad_number',()=>groupPlan({...base,count}));
  }
  for (const label of ['', '  ', 'a'.repeat(43),'甲\n组',42,null]) {
    reject('bad_text',()=>groupPlan({...base,label}));
  }
});

test('initial stock has per-lot conservation, not just aggregate conservation',t=>{
  const model=fixture(t);
  assert.equal(model.list().groups.length,3);
  assert.equal(model.list().menus.length,2);
  for (const batch of inventory([])) {
    assert.equal(batch.free,batch.grams);
    assert.equal(batch.held,0);
    assert.equal(batch.issued,0);
    assert.equal(batch.name,foods[batch.food].name);
  }
  assert.equal(inventory([]).length,stock.length);
  conservation(model);
  assert.equal(model.records().length,0);
  assert.equal(model.history('market').length,0);
});

test('oldest received batch is consumed first even if input order differs',()=>{
  const plan=groupPlan({menu:'folds',label:'甲组',count:4});
  const available=inventory([]).reverse();
  const result=allocate(plan,available);
  assert.equal(result.ready,true);
  assert.deepEqual(result.shortages,[]);
  const flour=result.allocation.filter(row=>row.food==='flour');
  assert.deepEqual(flour,[{food:'flour',lot:'F-A',grams:280,issued:0},
    {food:'flour',lot:'F-B',grams:40,issued:0}]);
  for (const row of plan.rows) {
    const matching=result.allocation.filter(part=>part.food===row.food);
    assert.equal(matching.reduce((sum,part)=>sum+part.grams,0),row.grams);
  }
  assert.ok(available.every(row=>row.free===row.grams));
});

test('preview cannot consume stock or increment the current revision',t=>{
  const model=fixture(t);
  const before=model.group('morning');
  const stockBefore=model.supply();
  const preview=model.preview('morning');
  assert.equal(preview.plan.count,3);
  assert.equal(preview.plan.rows[0].grams,240);
  assert.equal(preview.ready,true);
  assert.equal(preview.allocation[0].lot,'F-A');
  assert.equal(preview.allocation[0].grams,240);
  assert.deepEqual(model.group('morning'),before);
  assert.deepEqual(model.supply(),stockBefore);
  assert.deepEqual(materialStatus(before).map(row=>row.held),[0,0,0,0]);
});

test('contending drafts are allowed, but only feasible commitments can lock',t=>{
  const model=fixture(t);
  const first=operator(model);
  const second=operator(model,'family');
  first.plan(4);
  second.plan(10);
  assert.equal(model.preview('morning').ready,true);
  assert.equal(model.preview('family').ready,true);
  first.action('reserve');
  assert.equal(model.preview('family').ready,false);
  assert.deepEqual(model.preview('family').shortages,[{food:'flour',name:'面粉',missing:140}]);
  const firstBefore=model.group('morning');
  const secondBefore=model.group('family');
  reject('shortage',()=>second.action('reserve'));
  assert.deepEqual(model.group('morning'),firstBefore);
  assert.deepEqual(model.group('family'),secondBefore);
  assert.equal(model.supply().find(row=>row.id==='flour').held,320);
  conservation(model);
});

test('a failing reserved edit keeps the exact original lot promises and history',t=>{
  const model=fixture(t);
  const morning=operator(model);
  const family=operator(model,'family');
  morning.plan(4);
  morning.action('reserve');
  family.plan(8);
  family.action('reserve');
  const before=model.group('morning');
  const supply=model.supply();
  reject('shortage',()=>morning.plan(5));
  assert.deepEqual(model.group('morning'),before);
  assert.deepEqual(model.supply(),supply);
  assert.deepEqual(model.preview('morning').allocation,before.allocation);
  assert.equal(model.preview('morning').ready,true);
  conservation(model);
});

test('reserved group can resize using its own unissued commitment',t=>{
  const model=fixture(t);
  const first=operator(model);
  first.action('reserve');
  first.plan(4);
  const work=first.group();
  assert.equal(work.state,'reserved');
  assert.equal(work.plan.count,4);
  assert.equal(work.revision,2);
  assert.deepEqual(work.allocation.filter(row=>row.food==='flour').map(row=>row.grams),[280,40]);
  first.plan(2);
  assert.equal(first.group().revision,3);
  assert.equal(first.group().allocation.find(row=>row.food==='flour').grams,160);
  assert.equal(first.group().allocation.filter(row=>row.food==='flour').length,1);
  conservation(model);
});

test('cancelling a reservation releases every lot, while draft remains reusable',t=>{
  const model=fixture(t);
  const first=operator(model);
  const second=operator(model,'family');
  first.plan(4);
  first.action('reserve');
  second.plan(10);
  const before=first.group().plan;
  assert.equal(model.preview('family').ready,false);
  first.action('cancel');
  assert.equal(first.group().state,'draft');
  assert.deepEqual(first.group().plan,before);
  assert.deepEqual(first.group().allocation,[]);
  assert.equal(model.preview('family').ready,true);
  second.action('reserve');
  assert.equal(second.group().state,'reserved');
  assert.equal(model.supply().find(row=>row.id==='flour').held,800);
  conservation(model);
});

test('switching menu releases obsolete rows and locks exactly the new ingredients',t=>{
  const model=fixture(t);
  const first=operator(model);
  first.action('reserve');
  assert.equal(model.supply().find(row=>row.id==='flour').held,240);
  const proposal={menu:'cold',count:4,label:'切换菜单'};
  const forecast=model.forecast('morning',proposal);
  assert.equal(forecast.rows.find(row=>row.food==='flour').needed,0);
  assert.equal(forecast.rows.find(row=>row.food==='flour').previous,240);
  assert.equal(forecast.rows.find(row=>row.food==='tofu').previous,0);
  assert.equal(forecast.rows.find(row=>row.food==='tofu').needed,280);
  assert.equal(forecast.rows.find(row=>row.food==='greens').needed,200);
  first.action('plan',proposal);
  assert.equal(model.supply().find(row=>row.id==='flour').held,0);
  assert.equal(model.supply().find(row=>row.id==='tofu').held,280);
  assert.deepEqual(first.group().plan.steps.map(step=>step.id),['identify','balance','caption']);
  assert.equal(model.materials('morning').rows.some(row=>row.food==='flour'),false);
  conservation(model);
});

test('forecast uses only actual available quantities and does not reserve them',t=>{
  const model=fixture(t);
  const morning=operator(model);
  morning.plan(4);
  morning.action('reserve');
  const original=model.group('family');
  const supply=model.supply();
  const forecast=model.forecast('family',{menu:'folds',count:10,label:'十人组'});
  assert.equal(forecast.ready,false);
  const flour=forecast.rows.find(row=>row.food==='flour');
  assert.equal(flour.available,660);
  assert.equal(flour.needed,800);
  assert.equal(flour.missing,140);
  assert.equal(flour.previous,320);
  assert.deepEqual(model.group('family'),original);
  assert.deepEqual(model.supply(),supply);
  assert.deepEqual(model.stockDetail('flour').demand.rows.map(row=>row.wanted),[320,320]);
});

test('single issued lot is tracked independently from held and free quantities',t=>{
  const model=fixture(t);
  const morning=operator(model);
  morning.plan(4);
  morning.action('reserve');
  morning.action('issue',{lot:'F-A'});
  const flour=model.supply().find(row=>row.id==='flour');
  assert.deepEqual([flour.held,flour.issued,flour.free],[40,280,660]);
  const detail=model.stockDetail('flour');
  assert.deepEqual(detail.lots.map(row=>[row.id,row.held,row.issued,row.free]),
    [['F-A',0,280,0],['F-B',40,0,660]]);
  assert.equal(detail.demand.rows.find(row=>row.group==='morning').held,40);
  assert.equal(detail.demand.rows.find(row=>row.group==='morning').issued,280);
  assert.equal(model.materials('morning').rows[0].ready,false);
  assert.equal(model.materials('morning').rows[0].issued,280);
  conservation(model);
});
