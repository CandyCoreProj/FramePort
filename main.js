const { app, BrowserWindow, ipcMain, dialog, shell, nativeTheme } = require('electron');
const { spawn } = require('child_process');
const { randomBytes } = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { updateYtdlp } = require('./ytdlp-updater');
const { reserveVersionedPath } = require('./download-path');
const { sectionArgs, subtitleToText, readMetadata, preview } = require('./media-tools');
const { historyStore } = require('./history-store');
const { buildInstrumentalQueries, pickInstrumental } = require('./instrumental-search');
const { createSpeechToText } = require('./speech-to-text');
const { createDownloadQueue } = require('./download-queue');
const { AsyncLocalStorage } = require('node:async_hooks');
const { isSpotifyUrl, resolveSpotify, pickSpotifyMatch } = require('./spotify-resolver');
const { startAppUpdates } = require('./app-updater');
const { cleanSession, createPotProvider, writeCookieFile, writeGuestCookies } = require('./youtube-pot');

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const EXE = WIN ? '.exe' : '';
// แอปที่เปิดจาก Finder ไม่ได้ PATH ของ shell มา จึงเพิ่มที่อยู่ของ Homebrew ให้หา ffmpeg ที่ติดตั้งไว้เจอ
if (MAC) process.env.PATH = ['/opt/homebrew/bin', '/usr/local/bin', process.env.PATH].join(':');
const binDir = () => path.join(app.getPath('userData'), 'bin');
const local = (name) => path.join(binDir(), name + EXE);

