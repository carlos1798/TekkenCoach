import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHARACTER_GUIDES, getCharacterById } from '../data/characters/index.js';
import { LANGUAGE_IDS } from '../shared/languages.js';
import type { CharacterFrameDataPack } from '../shared/types.js';
import { PunishQuizView } from '../src/components/PunishQuizView';
import { I18nProvider } from '../src/i18n';
import {
  buildDailyQuiz, buildDrillQuestion, buildReviewQuestion, challengeNumber, clearMissed, currentStreak,
  dailyOpponents, dailyRecord, dueReviews, emptyQuizStore, gradeAnswer, ICONIC_OPPONENTS, loadQuizStore,
  parseQuizStore, punishableMoves, QUIZ_STORAGE_KEY, recordDailyAnswer, recordReview, reportQuestionUrl,
  SAFE_OPTION_ID, saveQuizStore, seededRng, shareText, shortName, summarize, utcDate,
  type QuizQuestion, type QuizResult,
} from '../src/lib/punishQuiz';
import { PUNISH_QUIZ_TEXT, quizTranslator, type QuizTextKey } from '../src/lib/punishQuizI18n';

const packs = new Map<string, CharacterFrameDataPack>(CHARACTER_GUIDES.map(({ id }) =>
  [id, JSON.parse(readFileSync(`data/generated/framedata/${id}.json`, 'utf8'))]));
const guide = (id: string) => getCharacterById(id)!;
const daily = (id: string, date: string) => buildDailyQuiz(guide(id), CHARACTER_GUIDES, packs, date);
const DAY = 86_400_000;

const right: QuizResult = { pick: 'x', grade: 'optimal', credit: 1 };
const wrong: QuizResult = { pick: 'y', grade: 'blocked', credit: 0 };

function checkQuestion(question: QuizQuestion) {
  const { options, optimal, onBlock, stance, playerId, opponentId, command } = question;
  const label = `${playerId} vs ${question.id}`;
  const player = guide(playerId);
  const row = packs.get(opponentId)!.moves.find(m => m.command === command)!;

  // The blocked move is real, clearly punishable data.
  expect(row.onBlock, label).toMatch(stance === 'crouching' ? /^-\d+c?$/ : /^-\d+$/);
  expect(Number.parseInt(row.onBlock, 10), label).toBe(onBlock);
  expect(/^l/i.test(row.hitLevel), label).toBe(stance === 'crouching');
  const [min, max] = stance === 'crouching' ? [11, 26] : [10, 23];
  expect(-onBlock, label).toBeGreaterThanOrEqual(min);
  expect(-onBlock, label).toBeLessThanOrEqual(max);
  expect(row.notes, label).not.toMatch(/push ?back|tip range/i);

  // Four different answers, one of them optimal.
  expect(options, label).toHaveLength(4);
  expect(new Set(options.map(o => o.id.toLowerCase())).size, label).toBe(4);
  expect(options.filter(o => o.grade === 'optimal'), label).toEqual([optimal]);

  for (const option of options) {
    if (option.id === SAFE_OPTION_ID) {
      expect(option.grade, label).toBe('safe');
      continue;
    }
    const punisher = player.punishers.find(p => p.notation === option.notation && p.stance === stance);
    const known = punisher ?? player.keyMoves.find(m => m.notation === option.notation);
    expect(known?.verifiedSource, `${label}: ${option.id}`).toBe('tekkendocs');
    // Speed decides what is in time, with no exceptions.
    expect(option.frames <= -onBlock, `${label}: ${option.id}`).toBe(option.grade !== 'blocked');
    if (option.grade === 'weaker') {
      expect(option.launcher, `${label}: ${option.id}`).toBe(false);
      if (!optimal.launcher) expect(optimal.damage - option.damage, `${label}: ${option.id}`).toBeGreaterThanOrEqual(4);
    }
  }
}

