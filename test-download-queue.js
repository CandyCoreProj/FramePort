const assert = require('node:assert/strict');
const { createDownloadQueue } = require('./download-queue');

const tick = () => new Promise((resolve) => setImmediate(resolve));
function gate() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

(async () => {
  const burstSnapshots = [];
  const burst = createDownloadQueue({ concurrency: 1, retainCompleted: false, onChange: (jobs) => burstSnapshots.push(jobs) });
  const holdBurst = gate();
  const burstTasks = Array.from({ length: 150 }, (_, index) => burst.enqueue(() => holdBurst.promise, { id: `burst-${index}` }));
  await tick();
  assert.ok(burstSnapshots.length <= 2, `Enqueue burst produced ${burstSnapshots.length} snapshots`);
  burst.cancelAll();
  holdBurst.resolve({ code: -1, files: [] });
  await Promise.all(burstTasks.map(({ promise }) => promise));
  await tick();
  assert.equal(await burst.enqueue(() => 'new job', { id: 'burst-0' }).promise, 'new job');

  let running = 0;
  let peak = 0;
  const starts = [];
  const gates = Array.from({ length: 5 }, gate);
  const snapshots = [];
  const queue = createDownloadQueue({ concurrency: 2, onChange: (snapshot) => snapshots.push(snapshot) });
  const tasks = gates.map((hold, index) => queue.enqueue(async () => {
    starts.push(index);
    peak = Math.max(peak, ++running);
    await hold.promise;
    running--;
    return index;
  }, { id: `job-${index}`, group: 'batch' }));
  await tick();
  assert.deepEqual(starts, [0, 1]);
  gates[1].resolve();
  await tick();
  assert.deepEqual(starts, [0, 1, 2]);
  queue.setConcurrency(1);
  gates[0].resolve();
  await tick();
  assert.deepEqual(starts, [0, 1, 2], 'Shrinking keeps running work but does not refill above the new cap');
  gates[2].resolve();
  await tick();
  assert.deepEqual(starts, [0, 1, 2, 3]);
  gates[3].resolve();
  await tick();
  gates[4].resolve();
  assert.deepEqual(await Promise.all(tasks.map((task) => task.promise)), [0, 1, 2, 3, 4]);
  await tick();
  assert.equal(peak, 2);
  assert.ok(snapshots.at(-1).every((job) => job.state === 'finished'));
  assert.deepEqual(Object.keys(snapshots[0][0]).sort(), ['group', 'id', 'state']);
  assert.throws(() => queue.enqueue(() => {}, { id: 'job-0' }), /already exists/);
  for (const invalid of [0, 4, 1.5, '2']) assert.throws(() => queue.setConcurrency(invalid), RangeError);

  const failures = createDownloadQueue({ concurrency: 1, onChange: () => { throw new Error('Observer failed'); } });
  const rejected = failures.enqueue(() => { throw new Error('Download failed'); });
  const rejection = assert.rejects(rejected.promise, /Download failed/);
  const next = failures.enqueue(() => 'next');
  await rejection;
  assert.equal(await next.promise, 'next', 'Thrown tasks release their slot despite observer errors');

  const cleanup = gate();
  let activeContext;
  let secondStarted = false;
  const cancellation = createDownloadQueue({ concurrency: 1 });
  const activeTask = cancellation.enqueue(async (context) => {
    activeContext = context;
    await cleanup.promise;
    return { code: context.cancelled ? -1 : 0, files: [] };
  }, { id: 'active', group: 'stop' });
  const pending = cancellation.enqueue(() => { throw new Error('Cancelled pending task ran'); }, { id: 'pending', group: 'stop' });
  const following = cancellation.enqueue(() => { secondStarted = true; return 'following'; }, { id: 'following', group: 'keep' });
  await tick();
  assert.equal(cancellation.cancelGroup('stop'), 2);
  assert.equal(activeContext.cancelled, true);
  assert.equal(activeContext.signal.aborted, true);
  assert.deepEqual(await pending.promise, { code: -1, files: [] });
  await tick();
  assert.equal(secondStarted, false, 'A cancelled active task keeps its slot until cleanup ends');
  cleanup.resolve();
  assert.deepEqual(await activeTask.promise, { code: -1, files: [] });
  assert.equal(await following.promise, 'following');
  assert.equal(cancellation.cancel('missing'), false);
  assert.equal(cancellation.cancel('active'), false);

  const all = createDownloadQueue();
  const never = [all.enqueue(() => { throw new Error('Cancelled task ran'); }), all.enqueue(() => {})];
  assert.equal(all.cancelAll(), 2);
  assert.deepEqual(await Promise.all(never.map((task) => task.promise)), [{ code: -1, files: [] }, { code: -1, files: [] }]);
  console.log('Download queue concurrency, FIFO, errors and cancellation passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
