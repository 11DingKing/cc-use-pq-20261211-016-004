import {el,grams,h,p,panel} from './ui.js';

function meter(label, value, capacity, suffix) {
  const caption = p(label + ' ' + value + ' / ' + capacity + suffix);
  const status = el('progress', {
    class:'progress',
    max:capacity,
    value,
    'aria-label':label,
  });
  return el('div',{class:'meter'},caption,status);
}

export function summaryCard(summary) {
  return panel(
    h(3,'本组演示进度'),
    meter('已完成环节',summary.completedSteps,summary.totalSteps,' 项'),
    meter('完成环节预计时长',summary.elapsedMinutes,summary.minutes,' 分钟'),
    meter('累计领料',summary.issued,summary.required,' g'),
    p('尚需领取 '+grams(summary.outstanding),{'data-outstanding':summary.outstanding}),
    p('可以开始 '+summary.available.length+' 个环节',{class:'note'}),
  );
}

export function blockers(summary,id) {
  const blocked = summary.blocked.find(step => step.id === id);
  if (!blocked) return [];
  const detail = [];
  for (const item of blocked.missing) {
    detail.push(el('li',{},item.name+' 尚缺 '+grams(item.grams)));
  }
  for (const title of blocked.prerequisite) {
    detail.push(el('li',{},'先完成 '+title));
  }
  if (blocked.shared) detail.push(el('li',{},'等待讲台共用示范完成'));
  return detail.length ? [el('ul',{class:'checklist'},...detail)] : [];
}