describe('Daily challenge', () => {
  it('gives the same ten questions for the same date and fighter', () => {
    const first = daily('paul', '2026-12-23');
    expect(first).toHaveLength(10);
    expect(daily('paul', '2026-12-23')).toEqual(first);
    // The order in which the server lists the fighters makes no difference.
    expect(buildDailyQuiz(guide('paul'), [...CHARACTER_GUIDES].reverse(), packs, '2026-12-23')).toEqual(first);
  });

  it('changes with the date and the fighter', () => {
    const ids = (questions: QuizQuestion[]) => questions.map(q => q.id);
    expect(ids(daily('paul', '2026-12-24'))).not.toEqual(ids(daily('paul', '2026-12-23')));
    expect(ids(daily('jin', '2026-12-23'))).not.toEqual(ids(daily('paul', '2026-12-23')));
  });

  it('uses ten different iconic opponents, never the player, and mixes in lows', () => {
    for (const id of ['paul', 'jin', 'kazuya', 'reina', 'king', 'dragunov']) {
      const opponents = daily(id, '2027-02-10').map(q => q.opponentId);
      expect(new Set(opponents).size).toBe(10);
      expect(opponents).not.toContain(id);
      expect(opponents.every(o => ICONIC_OPPONENTS.includes(o))).toBe(true);
      expect(dailyOpponents(id, CHARACTER_GUIDES, '2027-02-10').map(c => c.id)).toEqual(opponents);
      expect(daily(id, '2027-02-10').filter(q => q.stance === 'crouching')).toHaveLength(3);
    }
  });

  it('has ten valid questions for all 43 fighters', () => {
    for (const { id } of CHARACTER_GUIDES) for (const date of ['2026-12-23', '2027-03-01']) {
      const questions = daily(id, date);
      expect(questions, id).toHaveLength(10);
      questions.forEach(checkQuestion);
    }
  });

  it('numbers challenges from 2026-12-23 in UTC', () => {
    expect(challengeNumber('2026-12-23')).toBe(1);
    expect(challengeNumber('2026-12-24')).toBe(2);
    expect(challengeNumber('2027-12-23')).toBe(366);
    expect(challengeNumber('2020-01-01')).toBe(1);
    expect(utcDate(new Date('2026-12-23T23:59:59Z'))).toBe('2026-12-23');
    expect(utcDate(new Date('2026-12-24T01:00:00+02:00'))).toBe('2026-12-23');
  });
});

