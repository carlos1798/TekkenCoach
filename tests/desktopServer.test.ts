import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolvePaths } from '../server/paths.js';

describe('resolvePaths', () => {
  const cwd = path.resolve('repo');

  it('falls back to the working directory, as npm start needs', () => {
    expect(resolvePaths({}, cwd)).toEqual({ rootDir: cwd, dataDir: path.join(cwd, '.cache') });
    expect(resolvePaths({ TEKKENCOACH_ROOT: ' ', TEKKENCOACH_DATA_DIR: '' }, cwd).rootDir).toBe(cwd);
  });

  it('honours each override', () => {
    const root = path.resolve('install');
    const data = path.resolve('appdata');
    expect(resolvePaths({ TEKKENCOACH_ROOT: root }, cwd)).toEqual({ rootDir: root, dataDir: path.join(root, '.cache') });
    expect(resolvePaths({ TEKKENCOACH_DATA_DIR: data }, cwd)).toEqual({ rootDir: cwd, dataDir: data });
  });
});

describe('server started by the desktop shell', () => {
  let tmp = '';
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }));

  it('writes to the data directory, toggles the overlay and quits when stdin closes', async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tekkencoach-desktop-'));
    const root = path.join(tmp, 'app'); // No telemetry/, so no Python bridge starts
    const data = path.join(tmp, '.cache');
    const pack = path.join('data', 'generated', 'framedata', 'paul.json');
    fs.mkdirSync(path.dirname(path.join(root, pack)), { recursive: true });
    fs.copyFileSync(pack, path.join(root, pack)); // Keeps the start-up sync offline

    const probe = net.createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address() as net.AddressInfo;
    probe.close();
    await once(probe, 'close');

    const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
      env: { ...process.env, PORT: String(port), TEKKENCOACH_DESKTOP: '1', TEKKENCOACH_ROOT: root, TEKKENCOACH_DATA_DIR: data },
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    });
    const exited = once(child, 'exit');
    try {
      await once(child.stdout, 'data'); // "Server running"
      const base = `http://127.0.0.1:${port}`;
      const health = await fetch(`${base}/api/health?quick=1`).then(r => r.json());
      expect(health).toMatchObject({ ok: true, characterId: 'paul' });
      expect(health.codex).toBeUndefined();

      const toggle = () => fetch(`${base}/api/overlay/toggle`, { method: 'POST' }).then(r => r.json());
      expect((await toggle()).overlay).toMatchObject({ enabled: true, visible: true });
      expect(fs.existsSync(path.join(data, 'progress.json'))).toBe(true);

      // Captures live in .cache by default, and Express hides dot folders unless told otherwise
      fs.writeFileSync(path.join(data, 'snapshots', 'shot.png'), 'png');
      expect((await fetch(`${base}/api/captures/shot.png`)).status).toBe(200);

      child.stdin.end();
      expect(await exited).toEqual([0, null]);
    } finally {
      child.kill();
    }
  }, 30_000);
});
