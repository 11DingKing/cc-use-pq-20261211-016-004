import {title} from '../ingredients/pantry.js';
import {lesson,recipe} from './menu.js';
import {demand} from './rules.js';

export function overview(record) {
  demand(record,'no_record','这个小组尚未结课',404);
  return {
    id:record.id,label:record.plan.label,count:record.plan.count,
    menu:recipe(record.plan.menu).title,at:record.at,revision:record.revision,
    ingredients:record.plan.rows.length,steps:Object.keys(record.done).length,
  };
}

function sessionDetail(session) {
  const dish = recipe(session.menu);
  return {
    id:session.id,
    menu:dish.title,
    materials:dish.supplies.map(item => ({
      food:item.food,name:title(item.food),grams:item.each,
      lots:session.allocation.filter(row => row.food === item.food).map(({lot,issued}) => ({lot,issued})),
    })),
    completed:dish.steps.map(step => ({
      id:step.id,title:step.title,at:session.done[step.id] ?? null,
    })),
  };
}

export function detail(record) {
  const head = overview(record);
  return {...head,
    materials:record.plan.rows.map(row => ({
      ...row,lots:record.allocation.filter(item => item.food === row.food).map(({lot,issued}) => ({lot,issued})),
    })),
    completed:record.plan.steps.map(step => ({
      ...step,at:record.done[step.id],
      explanation:lesson(record.plan.menu,step.id).explanation,
    })),
    session:record.session ? sessionDetail(record.session) : null,
  };
}

export function printable(record) {
  const summary = detail(record);
  const lines = [
    '中餐工坊 · 课后记录',summary.label,summary.menu+' · '+summary.count+' 人',
    '工作版 '+summary.revision,'签发 '+summary.at,'','备料明细（本组学员实操）',
  ];
  for (const row of summary.materials) {
    lines.push(row.name+' · '+row.grams+' g');
    for (const part of row.lots) lines.push('  '+part.lot+' · '+part.issued+' g');
  }
  lines.push('','演示记录');
  for (const step of summary.completed) lines.push(step.title+' · '+step.at,step.explanation);
  if (summary.session) {
    lines.push('','联堂合演 · '+summary.session.id+'（'+summary.session.menu+'）','讲台共用示范料');
    for (const row of summary.session.materials) {
      lines.push(row.name+' · '+row.grams+' g');
      for (const part of row.lots) lines.push('  '+part.lot+' · '+part.issued+' g');
    }
    lines.push('','讲台示范环节');
    for (const step of summary.session.completed) lines.push(step.title+' · '+step.at);
  }
  return lines.join('\n')+'\n';
}

export function actionLog(work) {
  return work.history.map(event => {
    if (event.kind === 'issue') {
      const row = work.allocation.find(item => item.lot===event.lot);
      return {...event,label:'领料 '+title(row.food)+' · '+row.grams+' g'};
    }
    if (event.kind === 'step') return {...event,label:'完成 '+lesson(work.plan.menu,event.step).title};
    const labels = {plan:'调整准备稿',reserve:'锁定备料',cancel:'取消准备',finish:'签发课后记录',
      bind:'联堂合演编组',unbind:'解除联堂',leave:'退出联堂合演'};
    return {...event,label:labels[event.kind]};
  });
}