describe('Questions', () => {
  it.each(['paul', 'jin', 'kazuya', 'reina', 'king', 'dragunov'])(
    'asks %s unambiguous four-option questions about every opponent', id => {
      for (const opponent of CHARACTER_GUIDES) {
        const pack = packs.get(opponent.id)!;
        const moves = punishableMoves(guide(id), opponent, pack);
        expect(moves.length, opponent.id).toBeGreaterThan(0);
        for (const move of moves) {
          const question = buildReviewQuestion(guide(id), opponent, pack, move.command, seededRng(move.command));
          expect(question, opponent.id + ' ' + move.command).not.toBeNull();
          checkQuestion(question!);
        }
      }
    }, 20_000);

  it('answers with a launcher when one fits, even if a string lists more damage', () => {
    // Paul's f+2 lists 34 damage and his uf+3,4 only 25, but uf+3,4 leads to a combo.
    const answers = (id: string, block: number) => CHARACTER_GUIDES.flatMap(opponent => {
      const pack = packs.get(opponent.id)!;
      return punishableMoves(guide(id), opponent, pack)
        .filter(m => m.stance === 'standing' && m.onBlock === block)
        .map(m => buildReviewQuestion(guide(id), opponent, pack, m.command)!.optimal);
    });
    const paul = answers('paul', -15);
    expect(paul.length).toBeGreaterThan(0);
    for (const optimal of paul) expect(optimal).toMatchObject({ id: 'uf+3,4', launcher: true });
    for (const optimal of answers('paul', -13)) expect(optimal).toMatchObject({ id: 'f+2', damage: 34, launcher: false });
    for (const block of [-14, -15]) {
      for (const optimal of answers('kazuya', block)) expect(optimal).toMatchObject({ id: 'EWGF', launcher: true });
    }
  });

  it('counts scaled hits once and ignores strings that do not combo', () => {
    // TekkenDocs: "8,10, 17 (11)" is 29 damage as a punish, although the guide adds everything up to 46.
    const options = [...ICONIC_OPPONENTS].flatMap(id => punishableMoves(guide('leroy'), guide(id), packs.get(id)!)
      .flatMap(m => buildReviewQuestion(guide('leroy'), guide(id), packs.get(id)!, m.command)?.options ?? []));
    const string = options.filter(o => o.notation === 'uf+3+4,1+2');
    expect(string.length).toBeGreaterThan(0);
    expect(string.every(o => o.damage === 29)).toBe(true);

    const jun = ICONIC_OPPONENTS.flatMap(id => punishableMoves(guide('jun'), guide(id), packs.get(id)!)
      .flatMap(m => buildReviewQuestion(guide('jun'), guide(id), packs.get(id)!, m.command)?.options ?? []));
    expect(jun.some(o => o.notation === '2,1,4,1')).toBe(false);
  });

  it('leaves out moves known for their pushback', () => {
    const commands = (id: string) => punishableMoves(guide('jin'), guide(id), packs.get(id)!).map(m => m.command);
    expect(commands('paul')).not.toContain('qcf+2');
    expect(commands('kuma')).not.toContain('f,F+2');
    expect(commands('asuka')).not.toContain('b+3');
  });

  it('drills one opponent without repeating recent questions', () => {
    const asked: string[] = [];
    const rng = seededRng('drill');
    const pool = punishableMoves(guide('paul'), guide('king'), packs.get('king')!).length;
    for (let i = 0; i < pool; i++) {
      const question = buildDrillQuestion(guide('paul'), guide('king'), packs.get('king')!, rng, asked)!;
      expect(question.opponentId).toBe('king');
      asked.push(question.id);
    }
    expect(new Set(asked).size).toBe(pool);
  });

  it('asks nothing without frame data', () => {
    expect(buildDrillQuestion(guide('paul'), guide('king'), null)).toBeNull();
    expect(buildReviewQuestion(guide('paul'), guide('king'), packs.get('king')!, 'not a move')).toBeNull();
    expect(() => buildDailyQuiz(guide('paul'), CHARACTER_GUIDES, new Map(), '2026-12-23')).toThrow(/Missing frame data/);
  });
});

describe('Grading and sharing', () => {
  it('grades every answer and the timeout', () => {
    const questions = daily('dragunov', '2026-12-23');
    for (const question of questions) {
      for (const option of question.options) {
        const { grade, credit, pick } = gradeAnswer(question, option.id);
        expect(pick).toBe(option.id);
        expect(grade).toBe(option.grade);
        if (grade === 'optimal') expect(credit).toBe(1);
        else if (grade === 'weaker') { expect(credit).toBeGreaterThan(0); expect(credit).toBeLessThan(1); }
        else expect(credit).toBe(0);
      }
      expect(gradeAnswer(question, null)).toEqual({ pick: null, grade: 'timeout', credit: 0 });
    }
  });

  it('writes the share card exactly', () => {
    const results = [right, right, wrong, right, right, right, { pick: 'z', grade: 'weaker', credit: .4 } as QuizResult, right, right, right];
    expect(summarize(results)).toEqual({ total: 10, correct: 8, avgOptimal: 84 });
    expect(shareText(guide('paul'), '2026-12-23', results)).toBe([
      'TekkenCoach Punish Quiz #1 · Paul · 8/10 (84% avg optimal)',
      '🟩🟩🟥🟩🟩🟩🟥🟩🟩🟩',
      'https://carlos1798.github.io/TekkenCoach/?tab=quiz&char=paul',
    ].join('\n'));
    expect(shareText(guide('devil-jin'), '2027-01-01', results)).toContain('Quiz #10 · Devil Jin · ');
  });

  it('shortens names without damaging the special ones', () => {
    expect(['paul', 'jack-8', 'devil-jin', 'roger-jr', 'king'].map(id => shortName(guide(id))))
      .toEqual(['Paul', 'Jack-8', 'Devil Jin', 'Roger Jr.', 'King']);
  });

  it('prefills a GitHub issue with the whole question', () => {
    const [question] = daily('paul', '2026-12-23');
    const url = new URL(reportQuestionUrl(question));
    expect(url.origin + url.pathname).toBe('https://github.com/carlos1798/TekkenCoach/issues/new');
    expect(url.searchParams.get('title')).toBe(`[Punish Quiz] paul vs ${question.opponentId} ${question.command}`);
    const body = url.searchParams.get('body')!;
    for (const text of [question.command, question.onBlockText, question.optimal.notation]) expect(body).toContain(text);
  });
});

