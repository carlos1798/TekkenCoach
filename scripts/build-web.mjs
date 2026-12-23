import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist-web');
const basePath = process.env.VITE_BASE_PATH || './';

console.log(`[build:web] Building Pure Browser Edition (base=${basePath}) -> dist-web/`);

execSync('npx vite build', {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_WEB_EDITION: 'true',
    VITE_BASE_PATH: basePath,
    VITE_OUT_DIR: 'dist-web',
  },
});

// Copy generated static Tekken 8 fighter guides & frame data (43 fighters) into dist-web/data/
const srcData = path.join(root, 'data', 'generated');
const dstData = path.join(outDir, 'data');
if (!fs.existsSync(srcData)) {
  throw new Error(`Missing ${srcData}. Run community data sync before build:web.`);
}
fs.cpSync(srcData, dstData, { recursive: true });

// GitHub Pages helpers: prevent Jekyll filtering and provide SPA fallback
fs.writeFileSync(path.join(outDir, '.nojekyll'), '');
const indexHtml = path.join(outDir, 'index.html');
if (fs.existsSync(indexHtml)) {
  fs.copyFileSync(indexHtml, path.join(outDir, '404.html'));
}

console.log('[build:web] Ready: dist-web/ (all 43 fighters, banners, ranks, and frame data included).');
