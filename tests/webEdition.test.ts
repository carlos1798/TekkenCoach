import { describe, expect, it } from 'vitest';
import { normalizeCommandKey } from '../shared/commandKey';
import { assetUrl } from '../src/lib/assets';

describe('Web edition shared helpers', () => {
  it('normalizes Tekken command keys consistently', () => {
    expect(normalizeCommandKey('d/f+2')).toBe('df+2');
    expect(normalizeCommandKey('WS+3,2')).toBe('ws3,2');
    expect(normalizeCommandKey('f,f,f+2')).toBe('fff+2');
    expect(normalizeCommandKey('FC+df+1')).toBe('fcdf+1');
  });

  it('resolves relative asset URLs safely without mangling absolute URLs', () => {
    expect(assetUrl('/fighters/paul.webp')).toMatch(/\/fighters\/paul\.webp$/);
    expect(assetUrl('/renders/paul.webp')).toMatch(/\/renders\/paul\.webp$/);
    expect(assetUrl('/ranks/god-of-destruction.png')).toMatch(/\/ranks\/god-of-destruction\.png$/);
    expect(assetUrl('https://buymeacoffee.com/maxpower69')).toBe('https://buymeacoffee.com/maxpower69');
  });
});
