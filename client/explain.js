import {actions,button,h,p,panel} from './ui.js';
import {query} from './api.js';

export async function explanation(host,id,step,signal,selected) {
  const data=await query('group/'+id+'/lesson/'+step,{signal});
  if (signal.aborted) return;
  let bilingual=false;
  const description=p(data.explanation,{'data-explanation':step});
  const foreign=p('',{class:'note'});
  function toggle() {
    bilingual=!bilingual;
    foreign.textContent=bilingual?data.english:'';
    control.textContent=bilingual?'收起英文':'查看英文';
  }
  const control=button('查看英文',toggle,{class:'alt'});
  host.replaceChildren(panel(h(3,data.title),p('示范用时 '+data.minutes+' 分钟',{class:'note'}),
    description,foreign,actions(control,button('收起讲解',selected,{class:'alt'}))));
}
