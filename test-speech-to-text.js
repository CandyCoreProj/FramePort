const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createSpeechToText, WHISPER_VERSION } = require('./speech-to-text');

(async () => {
  assert.equal(WHISPER_VERSION, '1.2.1');
  assert.throws(() => createSpeechToText('relative'), /absolute local path/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frameport-speech-test-'));
  try {
    const speechRoot = path.join(root, 'speech');
    const service = createSpeechToText(speechRoot);
    const status = await service.status();
    assert.equal(status.ready, false);
    assert.ok(status.detail);
    assert.equal(fs.existsSync(speechRoot), false, 'Status must not create or install an environment');
    await assert.rejects(service.transcribe('relative.wav'), /absolute local path/);
    await assert.rejects(service.transcribe(path.join(root, 'missing.wav'), { language: '--bad' }), /language code/);
    await assert.rejects(service.transcribe(path.join(root, 'missing.wav')), /ENOENT/);
    const input = path.join(root, 'fixture.wav');
    fs.writeFileSync(input, 'test fixture, never decoded');
    await assert.rejects(service.transcribe(input), /not installed/);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(service.status({ signal: controller.signal }), { name: 'AbortError' });

    if (status.python) {
      const candidates = process.platform === 'win32' ? [['python', []], ['py', ['-3']]] : [['python3', []], ['python', []]];
      const selected = candidates.find(([command, prefix]) => spawnSync(command, [...prefix, '--version'], { windowsHide: true }).status === 0);
      assert.ok(selected);
      const [command, prefix] = selected;
      const syntax = spawnSync(command, [...prefix, '-c', 'import ast,sys;ast.parse(open(sys.argv[1],encoding="utf8").read())',
        path.join(__dirname, 'speech-to-text.py')], { windowsHide: true });
      assert.equal(syntax.status, 0, syntax.stderr?.toString());
      fs.writeFileSync(path.join(root, 'faster_whisper.py'), `from types import SimpleNamespace
class WhisperModel:
    def __init__(self, model, **kwargs):
        assert model == 'base'
        assert kwargs['device'] == 'cpu' and kwargs['compute_type'] == 'int8'
    def transcribe(self, audio, **kwargs):
        assert kwargs['vad_filter'] is True and kwargs['language'] == 'th'
        return iter([SimpleNamespace(text=' local fixture ', end=1)]), SimpleNamespace(duration=1)
`);
      const fixture = spawnSync(command, [...prefix, path.join(__dirname, 'speech-to-text.py'), '--audio', input,
        '--cache-root', path.join(root, 'models'), '--language', 'th'],
      { windowsHide: true, encoding: 'utf8', env: { ...process.env, PYTHONPATH: root, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf8' } });
      assert.equal(fixture.status, 0, fixture.stderr);
      assert.equal(fixture.stdout.trim(), 'local fixture');
      const progress = fixture.stderr.trim().split(/\r?\n/).map((line) => JSON.parse(line.replace(/^FRAMEPORT_SPEECH /, '')));
      assert.equal(progress.at(-1).percent, 100);
    }
    console.log('Speech self-check passed: validation, read-only status, missing environment, cancellation, Python syntax and fixture protocol; no libraries/models installed');
  } finally {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    assert.ok(path.basename(root).startsWith('frameport-speech-test-'));
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
