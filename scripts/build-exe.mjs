import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { resolveBunBinary } from './find-bun.mjs';

const ROOT = process.cwd();
const DIST_DIR = join(ROOT, 'dist');
const OUT_DIR = join(ROOT, 'dist-bin');
const ENTRY_TMP = join(ROOT, 'server', 'entry-exe.generated.ts');

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

function guessMime(filePath) {
  const dot = filePath.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  return MIME_BY_EXT[filePath.slice(dot).toLowerCase()] ?? 'application/octet-stream';
}

function walkFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

const bunBin = resolveBunBinary();

console.log('[build:exe] 1/3 正在建置前端靜態資源 (vite build)...');
execFileSync(bunBin, ['run', 'build'], { stdio: 'inherit', cwd: ROOT });

if (!existsSync(join(DIST_DIR, 'index.html'))) {
  throw new Error('找不到 dist/index.html，前端建置可能未成功完成。');
}

console.log('[build:exe] 2/3 正在封裝靜態資源至 Bun 單檔入口...');
const files = walkFiles(DIST_DIR);
const assetMap = {};
for (const file of files) {
  const rel = `/${relative(DIST_DIR, file).replace(/\\/g, '/')}`;
  assetMap[rel] = {
    mime: guessMime(file),
    base64: readFileSync(file).toString('base64'),
  };
}

const generatedSource = `import { startServer, type EmbeddedAssetMap } from './index';

const EMBEDDED_ASSETS: EmbeddedAssetMap = ${JSON.stringify(assetMap)};

void startServer({ embeddedAssets: EMBEDDED_ASSETS, autoOpen: !process.argv.includes('--no-open') && process.env.LITETAVERN_NO_OPEN !== '1' });
`;

writeFileSync(ENTRY_TMP, generatedSource, 'utf-8');
mkdirSync(OUT_DIR, { recursive: true });

const exeName = process.platform === 'win32' ? 'LiteTavern.exe' : 'LiteTavern';
const outFile = join(OUT_DIR, exeName);

try {
  console.log(`[build:exe] 3/3 正在以 Bun 編譯獨立執行檔 -> ${relative(ROOT, outFile)} ...`);
  execFileSync(bunBin, ['build', '--compile', ENTRY_TMP, '--outfile', outFile], {
    stdio: 'inherit',
    cwd: ROOT,
  });
  console.log(`[build:exe] 打包完成！可雙擊執行：${outFile}`);
} finally {
  rmSync(ENTRY_TMP, { force: true });
}
