export const isWebEdition = import.meta.env.VITE_WEB_EDITION === 'true';

export const DESKTOP_RELEASES_URL = 'https://github.com/carlos1798/TekkenCoach/releases/latest';
export const SUPPORT_URL = 'https://buymeacoffee.com/maxpower69';
export const REPOSITORY_URL = 'https://github.com/carlos1798/TekkenCoach';

/**
 * Resolves root-relative public asset paths (`/fighters/...`, `/ranks/...`, `/data/...`)
 * against Vite's `BASE_URL`, so both local `/` and GitHub Pages `/TekkenCoach/` work seamlessly.
 */
export function assetUrl(inputPath: string): string {
  if (!inputPath) return inputPath;
  if (/^(?:https?:|data:|blob:)/i.test(inputPath)) return inputPath;
  const base = (import.meta.env.BASE_URL || '/').replace(/\/+$/, '');
  const clean = inputPath.replace(/^\/+/, '');
  return base ? `${base}/${clean}` : `/${clean}`;
}
