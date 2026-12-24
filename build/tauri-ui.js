const fs = require('node:fs');
const path = require('node:path');
const { stageQuickJS } = require('./quickjs-runtime');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist', 'tauri-ui');
const files = [
  'renderer.js', 'workspace.js', 'workspace.css', 'tauri-api.js',
  'docs/language.js', 'build/icon.svg',
  ...fs.readdirSync(path.join(root, 'fonts')).filter((file) => file.endsWith('.woff2')).map((file) => 'fonts/' + file),
];
for (const file of files) {
  const destination = path.join(output, file);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(root, file), destination);
}
const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
fs.writeFileSync(path.join(output, 'index.html'), page.replace(
  /  <meta http-equiv="Content-Security-Policy"[^>]+>\r?\n/,
  '',
).replace('  <script src="renderer.js"></script>', '  <script src="tauri-api.js"></script>\n  <script src="renderer.js"></script>'));

if (process.platform === 'win32') {
  stageQuickJS(root).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
