import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { OPENDOJO_EXTENSION, OPENDOJO_LIMITS, parseOpenDojoDrill, type OpenDojoDrill } from '../shared/opendojo.js';
import { DATA_DIR } from './paths.js';

/**
 * Exchanges plain `.drill.txt` files with OpenDojo, a separate mod the player installs on their own.
 * We only look at files on disk: this never loads, installs or changes the mod, and never touches the game process.
 */

const TEKKEN8_APP_ID = '1778820';
const WIN64 = path.join('Polaris', 'Binaries', 'Win64');
const GAME_EXE = 'Polaris-Win64-Shipping.exe';
/** Text compiled into every OpenDojo release. Other mods also ship a `dinput8.dll`. */
const DLL_MARKER = '# OpenDojo drill';
const MAX_DLL_BYTES = 64 * 1024 * 1024;
const MAX_LISTED = 500;
export const MAX_EXPORT_BYTES = 512 * 1024;

export type OpenDojoFailure =
  | 'invalid_name' | 'invalid_dir' | 'invalid_drill' | 'too_large' | 'not_found' | 'no_folder' | 'write_failed';

export class OpenDojoFileError extends Error {
  readonly code: OpenDojoFailure;
  readonly status: number;
  constructor(code: OpenDojoFailure, status: number) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export interface OpenDojoStatus {
  installed: boolean;
  dllDetected: boolean;
  tekkenWin64Dir: string | null;
  drillsDir: string | null;
  customDir: string | null;
  drillCount: number;
}

export interface OpenDojoLibraryEntry {
  filename: string;
  mtime: number;
  /** False when OpenDojo could not load the file either. */
  valid: boolean;
  name: string;
  character: string;
  slots: number;
}

// --------------------------------------------------------------- Detection

/** Steam's own folder, from the registry and the default location. `TEKKENCOACH_STEAM_DIR` replaces the search. */
async function findSteamRoots(env: NodeJS.ProcessEnv): Promise<string[]> {
  if (env.TEKKENCOACH_STEAM_DIR !== undefined) return [env.TEKKENCOACH_STEAM_DIR].filter(Boolean);
  if (process.platform !== 'win32') return [];
  const reg = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe');
  const query = (key: string, value: string) => new Promise<string[]>(resolve => {
    execFile(reg, ['query', key, '/v', value], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
      const found = error ? undefined : /REG_SZ\s+(.+)/.exec(stdout)?.[1].trim();
      resolve(found ? [path.normalize(found)] : []);
    });
  });
  const found = await Promise.all([
    query('HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'),
    query('HKCU\\Software\\Valve\\Steam', 'SteamPath'), // The same folder in lower case, as a rule
  ]);
  return [...found.flat(), path.join(env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Steam')];
}

const readText = (file: string) => fs.readFile(file, 'utf8').catch(() => '');
const isDirectory = (dir: string) => fs.stat(dir).then(stat => stat.isDirectory(), () => false);
const exists = (file: string) => fs.access(file).then(() => true, () => false);

/** `TEKKEN 8\Polaris\Binaries\Win64` in whichever Steam library holds the game. */
export async function findTekkenWin64(steamRoots: string[]): Promise<string | null> {
  const libraries = new Set(steamRoots);
  for (const root of steamRoots) {
    const vdf = await readText(path.join(root, 'steamapps', 'libraryfolders.vdf'));
    // Current files say "path" "D:\\Games". Old ones numbered the folders instead.
    for (const [, value] of vdf.matchAll(/"(?:path|\d+)"\s+"([^"]+)"/g)) {
      const library = value.replace(/\\\\/g, '\\');
      if (path.isAbsolute(library)) libraries.add(library);
    }
  }
  for (const library of libraries) {
    const manifest = await readText(path.join(library, 'steamapps', `appmanifest_${TEKKEN8_APP_ID}.acf`));
    const installDir = /"installdir"\s+"([^"]+)"/.exec(manifest)?.[1];
    if (!installDir || installDir === '..' || installDir !== path.basename(installDir)) continue;
    const win64 = path.join(library, 'steamapps', 'common', installDir, WIN64);
    if (await isDirectory(win64)) return win64;
  }
  return null;
}

