const workspace = { history: [], filter: 'all', metadata: null, inspectVersion: 0, jobs: [] };
const formatBytes = (bytes) => {
  if (!Number.isFinite(bytes) || bytes <= 0) return tr('unknownSize');
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return bytes >= 1e3 ? `${(bytes / 1e3).toFixed(1)} KB` : `${bytes} B`;
};
const timeLabel = (seconds) => {
  const value = Math.max(0, Number(seconds) || 0);
  const ticks = Math.round(value * 10);
  const hours = Math.floor(ticks / 36000);
  const minutes = Math.floor(ticks / 600) % 60;
  const remainder = String(Math.floor(ticks / 10) % 60).padStart(2, '0') + (ticks % 10 ? `.${ticks % 10}` : '');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${remainder}` : `${minutes}:${remainder}`;
};

function historyButton(label, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'compact-button';
  button.textContent = label;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await action(); }
    catch (error) { toast(cleanError(error)); }
    finally { button.disabled = false; }
  });
  return button;
}

function renderHistory() {
  const query = $('historySearch').value.trim().toLocaleLowerCase();
  const rows = workspace.history.filter((row) => (workspace.filter === 'all' || row.kind === workspace.filter) &&
    `${row.title} ${row.output} ${row.file}`.toLocaleLowerCase().includes(query));
  $('historyCount').textContent = String(workspace.history.length);
  $('historyCount').classList.toggle('hidden', !workspace.history.length);
  $('libraryEmpty').classList.toggle('hidden', rows.length > 0);
  $('emptyTitle').textContent = tr(workspace.history.length ? 'noMatches' : 'nothingYet');
  const fragment = document.createDocumentFragment();
  for (const row of rows) {
    const article = document.createElement('article');
    article.className = 'history-row';
    const icon = document.createElement('div');
    icon.className = 'file-icon';
    icon.textContent = row.file.split('.').at(-1).toUpperCase();
    const copy = document.createElement('div');
    copy.className = 'history-copy';
    const title = document.createElement('strong');
    title.textContent = row.title;
    title.title = row.file;
    const meta = document.createElement('small');
    meta.textContent = [formatBytes(row.size), new Date(row.date).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-US'),
      row.exists ? '' : tr('fileMissing')].filter(Boolean).join(' · ');
    copy.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    if (row.exists) actions.append(historyButton(tr('showInFolder'), () => api.showFile(row.file)));
    if (row.url) {
      const reuse = historyButton(tr('reuseLink'), () => { setUrl(row.url); $('url').focus(); });
      reuse.disabled = running;
      actions.append(reuse);
    }
    actions.append(historyButton(tr('forget'), async () => {
      await api.forgetHistory(row.id);
      await loadHistory();
    }));
    article.append(icon, copy, actions);
    fragment.append(article);
  }
  $('historyList').replaceChildren(fragment);
}

async function loadHistory() {
  try { workspace.history = await api.history(); renderHistory(); }
  catch (error) { toast(`${tr('historyFailed')}: ${cleanError(error)}`); }
}

const queueJobsByUrl = new Map();
const queueJobsById = new Map();
const dirtyQueueJobs = new Set();
let queueFrame = 0;
let queueSummaryDirty = false;

function createQueueRow(job) {
  const row = document.createElement('div');
  row.className = 'queue-row';
  const title = document.createElement('b');
  const status = document.createElement('small');
  const bar = document.createElement('div');
  bar.className = 'bar';
  const fill = document.createElement('div');
  fill.className = 'fill';
  const cancel = historyButton('', () => api.cancelJob(job.id));
  bar.append(fill);
  row.append(title, status, bar, cancel);
  job.row = { title, status, fill, cancel };
  return row;
}

function paintQueue() {
  queueFrame = 0;
  if (queueSummaryDirty) {
    queueSummaryDirty = false;
    $('queuePanel').classList.toggle('hidden', !workspace.jobs.length);
    writeText($('queueSummary'), tr('queueStatus', {
      done: workspace.jobs.filter((job) => job.done).length,
      total: workspace.jobs.length,
    }));
  }
  for (const job of dirtyQueueJobs) {
    const { title, status, fill, cancel } = job.row;
    writeText(title, job.name || job.url);
    writeText(status, job.state ? tr(job.state) : job.label || tr('queued'));
    setBarProgress(fill, job.pct);
    writeText(cancel, tr('cancel'));
    cancel.classList.toggle('hidden', !job.id || job.done);
  }
  dirtyQueueJobs.clear();
}

function scheduleQueuePaint() {
  if (!queueFrame) queueFrame = requestAnimationFrame(paintQueue);
}

function resetQueue(urls) {
  cancelAnimationFrame(queueFrame);
  queueFrame = 0;
  queueJobsByUrl.clear();
  queueJobsById.clear();
  dirtyQueueJobs.clear();
  workspace.jobs = urls.map((url) => ({ url, pct: 0, done: false, state: 'queued' }));
  const fragment = document.createDocumentFragment();
  for (const job of workspace.jobs) {
    queueJobsByUrl.set(job.url, job);
    dirtyQueueJobs.add(job);
    fragment.append(createQueueRow(job));
  }
  $('activeQueue').replaceChildren(fragment);
  $('queuePanel').open = urls.length > 1;
  queueSummaryDirty = true;
  paintQueue();
}

document.querySelectorAll('[data-filter]').forEach((button) => button.addEventListener('click', () => {
  workspace.filter = button.dataset.filter;
  for (const sibling of document.querySelectorAll('[data-filter]')) {
    const active = sibling === button;
    sibling.classList.toggle('active', active);
    sibling.setAttribute('aria-pressed', String(active));
  }
  renderHistory();
}));
$('historySearch').addEventListener('input', renderHistory);
$('viewBtn').onclick = () => {
  const grid = !$('historyList').classList.contains('grid');
  $('historyList').classList.toggle('grid', grid);
  $('viewBtn').setAttribute('aria-pressed', String(grid));
  store.set('history-grid', grid ? '1' : '0');
};
if (store.get('history-grid') === '1') $('viewBtn').click();
$('historyBtn').onclick = () => {
  const open = !$('library').classList.toggle('hidden');
  $('historyBtn').setAttribute('aria-expanded', String(open));
  if (open) {
    loadHistory();
    reveal($('library'));
  }
};
$('detailsBtn').onclick = () => {
  const open = !$('log').classList.toggle('hidden');
  if (open) scheduleLogPaint();
  $('detailsBtn').setAttribute('aria-expanded', String(open));
};

document.addEventListener('frameport-running', ({ detail }) => {
  resetQueue(detail.running ? detail.urls : []);
  if (!detail.running) loadHistory();
  if (!$('library').classList.contains('hidden')) renderHistory();
  syncLinkActions();
});
api.onProgress((data) => {
  if (!running) return;
  const index = (parseInt(data.item, 10) || 1) - 1;
  const job = queueJobsById.get(data.jobId) || queueJobsByUrl.get(data.url) ||
    (!data.url && !data.jobId ? workspace.jobs[index] : undefined);
  if (!job || job.done) return;
  job.state = null;
  job.name = data.name || job.name;
  job.label = [data.label, downloadAmount(data), data.speed, data.eta]
    .filter((value) => value && !/^(Unknown|NA|N\/A)$/i.test(value)).join(' · ');
  job.pct = data.pct || 0;
  dirtyQueueJobs.add(job);
  scheduleQueuePaint();
});
api.onQueueChanged((jobs) => {
  if (!running) return;
  for (const active of jobs) {
    const job = queueJobsByUrl.get(active.url);
    if (!job || (job.id === active.id && job.queueState === active.state)) continue;
    job.id = active.id;
    job.queueState = active.state;
    queueJobsById.set(active.id, job);
    const done = !['queued', 'running'].includes(active.state);
    queueSummaryDirty ||= job.done !== done;
    job.done = done;
    if (done) {
      job.state = active.state;
      job.pct = active.state === 'finished' ? 100 : 0;
    } else if (active.state === 'queued') {
      job.state = 'queued';
    } else {
      job.state = null;
    }
    dirtyQueueJobs.add(job);
  }
  if (dirtyQueueJobs.size) scheduleQueuePaint();
});
api.onHistoryChanged(() => { if (!running) loadHistory(); });
document.addEventListener('frameport-language', () => {
  renderHistory();
  workspace.jobs.forEach((job) => dirtyQueueJobs.add(job));
  queueSummaryDirty = true;
  scheduleQueuePaint();
});

let inspecting = false;
let searchingInstrumental = false;
let instrumentalCandidate;
function syncLinkActions() {
  const urls = parseUrls($('url').value);
  $('inspectBtn').disabled = running || inspecting || !urls.length || !toolStatus.version;
  $('inspectBtn').textContent = tr(inspecting ? 'inspecting' : 'inspectLink');
  $('instrumentalBtn').disabled = running || searchingInstrumental || urls.length !== 1 || !toolStatus.version;
  $('instrumentalBtn').textContent = tr(searchingInstrumental ? 'searchingInstrumental' : 'findInstrumental');
  $('useInstrumentalBtn').disabled = running;
  for (const id of ['trimEnabled', 'trimStart', 'trimEnd', 'startRange', 'endRange', 'replayBtn']) {
    $(id).disabled = running;
  }
}
let previewSource = $('url').value;
let sourceRevision = 0;
$('url').addEventListener('input', () => {
  if ($('url').value !== previewSource) {
    previewSource = $('url').value;
    sourceRevision++;
    workspace.inspectVersion++;
    workspace.metadata = null;
    $('linkPreview').classList.add('hidden');
    $('replayBtn').classList.add('hidden');
    $('instrumentalResult').classList.add('hidden');
    instrumentalCandidate = null;
    $('trimEnabled').checked = false;
    $('startRange').max = $('endRange').max = '30';
    $('startRange').value = '0';
    $('endRange').value = '30';
    $('trimStart').value = '0:00';
    $('trimEnd').value = '0:30';
  }
  syncLinkActions();
});
for (const radio of document.querySelectorAll('input[name="vq"], input[name="aq"], input[name="kind"]')) {
  radio.addEventListener('change', () => {
    workspace.inspectVersion++;
    $('linkPreview').classList.add('hidden');
  });
}
document.addEventListener('frameport-language', syncLinkActions);
document.addEventListener('frameport-status', syncLinkActions);
syncLinkActions();

$('inspectBtn').onclick = async () => {
  const urls = parseUrls($('url').value);
  if (!urls.length) return showUrlError(tr('urlRequired'));
  const version = ++workspace.inspectVersion;
  const kind = picked('kind');
  const quality = picked('vq');
  inspecting = true;
  syncLinkActions();
  showUrlError('');
  try {
    let total = 0;
    let unknown = 0;
    let first;
    for (const url of urls) {
      const info = await api.inspectLink({ url, quality, kind, language: lang });
      if (version !== workspace.inspectVersion) return;
      if (!first) first = info;
      if (info.size) total += info.size;
      else unknown++;
    }
    if (first.live) throw new Error(lang === 'th' ? 'ยังเป็นไลฟ์ รอให้จบก่อนเลือกช่วง' : 'This stream is live. Wait for it to end before choosing a section.');
    workspace.metadata = first;
    $('previewTitle').textContent = urls.length === 1 ? first.title : tr('linkCount', { n: urls.length });
    $('previewMeta').textContent = [urls.length === 1 && first.author, urls.length === 1 && timeLabel(first.duration),
      kind !== 'text' && (total ? `${tr('approximateSource')} ${formatBytes(total)}` : tr('unknownSize')),
      kind !== 'text' && total > 0 && unknown ? tr('someSizesUnknown', { n: unknown }) : ''].filter(Boolean).join(' · ');
    $('previewImage').classList.toggle('hidden', !first.thumbnail || urls.length > 1);
    if (first.thumbnail) $('previewImage').src = first.thumbnail;
    $('linkPreview').classList.remove('hidden');
    if (urls.length === 1 && first.duration > 0) {
      const duration = Math.ceil(first.duration * 10) / 10;
      $('startRange').max = $('endRange').max = String(duration);
      if (!$('trimEnabled').checked) $('trimEnd').value = timeLabel(duration);
      $('startRange').value = String(parseSectionTime($('trimStart').value) || 0);
      $('endRange').value = String(parseSectionTime($('trimEnd').value) || duration);
    }
    $('replayBtn').classList.toggle('hidden', urls.length !== 1 || !first.heatmap?.length);
  } catch (error) {
    if (version === workspace.inspectVersion) showUrlError(cleanError(error));
  } finally {
    inspecting = false;
    syncLinkActions();
  }
};
$('previewImage').onerror = () => $('previewImage').classList.add('hidden');

for (const [rangeId, textId] of [['startRange', 'trimStart'], ['endRange', 'trimEnd']]) {
  $(rangeId).addEventListener('input', () => {
    const start = $('startRange');
    const end = $('endRange');
    if (Number(start.value) >= Number(end.value)) {
      if (rangeId === 'startRange') {
        end.value = String(Math.max(0.1, Number(end.value)));
        start.value = String(Number(end.value) - 0.1);
      } else {
        start.value = String(Math.min(Number(start.value), Number(end.max) - 0.1));
        end.value = String(Number(start.value) + 0.1);
      }
    }
    $('trimStart').value = timeLabel($('startRange').value);
    $('trimEnd').value = timeLabel($('endRange').value);
    $('trimEnabled').checked = true;
  });
  $(textId).addEventListener('change', () => {
    const value = parseSectionTime($(textId).value);
    if (Number.isFinite(value)) {
      $(rangeId).value = String(value);
      $('trimEnabled').checked = true;
    }
  });
}
$('replayBtn').onclick = () => {
  const peak = workspace.metadata?.heatmap?.reduce((best, point) => !best || point.value > best.value ? point : best, null);
  if (!peak) return;
  $('trimEnabled').checked = true;
  $('trimStart').value = timeLabel(peak.start);
  $('trimEnd').value = timeLabel(peak.end);
  $('startRange').value = String(peak.start);
  $('endRange').value = String(peak.end);
};

loadHistory();
if (['1', '2', '3'].includes(store.get('concurrency'))) $('concurrency').value = store.get('concurrency');
$('concurrency').onchange = () => store.set('concurrency', $('concurrency').value);

for (const key of ['embedMetadata', 'embedThumbnail', 'embedSubtitles']) {
  const saved = store.get(key);
  if (saved !== null) $(key).checked = saved === '1';
  $(key).addEventListener('change', () => store.set(key, $(key).checked ? '1' : '0'));
}
syncKind();
$('instrumentalBtn').onclick = async () => {
  const urls = parseUrls($('url').value);
  if (urls.length !== 1) return showUrlError(tr('urlRequired'));
  const revision = sourceRevision;
  searchingInstrumental = true;
  syncLinkActions();
  showUrlError('');
  $('instrumentalResult').classList.add('hidden');
  try {
    const candidate = await api.findInstrumental({ url: urls[0], language: lang });
    if (revision !== sourceRevision || running) return;
    if (!candidate) return toast(tr('noInstrumental'));
    instrumentalCandidate = candidate;
    $('instrumentalTitle').textContent = `${candidate.title} · ${timeLabel(candidate.duration)}`;
    $('instrumentalResult').classList.remove('hidden');
  } catch (error) {
    if (revision === sourceRevision && !running) showUrlError(cleanError(error));
  } finally {
    searchingInstrumental = false;
    syncLinkActions();
  }
};
$('useInstrumentalBtn').onclick = () => {
  if (!instrumentalCandidate) return;
  const candidate = instrumentalCandidate;
  setUrl(candidate.url);
  toast(candidate.title);
};

function showSpeechStatus(message, ready = false) {
  const status = $('speechStatus');
  if (ready) status.dataset.i18n = 'speechReady';
  else delete status.dataset.i18n;
  status.textContent = ready ? tr('speechReady') : message;
  $('installSpeechBtn').classList.toggle('hidden', ready);
}

api.onSpeechProgress((data) => showSpeechStatus(data.message || ''));
$('installSpeechBtn').onclick = async () => {
  $('installSpeechBtn').disabled = true;
  try {
    const status = await api.installSpeech();
    showSpeechStatus(status.detail, status.ready);
  } catch (error) { showSpeechStatus(cleanError(error)); }
  finally { $('installSpeechBtn').disabled = false; }
};
let speechStatusRequested = false;
function checkSpeechStatus() {
  if (speechStatusRequested || picked('kind') !== 'text') return;
  speechStatusRequested = true;
  api.speechStatus().then((status) => {
    if (status.ready) showSpeechStatus(status.detail, true);
  }).catch(() => { speechStatusRequested = false; });
}
document.addEventListener('frameport-kind', checkSpeechStatus);
checkSpeechStatus();
