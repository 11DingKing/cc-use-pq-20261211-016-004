import {query} from './api.js';
import {actions,button,el,form,grams,h,option,p,panel,states} from './ui.js';

function shortages(rows) {
  return rows.length
    ? el('ul',{class:'rows'},...rows.map(row=>el('li',{},p(row.name+' 尚缺 '+grams(row.missing),{class:'error'}))))
    : p('当前备料充足。',{class:'note'});
}

function material(plan) {
  return el('ol',{class:'rows'},...plan.rows.map(row=>el('li',{},
    h(3,row.name),p('每人 '+grams(row.each)+' · 本组 '+grams(row.grams)))));
}

function amounts(plan,allocation) {
  return el('ul',{class:'rows'},...allocation.map(part=>{
    const food=plan.rows.find(item=>item.food===part.food);
    return el('li',{},p(food.name+' · '+part.lot+' · '+grams(part.grams)));
  }));
}

export async function preparation(host,id,menus,events) {
  const result=await query('group/'+id+'/preview',{signal:events.signal});
  if (events.signal.aborted) return;
  const {plan,state,revision}=result;
  const available=['draft','reserved'].includes(state);
  const menu=el('select',{name:'menu'},...menus.map(item=>option(item.id,item.title)));
  menu.value=plan.menu;
  const count=el('input',{type:'number',name:'count',min:1,max:10,required:true,value:plan.count});
  const label=el('input',{name:'label',maxlength:42,required:true,value:plan.label});
  const status=p(states[state]+' · 工作版 '+revision,{'data-prep-version':revision});
  const suggestions=panel(h(3,'当前备料'),p('人数 '+plan.count),material(plan),shortages(result.shortages));
  const list=panel(h(3,state==='draft'?'本次预计批次':'已经锁定的批次'),amounts(plan,result.allocation));
  const preview=el('div',{'aria-live':'polite'});
  let waiting;
  const change=form(values=>events.submit('plan',{
    menu:values.get('menu'),count:Number(values.get('count')),label:values.get('label'),revision,
  }),
    el('label',{},'小组名称',label),el('label',{},'人数',count),el('label',{},'演示菜单',menu),
    actions(el('button',{type:'submit','data-save':true},'保存准备稿'),
      button('预估调整后用量',()=>inspect(),{'data-forecast':true,class:'alt'})));
  async function inspect() {
    if (!change.reportValidity()) return;
    waiting?.abort();
    waiting=new AbortController();
    const signal=AbortSignal.any([events.signal,waiting.signal]);
    const data=Object.fromEntries(new FormData(change));
    preview.textContent='正在预估…';
    try {
      const module=await import('./forecast.js');
      if(!signal.aborted) await module.forecast(preview,id,data,signal,()=>{
        waiting.abort();
        preview.replaceChildren();
      });
    } catch(error) {
      if(!signal.aborted) preview.textContent=error.message;
    }
  }
  const dirty=()=>{
    waiting?.abort();
    preview.replaceChildren();
    lock.disabled=true;
    status.textContent='有未保存的调整，先保存准备稿。';
  };
  const lock=button('锁定备料',()=>events.submit('reserve',{revision}),{
    disabled:state!=='draft'||!result.ready,'data-reserve':true,
  });
  change.addEventListener('input',dirty);
  const controls=actions(lock);
  if (state==='reserved') controls.append(button('释放备料承诺',()=>events.submit('cancel',{revision}),{class:'alt','data-cancel':true}));
  host.replaceChildren(h(2,plan.label+' · 准备稿',{'data-prep':id}),status,
    ...(available?[panel(h(3,'调整准备稿'),change)]:[]),suggestions,list,preview,
    ...(available?[controls]:[]));
}
