import {post,query} from './api.js';
import {actions,button,el,grams,h,p,panel,states} from './ui.js';

function inform(text,fail=false) {
  const notice=document.getElementById('notice');
  notice.textContent=text;
  notice.className=fail?'error':'';
}

function why(step) {
  if (step.done) return '已完成 '+step.done;
  if (step.allowed) return '可以示范';
  return step.missing.length?'待发放共用示范食材':'待上一共用环节';
}

export async function joint(host,signal,known=null) {
  let overview=known ?? await query('groups',{signal});
  let sessions=await query('sessions',{signal});
  if (signal.aborted) return;

  async function run(path,body,apply) {
    inform('正在办理…');
    try {
      const result=await post(path,crypto.randomUUID(),body);
      if (result.view) {
        const index=sessions.findIndex(session=>session.id===result.view.id);
        sessions[index>=0?index:sessions.length]=result.view;
      }
      apply?.(result);
      if (signal.aborted) return;
      render();
      inform('办理完成。');
    } catch(error) {
      if (signal.aborted) return;
      if (error.code==='stale_group') {
        try {
          overview=await query('groups',{signal});
          sessions=await query('sessions',{signal});
          if (!signal.aborted) render();
        } catch { /* 保留当前工作区 */ }
      }
      if (!signal.aborted) inform(error.message,true);
    }
  }

  function card(session) {
    const act=(action,body,apply)=>run('session/'+session.id+'/'+action,body,apply);
    const lots=row=>el('ul',{class:'rows'},...row.lots.map(part=>el('li',{},
      p(part.lot+' · '+grams(part.grams)+' · '+(part.issued?'已发放':'待发放')),
      actions(button('确认发放',()=>act('issue',{lot:part.lot,revision:session.revision}),
        {'data-joint-issue':part.lot,disabled:Boolean(part.issued)})))));
    return panel(h(2,'联堂合演 · '+session.id,{'data-joint-session':session.id}),
      p(session.title+' · '+session.members.length+' 个小组',{class:'note'}),
      h(3,'参与小组'),
      el('ul',{class:'rows'},...session.members.map(member=>el('li',{},
        p(member.label+' · '+(states[member.state]??member.state),{'data-joint-member':member.id})))),
      h(3,'讲台共用示范料'),
      el('ol',{class:'rows'},...session.materials.map(row=>el('li',{},
        h(3,row.name),p('已发 '+grams(row.issued)+' / 需 '+grams(row.grams)),lots(row)))),
      h(3,'讲台示范环节'),
      el('ol',{class:'rows'},...session.steps.map(step=>el('li',{},
        h(3,step.title),p(why(step),{'data-joint-step-status':step.id}),
        actions(button('确认共用示范完成',()=>act('step',{step:step.id,revision:session.revision}),
          {'data-joint-step':step.id,disabled:!step.allowed}))))),
      actions(button('解除联堂',()=>act('unbind',{revision:session.revision},()=>{
        sessions=sessions.filter(item=>item.id!==session.id);
        for (const member of session.members) {
          const found=overview.groups.find(group=>group.id===member.id);
          if (found) found.session=null;
        }
      }),{class:'alt','data-joint-unbind':session.id,disabled:session.issued})));
  }

  function render() {
    const candidates=overview.groups.filter(group=>group.state==='reserved'&&!group.session);
    const picks=new Set();
    const lock=button('绑定联堂合演',()=>{
      const groups=[...picks];
      const revisions=Object.fromEntries(groups.map(id=>
        [id,overview.groups.find(group=>group.id===id).revision]));
      run('sessions',{groups,revisions},result=>{
        for (const id of groups) {
          const found=overview.groups.find(group=>group.id===id);
          if (found) found.session=result.id;
        }
      });
    },{disabled:true,'data-bind':true});
    const chooser=panel(h(3,'可编组小组'),...candidates.map(group=>{
      const box=el('input',{type:'checkbox','data-bind-candidate':group.id});
      box.addEventListener('change',()=>{
        if (box.checked) picks.add(group.id); else picks.delete(group.id);
        const menus=new Set([...picks].map(id=>overview.groups.find(item=>item.id===id).menu));
        lock.disabled=picks.size<2||menus.size>1;
      });
      return el('label',{},box,group.label+' · '+group.menu+' · '+group.count+' 人');
    }),actions(lock));
    host.replaceChildren(h(2,'联堂合演编组',{'data-joint':true}),
      candidates.length?chooser:p('暂无已锁定备料且未入联堂的小组。',{class:'note'}),
      ...sessions.map(card));
  }
  render();
}
