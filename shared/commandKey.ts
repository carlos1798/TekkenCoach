/**
 * Canonical move command key normalizer (pure TypeScript, browser + Node safe).
 */
export function normalizeCommandKey(cmd: string): string {
  return cmd
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/d\/f/g, 'df')
    .replace(/d\/b/g, 'db')
    .replace(/u\/f/g, 'uf')
    .replace(/u\/b/g, 'ub')
    .replace(/^ws\+/, 'ws')
    .replace(/^fc\+/, 'fc')
    .replace(/^f,f\+/, 'ff+')
    .replace(/^f,f,f\+/, 'fff+');
}