let checkedDll: { key: string; found: boolean } | null = null;

async function hasOpenDojoDll(win64: string): Promise<boolean> {
  const file = path.join(win64, 'dinput8.dll');
  try {
    const { size, mtimeNs, ctimeNs } = await fs.stat(file, { bigint: true });
    const key = [file, size, mtimeNs, ctimeNs].join('|');
    if (checkedDll?.key !== key) {
      checkedDll = { key, found: size <= BigInt(MAX_DLL_BYTES) && (await fs.readFile(file)).includes(DLL_MARKER) };
    }
    return checkedDll.found;
  } catch {
    return false;
  }
}

// ----------------------------------------------------------------- Safety

/** One plain file name ending in `.drill.txt`: no folders, drive letters, alternate streams or `..`. */
export function isDrillFilename(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 160 && name.length > OPENDOJO_EXTENSION.length
    && name.endsWith(OPENDOJO_EXTENSION) && !/[\\/:*?"<>|\x00-\x1f]/.test(name) && !name.includes('..')
    && !/^(?:con|prn|aux|nul|com\d|lpt\d)\./i.test(name);
}

/** Names we create are stricter. OpenDojo keeps `_autosave_` for itself, so ours start with a letter or number. */
export const isExportFilename = (name: unknown): name is string =>
  isDrillFilename(name) && name.length <= 100 && /^[a-z0-9][\w -]*\.drill\.txt$/i.test(name);

/** Checks a folder the player typed. Returns the real path of its drills folder. */
async function resolveCustomDir(input: unknown): Promise<string> {
  const dir = typeof input === 'string' ? input.trim().replace(/^"(.*)"$/, '$1') : '';
  // Windows would send the player's credentials to whatever server a network path names.
  const plain = path.isAbsolute(dir) && !/^[\\/]{2}/.test(dir) && !/[\x00-\x1f]/.test(dir) && dir.length <= 1024;
  const real = plain ? await fs.realpath(dir).catch(() => null) : null;
  if (!real || !await isDirectory(real)) throw new OpenDojoFileError('invalid_dir', 400);
  // The game's own folder is an easy one to paste. OpenDojo keeps its drills one level down.
  return await exists(path.join(real, GAME_EXE)) ? path.join(real, 'opendojo') : real;
}

// ------------------------------------------------------------------ Bridge

export class OpenDojoBridge {
  private readonly configFile: string;
  private readonly env: NodeJS.ProcessEnv;
  private win64: string | null = null;

  constructor({ dataDir = DATA_DIR, env = process.env }: { dataDir?: string; env?: NodeJS.ProcessEnv } = {}) {
    // Not in progress.json: a folder of this PC must not travel in a progress backup.
    this.configFile = path.join(dataDir, 'opendojo.json');
    this.env = env;
  }

  private async tekkenDir(): Promise<string | null> {
    if (!this.win64 || !await isDirectory(this.win64)) this.win64 = await findTekkenWin64(await findSteamRoots(this.env));
    return this.win64;
  }

  private async customDir(): Promise<string | null> {
    try {
      const { customDir } = JSON.parse(await readText(this.configFile)) as { customDir?: unknown };
      return typeof customDir === 'string' && path.isAbsolute(customDir) ? customDir : null;
    } catch {
      return null;
    }
  }

  private async drillsDir(): Promise<string | null> {
    const custom = await this.customDir();
    if (custom) return custom;
    const win64 = await this.tekkenDir();
    return win64 && path.join(win64, 'opendojo');
  }

  /** Real files only: `isFile()` is false for a symbolic link, so none can lead out of the folder. */
  private async drillNames(dir: string | null): Promise<string[]> {
    const entries = dir ? await fs.readdir(dir, { withFileTypes: true }).catch(() => []) : [];
    return entries.filter(entry => entry.isFile() && isDrillFilename(entry.name)).map(entry => entry.name);
  }

  async status(): Promise<OpenDojoStatus> {
    const tekkenWin64Dir = await this.tekkenDir();
    const customDir = await this.customDir();
    const drillsDir = await this.drillsDir();
    const dllDetected = !!tekkenWin64Dir && await hasOpenDojoDll(tekkenWin64Dir);
    return {
      // Saving a drill creates the opendojo folder, so an automatic folder alone proves nothing.
      installed: dllDetected || (!!customDir && await isDirectory(customDir)),
      dllDetected, tekkenWin64Dir, drillsDir, customDir,
      drillCount: (await this.drillNames(drillsDir)).length,
    };
  }

  /** Null goes back to automatic detection. */
  async setCustomDir(input: unknown): Promise<void> {
    const customDir = input === null ? null : await resolveCustomDir(input);
    const temp = `${this.configFile}.${process.pid}.tmp`;
    await fs.mkdir(path.dirname(this.configFile), { recursive: true });
    await fs.writeFile(temp, JSON.stringify({ customDir }, null, 2));
    await fs.rename(temp, this.configFile);
  }

  /** Newest first. */
  async list(): Promise<OpenDojoLibraryEntry[]> {
    const dir = await this.drillsDir();
    const files = await Promise.all((await this.drillNames(dir)).map(async filename => ({
      filename, mtime: await fs.stat(path.join(dir!, filename)).then(stat => stat.mtimeMs, () => 0),
    })));
    files.sort((a, b) => b.mtime - a.mtime);
    const entries: OpenDojoLibraryEntry[] = [];
    for (const file of files.slice(0, MAX_LISTED)) {
      const drill = await this.readDrill(file.filename).then(result => result.drill, () => null);
      entries.push({
        ...file, valid: !!drill,
        name: drill?.name || file.filename.slice(0, -OPENDOJO_EXTENSION.length),
        character: drill?.character ?? 'unknown', slots: drill?.recordings.length ?? 0,
      });
    }
    return entries;
  }

  private async read(filename: unknown): Promise<{ filename: string; content: string }> {
    if (!isDrillFilename(filename)) throw new OpenDojoFileError('invalid_name', 400);
    const dir = await this.drillsDir();
    const file = dir && path.join(dir, filename);
    const stat = file ? await fs.lstat(file).catch(() => null) : null;
    if (!file || !stat?.isFile()) throw new OpenDojoFileError('not_found', 404);
    if (stat.size > OPENDOJO_LIMITS.textBytes) throw new OpenDojoFileError('too_large', 413);
    return { filename, content: await fs.readFile(file, 'utf8') };
  }

  async readDrill(filename: unknown): Promise<{ filename: string; content: string; drill: OpenDojoDrill }> {
    const file = await this.read(filename);
    const parsed = parseOpenDojoDrill(file.content);
    if (!parsed.ok) throw new OpenDojoFileError('invalid_drill', 422);
    return { ...file, drill: parsed.drill };
  }

  /** Never replaces a file: as in OpenDojo, a taken name gets `_2`, `_3`… Saving the same drill twice keeps one file. */
  async export(filename: unknown, content: unknown): Promise<{ filename: string; path: string }> {
    if (!isExportFilename(filename)) throw new OpenDojoFileError('invalid_name', 400);
    if (typeof content !== 'string') throw new OpenDojoFileError('invalid_drill', 400);
    if (Buffer.byteLength(content) > MAX_EXPORT_BYTES) throw new OpenDojoFileError('too_large', 413);
    if (!parseOpenDojoDrill(content).ok) throw new OpenDojoFileError('invalid_drill', 400);

    const dir = await this.drillsDir();
    if (!dir) throw new OpenDojoFileError('no_folder', 409);
    // Not recursive: only the last folder may be new, so an uninstalled game does not come back as empty folders.
    await fs.mkdir(dir).catch(() => {});
    if (!await isDirectory(dir)) throw new OpenDojoFileError('no_folder', 409);

    const stem = filename.slice(0, -OPENDOJO_EXTENSION.length);
    for (let i = 1; i < 100; i++) {
      const name = stem + (i === 1 ? '' : `_${i}`) + OPENDOJO_EXTENSION;
      const file = path.join(dir, name);
      try {
        await fs.writeFile(file, content, { flag: 'wx' }); // Fails if anything is there, links included
        return { filename: name, path: file };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') break;
        const existing = await this.read(name).catch(() => null);
        if (existing?.content === content) return { filename: name, path: file };
      }
    }
    throw new OpenDojoFileError('write_failed', 500);
  }
}
