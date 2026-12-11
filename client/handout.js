import {query} from './api.js';
import {actions,button,el,grams,h,p,panel,states} from './ui.js';

function batch(row,part,settings) {
  const caption=part.issued===part.grams?'已发料':'待领取';
  return el('li',{},p(part.lot+' · '+grams(part.grams)+' · '+caption),
    actions(button('确认发料',()=>settings.submit('issue',{lot:part.lot,revision:settings.revision}),
      {'data-issue':part.lot,disabled:!settings.active||Boolean(part.issued)})));
}

function totals(row) {
  const filled=el('progress',{class:'progress',max:row.grams,value:row.issued,'aria-label':row.name+'领取进度'});
  return [h(3,row.name),p('已领 '+grams(row.issued)+' / 需 '+grams(row.grams)),filled];
}

export async function handout(host,id,events) {
  const work=await query('group/'+id+'/materials',{signal:events.signal});
  if (events.signal.aborted) return;
  const settings={revision:work.revision,submit:events.submit,active:['reserved','teaching'].includes(work.state)};
  const rows=work.rows.map(row=>panel(...totals(row),
    row.lots.length?el('ol',{class:'rows'},...row.lots.map(part=>batch(row,part,settings)))
      :p('尚未分配批次。',{class:'note'})));
  host.replaceChildren(h(2,'分组领料',{'data-materials':id}),p(states[work.state]),...rows);
}
