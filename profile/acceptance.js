import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {counter} from '../counter/book.js';
import {serve} from '../counter/http.js';
import {trace, phases, stability, standard, waterfall} from './trace.js';
import {walk} from './journey.js';
import {markdown} from './report.js';

const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
const browser = await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
const featurePhases = {
  preparation:'preparation', forecast:'forecast', teaching:'stages',
  explain:'explanation', handout:'materials', records:'record',
  history:'history', pantry:'pantry', 'stock-detail':'stock-detail',
  joint:'joint',
};

function verifyTraffic(variant, requests, buckets) {
  for (const category of ['plan','supply','stages','lesson','record']) {
    assert.equal(buckets.entry[category], undefined, category);
  }
  assert.deepEqual(requests.filter(row => row.phase === 'entry' && row.path.startsWith('/api/'))
    .map(row => row.path), ['/api/groups']);
  for (const [path, phase] of [
    ['/api/group/morning/preview','preparation'],
    ['/api/forecast/morning','forecast'],
    ['/api/sessions','joint'],
    ['/api/group/morning/stages','stages'],
    ['/api/group/morning/lesson/mix','explanation'],
    ['/api/group/morning/materials','materials'],
    ['/api/group/morning/record','record'],
    ['/api/group/morning/history','history'],
    ['/api/supply/flour','stock-detail'],
  ]) {
    const first = requests.find(row => row.path === path);
    assert.equal(first?.phase, phase, path);
    assert.equal(first?.status, 200, path);
  }
  if (variant === 'split') {
    for (const [name, phase] of Object.entries(featurePhases)) {
      const file = manifest.split.find(entry => entry.sources.includes('client/' + name + '.js'));
      assert.ok(file?.url.startsWith('chunks/'), name);
      const first = requests.find(row => row.path === '/' + file.url);
      assert.equal(first?.phase, phase, name);
      assert.equal(first?.status, 200, name);
    }
  }
}

async function visit(variant) {
  let tick = 0;
  const model = counter(':memory:', () => new Date(Date.UTC(2026, 11, 11, 9, 0, tick++)));
  const service = serve(model, resolve('dist', variant));
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  const context = await browser.newContext({
    viewport: standard.viewport, isMobile:true, hasTouch:true, acceptDownloads:true,
  });
  try {
    const origin = 'http://127.0.0.1:' + service.address().port;
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort('blockedbyclient');
      return route.continue();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const logger = await trace(context, page, origin);
    const happened = await walk(page, logger, origin, model);
    const buckets = phases(happened.requests);
    verifyTraffic(variant, happened.requests, buckets);
    assert.deepEqual(errors, []);
    assert.equal(happened.end.display.viewport, happened.end.display.content);
    assert.equal(happened.initial.display.viewport, happened.initial.display.content);
    const layout = stability(happened.end.display.layout);
    assert.ok(layout <= .1, '累积布局偏移 ' + layout);
    return {
      outcome:happened.result, buckets, layout,
      initial:happened.initial, runtime:happened.end.values,
      waterfall:waterfall(happened.requests),
    };
  } finally {
    await context.close();
    await new Promise((resolve, reject) => service.close(error => error ? reject(error) : resolve()));
    model.close();
  }
}

try {
  const single = await visit('single');
  const split = await visit('split');
  assert.deepEqual(split.outcome, single.outcome);
  assert.ok(split.buckets.entry.script.wire < single.buckets.entry.script.wire * .7);
  const entryWire = Object.values(split.buckets.entry).reduce((sum, cell) => sum + cell.wire, 0);
  assert.ok(entryWire <= 12500, '拆包冷启动总传输 ' + entryWire + ' 字节');
  assert.ok(split.buckets.entry.script.wire <= 7800, '拆包首屏脚本 ' + split.buckets.entry.script.wire + ' 字节');
  const jointScript = split.buckets.joint?.script?.wire ?? 0;
  const jointApi = split.buckets.joint?.api?.wire ?? 0;
  assert.ok(jointScript <= 6500, '联堂窗口新增脚本 ' + jointScript + ' 字节');
  assert.ok(jointScript + jointApi <= 11500, '联堂窗口脚本与接口共 ' + (jointScript + jointApi) + ' 字节');
  const output = {chromium:browser.version(), standard, single, split};
  const where = resolve(process.env.PREP_REPORT ?? 'dist/report');
  await mkdir(where, {recursive:true});
  await writeFile(resolve(where, 'traffic.json'), JSON.stringify(output, null, 2) + '\n');
  await writeFile(resolve(where, 'comparison.md'),markdown(output));
  for (const [name, report] of Object.entries({single, split})) {
    console.log(name, JSON.stringify({
      startup:report.buckets.entry, phases:report.buckets, layout:report.layout,
      paint:report.initial.display.paint, runtime:report.runtime,
      flour:report.outcome.supply.find(row => row.id === 'flour'),
      revision:report.outcome.record.revision, calls:report.waterfall.length,
    }, null, 2));
  }
  console.log('两种构建业务结果一致；部分领料、原回执恢复、延迟脚本与库存流水通过');
} finally {
  await browser.close();
}
