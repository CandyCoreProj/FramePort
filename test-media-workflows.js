const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { app } = require('electron');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frameport-media-'));
const output = path.join(root, 'output');
const clip = path.join(root, 'fixture.mp4');
const richClip = path.join(root, 'rich.mp4');
const audioOnly = path.join(root, 'audio.m4a');
const bin = path.join(process.env.APPDATA, 'FramePort', 'bin');
const ffmpeg = path.join(bin, 'ffmpeg.exe');
const ffprobe = path.join(bin, 'ffprobe.exe');
for (const name of ['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe']) {
  assert.ok(fs.existsSync(path.join(bin, name)), `Install FramePort tool ${name} first`);
}
fs.mkdirSync(output);
const isolatedBin = path.join(root, 'appdata', 'bin');
fs.mkdirSync(isolatedBin, { recursive: true });
fs.copyFileSync(path.join(bin, 'yt-dlp.exe'), path.join(isolatedBin, 'yt-dlp.exe'));
app.setPath('userData', path.join(root, 'appdata'));
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;

const generated = spawnSync(ffmpeg, [
  '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
  'testsrc2=size=320x240:rate=30:duration=3', '-f', 'lavfi', '-i',
  'sine=frequency=440:sample_rate=44100:duration=3', '-c:v', 'libx264',
  '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
  '-b:a', '128k', '-movflags', '+faststart', '-shortest', clip,
], { windowsHide: true });
assert.equal(generated.status, 0, generated.stderr?.toString());

const captions = 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nFirst &amp; second.\n\n00:00:01.000 --> 00:00:02.500\n<b>Caption fixture.</b>\n';
fs.writeFileSync(path.join(root, 'captions.vtt'), captions);
const cover = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
  'color=c=red:s=32x32', '-frames:v', '1', path.join(root, 'cover.jpg')], { windowsHide: true });
assert.equal(cover.status, 0, cover.stderr?.toString());
const rich = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', clip,
  '-i', path.join(root, 'cover.jpg'), '-i', path.join(root, 'captions.vtt'),
  '-map', '0:v:0', '-map', '0:a:0', '-map', '1:v:0', '-map', '2:s:0',
  '-c:v:0', 'copy', '-c:v:1', 'mjpeg', '-disposition:v:1', 'attached_pic',
  '-c:a', 'copy', '-c:s', 'mov_text', '-metadata:s:s:0', 'language=eng',
  '-movflags', '+faststart', richClip], { windowsHide: true });
assert.equal(rich.status, 0, rich.stderr?.toString());
const sourceArtwork = path.join(root, 'embedded-cover.jpg');
const extractedCover = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', richClip,
  '-map', '0:v:1', '-frames:v', '1', '-c:v', 'copy', '-update', '1', sourceArtwork], { windowsHide: true });
assert.equal(extractedCover.status, 0, extractedCover.stderr?.toString());
const sound = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', clip,
  '-map', '0:a:0', '-c:a', 'copy', audioOnly], { windowsHide: true });
assert.equal(sound.status, 0, sound.stderr?.toString());
let slowStarted;
const slowRequest = new Promise((resolve) => { slowStarted = resolve; });
const server = http.createServer((request, response) => {
  if (request.url === '/captioned') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    return response.end('<html><head><title>Captioned fixture</title></head><body><video controls><source src="/fixture.mp4" type="video/mp4"><track kind="subtitles" srclang="en" src="/captions.vtt" label="English"></video></body></html>');
  }
  if (request.url === '/captions.vtt') {
    response.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    return response.end(captions);
  }
  const file = request.url === '/rich.mp4' ? richClip : request.url === '/audio.m4a' ? audioOnly :
    ['/fixture.mp4', '/slow.mp4'].includes(request.url) ? clip : null;
  if (!file) {
    response.statusCode = 404;
    return response.end('Not found');
  }
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
  const start = range ? Number(range[1]) : 0;
  const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    response.writeHead(416, { 'Content-Range': `bytes */${size}` });
    return response.end();
  }
  response.writeHead(range ? 206 : 200, {
    'Content-Type': request.url === '/audio.m4a' ? 'audio/mp4' : 'video/mp4', 'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  });
  if (request.method === 'HEAD') return response.end();
  if (request.url === '/slow.mp4') {
    const bytes = fs.readFileSync(file);
    let offset = start;
    const timer = setInterval(() => {
      const next = Math.min(end + 1, offset + 4096);
      response.write(bytes.subarray(offset, next));
      offset = next;
      if (offset > end) { clearInterval(timer); response.end(); }
    }, 100);
    response.on('close', () => clearInterval(timer));
    slowStarted();
    return;
  }
  fs.createReadStream(file, { start, end }).pipe(response);
});

