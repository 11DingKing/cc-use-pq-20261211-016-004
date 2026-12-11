import {query} from './api.js';
import {actions,button,el,grams,h,p,panel} from './ui.js';

function row(line) {
  const delta=line.needed-line.previous;
  const direction=delta<0?'减少 '+grams(-delta):delta>0?'增加 '+grams(delta):'用量不变';
  return el('li',{},h(3,line.name),p('原稿 '+grams(line.previous)+' · 新稿 '+grams(line.needed)),
    p(direction+' · 可用 '+grams(line.available)),
    p(line.missing?'缺 '+grams(line.missing):'数量足够',{class:line.missing?'error':'note'}));
}

export async function forecast(host,id,proposal,signal,close) {
  const params=new URLSearchParams({menu:proposal.menu,count:proposal.count,label:proposal.label});
  const data=await query('forecast/'+id+'?'+params,{signal});
  if(signal.aborted) return;
  const title=h(3,'采用调整后的预估');
  const message=p(data.ready?'按当前库存可备齐。':'按当前库存还不能备齐。',{
    'data-forecast-ready':String(data.ready),
  });
  const batches=el('ol',{class:'rows'},...data.allocation.map(part=>el('li',{},
    p(part.food+' · '+part.lot+' · '+grams(part.grams)))));
  host.replaceChildren(panel(title,p('当前工作版 '+data.revision+' · 暂未保存'),message,
    el('ul',{class:'rows'},...data.rows.map(row)),h(3,'预估分配'),batches,
    actions(button('关闭预估',close,{class:'alt'}))));
}
