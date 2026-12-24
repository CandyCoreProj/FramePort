const $ = (id) => document.getElementById(id);
const picked = (name) => document.querySelector(`input[name=${name}]:checked`).value;
const store = {
  get: (key) => { try { return localStorage.getItem(key); } catch { return null; } },
  set: (key, value) => { try { localStorage.setItem(key, value); } catch {} },
};

const words = {
  th: {
    appTitle: 'ดาวน์โหลดวิดีโอ', checking: 'กำลังตรวจสอบ…', notInstalled: 'ยังไม่ได้ติดตั้งเครื่องมือ', ready: 'พร้อมใช้งาน', missing: 'ยังไม่มี',
    setupTitle: 'เริ่มใช้งานครั้งแรก', setupDescription: 'ติดตั้งส่วนที่จำเป็นครั้งเดียว แล้วเริ่มดาวน์โหลดได้ทันที',
    setupNote: 'ดาวน์โหลดจาก GitHub ทางการของ yt-dlp',
    ytdlpDescription: 'ตัวดาวน์โหลด · ~18 MB', ffmpegDescription: 'แปลงวิดีโอและเสียง · ~150 MB',
    headline: 'วางลิงก์ แล้วเลือกไฟล์', subhead: 'รองรับ YouTube, TikTok, Facebook, X และอีกหลายเว็บไซต์',
    urlLabel: 'ลิงก์วิดีโอ', urlPlaceholder: 'วางลิงก์ YouTube, TikTok, Facebook… (วางได้หลายลิงก์)', paste: 'วางลิงก์', clear: 'ล้างลิงก์',
    linkCount: '{n} ลิงก์', startMany: 'เริ่มดาวน์โหลด ({n})', someFailed: 'ล้มเหลว {n} รายการ',
    format: 'รูปแบบไฟล์', video: 'วิดีโอ', audioOnly: 'เสียง',
    resolution: 'ความละเอียด', best: 'สูงสุด', available: 'ที่มี', smallFile: 'ไฟล์เล็ก',
    videoHint: 'เลือกต้นทางที่คมชัดที่สุดตามความละเอียด แล้วแปลงตามรูปแบบที่เลือก',
    audioFormat: 'ไฟล์เสียง', smallPlay: 'เปิดได้ทุกที่', lossless: 'ไม่เสียคุณภาพ', uncompressed: 'ไม่บีบอัด',
    outputLabel: 'ไฟล์วิดีโอที่ได้',
    h264Tag: 'พร้อมตัดต่อ', h264Desc: 'เปิดได้ใน Premiere, Resolve, CapCut และทุกเครื่องเล่น',
    hevcTag: 'คุณภาพสูง', hevcDesc: 'คงรายละเอียดภาพ เหมาะกับโปรแกรมรุ่นใหม่',
    originalTitle: 'ต้นฉบับ', originalTag: 'เร็วที่สุด', originalDesc: 'ไม่แปลงไฟล์ คุณภาพต้นฉบับ (AV1/VP9)',
    saveTo: 'บันทึกที่', choose: 'เปลี่ยน', open: 'เปิดโฟลเดอร์',
    encoderLabel: 'ตัวเข้ารหัสวิดีโอ', auto: 'อัตโนมัติ', recommended: 'แนะนำ',
    encoderAutoDesc: 'เลือก GPU ที่เร็วที่สุดในเครื่องให้เอง', autoUsing: 'ใช้ ',
    encoderNvidiaDesc: 'การ์ดจอ NVIDIA GeForce / RTX', encoderIntelDesc: 'กราฟิก Intel ในตัวหรือ Arc',
    encoderAmdDesc: 'กราฟิก AMD ในตัวหรือ Radeon', encoderAppleDesc: 'ชิป Apple Silicon หรือ Mac รุ่น Intel', encoderHybridDesc: 'แบ่งงานระหว่าง CPU และ GPU',
    hybrid: 'CPU ถอดรหัส + GPU เข้ารหัส', hybridBadge: 'ผสม', encoderCpuDesc: 'x264 / x265 ใช้ได้ทุกเครื่อง',
    detected: 'พบในเครื่อง', notDetected: 'ไม่พบ',
    playlist: 'ดาวน์โหลดทั้งเพลย์ลิสต์',
    start: 'เริ่มดาวน์โหลด', cancel: 'ยกเลิก', update: 'อัปเดต yt-dlp', updateTitle: 'อัปเดต yt-dlp เป็นรุ่นล่าสุด',
    install: 'ติดตั้งเครื่องมือ', installRequired: 'ติดตั้ง yt-dlp และ FFmpeg ก่อนดาวน์โหลด',
    manualInstall: 'ติดตั้งเองจากแพ็กเกจ', installing: 'กำลังติดตั้ง…', extracting: 'กำลังแตกไฟล์…',
    installSuccess: 'ติดตั้งเรียบร้อย พร้อมใช้งาน', installFailed: 'ติดตั้งไม่สำเร็จ: ',
    updating: 'กำลังอัปเดต…', updated: 'อัปเดต yt-dlp แล้ว', updateFailed: 'อัปเดตไม่สำเร็จ: ',
    appUpdateReady: 'รีสตาร์ตเพื่ออัปเดต', appUpdateAvailable: 'มีเวอร์ชันใหม่', appUpdateTitle: 'FramePort v{version} พร้อมใช้งาน',
    appUpdateBusy: 'รอให้ดาวน์โหลดเสร็จก่อน แล้วค่อยรีสตาร์ตเพื่ออัปเดต',
    clipboardFailed: 'อ่านคลิปบอร์ดไม่ได้ วางลิงก์ด้วย Ctrl+V',
    urlRequired: 'วางลิงก์วิดีโอก่อน', urlInvalid: 'ลิงก์ต้องขึ้นต้นด้วย http:// หรือ https://',
    downloading: 'กำลังทำงาน…', starting: 'กำลังเริ่ม…', preparing: 'กำลังเตรียมดาวน์โหลด',
    finished: 'เสร็จแล้ว', savedOne: 'บันทึกไฟล์แล้ว', savedMany: 'บันทึกแล้ว {n} ไฟล์', andMore: ' และอีก {n} ไฟล์',
    cancelled: 'ยกเลิกแล้ว', failed: 'ดาวน์โหลดไม่สำเร็จ', failedHint: 'ตรวจลิงก์ หรือลองอัปเดต yt-dlp แล้วลองใหม่',
    remaining: 'เหลือ ', item: 'ไฟล์ ', switchLanguage: 'เปลี่ยนภาษา', folderMissing: 'ไม่พบโฟลเดอร์นี้',
    languageNotice: 'ตั้งภาษาเริ่มต้นจากประเทศ IP โดยประมาณผ่าน ipwho.is ไม่ใช้ GPS',
    toggleTheme: 'สลับธีมสว่าง/มืด', details: 'รายละเอียดการทำงาน', showInFolder: 'แสดงในโฟลเดอร์',
    trustLocal: 'ทำงานในเครื่องคุณ ไม่ต้องสมัครบัญชี', trustTools: 'ใช้ yt-dlp และ FFmpeg โอเพนซอร์ส',
    trustFiles: 'ไฟล์บันทึกตรงลงโฟลเดอร์ที่คุณเลือก',
    botCheck: 'YouTube ขอให้ยืนยันว่าไม่ใช่บอท เข้าสู่ระบบ YouTube ในแอปครั้งเดียว แล้วแอปจะลองดาวน์โหลดใหม่ให้',
    botCheckSignedIn: 'YouTube ยังขอให้ยืนยันว่าไม่ใช่บอท ลองเข้าสู่ระบบ YouTube ใหม่อีกครั้ง',
    youtubeSignIn: 'เข้าสู่ระบบ YouTube', youtubeSignedIn: 'เข้าสู่ระบบ YouTube แล้ว กำลังลองใหม่…',
    youtubeSignInCancelled: 'ยังไม่ได้เข้าสู่ระบบ YouTube',
    youtubeSignOut: 'ออกจากระบบ YouTube', youtubeSignOutTitle: 'ลบคุกกี้ YouTube ที่แอปใช้ดาวน์โหลด',
    youtubeSignedOut: 'ออกจากระบบ YouTube แล้ว',
  },
  en: {
    appTitle: 'Video Downloader', checking: 'Checking tools…', notInstalled: 'Tools not installed', ready: 'Ready', missing: 'Missing',
    setupTitle: 'Set up for first use', setupDescription: 'Install the required tools once, then start downloading.',
    setupNote: 'Downloaded from the official yt-dlp GitHub releases',
    ytdlpDescription: 'Downloader · ~18 MB', ffmpegDescription: 'Video and audio conversion · ~150 MB',
    headline: 'Paste a link and choose a format', subhead: 'Works with YouTube, TikTok, Facebook, X and many more sites',
    urlLabel: 'Video link', urlPlaceholder: 'Paste YouTube, TikTok, Facebook links… (multiple links supported)', paste: 'Paste', clear: 'Clear link',
    linkCount: '{n} links', startMany: 'Download ({n})', someFailed: '{n} failed',
    format: 'Format', video: 'Video', audioOnly: 'Audio',
    resolution: 'Resolution', best: 'Best', available: 'available', smallFile: 'Smaller',
    videoHint: 'Selects the clearest source at your chosen resolution, then converts to your chosen format',
    audioFormat: 'Audio format', smallPlay: 'Plays anywhere', lossless: 'Lossless', uncompressed: 'Uncompressed',
    outputLabel: 'Video output',
    h264Tag: 'Edit-ready', h264Desc: 'Opens in Premiere, Resolve, CapCut and every player',
    hevcTag: 'High quality', hevcDesc: 'Preserves picture detail for modern apps',
    originalTitle: 'Original', originalTag: 'Fastest', originalDesc: 'No conversion, original quality (AV1/VP9)',
    saveTo: 'Save to', choose: 'Change', open: 'Open folder',
    encoderLabel: 'Video encoder', auto: 'Automatic', recommended: 'Recommended',
    encoderAutoDesc: 'Picks the fastest GPU in this PC', autoUsing: 'Using ',
    encoderNvidiaDesc: 'NVIDIA GeForce / RTX graphics', encoderIntelDesc: 'Intel integrated graphics or Arc',
    encoderAmdDesc: 'AMD integrated graphics or Radeon', encoderAppleDesc: 'Apple Silicon or Intel Mac', encoderHybridDesc: 'Split work between the CPU and GPU',
    hybrid: 'CPU decode + GPU encode', hybridBadge: 'Hybrid', encoderCpuDesc: 'x264 / x265, works on any PC',
    detected: 'Detected', notDetected: 'Not found',
    playlist: 'Download entire playlist',
    start: 'Download', cancel: 'Cancel', update: 'Update yt-dlp', updateTitle: 'Update yt-dlp to the latest version',
    install: 'Install tools', installRequired: 'Install yt-dlp and FFmpeg before downloading',
    manualInstall: 'Install from package manager', installing: 'Installing…', extracting: 'Extracting…',
    installSuccess: 'Installation complete', installFailed: 'Installation failed: ',
    updating: 'Updating…', updated: 'yt-dlp updated', updateFailed: 'Update failed: ',
    appUpdateReady: 'Restart to update', appUpdateAvailable: 'New version', appUpdateTitle: 'FramePort v{version} is available',
    appUpdateBusy: 'Wait for the download to finish, then restart to update',
    clipboardFailed: 'Cannot read the clipboard. Paste with Ctrl+V.',
    urlRequired: 'Paste a video link first', urlInvalid: 'Links must start with http:// or https://',
    downloading: 'Working…', starting: 'Starting…', preparing: 'Preparing download',
    finished: 'Complete', savedOne: 'File saved', savedMany: '{n} files saved', andMore: ' and {n} more',
    cancelled: 'Cancelled', failed: 'Download failed', failedHint: 'Check the link, or update yt-dlp and try again.',
    remaining: 'ETA ', item: 'Item ', switchLanguage: 'Switch language', folderMissing: 'This folder no longer exists',
    languageNotice: 'Default language uses your estimated IP country via ipwho.is. No GPS location is requested.',
    toggleTheme: 'Toggle light/dark theme', details: 'Activity details', showInFolder: 'Show in folder',
    trustLocal: 'Runs on your PC, no account needed', trustTools: 'Built on open-source yt-dlp and FFmpeg',
    trustFiles: 'Files save straight to the folder you choose',
    botCheck: 'YouTube wants to confirm you are not a bot. Sign in to YouTube in the app once and the download will retry.',
    botCheckSignedIn: 'YouTube still wants to confirm you are not a bot. Try signing in to YouTube again.',
    youtubeSignIn: 'Sign in to YouTube', youtubeSignedIn: 'Signed in to YouTube. Retrying…',
    youtubeSignInCancelled: 'Not signed in to YouTube',
    youtubeSignOut: 'Sign out of YouTube', youtubeSignOutTitle: 'Remove the YouTube cookies used for downloads',
    youtubeSignedOut: 'Signed out of YouTube',
  },
};

