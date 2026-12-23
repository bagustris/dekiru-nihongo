// Settings -> Install (js/app.js renderInstallRow): the whole section shows only when the browser offers an
// install, so it never takes up room above Check for updates for nothing (#31).
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp } = require('./load');

test('the Install section follows the browser offer', () => {
  const app = loadApp();
  const hidden = () => app.byId('settings-install-row').classList.contains('hidden');
  assert.equal(hidden(), true);
  app.window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }));
  assert.equal(hidden(), false);
  app.window.dispatchEvent(new Event('appinstalled'));
  assert.equal(hidden(), true);
});
