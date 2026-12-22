// The fetch handler of the real sw.js, with everything already cached.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT } = require('./load');

const SCOPE = 'https://x.test/app/';

async function get(file) {
  const handlers = {}, fetched = [];
  const cache = { match: async () => new Response('cached'), put: async () => {} };
  const self = { registration: { scope: SCOPE }, location: new URL(`${SCOPE}sw.js`), addEventListener: (t, fn) => { handlers[t] = fn; } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8'), {
    self, URL, Response, AbortController, setTimeout, clearTimeout, console, caches: { open: async () => cache },
    fetch: async (u) => { fetched.push(String(u)); return new Response('new'); },
  });
  let reply;
  const waits = [];
  handlers.fetch({ request: new Request(SCOPE + file), respondWith: (p) => { reply = p; }, waitUntil: (p) => waits.push(p) });
  const text = await (await reply).text();
  await Promise.all(waits);
  return { text, fetched };
}

test('core files come from the cache and are not refreshed one by one', async () => {
  for (const f of ['', 'index.html', 'js/app.js', 'js/app.js?x']) assert.deepEqual(await get(f), { text: 'cached', fetched: [] });
});

test('other files are refreshed in the background', async () => {
  assert.deepEqual(await get('data/other.json'), { text: 'cached', fetched: [`${SCOPE}data/other.json`] });
});
