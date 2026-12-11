import {query} from './api.js';
import {el,h,p,panel} from './ui.js';

export async function history(host,id,events) {
  const rows=await query('group/'+id+'/history',{signal:events.signal});
  if (events.signal.aborted) return;
  const items=rows.map(event=>el('li',{},h(3,event.label),p(event.at,{class:'note'})));
  host.replaceChildren(h(2,'办理流水',{'data-history':id}),
    panel(rows.length?el('ol',{class:'rows'},...items):p('这个小组尚无办理记录。')));
}
