import {query,act,Remote} from './api.js';
import {actions,button,el,h,p,states} from './ui.js';
const top=document.getElementById('groups');
const host=document.getElementById('work');
const notice=document.getElementById('notice');
let list;
let active;
let pending;
let busy=false;

const views={
  prep:()=>import('./preparation.js'),
  materials:()=>import('./handout.js'),
  teaching:()=>import('./teaching.js'),
  history:()=>import('./history.js'),
  record:()=>import('./records.js'),
};
const labels={prep:'准备稿',materials:'领料',teaching:'演示',history:'办理流水',record:'课后记录'};

function inform(text,fail=false) {
  notice.textContent=text;
  notice.className=fail?'error':'';
}

async function overview() {
  list=await query('groups');
  top.replaceChildren(el('ul',{class:'grid'},...list.groups.map(group=>el('li',{class:'card'},
    h(3,group.label),p(group.menu+' · '+group.count+' 人'),
    p(states[group.state],{'data-state':group.id}),
    actions(button('进入小组',()=>open(group.id,'prep'),{'data-group':group.id}))))));
}

function fresh() {
  active?.abort();
  active=new AbortController();
  host.hidden=false;
  host.textContent='正在打开…';
  return active.signal;
}

async function open(id,kind) {
  const scope=fresh();
  const current=list.groups.find(group=>group.id===id);
  const work=el('div',{});
  const navigation=actions(...Object.entries(labels).map(([key,label])=>button(label,()=>open(id,key),
    {class:'alt','data-view':key,disabled:key==='record'&&current.state!=='finished'})));
  host.replaceChildren(navigation,work);
  const events={signal:scope,submit:(operation,input)=>submit(scope,id,kind,operation,input)};
  try {
    const chunk=await views[kind]();
    if (scope.aborted) return;
    if (kind==='prep') await chunk.preparation(work,id,list.menus,events);
    else if (kind==='materials') await chunk.handout(work,id,events);
    else if (kind==='teaching') await chunk.teaching(work,id,events);
    else if (kind==='history') await chunk.history(work,id,events);
    else await chunk.records(work,scope,id);
  } catch(error) {
    if (!scope.aborted) work.textContent=error.message;
  }
}

async function external(kind) {
  const signal=fresh();
  const loaders={
    pantry:()=>import('./pantry.js').then(module=>module.pantry),
    records:()=>import('./records.js').then(module=>module.records),
    joint:()=>import('./joint.js').then(module=>module.joint),
  };
  try {
    const view=await loaders[kind]();
    if (!signal.aborted) await view(host,signal,kind==='joint'?list:undefined);
  } catch(error) {
    if (!signal.aborted) host.textContent=error.message;
  }
}

function submit(signal,id,kind,operation,input) {
  if (busy||pending||signal.aborted) return false;
  pending={signal,id,kind,operation,input,key:crypto.randomUUID()};
  return settle();
}

async function settle() {
  if (!pending||busy) return false;
  busy=true;
  const op=pending;
  inform('正在办理…');
  try {
    const response=await act(op.id,op.operation,op.key,op.input);
    pending=null;
    await overview();
    if (!op.signal.aborted) await open(op.id,op.operation==='finish'?'record':op.kind);
    inform(response.reused?'已取回原办理结果。':'办理完成。');
    return true;
  } catch(error) {
    if (error instanceof Remote&&error.status<500) pending=null;
    if (pending) {
      inform('办理回执暂未收到。',true);
      notice.append(' ',button('重新确认',settle,{class:'alt'}));
    } else if (error.name!=='AbortError') {
      inform(error.message,true);
      if (error.code==='stale_group') notice.append(' ',button('重新读取当前工作版',async()=>{
        await overview();
        await open(op.id,op.kind);
      },{class:'alt'}));
    }
    return false;
  } finally {busy=false;}
}

document.getElementById('pantry').addEventListener('click',()=>external('pantry'));
document.getElementById('records').addEventListener('click',()=>external('records'));
document.getElementById('joint').addEventListener('click',()=>external('joint'));
overview().catch(error=>inform(error.message,true));
