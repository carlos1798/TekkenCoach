// Opens the built desktop app, or runs it in dev mode when it has not been built yet.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const exe = path.join(root, 'src-tauri', 'target', 'release', process.platform === 'win32' ? 'tekkencoach.exe' : 'tekkencoach');

if (fs.existsSync(exe)) {
  spawn(exe, { cwd: root, detached: true, stdio: 'ignore' }).unref();
} else {
  console.log('[desktop] No hay build de escritorio (npm run tauri:build). Arrancando en modo dev…');
  process.exitCode = spawnSync('npm run tauri:dev', { cwd: root, stdio: 'inherit', shell: true }).status ?? 1;
}
