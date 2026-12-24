const { randomUUID } = require('node:crypto');

function createDownloadQueue({ concurrency = 3, onChange = () => {}, retainCompleted = true } = {}) {
  const jobs = new Map();
  const waiting = [];
  let active = 0;
  let scheduled = false;
  let notificationScheduled = false;

  function validateConcurrency(value) {
    if (!Number.isInteger(value) || value < 1 || value > 3) throw new RangeError('Concurrency must be an integer from 1 to 3');
    return value;
  }
  concurrency = validateConcurrency(concurrency);

  function notify() {
    if (notificationScheduled) return;
    notificationScheduled = true;
    queueMicrotask(() => {
      notificationScheduled = false;
      const snapshot = [...jobs.values()].map(({ id, group, state }) => ({ id, group, state }));
      if (!retainCompleted) {
        for (const { id, state } of snapshot) {
          if (state !== 'queued' && state !== 'running') jobs.delete(id);
        }
      }
      try { onChange(snapshot); }
      catch { /* UI observers must not interrupt queue processing. */ }
    });
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      while (active < concurrency && waiting.length) {
        const job = waiting.shift();
        if (job.state !== 'queued') continue;
        active++;
        job.state = 'running';
        notify();
        Promise.resolve().then(() => job.context.cancelled ? { code: -1, files: [] } : job.run(job.context))
          .then((result) => {
            job.state = job.context.cancelled ? 'cancelled' : result?.code && result.code !== 0 ? 'failed' : 'finished';
            job.resolve(result);
          }, (error) => {
            job.state = job.context.cancelled ? 'cancelled' : 'failed';
            job.reject(error);
          }).finally(() => {
            active--;
            job.run = job.resolve = job.reject = null;
            notify();
            schedule();
          });
      }
    });
  }

  function cancel(id) {
    const job = jobs.get(id);
    if (!job || !['queued', 'running'].includes(job.state)) return false;
    const pending = job.state === 'queued';
    job.context.cancelled = true;
    job.controller.abort();
    job.state = 'cancelled';
    if (pending) {
      job.resolve({ code: -1, files: [] });
      job.run = job.resolve = job.reject = null;
    }
    notify();
    schedule();
    return true;
  }

  function cancelWhere(predicate) {
    let count = 0;
    for (const job of jobs.values()) if (predicate(job) && cancel(job.id)) count++;
    return count;
  }

  return {
    enqueue(run, { id = randomUUID(), group } = {}) {
      if (typeof run !== 'function') throw new TypeError('A download task must be a function');
      if (typeof id !== 'string' || !id) throw new TypeError('A download ID must be a nonempty string');
      if (group !== undefined && typeof group !== 'string') throw new TypeError('A download group must be a string');
      if (jobs.has(id)) throw new Error(`Download ID already exists: ${id}`);
      const controller = new AbortController();
      const context = { id, group, cancelled: false, signal: controller.signal };
      const job = { id, group, state: 'queued', run, context, controller };
      const promise = new Promise((resolve, reject) => { job.resolve = resolve; job.reject = reject; });
      jobs.set(id, job);
      waiting.push(job);
      notify();
      schedule();
      return { id, promise };
    },
    setConcurrency(value) { concurrency = validateConcurrency(value); schedule(); },
    cancel,
    cancelGroup: (group) => cancelWhere((job) => job.group === group),
    cancelAll: () => cancelWhere(() => true),
  };
}

module.exports = { createDownloadQueue };