describe('Saved progress', () => {
  afterEach(() => vi.unstubAllGlobals());

  const move = { playerId: 'paul', opponentId: 'king', command: 'b+1,2' };
  const finish = (store = emptyQuizStore(), date = '2026-12-23', id = 'paul') =>
    Array.from({ length: 10 }).reduce<typeof store>(s => recordDailyAnswer(s, id, date, right, 10), store);

  it('saves each daily answer and allows only one try', () => {
    const started = recordDailyAnswer(emptyQuizStore(), 'paul', '2026-12-23', wrong, 10);
    expect(dailyRecord(started, 'paul', '2026-12-23')).toEqual({ date: '2026-12-23', results: [wrong], done: false });
    expect(dailyRecord(started, 'paul', '2026-12-24')).toBeNull();
    expect(dailyRecord(started, 'jin', '2026-12-23')).toBeNull();
    expect(currentStreak(started, '2026-12-23')).toBe(0);
    const done = finish();
    expect(dailyRecord(done, 'paul', '2026-12-23')).toMatchObject({ done: true });
    expect(recordDailyAnswer(done, 'paul', '2026-12-23', wrong, 10)).toBe(done);
  });

  it('counts the streak by day, once per day, and drops it after a missed day', () => {
    let store = finish();
    store = finish(store, '2026-12-23', 'jin');
    expect(currentStreak(store, '2026-12-23')).toBe(1);
    store = finish(store, '2026-12-24');
    expect(currentStreak(store, '2026-12-25')).toBe(2);
    expect(currentStreak(store, '2026-12-26')).toBe(0);
    store = finish(store, '2026-12-27');
    expect(store.streak).toEqual({ current: 1, best: 2, lastDate: '2026-12-27' });
  });

  it('repeats missed moves after 1 and 3 days, then clears them', () => {
    const t0 = Date.parse('2026-12-23T12:00:00Z');
    let store = recordReview(emptyQuizStore(), move, false, t0);
    expect(dueReviews(store, 'paul', t0)).toMatchObject([{ ...move, misses: 1, level: 0 }]);
    expect(dueReviews(store, 'jin', t0)).toEqual([]);

    store = recordReview(store, move, true, t0);
    expect(dueReviews(store, 'paul', t0)).toEqual([]);
    // Early answers do not move it forward.
    expect(recordReview(store, move, true, t0 + 60_000)).toBe(store);
    expect(dueReviews(store, 'paul', t0 + DAY)).toHaveLength(1);

    store = recordReview(store, move, true, t0 + DAY);
    expect(dueReviews(store, 'paul', t0 + 3 * DAY)).toEqual([]);
    store = recordReview(store, move, true, t0 + 4 * DAY);
    expect(store.missed).toEqual([]);
  });

  it('starts again after another miss, and never stores a move twice', () => {
    let store = recordReview(emptyQuizStore(), move, false, 0);
    store = recordReview(store, move, true, 0);
    store = recordReview(store, move, false, 1000);
    expect(store.missed).toEqual([{ ...move, misses: 2, level: 0, due: 1000 }]);
    // A correct answer to a move that was never missed adds nothing.
    expect(recordReview(store, { ...move, command: 'df+1' }, true, 1000)).toBe(store);
  });

  it('clears the queue of one fighter only', () => {
    let store = recordReview(emptyQuizStore(), move, false, 0);
    store = recordReview(store, { ...move, playerId: 'jin' }, false, 0);
    expect(clearMissed(store, 'paul').missed.map(m => m.playerId)).toEqual(['jin']);
  });

  it('round-trips through localStorage and survives damaged or blocked storage', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value),
    });
    const store = recordReview(finish(), move, false, 5);
    saveQuizStore(store);
    expect([...data.keys()]).toEqual([QUIZ_STORAGE_KEY]);
    expect(QUIZ_STORAGE_KEY).toBe('tekkencoach.quiz.v1');
    expect(loadQuizStore()).toEqual(store);

    for (const raw of [null, '', '{', '[]', '7', '{"daily":3,"streak":[],"missed":{}}']) {
      expect(parseQuizStore(raw)).toEqual(emptyQuizStore());
    }
    const partial = JSON.stringify({ ...store, daily: { ...store.daily, jin: { date: 'x' } }, missed: [...store.missed, { playerId: 1 }] });
    expect(parseQuizStore(partial)).toEqual(store);

    vi.stubGlobal('localStorage', { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } });
    expect(loadQuizStore()).toEqual(emptyQuizStore());
    expect(() => saveQuizStore(store)).not.toThrow();
  });
});

