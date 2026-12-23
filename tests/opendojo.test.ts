import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CHARACTER_GUIDES } from '../data/characters/index.js';
import { buildAntiMatchupSession, buildMatchupReport } from '../server/matchupEngine.js';
import { findTekkenWin64, isDrillFilename, isExportFilename, OpenDojoBridge } from '../server/opendojo.js';
import {
  buildOpenDojoDrillFromMatchup, fromOpenDojoCharacter, generateOpenDojoDrill, normalizeRecordingName, OPENDOJO_LIMITS,
  OPENDOJO_ROSTER, openDojoSlug, parseOpenDojoDrill, summarizeRecording, synthesizeMove, SYNTH_FRAMES, toOpenDojoCharacter,
  totalFrames, type OpenDojoDrill, type OpenDojoRecording,
} from '../shared/opendojo.js';
import { orderPunishes } from '../shared/punishOrder.js';
import type { CharacterFrameDataPack } from '../shared/types.js';
import { PracticeSetupChecklist } from '../src/components/PracticeSetupChecklist';
import { LANGUAGE_IDS } from '../shared/languages.js';
import { OPENDOJO_DICTIONARIES, openDojoFailText, openDojoParseText, openDojoText, type OpenDojoTextKey } from '../src/lib/openDojoI18n';

function parsed(text: string): OpenDojoDrill {
  const result = parseOpenDojoDrill(text);
  if (!result.ok) throw new Error(`${result.error} on line ${result.line}: ${result.detail}`);
  return result.drill;
}
const failure = (text: string) => {
  const result = parseOpenDojoDrill(text);
  return result.ok ? null : result.error;
};

/** What OpenDojo's `encode_text` writes, with the cases its own tests cover: names, meta, dir_raw and a move list slot. */
const REAL_DRILL = `# OpenDojo drill
cloud_id:     5fa26b75-7ee3-4d75-af41-d7d54fe45e88
name:         Jin string #1 defense
description_format: pipe_lines
description: Practice #1: punish and repeat
description_line: |
description_line: |  Note: keep spacing
description_line: |# literal hashtag
description_line: |--- recording 9
author_handle: Author #1
character:    jin
cpu_side:     p2
recordings:   3
#
# === Editing this drill ===
# meta=NNNN  recorder metadata — DO NOT EDIT. Encodes engine state
#            Default (meta=20A0) is omitted.
#

--- recording 1
name:         Punish: df+1
events:       5
total_frames: 63
#
  n    .        30
  df   1         4   meta=3017
  n    .         9   meta=32A0
  n    1+2       8
  n    .        12   dir_raw=3 meta=20B1

--- recording 2
name:         slot 2
events:       1
total_frames: 12
#
  b    .        12

--- recording 3
name:         Move list
kind:         movelist
move_id:      123
`;

