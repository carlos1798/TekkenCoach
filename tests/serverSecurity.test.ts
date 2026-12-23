import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { buildSessionFromCombo } from '../data/sessions/builder.js';
import { resolveCodexCommand, runCodex } from '../server/codexCli.js';
import { CoachEngine } from '../server/coachEngine.js';
import { isAllowedLocalRequest, isDevServer } from '../server/localRequest.js';
import { pruneSnapshots } from '../server/snapshots.js';
import { fetchOfficialFrameData } from '../server/tekkendocsSync.js';
import type { Button, CoachingSessionPlan, Direction } from '../shared/types.js';

const temporary: string[] = [];
function temporaryDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tekkencoach-security-'));
  temporary.push(dir);
  return dir;
}
afterAll(() => temporary.forEach(dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })));

describe('isAllowedLocalRequest', () => {
  const server = { port: 4780 };
  const host = '127.0.0.1:4780';

  it.each(['127.0.0.1:4780', 'localhost:4780', 'LOCALHOST:4780', '127.0.0.1', 'localhost'])('accepts host %s', value => {
    expect(isAllowedLocalRequest({ host: value }, server)).toBe(true);
  });

  it.each([
    undefined, '', 'evil.example', 'evil.example:4780', '127.0.0.1:9999', 'localhost:5173',
    '127.0.0.1.evil.example:4780', 'localhost.evil.example', '0.0.0.0:4780', '192.168.1.5:4780',
  ])('rejects host %s', value => {
    expect(isAllowedLocalRequest({ host: value }, server)).toBe(false);
  });

  it.each([
    'http://127.0.0.1:4780', 'http://localhost:4780', 'http://tauri.localhost', 'tauri://localhost',
  ])('accepts origin %s', origin => {
    expect(isAllowedLocalRequest({ host, origin }, server)).toBe(true);
  });

  it.each([
    'https://evil.example', 'null', '', 'http://localhost', 'http://localhost:3000', 'https://127.0.0.1:4780',
    'http://127.0.0.1:4780.evil.example', 'http://evil.tauri.localhost', 'http://localhost:5173',
  ])('rejects origin %s', origin => {
    expect(isAllowedLocalRequest({ host, origin }, server)).toBe(false);
  });

  it('trusts Vite only in dev, including the Host it forwards with /ws', () => {
    const dev = { port: 4780, dev: true };
    for (const vite of ['localhost:5173', '127.0.0.1:5173']) {
      expect(isAllowedLocalRequest({ host, origin: `http://${vite}` }, dev)).toBe(true);
      expect(isAllowedLocalRequest({ host: vite, origin: `http://${vite}` }, dev)).toBe(true);
    }
    expect(isAllowedLocalRequest({ host, origin: 'https://evil.example' }, dev)).toBe(false);
  });

  it('recognises dev runs, but not npm start or the bundled server', () => {
    const source = 'file:///repo/server/index.ts';
    expect(isDevServer({ npm_lifecycle_event: 'dev' }, source)).toBe(true);
    expect(isDevServer({ TEKKENCOACH_DESKTOP: '1' }, source)).toBe(true); // tauri:dev
    expect(isDevServer({ npm_lifecycle_event: 'start' }, source)).toBe(false);
    expect(isDevServer({ npm_lifecycle_event: 'dev', NODE_ENV: 'production' }, source)).toBe(false);
    expect(isDevServer({ TEKKENCOACH_DESKTOP: '1' }, 'file:///app/dist-server/index.mjs')).toBe(false);
  });
});

