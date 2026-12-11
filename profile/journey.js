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

  await click('[data-group="morning"]');
  await see('[data-prep="morning"]');
  await view('teaching', '[data-teaching]', 'stages');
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
  assert.equal(model.group('morning').revision, 3);
  await page.getByRole('button', {name:'重新确认'}).click();
  await text('#notice', '已取回原办理结果。');
  await page.unroute(issueUrl);
  assert.equal(model.group('morning').history.filter(event => event.kind === 'issue').length, 1);
  assert.equal(model.group('morning').revision, 3);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="mix"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="F-B"]', 4);
  await operation('[data-issue="W-A"]', 5);
  await view('teaching', '[data-teaching]');
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await operation('[data-step="mix"]', 6);
  assert.equal(await select('[data-step="fold"]').isDisabled(), true);
  await view('materials', '[data-materials]');
  await operation('[data-issue="G-A"]', 7);
  await operation('[data-issue="O-A"]', 8);
  await view('teaching', '[data-teaching]');
  await operation('[data-step="fold"]', 9);
  await operation('[data-step="tell"]', 10);
  logger.boundary('record');
  await operation('[data-finish]', 11);
  await see('[data-record="morning"]');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', {name:'下载课后记录'}).click(),
  ]);
  const slip = await readFile(await download.path(), 'utf8');
  assert.ok(slip.includes('F-A · 280 g'));
  assert.ok(slip.includes('F-B · 40 g'));
  assert.ok(slip.includes('讲解呈现'));

  await view('history', '[data-history]', 'history');
  await page.getByText('领料 面粉 · 280 g').waitFor();
  logger.boundary('pantry');
  await click('#pantry');
  await see('[data-pantry]');
  logger.boundary('stock-detail');
  await click('[data-food-detail="flour"]');
  await see('[data-food="flour"]');
  const flour = model.supply().find(row => row.id === 'flour');
  assert.deepEqual([flour.held, flour.issued, flour.free], [0, 320, 660]);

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
    },
  };
}
