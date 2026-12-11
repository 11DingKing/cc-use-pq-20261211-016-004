import {DatabaseSync} from 'node:sqlite';
import {groups,menuList,groupPlan,recipe,lesson} from '../workshop/menu.js';
import {demand,expectRevision} from '../workshop/rules.js';
import {inventory,allocate,reserve,materialStatus} from '../ingredients/allocation.js';
import {forecast,remaining,foodDemand} from '../ingredients/forecast.js';
import {stageStatus,handout,demonstrated,finish} from '../workshop/progress.js';
import {detail,overview,printable,actionLog} from '../workshop/records.js';
import {teachingSummary} from '../workshop/summary.js';
import {bindSession,sessionMaterials,sessionStages,sessionIssue,sessionDemonstrate,
  leaveSession,dissolvable,unbindable} from '../workshop/session.js';

const decode = row => row && JSON.parse(row.value);
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])]));
}

export function counter(path,clock=()=>new Date()) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=2000;
    CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY,content TEXT NOT NULL,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY,value TEXT NOT NULL);
  `);
  const write = db.prepare('INSERT INTO groups VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');
  const read = db.prepare('SELECT value FROM groups WHERE id=?');
  const all = db.prepare('SELECT value FROM groups ORDER BY rowid');
  const receipt = db.prepare('SELECT content,value FROM receipts WHERE id=?');
  const save = db.prepare('INSERT INTO receipts VALUES (?,?,?)');
  const writeSession = db.prepare('INSERT INTO sessions VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');
  const readSession = db.prepare('SELECT value FROM sessions WHERE id=?');
  const allSessions = db.prepare('SELECT value FROM sessions ORDER BY rowid');
  const dropSession = db.prepare('DELETE FROM sessions WHERE id=?');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!all.all().length) for (const group of groups) {
      const initial = {id:group.id,state:'draft',revision:0,plan:groupPlan({...group,label:group.title}),
        allocation:[],done:{},record:null,session:null,history:[]};
      write.run(group.id,JSON.stringify(initial));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const works = () => all.all().map(decode);
  const sessions = () => allSessions.all().map(decode);
  function group(id) {
    const result = decode(read.get(id));
    demand(result,'missing_group','找不到这个工坊小组',404);
    return result;
  }
  function storedSession(id) {
    return decode(readSession.get(id)) ?? null;
  }
  function sessionFor(work, pool = sessions()) {
    return work.session ? pool.find(item => item.id === work.session) ?? null : null;
  }
  function list() {
    return {menus:menuList(),groups:works().map(work => ({
      id:work.id,label:work.plan.label,menu:recipe(work.plan.menu).title,
      count:work.plan.count,state:work.state,revision:work.revision,
      session:work.session ?? null,
    }))};
  }
  function preview(id,input=null) {
    const work = group(id);
    const plan = input ? groupPlan(input) : work.plan;
    const proposed = !input && work.state !== 'draft'
      ? {allocation:work.allocation,shortages:[],ready:true}
      : allocate(plan,inventory(works(),id,sessions()));
    return {id,state:work.state,revision:work.revision,plan,...proposed};
  }
  function transact(key,signature,effect) {
    demand(typeof key === 'string' && /^[\w-]{8,80}$/u.test(key),'bad_key','需要提供办理编号',400);
    db.exec('BEGIN IMMEDIATE');
    try {
      const prior = receipt.get(key);
      if (prior) {
        demand(prior.content===signature,'different_request','同一操作号的内容不一致');
        db.exec('COMMIT');
        return {...decode(prior),reused:true};
      }
      const output = effect();
      save.run(key,signature,JSON.stringify(output));
      db.exec('COMMIT');
      return {...output,reused:false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function submit(id,action,key,input) {
    return transact(key,JSON.stringify(canonical({id,action,input})),() => {
      const work = group(id);
      expectRevision(work,input.revision);
      const at = clock().toISOString();
      let next;
      if (action === 'plan' || action === 'cancel' || action === 'reserve') {
        demand(['draft','reserved'].includes(work.state),'inactive','已经发料的小组不能改变准备稿');
        if (action==='cancel') demand(work.state==='reserved','not_reserved','没有可取消的准备承诺');
        if (action==='reserve') demand(work.state==='draft','already_reserved','已经锁定备料');
        if (action==='plan') demand(!work.session,'in_session','联堂中的小组请先退出联堂再调整准备稿');
        const plan = action === 'plan' ? groupPlan(input) : work.plan;
        const state = action === 'cancel' ? 'draft' : action === 'reserve' || work.state === 'reserved' ? 'reserved' : 'draft';
        const allocation = state === 'reserved' ? reserve(plan,works(),id,sessions()) : [];
        const events = [...work.history];
        if (action === 'cancel' && work.session) events.push({kind:'leave',session:work.session,at});
        events.push({kind:action,at});
        next = {...work,revision:work.revision+1,plan,state,allocation,session:null,history:events};
        if (action === 'cancel' && work.session) {
          const session = storedSession(work.session);
          if (session) {
            const left = leaveSession(session,id,at);
            if (dissolvable(left)) dropSession.run(session.id);
            else writeSession.run(session.id,JSON.stringify(left));
          }
        }
      } else if (action === 'issue') next = handout(work,input.lot,at);
      else if (action === 'step') next = demonstrated(work,input.step,at,sessionFor(work));
      else {
        demand(action==='finish','unknown_action','未知操作',404);
        next = finish(work,at,sessionFor(work));
      }
      write.run(id,JSON.stringify(next));
      return {id,revision:next.revision,state:next.state,at};
    });
  }
  function sessionView(session, allWorks = works()) {
    return {
      id:session.id,title:recipe(session.menu).title,revision:session.revision,
      members:session.members.map(id => {
        const work = allWorks.find(item => item.id === id);
        return {id,label:work?.plan.label ?? id,state:work?.state ?? 'missing'};
      }),
      materials:sessionMaterials(session).map(({food,name,grams,issued,lots}) =>
        ({food,name,grams,issued,
          lots:lots.map(({lot,grams:amount,issued:sent}) => ({lot,grams:amount,issued:sent}))})),
      steps:sessionStages(session).map(({id,title,done,missing,waitingFor,allowed}) =>
        ({id,title,done,missing,waitingFor,allowed})),
      issued:session.allocation.some(row => row.issued > 0),
    };
  }
  function bind(key,input) {
    return transact(key,JSON.stringify(canonical({action:'bind',input})),() => {
      const at = clock().toISOString();
      const session = bindSession(works(),sessions(),input,at);
      writeSession.run(session.id,JSON.stringify(session));
      for (const id of session.members) {
        const work = group(id);
        write.run(id,JSON.stringify({...work,session:session.id,revision:work.revision+1,
          history:[...work.history,{kind:'bind',session:session.id,at}]}));
      }
      return {id:session.id,revision:session.revision,at,view:sessionView(session)};
    });
  }
  function sessionSubmit(id,action,key,input) {
    return transact(key,JSON.stringify(canonical({id,action,input})),() => {
      const session = storedSession(id);
      demand(session,'missing_session','找不到这场联堂合演',404);
      demand(Number.isSafeInteger(input?.revision) && session.revision === input.revision,
        'stale_group','联堂工作版已改变，请刷新',409,{revision:session.revision});
      const at = clock().toISOString();
      if (action === 'issue' || action === 'step') {
        const next = action === 'issue' ? sessionIssue(session,input.lot,at)
          : sessionDemonstrate(session,input.step,at);
        writeSession.run(id,JSON.stringify(next));
        return {id,revision:next.revision,at,view:sessionView(next)};
      }
      demand(action==='unbind','unknown_action','未知操作',404);
      unbindable(session);
      for (const member of session.members) {
        const work = group(member);
        write.run(member,JSON.stringify({...work,session:null,revision:work.revision+1,
          history:[...work.history,{kind:'unbind',at}]}));
      }
      dropSession.run(id);
      return {id,revision:session.revision+1,at,dissolved:true};
    });
  }

  return {
    list,group,preview,submit,bind,sessionSubmit,
    session:id=>storedSession(id),
    sessions:()=>sessions().map(session=>sessionView(session)),
    supply:()=>remaining(works(),sessions()),
    stockDetail:food=>({lots:inventory(works(),null,sessions()).filter(row=>row.food===food),
      demand:foodDemand(works(),food,sessions())}),
    forecast:(id,proposal)=>forecast(group(id),proposal,works(),sessions()),
    materials:id=>({id,state:group(id).state,revision:group(id).revision,rows:materialStatus(group(id))}),
    stages:id=>{
      const work=group(id);
      const session=sessionFor(work);
      return {id,state:work.state,revision:work.revision,session:work.session ?? null,
        steps:stageStatus(work,session),summary:teachingSummary(work,session)};
    },
    explanation:(id,step)=>lesson(group(id).plan.menu,step),
    history:id=>actionLog(group(id)),
    records:()=>works().filter(work=>work.record).map(work=>overview(work.record)),
    record:id=>detail(group(id).record),
    printable:id=>printable(group(id).record),
    close:()=>db.close(),
  };
}
