import type { IncomingHttpHeaders } from 'node:http';

const VITE_HOSTS = ['localhost:5173', '127.0.0.1:5173'];

export interface LocalServer {
  port: number;
  /** Also trust the Vite dev server, which proxies `/api` and `/ws` to us. */
  dev?: boolean;
}

/**
 * Listening on loopback does not keep web pages out: any site can POST to 127.0.0.1, and a rebound
 * DNS name can even read the replies. The Host check stops rebinding, the Origin check everything else.
 * Requests without an Origin come from the desktop shell, a typed URL or our own page's GETs.
 */
export function isAllowedLocalRequest(
  headers: Pick<IncomingHttpHeaders, 'host' | 'origin'>, { port, dev = false }: LocalServer,
): boolean {
  const hosts = ['127.0.0.1', 'localhost', `127.0.0.1:${port}`, `localhost:${port}`];
  const origins = [
    `http://127.0.0.1:${port}`, `http://localhost:${port}`, 'http://tauri.localhost', 'tauri://localhost',
  ];
  if (dev) {
    hosts.push(...VITE_HOSTS); // Vite forwards the browser's own Host when it proxies /ws
    origins.push(...VITE_HOSTS.map(host => `http://${host}`));
  }
  const { host, origin } = headers;
  return host !== undefined && hosts.includes(host.toLowerCase()) &&
    (origin === undefined || origins.includes(origin.toLowerCase()));
}

/**
 * True for `npm run dev` and `npm run tauri:dev`, which run the server from source. `npm start` and the
 * bundled desktop server are not dev, so an unrelated project on port 5173 cannot reach them.
 */
export function isDevServer(env: NodeJS.ProcessEnv, entry: string): boolean {
  return entry.endsWith('.ts') && env.NODE_ENV !== 'production' &&
    (env.npm_lifecycle_event === 'dev' || Boolean(env.TEKKENCOACH_DESKTOP) || env.TEKKENCOACH_DEV === '1');
}