describe('Languages', () => {
  const keys = Object.keys(PUNISH_QUIZ_TEXT.en) as QuizTextKey[];
  const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

  it('has the same keys and placeholders in all seven locales', () => {
    expect(Object.keys(PUNISH_QUIZ_TEXT).sort()).toEqual([...LANGUAGE_IDS].sort());
    for (const [locale, dictionary] of Object.entries(PUNISH_QUIZ_TEXT)) {
      expect(Object.keys(dictionary).sort(), locale).toEqual([...keys].sort());
      for (const key of keys) {
        expect(dictionary[key].trim(), `${locale}.${key}`).not.toBe('');
        expect(holes(dictionary[key]), `${locale}.${key}`).toEqual(holes(PUNISH_QUIZ_TEXT.en[key]));
      }
    }
  });

  it('writes each language in its own script', () => {
    const scripts = { ja: /[぀-ヿ一-鿿]/, ko: /[가-힯]/, ru: /[Ѐ-ӿ]/, ur: /[؀-ۿ]/ };
    for (const [locale, script] of Object.entries(scripts) as Array<[keyof typeof scripts, RegExp]>) {
      for (const key of keys) {
        if (key !== 'option.damage') expect(PUNISH_QUIZ_TEXT[locale][key], `${locale}.${key}`).toMatch(script);
      }
    }
  });

  it('isolates notation and frames inside Urdu', () => {
    const text = quizTranslator('ur')('why.window', { move: 'df+2,1', block: -14, window: 14 });
    for (const part of ['df+2,1', '-14', 'i14']) expect(text).toContain(`⁦${part}⁩`);
    expect(quizTranslator('en')('play.block', { block: '-14' })).toBe('-14 on block');
  });

  it.each(LANGUAGE_IDS)('renders the start screen in %s', locale => {
    const html = renderToStaticMarkup(createElement(I18nProvider, {
      initialLocale: locale,
      children: createElement(PunishQuizView, {
        player: guide('paul'), characters: CHARACTER_GUIDES, onOpenMatchup: () => {}, onPickPlayer: () => {},
      }),
    }));
    expect(html).toContain('/busts/paul.webp');
    expect(html).toContain(quizTranslator(locale)('daily.start'));
    expect(html).toContain('#' + challengeNumber(utcDate()));
  });
});
