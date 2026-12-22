// Settings -> Check for updates (js/app.js initUpdateButton), run for real with a fake service worker.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load');

const settle = () => new Promise((r) => setImmediate(r));

class FakeWorker extends EventTarget {
  constructor(state) { super(); this.state = state; }
  become(state) { this.state = state; this.dispatchEvent(new Event('statechange')); }
}

async function click({ reg = {}, controller = {}, before, register } = {}) {
  const sw = Object.assign(new EventTarget(), {
    controller, getRegistration: async () => reg && { update: async () => {}, active: controller, ...reg },
    register,
  });
  const app = loadApp({ serviceWorker: sw });
  if (before) before(sw);
  const button = app.byId('btn-update');
  button.dispatchEvent(new Event('click'));
  assert.equal(button.disabled, true);   // no double clicks while checking
  await settle();
  const run = (ms) => [...app.timers].filter(([, t]) => t.ms === ms).forEach(([id, t]) => { app.timers.delete(id); t.fn(); });
  return { ...app, button, run, hint: () => app.byId('settings-update-hint').textContent };
}

test('row is hidden without service worker support', () => {
  assert.ok(loadApp().byId('settings-update-row').classList.contains('hidden'));
});

test('no new worker: up to date, button usable again, no reload', async () => {
  const a = await click();
  assert.match(a.hint(), /up to date/);
  assert.equal(a.button.disabled, false);
  assert.equal(a.timers.size, 0);
  assert.equal(a.location.reloads, 0);
});

test('new worker: waits until it is active, then reloads once', async () => {
  const worker = new FakeWorker('installing');
  const a = await click({ reg: { installing: worker } });
  assert.match(a.hint(), /Updating/);
  worker.become('installed');
  a.run(400);
  assert.equal(a.location.reloads, 0);
  worker.become('activated');
  a.run(400); a.run(30000);
  assert.equal(a.location.reloads, 1);
  assert.match(a.hint(), /Updated/);
});

test('failed or stalled download: says so and can be retried', async () => {
  const worker = new FakeWorker('installing');
  const a = await click({ reg: { installing: worker } });
  worker.become('redundant');
  assert.match(a.hint(), /failed/);
  assert.equal(a.button.disabled, false);
  const b = await click({ reg: { installing: new FakeWorker('installing') } });
  b.run(30000);
  assert.match(b.hint(), /failed/);
  assert.equal(b.button.disabled, false);
});

test('offline: update() rejects', async () => {
  const a = await click({ reg: { update: async () => { throw new TypeError('offline'); } } });
  assert.match(a.hint(), /offline/);
  assert.equal(a.button.disabled, false);
});

test('a worker that took over after page load means a reload is the update', async () => {
  const before = (sw) => sw.dispatchEvent(new Event('controllerchange'));
  const a = await click({ before });
  a.run(400);
  assert.equal(a.location.reloads, 1);
  const first = await click({ before, controller: null });   // first install: the page is already current
  assert.match(first.hint(), /up to date/);
});

test('a worker that activates after the time limit does not reload the page; the next click does', async () => {
  const worker = new FakeWorker('installing');
  const a = await click({ reg: { installing: worker } });
  a.run(30000);
  worker.become('activated');
  assert.equal(a.timers.size, 0);
  assert.match(a.hint(), /failed/);
});

test('update() that never answers: the button comes back after the time limit', async () => {
  const a = await click({ reg: { update: () => new Promise(() => {}) } });
  assert.match(a.hint(), /Checking/);
  a.run(30000);
  assert.match(a.hint(), /failed/);
  assert.equal(a.button.disabled, false);
});

test('page open since the first install: the second controller change is an update', async () => {
  const before = (sw) => { for (let i = 0; i < 2; i++) sw.dispatchEvent(new Event('controllerchange')); };
  const a = await click({ before, controller: null });
  a.run(400);
  assert.equal(a.location.reloads, 1);
});

test('new worker already active but its controllerchange not delivered yet: reloads', async () => {
  const a = await click({ reg: { active: new FakeWorker('activated') } });
  a.run(400);
  assert.equal(a.location.reloads, 1);
});

test('no registration: registers again; a failure is reported, not hidden by a reload', async () => {
  const a = await click({ reg: null, register: async () => { throw new TypeError('failed'); } });
  assert.match(a.hint(), /Could not check/);
  assert.equal(a.button.disabled, false);
  assert.equal(a.location.reloads, 0);
  const worker = new FakeWorker('installing');
  const b = await click({ reg: null, controller: null, register: async () => ({ installing: worker, update: async () => {} }) });
  worker.become('activated');
  b.run(400);
  assert.equal(b.location.reloads, 1);
});
