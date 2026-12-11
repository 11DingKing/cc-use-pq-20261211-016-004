import assert from 'node:assert/strict';
import {counter} from '../counter/book.js';

export function fixture(t,path=':memory:') {
  let clock=0;
  const model=counter(path,()=>new Date(Date.UTC(2026,0,1,0,0,clock++)));
  t.after(()=>model.close());
  return model;
}

let operatorSerial=0;
export function operator(model,id='morning') {
  let key=0;
  const prefix='operator-'+id+'-'+(++operatorSerial)+'-';
  return {
    action(kind, fields={}, group=id) {
      const revision=model.group(group).revision;
      return model.submit(group,kind,prefix+(++key),{revision,...fields});
    },
    plan(count,menu='folds',group=id) {
      return this.action('plan',{label:'演示 '+group,count,menu},group);
    },
    group() {return model.group(id);},
    issueAll() {
      for (const row of model.group(id).allocation) {
        if (!row.issued) this.action('issue',{lot:row.lot});
      }
    },
    finish() {
      this.issueAll();
      for (const step of model.group(id).plan.steps) this.action('step',{step:step.id});
      return this.action('finish');
    },
  };
}

export function reject(code,work) {
  assert.throws(work,error=>{
    assert.equal(error.code,code);
    return true;
  });
}

export function conservation(model) {
  for (const row of model.supply()) {
    assert.equal(row.total,row.held+row.issued+row.free,row.id);
    assert.ok(row.free>=0,row.id);
    const detail=model.stockDetail(row.id);
    assert.equal(detail.lots.reduce((sum,lot)=>sum+lot.free,0),row.free);
    assert.equal(detail.demand.rows.reduce((sum,group)=>sum+group.held,0),row.held);
    assert.equal(detail.demand.rows.reduce((sum,group)=>sum+group.issued,0),row.issued);
  }
}