// บน macOS ใช้ตัว standalone เพราะ yt-dlp แบบธรรมดาต้องมี Python ในเครื่อง
const YTDLP_URL = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp${WIN ? '.exe' : MAC ? '_macos' : ''}`;
// ffmpeg ที่ทีม yt-dlp build ไว้ใช้กับ yt-dlp โดยเฉพาะ
const FFMPEG_URL = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip';
// ทีม yt-dlp ไม่มี build สำหรับ macOS จึงใช้ static build ที่แยก ffmpeg/ffprobe คนละไฟล์ zip
const MAC_FFMPEG_URL = (name) =>
  `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${process.arch === 'arm64' ? 'arm64' : 'amd64'}/release/${name}.zip`;

let win;
let busy = 0;
const downloadContext = new AsyncLocalStorage();
const isCancelled = () => !!downloadContext.getStore()?.cancelled;
const procs = new Set();

const say = (language, thai, english) => language === 'en' ? english : thai;
const send = (channel, data) => {
  const context = downloadContext.getStore();
  if (channel === 'progress' && context) data = { ...data, jobId: context.id, url: context.url,
    item: context.total > 1 ? `${context.index + 1}/${context.total}` : data.item };
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
};
const queueLinks = new Map();
const downloadQueue = createDownloadQueue({ concurrency: 3, retainCompleted: false, onChange: (jobs) => {
  const changes = [];
  for (const job of jobs) {
    const link = queueLinks.get(job.id);
    if (!link || link.state === job.state) continue;
    link.state = job.state;
    changes.push({ ...job, url: link.url });
    if (!['queued', 'running'].includes(job.state)) queueLinks.delete(job.id);
  }
  if (changes.length) send('queue-changed', changes);
} });

// ใช้ CPU/GPU เต็มที่แต่ลดลำดับความสำคัญ เพื่อให้เครื่องยังลื่นระหว่างแปลงไฟล์
// (บน Windows process ลูกของ yt-dlp เช่น ffmpeg ตอนรวมไฟล์ จะได้ลำดับนี้ไปด้วย)
function lowerPriority(child) {
  try { if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
}

const runs = (cmd, args = ['-version']) => new Promise((resolve) => {
  const child = spawn(cmd, args.map(String), { windowsHide: true, stdio: 'ignore' });
  child.on('error', () => resolve(false));
  child.on('close', (code) => resolve(code === 0));
});

const capture = (cmd, args) => new Promise((resolve, reject) => {
  const child = spawn(cmd, args.map(String), { windowsHide: true });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (data) => { stdout += data; });
  child.stderr.on('data', (data) => { stderr += data; });
  child.on('error', reject);
  child.on('close', (code) => code === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `${cmd} exited ${code}`)));
});

// ใช้เฉพาะ yt-dlp ในโฟลเดอร์ของโปรแกรม ไม่ใช้ตัวใน PATH (เช่นจาก Homebrew/pip)
// เพราะตัวนั้นอาจเก่าและอัปเดตด้วย -U ไม่ได้ ทำให้ YouTube ตอบ 403
async function findYtdlp() {
  return fs.existsSync(local('yt-dlp')) ? local('yt-dlp') : null;
}

// YouTube บล็อก IP บางเครือข่ายด้วย "Sign in to confirm you're not a bot" แอปจะลองตามลำดับ:
// 1) ดาวน์โหลดปกติ + PO Token จาก BotGuard (youtube-pot.js) ซึ่งไม่ต้องเข้าสู่ระบบ
// 2) ถ้าโดน bot check: ใช้คุกกี้ผู้เยี่ยมชม + ไคลเอนต์ YouTube อื่น + PO Token ทุกคำขอ
// 3) ถ้ายังไม่ผ่าน ให้ผู้ใช้เข้าสู่ระบบ YouTube ในหน้าต่างของแอป แล้วใช้คุกกี้นั้นแทน
// (บน Windows อ่านคุกกี้จาก Chrome/Edge ไม่ได้เพราะ app-bound encryption จึงต้องเข้าสู่ระบบในแอปเอง)
// yt-dlp จะอัปเดตไฟล์คุกกี้เองหลังใช้งาน
const cookieFile = () => path.join(app.getPath('userData'), 'youtube-cookies.txt');
const guestCookieFile = () => path.join(app.getPath('userData'), 'youtube-guest-cookies.txt');
const youtubeSession = () => cleanSession('persist:youtube');
const exportYoutubeCookies = (ses) => writeCookieFile(ses, cookieFile(), { requireLogin: true });
const isYoutube = (link) => /^https?:\/\/([\w-]+\.)*(youtube\.com|youtu\.be)\//i.test(link);
const isBotCheck = (error) => /Sign in to confirm/i.test(error);
const isMediaConnectionError = (error) => /^(?:\[download\]|unable to download video data:).*?(?:HTTP Error 403|timed?\s*out|ETIMEDOUT|TimeoutError)/i.test(error);
// ไคลเอนต์สำรอง: mweb ใช้ PO Token ส่วน tv และ web_safari ไม่ต้องใช้
const FALLBACK_CLIENTS = 'mweb,tv,web_safari';
// ปลั๊กอิน bgutil (GPL-3.0) แนบมากับตัวติดตั้งโดยไม่แก้ไข อยู่นอก asar เพื่อให้ yt-dlp อ่านได้
const pluginDir = () => app.isPackaged
  ? path.join(process.resourcesPath, 'yt-dlp-plugins')
  : path.join(__dirname, 'vendor', 'yt-dlp-plugins');
let pot;

// เปิด PO Token server ในเครื่อง ถ้าไม่สำเร็จก็ดาวน์โหลดต่อแบบไม่มีโทเค็น
async function potArgs(language) {
  try {
    pot ??= createPotProvider();
    return ['--plugin-dirs', pluginDir(), '--extractor-args', `youtubepot-bgutilhttp:base_url=${await pot.baseUrl()}`];
  } catch (error) {
    send('log', say(language, `เปิด PO Token ไม่สำเร็จ: ${error.message}`, `Could not start PO Token: ${error.message}`));
    return [];
  }
}

let signInWin;
ipcMain.handle('youtube-sign-in', (_e, language = 'th') => {
  if (signInWin && !signInWin.isDestroyed()) { signInWin.focus(); return null; }
  const ses = youtubeSession();
  signInWin = new BrowserWindow({
    parent: win, modal: true, width: 520, height: 720, autoHideMenuBar: true,
    title: say(language, 'เข้าสู่ระบบ YouTube', 'Sign in to YouTube'),
    webPreferences: { session: ses, contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const login = signInWin;
  login.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/([\w-]+\.)*(google|youtube)\.com\//.test(url)) login.loadURL(url);
    return { action: 'deny' };
  });
  let done = false;
  // พอ Google ส่งกลับมาที่ youtube.com และมีคุกกี้ LOGIN_INFO แล้ว ถือว่าเข้าสู่ระบบสำเร็จ
  login.webContents.on('did-navigate', async (_event, url) => {
    if (done || !/^https:\/\/(www|m)\.youtube\.com\//.test(url)) return;
    if (await exportYoutubeCookies(ses).catch(() => false)) {
      done = true;
      if (!login.isDestroyed()) login.close();
    }
  });
  login.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&continue=' +
    encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&next=%2F'));
  return new Promise((resolve) => login.on('closed', async () => {
    if (!done) done = await exportYoutubeCookies(ses).catch(() => false);
    resolve(done);
  }));
});

ipcMain.handle('youtube-sign-out', async (_e, language = 'th') => {
  // yt-dlp เขียนไฟล์คุกกี้กลับตอนจบ ถ้าลบระหว่างดาวน์โหลดไฟล์จะกลับมาอีก
  if (busy) throw new Error(say(language, 'รอให้ดาวน์โหลดเสร็จก่อน', 'Wait for the download to finish'));
  await youtubeSession().clearStorageData();
  await fs.promises.rm(cookieFile(), { force: true });
});

// คืนค่า: 'local' = อยู่ในโฟลเดอร์โปรแกรม, 'path' = อยู่ใน PATH, null = ไม่มี
async function findFfmpeg() {
  if (fs.existsSync(local('ffmpeg')) && fs.existsSync(local('ffprobe'))) return 'local';
  if ((await Promise.all([runs('ffmpeg'), runs('ffprobe')])).every(Boolean)) return 'path';
  return null;
}

function createWindow() {
  win = new BrowserWindow({
    width: 860,
    height: 680,
    minWidth: 600,
    minHeight: 560,
    autoHideMenuBar: true,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1917' : '#f4efe9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', quit);
  win.loadFile(path.join(__dirname, 'index.html'));
}

let appUpdates;
app.whenReady().then(() => {
  createWindow();
  appUpdates = startAppUpdates(send);
});

ipcMain.handle('app-update-state', () => appUpdates?.state() ?? null);
ipcMain.handle('install-app-update', () => appUpdates?.install() ?? 'unavailable');
// หน้าต่าง BotGuard ที่ซ่อนอยู่นับเป็นหน้าต่างด้วย จึงปิดแอปเมื่อหน้าต่างหลักปิดแทน window-all-closed
async function quit() {
  await killProc();
  pot?.close();
  app.quit();
}
app.on('window-all-closed', quit);

// ดาวน์โหลดไฟล์แบบมี % ส่งไปหน้าจอ
async function fetchTo(url, dest, tag, language = 'th') {
  const res = await fetch(url);
  if (!res.ok) throw new Error(say(language, `ดาวน์โหลดไม่สำเร็จ (${res.status})`, `Download failed (${res.status})`));
  const total = Number(res.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  let got = 0;
  let lastProgress = 0;
  try {
    for await (const chunk of res.body) {
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      if (total && (Date.now() - lastProgress > 100 || got >= total)) {
        lastProgress = Date.now();
        send('install-progress', { tag, pct: (got / total) * 100 });
      }
    }
  } finally {
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  }
}

// yt-dlp.exe แตกตัวเองทุกครั้งที่รัน (~0.8 วินาที) จึงจำเวอร์ชันไว้ตามขนาดและเวลาแก้ไขไฟล์
// อัปเดตแล้วไฟล์เปลี่ยน ค่าที่จำไว้จะถูกอ่านใหม่เอง
const versionCache = () => path.join(binDir(), 'yt-dlp-version.json');
async function ytdlpVersion() {
  const bin = local('yt-dlp');
  const stat = await fs.promises.stat(bin).catch(() => null);
  if (!stat) return null;
  const key = `${stat.size}:${stat.mtimeMs}`;
  const cached = await fs.promises.readFile(versionCache(), 'utf8').then(JSON.parse).catch(() => null);
  if (cached?.key === key && cached.version) return cached.version;
  const version = await capture(bin, ['--version']).then((output) => output.trim()).catch(() => null);
  if (version) await fs.promises.writeFile(versionCache(), JSON.stringify({ key, version })).catch(() => {});
  return version;
}

ipcMain.handle('status', async () => {
  const [version, ffmpeg] = await Promise.all([ytdlpVersion(), findFfmpeg()]);
  return {
    version, ffmpeg: !!ffmpeg, canInstallFfmpeg: WIN || MAC,
    downloads: app.getPath('downloads'), appVersion: app.getVersion(),
    youtubeSignedIn: fs.existsSync(cookieFile()),
  };
});

ipcMain.handle('install-ytdlp', async (_e, language = 'th') => {
  fs.mkdirSync(binDir(), { recursive: true });
  const tmp = local('yt-dlp') + '.part';
  try {
    await fetchTo(YTDLP_URL, tmp, 'ytdlp', language);
    fs.renameSync(tmp, local('yt-dlp'));
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  if (!WIN) fs.chmodSync(local('yt-dlp'), 0o755);
  return true;
});

async function installMacFfmpeg(language) {
  const tmpDir = path.join(binDir(), 'ffmpeg-tmp');
  try {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
    await fs.promises.mkdir(tmpDir);
    for (const name of ['ffmpeg', 'ffprobe']) {
      const zip = path.join(tmpDir, name + '.zip');
      await fetchTo(MAC_FFMPEG_URL(name), zip, 'ffmpeg', language);
      await capture('/usr/bin/ditto', ['-x', '-k', zip, tmpDir]);
    }
    send('install-progress', { tag: 'ffmpeg', pct: 100, extracting: true });
    for (const name of ['ffmpeg', 'ffprobe']) {
      await fs.promises.rename(path.join(tmpDir, name), local(name));
      await fs.promises.chmod(local(name), 0o755);
    }
    encoderSupport.clear();
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
  return true;
}

ipcMain.handle('install-ffmpeg', async (_e, language = 'th') => {
  if (MAC) {
    fs.mkdirSync(binDir(), { recursive: true });
    return installMacFfmpeg(language);
  }
  if (!WIN) throw new Error(say(language,
    'ติดตั้งอัตโนมัติได้เฉพาะ Windows และ macOS — กรุณาติดตั้ง ffmpeg เอง',
    'Automatic installation is available on Windows and macOS only. Please install FFmpeg manually.'));
  fs.mkdirSync(binDir(), { recursive: true });
  const zip = path.join(binDir(), 'ffmpeg.zip');
  const tmpDir = path.join(binDir(), 'ffmpeg-tmp');
  try {
    await fetchTo(FFMPEG_URL, zip, 'ffmpeg', language);
    send('install-progress', { tag: 'ffmpeg', pct: 100, extracting: true });
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
    await fs.promises.mkdir(tmpDir);
    // tar ของ Windows แตกไฟล์ zip ได้ แตกเฉพาะ ffmpeg/ffprobe เพื่อให้เร็วขึ้น
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    await capture(tar, ['-xf', zip, '-C', tmpDir, '*/bin/ffmpeg.exe', '*/bin/ffprobe.exe'])
      .catch(() => capture(tar, ['-xf', zip, '-C', tmpDir]));
    const inner = (await fs.promises.readdir(tmpDir))[0];
    await Promise.all(['ffmpeg', 'ffprobe'].map((name) =>
      fs.promises.copyFile(path.join(tmpDir, inner, 'bin', name + EXE), local(name))));
    encoderSupport.clear();
  } finally {
    await fs.promises.rm(zip, { force: true });
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  }
  return true;
});

ipcMain.handle('update-ytdlp', async (_e, language = 'th') => {
  const bin = await findYtdlp();
  if (!bin) throw new Error(say(language, 'ยังไม่มี yt-dlp', 'yt-dlp is not installed'));
  return updateYtdlp({
    bin,
    localBin: local('yt-dlp'),
    capture,
    downloadLatest: async (tmp) => {
      await fetchTo(YTDLP_URL, tmp, 'ytdlp', language);
      if (!WIN) fs.chmodSync(tmp, 0o755);
    },
    language,
  });
});

ipcMain.handle('pick-folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

// เปิดได้เฉพาะโฟลเดอร์ ไม่ให้หน้าจอสั่งรันไฟล์ใด ๆ
ipcMain.handle('open-folder', async (_e, dir) => {
  const stat = await fs.promises.stat(String(dir)).catch(() => null);
  if (!stat?.isDirectory()) return 'not-found';
  return shell.openPath(dir);
});

ipcMain.handle('show-file', (_e, file) => {
  if (fs.existsSync(String(file))) shell.showItemInFolder(file);
});

ipcMain.handle('set-theme', (_e, theme) => {
  nativeTheme.themeSource = theme === 'dark' || theme === 'light' ? theme : 'system';
  win?.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1c1917' : '#f4efe9');
});

const history = () => historyStore(path.join(app.getPath('userData'), 'download-history.json'));
let speechService;
const speech = () => speechService ||= createSpeechToText(path.join(app.getPath('userData'), 'speech'), {
  onChild(child) { procs.add(child); child.once('close', () => procs.delete(child)); },
});
ipcMain.handle('speech-status', () => speech().status());
ipcMain.handle('install-speech', () => speech().install({ onProgress: (data) => send('speech-progress', data) }));
ipcMain.handle('history', () => history().list());
ipcMain.handle('forget-history', (_e, id) => history().forget(String(id)));

async function inspectLink(options) {
  const url = String(options?.url || '');
  if (!/^https?:\/\/\S+$/i.test(url)) throw new Error('Invalid video link');
  const bin = await findYtdlp();
  if (!bin) throw new Error('yt-dlp is not installed');
  if (isSpotifyUrl(url)) {
    const source = await resolveSpotify(url);
    if (source.tracks) throw new Error('Use individual Spotify track links; collection completeness cannot be verified from the public embed.');
    const match = await spotifyYoutube(source, bin);
    return { ...preview(match), url, title: source.title, track: source.title, artist: source.artist,
      author: source.artist, thumbnail: source.thumbnail || match.thumbnail || '', duration: source.duration || match.duration || 0 };
  }
  const quality = /^(best|4320|2160|1440|1080|720|480)$/.test(options.quality) ? options.quality : 'best';
  const args = ['--dump-single-json', '--skip-download', '--no-playlist', '--encoding', 'utf-8',
    '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github'];
  if (options.kind === 'audio') args.push('-f', 'ba/b');
  else if (options.kind !== 'text') {
    args.push('-f', 'bv+ba/b', '-S', `${quality === 'best' ? 'res' : `res:${quality}`},fps,hdr:sdr,br`);
  }
  if (fs.existsSync(cookieFile())) args.push('--cookies', cookieFile());
  if (isYoutube(url)) args.push(...await potArgs(options.language || 'th'));
  return preview(await readMetadata(bin, [...args, '--', url]));
}
ipcMain.handle('inspect-link', (_e, options) => inspectLink(options));
ipcMain.handle('find-instrumental', async (_e, options) => {
  const source = await inspectLink(options);
  const bin = await findYtdlp();
  const results = [];
  for (const query of buildInstrumentalQueries({ title: source.track, artist: source.artist, duration: source.duration })) {
    const info = await readMetadata(bin, ['--dump-single-json', '--skip-download', '--flat-playlist', '--encoding', 'utf-8', '--', `ytsearch5:${query}`]);
    results.push(...(info.entries || []));
  }
  const match = pickInstrumental({ title: source.track, artist: source.artist, duration: source.duration }, results);
  if (!match) return null;
  return preview({ ...match, webpage_url: match.webpage_url || `https://www.youtube.com/watch?v=${encodeURIComponent(match.id)}` });
});