Object.assign(words.th, {
  appTitle: 'ดาวน์โหลดวิดีโอ', headline: 'วางลิงก์ แล้วเลือกไฟล์',
  inspectLink: 'ตรวจลิงก์', inspecting: 'กำลังอ่านลิงก์…', transcript: 'ข้อความ',
  captionLanguage: 'ภาษาคำบรรยาย', captionHint: 'บันทึกคำบรรยายเป็นไฟล์ .txt',
  proresHint: 'สำหรับตัดต่อ ไฟล์ใหญ่', chooseSection: 'เลือกช่วงที่ต้องการ', trimEnabled: 'ดาวน์โหลดเฉพาะช่วง',
  from: 'เริ่ม', to: 'สิ้นสุด', mostReplayed: 'เลือกช่วงที่เล่นซ้ำมากที่สุด',
  trimHint: 'ใช้วินาที หรือ ชม:นาที:วินาที ตรวจลิงก์เพื่อกำหนดช่วงตามความยาวจริง',
  downloads: 'ประวัติดาวน์โหลด', searchDownloads: 'ค้นหาในประวัติ', toggleView: 'สลับมุมมองรายการ/ตาราง', all: 'ทั้งหมด',
  nothingYet: 'ยังไม่มีไฟล์ที่ดาวน์โหลด',
  noMatches: 'ไม่พบรายการที่ตรงกับตัวกรองหรือคำค้น',
  forget: 'ซ่อนจากประวัติ', reuseLink: 'ใช้ลิงก์นี้', fileMissing: 'ไม่พบไฟล์', queued: 'รอคิว',
  historyFailed: 'โหลดประวัติไม่ได้', unknownSize: 'ยังไม่ทราบขนาด', approximateSource: 'ขนาดต้นทางประมาณ', someSizesUnknown: 'ไม่ทราบขนาดอีก {n} ลิงก์',
  searchingInstrumental: 'กำลังค้นหาเพลงบรรเลง…', queueStatus: 'คิวดาวน์โหลด ({done}/{total})',
  retryConnection: 'ลองอีกครั้ง', networkTimeout: 'เซิร์ฟเวอร์ตอบกลับช้าเกินไป ตรวจการเชื่อมต่อแล้วลองอีกครั้ง',
  youtubeReload: 'YouTube ขอให้โหลดข้อมูลวิดีโอใหม่ ลองอีกครั้งหรืออัปเดต yt-dlp',
  conversionFailed: 'บันทึกไฟล์แล้ว แต่แปลงไฟล์ไม่สำเร็จ',
  cancelledWithFiles: 'ยกเลิกแล้ว · บันทึกไว้ {n} ไฟล์',
  someCancelled: 'ยกเลิก {n} ลิงก์', partialDownload: 'ดาวน์โหลดได้บางส่วน',
  sectionInvalid: 'ช่วงเวลาไม่ถูกต้อง: สิ้นสุดต้องมากกว่าเริ่ม ใช้วินาที หรือ ชม:นาที:วินาที',
  findInstrumental: 'ค้นหาเวอร์ชันบรรเลง', instrumentalHint: 'ค้นหาจากเพลงบรรเลงที่มีอยู่บน YouTube',
  useInstrumental: 'ใช้เวอร์ชันนี้', noInstrumental: 'ไม่พบเวอร์ชันบรรเลงที่ตรงกัน',
  installSpeech: 'ติดตั้งระบบถอดเสียง (ต้องมี Python)', speechHint: 'ถ้าไม่มีคำบรรยาย ใช้ Whisper ในเครื่อง โหลดโมเดลเมื่อถอดเสียงครั้งแรก',
  speechReady: 'พร้อมถอดเสียงด้วย Whisper ในเครื่อง', fileOptions: 'ข้อมูลที่แนบในไฟล์',
  embedMetadata: 'ชื่อ ศิลปิน และวันที่', embedThumbnail: 'ภาพปก', embedSubtitles: 'คำบรรยายในวิดีโอ (ไทย/อังกฤษ)',
  concurrentDownloads: 'งานพร้อมกัน',
  proresCoverHint: 'ProRes เก็บภาพปกเป็นไฟล์ .cover.jpg/.png คู่กับวิดีโอ',
});
Object.assign(words.en, {
  appTitle: 'Video Downloader', headline: 'Paste a link and choose a format',
  inspectLink: 'Inspect link', inspecting: 'Reading links…', transcript: 'Text',
  captionLanguage: 'Caption language', captionHint: 'Save captions as a .txt file.',
  proresHint: 'For editing, larger files', chooseSection: 'Choose a section', trimEnabled: 'Download a section only',
  from: 'From', to: 'To', mostReplayed: 'Jump to the most replayed part',
  trimHint: 'Use seconds or HH:MM:SS. Read the link to set the timeline to its full duration.',
  downloads: 'Download history', searchDownloads: 'Search history', toggleView: 'Switch list/grid view', all: 'All',
  nothingYet: 'Nothing downloaded yet',
  noMatches: 'No matching downloads',
  forget: 'Hide from history', reuseLink: 'Use link', fileMissing: 'File missing', queued: 'Queued',
  historyFailed: 'Could not load history', unknownSize: 'Size unavailable', approximateSource: 'Estimated source size', someSizesUnknown: 'Size unknown for {n} more links',
  searchingInstrumental: 'Finding an instrumental…', queueStatus: 'Download queue ({done}/{total})',
  retryConnection: 'Retry', networkTimeout: 'The server took too long to respond. Check your connection and try again.',
  youtubeReload: 'YouTube asked to reload the video information. Retry or update yt-dlp.',
  conversionFailed: 'Files saved, but some could not be converted',
  cancelledWithFiles: 'Cancelled · {n} files saved',
  someCancelled: '{n} cancelled', partialDownload: 'Partially downloaded',
  sectionInvalid: 'Invalid section: end must be after start. Use seconds or HH:MM:SS.',
  findInstrumental: 'Find an instrumental', instrumentalHint: 'Searches existing instrumental versions on YouTube.',
  useInstrumental: 'Use this version', noInstrumental: 'No matching instrumental was found',
  installSpeech: 'Install speech-to-text (requires Python)', speechHint: 'When captions are missing, transcribe locally with Whisper. The model downloads on first use.',
  speechReady: 'Local Whisper speech-to-text is ready', fileOptions: 'Include in the file',
  embedMetadata: 'Title, artist and date', embedThumbnail: 'Cover art', embedSubtitles: 'Video subtitles (Thai/English)',
  concurrentDownloads: 'Downloads at once',
  proresCoverHint: 'ProRes saves cover art as a .cover.jpg/.png file beside the video.',
});

