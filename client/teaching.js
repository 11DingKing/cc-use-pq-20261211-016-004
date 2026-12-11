import {query} from './api.js';
import {summaryCard,blockers} from './stage-summary.js';
import {actions,button,el,h,p,panel} from './ui.js';

function why(step) {
  if (step.done) return '已完成';
  if (step.allowed) return '可以开始';
  const reasons=[];
  if (step.waitingFor.length) reasons.push('待前置环节');
  if (step.missing.length) reasons.push('待领取食材');
  if (step.shared) reasons.push('待讲台共用示范');
  return reasons.length?reasons.join('、'):'小组尚未锁定备料';
}

export async function teaching(host,id,events) {
  const data=await query('group/'+id+'/stages',{signal:events.signal});
  if (events.signal.aborted) return;
  const detail=el('div',{'aria-live':'polite'});
  let scoped;
  async function inspect(step) {
    scoped?.abort();
    scoped=new AbortController();
    const signal=AbortSignal.any([events.signal,scoped.signal]);
    detail.textContent='正在读取讲解…';
    try {
      const {explanation}=await import('./explain.js');
      if (!signal.aborted) await explanation(detail,id,step,signal,()=>{
        scoped.abort();
        detail.replaceChildren();
      });
    } catch(error) {
      if (!signal.aborted) detail.textContent=error.message;
    }
  }
  const complete=data.steps.every(step=>step.done);
  const cardList=data.steps.map(step=>panel(h(3,step.title),
    p(why(step),{'data-step-status':step.id}),
    p('演示 '+step.minutes+' 分钟',{class:'note'}),
    ...blockers(data.summary,step.id),
    actions(button('查看讲解',()=>inspect(step.id),{class:'alt','data-lesson':step.id}),
      button('确认演示完成',()=>events.submit('step',{step:step.id,revision:data.revision}),
        {disabled:!step.allowed,'data-step':step.id}))));
  host.replaceChildren(h(2,'演示环节',{'data-teaching':id}),summaryCard(data.summary),...cardList,detail,
    actions(button('签发课后记录',()=>events.submit('finish',{revision:data.revision}),
      {'data-finish':true,disabled:!complete||data.state==='finished'})));
}
