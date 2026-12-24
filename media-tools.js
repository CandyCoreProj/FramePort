const { spawn } = require('node:child_process');

function seconds(value) {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value >= 0) return value;
    throw new Error('Invalid time');
  }
  const text = String(value ?? '').trim();
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text)) throw new Error('Use seconds or HH:MM:SS');
  const parts = text.split(':').map(Number);
  if (parts.length > 1 && parts.slice(1).some((part) => part >= 60)) throw new Error('Minutes and seconds must be below 60');
  const result = parts.reduce((total, part) => total * 60 + part, 0);
  if (!Number.isFinite(result)) throw new Error('Invalid time');
  return result;
}

function sectionArgs(section) {
  if (!section) return [];
  const start = seconds(section.start);
  const end = seconds(section.end);
  if (end <= start) throw new Error('Section end must be after its start');
  return ['--download-sections', `*${start}-${end}`, '--force-keyframes-at-cuts'];
}

function subtitleToText(vtt, section) {
  const range = section && { start: seconds(section.start), end: seconds(section.end) };
  const lines = [];
  let inCue = false;
  for (const block of String(vtt).replace(/\r/g, '').split(/\n\s*\n/)) {
    const rows = block.split('\n');
    const timing = rows.findIndex((line) => line.includes(' --> '));
    if (timing < 0) continue;
    const [from, to] = rows[timing].split(' --> ').map((time) => seconds(time.trim().split(/\s/)[0].replace(',', '.')));
    inCue = !range || (to > range.start && from < range.end);
    if (!inCue) continue;
    const text = rows.slice(timing + 1).join(' ').replace(/<[^>]*>/g, '')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').trim();
    if (text && lines.at(-1) !== text) lines.push(text);
  }
  return lines.join('\n') + (lines.length ? '\n' : '');
}

function readMetadata(bin, args, { timeout = 90000, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('Link inspection cancelled'));
    const child = spawn(bin, args.map(String), { windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    const abort = () => { failure = new Error('Link inspection cancelled'); child.kill(); };
    signal?.addEventListener('abort', abort, { once: true });
    const chunks = [];
    let size = 0;
    let stderr = '';
    let failure;
    const timer = setTimeout(() => { failure = new Error('Link inspection timed out'); child.kill(); }, timeout);
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > 16 * 1024 * 1024) { failure = new Error('Link metadata is too large'); child.kill(); }
      else chunks.push(chunk);
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-6000); });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', abort);
      clearTimeout(timer);
      if (failure || code !== 0) return reject(failure || new Error(stderr.trim() || `Link inspection exited ${code}`));
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('The downloader returned invalid metadata')); }
    });
  });
}

function preview(info) {
  const formats = info.requested_formats || info.requested_downloads || [info];
  const sizes = formats.map((format) => Number(format.filesize || format.filesize_approx) ||
    (Number(format.tbr) > 0 && Number(info.duration) > 0 ? format.tbr * 1000 / 8 * info.duration : 0));
  const safeUrl = (value) => /^https?:\/\//i.test(value || '') ? value : '';
  return {
    id: String(info.id || ''), url: safeUrl(info.webpage_url || info.original_url),
    title: String(info.title || info.id || ''), author: String(info.uploader || info.channel || info.artist || ''),
    track: String(info.track || info.title || ''), artist: String(info.artist || info.creator || info.uploader || '').replace(/\s*-\s*Topic$/, ''),
    duration: Number(info.duration) || 0, thumbnail: safeUrl(info.thumbnail),
    size: sizes.every(Boolean) ? sizes.reduce((a, b) => a + b, 0) : null,
    approximate: formats.some((format) => !format.filesize),
    live: !!info.is_live || info.live_status === 'is_upcoming',
    captions: [...new Set([...Object.keys(info.subtitles || {}), ...Object.keys(info.automatic_captions || {})])],
    chapters: (info.chapters || []).map((chapter) => ({ title: String(chapter.title || ''), start: chapter.start_time, end: chapter.end_time })),
    heatmap: (info.heatmap || []).map((point) => ({ start: point.start_time, end: point.end_time, value: point.value })),
  };
}

module.exports = { seconds, sectionArgs, subtitleToText, readMetadata, preview };