async function spotifyYoutube(source, bin) {
  const info = await readMetadata(bin, ['--dump-single-json', '--skip-download', '--flat-playlist', '--encoding', 'utf-8',
    '--', `ytsearch10:${source.artist} ${source.title} audio`], { signal: downloadContext.getStore()?.signal });
  const match = pickSpotifyMatch(source, info.entries || []);
  if (!match) throw new Error('No matching YouTube upload was found for this Spotify track');
  return { ...match, webpage_url: `https://www.youtube.com/watch?v=${match.id}` };
}

async function tagSpotifyAudio(file, ff, source, options) {
  const extension = path.extname(file);
  const tmp = file.slice(0, -extension.length) + '.frameport-tagged' + extension;
  const artwork = tmp + '.jpg';
  let hasArtwork = false;
  try {
    if (options.embedThumbnail && source.thumbnail && extension !== '.wav') {
      const url = new URL(source.thumbnail);
      if (url.protocol !== 'https:' || !url.hostname.endsWith('.scdn.co')) throw new Error('Unexpected Spotify artwork host');
      const response = await fetch(url, { redirect: 'error', signal: downloadContext.getStore()?.signal });
      if (!response.ok) throw new Error('Could not download Spotify artwork');
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        bytes += chunk.length;
        if (bytes > 8 * 1024 * 1024) throw new Error('Spotify artwork is too large');
        chunks.push(chunk);
      }
      fs.writeFileSync(artwork, Buffer.concat(chunks));
      hasArtwork = true;
    }
    const args = ['-hide_banner', '-v', 'error', '-y', '-i', file,
      ...(hasArtwork ? ['-i', artwork] : []), '-map', '0:a:0', ...(hasArtwork ? ['-map', '1:v:0'] : []),
      '-c', 'copy', '-map_metadata', options.embedMetadata === false ? '-1' : '0',
      ...(hasArtwork ? ['-disposition:v:0', 'attached_pic'] : []),
      ...(options.embedMetadata !== false ? ['-metadata', `title=${source.title}`, '-metadata', `artist=${source.artist}`,
        ...(source.album ? ['-metadata', `album=${source.album}`] : [])] : []), tmp];
    const code = await run(ffBin('ffmpeg', ff), args, (line) => send('log', line));
    if (code === 0 && !isCancelled()) return { code: 0, file: tmp };
    fs.rmSync(tmp, { force: true });
    return { code: isCancelled() ? -1 : code || 1, file };
  } finally { fs.rmSync(artwork, { force: true }); }
}