describe('reading OpenDojo files', () => {
  it('reads every part of an exported drill', () => {
    const drill = parsed(REAL_DRILL);
    expect(drill).toMatchObject({
      name: 'Jin string #1 defense', authorHandle: 'Author #1', character: 'jin', cpuSide: 'p2',
      description: 'Practice #1: punish and repeat\n\n  Note: keep spacing\n# literal hashtag\n--- recording 9',
    });
    expect(drill.recordings.map(r => [r.name, r.kind, r.events.length, r.moveId])).toEqual([
      ['Punish: df+1', 'live', 5, undefined], ['', 'live', 1, undefined], ['Move list', 'movelist', 0, 123],
    ]);
    expect(drill.recordings[0].events).toEqual([
      { direction: 'n', buttons: [], frames: 30 },
      { direction: 'df', buttons: ['1'], frames: 4, meta: '3017' },
      { direction: 'n', buttons: [], frames: 9, meta: '32A0' },
      { direction: 'n', buttons: ['1', '2'], frames: 8 },
      { direction: 'n', buttons: [], frames: 12, meta: '20B1', dirRaw: 3 },
    ]);
    expect(summarizeRecording(drill.recordings[0])).toBe('df+1,1+2');
  });

  it('reads the hand-written example of the OpenDojo README, with its old one-line description', () => {
    const drill = parsed([
      '# OpenDojo drill', 'name:         jin_string_defense', 'description:  block string mixups', 'character:    jin',
      'cpu_side:     p2', 'recordings:   3', '', '--- recording 1', 'name:         slot 1', 'events:       12',
      'total_frames: 180', '#', '  n    .       30', '  f    1+2      8',
    ].join('\r\n'));
    expect(drill).toMatchObject({ name: 'jin_string_defense', description: 'block string mixups' });
    expect(drill.recordings).toEqual([{
      name: '', kind: 'live', events: [{ direction: 'n', buttons: [], frames: 30 }, { direction: 'f', buttons: ['1', '2'], frames: 8 }],
    }]);
  });

  const slot = '--- recording 1\nname: slot 1\nn . 5\n';
  it('keeps the lenient cases OpenDojo accepts', () => {
    expect(parsed('description: First line\r\nSecond: line\r\n' + slot).description).toBe('First line\nSecond: line');
    expect(parsed('description: ' + 'x'.repeat(4096) + '\n' + slot).description).toHaveLength(4096);
    expect(parsed('new_key: 1\n--- anything\nnew_key: 2\n\tn  1+  0 mark=3 btn_raw=2 aux=0a # note\n').recordings[0].events)
      .toEqual([{ direction: 'n', buttons: ['1'], frames: 0, meta: '320A' }]);
    expect(parsed(slot).character).toBe('unknown');
  });

  it.each([
    ['empty', ''], ['empty', 'name: only a header\n'], ['header', 'unexpected prose\n' + slot],
    ['header', 'description: ok\ncharacter: jin\nunexpected prose\n' + slot],
    ['description', 'description: ' + 'x'.repeat(4097) + '\n' + slot],
    ['description', 'description: First\ndescription_line: missing delimiter\n' + slot],
    ['description', 'description: ok\nevil\0text\n' + slot],
    ['recordings', slot.repeat(9)], ['events', '--- recording 1\n' + 'n . 1\n'.repeat(1801)],
    ['recording', '--- recording 1\nkind: other\n'], ['recording', '--- recording 1\nkind: movelist\nmove_id: 123junk\n'],
    ['recording', '--- recording 1\nkind: movelist\nmove_id: 4294967296\n'],
    ...['n . 256', 'n . -1', 'n . 1.5', 'n . 18446744073709551617', 'n .', 'x . 5', 'N . 5', 'n 5 5', 'n +1 5', 'n 1++2 5', 'n . 1 note',
      'n . 1 meta=100000000000020A0', 'n . 1 mark=100000001', 'n . 1 aux=100', 'n . 1 meta=0x20', 'n . 1 META=20A0', 'n . 1 other=1',
    ].map(line => ['event', '--- recording 1\n' + line + '\n']),
  ])('rejects what OpenDojo rejects (%s)', (error, text) => {
    expect(failure(text)).toBe(error);
  });

  it('points at the line that fails', () => {
    expect(parseOpenDojoDrill('name: x\n--- recording 1\nn . 5\ninvalid . 5\n')).toEqual({
      ok: false, error: 'event', line: 4, detail: 'invalid . 5',
    });
  });

  it('limits slot names as OpenDojo does', () => {
    expect(normalizeRecordingName('風'.repeat(33))).toBe('風'.repeat(32));
    expect(normalizeRecordingName('👊'.repeat(33))).toBe('👊'.repeat(32));
    for (const code of [0, 0x1b, 0x85, 0x202e, 0x200b, 0xfeff, 0xd800]) {
      expect(normalizeRecordingName('ok' + String.fromCharCode(code) + 'evil')).toBe('ok');
    }
    expect(normalizeRecordingName('   ')).toBe('');
  });
});

