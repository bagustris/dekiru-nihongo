// Settings on the real app: choices when storage is blocked or full, and what the dialog exposes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, FakeElement } = require('./load');

const KEY = 'dekiru-nihongo-settings';
function flip(app, id, on) {
  const input = app.byId(id);
  input.checked = on;
  input.dispatchEvent(new Event('change'));
}
const shows = (app, c) => app.document.body.classList.contains(c);

test('choices take effect for the session when they cannot be stored', () => {
  for (const broken of [['setItem'], ['setItem', 'getItem']]) {   // full; blocked altogether
    const app = loadApp({ stored: { [KEY]: '{"showKansai":true}' } });
    for (const f of broken) app.localStorage[f] = () => { throw new Error('no'); };
    flip(app, 'setting-show-alt', true);
    flip(app, 'setting-show-particles', false);
    assert.ok(shows(app, 'show-alt'));
    assert.ok(!shows(app, 'show-particles'));
    flip(app, 'setting-show-alt', false);
    assert.ok(!shows(app, 'show-alt'));
    assert.equal(app.store.get(KEY), '{"showKansai":true}');   // what was saved before is untouched
  }
});

test('once storage works again everything is stored', () => {
  const app = loadApp({ stored: { [KEY]: '{"showKansai":true}' } });
  const { setItem } = app.localStorage;
  app.localStorage.setItem = () => { throw new Error('full'); };
  flip(app, 'setting-show-alt', true);
  app.localStorage.setItem = setItem;
  flip(app, 'setting-auto-next', true);
  const saved = JSON.parse(app.store.get(KEY));
  assert.deepEqual([saved.showAlt, saved.showKansai, saved.autoNext], [true, true, true]);
});

test('damaged settings fall back to the defaults', () => {
  for (const text of ['{', 'null', '7']) {
    const app = loadApp({ stored: { [KEY]: text } });
    assert.ok(shows(app, 'show-particles') && !shows(app, 'show-alt'), text);
  }
});

test('the page behind the open dialog is inert, so Tab stays inside', () => {
  const app = loadApp();
  const behind = ['app-header', 'app', 'player-bar'].map(app.byId);
  app.byId('btn-settings').dispatchEvent(new Event('click'));
  assert.deepEqual(behind.map((n) => n.inert), [true, true, true]);
  app.document.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }));
  assert.deepEqual(behind.map((n) => n.inert), [false, false, false]);
  assert.ok(app.byId('settings-overlay').classList.contains('hidden'));
});

test('the chosen speed is exposed as aria-pressed', () => {
  const buttons = ['0.75', '1', '1.25'].map((v) => Object.assign(new FakeElement('button'), { className: 'segmented-btn', dataset: { value: v } }));
  const app = loadApp({ prepare: (byId) => byId('setting-speed').append(...buttons) });
  const pressed = () => buttons.map((b) => b.attrs['aria-pressed']);
  assert.deepEqual(pressed(), ['false', 'true', 'false']);
  const click = new Event('click');
  Object.defineProperty(click, 'target', { value: { closest: () => buttons[0] } });
  app.byId('setting-speed').dispatchEvent(click);
  assert.deepEqual(pressed(), ['true', 'false', 'false']);
  assert.equal(app.audio.playbackRate, 0.75);
});
