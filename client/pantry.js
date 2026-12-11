import {query} from './api.js';
import {actions,button,el,grams,h,p,panel} from './ui.js';

export async function pantry(host,signal) {
  const rows=await query('supply',{signal});
  if(signal.aborted) return;
  const detail=el('div',{'aria-live':'polite'});
  let active;
  async function inspect(food) {
    active?.abort();
    active=new AbortController();
    const scope=AbortSignal.any([signal,active.signal]);
    detail.textContent='正在读取批次…';
    try {
      const module=await import('./stock-detail.js');
      if (!scope.aborted) await module.stockDetail(detail,food,scope);
    } catch(error) {
      if(!scope.aborted) detail.textContent=error.message;
    }
  }
  const sections=rows.map(row=>panel(h(3,row.name),p('可用 '+grams(row.free)),
    p('锁定 '+grams(row.held)+' · 已发 '+grams(row.issued),{class:'note'}),
    actions(button('查看批次',()=>inspect(row.id),{'data-food-detail':row.id,class:'alt'}))));
  host.replaceChildren(h(2,'库存承诺',{'data-pantry':true}),...sections,detail);
}
