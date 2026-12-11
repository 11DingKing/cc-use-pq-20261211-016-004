import {stock, title} from './pantry.js';
import {demand} from '../workshop/rules.js';

function committed(work) {
  return ['reserved','teaching','finished'].includes(work.state);
}

// Sessions (joint classrooms) always commit their shared teacher demonstration lots.
export function inventory(works, excluded = null, sessions = []) {
  const totals = new Map(stock.map(batch => [batch.id,{...batch,held:0,issued:0}]));
  const holders = [...works.filter(committed),...sessions];
  for (const work of holders) {
    for (const entry of work.allocation) {
      const lot = totals.get(entry.lot);
      demand(lot?.food === entry.food,'invalid_stock','库存批次不一致',500);
      if (work.id !== excluded) lot.held += entry.grams - entry.issued;
      lot.issued += entry.issued;
    }
  }
  return [...totals.values()].map(batch => {
    const free = batch.grams - batch.held - batch.issued;
    demand(free >= 0,'invalid_stock','库存承诺超出原批次',500);
    return {...batch,name:title(batch.food),free};
  });
}

export function allocate(plan, available) {
  const allocation = [];
  const shortages = [];
  for (const row of plan.rows) {
    let remaining = row.grams;
    const batches = available.filter(item => item.food === row.food && item.free > 0)
      .sort((a,b) => a.received - b.received || a.id.localeCompare(b.id));
    for (const batch of batches) {
      const grams = Math.min(remaining,batch.free);
      if (grams > 0) allocation.push({food:row.food,lot:batch.id,grams,issued:0});
      remaining -= grams;
      if (!remaining) break;
    }
    if (remaining) shortages.push({food:row.food,name:row.name,missing:remaining});
  }
  return {allocation,shortages,ready:shortages.length === 0};
}

export function reserve(plan, works, id, sessions = []) {
  const result = allocate(plan,inventory(works,id,sessions));
  demand(result.ready,'shortage','库存不足，原工作版保持有效',409,{shortages:result.shortages});
  return result.allocation;
}

export function issue(work, lot) {
  const row = work.allocation.find(item => item.lot === lot);
  demand(row,'missing_lot','当前小组没有这份备料',404);
  demand(row.issued === 0,'issued','该批次本组已经领取');
  return work.allocation.map(item => item.lot === lot ? {...item,issued:item.grams} : item);
}

export function materialStatus(work) {
  return work.plan.rows.map(row => {
    const selected = work.allocation.filter(item => item.food === row.food);
    const held = selected.reduce((sum,item) => sum+item.grams,0);
    const issued = selected.reduce((sum,item) => sum+item.issued,0);
    return {...row,held,issued,ready:issued === row.grams,lots:selected};
  });
}
