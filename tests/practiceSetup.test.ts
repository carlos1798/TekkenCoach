import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { classifyPracticeSetup } from '../src/components/PracticeSetupChecklist';

const standing = { action: 'Stand', guard: 'Off', position: 'Midscreen' };

describe('classifyPracticeSetup', () => {
  it('resets the follow-up guard and counter for a standing dummy', () => {
    expect(classifyPracticeSetup(standing, 'combo')).toEqual({
      autoConfigured: [
        'Opponent Actions → Standing',
        'Action After a Hit or Block → Not Set',
        'Player Counter → Not Set',
        'Restart Position → Default 1 (Midscreen)',
        'Quick Restart V+J',
      ],
      manualSteps: [],
      recommendPunishmentTraining: false,
    });
  });

  it('blocks from the second hit and leaves the unsafe move to Record/Repeat', () => {
    const result = classifyPracticeSetup(
      { ...standing, action: 'Repeat Unsafe -12 Move', guard: 'Guard All (2nd)' }, 'scenario',
    );
    expect(result.autoConfigured).toContain('Opponent Actions → Standing');
    expect(result.autoConfigured).toContain('Action After a Hit or Block → Block All');
    expect(result.manualSteps.join(' ')).toMatch(/Record.*-12.*Repeat/);
    expect(result.recommendPunishmentTraining).toBe(true);
  });

  it('recommends official training for a repeated -13 low even outside punish scenarios', () => {
    const result = classifyPracticeSetup(
      { ...standing, action: 'Repeat -13 Low', guard: 'Crouch Block' }, 'defense',
    );
    expect(result.autoConfigured).toContain('Opponent Actions → Crouching Block');
    expect(result.autoConfigured.join(' ')).not.toContain('Action After');
    expect(result.manualSteps.join(' ')).toMatch(/bajo.*-13/);
    expect(result.recommendPunishmentTraining).toBe(true);
  });

  it('automates wall position but leaves the wall splat to the player', () => {
    const result = classifyPracticeSetup(
      { ...standing, action: 'Wall Splat State', position: 'At Wall' }, 'wall',
    );
    expect(result.autoConfigured).toContain('Restart Position → Wall');
    expect(result.manualSteps.join(' ')).toMatch(/Wall Splat/);
    expect(result.recommendPunishmentTraining).toBe(false);
  });

  it('enables Counter Hit and reflects custom restart keys', () => {
    const result = classifyPracticeSetup(
      { ...standing, counterHit: true }, 'combo', { restartMod: 'KeyA', confirm: 'KeyU' },
    );
    expect(result.autoConfigured).toContain('Player Counter → Counter Hit');
    expect(result.autoConfigured).toContain('Quick Restart A+U');
    expect(result.manualSteps).toEqual([]);
  });

  it('recommends the official mode by kind independently of the dummy action', () => {
    const result = classifyPracticeSetup(standing, 'punish');
    expect(result.recommendPunishmentTraining).toBe(true);
    expect(result.manualSteps.join(' ')).toContain('Punishment Training');
  });

  it.each(['Sidestepping Dummy', 'Whiffing Midrange Move', 'Repeat Low Poke'])(
    'explains manual recording for %s without changing ordinary Guard All', (action) => {
      const result = classifyPracticeSetup({ ...standing, action, guard: 'Guard All' }, 'scenario');
      expect(result.autoConfigured).toContain('Opponent Actions → Block All');
      expect(result.manualSteps.join(' ')).toMatch(/Record.*Repeat/);
      expect(result.recommendPunishmentTraining).toBe(false);
    },
  );
});

// The scripts load user32, so these only run on Windows. They send no keys and read no screen.
const hasPython = process.platform === 'win32' && spawnSync('python', ['-c', 'import PIL, numpy']).status === 0;
it.skipIf(!hasPython).each([
  ['aborts Auto-Setup as soon as Tekken 8 loses the focus', 'PracticeFocusTests'],
  ['reads the Attack Info HUD in every supported language', 'HudOcrTests'],
  ['keeps accented Windows usernames in commands', 'PipeTests'],
  ['ignores hotkeys in other apps and never captures the desktop', 'HotkeyTests'],
  ['follows the input device in use', 'InputArbiterTests'],
  ['replaces a dead or hung OCR worker', 'OcrWorkerTests'],
])('telemetry %s', (_name, suite) => {
  const run = spawnSync('python', ['telemetry/test_telemetry.py', suite], { encoding: 'utf8' });
  expect(run.status, run.stderr).toBe(0);
}, 60_000);