const savedLanguage = store.get('language');
let languageWasChosen = savedLanguage === 'th' || savedLanguage === 'en';
let lang = languageWasChosen ? savedLanguage : window.framePortLanguage.fallback();
let theme = store.get('theme') || 'dark';
let folder = store.get('folder');
let toolStatus = {};
let detected = null;
let lastFiles = [];
let running = false;
let updatingYtdlp = false;

const tr = (key, vars = {}) =>
  (words[lang][key] ?? words.th[key] ?? key).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
const cleanError = (error) => String(error?.message || error)
  .replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// ---------- theme + language ----------

function applyTheme() {
  document.documentElement.dataset.theme = theme;
  $('themeBtn').setAttribute('aria-pressed', String(theme === 'dark'));
  $('themeBtn').setAttribute('aria-label', tr('toggleTheme'));
  $('themeBtn').title = tr('toggleTheme');
  api.setTheme(theme).catch(() => {});
}

function applyLanguage() {
  document.documentElement.lang = lang;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = tr(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = tr(el.dataset.i18nPlaceholder);
  for (const el of document.querySelectorAll('[data-i18n-title]')) el.title = tr(el.dataset.i18nTitle);
  for (const el of document.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', tr(el.dataset.i18nAria));
  $('langBtn').textContent = lang === 'th' ? 'EN' : 'ไทย';
  $('langBtn').setAttribute('aria-label', tr('switchLanguage'));
  if (running) $('goText').textContent = tr('downloading');
  applyTheme();
  renderAppUpdate();
  renderDetected();
  syncEncoderMenu();
  renderStatus();
  document.dispatchEvent(new CustomEvent('frameport-language'));
}

$('langBtn').onclick = () => {
  lang = lang === 'th' ? 'en' : 'th';
  languageWasChosen = true;
  store.set('language', lang);
  applyLanguage();
};

$('themeBtn').onclick = () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  store.set('theme', theme);
  applyTheme();
};

// ---------- encoder menu ----------

// macOS มีแค่ VideoToolbox ส่วน Windows/Linux ไม่มี VideoToolbox จึงซ่อนตัวเลือกที่ใช้ไม่ได้
const encoderHidden = api.platform === 'darwin' ? ['nvenc', 'qsv', 'amf', 'hybrid'] : ['vt'];
for (const value of encoderHidden) {
  document.querySelector(`.encoder-option[data-value="${value}"]`).remove();
  document.querySelector(`#encoder option[value="${value}"]`).remove();
}
const encoderOptions = [...document.querySelectorAll('.encoder-option')];
const encoderNames = { nvenc: 'NVIDIA NVENC', qsv: 'Intel Quick Sync', amf: 'AMD AMF', vt: 'Apple VideoToolbox' };

function renderDetected() {
  for (const badge of document.querySelectorAll('[data-detect]')) {
    if (!detected) continue;
    const found = !!detected[badge.dataset.detect];
    badge.textContent = tr(found ? 'detected' : 'notDetected');
    badge.classList.toggle('found', found);
  }
}

function syncEncoderMenu() {
  const selected = encoderOptions.find((option) => option.dataset.value === $('encoder').value) || encoderOptions[0];
  $('encoderValue').textContent = selected.querySelector('.encoder-option-title').textContent;
  let description = selected.querySelector('.encoder-option-description').textContent;
  if (selected.dataset.value === 'auto' && detected) {
    const best = ['nvenc', 'qsv', 'amf', 'vt'].find((id) => detected[id]);
    description = tr('autoUsing') + (best ? encoderNames[best] : 'CPU');
  }
  $('encoderDescription').textContent = description;
  for (const option of encoderOptions) option.setAttribute('aria-selected', String(option === selected));
}

function closeEncoderMenu(returnFocus = false) {
  $('encoderMenu').classList.add('hidden');
  $('encoderRow').classList.remove('open');
  $('encoderTrigger').setAttribute('aria-expanded', 'false');
  if (returnFocus) $('encoderTrigger').focus();
}

function openEncoderMenu() {
  $('encoderMenu').classList.remove('hidden');
  $('encoderRow').classList.add('open');
  $('encoderTrigger').setAttribute('aria-expanded', 'true');
  (encoderOptions.find((option) => option.dataset.value === $('encoder').value) || encoderOptions[0]).focus();
}

function chooseEncoder(option) {
  $('encoder').value = option.dataset.value;
  store.set('encoder', option.dataset.value);
  syncEncoderMenu();
  closeEncoderMenu(true);
}

$('encoderTrigger').addEventListener('click', () => {
  if ($('encoderMenu').classList.contains('hidden')) openEncoderMenu();
  else closeEncoderMenu();
});

$('encoderTrigger').addEventListener('keydown', (event) => {
  if (!['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) return;
  event.preventDefault();
  openEncoderMenu();
});

for (const option of encoderOptions) {
  option.addEventListener('click', () => chooseEncoder(option));
  option.addEventListener('keydown', (event) => {
    const index = encoderOptions.indexOf(option);
    if (event.key === 'Escape') {
      event.preventDefault();
      closeEncoderMenu(true);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      chooseEncoder(option);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? encoderOptions.length - 1 :
        Math.max(0, Math.min(encoderOptions.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      encoderOptions[next].focus();
    } else if (event.key === 'Tab') {
      closeEncoderMenu(true);
    }
  });
}

document.addEventListener('pointerdown', (event) => {
  if (!$('encoderRow').contains(event.target)) closeEncoderMenu();
});

// ---------- app update ----------

let appUpdate = null;

function renderAppUpdate() {
  const show = appUpdate?.state === 'ready' || appUpdate?.state === 'available';
  $('appUpdateBtn').classList.toggle('hidden', !show);
  if (!show) return;
  $('appUpdateBtn').textContent = tr(appUpdate.state === 'ready' ? 'appUpdateReady' : 'appUpdateAvailable');
  $('appUpdateBtn').title = tr('appUpdateTitle', { version: appUpdate.version });
}

api.onAppUpdate((update) => { appUpdate = update; renderAppUpdate(); });
api.appUpdateState().then((update) => { appUpdate = update; renderAppUpdate(); }).catch(() => {});

$('appUpdateBtn').onclick = () => {
  if (running && appUpdate?.state === 'ready') return toast(tr('appUpdateBusy'));
  api.installAppUpdate().catch(() => {});
};

// ---------- feedback ----------

function toast(message) {
  $('toast').textContent = message;
  $('toast').classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('toast').classList.remove('show'), 2800);
}

function writeText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function setBarProgress(element, percent = 0) {
  const progress = String(Math.max(0, Math.min(100, percent)) / 100);
  if (element.style.getPropertyValue('--progress') !== progress) {
    element.style.setProperty('--progress', progress);
  }
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function reveal(element) {
  element.scrollIntoView({ block: 'nearest', behavior: reducedMotion.matches ? 'instant' : 'smooth' });
}

const pendingLogs = [];
const logLimit = 300;
let logFrame = 0;
function scheduleLogPaint() {
  if (logFrame || !pendingLogs.length || $('log').classList.contains('hidden')) return;
  logFrame = requestAnimationFrame(() => {
    logFrame = 0;
    const el = $('log');
    if (el.classList.contains('hidden')) return;
    const follow = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
    const fragment = document.createDocumentFragment();
    for (const [text, type] of pendingLogs.splice(0)) {
      const row = document.createElement('div');
      row.className = type || (/ERROR|error:/i.test(text) ? 'err' : '');
      row.textContent = text;
      fragment.appendChild(row);
    }
    el.appendChild(fragment);
    while (el.childElementCount > logLimit) el.firstElementChild.remove();
    if (follow) el.scrollTop = el.scrollHeight;
  });
}

function log(line, cls) {
  pendingLogs.push([line, cls]);
  if (pendingLogs.length > logLimit) pendingLogs.shift();
  scheduleLogPaint();
}
api.onLog((line) => log(line));

// ---------- tools ----------

function setTool(id, ok, message) {
  const tool = $(id);
  tool.classList.toggle('done', ok);
  tool.querySelector('.tool-state').textContent = message ?? (ok ? '✓ ' + tr('ready') : tr('missing'));
}

function renderStatus() {
  const ready = !!(toolStatus.version && toolStatus.ffmpeg);
  const checked = 'version' in toolStatus;
  $('dot').className = 'dot ' + (!checked ? '' : ready ? 'ok' : 'err');
  $('ver').textContent = !checked ? tr('checking') : toolStatus.version
    ? `${ready ? tr('ready') : tr('missing') + ' FFmpeg'} · yt-dlp ${toolStatus.version}`
    : tr('notInstalled');
  if (toolStatus.appVersion) $('appVersion').textContent = 'v' + toolStatus.appVersion;
  $('updateBtn').classList.toggle('hidden', !toolStatus.version);
  $('updateBtn').disabled = running || updatingYtdlp;
  $('updateBtn').title = running
    ? (lang === 'th' ? 'รอให้ดาวน์โหลดเสร็จก่อนอัปเดต yt-dlp' : 'Wait for downloads to finish before updating yt-dlp')
    : tr('updateTitle');
  $('youtubeOutBtn').classList.toggle('hidden', !toolStatus.youtubeSignedIn);
  $('youtubeOutBtn').disabled = running;
  $('setup').classList.toggle('hidden', !checked || ready);
  $('main').classList.remove('hidden');
  $('goBtn').disabled = !ready || running;
  $('goBtn').title = ready ? '' : tr('installRequired');
  setTool('t-ytdlp', !!toolStatus.version);
  setTool('t-ffmpeg', !!toolStatus.ffmpeg,
    !toolStatus.ffmpeg && toolStatus.canInstallFfmpeg === false ? tr('manualInstall') : undefined);
  updateUrlState();
  document.dispatchEvent(new Event('frameport-status'));
}

function setFolder(value) {
  folder = value;
  $('folder').textContent = value;
  $('folder').title = value;
}

async function refresh() {
  toolStatus = await api.status();
  if (!folder) setFolder(toolStatus.downloads);
  renderStatus();
  refreshEncoderOptions();
}

let encoderDetectionPending = false;
async function refreshEncoderOptions() {
  if (!$('encoderOptions').open || !toolStatus.ffmpeg || detected || encoderDetectionPending) return;
  encoderDetectionPending = true;
  try {
    detected = await api.encoders();
    renderDetected();
    syncEncoderMenu();
  } catch { /* Opening these options later can retry detection. */ }
  finally { encoderDetectionPending = false; }
}
$('encoderOptions').addEventListener('toggle', refreshEncoderOptions);

api.onInstallProgress(({ tag, pct, extracting }) => {
  const tool = $('t-' + tag);
  setBarProgress(tool.querySelector('.fill'), pct);
  tool.querySelector('.tool-state').textContent = extracting ? tr('extracting') : pct.toFixed(0) + '%';
});

async function install(tag, fn) {
  const tool = $('t-' + tag);
  tool.classList.add('busy', 'running');
  try {
    await fn();
  } finally {
    tool.classList.remove('busy', 'running');
  }
}

$('installBtn').onclick = async () => {
  const button = $('installBtn');
  const label = button.querySelector('span');
  const taskLanguage = lang;
  button.disabled = true;
  label.textContent = tr('installing');
  try {
    if (!toolStatus.version) await install('ytdlp', () => api.installYtdlp(taskLanguage));
    if (!toolStatus.ffmpeg) await install('ffmpeg', () => api.installFfmpeg(taskLanguage));
    toast(tr('installSuccess'));
  } catch (error) {
    toast(tr('installFailed') + cleanError(error));
  } finally {
    await refresh().catch(() => {});
    button.disabled = false;
    label.textContent = tr('install');
  }
};

$('updateBtn').onclick = async () => {
  if (running || updatingYtdlp) return;
  const button = $('updateBtn');
  const label = button.querySelector('.label-text');
  updatingYtdlp = true;
  renderStatus();
  button.classList.add('spin');
  label.textContent = tr('updating');
  try {
    const message = await api.updateYtdlp(lang);
    if (message) log(message);
    await refresh();
    toast(tr('updated'));
  } catch (error) {
    toast(tr('updateFailed') + cleanError(error));
  } finally {
    updatingYtdlp = false;
    renderStatus();
    button.classList.remove('spin');
    label.textContent = tr('update');
  }
};

// ---------- options (remembered between sessions) ----------

function syncKind() {
  const audio = picked('kind') === 'audio';
  const text = picked('kind') === 'text';
  $('videoOpts').classList.toggle('hidden', audio || text);
  $('audioOpts').classList.toggle('hidden', !audio);
  $('textOpts').classList.toggle('hidden', !text);
  $('outputOpts').classList.toggle('hidden', audio || text);
  $('fileOptions').classList.toggle('hidden', text);
  $('embedSubtitles').closest('label').classList.toggle('hidden', audio || text);
  $('encoderOptions').classList.toggle('hidden', audio || text || ['original', 'prores'].includes(picked('out')));
  $('sectionOptions').classList.toggle('hidden', text);
  $('proresCoverHint').classList.toggle('hidden', audio || text || picked('out') !== 'prores' || !$('embedThumbnail').checked);
  document.dispatchEvent(new CustomEvent('frameport-kind'));
}

for (const name of ['kind', 'vq', 'aq', 'out']) {
  const saved = store.get('opt-' + name);
  const input = saved && document.querySelector(`input[name=${name}][value="${CSS.escape(saved)}"]`);
  if (input) input.checked = true;
  document.querySelectorAll(`input[name=${name}]`).forEach((radio) => radio.addEventListener('change', () => {
    store.set('opt-' + name, radio.value);
    syncKind();
  }));
}
const savedEncoder = store.get('encoder');
if (encoderOptions.some((option) => option.dataset.value === savedEncoder)) $('encoder').value = savedEncoder;
$('playlist').checked = store.get('playlist') === '1';
$('playlist').addEventListener('change', () => store.set('playlist', $('playlist').checked ? '1' : '0'));
$('embedThumbnail').addEventListener('change', syncKind);
syncKind();

// ---------- link field ----------

function parseUrls(text) {
  if (!text) return [];
  const matches = String(text).match(/https?:\/\/[^\s"'<>]+/gi) || [];
  const cleaned = matches
    .map((u) => u.replace(/[.,;:)\]]+$/, ''))
    .filter((u) => /^https?:\/\/\S+$/i.test(u));
  return [...new Set(cleaned)];
}

let urlResizeFrame = 0;
function scheduleUrlResize() {
  if (!urlResizeFrame) urlResizeFrame = requestAnimationFrame(autoResizeUrl);
}

function autoResizeUrl() {
  urlResizeFrame = 0;
  const el = $('url');
  if (!el) return;
  el.style.height = 'auto';
  const newHeight = Math.min(140, Math.max(42, el.scrollHeight + el.offsetHeight - el.clientHeight));
  el.style.height = `${newHeight}px`;
  el.classList.toggle('multiline', newHeight > 50 || el.value.includes('\n'));
}

function updateUrlState() {
  scheduleUrlResize();
  const val = $('url').value;
  $('clearBtn').classList.toggle('hidden', !val.trim());
  const urls = parseUrls(val);
  const countEl = $('urlCount');
  if (countEl) {
    if (urls.length > 1) {
      countEl.textContent = tr('linkCount', { n: urls.length });
      countEl.classList.remove('hidden');
    } else {
      countEl.classList.add('hidden');
    }
  }
  $('concurrency').closest('label').classList.toggle('hidden', urls.length < 2);
  $('goBtn').disabled = running || updatingYtdlp || !toolStatus.version || !toolStatus.ffmpeg || urls.length === 0;
  if (!running) {
    $('goText').textContent = urls.length > 1 ? tr('startMany', { n: urls.length }) : tr('start');
  }
}

function setUrl(value) {
  if (running) return;
  $('url').value = value.trim();
  $('url').dispatchEvent(new Event('input', { bubbles: true }));
  showUrlError('');
}

function showUrlError(message) {
  $('urlError').textContent = message;
  $('urlError').classList.toggle('hidden', !message);
  $('urlField').classList.toggle('invalid', Boolean(message));
  $('url').setAttribute('aria-invalid', String(Boolean(message)));
}

$('url').addEventListener('input', () => {
  showUrlError('');
  $('retryBtn').classList.add('hidden');
  $('youtubeInBtn').classList.add('hidden');
  updateUrlState();
});
window.addEventListener('resize', scheduleUrlResize);
$('url').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.isComposing) {
    if (event.ctrlKey || event.metaKey || (!event.shiftKey && !$('url').value.includes('\n'))) {
      event.preventDefault();
      if (!$('goBtn').disabled) $('goBtn').click();
    }
  }
});
$('clearBtn').onclick = () => { setUrl(''); $('url').focus(); };

$('pasteBtn').onclick = async () => {
  try {
    const text = await (api.clipboard ? api.clipboard() : navigator.clipboard.readText());
    setUrl(text);
    $('url').focus();
  } catch {
    toast(tr('clipboardFailed'));
  }
};

// วางลิงก์ได้จากทุกที่ในหน้าต่าง และลากลิงก์มาวางได้
document.addEventListener('paste', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  const text = event.clipboardData?.getData('text') || '';
  if (!text.trim()) return;
  event.preventDefault();
  setUrl(text);
  $('url').focus();
});
document.addEventListener('dragover', (event) => {
  event.preventDefault();
  document.body.classList.add('dragging');
});
document.addEventListener('dragleave', (event) => {
  if (!event.relatedTarget) document.body.classList.remove('dragging');
});
document.addEventListener('drop', (event) => {
  event.preventDefault();
  document.body.classList.remove('dragging');
  const text = event.dataTransfer?.getData('text/uri-list') || event.dataTransfer?.getData('text') || '';
  if (text.trim()) {
    const urls = parseUrls(text);
    if (urls.length > 0) setUrl(urls.join('\n'));
    else setUrl(text);
  }
});

$('pickBtn').onclick = async () => {
  const selected = await api.pickFolder();
  if (!selected) return;
  setFolder(selected);
  store.set('folder', selected);
};

$('openBtn').onclick = async () => {
  if (await api.openFolder(folder) === 'not-found') toast(tr('folderMissing'));
};

// ---------- progress ----------

let slowProgressTimer;

function resetJobs() {
  $('phase').textContent = '';
  setBarProgress($('fill'), 0);
  $('pct').textContent = '0%';
  $('speed').textContent = '';
  $('eta').textContent = '';
  $('downloaded').textContent = '';
  $('transferWait').textContent = '';
  $('progress').classList.add('hidden');
  $('progress').classList.remove('show');
  $('result').classList.add('hidden');
}

function downloadAmount({ downloadedBytes, totalBytes, totalEstimated }) {
  if (!Number.isFinite(downloadedBytes) || downloadedBytes < 0) return '';
  const total = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0;
  const useMB = Math.max(downloadedBytes, total) >= 1_000_000;
  const divisor = useMB ? 1_000_000 : 1_000;
  const format = (bytes) => new Intl.NumberFormat(document.documentElement.lang, {
    maximumFractionDigits: 1, minimumFractionDigits: useMB ? 1 : 0,
  }).format(bytes / divisor);
  const unit = useMB ? 'MB' : 'KB';
  return total ? `${format(downloadedBytes)} ${unit} / ${totalEstimated ? '≈ ' : ''}${format(total)} ${unit}`
    : `${format(downloadedBytes)} ${unit}`;
}

function setJob(data) {
  const { pct = 0, speed, eta, label, item, name } = data;
  writeText($('phase'), [label, name, item ? tr('item') + item : ''].filter(Boolean).join(' · '));
  setBarProgress($('fill'), pct);
  writeText($('pct'), pct > 0 ? pct.toFixed(1) + '%' : '');
  const known = (value) => value && !/^(Unknown|NA|N\/A)$/i.test(value);
  writeText($('speed'), known(speed) ? speed : '');
  writeText($('eta'), known(eta) ? tr('remaining') + eta : '');
  writeText($('downloaded'), downloadAmount(data));
  clearTimeout(slowProgressTimer);
  writeText($('transferWait'), '');
  if (data.phase === 'connecting' || data.phase === 'transfer') {
    slowProgressTimer = setTimeout(() => {
      writeText($('transferWait'), lang === 'th' ? 'กำลังรอข้อมูลจากเซิร์ฟเวอร์…' : 'Waiting for data from the server…');
    }, 10_000);
  }
}

function finishJobs(ok, cancelled = false) {
  clearTimeout(slowProgressTimer);
  $('transferWait').textContent = '';
  $('phase').textContent = tr(ok ? 'finished' : cancelled ? 'cancelled' : 'failed');
  setBarProgress($('fill'), ok ? 100 : 0);
  $('pct').textContent = ok ? '100%' : '';
  $('downloaded').textContent = $('speed').textContent = $('eta').textContent = '';
}

function showResult(type, title, detail) {
  const result = $('result');
  result.classList.remove('hidden', 'error');
  result.classList.toggle('error', type === 'error');
  $('resultSvg').innerHTML = type === 'error' ? '<path d="M12 7v6M12 16.5v.5"/>' : '<path d="m5 12.5 4.5 4.5L19 7.5"/>';
  $('resultTitle').textContent = title;
  $('resultDetail').textContent = detail;
  $('showBtn').classList.toggle('hidden', !lastFiles.length);
  $('retryBtn').classList.add('hidden');
  $('youtubeInBtn').classList.add('hidden');
  requestAnimationFrame(() => { if (!result.classList.contains('hidden')) reveal(result); });
}

let latestProgress;
let progressFrame = 0;
api.onProgress((data) => {
  if (!running) return;
  latestProgress = data;
  if (progressFrame) return;
  progressFrame = requestAnimationFrame(() => {
    progressFrame = 0;
    if (running) setJob(latestProgress);
  });
});

$('showBtn').onclick = () => api.showFile(lastFiles[lastFiles.length - 1]);

function setRunning(value) {
  running = value;
  if (!value) {
    cancelAnimationFrame(progressFrame);
    progressFrame = 0;
  }
  $('goBtn').classList.toggle('working', value);
  const urls = parseUrls($('url').value);
  $('goText').textContent = tr(value ? 'downloading' : (urls.length > 1 ? 'startMany' : 'start'), { n: urls.length });
  $('cancelBtn').classList.toggle('hidden', !value);
  $('cancelBtn').disabled = false;
  $('url').readOnly = value;
  $('clearBtn').disabled = value;
  $('pasteBtn').disabled = value;
  renderStatus();
  document.dispatchEvent(new CustomEvent('frameport-running', { detail: { running: value, urls } }));
}

function parseSectionTime(value) {
  const text = value.trim();
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(text)) return NaN;
  const parts = text.split(':').map(Number);
  if (parts.slice(1).some((part) => part >= 60)) return NaN;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function showDownloadError(error) {
  const timeout = /timed?\s*out|ETIMEDOUT|TimeoutError/i.test(error);
  const forbidden = /HTTP Error 403/i.test(error);
  const reload = /\[youtube\][^\r\n]*the page needs to be reloaded/i.test(error);
  if (reload) {
    showResult('error', tr('failed'), tr('youtubeReload'));
  } else if (timeout) {
    showResult('error', tr('failed'), tr('networkTimeout'));
  } else {
    showResult('error', tr('failed'), !error ? tr('failedHint') : forbidden ? `${error} — ${tr('failedHint')}` : error);
  }
  $('retryBtn').classList.toggle('hidden', !timeout && !forbidden && !reload);
}

$('retryBtn').onclick = () => $('goBtn').click();

$('goBtn').onclick = async () => {
  if (running || updatingYtdlp) return;
  const raw = $('url').value.trim();
  if (!raw) return showUrlError(tr('urlRequired'));
  const urls = parseUrls(raw);
  if (!urls.length) return showUrlError(tr('urlInvalid'));
  let section;
  if ($('trimEnabled').checked && picked('kind') !== 'text') {
    section = { start: parseSectionTime($('trimStart').value), end: parseSectionTime($('trimEnd').value) };
    if (!Number.isFinite(section.start) || !Number.isFinite(section.end) || section.end <= section.start) return showUrlError(tr('sectionInvalid'));
  }
  showUrlError('');

  const taskLanguage = lang;
  setRunning(true);
  resetJobs();
  lastFiles = [];
  $('progress').classList.remove('hidden');
  $('progress').classList.add('show');
  requestAnimationFrame(() => { if (running) reveal($('progress')); });
  setJob({ label: tr('preparing'), phase: 'connecting' });
  pendingLogs.length = 0;
  $('log').replaceChildren();

  const kind = picked('kind');
  const quality = kind === 'audio' ? picked('aq') : picked('vq');
  try {
    const { code, files, error, partial, failedCount, cancelledCount, degraded } = await api.download({
      urls, url: urls[0], kind, quality, folder, playlist: $('playlist').checked,
      encoder: $('encoder').value, output: picked('out'), language: taskLanguage,
      section, subtitleLanguage: $('subtitleLanguage').value,
      embedMetadata: $('embedMetadata').checked, embedThumbnail: $('embedThumbnail').checked, embedSubtitles: $('embedSubtitles').checked,
      concurrency: Number($('concurrency').value),
    });
    lastFiles = files || [];
    const names = lastFiles.map((file) => file.split(/[\\/]/).pop());
    if (code === -1) {
      finishJobs(false, true);
      showResult('error', names.length ? tr('cancelledWithFiles', { n: names.length }) : tr('cancelled'), names[0] || '');
    } else if (degraded) {
      finishJobs(false);
      showResult('error', tr('conversionFailed'), [names[0], error].filter(Boolean).join(' · '));
    } else if (code === 0 || lastFiles.length > 0) {
      finishJobs(true);
      const more = names.length > 1 ? tr('andMore', { n: names.length - 1 }) : '';
      const titleText = names.length > 1 ? tr('savedMany', { n: names.length }) : tr('savedOne');
      const issues = [];
      if (failedCount) issues.push(tr('someFailed', { n: failedCount }));
      if (cancelledCount) issues.push(tr('someCancelled', { n: cancelledCount }));
      if (partial && !issues.length) issues.push(tr('partialDownload'));
      const notice = issues.length ? ` (${issues.join(' · ')})` : '';
      showResult('ok', titleText + notice, (names[0] || '') + more + (error && partial ? ` — ${error}` : ''));
      log(tr('finished'), 'ok');
    } else {
      finishJobs(false);
      if (/Sign in to confirm|--cookies-from-browser/.test(error)) {
        // IP ถูก YouTube สงสัยว่าเป็นบอท แก้ได้ด้วยการเข้าสู่ระบบ YouTube ให้ yt-dlp ใช้คุกกี้
        showResult('error', tr('failed'), tr(toolStatus.youtubeSignedIn ? 'botCheckSignedIn' : 'botCheck'));
        $('youtubeInBtn').classList.remove('hidden');
      } else {
        // 403 จาก YouTube ส่วนใหญ่แก้ได้ด้วยการอัปเดต yt-dlp จึงบอกวิธีแก้ต่อท้าย
        showDownloadError(error);
      }
    }
  } catch (error) {
    finishJobs(false);
    showDownloadError(cleanError(error));
    log(cleanError(error), 'err');
  } finally {
    setRunning(false);
  }
};

$('youtubeInBtn').onclick = async () => {
  const button = $('youtubeInBtn');
  button.disabled = true;
  try {
    const signedIn = await api.youtubeSignIn(lang);
    if (signedIn === null) return;
    await refresh().catch(() => {});
    if (!signedIn) return toast(tr('youtubeSignInCancelled'));
    toast(tr('youtubeSignedIn'));
    $('goBtn').click();
  } catch (error) {
    toast(cleanError(error));
  } finally {
    button.disabled = false;
  }
};

$('youtubeOutBtn').onclick = async () => {
  try {
    await api.youtubeSignOut(lang);
    toast(tr('youtubeSignedOut'));
  } catch (error) {
    toast(cleanError(error));
  }
  await refresh().catch(() => {});
};

$('cancelBtn').onclick = () => {
  $('cancelBtn').disabled = true;
  api.cancel();
};

// ---------- start ----------

if (folder) setFolder(folder);
applyLanguage();
if (!languageWasChosen) {
  window.framePortLanguage.detect().then((detectedLanguage) => {
    if (languageWasChosen || detectedLanguage === lang) return;
    lang = detectedLanguage;
    applyLanguage();
  }).catch(() => {});
}
refresh().catch((error) => {
  toolStatus = { version: null, ffmpeg: false };
  renderStatus();
  $('ver').textContent = cleanError(error);
});