describe('writing OpenDojo files', () => {
  it('keeps recorder metadata through a round trip', () => {
    const drill = parsed(REAL_DRILL);
    expect(parsed(generateOpenDojoDrill(drill))).toEqual(drill);
  });

  it('uses the columns of the encoder and never lets a name add a section', () => {
    const recordings: OpenDojoRecording[] = [{
      name: 'line\n--- recording 9', kind: 'live',
      events: [{ direction: 'df', buttons: ['2', '1'], frames: 300 }, { direction: 'n', buttons: [], frames: 0 }],
    }];
    const text = generateOpenDojoDrill({ name: 'a\r\n--- recording 9', character: '', recordings });
    expect(text).toMatch(/^# OpenDojo drill\nname: {9}a {2}--- recording 9\n/);
    expect(text).toContain('character:    unknown\nrecordings:   1\n');
    expect(text).toContain('name:         line\nevents:       3\ntotal_frames: 300\n#\n  df   1+2     255\n  df   1+2      45\n  n    .         0\n');
    expect(parsed(text).recordings).toHaveLength(1);
  });

  it('refuses drills OpenDojo could not load', () => {
    const event = { direction: 'n' as const, buttons: [], frames: 1 };
    const live = (events = [event]): OpenDojoRecording => ({ name: '', kind: 'live', events });
    const write = (spec: Partial<OpenDojoDrill>) => () => generateOpenDojoDrill({ name: '', character: 'jin', recordings: [live()], ...spec });
    expect(write({})).not.toThrow();
    expect(write({ recordings: [] })).toThrow();
    expect(write({ recordings: Array(9).fill(live()) })).toThrow();
    expect(write({ recordings: [live(Array(1801).fill(event))] })).toThrow();
    expect(write({ recordings: [live([{ ...event, frames: 1.5 }])] })).toThrow();
    expect(write({ recordings: [{ name: '', kind: 'movelist', events: [] }] })).toThrow();
    expect(write({ character: 'jin\nrecordings: 9' })).toThrow();
    expect(write({ cpuSide: 'p3' })).toThrow();
    expect(write({ description: 'x'.repeat(4097) })).toThrow();
  });

  it('names files like OpenDojo', () => {
    expect(['Jin String Defense', 'ff+3   sweep!', '', '風'].map(openDojoSlug)).toEqual(['jin_string_defense', 'ff_3_sweep', 'drill', 'drill']);
  });
});

describe('fighters', () => {
  it('maps all 43 to a different OpenDojo name and back', () => {
    expect(CHARACTER_GUIDES).toHaveLength(43);
    const names = CHARACTER_GUIDES.map(guide => toOpenDojoCharacter(guide.id));
    expect(names).not.toContain(null);
    expect(new Set(names).size).toBe(43);
    expect(names.map(name => fromOpenDojoCharacter(name!))).toEqual(CHARACTER_GUIDES.map(guide => guide.id));
    // The two OpenDojo fighters we have no guide for
    expect(OPENDOJO_ROSTER.filter(name => !names.includes(name))).toEqual(['azazel', 'yujiro']);
  });

  it('keeps the game ids of the irregular names', () => {
    const ids = { 'paul': 0, 'jack-8': 10, 'devil-jin': 12, 'armor-king': 39, 'miary-zo': 40, 'kunimitsu': 41, 'bob': 42, 'roger-jr': 43 };
    for (const [id, position] of Object.entries(ids)) expect(OPENDOJO_ROSTER.indexOf(toOpenDojoCharacter(id)!)).toBe(position);
    for (const name of ['unknown', 'unknown_60', 'practice_dummy', '', 'Jin']) expect(fromOpenDojoCharacter(name)).toBeNull();
    expect(toOpenDojoCharacter('gon')).toBeNull();
  });
});

describe('synthesizeMove', () => {
  /** The inputs between the lead-in and the guard, as "dir buttons frames". */
  function inputs(notation: string) {
    const result = synthesizeMove(notation);
    if (!result.ok) return result.reason;
    const lines = result.events.map(e => `${e.direction} ${e.buttons.join('+') || '.'} ${e.frames}`);
    const { leadIn, settle, guard, reset } = SYNTH_FRAMES;
    expect(lines[0]).toBe(`n . ${leadIn}`);
    expect(lines.splice(-3)).toEqual([`n . ${settle}`, `b . ${guard}`, `n . ${reset}`]);
    return lines.slice(1).join(', ');
  }

  it.each([
    ['1', 'n 1 3'], ['df+2', 'df 2 3'], ['d/f+2', 'df 2 3'], ['db+4', 'db 4 3'], ['1+2', 'n 1+2 3'],
    ['1,1,2', 'n 1 3, n . 9, n 1 3, n . 9, n 2 3'], ['b+1,2', 'b 1 3, n . 9, n 2 3'], ['f+2,d+1', 'f 2 3, n . 9, d 1 3'],
    ['f,f+2', 'f . 3, n . 3, f 2 3'], ['f,F+3+4', 'f . 3, n . 3, f 3+4 3'], ['f,f,f+3', 'f . 3, n . 3, f . 3, n . 3, f 3 3'],
    ['qcf+2', 'd . 3, df . 3, f 2 3'], ['d,df,f+2', 'd . 3, df . 3, f 2 3'], ['qcb+1', 'd . 3, db . 3, b 1 3'],
    ['f,n,b+2', 'f . 3, n . 3, b 2 3'],
    ['ws1,2', 'd . 24, n . 3, n 1 3, n . 9, n 2 3'], ['WS+3', 'd . 24, n . 3, n 3 3'], ['FC.df+1', 'd . 24, df 1 3'],
  ])('%s', (notation, expected) => {
    expect(inputs(notation)).toBe(expected);
  });

  it('separates the wind god fist, which is punishable, from the electric', () => {
    expect(inputs('f,n,d,df+2')).toBe('f . 3, n . 3, d . 3, df . 3, df 2 3');
    expect(inputs('f,n,d,df:2')).toBe('f . 3, n . 3, d . 3, df 2 3');
  });

  it.each([
    ['BT.3', 'stance'], ['SS.1', 'stance'], ['H.2+3', 'stance'], ['FC.1', 'stance'], ['(Back to wall).b,b,UB', 'stance'], ['1,2,F', 'stance'],
    ['uf,n,4', 'timing'], ['1,2:4', 'timing'], ['1+4:df+1', 'timing'], ['1~2', 'timing'], ['b+2*', 'timing'], ['1,2,1,4', 'timing'],
    ['Left throw', 'unknown'], ['', 'unknown'], ['5', 'unknown'], ['toString', 'unknown'],
  ])('leaves %s out (%s)', (notation, reason) => {
    expect(inputs(notation)).toBe(reason);
  });

  it('summarises recordings that people made', () => {
    const events = (lines: string) => parsed('--- recording 1\n' + lines.replaceAll(', ', '\n') + '\n').recordings[0];
    expect(summarizeRecording(events('n . 20, n 1 1, n 1+2 6, n . 60, d . 2, df . 2, f 2 5'))).toBe('1+2 > qcf+2');
    expect(summarizeRecording(events('b . 200, n . 5, b . 90'))).toBe('');
    expect(summarizeRecording(events('n 1 3, n . 3, '.repeat(100) + 'n . 1'))).toMatch(/^1(,1){40}…$/);
  });
});

const guide = (id: string) => CHARACTER_GUIDES.find(c => c.id === id)!;
const pack = (id: string) => JSON.parse(
  fs.readFileSync(path.join('data', 'generated', 'framedata', `${id}.json`), 'utf8')) as CharacterFrameDataPack;
const command = (text: string) => text.toLowerCase().replace(/^d,df,f\+/, 'qcf+').replace(/^ws\+/, 'ws');

describe('drills from a matchup', () => {
  it.each(['jin', 'kazuya', 'dragunov', 'reina', 'king'])('Paul vs %s survives the trip through the parser', id => {
    const [player, opponent] = [guide('paul'), guide(id)];
    const report = buildMatchupReport(player, opponent, pack(id));
    const drill = buildOpenDojoDrillFromMatchup(player, opponent, report);
    const read = parsed(drill.text);

    expect(drill.slots).toHaveLength(8);
    expect(drill.slots.some(({ row }) => row.stance === 'crouching')).toBe(true);
    expect(read).toMatchObject({ name: drill.name, character: toOpenDojoCharacter(id), cpuSide: 'p2' });
    expect(read.recordings.map(summarizeRecording)).toEqual(drill.slots.map(({ row }) => command(row.command)));
    for (const [index, recording] of read.recordings.entries()) {
      const { row, frames } = drill.slots[index];
      expect(recording.name.startsWith(`${row.command} (${row.onBlock})`)).toBe(true);
      expect(totalFrames(recording.events)).toBe(frames);
      expect(recording.events.at(-2)).toEqual({ direction: 'b', buttons: [], frames: SYNTH_FRAMES.guard });
      expect(recording.events.every(event => event.meta === undefined)).toBe(true);
    }
    expect(read.description).toContain('not recorded in the game');
    expect(isExportFilename(drill.filename)).toBe(true);
    // OpenDojo Cloud's limits, in case the player shares it
    expect(read.description.length).toBeLessThanOrEqual(1000);
    expect(drill.text.length).toBeLessThan(64 * 1024);
  });

  it('records the moves of the Anti-X session first', () => {
    const [player, opponent] = [guide('paul'), guide('dragunov')];
    const report = buildMatchupReport(player, opponent, pack('dragunov'));
    const session = buildAntiMatchupSession(player, opponent, report, 10);
    const drill = buildOpenDojoDrillFromMatchup(player, opponent, report);
    const skipped = new Set(drill.skipped.map(s => s.command));
    const trained = orderPunishes(report.punishMatrix).slice(0, 4).map(row => row.command);
    expect(session.scenarios.map(s => trained.findIndex(move => s.title.includes(` ${move} (`)))).toEqual([0, 1, 2, 3]);
    const expected = trained.filter(move => !skipped.has(move));
    expect(drill.slots.slice(0, expected.length).map(s => s.row.command)).toEqual(expected);
  });

  it('fills at least one slot against every fighter and explains the rest', () => {
    for (const opponent of CHARACTER_GUIDES) {
      const report = buildMatchupReport(guide('paul'), opponent, pack(opponent.id));
      const drill = buildOpenDojoDrillFromMatchup(guide('paul'), opponent, report);
      expect(drill.slots.length, opponent.id).toBeGreaterThanOrEqual(4);
      expect(parsed(drill.text).character).toBe(toOpenDojoCharacter(opponent.id));
      for (const { command: move } of drill.skipped) expect(synthesizeMove(move).ok).toBe(false);
    }
  });

  it('handles a matchup without punishes, a slot limit and the wrong report', () => {
    const [player, opponent] = [guide('paul'), guide('jin')];
    const report = buildMatchupReport(player, opponent, pack('jin'));
    const none = { ...report, punishMatrix: { standing: [], crouching: [] } };
    expect(buildOpenDojoDrillFromMatchup(player, opponent, none)).toMatchObject({ slots: [], text: '' });
    expect(buildOpenDojoDrillFromMatchup(player, opponent, report, { maxSlots: 2 }).slots).toHaveLength(2);
    expect(() => buildOpenDojoDrillFromMatchup(opponent, player, report)).toThrow();
  });
});

describe('file bridge', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tekkencoach-opendojo-'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const drill = generateOpenDojoDrill({
    name: 'Test', character: 'jin', recordings: [{ name: '', kind: 'live', events: [{ direction: 'n', buttons: ['1'], frames: 5 }] }],
  });
  let steam: string;
  let win64: string;
  let bridge: OpenDojoBridge;
  let count = 0;

  /** A Steam folder whose second library holds Tekken 8. */
  beforeEach(() => {
    const base = path.join(root, String(count++));
    steam = path.join(base, 'Steam');
    const library = path.join(base, 'Games');
    win64 = path.join(library, 'steamapps', 'common', 'TEKKEN 8', 'Polaris', 'Binaries', 'Win64');
    fs.mkdirSync(path.join(steam, 'steamapps'), { recursive: true });
    fs.mkdirSync(win64, { recursive: true });
    fs.writeFileSync(path.join(steam, 'steamapps', 'libraryfolders.vdf'),
      `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${steam.replaceAll('\\', '\\\\')}"\n\t\t"apps" { "228980" "264056838" }\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${library.replaceAll('\\', '\\\\')}"\n\t}\n}\n`);
    fs.writeFileSync(path.join(library, 'steamapps', 'appmanifest_1778820.acf'), '"AppState"\n{\n\t"appid"\t\t"1778820"\n\t"installdir"\t\t"TEKKEN 8"\n}\n');
    bridge = new OpenDojoBridge({ dataDir: path.join(base, 'data'), env: { TEKKENCOACH_STEAM_DIR: steam } });
  });
  const drillsDir = () => path.join(win64, 'opendojo');

  it('finds the game in any Steam library', async () => {
    expect(await findTekkenWin64([steam])).toBe(win64);
    expect(await findTekkenWin64([path.join(root, 'nothing')])).toBeNull();
    const manifest = path.join(win64, '..', '..', '..', '..', '..', 'appmanifest_1778820.acf');
    fs.writeFileSync(manifest, '"installdir" "..\\..\\elsewhere"');
    expect(await findTekkenWin64([steam])).toBeNull();
  });

  it('tells OpenDojo apart from another dinput8.dll', async () => {
    expect(await bridge.status()).toEqual({
      installed: false, dllDetected: false, tekkenWin64Dir: win64, drillsDir: drillsDir(), customDir: null, drillCount: 0,
    });
    fs.writeFileSync(path.join(win64, 'dinput8.dll'), 'MZ Ultimate ASI Loader (other mod)');
    expect(await bridge.status()).toMatchObject({ installed: false, dllDetected: false });
    fs.writeFileSync(path.join(win64, 'dinput8.dll'), 'MZ\0\0# OpenDojo drill\n\0');
    expect(await bridge.status()).toMatchObject({ installed: true, dllDetected: true });
  });

  it('exports, lists and reads drills', async () => {
    expect(fs.existsSync(drillsDir())).toBe(false);
    expect(await bridge.export('my_drill.drill.txt', drill)).toEqual({
      filename: 'my_drill.drill.txt', path: path.join(drillsDir(), 'my_drill.drill.txt'),
    });
    expect(await bridge.export('my_drill.drill.txt', drill)).toMatchObject({ filename: 'my_drill.drill.txt' }); // Same content
    expect(await bridge.export('my_drill.drill.txt', drill + '#\n')).toMatchObject({ filename: 'my_drill_2.drill.txt' });
    expect(fs.readFileSync(path.join(drillsDir(), 'my_drill.drill.txt'), 'utf8')).toBe(drill);

    for (const name of ['readme.txt', 'old.drill', 'UPPER.DRILL.TXT']) fs.writeFileSync(path.join(drillsDir(), name), drill);
    fs.writeFileSync(path.join(drillsDir(), 'broken.drill.txt'), 'not a drill');
    const list = await bridge.list();
    expect(list.map(entry => entry.filename).sort()).toEqual(['broken.drill.txt', 'my_drill.drill.txt', 'my_drill_2.drill.txt']);
    expect(list.find(entry => entry.filename === 'my_drill.drill.txt')).toMatchObject({ valid: true, name: 'Test', character: 'jin', slots: 1 });
    expect(list.find(entry => entry.filename === 'broken.drill.txt')).toMatchObject({ valid: false, name: 'broken', slots: 0 });
    expect(await bridge.status()).toMatchObject({ installed: false, drillCount: 3 }); // Our own folder is not an install

    expect(await bridge.readDrill('my_drill.drill.txt')).toMatchObject({ content: drill, drill: { character: 'jin' } });
    await expect(bridge.readDrill('broken.drill.txt')).rejects.toMatchObject({ code: 'invalid_drill' });
    await expect(bridge.readDrill('missing.drill.txt')).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });

  it.each([
    '../evil.drill.txt', '..\\evil.drill.txt', '..drill.txt', 'a/b.drill.txt', 'a\\b.drill.txt', '/etc/x.drill.txt', 'C:\\x.drill.txt',
    'C:x.drill.txt', '\\\\server\\share\\x.drill.txt', 'x.drill.txt:stream.drill.txt', 'x\0.drill.txt', 'CON.drill.txt', 'com1.drill.txt',
    '.drill.txt', 'x.drill', 'x.txt', 'x.exe', 'x.drill.txt.exe', 'x.drill.txt ', '', 'a'.repeat(200) + '.drill.txt',
    undefined, null, 7, ['x.drill.txt'], { length: 5 },
  ])('refuses the file name %j', async name => {
    expect(isDrillFilename(name)).toBe(false);
    await expect(bridge.export(name, drill)).rejects.toMatchObject({ code: 'invalid_name', status: 400 });
    await expect(bridge.readDrill(name)).rejects.toMatchObject({ code: 'invalid_name', status: 400 });
    expect(fs.existsSync(drillsDir())).toBe(false);
  });

  it('writes nothing but valid drills under names of its own', async () => {
    await expect(bridge.export('_autosave_jin.drill.txt', drill)).rejects.toMatchObject({ code: 'invalid_name' });
    await expect(bridge.export('x.drill.txt', 'MZ')).rejects.toMatchObject({ code: 'invalid_drill' });
    await expect(bridge.export('x.drill.txt', { toString: () => drill })).rejects.toMatchObject({ code: 'invalid_drill' });
    await expect(bridge.export('x.drill.txt', drill + '#'.repeat(512 * 1024))).rejects.toMatchObject({ code: 'too_large', status: 413 });
    expect(fs.existsSync(drillsDir())).toBe(false);
    const away = new OpenDojoBridge({ dataDir: path.join(root, 'away'), env: { TEKKENCOACH_STEAM_DIR: '' } });
    expect(await away.status()).toMatchObject({ tekkenWin64Dir: null, drillsDir: null, drillCount: 0 });
    await expect(away.export('x.drill.txt', drill)).rejects.toMatchObject({ code: 'no_folder', status: 409 });
  });

  it('does not follow links out of the folder', async () => {
    const secret = path.join(root, 'secret.drill.txt');
    fs.writeFileSync(secret, drill);
    fs.mkdirSync(drillsDir());
    const link = path.join(drillsDir(), 'link.drill.txt');
    try {
      fs.symlinkSync(secret, link);
    } catch {
      fs.symlinkSync(root, link, 'junction'); // Without developer mode, Windows only allows links to folders
    }
    expect(await bridge.list()).toEqual([]);
    await expect(bridge.readDrill('link.drill.txt')).rejects.toMatchObject({ code: 'not_found' });
    await bridge.export('link.drill.txt', drill + '#\n').catch(() => {});
    expect(fs.readFileSync(secret, 'utf8')).toBe(drill);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
  });

  it('uses a folder chosen by the player until it is reset', async () => {
    const custom = path.join(root, `custom-${count}`);
    fs.mkdirSync(custom);
    await bridge.setCustomDir(` "${custom}" `);
    const realCustom = fs.realpathSync.native(custom);
    expect(await bridge.status()).toMatchObject({ installed: true, customDir: realCustom, drillsDir: realCustom });
    await bridge.export('x.drill.txt', drill);
    expect(fs.readdirSync(custom)).toEqual(['x.drill.txt']);
    await bridge.setCustomDir(null);
    expect(await bridge.status()).toMatchObject({ customDir: null, drillsDir: drillsDir() });

    fs.writeFileSync(path.join(win64, 'Polaris-Win64-Shipping.exe'), '');
    await bridge.setCustomDir(win64); // The game folder stands for its opendojo subfolder
    expect(path.basename((await bridge.status()).drillsDir!)).toBe('opendojo');
  });

  it.each(['', 'relative', '..', '\\\\server\\share', '//server/share', '\\\\?\\C:\\Windows', undefined, 5, path.join(root, 'missing'), path.join(root, 'a\0b')])(
    'refuses the folder %j', async dir => {
      await expect(bridge.setCustomDir(dir)).rejects.toMatchObject({ code: 'invalid_dir', status: 400 });
      expect((await bridge.status()).customDir).toBeNull();
    });
});