// ---------- แปลงวิดีโอ (H.264 เข้าโปรแกรมตัดต่อได้ทุกตัว / H.265 ไฟล์เล็กกว่า) ----------

const ffBin = (name, ff) => (ff === 'local' ? local(name) : name);

const TARGETS = {
  h264: { name: 'H.264', profile: 'high', extra: [] },
  hevc: { name: 'H.265', profile: 'main', extra: ['-tag:v', 'hvc1'] },
  prores: { name: 'ProRes 422', profile: '2', extra: [], extension: '.mov' },
};
const EIGHT_BIT = ['yuv420p', 'yuvj420p'];
// ใช้ค่าคุณภาพสูงเพื่อเก็บรายละเอียดของต้นฉบับ แม้ไฟล์ที่ได้จะใหญ่ขึ้น
const ENCODERS = (MAC ? [
  {
    // q:v ใช้ได้เฉพาะ Apple Silicon เครื่อง Intel จะตกไปใช้แบบกำหนดบิตเรต
    id: 'vt', name: 'Apple VideoToolbox', format: 'yuv420p',
    codec: { h264: 'h264_videotoolbox', hevc: 'hevc_videotoolbox' }, quality: { h264: 75, hevc: 70 },
    variants: [(q) => ['-q:v', q], () => ['-b:v', '40M']],
  },
] : [
  {
    id: 'nvenc', name: 'NVIDIA NVENC', decode: 'cuda', format: 'yuv420p',
    codec: { h264: 'h264_nvenc', hevc: 'hevc_nvenc' }, quality: { h264: 14, hevc: 16 },
    variants: [
      (q) => ['-preset', 'p2', '-rc', 'vbr', '-cq', q, '-b:v', 0, '-spatial-aq', 1, '-bf', 3],
      (q) => ['-preset', 'p2', '-rc', 'vbr', '-cq', q, '-b:v', 0],
    ],
  },
  {
    id: 'qsv', name: 'Intel Quick Sync', decode: 'qsv', format: 'nv12',
    codec: { h264: 'h264_qsv', hevc: 'hevc_qsv' }, quality: { h264: 14, hevc: 16 },
    variants: [(q) => ['-preset', 'veryfast', '-async_depth', 8, '-global_quality', q]],
  },
  {
    // ไม่ใช้ถอดรหัสด้วย GPU ของ AMD: ทดสอบแล้วเฟรมหายบางส่วน ทำให้ภาพกับเสียงเหลื่อมกัน
    id: 'amf', name: 'AMD AMF', format: 'yuv420p',
    codec: { h264: 'h264_amf', hevc: 'hevc_amf' }, quality: { h264: 14, hevc: 16 },
    variants: [(q, target) => ['-quality', 'balanced', '-rc', 'cqp', '-qp_i', q, '-qp_p', q + 2,
      ...(target === 'h264' ? ['-qp_b', q + 4] : [])]],
  },
]);
const CPU = {
  id: 'cpu', name: 'CPU', format: 'yuv420p',
  codec: { h264: 'libx264', hevc: 'libx265' }, quality: { h264: 14, hevc: 16 },
  variants: [(q, target) => ['-preset', 'veryfast', '-crf', q,
    ...(target === 'hevc' ? ['-x265-params', 'log-level=error'] : [])]],
};

// FFmpeg อาจมี encoder ในไบนารีแต่ไดรเวอร์หรืออุปกรณ์ใช้ไม่ได้: ทดสอบจริงก่อนเลือก
// คืนค่าลำดับชุดตัวเลือกที่ใช้ได้ หรือ -1 ถ้าใช้ไม่ได้
const encoderSupport = new Map();
function encoderVariant(enc, target, ff) {
  const key = `${ffBin('ffmpeg', ff)}:${enc.id}:${target}`;
  if (!encoderSupport.has(key)) {
    encoderSupport.set(key, (async () => {
      for (const [index, variant] of enc.variants.entries()) {
        const ok = await runs(ffBin('ffmpeg', ff), [
          '-hide_banner', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=30:d=0.3',
          '-c:v', enc.codec[target], ...variant(enc.quality[target], target),
          '-pix_fmt', enc.format, '-profile:v', TARGETS[target].profile, '-f', 'null', '-',
        ]);
        if (ok) return index;
      }
      return -1;
    })());
  }
  return encoderSupport.get(key);
}

async function detectEncoders() {
  const ff = await findFfmpeg();
  if (!ff) return {};
  const found = await Promise.all(ENCODERS.map(async (enc) => [enc.id, await encoderVariant(enc, 'h264', ff) >= 0]));
  return Object.fromEntries(found);
}

ipcMain.handle('encoders', detectEncoders);

function encoderOrder(choice) {
  if (choice === 'cpu') return [CPU];
  const selected = ENCODERS.find((enc) => enc.id === choice);
  return selected ? [selected, CPU] : [...ENCODERS, CPU];
}

// ไฟล์ 10-bit ถอดรหัสด้วย GPU แล้วส่งเข้า encoder 8-bit ไม่ได้ จึงถอดรหัสด้วย CPU ตั้งแต่แรก
function decodeOptions(enc, choice, info) {
  if (!enc.decode || choice === 'hybrid' || !EIGHT_BIT.includes(info.v.pix_fmt)) return [false];
  return [true, false];
}

async function probe(file, ff) {
  const output = await capture(ffBin('ffprobe', ff), [
    '-v', 'error', '-show_entries', 'stream=index,codec_type,codec_name,pix_fmt,bit_rate:stream_disposition=attached_pic:format=duration,bit_rate',
    '-of', 'json', file,
  ]);
  const j = JSON.parse(output || '{}');
  const v = (j.streams || []).find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const cover = (j.streams || []).find((s) => s.codec_type === 'video' && s.disposition?.attached_pic);
  const a = (j.streams || []).find((s) => s.codec_type === 'audio');
  return { v, a, cover, duration: parseFloat(j.format?.duration) || 0, bitRate: Number(j.format?.bit_rate) || 0 };
}