describe('running server', () => {
  let child: ChildProcess;
  let port = 0;
  const hasPython = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['--version']).status === 0;

  beforeAll(async () => {
    const root = temporaryDir();
    const pack = path.join('data', 'generated', 'framedata', 'paul.json');
    fs.mkdirSync(path.dirname(path.join(root, pack)), { recursive: true });
    fs.copyFileSync(pack, path.join(root, pack)); // Keeps the start-up sync offline
    fs.mkdirSync(path.join(root, 'telemetry'));
    fs.writeFileSync(path.join(root, 'telemetry', 'bridge.py'),
      'import json, sys\nprint(json.dumps({"type": "ready", "captureAvailable": False}), flush=True)\nsys.stdin.read()\n');

    const probe = net.createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    port = (probe.address() as net.AddressInfo).port;
    probe.close();
    await once(probe, 'close');

    const env: NodeJS.ProcessEnv = {
      ...process.env, PORT: String(port), TEKKENCOACH_ROOT: root, TEKKENCOACH_DATA_DIR: path.join(root, '.cache'),
      TEKKENCOACH_STEAM_DIR: '', // Never look at the developer's own game folder
    };
    // A failing test must not spend the developer's Codex quota
    const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH')!;
    env[pathKey] = env[pathKey]!.split(path.delimiter)
      .filter(dir => !['codex', 'codex.exe', 'codex.cmd'].some(name => fs.existsSync(path.join(dir, name)))).join(path.delimiter);
    delete env.TEKKENCOACH_DESKTOP;
    delete env.npm_lifecycle_event;
    child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true });
    await once(child.stdout!, 'data'); // "Server running"
  }, 30_000);

  afterAll(async () => {
    if (!child || child.exitCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  });

  /** fetch() cannot forge Host, so this uses the plain client, as an attacker's rebound domain would look. */
  function request(method: string, url: string, { headers = {}, body }: { headers?: http.OutgoingHttpHeaders; body?: unknown } = {}) {
    return new Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any }>((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port, path: url, method, headers: { 'Content-Type': 'application/json', ...headers },
      }, res => {
        let text = '';
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, json: JSON.parse(text) }));
      });
      req.on('error', reject).end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  const post = async (url: string, body: unknown = {}) => {
    const res = await request('POST', url, { body });
    expect(res.status).toBe(200);
    return res.json;
  };
  const session = async () => (await request('GET', '/api/sessions')).json.sessionState;
  const tap = (direction: Direction, ...buttons: Button[]) => post('/api/input/simulate', { direction, buttons });

  /** Resolves to the first message, or to the HTTP status that refused the upgrade. */
  function connect(headers: Record<string, string>) {
    return new Promise<any>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
      ws.on('message', data => { ws.close(); resolve(JSON.parse(String(data))); });
      ws.on('unexpected-response', (_req, res) => { res.resume(); resolve(res.statusCode); });
      ws.on('error', reject);
    });
  }

  it('answers our own page and the desktop shell without any CORS header', async () => {
    const own = await request('GET', '/api/health?quick=1', { headers: { Origin: `http://127.0.0.1:${port}` } });
    expect(own.status).toBe(200);
    expect(own.json).toMatchObject({ ok: true, characterId: 'paul' });
    expect(own.headers).not.toHaveProperty('access-control-allow-origin');
    expect((await request('GET', '/api/health?quick=1')).status).toBe(200);
  });

  it('refuses foreign origins and hosts before the route runs', async () => {
    for (const headers of [
      { Origin: 'https://evil.example' }, { Origin: 'null' }, { Host: `evil.example:${port}` },
      { Origin: 'http://localhost:5173' }, { Origin: `http://127.0.0.1:${port}`, Host: 'evil.example' },
    ]) {
      const res = await request('POST', '/api/character/select', { headers, body: { characterId: 'jin' } });
      expect(res.status).toBe(403);
      expect(res.json).toEqual({ ok: false, error: 'Forbidden origin/host' });
    }
    // A simple request skips the preflight, so the refusal itself has to protect the state.
    expect((await request('OPTIONS', '/api/mode', { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await request('GET', '/api/health?quick=1')).json.characterId).toBe('paul');
  });

  it('keeps the OpenDojo routes inside their folder and away from other sites', async () => {
    const dir = temporaryDir();
    const content = 'character: jin\n--- recording 1\nn 1 5\n';
    expect((await request('GET', '/api/opendojo/status')).json).toMatchObject({ ok: true, installed: false, drillsDir: null, drillCount: 0 });
    expect(await request('POST', '/api/opendojo/export', { body: { filename: 'x.drill.txt', content } }))
      .toMatchObject({ status: 409, json: { ok: false, error: 'no_folder' } });
    for (const customDir of [undefined, 'relative', path.join(dir, 'missing')]) {
      expect(await request('POST', '/api/opendojo/config', { body: { customDir } })).toMatchObject({ status: 400, json: { error: 'invalid_dir' } });
    }

    expect(await post('/api/opendojo/config', { customDir: dir })).toMatchObject({ ok: true, installed: true, drillCount: 0 });
    expect(await post('/api/opendojo/export', { filename: 'x.drill.txt', content })).toMatchObject({ ok: true, filename: 'x.drill.txt' });
    expect((await request('GET', '/api/opendojo/drills')).json).toMatchObject({ ok: true, drills: [{ filename: 'x.drill.txt', character: 'jin', slots: 1 }] });
    expect((await request('GET', '/api/opendojo/drill/x.drill.txt')).json).toMatchObject({ ok: true, content, drill: { character: 'jin' } });

    for (const name of ['..%2Fx.drill.txt', '..%5Cx.drill.txt', '%2e%2e%2fx.drill.txt', 'C%3A%5Cx.drill.txt', 'progress.json']) {
      expect((await request('GET', '/api/opendojo/drill/' + name)).status, name).toBe(400);
    }
    expect((await request('POST', '/api/opendojo/export', { body: { filename: '../evil.drill.txt', content } })).status).toBe(400);
    expect((await request('POST', '/api/opendojo/export', {
      body: { filename: 'y.drill.txt', content }, headers: { Origin: 'https://evil.example' },
    })).status).toBe(403);
    expect(fs.readdirSync(dir)).toEqual(['x.drill.txt']);
    expect(await post('/api/opendojo/config', { customDir: null })).toMatchObject({ ok: true, customDir: null });
  });

  it('applies the same check to the WebSocket upgrade', async () => {
    expect(await connect({ Origin: `http://localhost:${port}` })).toMatchObject({ type: 'full_state' });
    expect(await connect({})).toMatchObject({ type: 'full_state' });
    expect(await connect({ Origin: 'https://evil.example' })).toBe(403);
    expect(await connect({ Host: `evil.example:${port}` })).toBe(403);
  });

  it.skipIf(!hasPython)('reports that Python cannot capture the HUD', async () => {
    let state: any;
    for (let i = 0; i < 50 && !state?.telemetry.bridgeConnected; i++) {
      state = await connect({});
      await new Promise(done => setTimeout(done, 100));
    }
    expect(state.telemetry).toMatchObject({ captureAvailable: false, captureWarning: 'pip install pillow numpy' });
  }, 15_000);

  it('does not call Luna for a tutorial step finished before switching to sessions', async () => {
    await post('/api/coach/live-config', { autoCodexComments: false, autoAdvance: false });
    await post('/api/mode', { mode: 'tutorial' });
    const { character } = await connect({});
    const step = character.tutorial.find((s: { notation: string }) => /^[a-z]*\+?[1-4]$/.test(s.notation));
    const [, direction, button] = /^(?:([a-z]+)\+)?([1-4])$/.exec(step.notation)!;
    let drill = (await post('/api/drill/select', { stepId: step.id })).drill;
    for (let i = 0; i < step.targetReps; i++) drill = (await tap((direction ?? 'n') as Direction, button as Button)).drill;
    expect(drill.status).toBe('step_complete');

    await post('/api/mode', { mode: 'session' });
    await post('/api/coach/live-config', { autoCodexComments: true });
    const types: string[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('message', data => types.push(JSON.parse(String(data)).type));
    await once(ws, 'open');
    await tap('f');
    await tap('n');
    await expect.poll(() => types.filter(type => type === 'input_update').length).toBe(2);
    ws.close();
    await post('/api/coach/live-config', { autoCodexComments: false });
    expect(types).not.toContain('live_comment_status');
  });

  it('auto-advances a finished scenario, but never after the player moved on', async () => {
    const finish = async () => {
      await post('/api/sessions/select', { sessionId: 'paul-class-beginner', scenarioIndex: 0 });
      let state;
      for (let i = 0; i < 3; i++) state = (await tap('df', '2')).sessionState;
      expect(state.drill.status).toBe('step_complete');
    };
    await post('/api/mode', { mode: 'session' });
    await post('/api/coach/live-config', { autoAdvance: true });
    await finish();
    await expect.poll(async () => (await session()).scenarioIndex, { timeout: 5000 }).toBe(1);

    await finish();
    await post('/api/sessions/scenario', { scenarioIndex: 2 });
    await new Promise(done => setTimeout(done, 2500));
    expect(await session()).toMatchObject({ session: { id: 'paul-class-beginner' }, scenarioIndex: 2 });
  }, 15_000);
});

describe('Codex CLI', () => {
  /** An install as npm leaves it: a codex.cmd shim on Windows, an executable script elsewhere. */
  function fakeCodex(source: string) {
    const dir = temporaryDir();
    if (process.platform !== 'win32') {
      fs.writeFileSync(path.join(dir, 'codex'), `#!${process.execPath}\n${source}`, { mode: 0o755 });
      return { file: path.join(dir, 'codex'), args: [], source: 'codex' };
    }
    const script = path.join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.writeFileSync(script, source);
    fs.writeFileSync(path.join(dir, 'codex.cmd'), [
      '@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
      'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*',
    ].join('\r\n'));
    return resolveCodexCommand({ PATH: `relative;"${dir}"` });
  }
  const options = { timeout: 20_000, maxBuffer: 1024 * 1024 };

  it('survives a Codex that exits without reading a long prompt', async () => {
    const command = fakeCodex('process.stderr.write("not logged in"); process.exitCode = 1; process.stdin.destroy();');
    // An unhandled EPIPE would fail the whole run, as it used to end the server.
    await expect(runCodex(['exec', '-'], 'x'.repeat(8_000_000), options, command)).rejects.toThrow('not logged in');
  }, 30_000);

  it('passes the prompt on stdin and arguments untouched by any shell', async () => {
    const command = fakeCodex(
      'let s = ""; process.stdin.on("data", c => s += c).on("end", () => console.log(JSON.stringify([process.argv.slice(2), s])));');
    const args = ['exec', '-i', 'C:\\a b\\"&echo pwned&".png', '%PATH%', '-'];
    expect(JSON.parse(await runCodex(args, 'Hola "Luna" & ñ', options, command))).toEqual([args, 'Hola "Luna" & ñ']);
  }, 30_000);

  it.runIf(process.platform === 'win32')('finds codex.exe and the npm shim in PATH order', () => {
    const npm = path.dirname(fakeCodex('').source);
    const native = temporaryDir();
    fs.writeFileSync(path.join(native, 'codex.exe'), '');
    const broken = temporaryDir();
    fs.writeFileSync(path.join(broken, 'codex.cmd'), '@echo off');
    const find = (...dirs: string[]) => resolveCodexCommand({ Path: dirs.join(';') }).source;
    expect(find(broken, npm, native)).toBe(path.join(npm, 'codex.cmd'));
    expect(find(native, npm)).toBe(path.join(native, 'codex.exe'));
    expect(find(broken)).toBe('codex.exe');
    expect(resolveCodexCommand({ Path: npm })).toMatchObject({ file: process.execPath, args: [expect.stringMatching(/codex\.js$/)] });
  });
});

describe('saved progress', () => {
  const file = path.join(process.env.TEKKENCOACH_DATA_DIR!, 'progress.json');
  const saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  beforeEach(() => fs.rmSync(file, { force: true }));
  afterEach(() => fs.rmSync(file, { force: true }));

  it('reopens with the last fighter and ignores one that no longer exists', () => {
    expect(new CoachEngine().getCharacter().id).toBe('paul');
    new CoachEngine().selectCharacter('jin');
    expect(new CoachEngine().getCharacter().id).toBe('jin');
    expect(new CoachEngine('kazuya').getCharacter().id).toBe('kazuya');
    fs.writeFileSync(file, JSON.stringify({ byCharacter: {}, lastCharacterId: 'nobody' }));
    expect(new CoachEngine().getCharacter()).toBeDefined();
  });

  it('keeps a copy of a damaged file instead of overwriting it', () => {
    for (const damaged of ['{"byCharacter": {"paul": {"currentRa', 'null', '{"byCharacter": null}']) {
      fs.writeFileSync(file, damaged);
      const engine = new CoachEngine('paul');
      expect(fs.readFileSync(`${file}.corrupt.bak`, 'utf8')).toBe(damaged);
      engine.setCurrentRank(5);
      expect(saved().byCharacter.paul.currentRankNumber).toBe(5);
    }
  });

  it('never leaves a half-written file when saving fails', () => {
    const engine = new CoachEngine('paul');
    engine.setCurrentRank(7);
    const before = fs.readFileSync(file, 'utf8');
    const progress = engine.exportProgress() as unknown as Record<string, unknown>;
    progress.broken = { toJSON() { throw new Error('disk full'); } };
    engine.setCurrentRank(8);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
    delete progress.broken;
    engine.setCurrentRank(9);
    expect(saved().byCharacter.paul.currentRankNumber).toBe(9);
    expect(fs.readdirSync(path.dirname(file)).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it('restores the clean combo timings of a backup, without damaged entries', () => {
    const good = { gapsMs: [500, null], damage: 62, recordedAt: 5 };
    const engine = new CoachEngine('paul');
    expect(engine.importProgress({ byCharacter: {}, comboTimingBaselines: { good, bad: { gapsMs: 'x' } } })).toBe(true);
    expect(engine.exportProgress().comboTimingBaselines).toEqual({ good });
    expect(engine).toMatchObject({ timingBaselines: { good } }); // In use now, not after a restart
    expect(saved()).toMatchObject({ comboTimingBaselines: { good }, lastCharacterId: 'paul' });
    engine.importProgress({ byCharacter: {} });
    expect(engine.exportProgress().comboTimingBaselines).toEqual({});
  });

  it('keeps AI sessions while the player opens many Dojo combos', () => {
    const engine = new CoachEngine('paul');
    const guide = engine.getCharacter();
    const dojo = buildSessionFromCombo(guide, guide.combos[0]);
    const add = (id: string) => engine.addCustomSession({ ...dojo, id } as CoachingSessionPlan);
    add('ai-session-1');
    add('matchup-paul-vs-jin');
    for (let i = 0; i < 20; i++) add(`combo-class-paul-${i}`);
    const ids = () => engine.exportProgress().customSessions!.map(s => s.id);
    expect(ids().filter(id => id.startsWith('combo-class-'))).toHaveLength(12);
    expect(ids()).toEqual(expect.arrayContaining(['combo-class-paul-19', 'ai-session-1', 'matchup-paul-vs-jin']));
    for (let i = 2; i < 20; i++) add(`ai-session-${i}`);
    expect(ids()).toHaveLength(24);
    expect(ids()).not.toContain('ai-session-1');
  });
});

describe('caches', () => {
  it('keeps the newest 40 captures, the replay queue and unrelated files', () => {
    const dir = temporaryDir();
    for (let i = 1; i <= 45; i++) fs.writeFileSync(path.join(dir, `${i % 2 ? 'capture' : 'upload'}-${1000 + i}.png`), '');
    fs.writeFileSync(path.join(dir, 'notes.txt'), '');
    pruneSnapshots(dir, [path.join('elsewhere', 'capture-1001.png')]);
    const left = fs.readdirSync(dir);
    expect(left).toHaveLength(42);
    expect(left).toEqual(expect.arrayContaining(['notes.txt', 'capture-1001.png', 'upload-1006.png', 'capture-1045.png']));
    expect(left).not.toContain('capture-1005.png');
    expect(() => pruneSnapshots(path.join(dir, 'missing'))).not.toThrow();
  });

  it('prefers an expired sync over older bundled frame data, and newer bundled data over an old sync', async () => {
    const dir = path.join(process.env.TEKKENCOACH_DATA_DIR!, 'framedata');
    fs.mkdirSync(dir, { recursive: true });
    const cache = (id: string, change: number) => {
      const bundled = JSON.parse(fs.readFileSync(path.join('data', 'generated', 'framedata', `${id}.json`), 'utf8'));
      const pack = { ...bundled, syncedAt: bundled.syncedAt + change, moves: bundled.moves.slice(0, 3) };
      fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(pack));
      return { bundled, pack };
    };
    const newer = cache('jin', 1000);
    expect(await fetchOfficialFrameData('jin')).toEqual(newer.pack);
    expect(await fetchOfficialFrameData('jin')).toEqual(newer.pack);
    expect(await fetchOfficialFrameData('kazuya')).toEqual(cache('kazuya', -1000).bundled);
  });
});