describe('OpenDojo texts', () => {
  const keys = Object.keys(OPENDOJO_DICTIONARIES.en) as OpenDojoTextKey[];
  const holes = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();

  it('covers the seven languages', () => {
    expect(Object.keys(OPENDOJO_DICTIONARIES).sort()).toEqual([...LANGUAGE_IDS].sort());
  });

  it.each(LANGUAGE_IDS)('%s has every key, with the same placeholders', id => {
    const dictionary = OPENDOJO_DICTIONARIES[id];
    expect(Object.keys(dictionary).sort()).toEqual([...keys].sort());
    for (const key of keys) {
      expect(dictionary[key].trim(), key).not.toBe('');
      expect(holes(dictionary[key]), key).toEqual(holes(OPENDOJO_DICTIONARIES.en[key]));
    }
    for (const key of ['F12', 'Drills', 'Replace']) expect(dictionary.loadHint).toContain(key);
  });

  it('has a text for every failure', () => {
    expect(openDojoFailText('en', 'invalid_dir')).toContain('folder');
    expect(openDojoFailText('en', 'anything else')).toBe(openDojoText('en', 'fail_write_failed'));
    expect(openDojoParseText('es', 'event', 7)).toContain('7');
    expect(openDojoParseText('en', 'events')).toContain(String(OPENDOJO_LIMITS.events));
  });
});

describe('practice checklist', () => {
  const render = (action: string, matchupOpponentId?: string) => renderToStaticMarkup(h(PracticeSetupChecklist, {
    dummySetup: { action, guard: 'Off', position: 'Midscreen' }, kind: 'scenario', hudSynced: false, menuKeys: {}, matchupOpponentId,
  }));
  it('offers OpenDojo only when the dummy has to attack', () => {
    expect(render('Graba a Jin haciendo df+2', 'jin')).toContain(OPENDOJO_DICTIONARIES.es.checklistMatchup);
    expect(render('Repeat Unsafe -12 Move')).toContain('OpenDojo');
    expect(render('Standing')).not.toContain('OpenDojo');
  });
});