// รัน process แล้วรอจบ ทุก process อยู่ใน procs เพื่อให้ปุ่มยกเลิกหยุดได้ทั้งหมด
function run(bin, args, onLine) {
  return new Promise((resolve) => {
    const child = spawn(bin, args.map(String), {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', ELECTRON_RUN_AS_NODE: '1' },
    });
    procs.add(child);
    const context = downloadContext.getStore();
    const abort = () => { if (WIN) runs('taskkill', ['/pid', String(child.pid), '/T', '/F']); else child.kill(); };
    context?.signal.addEventListener('abort', abort, { once: true });
    if (context?.signal.aborted) abort();
    child.once('close', () => context?.signal.removeEventListener('abort', abort));
    lowerPriority(child);
    const pending = { stdout: '', stderr: '' };
    const decoders = Object.fromEntries(['stdout', 'stderr'].map((stream) => [stream, new StringDecoder('utf8')]));
    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', (buf) => {
        pending[stream] += decoders[stream].write(buf);
        const lines = pending[stream].split(/\r?\n/);
        pending[stream] = lines.pop();
        for (const line of lines) if (line.trim()) onLine(line);
      });
    }
    child.on('error', (error) => { onLine(error.message); procs.delete(child); resolve(1); });
    child.on('close', (code) => {
      for (const stream of ['stdout', 'stderr']) pending[stream] += decoders[stream].end();
      for (const line of Object.values(pending)) if (line.trim()) onLine(line);
      procs.delete(child);
      resolve(code);
    });
  });
}

function clock(secs) {
  const s = Math.max(0, Math.round(secs));
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
}

