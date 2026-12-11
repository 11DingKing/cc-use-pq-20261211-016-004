import {query} from './api.js';
import {actions,button,el,grams,h,p,panel} from './ui.js';

function details(record) {
  const supplies=el('ul',{class:'rows'},...record.materials.map(row=>el('li',{},h(3,row.name),
    p(grams(row.grams)),p(row.lots.map(lot=>lot.lot+' '+grams(lot.issued)).join(' · '),{class:'note'}))));
  const steps=el('ol',{class:'rows'},...record.completed.map(step=>el('li',{},h(3,step.title),
    p(step.explanation),p(step.at,{class:'note'}))));
  const sections=[panel(h(2,record.label,{'data-record':record.id}),p(record.menu+' · '+record.count+' 人'),
    p('签发工作版 '+record.revision),h(3,'实际领料'),supplies,h(3,'实际演示'),steps,
    actions(el('a',{href:'/api/group/'+record.id+'/record.txt',download:true},'下载课后记录')))];
  if (record.session) {
    const shared=el('ul',{class:'rows'},...record.session.materials.map(row=>el('li',{},h(3,row.name),
      p(grams(row.grams)),p(row.lots.map(lot=>lot.lot+' '+grams(lot.issued)).join(' · '),{class:'note'}))));
    const demos=el('ol',{class:'rows'},...record.session.completed.map(step=>el('li',{},
      h(3,step.title),p(step.at,{class:'note'}))));
    sections.push(panel(h(3,'联堂合演 · '+record.session.id,{'data-record-session':record.session.id}),
      p(record.session.menu,{class:'note'}),h(3,'讲台共用示范料'),shared,h(3,'讲台示范环节'),demos));
  }
  return el('div',{},...sections);
}

export async function records(host,signal,selected=null) {
  if (selected) {
    const record=await query('group/'+selected+'/record',{signal});
    if (!signal.aborted) host.replaceChildren(details(record));
    return;
  }
  const list=await query('records',{signal});
  if (signal.aborted) return;
  const contents=el('div',{'aria-live':'polite'});
  let pending;
  async function open(id) {
    pending?.abort();
    pending=new AbortController();
    const scope=AbortSignal.any([signal,pending.signal]);
    contents.textContent='正在读取记录…';
    try {
      const record=await query('group/'+id+'/record',{signal:scope});
      if (!scope.aborted) contents.replaceChildren(details(record));
    } catch(error) {
      if (!scope.aborted) contents.textContent=error.message;
    }
  }
  host.replaceChildren(h(2,'已结课记录'),
    ...list.map(item=>panel(h(3,item.label),p(item.menu+' · '+item.count+' 人'),
      actions(button('打开记录',()=>open(item.id),{'data-record-link':item.id})))),contents);
  if (!list.length) contents.textContent='还没有已签发的课后记录。';
}
