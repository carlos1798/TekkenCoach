import { execFile, type ExecFileException } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface CodexCommand {
  file: string;
  /** Goes before the real arguments, e.g. the npm package's script when `file` is Node. */
  args: string[];
  /** What the user would recognise as their Codex install. */
  source: string;
}

/** Reads the script out of an npm/pnpm `codex.cmd`, e.g. `"%dp0%\node_modules\@openai\codex\bin\codex.js"`. */
function shimScript(shim: string): string | null {
  try {
    const match = /"%(?:~dp0|dp0%)\\?([^"%]+\.[cm]?js)"/i.exec(fs.readFileSync(shim, 'utf8'));
    const script = match && path.join(path.dirname(shim), ...match[1].split('\\'));
    return script && fs.existsSync(script) ? script : null;
  } catch {
    return null;
  }
}

/**
 * Windows has two installs: the native `codex.exe` and npm's `codex.cmd`. Node only runs a .cmd through a
 * shell, where a quote in an argument could start another command, so we run the shim's script with Node.
 */
export function resolveCodexCommand(env: NodeJS.ProcessEnv = process.env, platform = process.platform): CodexCommand {
  if (platform !== 'win32') return { file: 'codex', args: [], source: 'codex' };
  for (const entry of (env.PATH ?? env.Path ?? '').split(';')) {
    const dir = entry.trim().replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir)) continue;
    const exe = path.join(dir, 'codex.exe');
    if (fs.existsSync(exe)) return { file: exe, args: [], source: exe };
    const shim = path.join(dir, 'codex.cmd');
    const script = shimScript(shim);
    if (script) return { file: process.execPath, args: [script], source: shim };
  }
  return { file: 'codex.exe', args: [], source: 'codex.exe' };
}

/** Runs Codex with the prompt on stdin and resolves to its stdout. Never goes through a shell. */
export function runCodex(
  args: string[], prompt: string, options: { timeout: number; maxBuffer: number; cwd?: string },
  command = resolveCodexCommand(),
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(command.file, [...command.args, ...args], { ...options, windowsHide: true },
      (error: ExecFileException | null, stdout, stderr) => {
        if (!error) return resolve(stdout);
        if (stderr?.trim()) error.message = stderr.trim();
        reject(error);
      });
    // Codex can exit without reading its input (bad login, old version). Unhandled, that EPIPE would
    // end the server; the callback above already reports the failure.
    child.stdin?.on('error', () => {});
    child.stdin?.end(prompt);
  });
}
