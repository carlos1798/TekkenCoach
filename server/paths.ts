import path from 'node:path';

/**
 * - rootDir: read-only app files (`dist/`, `public/`, `data/`, `telemetry/`).
 * - dataDir: everything we write (progress, captures, caches).
 * The browser workflow runs from the repo, so cwd is the fallback. The desktop shell sets both variables.
 */
export function resolvePaths(env: NodeJS.ProcessEnv, cwd: string) {
  const rootDir = path.resolve(cwd, env.TEKKENCOACH_ROOT?.trim() || '.');
  const dataDir = path.resolve(cwd, env.TEKKENCOACH_DATA_DIR?.trim() || path.join(rootDir, '.cache'));
  return { rootDir, dataDir };
}

export const { rootDir: ROOT_DIR, dataDir: DATA_DIR } = resolvePaths(process.env, process.cwd());
