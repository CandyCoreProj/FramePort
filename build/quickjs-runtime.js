const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const source = 'https://github.com/quickjs-ng/quickjs/releases/download/v0.17.0/qjs-windows-x86_64.exe';
const sha256 = '2aeabf0092c3262d6b2609824418f7dd7ed1f1df939f73b2b15645230cac0d77';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function stageQuickJS(root) {
  const target = path.join(root, 'dist', 'tauri-runtime', 'qjs-windows-x86_64.exe');
  const cached = await fs.readFile(target).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (cached && digest(cached) === sha256) return;
  const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error('QuickJS download failed: HTTP ' + response.status);
  const executable = Buffer.from(await response.arrayBuffer());
  if (digest(executable) !== sha256) throw new Error('QuickJS SHA-256 did not match the release');
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, executable);
}

module.exports = { stageQuickJS };
