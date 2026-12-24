const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { StringDecoder } = require('node:string_decoder');

const WHISPER_VERSION = '1.2.1';
const PROGRESS_PREFIX = 'FRAMEPORT_SPEECH ';

function absolutePath(value, name) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.includes('\0')) {
    throw new Error(`${name} must be an absolute local path`);
  }
  return path.resolve(value);
}

function aborted() {
  const error = new Error('Speech-to-text cancelled');
  error.name = 'AbortError';
  return error;
}

function createSpeechToText(root, { onChild } = {}) {
  root = absolutePath(root, 'Speech directory');
  const venv = path.join(root, 'venv');
  const python = path.join(venv, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const children = new Map();
  let installing;

  function run(command, args, { signal, onProgress, timeoutMs = 30000, env = {} } = {}) {
    if (signal?.aborted) return Promise.reject(aborted());
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ...env },
      });
      let failure;
      let stdout = '';
      let outputBytes = 0;
      let stderr = '';
      let pending = '';
      const outputDecoder = new StringDecoder('utf8');
      const errorDecoder = new StringDecoder('utf8');
      const stop = () => { failure = aborted(); child.kill(); };
      children.set(child, stop);
      try { onChild?.(child); } catch (error) { failure = error; child.kill(); }
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
      const timer = setTimeout(() => {
        failure = new Error('Speech-to-text operation timed out');
        child.kill();
      }, timeoutMs);
      const line = (value) => {
        if (value.startsWith(PROGRESS_PREFIX)) {
          try { onProgress?.(JSON.parse(value.slice(PROGRESS_PREFIX.length))); } catch {}
        } else if (value.trim()) {
          try { onProgress?.({ stage: 'log', message: value.trim().slice(-500) }); } catch {}
        }
      };
      child.stdout.on('data', (chunk) => {
        outputBytes += chunk.length;
        stdout += outputDecoder.write(chunk);
        if (outputBytes > 32 * 1024 * 1024) {
          failure = new Error('Speech-to-text output exceeded 32 MB');
          child.kill();
        }
      });
      child.stderr.on('data', (chunk) => {
        const text = errorDecoder.write(chunk);
        stderr = (stderr + text).slice(-16000);
        pending += text;
        const lines = pending.split(/\r\n|\n|\r/);
        pending = lines.pop().slice(-16000);
        lines.forEach(line);
      });
      child.once('error', (error) => { failure = error; });
      child.once('close', (code) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', stop);
        children.delete(child);
        stdout += outputDecoder.end();
        pending += errorDecoder.end();
        if (pending) line(pending);
        if (failure || code !== 0) {
          reject(failure || new Error(stderr.trim() || `Speech-to-text exited ${code}`));
        } else resolve(stdout);
      });
    });
  }

  async function discoverPython(signal) {
    const candidates = process.platform === 'win32'
      ? [['python', []], ['py', ['-3']]] : [['python3', []], ['python', []]];
    for (const [command, prefix] of candidates) {
      try {
        const info = JSON.parse(await run(command, [...prefix, '-c',
          'import json,sys,struct;print(json.dumps({"version":list(sys.version_info[:3]),"bits":struct.calcsize("P")*8}))'],
        { signal, timeoutMs: 5000 }));
        if (info.version[0] === 3 && info.version[1] >= 9 && info.bits === 64) {
          return { command, prefix, version: info.version.join('.') };
        }
      } catch (error) { if (error.name === 'AbortError') throw error; }
    }
    return null;
  }

  async function status({ signal } = {}) {
    let detail = '';
    if (fs.existsSync(python)) {
      try {
        const version = (await run(python, ['-c',
          'import faster_whisper,importlib.metadata,av;assert int(av.__version__.split(".")[0])<19,"PyAV 19 is incompatible; install again";print(importlib.metadata.version("faster-whisper"))'],
        { signal, timeoutMs: 30000 })).trim();
        if (version === WHISPER_VERSION) return { ready: true, version, python, detail: '' };
        detail = `Expected faster-whisper ${WHISPER_VERSION}; found ${version}. Install again.`;
      } catch (error) {
        if (error.name === 'AbortError') throw error;
        detail = `Speech environment is incomplete. Install again. ${error.message}`;
      }
    }
    const found = await discoverPython(signal);
    return { ready: false, version: null, python: found?.version || null,
      detail: found ? detail || 'Install local speech-to-text to transcribe videos without captions.'
        : 'Python 3.9 or newer (64-bit) is required. Install Python and reopen FramePort.' };
  }

  async function install({ signal, onProgress } = {}) {
    if (installing) return installing;
    installing = (async () => {
      const found = await discoverPython(signal);
      if (!found) throw new Error('Python 3.9 or newer (64-bit) is required. Install Python and reopen FramePort.');
      await fs.promises.mkdir(root, { recursive: true });
      onProgress?.({ stage: 'install', message: 'Creating an isolated Python environment' });
      await run(found.command, [...found.prefix, '-m', 'venv', venv], { signal, onProgress, timeoutMs: 120000 });
      onProgress?.({ stage: 'install', message: `Installing faster-whisper ${WHISPER_VERSION}; this can take several minutes` });
      await run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input',
        '--only-binary=:all:', '--index-url', 'https://pypi.org/simple', '--cache-dir', path.join(root, 'pip-cache'),
        // faster-whisper 1.2.1 still uses av.open(metadata_errors), removed in PyAV 19.
        `faster-whisper==${WHISPER_VERSION}`, 'av==18.1.0'],
      { signal, onProgress, timeoutMs: 15 * 60 * 1000, env: { PIP_REQUIRE_VIRTUALENV: '1' } });
      const result = await status({ signal });
      if (!result.ready) throw new Error(result.detail);
      return result;
    })();
    try { return await installing; } finally { installing = null; }
  }

  async function transcribe(audioPath, { language = 'auto', cacheRoot = path.join(root, 'cache'), signal, onProgress } = {}) {
    audioPath = absolutePath(audioPath, 'Audio file');
    cacheRoot = absolutePath(cacheRoot, 'Model cache');
    if (!/^(auto|[a-z]{2,3})$/.test(language)) throw new Error('Speech language must be auto or a language code such as th or en');
    if (!(await fs.promises.stat(audioPath)).isFile()) throw new Error('Audio input is not a file');
    if (!fs.existsSync(python)) throw new Error('Local speech-to-text is not installed. Install it in FramePort first.');
    await fs.promises.mkdir(root, { recursive: true });
    // Python cannot read a script inside Electron's app.asar; materialize our bundled runner.
    const runner = path.join(root, 'speech-to-text.py');
    await fs.promises.writeFile(runner, await fs.promises.readFile(path.join(__dirname, 'speech-to-text.py')));
    return run(python, ['-u', runner, '--audio', audioPath, '--language', language, '--cache-root', cacheRoot], {
      signal, onProgress, timeoutMs: 6 * 60 * 60 * 1000,
      env: { HF_HOME: path.join(cacheRoot, 'huggingface'), HF_HUB_DISABLE_TELEMETRY: '1',
        HF_HUB_DISABLE_PROGRESS_BARS: '1', DO_NOT_TRACK: '1' },
    });
  }

  return { status, install, transcribe, cancel: () => { for (const stop of children.values()) stop(); } };
}

module.exports = { createSpeechToText, WHISPER_VERSION };