const timeout = setTimeout(() => finish(1, 'Media workflow test timed out'), 120000);
function finish(code, error) {
  clearTimeout(timeout);
  if (error) console.error(error);
  server.close();
  server.closeAllConnections();
  const resolved = path.resolve(root);
  assert.equal(path.dirname(resolved), path.resolve(os.tmpdir()));
  assert.ok(path.basename(resolved).startsWith('frameport-media-'));
  try { fs.rmSync(resolved, { recursive: true, force: true }); } catch {}
  app.exit(code);
}

function probe(file) {
  const result = spawnSync(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { windowsHide: true });
  assert.equal(result.status, 0, result.stderr?.toString());
  return JSON.parse(result.stdout.toString());
}

app.on('browser-window-created', (_event, win) => {
  win.show = () => {};
  win.webContents.once('did-finish-load', async () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const invoke = (method, argument) => win.webContents.executeJavaScript(`window.api[${JSON.stringify(method)}](${JSON.stringify(argument)})`);
    const options = { url: `${base}/fixture.mp4`, kind: 'video', quality: 'best',
      playlist: false, encoder: 'cpu', output: 'h264', folder: output, language: 'en' };
    try {
      assert.deepEqual(await invoke('history'), []);
      await assert.rejects(invoke('inspectLink', { url: 'file:///etc/passwd' }), /Invalid video link/);
      const metadata = await invoke('inspectLink', { url: options.url, quality: 'best', language: 'en' });
      assert.ok(metadata.title, JSON.stringify(metadata));
      assert.equal(metadata.url, options.url);
      assert.equal(metadata.live, false);
      for (const section of [{ start: -1, end: 2 }, { start: 2, end: 1 },
        { start: '1;echo injected', end: 2 }, { start: 0, end: 'Infinity' }]) {
        await assert.rejects(invoke('download', { ...options, section }), /Invalid time|after its start|Use seconds/);
      }
      assert.equal(fs.readdirSync(output).length, 0, 'Rejected inputs must not produce files');

      const trimmed = await invoke('download', { ...options, section: { start: 1, end: 2.25 } });
      assert.equal(trimmed.code, 0, JSON.stringify(trimmed));
      assert.equal(trimmed.files.length, 1);
      const trimmedInfo = probe(trimmed.files[0]);
      assert.equal(trimmedInfo.streams.find((stream) => stream.codec_type === 'video').codec_name, 'h264');
      assert.ok(Math.abs(Number(trimmedInfo.format.duration) - 1.25) < 0.2, `Trim duration ${trimmedInfo.format.duration}`);

      const prores = await invoke('download', { ...options, output: 'prores' });
      assert.equal(prores.code, 0, JSON.stringify(prores));
      assert.equal(prores.files.length, 1);
      assert.equal(path.extname(prores.files[0]), '.mov');
      const proresInfo = probe(prores.files[0]);
      assert.equal(proresInfo.streams.find((stream) => stream.codec_type === 'video').codec_name, 'prores');
      assert.equal(proresInfo.streams.find((stream) => stream.codec_type === 'audio').codec_name, 'pcm_s16le');
      assert.ok(Math.abs(Number(proresInfo.format.duration) - 3) < 0.2);

      const transcript = await invoke('download', { ...options, url: `${base}/captioned`, kind: 'text', subtitleLanguage: 'en' });
      assert.equal(transcript.code, 0, JSON.stringify(transcript));
      assert.equal(transcript.files.length, 1);
      assert.equal(fs.readFileSync(transcript.files[0], 'utf8'), 'First & second.\nCaption fixture.\n');

      for (const target of ['h264', 'prores']) {
        await win.webContents.executeJavaScript('window.__mediaLogs = []; window.api.onLog((line) => window.__mediaLogs.push(line)); true;');
        const converted = await invoke('download', { ...options, url: `${base}/rich.mp4`, output: target });
        const logs = await win.webContents.executeJavaScript('window.__mediaLogs');
        assert.equal(converted.code, 0, JSON.stringify({ target, converted, logs }));
        assert.equal(converted.partial, false, JSON.stringify(converted));
        const info = probe(converted.files[0]);
        const videos = info.streams.filter((stream) => stream.codec_type === 'video');
        assert.equal(videos.filter((stream) => !stream.disposition.attached_pic).length, 1);
        assert.equal(videos.find((stream) => !stream.disposition.attached_pic).codec_name, target);
        const attached = videos.filter((stream) => stream.disposition.attached_pic);
        if (target === 'prores') {
          assert.equal(attached.length, 0, 'MOV cover art is preserved as a sidecar');
          const record = (await invoke('history')).find((row) => row.file === converted.files[0]);
          assert.ok(record.artwork && fs.existsSync(record.artwork), 'ProRes history must point to its artwork sidecar');
          assert.equal(probe(record.artwork).streams[0].codec_name, 'mjpeg');
          assert.deepEqual(fs.readFileSync(record.artwork), fs.readFileSync(sourceArtwork), 'ProRes artwork must be extracted without quality loss');
        } else {
          assert.equal(attached.length, 1, `${target} lost embedded cover art`);
          assert.equal(attached[0].codec_name, 'mjpeg');
        }
        assert.equal(info.streams.filter((stream) => stream.codec_type === 'subtitle').length, 1, `${target} lost captions`);
        assert.equal(info.streams.find((stream) => stream.codec_type === 'subtitle').codec_name, 'mov_text');
      }

      await win.webContents.executeJavaScript(`(() => {
        window.__slowJobId = null;
        window.api.onQueueChanged((jobs) => {
          const slow = jobs.find((job) => job.url === ${JSON.stringify(base + '/slow.mp4')} && job.state === 'running');
          if (slow) window.__slowJobId = slow.id;
        });
        window.__cancelResult = window.api.download(${JSON.stringify({ ...options,
          urls: [base + '/slow.mp4', base + '/fixture.mp4'], concurrency: 1 })});
      })()`);
      await Promise.race([slowRequest, new Promise((_, reject) => setTimeout(() => reject(new Error('Slow download never started')), 10000))]);
      const slowId = await win.webContents.executeJavaScript('window.__slowJobId');
      assert.ok(slowId, 'Queue must expose the active job ID');
      assert.equal(await invoke('cancelJob', slowId), true);
      const cancelledBatch = await win.webContents.executeJavaScript('window.__cancelResult');
      assert.equal(cancelledBatch.code, 0, JSON.stringify(cancelledBatch));
      assert.equal(cancelledBatch.partial, true, JSON.stringify(cancelledBatch));
      assert.equal(cancelledBatch.cancelledCount, 1);
      assert.equal(cancelledBatch.failedCount, 0);
      assert.equal(cancelledBatch.files.length, 1, 'Cancelling the active job must leave its queued sibling running');
      assert.equal(probe(cancelledBatch.files[0]).streams.find((stream) => stream.codec_type === 'video').codec_name, 'h264');
      assert.notEqual(cancelledBatch.files[0], trimmed.files[0], 'A repeated title must not overwrite an existing output');
      assert.ok(fs.existsSync(trimmed.files[0]), 'Earlier download must survive the name collision');
      console.log('Rich streams and cancellation: H264 cover retained; subtitle tracks retained; active slow process cancelled and queued sibling completed');

      const degraded = await invoke('download', { ...options, url: `${base}/audio.m4a`, output: 'h264' });
      assert.notEqual(degraded.code, 0, 'A source without video must not claim a successful H.264 conversion');
      assert.equal(degraded.degraded, true, JSON.stringify(degraded));
      assert.equal(degraded.partial, true);
      assert.equal(degraded.files.length, 1, 'Failed conversion must preserve the downloaded source');
      assert.match(degraded.error, /conversion failed/i);
      assert.ok(probe(degraded.files[0]).streams.some((stream) => stream.codec_type === 'audio'));

      const history = await invoke('history');
      assert.equal(history.length, 7, JSON.stringify(history));
      assert.ok(history.every((row) => row.id && row.exists && row.date));
      assert.equal(history.find((row) => row.file === degraded.files[0]).output, 'original', 'History must identify the preserved original honestly');
      const diskHistory = JSON.parse(fs.readFileSync(path.join(root, 'appdata', 'download-history.json'), 'utf8'));
      assert.equal(diskHistory.length, 7, 'Completed history must survive process restart');
      await invoke('forgetHistory', history[0].id);
      const afterForget = await invoke('history');
      assert.equal(afterForget.length, 6);
      assert.ok(!afterForget.some((row) => row.id === history[0].id));
      assert.ok(fs.existsSync(history[0].file), 'Forgetting history must preserve the downloaded file');
      assert.ok(!fs.readdirSync(output).some((name) => name.startsWith('.frameport-')), 'Scratch files must be removed');
      console.log('Media workflows passed: inspect, invalid ranges, trim, ProRes/sidecar artwork, captions to text, embedded cover/subtitle preservation, live job cancellation, collision safety, degraded conversion, persistent history and forget without deletion');
      finish(0);
    } catch (error) {
      finish(1, error.stack || String(error));
    }
  });
});

server.listen(0, '127.0.0.1', () => require('./main'));
