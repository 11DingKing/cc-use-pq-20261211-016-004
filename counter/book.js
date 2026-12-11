import {DatabaseSync} from 'node:sqlite';
import {groups,menuList,groupPlan,recipe,lesson} from '../workshop/menu.js';
import {demand,expectRevision} from '../workshop/rules.js';
import {inventory,allocate,reserve,materialStatus} from '../ingredients/allocation.js';
import {forecast,remaining,foodDemand} from '../ingredients/forecast.js';
import {stageStatus,handout,demonstrated,finish} from '../workshop/progress.js';
import {detail,overview,printable,actionLog} from '../workshop/records.js';
import {teachingSummary} from '../workshop/summary.js';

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
  `);
  const write = db.prepare('INSERT INTO groups VALUES (?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value');
  const read = db.prepare('SELECT value FROM groups WHERE id=?');
  const all = db.prepare('SELECT value FROM groups ORDER BY rowid');
  const receipt = db.prepare('SELECT content,value FROM receipts WHERE id=?');
  const save = db.prepare('INSERT INTO receipts VALUES (?,?,?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!all.all().length) for (const group of groups) {
      const initial = {id:group.id,state:'draft',revision:0,plan:groupPlan({...group,label:group.title}),
        allocation:[],done:{},record:null,history:[]};
      write.run(group.id,JSON.stringify(initial));
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }
  const works = () => all.all().map(decode);
  function group(id) {
    const result = decode(read.get(id));
    demand(result,'missing_group','找不到这个工坊小组',404);
    return result;
  }
  function list() {
    return {menus:menuList(),groups:works().map(work => ({
      id:work.id,label:work.plan.label,menu:recipe(work.plan.menu).title,
      count:work.plan.count,state:work.state,revision:work.revision,
    }))};
  }
  function preview(id,input=null) {
    const work = group(id);
    const plan = input ? groupPlan(input) : work.plan;
    const proposed = !input && work.state !== 'draft'
      ? {allocation:work.allocation,shortages:[],ready:true}
      : allocate(plan,inventory(works(),id));
    return {id,state:work.state,revision:work.revision,plan,...proposed};
  }
  function submit(id,action,key,input) {
    demand(typeof key === 'string' && /^[\w-]{8,80}$/u.test(key),'bad_key','需要提供办理编号',400);
    const signature = JSON.stringify(canonical({id,action,input}));
    db.exec('BEGIN IMMEDIATE');
    try {
      const prior = receipt.get(key);
      if (prior) {
        demand(prior.content===signature,'different_request','同一操作号的内容不一致');
        db.exec('COMMIT');
        return {...decode(prior),reused:true};
      }
      const work = group(id);
      expectRevision(work,input.revision);
      const at = clock().toISOString();
      let next;
      if (action === 'plan' || action === 'cancel' || action === 'reserve') {
        demand(['draft','reserved'].includes(work.state),'inactive','已经发料的小组不能改变准备稿');
        if (action==='cancel') demand(work.state==='reserved','not_reserved','没有可取消的准备承诺');
        if (action==='reserve') demand(work.state==='draft','already_reserved','已经锁定备料');
        const plan = action === 'plan' ? groupPlan(input) : work.plan;
        const state = action === 'cancel' ? 'draft' : action === 'reserve' || work.state === 'reserved' ? 'reserved' : 'draft';
        const allocation = state === 'reserved' ? reserve(plan,works(),id) : [];
        next = {...work,revision:work.revision+1,plan,state,allocation,
          history:[...work.history,{kind:action,at}]};
      } else if (action === 'issue') next = handout(work,input.lot,at);
      else if (action === 'step') next = demonstrated(work,input.step,at);
      else {
        demand(action==='finish','unknown_action','未知操作',404);
        next = finish(work,at);
      }
      write.run(id,JSON.stringify(next));
      const output = {id,revision:next.revision,state:next.state,at};
      save.run(key,signature,JSON.stringify(output));
      db.exec('COMMIT');
      return {...output,reused:false};
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  return {
    list,group,preview,submit,
    supply:()=>remaining(works()),
    stockDetail:food=>({lots:inventory(works()).filter(row=>row.food===food),demand:foodDemand(works(),food)}),
    forecast:(id,proposal)=>forecast(group(id),proposal,works()),
    materials:id=>({id,state:group(id).state,revision:group(id).revision,rows:materialStatus(group(id))}),
    stages:id=>{
      const work=group(id);
      return {id,state:work.state,revision:work.revision,steps:stageStatus(work),summary:teachingSummary(work)};
    },
    explanation:(id,step)=>lesson(group(id).plan.menu,step),
    history:id=>actionLog(group(id)),
    records:()=>works().filter(work=>work.record).map(work=>overview(work.record)),
    record:id=>detail(group(id).record),
    printable:id=>printable(group(id).record),
    close:()=>db.close(),
  };
}
