import {materialStatus, issue} from '../ingredients/allocation.js';
import {demand} from './rules.js';
import {lesson} from './menu.js';

export function stageStatus(work) {
  const materials = new Map(materialStatus(work).map(row => [row.food,row]));
  return work.plan.steps.map(step => {
    const done = work.done[step.id] ?? null;
    const missing = step.uses.filter(food => !materials.get(food)?.ready);
    const before = step.after.filter(id => !work.done[id]);
    const allowed = ['reserved','teaching'].includes(work.state) && !done && !missing.length && !before.length;
    return {...step,done,missing,waitingFor:before,allowed};
  });
}

export function handout(work, lot, at) {
  demand(['reserved','teaching'].includes(work.state),'inactive','小组尚未锁定备料或已结课');
  const allocation = issue(work,lot);
  return {...work,state:'teaching',allocation,revision:work.revision+1,
    history:[...work.history,{kind:'issue',lot,at}]};
}

export function demonstrated(work,id,at) {
  lesson(work.plan.menu,id);
  const row = stageStatus(work).find(item => item.id === id);
  demand(row.allowed,'not_ready','请先领取本环节食材并完成前置环节',409,
    {missing:row.missing,before:row.waitingFor,done:Boolean(row.done)});
  return {...work,state:'teaching',revision:work.revision+1,
    done:{...work.done,[id]:at},history:[...work.history,{kind:'step',step:id,at}]};
}

export function finish(work,at) {
  demand(work.state === 'teaching','inactive','只有已开展的工坊可结课');
  demand(Object.keys(work.done).length === work.plan.steps.length,'steps_incomplete','所有演示完成才能签发');
  demand(materialStatus(work).every(row => row.ready),'materials_incomplete','还有食材未领取');
  const record = {
    id:work.id,plan:work.plan,allocation:work.allocation,done:work.done,at,
    revision:work.revision+1,history:[...work.history,{kind:'finish',at}],
  };
  return {...work,state:'finished',revision:record.revision,record,history:record.history};
}
