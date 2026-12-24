const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { seconds, sectionArgs, subtitleToText, preview } = require('./media-tools');
const { historyStore } = require('./history-store');

assert.equal(seconds('1:02:03.5'), 3723.5);
for (const value of ['-1', '1:60', 'abc', Infinity]) assert.throws(() => seconds(value));
assert.deepEqual(sectionArgs({ start: '0:10', end: '20.5' }), ['--download-sections', '*10-20.5', '--force-keyframes-at-cuts']);
assert.throws(() => sectionArgs({ start: 20, end: 10 }));
const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello &amp; <b>world</b>\n\n00:00:02.000 --> 00:00:03.000\nHello &amp; <b>world</b>\n\n00:00:04.000 --> 00:00:05.000\nNext';
assert.equal(subtitleToText(vtt), 'Hello & world\nNext\n');
assert.equal(subtitleToText(vtt, { start: 3, end: 6 }), 'Next\n');
assert.equal(preview({ title: 'Clip', duration: 10, tbr: 800 }).size, 1000000);
assert.equal(preview({ title: '<script>', thumbnail: 'file:///secret' }).thumbnail, '');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frameport-history-test-'));
try {
  const history = historyStore(path.join(root, 'history.json'));
  assert.deepEqual(history.list(), []);
  history.add([{ file: path.join(root, 'missing.mp4'), title: 'Clip' }]);
  const [row] = history.list();
  assert.equal(row.exists, false);
  history.forget(row.id);
  assert.deepEqual(history.list(), []);
  fs.writeFileSync(path.join(root, 'history.json'), 'broken');
  assert.throws(() => history.add([]), 'Corrupt history must not be overwritten');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log('Media options, captions, estimates and history passed');
