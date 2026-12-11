import {allocate, inventory} from '../ingredients/allocation.js';
import {title} from '../ingredients/pantry.js';
import {demand} from './rules.js';
import {groupPlan, lesson, recipe} from './menu.js';

// A joint session (联堂合演) binds two or more reserved groups sharing one menu.
// The session itself holds one extra one-person teacher demonstration portion,
// allocated from free stock by lot arrival order, issued at most once globally.

function nextId(sessions) {
  let serial = 1;
  while (sessions.some(session => session.id === 'joint-' + serial)) serial++;
  return 'joint-' + serial;
}

export function teacherPlan(menu) {
  return groupPlan({menu, count: 1, label: '讲台共用示范'});
}

export function bindSession(works, sessions, input, at) {
  const ids = input.groups;
  demand(Array.isArray(ids) && ids.length >= 2, 'bad_groups', '联堂合演至少需要两个小组', 422);
  demand(ids.every(id => typeof id === 'string'), 'bad_groups', '联堂小组编号不正确', 422);
  demand(new Set(ids).size === ids.length, 'bad_groups', '联堂小组不能重复', 422);
  const members = ids.map(id => {
    const work = works.find(item => item.id === id);
    demand(work, 'missing_group', '找不到这个工坊小组', 404);
    return work;
  });
  for (const work of members) {
    demand(work.state === 'reserved', 'not_reserved', '只有已锁定备料的小组才能加入联堂');
    demand(Object.keys(work.done).length === 0, 'already_started', '已完成演示环节的小组不能加入联堂');
    demand(!work.session, 'in_session', '小组已在其他联堂合演中');
    const revision = input.revisions?.[work.id];
    demand(Number.isSafeInteger(revision) && work.revision === revision,
      'stale_group', '小组工作版已改变，请刷新', 409, {revision: work.revision});
  }
  const menu = members[0].plan.menu;
  demand(members.every(work => work.plan.menu === menu), 'menu_mismatch', '联堂小组的菜单必须相同');
  const result = allocate(teacherPlan(menu), inventory(works, null, sessions));
  demand(result.ready, 'shortage', '自由库存不足以锁定教师共用示范料，各组原有锁定保持不变', 409,
    {shortages: result.shortages});
  const session = {
    id: nextId(sessions), menu, members: ids.slice(), allocation: result.allocation,
    done: {}, revision: 0, created: at, history: [{kind: 'bind', at}],
  };
  return session;
}

export function sessionMaterials(session) {
  return recipe(session.menu).supplies.map(item => {
    const selected = session.allocation.filter(row => row.food === item.food);
    const held = selected.reduce((sum, row) => sum + row.grams, 0);
    const issued = selected.reduce((sum, row) => sum + row.issued, 0);
    return {food: item.food, name: title(item.food), each: item.each, grams: item.each,
      held, issued, ready: issued === item.each, lots: selected};
  });
}

export function sessionStages(session) {
  const materials = new Map(sessionMaterials(session).map(row => [row.food, row]));
  return recipe(session.menu).steps.map(step => {
    const done = session.done[step.id] ?? null;
    const missing = step.uses.filter(food => !materials.get(food)?.ready);
    const before = step.after.filter(id => !session.done[id]);
    const allowed = !done && !missing.length && !before.length;
    return {id: step.id, title: step.title, minutes: step.minutes, uses: step.uses,
      after: step.after, done, missing, waitingFor: before, allowed};
  });
}

export function sessionIssue(session, lot, at) {
  const row = session.allocation.find(item => item.lot === lot);
  demand(row, 'missing_lot', '联堂没有这份共用示范料', 404);
  demand(row.issued === 0, 'issued', '该共用示范批次已经发放');
  return {...session, revision: session.revision + 1,
    allocation: session.allocation.map(item => item.lot === lot ? {...item, issued: item.grams} : item),
    history: [...session.history, {kind: 'issue', lot, at}]};
}

export function sessionDemonstrate(session, id, at) {
  lesson(session.menu, id);
  const row = sessionStages(session).find(item => item.id === id);
  demand(row.allowed, 'not_ready', '请先发放本环节共用示范食材并完成上一共用环节', 409,
    {missing: row.missing, before: row.waitingFor, done: Boolean(row.done)});
  return {...session, revision: session.revision + 1,
    done: {...session.done, [id]: at},
    history: [...session.history, {kind: 'step', step: id, at}]};
}

// A group leaving keeps every shared commitment for the remaining members.
export function leaveSession(session, groupId, at) {
  return {...session, members: session.members.filter(id => id !== groupId),
    revision: session.revision + 1,
    history: [...session.history, {kind: 'leave', group: groupId, at}]};
}

// The shared portion only returns to free stock when nothing of it was issued.
export function dissolvable(session) {
  return session.members.length === 0 && session.allocation.every(row => row.issued === 0);
}

export function unbindable(session) {
  demand(session.allocation.every(row => row.issued === 0),
    'shared_issued', '共用示范料已发放，不能解除联堂');
}
