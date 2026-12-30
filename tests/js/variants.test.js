// The label on a line's other-register variant, in the real app.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, lessonFiles, settle } = require('./load');

test('a variant is labelled by altReg; a lesson kept offline from before altReg existed: the opposite of the line', async () => {
  const files = lessonFiles();
  files['data/lessons/1/lesson_01.json'].sections[0].items[0].lines = [
    { text: 'はい。', register: 'casual', alt: 'うん。', altReg: 'casual' },
    { text: 'はい。', register: 'casual', alt: 'うん。' },
    { text: 'そうです。', register: 'polite', alt: 'そう。' },
  ];
  const a = loadApp({ files, hash: '#/b/1/1' });
  await settle();
  assert.deepEqual(a.byId('app').querySelectorAll('.tag').map((tag) => tag.textContent), ['普通体 casual', '丁寧体 teineigo', '普通体 casual']);
});
