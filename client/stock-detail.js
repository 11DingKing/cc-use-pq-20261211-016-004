import {query} from './api.js';
import {el,grams,h,p,panel} from './ui.js';

export async function stockDetail(host,food,signal) {
  const data=await query('supply/'+food,{signal});
  if (signal.aborted) return;
  const lots=data.lots.map(row=>el('li',{},h(3,row.id),p('原量 '+grams(row.grams)+' · 剩余 '+grams(row.free)),
    p('承诺待领 '+grams(row.held)+' · 已发 '+grams(row.issued),{class:'note'})));
  const demand=data.demand.rows.map(row=>el('li',{},h(3,row.label),p('准备需求 '+grams(row.wanted)),
    p('承诺待领 '+grams(row.held)+' · 已发 '+grams(row.issued))));
  host.replaceChildren(panel(h(2,data.demand.name+' · 批次明细',{'data-food':food}),
    el('ol',{class:'rows'},...lots),h(3,'关联小组'),
    demand.length?el('ol',{class:'rows'},...demand):p('暂无需求。')));
}
