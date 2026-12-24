const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, ipcMain } = require('electron');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'frameport-ui-'));
app.setPath('userData', root);
const tools = path.join(process.env.APPDATA, 'FramePort', 'bin');
fs.mkdirSync(path.join(root, 'bin'));
fs.copyFileSync(path.join(tools, 'yt-dlp.exe'), path.join(root, 'bin', 'yt-dlp.exe'));
process.env.PATH = `${tools}${path.delimiter}${process.env.PATH}`;
const errors = [];
const timeout = setTimeout(() => { console.error('Workspace UI timed out'); app.exit(1); }, 25000);
const screenshots = path.join(os.tmpdir(), 'frameport-ui-preview');
fs.mkdirSync(screenshots, { recursive: true });

app.on('browser-window-created', (_event, win) => {
  win.show = () => {};
  win.webContents.setBackgroundThrottling(false);
  win.setSkipTaskbar(true);
  win.setOpacity(0);
  win.showInactive();
  win.webContents.on('console-message', (details) => {
    if (details.level === 'error') errors.push(details.message);
  });
  win.webContents.once('did-finish-load', async () => {
    try {
      await new Promise((resolve) => setTimeout(resolve, 600));
      const check = (script) => win.webContents.executeJavaScript(`(() => { ${script} })()`);
      const initial = await check(`return { api: !!api.inspectLink, history: !!api.history, workspace: typeof workspace, overflow: document.documentElement.scrollWidth > innerWidth };`);
      assert.deepEqual(initial, { api: true, history: true, workspace: 'object', overflow: false });
      for (const kind of ['video', 'audio', 'text']) {
        const state = await check(`document.querySelector('#k-${kind}').click(); return {
          video: !$('videoOpts').classList.contains('hidden'), audio: !$('audioOpts').classList.contains('hidden'),
          text: !$('textOpts').classList.contains('hidden'), section: !$('sectionOptions').classList.contains('hidden') };`);
        assert.equal(state.video, kind === 'video');
        assert.equal(state.audio, kind === 'audio');
        assert.equal(state.text, kind === 'text');
        assert.equal(state.section, kind !== 'text');
      }
      assert.equal(await check(`return getComputedStyle($('folderBox')).display !== 'none' &&
        $('main').getBoundingClientRect().width > innerWidth * 0.8 && $('library').classList.contains('hidden');`), true);
      await check(`$('historyBtn').click();`);
      assert.equal(await check(`return $('historyBtn').getAttribute('aria-expanded');`), 'true');
      assert.equal(await check(`$('viewBtn').click(); return $('historyList').classList.contains('grid');`), true);
      assert.equal(await check(`$('detailsBtn').click(); return getComputedStyle($('log')).display !== 'none';`), true);
      await check(`$('detailsBtn').click(); $('k-video').click(); $('sectionOptions').open = true; $('startRange').value = '5'; $('startRange').dispatchEvent(new Event('input'));`);
      assert.equal(await check(`return $('trimStart').value;`), '0:05');
      assert.equal(await check(`return $('trimEnabled').checked;`), true);
      assert.equal(await check(`$('startRange').value = '5.2'; $('startRange').dispatchEvent(new Event('input'));
        return $('trimStart').value;`), '0:05.2');
      assert.equal(await check(`$('startRange').value = $('startRange').max; $('startRange').dispatchEvent(new Event('input'));
        return Number($('startRange').value) < Number($('endRange').value);`), true);
      await check(`$('trimEnabled').checked = false; $('sectionOptions').open = false; lang = 'en'; languageWasChosen = true; applyLanguage();`);
      assert.equal(await check(`return $('historyBtn').querySelector('[data-i18n]').textContent;`), 'Download history');
      for (const theme of ['light', 'dark']) {
        await check(`theme = '${theme}'; applyTheme();`);
        await new Promise((resolve) => setTimeout(resolve, 150));
        assert.equal(await check('return document.documentElement.dataset.theme;'), theme);
        assert.equal(await check('return getComputedStyle(document.body).color;'), theme === 'dark' ? 'rgb(244, 239, 233)' : 'rgb(28, 25, 23)');
        fs.writeFileSync(path.join(screenshots, `frameport-${theme}.png`), (await win.webContents.capturePage()).toPNG());
      }
      for (const size of [[800, 750], [600, 750], [1120, 820]]) {
        win.setSize(...size);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(await check(`return document.documentElement.scrollWidth > innerWidth;`), false, `Overflow at ${size}`);
      }
      assert.equal(await check(`$('url').focus(); return document.activeElement.id;`), 'url');
      assert.equal(await check(`$('q-2160').click(); return picked('vq');`), '2160');
      assert.equal(await check(`$('out-prores').click(); return picked('out');`), 'prores');
      assert.equal(await check(`return $('encoderOptions').classList.contains('hidden');`), true);
      await check(`$('out-h264').click(); $('historyBtn').click();`);
      assert.equal(await check(`return $('encoderOptions').classList.contains('hidden');`), false);
      assert.equal(await check(`return $('goBtn').disabled;`), true);
      let attempts = 0;
      ipcMain.removeHandler('download');
      ipcMain.handle('download', () => {
        attempts++;
        return { code: 1, files: [], error: 'Giving up after 10 retries: connection timed out' };
      });
      await win.webContents.executeJavaScript('refresh()');
      await check(`setUrl('https://example.com/video'); return $('goBtn').onclick();`);
      assert.equal(await check(`return $('resultDetail').textContent;`), 'The server took too long to respond. Check your connection and try again.');
      assert.equal(await check(`return $('retryBtn').classList.contains('hidden');`), false);
      assert.equal(await check(`return $('goBtn').disabled;`), false);
      await check(`return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Retry did not finish')), 3000);
        document.addEventListener('frameport-running', function onRunning({ detail }) {
          if (detail.running) return;
          document.removeEventListener('frameport-running', onRunning);
          clearTimeout(timeout);
          resolve();
        });
        $('retryBtn').click();
      });`);
      assert.equal(attempts, 2, 'Retry should start the same download again');
      const queueUrls = Array.from({ length: 150 }, (_, index) => 'https://example.com/job-' + index);
      await check(`setUrl(${JSON.stringify(queueUrls.join('\n'))}); setRunning(true);
        window.queueMutations = 0;
        window.queueObserver = new MutationObserver((records) => {
          const active = $('activeQueue').firstElementChild;
          window.queueMutations += records.filter(({ target }) => target !== active && !active.contains(target)).length;
        });
        window.queueObserver.observe($('activeQueue'), { subtree: true, childList: true });
      `);
      for (let step = 1; step <= 40; step++) {
        win.webContents.send('progress', { url: queueUrls[0], label: 'Downloading', pct: step });
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      const queueResult = await check(`window.queueObserver.disconnect();
        const progress = $('activeQueue').firstElementChild.querySelector('.fill').style.getPropertyValue('--progress');
        return { mutations: window.queueMutations, progress };
      `);
      assert.equal(queueResult.mutations, 0, 'Progress must leave the other 149 rows alone');
      assert.equal(queueResult.progress, '0.4', 'Latest progress must appear after a burst of events');
      assert.equal(await check(`return getComputedStyle($('goBtn'), '::before').animationName;`), 'working-spin');
      win.webContents.debugger.attach('1.3');
      try {
        await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
        assert.equal(await check(`return getComputedStyle($('goBtn'), '::before').animationName;`), 'none');
        assert.equal(await check(`return getComputedStyle($('fill')).transitionProperty;`), 'none');
      } finally {
        win.webContents.debugger.detach();
      }
      await check('setRunning(false);');
      await check(`setUrl('https://example.com/other');`);
      assert.equal(await check(`return $('retryBtn').classList.contains('hidden');`), true);
      win.webContents.setZoomFactor(1.25);
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(await check('return document.documentElement.scrollWidth > innerWidth;'), false);
      win.webContents.setZoomFactor(1);
      win.setSize(860, 680);
      await win.webContents.executeJavaScript('refresh()');
      await check(`lang = 'th'; theme = 'dark'; applyLanguage(); resetJobs(); $('k-audio').click(); $('a-wav').click(); setUrl('https://www.youtube.com/watch?v=9zTKPxXsgKk');`);
      await check('document.activeElement.blur();');
      await new Promise((resolve) => setTimeout(resolve, 150));
      fs.writeFileSync(path.join(screenshots, 'frameport-preview.png'), (await win.webContents.capturePage()).toPNG());
      assert.deepEqual(errors, []);
      console.log('Workspace: output modes, history view, timeline, language, themes, keyboard focus and responsive layout passed');
      console.log(`Screenshots: ${screenshots}`);
      clearTimeout(timeout);
      app.exit(0);
    } catch (error) {
      console.error(error.stack);
      console.error(JSON.stringify(errors));
      clearTimeout(timeout);
      app.exit(1);
    }
  });
});

require('./main');
app.setVersion(require('./package.json').version);
