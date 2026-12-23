const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src/index.js'), 'utf8');

function loadWorker(fetchImpl = global.fetch, overrides = {}) {
  const transformed = source.replace(/^import .*;\r?\n/gm, '').replace('export default {', 'const worker = {')
    + '\nmodule.exports = { worker, isValidISODate, fetchJson, fetchTopStories, fetchStory, getTop10Stories };';
  const context = {
    module: { exports: {} },
    exports: {},
    fetch: fetchImpl,
    Request,
    Response,
    URL,
    AbortSignal,
    Date,
    console,
    setTimeout,
    clearTimeout,
    ...overrides,
  };
  vm.runInNewContext(transformed, context, { filename: 'src/index.js' });
  return context.module.exports;
}

test('calendar dates are validated strictly', () => {
  const { isValidISODate } = loadWorker();
  assert.equal(isValidISODate('2026-08-07'), true);
  assert.equal(isValidISODate('2026-02-29'), false);
  assert.equal(isValidISODate('2026-13-01'), false);
  assert.equal(isValidISODate('2026-8-7'), false);
});

test('API and trigger reject invalid methods or dates before side effects', async () => {
  const { worker } = loadWorker();
  const context = { waitUntil() { throw new Error('waitUntil must not run'); } };

  const invalidDate = await worker.fetch(
    new Request('https://news.example/api/news?date=2026-02-29'),
    {},
    context
  );
  assert.equal(invalidDate.status, 400);
  assert.equal(invalidDate.headers.get('x-robots-tag'), 'noindex, nofollow');

  const apiMethod = await worker.fetch(new Request('https://news.example/api/news', { method: 'POST' }), {}, context);
  assert.equal(apiMethod.status, 405);
  assert.equal(apiMethod.headers.get('allow'), 'GET');
  assert.equal(apiMethod.headers.get('x-robots-tag'), 'noindex, nofollow');

  const triggerMethod = await worker.fetch(new Request('https://news.example/trigger'), {}, context);
  assert.equal(triggerMethod.status, 405);
  assert.equal(triggerMethod.headers.get('allow'), 'POST');
  assert.equal(triggerMethod.headers.get('x-robots-tag'), 'noindex, nofollow');

  const notFound = await worker.fetch(new Request('https://news.example/not-found'), {}, context);
  assert.equal(notFound.status, 404);
  assert.equal(notFound.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('Hacker News fetches fail closed on bad status and schema', async () => {
  const statusWorker = loadWorker(async () => new Response('unavailable', { status: 503 }));
  await assert.rejects(statusWorker.fetchTopStories(), /Upstream request failed \(503\)/);

  const schemaWorker = loadWorker(async () => Response.json({ unexpected: true }));
  await assert.rejects(schemaWorker.fetchTopStories(), /invalid story list/);
  assert.equal(await schemaWorker.fetchStory(-1), null);
});

test('deployed UI keeps API data out of inline event attributes', () => {
  const html = fs.readFileSync(path.join(root, 'public/hn/index.html'), 'utf8');
  assert.match(html, /<meta name="robots" content="index, follow,/);
  assert.match(html, /<script type="application\/ld\+json">/);
  assert.doesNotMatch(html, /onclick=["']openModal/);
  assert.doesNotMatch(html, /escapeAttr\s*\(/);
  assert.match(html, /data-news-index="\$\{i\}"/);
  assert.match(html, /closest\(['"]\[data-news-index\]['"]\)/);
  assert.match(html, /url\.protocol === 'https:' \|\| url\.protocol === 'http:'/);
  assert.match(html, /new URLSearchParams\(\{ date: explicitDate \}\)/);
  assert.match(html, /explained_plain_v1/);
  assert.match(html, /timeZone: 'Asia\/Seoul'/);
  assert.match(html, /function requestClose/);
  assert.doesNotMatch(html, /modal-close'\)\.addEventListener\('click', \(\) => \{\s*history\.back\(\)/);
  const session = fs.readFileSync(path.join(root, 'public/assets/js/archerlab-session.js'), 'utf8');
  const bindEvents = session.slice(session.indexOf('function bindEvents'));
  assert.ok(bindEvents.indexOf("removeEventListener('visibilitychange'") < bindEvents.indexOf("addEventListener('visibilitychange'"));
  assert.match(source, /ORDER BY rank ASC/);
  assert.doesNotMatch(source, /ORDER BY score DESC/);
});

function hackerNews(failingIds) {
  return async url => {
    if (String(url).endsWith('/topstories.json')) return Response.json(Array.from({ length: 20 }, (_, i) => i + 1));
    const id = Number(String(url).match(/item\/(\d+)\.json/)[1]);
    if (failingIds.includes(id)) return new Response('unavailable', { status: 503 });
    return Response.json({ id, type: 'story', title: `Story ${id}` });
  };
}

test('one failed Hacker News item is skipped, but an incomplete lineup is not stored', async () => {
  const silent = { console: { log() {}, error() {}, warn() {} } };
  const stories = await loadWorker(hackerNews([1, 4]), silent).getTop10Stories();
  assert.equal(stories.map(story => story.id).join(), '2,3,5,6,7,8,9,10,11,12');
  const outage = loadWorker(hackerNews(Array.from({ length: 15 }, (_, i) => i + 1)), silent);
  await assert.rejects(outage.getTop10Stories(), /story fetch failed \(15\/20\)/);
});

test('the retry cron fills only a missing edition and targets the same date as the main cron', async () => {
  const wrangler = fs.readFileSync(path.join(root, 'wrangler.toml'), 'utf8');
  const crons = [...wrangler.match(/^crons = \[(.*?)\]/m)[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(crons, ['0 14 * * *', '30 14 * * *']);
  async function run(cron, now, existing) {
    const calls = { checked: [], stored: [], prepared: [], fetches: 0 };
    class FixedDate extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return Date.parse(now); }
    }
    const respond = hackerNews([]);
    const { worker } = loadWorker(async url => { calls.fetches++; return respond(url); }, {
      Date: FixedDate,
      console: { log() {}, error() {}, warn() {} },
      prepareNews: async (stories, _complete, _fetch, options) => {
        calls.prepared.push(options);
        return stories.map(() => ({ translation_status: 'full' }));
      },
      storeNews: async (_env, date) => { calls.stored.push(date); },
    });
    const env = { DB: { prepare: () => ({ bind: date => ({ async first() { calls.checked.push(date); return existing ? { 1: 1 } : null; } }) }) } };
    let work;
    await worker.scheduled({ cron }, env, { waitUntil(promise) { work = promise; } });
    await work;
    return calls;
  }
  const first = await run(crons[0], '2026-12-14T14:00:05Z', false);
  assert.deepEqual(first.stored, ['2026-12-15']);
  assert.ok(first.prepared[0].deadlineMs > 0 && first.prepared[0].deadlineMs < 15 * 60 * 1000);
  const retry = await run(crons[1], '2026-12-14T14:30:05Z', false);
  assert.deepEqual(retry.checked, ['2026-12-15']);
  assert.deepEqual(retry.stored, ['2026-12-15']);
  const skipped = await run(crons[1], '2026-12-14T14:30:05Z', true);
  assert.deepEqual(skipped.checked, ['2026-12-15']);
  assert.deepEqual(skipped.stored, []);
  assert.equal(skipped.prepared.length, 0);
  assert.equal(skipped.fetches, 0);
});

test('Tab stays inside the open article dialog', () => {
  const html = fs.readFileSync(path.join(root, 'public/hn/index.html'), 'utf8');
  const code = html.slice(html.indexOf('  function trapModalFocus'), html.indexOf("  document.addEventListener('keydown'"));
  const document = { activeElement: null };
  const element = id => ({ id, focus() { document.activeElement = this; } });
  const close = element('modal-close'), url = element('modal-url'), hn = element('modal-hn'), outside = element('outside');
  let open = true;
  const backdrop = { classList: { contains: () => open }, contains: node => [close, url, hn].includes(node) };
  document.getElementById = id => ({ 'modal-backdrop': backdrop, 'modal-close': close, 'modal-hn': hn })[id];
  const context = vm.createContext({ document });
  vm.runInContext(code, context);
  const press = (from, shiftKey = false, key = 'Tab') => {
    let prevented = false;
    document.activeElement = from;
    context.trapModalFocus({ key, shiftKey, preventDefault() { prevented = true; } });
    return [document.activeElement.id, prevented];
  };
  assert.deepEqual(press(hn), ['modal-close', true]);
  assert.deepEqual(press(close, true), ['modal-hn', true]);
  assert.deepEqual(press(outside), ['modal-close', true]);
  assert.deepEqual(press(url), ['modal-url', false]);
  assert.deepEqual(press(close), ['modal-close', false]);
  assert.deepEqual(press(hn, false, 'Enter'), ['modal-hn', false]);
  open = false;
  assert.deepEqual(press(hn), ['modal-hn', false]);
});
