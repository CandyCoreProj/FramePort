'use strict';

const { core: { invoke }, event: { listen } } = window.__TAURI__;
const listeners = new Map();
const events = ['progress', 'log', 'queue-changed', 'history-changed', 'install-progress', 'speech-progress', 'app-update'];
const ready = Promise.all(events.map((name) => {
  const callbacks = [];
  listeners.set(name, callbacks);
  return listen(name, ({ payload }) => callbacks.forEach((callback) => callback(payload)));
}));
const command = (action, args = {}) => ready.then(() => invoke('frameport', { action, args }));
const subscribe = (name) => (callback) => listeners.get(name).push(callback);

window.api = {
  platform: /Windows/i.test(navigator.userAgent) ? 'win32' : /Macintosh/i.test(navigator.userAgent) ? 'darwin' : 'linux',
  status: () => command('status'),
  encoders: () => command('encoders'),
  installYtdlp: (language) => command('install-ytdlp', { language }),
  installFfmpeg: (language) => command('install-ffmpeg', { language }),
  updateYtdlp: (language) => command('update-ytdlp', { language }),
  youtubeSignIn: (language) => command('youtube-sign-in', { language }),
  youtubeSignOut: () => command('youtube-sign-out'),
  clipboard: () => command('clipboard'),
  pickFolder: () => command('pick-folder'),
  openFolder: (dir) => command('open-folder', { dir }),
  showFile: (file) => command('show-file', { file }),
  setTheme: (theme) => command('set-theme', { theme }),
  download: (options) => command('download', options),
  inspectLink: (options) => command('inspect-link', options),
  findInstrumental: (options) => command('find-instrumental', options),
  speechStatus: () => command('speech-status'),
  installSpeech: () => command('install-speech'),
  history: () => command('history'),
  forgetHistory: (id) => command('forget-history', { id }),
  onHistoryChanged: subscribe('history-changed'),
  cancel: () => command('cancel'),
  cancelJob: (id) => command('cancel-job', { id }),
  onQueueChanged: subscribe('queue-changed'),
  onProgress: subscribe('progress'),
  onInstallProgress: subscribe('install-progress'),
  onSpeechProgress: subscribe('speech-progress'),
  onLog: subscribe('log'),
  appUpdateState: () => Promise.resolve(null),
  installAppUpdate: () => Promise.resolve('unavailable'),
  onAppUpdate: subscribe('app-update'),
};