function encode({ file, tmp, info, enc, variant, target, ff, hardwareDecode, language, name }) {
  const args = [
    '-hide_banner', '-v', 'error', '-y', '-progress', 'pipe:1', '-nostats',
    ...(hardwareDecode ? ['-hwaccel', enc.decode, '-hwaccel_output_format', enc.decode] : []),
    '-i', file, '-map', `0:${info.v.index}`, '-map', '0:a:0?', '-map', '0:s?', '-map_metadata', '0',
    '-c:v:0', enc.codec[target], ...enc.variants[variant](enc.quality[target], target),
    ...(hardwareDecode ? [] : ['-pix_fmt:v:0', enc.format]),
    '-profile:v:0', TARGETS[target].profile,
    ...TARGETS[target].extra,
    // ไฟล์ในเครื่องไม่ต้องใช้ +faststart ซึ่งต้องเขียนไฟล์ทั้งไฟล์ซ้ำอีกรอบ
    ...(info.a?.codec_name === 'aac' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']),
    '-c:s', 'mov_text',
    ...(info.cover ? ['-map', `0:${info.cover.index}`, '-c:v:1', 'copy', '-disposition:v:1', 'attached_pic'] : []),
    tmp,
  ];
  const device = enc.id === 'cpu' ? `CPU ${enc.codec[target].replace('lib', '')}` : enc.name;
  const decodeLabel = hardwareDecode ? say(language, ' + ถอดรหัสด้วย GPU', ' + GPU decode') : '';
  const label = say(language, `กำลังแปลงเป็น ${TARGETS[target].name} · ${device}${decodeLabel}`,
    `Converting to ${TARGETS[target].name} · ${device}${decodeLabel}`);
  send('progress', { stage: 'convert', pct: 0, label, name });
  const started = Date.now();
  let speed = '';
  let lastProgress = 0;
  return run(ffBin('ffmpeg', ff), args, (line) => {
    const [k, v = ''] = line.split('=');
    if (k === 'speed') speed = v.trim() === 'N/A' ? '' : v.trim().replace(/x$/, '×');
    else if (k === 'out_time_us') {
      const done = Number(v) / 1e6;
      if (!info.duration || !Number.isFinite(done) || done < 0) return;
      const pct = Math.min(100, (done / info.duration) * 100);
      if (Date.now() - lastProgress < 120 && pct < 100) return;
      lastProgress = Date.now();
      const eta = pct > 1 ? clock(((Date.now() - started) / 1000) * (100 / pct - 1)) : '';
      send('progress', { stage: 'convert', pct, speed, eta, label, name });
    } else if (!/^[a-z_0-9]+=/.test(line)) {
      send('log', line);
    }
  });
}

// คืนค่า { code, file } โดย file คือไฟล์สุดท้าย (อาจเปลี่ยนนามสกุลเป็น .mp4)
async function convert(file, ff, { encoder, target, language, name = path.basename(file) }) {
  send('progress', { stage: 'convert', pct: 0, label: say(language, 'กำลังตรวจสอบไฟล์', 'Checking file'), name });
  const info = await probe(file, ff);
  if (isCancelled()) return { code: -1, file };
  if (!info.v) {
    send('log', say(language, 'ไฟล์นี้ไม่มีวิดีโอให้แปลง', 'This file has no video stream to convert'));
    return { code: 1, file };
  }

  if (target === 'prores') {
    const tmp = file.replace(/\.[^.\\/]+$/, '') + '.frameport-part.mov';
    let artwork;
    if (info.cover) {
      artwork = file.replace(/\.[^.\\/]+$/, '') + '.frameport-cover' + (info.cover.codec_name === 'png' ? '.png' : '.jpg');
      const coverCode = await run(ffBin('ffmpeg', ff), ['-hide_banner', '-v', 'error', '-y', '-i', file,
        '-map', `0:${info.cover.index}`, '-frames:v', '1', '-c:v', 'copy', '-update', '1', artwork], (line) => send('log', line));
      if (coverCode !== 0 || isCancelled()) return { code: isCancelled() ? -1 : coverCode, file };
    }
    send('progress', { stage: 'convert', pct: 0, name, label: say(language, 'กำลังแปลงเป็น ProRes', 'Converting to ProRes') });
    const code = await run(ffBin('ffmpeg', ff), ['-hide_banner', '-v', 'error', '-y', '-i', file,
      '-map', `0:${info.v.index}`, '-map', '0:a:0?', '-map', '0:s?', '-map_metadata', '0',
      '-c:v:0', 'prores_ks', '-profile:v:0', '2', '-pix_fmt:v:0', 'yuv422p10le', '-c:a', 'pcm_s16le', '-c:s', 'mov_text',
      tmp], (line) => send('log', line));
    if (code === 0 && !isCancelled() && (await probe(tmp, ff)).v?.codec_name === 'prores') return { code: 0, file: tmp, artwork };
    fs.rmSync(tmp, { force: true });
    return { code: isCancelled() ? -1 : code || 1, file };
  }

  send('log', say(language,
    `แปลงไฟล์: ${info.v.codec_name}/${info.a?.codec_name ?? '-'} → ${target}/aac`,
    `Converting ${info.v.codec_name}/${info.a?.codec_name ?? '-'} to ${target}/aac`));
  const base = file.replace(/\.[^.\\/]+$/, '');
  const tmp = base + '.frameport-part.mp4';
  const job = { file, tmp, info, target, ff, language, name };
  let code = 1;
  for (const enc of encoderOrder(encoder)) {
    if (isCancelled()) break;
    const variant = await encoderVariant(enc, target, ff);
    if (variant < 0) {
      send('log', say(language, `${enc.name} ใช้ไม่ได้บนเครื่องนี้`, `${enc.name} is unavailable`));
      continue;
    }
    for (const hardwareDecode of decodeOptions(enc, encoder, info)) {
      if (isCancelled()) break;
      code = await encode({ ...job, enc, variant, hardwareDecode });
      if (code === 0 || isCancelled()) break;
      const method = hardwareDecode ? say(language, ' ถอดรหัสด้วย GPU', ' with GPU decode') : '';
      send('log', say(language,
        `${enc.name}${method} ไม่สำเร็จ กำลังลองวิธีถัดไป`,
        `${enc.name}${method} failed; trying the next option`));
    }
    if (code === 0) break;
  }
  if (code === 0 && !isCancelled()) {
    const encoded = await probe(tmp, ff);
    if (encoded.v?.codec_name !== target) {
      throw new Error(say(language, 'ตรวจสอบไฟล์หลังแปลงไม่ผ่าน', 'Converted video failed verification'));
    }
    if (info.bitRate && encoded.bitRate) {
      const before = (info.bitRate / 1e6).toFixed(1);
      const after = (encoded.bitRate / 1e6).toFixed(1);
      send('log', say(language, `บิตเรตต้นทาง ${before} → หลังแปลง ${after} Mb/s`,
        `Bitrate: source ${before} → converted ${after} Mb/s`));
    }
    return { code: 0, file: tmp };
  }
  fs.rmSync(tmp, { force: true });
  return { code: isCancelled() ? -1 : code || 1, file };
}

// kind: 'video' | 'audio'
// quality (video): 'best' | '2160' | '1440' | '1080' | '720' | '480'
// quality (audio): 'mp3' | 'wav' | 'flac'
// output (video): 'h264' | 'hevc' | 'original'
async function downloadMedia(options) {
  const { kind, quality, playlist, encoder = 'auto', output = 'h264', language = 'th' } = options;
  if (!['video', 'audio', 'text'].includes(kind)) throw new Error('Invalid output type');
  if (kind === 'audio' && !['mp3', 'm4a', 'flac', 'wav'].includes(quality)) throw new Error('Invalid audio format');
  if (kind === 'video' && !['best', '4320', '2160', '1440', '1080', '720', '480'].includes(quality)) throw new Error('Invalid video quality');
  if (kind === 'text' && options.section) throw new Error('Transcripts use the whole video');
  const trimArgs = sectionArgs(options.section);

  const inputUrls = Array.isArray(options.urls) && options.urls.length
    ? options.urls
    : (options.url || '').match(/https?:\/\/[^\s"'<>]+/gi) || [];
  const urls = [...new Set(inputUrls
    .map((u) => String(u || '').trim().replace(/[.,;:)\]]+$/, ''))
    .filter((u) => /^https?:\/\/\S+$/i.test(u)))];

  if (!urls.length) {
    throw new Error(say(language, 'ลิงก์ไม่ถูกต้อง ต้องขึ้นต้นด้วย http:// หรือ https://', 'Invalid link. It must start with http:// or https://'));
  }
  const [bin, ff] = await Promise.all([findYtdlp(), findFfmpeg()]);
  if (!bin) throw new Error(say(language, 'ยังไม่มี yt-dlp', 'yt-dlp is not installed'));
  if (!ff) throw new Error(say(language, 'ยังไม่มี ffmpeg', 'FFmpeg is not installed'));
  let spotifySource;
  if (isSpotifyUrl(urls[0])) {
    if (kind !== 'audio') throw new Error('Spotify links save as audio. Choose Audio first.');
    spotifySource = await resolveSpotify(urls[0], { signal: downloadContext.getStore()?.signal });
    if (spotifySource.tracks) throw new Error('Use individual Spotify track links; collection completeness cannot be verified from the public embed.');
    send('progress', { stage: 'match', pct: 0, label: say(language, 'กำลังหาเพลงที่ตรงกันบน YouTube', 'Matching the song on YouTube') });
    urls[0] = (await spotifyYoutube(spotifySource, bin)).webpage_url;
  }
  const folder = options.folder || app.getPath('downloads');
  fs.mkdirSync(folder, { recursive: true });

  busy++;
  let tempPrefix = '';
  let batchFile = '';
  let privateCookies = '';
  const preserveFiles = new Set();
  try {
    const target = TARGETS[output] ? output : null;
    tempPrefix = `.frameport-${randomBytes(8).toString('hex')}-`;
    const cookieJobs = path.join(app.getPath('userData'), 'job-cookies');
    fs.mkdirSync(cookieJobs, { recursive: true });
    privateCookies = path.join(cookieJobs, tempPrefix + 'cookies.txt');
    if (fs.existsSync(cookieFile())) fs.copyFileSync(cookieFile(), privateCookies);
    if (kind === 'text') {
      const files = [];
      for (const url of urls) {
        if (isCancelled()) break;
        const prefix = `${tempPrefix}${files.length}-`;
        const code = await run(bin, ['--skip-download', '--no-playlist', '--write-subs', '--write-auto-subs',
          '--sub-langs', /^(?:[a-z]{2,3})(?:-[a-zA-Z0-9]+)*$/.test(options.subtitleLanguage || '') ? options.subtitleLanguage : 'en',
          '--sub-format', 'vtt', '--encoding', 'utf-8', '-P', folder, '-o', `${prefix}%(title).180B.%(ext)s`,
          '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github',
          ...(fs.existsSync(privateCookies) ? ['--cookies', privateCookies] : []),
          ...(isYoutube(url) ? await potArgs(language) : []), '--', url], (line) => send('log', line));
        if (isCancelled()) break;
        const captions = fs.readdirSync(folder).filter((name) => name.startsWith(prefix) && name.endsWith('.vtt'));
        let caption = captions[0];
        let text = caption ? subtitleToText(fs.readFileSync(path.join(folder, caption), 'utf8')) : '';
        if (code !== 0 || !text.trim()) {
          const status = await speech().status({ signal: downloadContext.getStore()?.signal });
          if (!status.ready) throw new Error(say(language,
            'ไม่พบคำบรรยายภาษาที่เลือก ติดตั้งระบบถอดเสียงในแท็บข้อความเพื่อลองด้วย Whisper',
            'No usable captions in the selected language. Install speech-to-text in the Text tab to use Whisper.'));
          send('progress', { stage: 'transcribe', pct: 0, label: say(language, 'กำลังเตรียมเสียงสำหรับถอดข้อความ', 'Preparing audio for transcription') });
          const audioCode = await run(bin, ['-f', 'ba/b', '-x', '--audio-format', 'wav', '--no-playlist',
            '-P', folder, '-o', `${prefix}%(title).180B.%(ext)s`, '--encoding', 'utf-8',
            ...(ff === 'local' ? ['--ffmpeg-location', binDir()] : []),
            '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github',
            ...(fs.existsSync(privateCookies) ? ['--cookies', privateCookies] : []),
            ...(isYoutube(url) ? await potArgs(language) : []), '--', url], (line) => send('log', line));
          if (isCancelled()) break;
          const audio = fs.readdirSync(folder).find((name) => name.startsWith(prefix) && name.endsWith('.wav'));
          if (audioCode !== 0 || !audio) throw new Error('Could not prepare audio for transcription');
          caption = audio.replace(/\.wav$/, '.speech.vtt');
          text = await speech().transcribe(path.join(folder, audio), {
            language: options.subtitleLanguage?.split('-')[0] || 'auto',
            signal: downloadContext.getStore()?.signal,
            onProgress: (data) => send('progress', { stage: 'transcribe', pct: data.percent || 0, label: data.message }),
          });
        }
        if (!text.trim()) throw new Error('No caption text in the selected section');
        const title = caption.slice(prefix.length).replace(/\.[^.]+\.vtt$/, '');
        const reserved = reserveVersionedPath({ folder, downloadedPath: path.join(folder, title + '.txt'), finalExtension: '.txt', reserved: new Set() });
        fs.writeFileSync(reserved.path, text, { encoding: 'utf8', flag: 'wx' });
        files.push(reserved.path);
        try { history().add([{ file: reserved.path, title, url, kind, output: 'txt', size: Buffer.byteLength(text) }]); }
        catch (error) { send('log', `History: ${error.message}`); }
      }
      return { code: isCancelled() ? -1 : 0, files, total: urls.length, partial: files.length < urls.length };
    }
    const args = [
      '-P', folder,
      // จำกัดความยาวชื่อไฟล์ กันเกิน path limit ของ Windows
      '-o', `${tempPrefix}%(title).180B.%(ext)s`,
      '--no-overwrites',
      '--no-mtime',
      '--newline',
      // yt-dlp.exe ไม่สน PYTHONIOENCODING และพิมพ์เป็น code page ของ Windows ทำให้ข้อความเพี้ยน
      '--encoding', 'utf-8',
      '--progress',
      '--concurrent-fragments', '8',
      '--js-runtimes', `node:${process.execPath}`,
      '--remote-components', 'ejs:github',
      '--progress-template',
      'download:[P]%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s|%(info.playlist_index)s|%(info.n_entries)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(info.title)s',
      // ได้ชื่อไฟล์ทันทีที่แต่ละไฟล์เสร็จ เพื่อแปลงไฟล์ก่อนหน้าไปพร้อมกับดาวน์โหลดไฟล์ถัดไป
      '--print', 'after_move:[F]%(filepath)j',
      playlist ? '--yes-playlist' : '--no-playlist',
    ];
    if (ff === 'local') args.push('--ffmpeg-location', binDir());
    args.push(...trimArgs);
    const signedIn = fs.existsSync(privateCookies);
    if (signedIn) args.push('--cookies', privateCookies);
    const hasYoutube = urls.some(isYoutube);
    if (hasYoutube) args.push('--retries', '3', ...await potArgs(language));

    if (kind === 'audio') {
      args.push('-f', 'ba/b', '-x', '--audio-format', quality, '--audio-quality', '0');
    } else {
      // เลือกความละเอียดและ fps สูงสุดก่อน แล้วค่อยเลือกบิตเรตสูงสุดของฟอร์แมตที่เหลือ
      const res = quality === 'best' ? 'res' : `res:${quality}`;
      args.push(
        '-f', 'bv+ba/b',
        '-S', `${res},fps,hdr:sdr,br`,
        '--merge-output-format', 'mp4',
        '--remux-video', 'mp4',
      );
      if (output === 'original') {
        args.splice(args.indexOf('--merge-output-format'), 4);
      }
    }
    if (options.embedMetadata !== false) args.push('--embed-metadata');
    if (options.embedThumbnail === true && !spotifySource) args.push('--embed-thumbnail');
    if (options.embedSubtitles === true && kind === 'video') args.push('--write-subs', '--embed-subs', '--sub-langs', 'en.*,th');

    if (urls.length > 1) {
      batchFile = path.join(os.tmpdir(), `frameport-batch-${randomBytes(6).toString('hex')}.txt`);
      await fs.promises.writeFile(batchFile, urls.join('\n'), 'utf8');
      args.push('-a', batchFile);
    }

    const files = [];
    const seen = new Set();
    const reservedNames = new Set();
    const completed = [];
    let converting = Promise.resolve();
    let convertCode = 0;
    let lastError = '';
    const onFile = (file) => {
      if (seen.has(file)) return;
      seen.add(file);
      const basename = path.basename(file);
      const namedSource = path.join(path.dirname(file), spotifySource ?
        `${`${spotifySource.artist} - ${spotifySource.title}`.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 120)}${path.extname(file)}` :
        basename.startsWith(tempPrefix) ? basename.slice(tempPrefix.length) : basename);
      const reserved = reserveVersionedPath({
        folder,
        downloadedPath: namedSource,
        finalExtension: kind === 'video' && target ? TARGETS[target].extension || '.mp4' : path.extname(file),
        reserved: reservedNames,
      });
      if (reserved.version > 1) {
        const savedName = kind === 'video' && target ? reserved.finalPath : reserved.path;
        send('log', say(language,
          `มีไฟล์ชื่อนี้แล้ว บันทึกเป็นเวอร์ชัน ${reserved.version}: ${path.basename(savedName)}`,
          `This clip already exists. Saved as version ${reserved.version}: ${path.basename(savedName)}`));
      }
      converting = converting.then(async () => {
        let result = { code: isCancelled() ? -1 : 0, file };
        try {
          if (kind === 'video' && target && !isCancelled()) {
            result = await convert(file, ff, { encoder, target, language, name: path.basename(namedSource) });
          } else if (kind === 'audio' && spotifySource && !isCancelled()) {
            result = await tagSpotifyAudio(file, ff, spotifySource, options);
          }
        } catch (error) {
          send('log', error.message);
          lastError = error.message;
          result = { code: 1, file };
        }
        if (result.code !== 0) {
          convertCode = result.code;
          lastError ||= say(language, 'แปลงไฟล์ไม่สำเร็จ เก็บต้นฉบับไว้แล้ว', 'Conversion failed; the original file was preserved');
        }
        completed.push({ source: file, namedSource, file: result.file, reserved, artwork: result.artwork,
          converted: result.code === 0 && kind === 'video' && !!target });
      });
    };

    const label = say(language, 'กำลังดาวน์โหลด', 'Downloading');
    let lastProgress = 0;
    const download = (extra = []) => run(bin, [...args, ...extra, ...(urls.length === 1 ? ['--', urls[0]] : [])], (line) => {
      if (line.startsWith('[P]')) {
        const [pct, speed, eta, index, total, got, bytes, estimate, ...titleParts] = line.slice(3).split('|').map((s) => s.trim());
        const value = parseFloat(pct) || 0;
        if (Date.now() - lastProgress < 120 && value < 100) return;
        lastProgress = Date.now();
        let item = '';
        if (/^\d+$/.test(index) && /^\d+$/.test(total)) {
          item = `${index}/${total}`;
        } else if (urls.length > 1) {
          const currentNum = Math.min(seen.size + 1, urls.length);
          item = `${currentNum}/${urls.length}`;
        }
        const title = titleParts.join('|');
        const name = title && title !== 'NA' ? title : '';
        const totalBytes = Number(bytes) || Number(estimate) || undefined;
        send('progress', { stage: 'download', phase: 'transfer', pct: value, speed, eta, label, item, name,
          downloadedBytes: got ? Number(got) : undefined, totalBytes, totalEstimated: !Number(bytes) && !!totalBytes });
      } else if (line.startsWith('[F]')) {
        onFile(JSON.parse(line.slice(3).trim()));
      } else {
        if (/^ERROR:/.test(line)) lastError = line.replace(/^ERROR:\s*/, '');
        send('log', line);
      }
    });
    let code = await download();
    const botCheck = isBotCheck(lastError);
    if (code !== 0 && !isCancelled() && !seen.size && hasYoutube && (botCheck || isMediaConnectionError(lastError))) {
      send('log', botCheck
        ? say(language, 'YouTube ขอยืนยันว่าไม่ใช่บอท กำลังลองวิธีอื่นที่ไม่ต้องเข้าสู่ระบบ…',
          'YouTube asked to confirm you are not a bot. Retrying without sign-in…')
        : say(language, 'เชื่อมต่อเซิร์ฟเวอร์ไฟล์ YouTube ไม่สำเร็จ กำลังขอลิงก์ไฟล์อีกครั้ง…',
          'Could not reach the YouTube media server. Requesting a fresh media URL…'));
      send('progress', { stage: 'download', pct: 0, label: say(language, 'กำลังลองใหม่', 'Retrying') });
      const guest = botCheck && !signedIn && await writeGuestCookies(privateCookies).catch((error) => {
        send('log', error.message);
        return false;
      });
      if (isCancelled()) return { code: -1, files };
      const clients = botCheck ? FALLBACK_CLIENTS : 'tv,web_safari';
      const firstError = lastError;
      lastError = '';
      code = await download([
        ...(guest ? ['--cookies', privateCookies] : []),
        ...(botCheck ? [] : ['--retries', '1']),
        '--extractor-args', `youtube:player_client=${clients};fetch_pot=always`,
      ]);
      if (code !== 0 && firstError !== lastError) lastError = [firstError, lastError].filter(Boolean).join('\n');
    }
    await converting;
    for (const entry of completed) {
      let destination = entry.converted ? entry.reserved.finalPath : entry.reserved.path;
      if (!fs.existsSync(entry.file)) {
        if (entry.converted && fs.existsSync(entry.source)) {
          entry.file = entry.source;
          entry.converted = false;
          destination = entry.reserved.path;
          convertCode = 1;
          lastError = say(language, 'ไฟล์แปลงไม่สำเร็จ กำลังบันทึกไฟล์ต้นฉบับแทน',
            'Conversion output is missing; saving the original file instead');
          send('log', lastError);
        } else {
          lastError = say(language, `ไม่พบไฟล์ที่ดาวน์โหลด: ${entry.file}`, `Downloaded file not found: ${entry.file}`);
          send('log', lastError);
          convertCode = 1;
          continue;
        }
      }
      try {
        if (fs.existsSync(destination)) {
          const next = reserveVersionedPath({
            folder, downloadedPath: entry.namedSource,
            finalExtension: path.extname(entry.reserved.finalPath), reserved: reservedNames,
          });
          destination = entry.converted ? next.finalPath : next.path;
        }
        fs.renameSync(entry.file, destination);
        let artwork;
        if (entry.artwork) {
          const coverName = destination.slice(0, -path.extname(destination).length) + '.cover' + path.extname(entry.artwork);
          artwork = reserveVersionedPath({ folder, downloadedPath: coverName, finalExtension: path.extname(coverName) }).path;
          preserveFiles.add(entry.artwork);
          fs.renameSync(entry.artwork, artwork);
        }
        if (entry.converted) fs.rmSync(entry.source, { force: true });
        files.push(destination);
        try {
          history().add([{ file: destination, title: path.basename(destination, path.extname(destination)),
            url: spotifySource?.url || (urls.length === 1 ? urls[0] : ''), kind,
            output: kind === 'audio' ? quality : target && !entry.converted ? 'original' : output,
            artwork,
            size: fs.statSync(destination).size }]);
          send('history-changed', null);
        } catch (error) { send('log', `History: ${error.message}`); }
      } catch (error) {
        preserveFiles.add(entry.source);
        preserveFiles.add(entry.file);
        files.push(entry.file);
        convertCode = 1;
        lastError = error.message;
        send('log', say(language,
          `จัดชื่อไฟล์ไม่สำเร็จ ไฟล์ยังอยู่ที่ ${entry.file}: ${error.message}`,
          `Could not organize the file; it remains at ${entry.file}: ${error.message}`));
      }
    }
    const degraded = convertCode !== 0 && !isCancelled();
    const partial = files.length > 0 && (code !== 0 || files.length < urls.length || degraded);
    const finalCode = isCancelled() ? -1 : (files.length > 0 && !degraded ? 0 : (code === 0 ? convertCode : code));
    if (finalCode === 0 && files.length === 0) {
      return { code: 1, files: [], error: say(language, 'ไม่มีไฟล์ที่ดาวน์โหลดสำเร็จ', 'No downloaded file was produced'), partial: false, total: urls.length };
    }
    return {
      code: finalCode,
      files,
      error: finalCode === 0 && !partial ? '' : lastError,
      partial,
      degraded,
      total: urls.length,
    };
  } finally {
    try {
      if (privateCookies) await fs.promises.rm(privateCookies, { force: true }).catch(() => {});
      if (batchFile) {
        await fs.promises.rm(batchFile, { force: true }).catch(() => {});
      }
      if (tempPrefix) {
        for (const name of fs.readdirSync(folder)) {
          const file = path.join(folder, name);
          if (name.startsWith(tempPrefix) && !preserveFiles.has(file)) {
            fs.rmSync(file, { recursive: true, force: true });
          }
        }
      }
    } finally {
      busy--;
    }
  }
}

ipcMain.handle('download', async (_e, options) => {
  const urls = [...new Set((Array.isArray(options.urls) && options.urls.length ? options.urls :
    (options.url || '').match(/https?:\/\/[^\s"'<>]+/gi) || []).map((url) => String(url).trim()))];
  if (!urls.length || urls.some((url) => !/^https?:\/\/\S+$/i.test(url))) throw new Error('Invalid video link');
  if (urls.length > 200) throw new Error('Use at most 200 links per batch');
  sectionArgs(options.section);
  downloadQueue.setConcurrency(options.concurrency === undefined ? 3 : Number(options.concurrency));
  const group = randomBytes(8).toString('hex');
  const tasks = urls.map((url, index) => {
    const id = randomBytes(12).toString('hex');
    queueLinks.set(id, { url, state: null });
    return downloadQueue.enqueue((context) => {
      context.url = url;
      context.index = index;
      context.total = urls.length;
      return downloadContext.run(context, async () => {
        try { return await downloadMedia({ ...options, url, urls: [url] }); }
        catch (error) { if (context.cancelled) return { code: -1, files: [] }; throw error; }
      });
    }, { id, group }).promise;
  });
  if (tasks.length === 1) return tasks[0];
  const results = await Promise.allSettled(tasks);
  const files = results.flatMap((result) => result.status === 'fulfilled' ? result.value.files || [] : []);
  const failures = results.filter((result) => result.status === 'rejected' || result.value.code !== 0 || result.value.partial);
  const error = failures.map((result) => result.status === 'rejected' ? result.reason.message : result.value.error).filter(Boolean).join('\n');
  const degraded = results.some((result) => result.status === 'fulfilled' && result.value.degraded);
  const cancelledCount = failures.filter((result) => result.status === 'fulfilled' && result.value.code === -1).length;
  const failedCount = failures.length - cancelledCount;
  const code = cancelledCount === urls.length ? -1 : files.length && !degraded ? 0 : 1;
  return { code, files, error, degraded, partial: failures.length > 0 && files.length > 0,
    failedCount, cancelledCount, total: urls.length };
});
ipcMain.handle('cancel-job', (_e, id) => downloadQueue.cancel(String(id)));

// yt-dlp.exe มี process ลูก ต้องฆ่าทั้งต้นไม้
async function killProc() {
  downloadQueue.cancelAll();
  speechService?.cancel();
  await Promise.all([...procs].map((child) =>
    WIN ? runs('taskkill', ['/pid', String(child.pid), '/T', '/F']) : child.kill()));
}

ipcMain.handle('cancel', () => downloadQueue.cancelAll());
