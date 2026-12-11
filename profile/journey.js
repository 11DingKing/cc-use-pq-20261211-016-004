import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function walk(page, logger, origin, model) {
  const select = selector => page.locator(selector);
  const click = selector => select(selector).click();
  const see = selector => select(selector).waitFor({state: 'visible'});
  async function text(selector, expected) {
    await page.waitForFunction(({selector, expected}) =>
      document.querySelector(selector)?.textContent.includes(expected), {selector, expected});
  }
  async function view(name, marker, phase) {
    if (phase) logger.boundary(phase);
    await click('[data-view="' + name + '"]');
    await see(marker);
  }
  async function operation(selector, revision, group='morning') {
    await click(selector);
    await text('#notice', '办理完成。');
    assert.equal(model.group(group).revision, revision);
  }
  async function shared(selector, revision) {
    await click(selector);
    await text('#notice', '办理完成。');
    assert.equal(model.session('joint-1').revision, revision);
  }
  await page.goto(origin);
  await see('[data-group="morning"]');
  await page.waitForLoadState('networkidle');
  const initial = await logger.metrics();

  logger.boundary('preparation');
  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await select('[name="count"]').fill('4');
  assert.equal(await select('[data-reserve]').isDisabled(), true);

  logger.boundary('forecast');
  await click('[data-forecast]');
  await see('[data-forecast-ready="true"]');
  assert.equal(model.group('morning').revision, 0);
  await operation('[data-save]', 1);
  await text('[data-prep-version]', '1');
  await operation('[data-reserve]', 2);
  await text('[data-prep-version]', '2');
  assert.deepEqual(model.group('morning').allocation.filter(item => item.food === 'flour').map(item => [item.lot, item.grams]),
    [['F-A', 280], ['F-B', 40]]);
  const original = model.group('morning');

  logger.boundary('competing-plan');
  await click('[data-group="family"]');
  await see('[data-prep="family"]');
  await select('[name="count"]').fill('10');
  await click('[data-forecast]');
  await see('[data-forecast-ready="false"]');
  await operation('[data-save]', 1, 'family');
  await text('[data-prep-version]', '1');
  assert.equal(await select('[data-reserve]').isDisabled(), true);
  assert.deepEqual(model.group('morning'), original);
  assert.equal(model.group('family').state, 'draft');
  await select('[name="count"]').fill('3');
  await click('[data-forecast]');
  await see('[data-forecast-ready="true"]');
  await operation('[data-save]', 2, 'family');
  await operation('[data-reserve]', 3, 'family');
  assert.deepEqual(model.group('family').allocation.filter(item => item.food === 'flour').map(item => [item.lot, item.grams]),
    [['F-B', 240]]);

  logger.boundary('joint');
  await click('#joint');
  await see('[data-joint]');
  await click('[data-bind-candidate="morning"]');
  await click('[data-bind-candidate="family"]');
  await click('[data-bind]');
  await text('#notice', '办理完成。');
  await see('[data-joint-session="joint-1"]');
  assert.equal(model.group('morning').revision, 3);
  assert.equal(model.group('family').revision, 4);
  assert.equal(model.group('morning').session, 'joint-1');
  assert.deepEqual(model.session('joint-1').allocation.map(item => [item.lot, item.grams]),
    [['F-B', 80], ['W-A', 45], ['G-A', 20], ['G-B', 20], ['O-A', 5]]);
  assert.equal(await select('[data-joint-step="mix"]').isDisabled(), true);
  await shared('[data-joint-issue="F-B"]', 1);
  await shared('[data-joint-issue="W-A"]', 2);
  await text('[data-joint-step-status="mix"]', '可以示范');
  await shared('[data-joint-step="mix"]', 3);
  assert.ok(model.session('joint-1').done.mix);

  logger.boundary('stages');
  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="mix"]').isDisabled(), true);
  await text('[data-step-status="mix"]', '待领取食材');
  logger.boundary('explanation');
  await click('[data-lesson="mix"]');
  await see('[data-explanation="mix"]');
  await page.getByRole('button', {name:'查看英文'}).click();
  await page.getByText('Compare the labelled quantities.').waitFor();
  await page.getByRole('button', {name:'收起讲解'}).click();

  await view('materials', '[data-materials]', 'materials');
  const issueUrl = origin + '/api/group/morning/issue';
  let intercepted = 0;
  await page.route(issueUrl, async route => {
    if (intercepted++) return route.continue();
    const reply = await route.fetch();
    assert.equal(reply.status(), 201);
    await route.abort('failed');
  });
  await click('[data-issue="F-A"]');
  await text('#notice', '办理回执暂未收到。');
  assert.equal(model.group('morning').revision, 4);
  await page.getByRole('button', {name:'重新确认'}).click();
  await text('#notice', '已取回原办理结果。');
  await page.unroute(issueUrl);
  assert.equal(model.group('morning').history.filter(event => event.kind === 'issue').length, 1);
  assert.equal(model.group('morning').revision, 4);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="mix"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="F-B"]', 5);
  await operation('[data-issue="W-A"]', 6);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await operation('[data-step="mix"]', 7);
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="G-A"]', 8);
  await operation('[data-issue="O-A"]', 9);
  await view('teaching', '[data-teaching]');
  await text('[data-step-status="fold"]', '待讲台共用示范');
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);

  logger.boundary('joint-fold');
  await click('#joint');
  await see('[data-joint]');
  await shared('[data-joint-issue="G-A"]', 4);
  await shared('[data-joint-issue="G-B"]', 5);
  await shared('[data-joint-issue="O-A"]', 6);
  await shared('[data-joint-step="fold"]', 7);
  assert.ok(model.session('joint-1').done.fold);

  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await view('teaching', '[data-teaching]');
  await operation('[data-step="fold"]', 10);
  await text('[data-step-status="tell"]', '待讲台共用示范');
  assert.equal(await select('[data-step="tell"]').isDisabled(), true);

  logger.boundary('joint-tell');
  await click('#joint');
  await see('[data-joint]');
  await shared('[data-joint-step="tell"]', 8);

  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await view('teaching', '[data-teaching]');
  await operation('[data-step="tell"]', 11);
  logger.boundary('record');
  await operation('[data-finish]', 12);
  await see('[data-record="morning"]');
  await see('[data-record-session="joint-1"]');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', {name:'下载课后记录'}).click(),
  ]);
  const slip = await readFile(await download.path(), 'utf8');
  assert.ok(slip.includes('F-A · 280 g'));
  assert.ok(slip.includes('F-B · 40 g'));
  assert.ok(slip.includes('讲解呈现'));
  assert.ok(slip.includes('联堂合演 · joint-1（面团折叠示范）'));
  assert.ok(slip.includes('讲台共用示范料'));
  assert.ok(slip.includes('F-B · 80 g'));
  assert.ok(slip.includes('讲台示范环节'));
  assert.equal(model.record('morning').session.id, 'joint-1');

  await view('history', '[data-history]', 'history');
  await page.getByText('领料 面粉 · 280 g').waitFor();
  await page.getByText('联堂合演编组').waitFor();
  logger.boundary('pantry');
  await click('#pantry');
  await see('[data-pantry]');
  logger.boundary('stock-detail');
  await click('[data-food-detail="flour"]');
  await see('[data-food="flour"]');
  await page.getByText('讲台共用示范（joint-1）').waitFor();
  const flour = model.supply().find(row => row.id === 'flour');
  assert.deepEqual([flour.held, flour.issued, flour.free], [240, 400, 340]);

  logger.boundary('records-index');
  await click('#records');
  await click('[data-record-link="morning"]');
  await see('[data-record="morning"]');
  await page.waitForLoadState('networkidle');
  const end = await logger.metrics();
  return {
    requests: logger.rows(),
    initial,
    end,
    result: {
      group: model.group('morning'),
      record: model.record('morning'),
      slip,
      supply: model.supply(),
      competitor: model.group('family'),
      history: model.history('morning'),
      session: model.session('joint-1'),
    },
  };
}
