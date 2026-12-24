const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

const binary = path.resolve(process.argv[2] || 'src-tauri/target/release/frameport.exe');
const tools = process.env.FRAMEPORT_TEST_TOOLS || path.join(process.env.APPDATA, 'FramePort', 'bin');
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'frameport-rust-test-'));

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

async function connect(port) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(500) });
      const pages = await response.json();
      const target = pages.find((page) => /tauri\.localhost/.test(page.url) && page.type === 'page');
      if (target) {
        const socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          socket.addEventListener('open', resolve, { once: true });
          socket.addEventListener('error', reject, { once: true });
        });
        return socket;
      }
    } catch {}
    await sleep(350);
  }
  throw new Error('FramePort WebView2 did not open');
}

async function main() {
  const data = path.join(fixture, 'FramePort');
  const output = path.join(fixture, 'downloads');
  fs.mkdirSync(path.join(data, 'bin'), { recursive: true });
  fs.mkdirSync(output);
  for (const tool of ['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe']) {
    const source = path.join(tools, tool);
    const target = path.join(data, 'bin', tool);
    try { fs.linkSync(source, target); } catch { fs.copyFileSync(source, target); }
  }

  const original = path.join(fixture, 'preview.mp4');
  const ffmpeg = spawnSync(path.join(tools, 'ffmpeg.exe'), [
    '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x96:rate=24:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest', '-c:v', 'libx264', '-c:a', 'aac',
    '-movflags', '+faststart', original,
  ], { windowsHide: true });
  assert.equal(ffmpeg.status, 0, ffmpeg.stderr.toString());

  fs.writeFileSync(path.join(data, 'download-history.json'), JSON.stringify([
    { id: 'previous-1', title: 'Howl At The Moon', kind: 'audio', file: path.join(fixture, 'Missing.wav'), date: '2026-11-21', size: 51100000 },
    { id: 'previous-2', title: 'ชั่ว (SURE)', kind: 'audio', file: original, date: '2026-11-21', size: 38500000 },
  ]));
  let markSlow;
  const slowStarted = new Promise((resolve) => { markSlow = resolve; });
  const fixtureServer = http.createServer((request, response) => {
    if (request.url === '/captioned') {
      response.setHeader('Content-Type', 'text/html');
      response.end('<html><head><title>Captioned fixture</title></head><body><video controls><source src="/Preview.mp4" type="video/mp4"><track kind="subtitles" srclang="en" src="/captions.vtt"></video></body></html>');
      return;
    }
    if (request.url === '/captions.vtt') {
      response.setHeader('Content-Type', 'text/vtt');
      response.end('WEBVTT\n\n00:00:00.100 --> 00:00:01.500\nHello &amp; world.\n');
      return;
    }
    if (!['/Preview.mp4', '/Second.mp4', '/Slow.mp4'].includes(request.url)) {
      response.statusCode = 404;
      response.end();
      return;
    }
    const bytes = fs.readFileSync(original);
    response.setHeader('Content-Type', 'video/mp4');
    response.setHeader('Content-Length', bytes.length);
    if (request.url === '/Slow.mp4' && request.method !== 'HEAD') {
      response.write(bytes.subarray(0, 512));
      markSlow();
      const interval = setTimeout(() => response.end(bytes.subarray(512)), 20000);
      response.once('close', () => clearTimeout(interval));
      return;
    }
    response.end(bytes);
  });
  const servicePort = await listen(fixtureServer);
  const portProbe = net.createServer();
  const debugPort = await listen(portProbe);
  await new Promise((resolve) => portProbe.close(resolve));
  const errors = [];
  const app = spawn(binary, ['--hidden-ui-test'], {
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([key]) => (
        !process.env.FRAMEPORT_TEST_NO_JS_RUNTIME || key.toLowerCase() !== 'path'
      ))),
      ...(process.env.FRAMEPORT_TEST_NO_JS_RUNTIME ? { PATH: path.join(process.env.SystemRoot, 'System32') } : {}),
      FRAMEPORT_DATA_DIR: data,
      WEBVIEW2_USER_DATA_FOLDER: path.join(fixture, 'webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + debugPort,
    },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  app.stderr.on('data', (chunk) => errors.push(chunk.toString()));
  let socket;
  try {
    socket = await connect(debugPort);
    let sequence = 0;
    const command = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = setTimeout(() => finish(new Error(
        'Timeout: ' + method + (params.expression ? ' ' + params.expression.slice(0, 120) : '') + '; app exit: ' + app.exitCode,
      )), 60000);
      const finish = (error, result) => {
        clearTimeout(timeout);
        socket.removeEventListener('message', onMessage);
        if (error) reject(error);
        else resolve(result);
      };
      const onMessage = (event) => {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        if (reply.error || reply.result.exceptionDetails) {
          finish(new Error(JSON.stringify(reply.error || reply.result.exceptionDetails)));
        } else {
          finish(null, reply.result);
        }
      };
      socket.addEventListener('message', onMessage);
      socket.send(JSON.stringify({ id, method, params }));
    });
    const evaluate = async (expression) => (await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;
    const state = await evaluate(`(async () => {
      if (document.readyState !== 'complete') await new Promise(resolve => addEventListener('load', resolve, { once: true }));
      const status = await api.status();
      if ($('library').classList.contains('hidden')) $('historyBtn').click();
      if (!$('historyList').classList.contains('grid')) $('viewBtn').click();
      await loadHistory();
      return { version: status.appVersion, ready: Boolean(status.version && status.ffmpeg), history: $('historyList').childElementCount };
    })()`);
    const expectedVersion = JSON.parse(fs.readFileSync(path.join(__dirname, 'src-tauri', 'tauri.conf.json'), 'utf8')).version;
    assert.deepEqual(state, { version: expectedVersion, ready: true, history: 2 });
    const updateState = await evaluate(`(() => {
      setRunning(true);
      const disabledWhileRunning = $('updateBtn').disabled;
      setRunning(false);
      return [disabledWhileRunning, $('updateBtn').disabled];
    })()`);
    assert.deepEqual(updateState, [true, false], 'yt-dlp updates are available only after downloading');
    for (const width of [350, 460, 640, 880]) {
      const resize = await evaluate(`command('resize-test-window', { width: ${width}, height: 420 })`);
      assert.equal(resize.visible, false, 'Layout tests must keep the test window hidden');
      await sleep(90);
      const layout = await evaluate(`(() => {
        const first = $('historyList').firstElementChild.getBoundingClientRect();
        const last = $('historyList').lastElementChild.getBoundingClientRect();
        return { width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth, single: last.top > first.top, scrollable: document.documentElement.scrollHeight > innerHeight };
      })()`);
      assert.ok(Math.abs(layout.width - width) <= 1, 'Webview width did not follow the native window');
      assert.ok(Math.abs(layout.height - 420) <= 1, 'Webview height did not follow the native window');
      assert.equal(layout.overflow, false, 'Horizontal overflow at ' + width);
      assert.equal(layout.single, width <= 640, 'History layout at ' + width);
      assert.equal(layout.scrollable, true, 'The lower controls must be reachable by scrolling');
      if (width === 350 && process.env.FRAMEPORT_TEST_SCREENSHOT) {
        await evaluate("$('library').scrollIntoView({block:'end',behavior:'instant'})");
        const screenshot = await command('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(process.env.FRAMEPORT_TEST_SCREENSHOT, Buffer.from(screenshot.data, 'base64'));
      }
    }
    const base = 'http://127.0.0.1:' + servicePort;
    const options = { url: base + '/Preview.mp4', kind: 'audio', quality: 'wav', folder: output, language: 'en' };
    const inspected = await evaluate('api.inspectLink(' + JSON.stringify(options) + ')');
    assert.ok(inspected.title);
    const result = await evaluate('(() => { window.downloadEvents = []; api.onProgress((event) => downloadEvents.push(event)); return api.download(' + JSON.stringify({
      ...options, urls: [options.url, base + '/Second.mp4'], concurrency: 1,
    }) + '); })()');
    assert.equal(result.code, 0, JSON.stringify(result));
    assert.equal(result.files.length, 2);
    for (const file of result.files) assert.equal(fs.readFileSync(file).subarray(0, 4).toString(), 'RIFF');
    const progress = await evaluate('downloadEvents');
    assert.ok(progress.some((event) => event.downloadedBytes > 0 && event.totalBytes === fs.statSync(original).size), 'yt-dlp byte counts should reach the UI');
    assert.ok(progress.some((event) => event.label.includes('WAV') && /convert/i.test(event.label)), 'Audio conversion should have its own status');
    const displayedBytes = await evaluate(`(() => {
      setJob({ pct: 25, downloadedBytes: 3_100_000, totalBytes: 12_400_000 });
      return $('downloaded').textContent;
    })()`);
    assert.equal(displayedBytes, '3.1 MB / 12.4 MB');
    const converted = await evaluate('api.download(' + JSON.stringify({
      ...options, kind: 'video', quality: 'best', output: 'h264', encoder: 'cpu', section: { start: 0.25, end: 1.25 },
    }) + ')');
    assert.equal(converted.code, 0, JSON.stringify(converted));
    assert.ok(converted.files[0].endsWith('.mp4'));
    const captioned = await evaluate('api.download(' + JSON.stringify({
      ...options, kind: 'text', url: base + '/captioned', subtitleLanguage: 'en',
    }) + ')');
    assert.equal(captioned.code, 0, JSON.stringify(captioned));
    assert.equal(fs.readFileSync(captioned.files[0], 'utf8'), 'Hello & world.\n');
    await evaluate(`(() => {
      api.onQueueChanged(jobs => {
        const slow = jobs.find(job => job.url.endsWith('/Slow.mp4') && job.state === 'running');
        if (slow) window.slowJob = slow.id;
      });
      window.cancelledBatch = api.download(${JSON.stringify({
        ...options, urls: [base + '/Slow.mp4', base + '/Second.mp4'], concurrency: 1,
      })});
    })()`);
    await Promise.race([slowStarted, sleep(8000, 'timeout', { ref: false }).then(() => { throw new Error('Slow fixture did not start'); })]);
    assert.equal(await evaluate('api.cancelJob(window.slowJob)'), true);
    const cancelled = await evaluate('window.cancelledBatch');
    assert.equal(cancelled.cancelledCount, 1, JSON.stringify(cancelled));
    assert.equal(cancelled.files.length, 1, JSON.stringify(cancelled));
    const history = await evaluate('api.history()');
    assert.equal(history.length, 7);
    assert.equal(history.find((row) => row.id === 'previous-1').exists, false);
    assert.equal(history.find((row) => row.id === 'previous-2').exists, true);
    await evaluate("api.forgetHistory('previous-2')");
    assert.ok(fs.existsSync(original));
    assert.equal((await evaluate('api.history()')).length, 6);
    console.log('Rust/WebView2: 350–880 px layout, old history, inspection, queued WAV, trimmed H.264, captions and per-job cancellation passed');
    if (process.env.FRAMEPORT_TEST_LIVE_URL) {
      const live = await evaluate('api.download(' + JSON.stringify({ ...options, url: process.env.FRAMEPORT_TEST_LIVE_URL }) + ')');
      assert.equal(live.code, 0, JSON.stringify(live));
      assert.equal(fs.readFileSync(live.files[0]).subarray(0, 4).toString(), 'RIFF');
      console.log('Live media download produced a WAV file');
    }
    if (process.env.FRAMEPORT_TEST_NO_JS_RUNTIME) {
      assert.ok(fs.existsSync(path.join(data, 'bin', 'frameport-qjs-0.17.0.exe')), 'The Windows runtime must be available without Node or Deno');
    }
    const stubSource = path.join(fixture, 'reload.rs');
    const stubBinary = path.join(fixture, 'reload.exe');
    fs.writeFileSync(stubSource, `use std::{env, fs, path::Path, process};
fn main() {
    let args: Vec<String> = env::args().collect();
    let target = args.last().unwrap();
    let sent = args.windows(2).find(|pair| pair[0] == "-o").unwrap();
    let scratch = Path::new(&sent[1]).parent().unwrap();
    let embedded = args.iter().any(|arg| arg.starts_with("youtube:player_client=web_embedded"));
    let refresh_media = args.iter().any(|arg| arg == "youtube:player_client=tv,web_safari");
    if target.ends_with("ReloadAfter") && !embedded && !refresh_media {
        eprintln!("ERROR: unable to download video data: HTTP Error 403: Forbidden");
        process::exit(1);
    }
    if !embedded || target.ends_with("ReloadAgain") {
        eprintln!("ERROR: [youtube] Fixture: The page needs to be reloaded.");
        process::exit(1);
    }
    let output = scratch.join("Recovered.wav");
    fs::write(&output, b"RIFF").unwrap();
    println!("[F]\\\"{}\\\"", output.to_string_lossy().replace('\\\\', "/"));
}`);
    const compile = spawnSync('rustc', [stubSource, '-o', stubBinary], { windowsHide: true });
    assert.equal(compile.status, 0, compile.stderr.toString());
    const fixtureDownloader = path.join(data, 'bin', 'yt-dlp.exe');
    // This path is a hard link to the real tool. Unlink it before installing the fixture.
    fs.unlinkSync(fixtureDownloader);
    fs.renameSync(stubBinary, fixtureDownloader);
    for (const id of ['ReloadFirst', 'ReloadAfter']) {
      const recovered = await evaluate('api.download(' + JSON.stringify({ ...options, url: 'https://youtu.be/' + id }) + ')');
      assert.equal(recovered.code, 0, JSON.stringify(recovered));
      assert.equal(fs.readFileSync(recovered.files[0]).subarray(0, 4).toString(), 'RIFF');
    }
    const persistent = await evaluate('api.download(' + JSON.stringify({ ...options, url: 'https://youtu.be/ReloadAgain' }) + ')');
    assert.equal(persistent.code, 1, JSON.stringify(persistent));
    assert.match(persistent.error, /page needs to be reloaded/i);
    assert.equal(await evaluate(`(() => { showDownloadError(${JSON.stringify(persistent.error)});
      return !$('retryBtn').classList.contains('hidden'); })()`), true);
    console.log('YouTube reload fixture: first attempt, after media retry, and persistent failure passed');
  } finally {
    socket?.close();
    if (app.exitCode === null && app.pid) spawnSync('taskkill.exe', ['/PID', String(app.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    fixtureServer.closeAllConnections();
    fixtureServer.close();
    if (errors.length) console.error(errors.join(''));
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => {
  fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});
