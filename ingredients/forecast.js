import {inventory,allocate} from './allocation.js';
import {groupPlan,recipe} from '../workshop/menu.js';
import {foods} from './pantry.js';
import {demand,quantity,text} from '../workshop/rules.js';

export function forecast(work,proposal,works,sessions=[]) {
  demand(['draft','reserved'].includes(work.state),'inactive','已领料的小组不能重新估算准备');
  const plan=groupPlan(proposal);
  const stock=inventory(works,work.id,sessions);
  const proposed=allocate(plan,stock);
  const baseline=new Map(work.plan.rows.map(row=>[row.food,row]));
  const rows=plan.rows.map(row=>{
    const original=baseline.get(row.food);
    baseline.delete(row.food);
    const amount=stock.filter(batch=>batch.food===row.food).reduce((sum,batch)=>sum+batch.free,0);
    return {food:row.food,name:row.name,previous:original?.grams??0,needed:row.grams,
      available:amount,missing:Math.max(0,row.grams-amount)};
  });
  for (const [food,row] of baseline) rows.push({
    food,name:row.name,previous:row.grams,needed:0,available:stock.filter(batch=>batch.food===food)
      .reduce((sum,batch)=>sum+batch.free,0),missing:0,
  });
  return {id:work.id,revision:work.revision,plan,rows,ready:proposed.ready,allocation:proposed.allocation};
}

export function remaining(works,sessions=[]) {
  const totals=inventory(works,null,sessions);
  return Object.entries(foods).map(([id,food])=>{
    const batches=totals.filter(row=>row.food===id);
    const summary={id,name:food.name,english:food.english,total:0,held:0,issued:0,free:0};
    for (const batch of batches) {
      summary.total+=batch.grams;
      summary.held+=batch.held;
      summary.issued+=batch.issued;
      summary.free+=batch.free;
    }
    return summary;
  });
}

export function foodDemand(works,food,sessions=[]) {
  demand(Object.hasOwn(foods,food),'missing_food','没有这类食材',404);
  const rows=works.map(work=>{
    const planned=work.plan.rows.find(row=>row.food===food);
    const selected=work.allocation.filter(row=>row.food===food);
    return {group:work.id,label:work.plan.label,state:work.state,wanted:planned?.grams??0,
      held:selected.reduce((sum,row)=>sum+row.grams-row.issued,0),
      issued:selected.reduce((sum,row)=>sum+row.issued,0)};
  }).filter(row=>row.wanted>0);
  for (const session of sessions) {
    const planned=recipe(session.menu).supplies.find(row=>row.food===food);
    if (!planned) continue;
    const selected=session.allocation.filter(row=>row.food===food);
    rows.push({group:session.id,label:'讲台共用示范（'+session.id+'）',state:'joint',
      wanted:planned.each,
      held:selected.reduce((sum,row)=>sum+row.grams-row.issued,0),
      issued:selected.reduce((sum,row)=>sum+row.issued,0)});
  }
  return {food,name:foods[food].name,rows};
}
