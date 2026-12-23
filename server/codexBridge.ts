import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  ActivePracticeMode,
  CharacterGuide,
  CoachingSessionPlan,
  CodexModelId,
  CodexStatus,
  DrillMatchProgress,
  InputFrame,
  LiveComment,
  LiveGameHudState,
  ProposedMicroDrill,
  RankTierId,
  SessionScenario,
  SessionStats,
  StructuredCoachFeedback,
  TokenUsageRecord,
  TokenUsageSummary,
} from '../shared/types.js';
import { getRankByNumber } from '../data/ranks.js';
import { formatInputFrame, parseTekkenNotation } from './notation.js';
import { DATA_DIR } from './paths.js';
import { parseComboSegments, type ComboEvaluation } from './comboVerifier.js';
import { buildTimingPromptBlock, type ComboTimingReport } from './timingAnalyzer.js';

const execFileAsync = promisify(execFile);
const USAGE_FILE = path.join(DATA_DIR, 'token_usage.json');

let usageSummary: TokenUsageSummary = {
  totalInputTokens: 0,
  totalCachedTokens: 0,
  totalOutputTokens: 0,
  totalTokens: 0,
  totalCalls: 0,
  lastCall: null,
};

// Load persisted token usage on startup (best-effort)
fs.readFile(USAGE_FILE, 'utf8')
  .then((raw) => {
    const parsed = JSON.parse(raw) as Partial<TokenUsageSummary>;
    if (typeof parsed.totalTokens === 'number') {
      usageSummary = {
        totalInputTokens: parsed.totalInputTokens ?? 0,
        totalCachedTokens: parsed.totalCachedTokens ?? 0,
        totalOutputTokens: parsed.totalOutputTokens ?? 0,
        totalTokens: parsed.totalTokens ?? 0,
        totalCalls: parsed.totalCalls ?? 0,
        lastCall: parsed.lastCall ?? null,
      };
    }
  })
  .catch(() => {});

function extractUsageFromJsonl(
  stdout: string,
  model: string,
  latencyMs: number
): TokenUsageRecord | null {
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let found = false;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try {
      const evt = JSON.parse(line);
      if (evt.type === 'turn.completed' && evt.usage) {
        inputTokens += Number(evt.usage.input_tokens ?? 0);
        cachedInputTokens += Number(evt.usage.cached_input_tokens ?? 0);
        outputTokens += Number(evt.usage.output_tokens ?? 0);
        found = true;
      }
    } catch {
      // ignore non-json lines
    }
  }
  if (!found) return null;
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens,
    totalTokens: inputTokens + outputTokens,
    model,
    latencyMs,
    timestamp: Date.now(),
  };
}

function recordTokenUsage(rec: TokenUsageRecord | null): void {
  if (!rec) return;
  usageSummary = {
    totalInputTokens: usageSummary.totalInputTokens + rec.inputTokens,
    totalCachedTokens: usageSummary.totalCachedTokens + rec.cachedInputTokens,
    totalOutputTokens: usageSummary.totalOutputTokens + rec.outputTokens,
    totalTokens: usageSummary.totalTokens + rec.totalTokens,
    totalCalls: usageSummary.totalCalls + 1,
    lastCall: rec,
  };
  void fs
    .mkdir(path.dirname(USAGE_FILE), { recursive: true })
    .then(() => fs.writeFile(USAGE_FILE, JSON.stringify(usageSummary, null, 2), 'utf8'))
    .catch(() => {});
}

export function getTokenUsageSummary(): TokenUsageSummary {
  return { ...usageSummary };
}

export function resetTokenUsage(): TokenUsageSummary {
  usageSummary = {
    totalInputTokens: 0,
    totalCachedTokens: 0,
    totalOutputTokens: 0,
    totalTokens: 0,
    totalCalls: 0,
    lastCall: null,
  };
  void fs.writeFile(USAGE_FILE, JSON.stringify(usageSummary, null, 2), 'utf8').catch(() => {});
  return { ...usageSummary };
}

const STRUCTURED_FEEDBACK_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'headline',
    'whatYouDidWell',
    'whatYouAreMissing',
    'comboAndExecutionFixes',
    'nextDrill',
  ],
  properties: {
    headline: { type: 'string' },
    whatYouDidWell: {
      type: 'array',
      items: { type: 'string' },
    },
    whatYouAreMissing: {
      type: 'array',
      items: { type: 'string' },
    },
    comboAndExecutionFixes: {
      type: 'array',
      items: { type: 'string' },
    },
    nextDrill: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'notation', 'goal'],
      properties: {
        title: { type: 'string' },
        notation: { type: 'string' },
        goal: { type: 'string' },
      },
    },
  },
};

const FAIR_PLAY_BLOCK_PATTERNS = [
  /auto[\s-]?block/i,
  /auto[\s-]?duck/i,
  /auto[\s-]?throw[\s-]?break/i,
  /read\s+memory/i,
  /cheat\s+engine/i,
  /live\s+ranked\s+overlay/i,
  /macro\s+script/i,
];

export function isFairPlayViolation(text: string): boolean {
  return FAIR_PLAY_BLOCK_PATTERNS.some((rx) => rx.test(text));
}

function getCodexBinary(): string {
  return process.platform === 'win32' ? 'codex.exe' : 'codex';
}

export async function checkCodexStatus(): Promise<CodexStatus> {
  const bin = getCodexBinary();
  try {
    const [verRes, loginRes] = await Promise.allSettled([
      execFileAsync(bin, ['--version'], { timeout: 6000, windowsHide: true }),
      execFileAsync(bin, ['login', 'status'], { timeout: 6000, windowsHide: true }),
    ]);

    const version =
      verRes.status === 'fulfilled' ? verRes.value.stdout.trim() : null;
    const loginOut =
      loginRes.status === 'fulfilled'
        ? `${loginRes.value.stdout} ${loginRes.value.stderr}`.trim()
        : '';

    const loggedIn =
      loginRes.status === 'fulfilled' &&
      /logged in/i.test(loginOut);

    return {
      installed: Boolean(version),
      version,
      loggedIn,
      authSummary: loggedIn
        ? loginOut
        : version
          ? 'Codex CLI installed — run `codex login` to connect your ChatGPT subscription'
          : 'Codex CLI not found in PATH',
      executablePath: version ? bin : null,
    };
  } catch {
    return {
      installed: false,
      version: null,
      loggedIn: false,
      authSummary: 'Codex CLI not detected',
      executablePath: null,
    };
  }
}

export interface CoachRequestContext {
  character: CharacterGuide;
  drill: DrillMatchProgress;
  stats: SessionStats;
  recentInputs: InputFrame[];
  userQuestion?: string;
  screenshotPath?: string | null;
  mode: 'session_review' | 'screenshot_review' | 'chat';
  activePracticeMode?: ActivePracticeMode;
  activeComboName?: string;
  activeComboRoute?: string;
  activeScenario?: SessionScenario;
  comboAttempts?: ComboEvaluation[];
  lastTimingReport?: ComboTimingReport | null;
  liveHud?: LiveGameHudState;
  model?: CodexModelId;
  language?: 'es' | 'en';
  recentComments?: LiveComment[];
  chatHistory?: Array<{ role: 'user' | 'coach'; content: string }>;
}

function activeTarget(ctx: CoachRequestContext) {
  return ctx.activePracticeMode === 'combos' && ctx.activeComboRoute
    ? ctx.activeComboRoute : ctx.drill.notation;
}

function practiceEvidence(ctx: CoachRequestContext) {
  const { liveHud: hud, drill, activeScenario, comboAttempts = [] } = ctx;
  const target = activeTarget(ctx);
  const segments = parseComboSegments(target);
  const latest = comboAttempts.at(-1);
  const drops = comboAttempts.filter(a => a.outcome === 'dropped');
  const landed = comboAttempts.filter(a => a.outcome === 'landed');
  const wrong = comboAttempts.length - drops.length - landed.length;
  const lines = [
    ctx.activeComboRoute && `Route: ${ctx.activeComboName} — ${ctx.activeComboRoute}`,
    activeScenario && `Active phase: ${activeScenario.title}. Drill tip: ${activeScenario.coachTip}`,
    `Verify only this target: ${target}`,
    ctx.activePracticeMode !== 'combos' && `Reps: ${drill.completedReps}/${drill.targetReps} (${drill.status})`,
    `Practice HUD: ${hud?.synced ? 'synced' : 'offline'}` +
      (hud?.inCombo ? `. Unfinished: ${hud.activeComboHits} hits, ${hud.activeComboDamage} DMG` : ''),
    `Recent verified windows for this target: ${landed.length} landed, ${drops.length} dropped, ${wrong} wrong moves (excluded from consistency).`,
  ];
  if (latest) {
    for (const attempt of comboAttempts.slice(-4)) {
      lines.push(`#${attempt.id === latest.id ? 'latest' : 'prior'} ${attempt.outcome}: ${attempt.summary}`);
    }
    if (latest.droppedBefore) {
      const i = latest.segmentStates.indexOf('dropped');
      lines.push(`Isolate this link: ${segments.slice(Math.max(0, i - 1), i + 1).map(s => s.notation).join(' > ')}`);
    }
    const reference = landed.at(-1);
    for (const attempt of [latest, reference === latest ? undefined : reference]) {
      if (!attempt) continue;
      const presses = attempt.presses.slice(-24).map(p => `${p.input}@${p.ms}`).join(' ');
      lines.push(`${attempt === latest ? 'Latest' : 'Last success'} presses (ms relative to first HUD hit): ${presses || 'no buttons captured'}`);
    }
    if (ctx.lastTimingReport) lines.push(buildTimingPromptBlock(ctx.lastTimingReport, ctx.language));
  } else {
    lines.push('No finalized verification for this target in the recent window. This does not mean the player has never tried it.');
    if (segments.length) {
      lines.push(`Practice suggestion, not a diagnosed drop: ${segments.slice(0, 2).map(s => s.notation).join(' > ')}. ` +
        (segments.length > 1
          ? 'Check that the combo counter continues across the link. Add the next segment only after three clean repetitions.'
          : 'Check that Total Damage increases on contact. Repeat three times.'));
    }
  }
  return lines.filter(Boolean).join('\n');
}

export function buildCoachingPrompt(ctx: CoachRequestContext): string {
  const { character, drill, stats, recentInputs, userQuestion, mode } = ctx;

  const recentNotation = recentInputs
    .slice(-20)
    .map((f) => formatInputFrame(f))
    .join(' -> ');

  const introduction = `You are TekkenCoach, a practical Tekken 8 coach.
STRICT FAIR-PLAY POLICY: Only coach Practice Mode, Replays and general improvement. Never provide cheating tools, memory-reading instructions or automated reaction scripts.
Respond in ${ctx.language === 'en' ? 'English' : 'Spanish (natural FGC Spanish, concise and direct)'} unless asked otherwise.`;
  if (ctx.activeComboRoute || ctx.activeScenario?.notation.includes('>')) {
    const target = activeTarget(ctx);
    const commands = new Set([target, userQuestion ?? ''].flatMap(text =>
      text.toLowerCase().split(/[\s>`~¿?()!]+/).map(s => s.replace(/[.,:]+$/, ''))));
    const relevantMoves = character.keyMoves.filter(m => commands.has(m.notation.toLowerCase())).slice(0, 6);
    return `${introduction}
${character.name} | ${mode}
${practiceEvidence(ctx)}
Recent raw inputs (can include menu taps, never proof of a hit): ${recentNotation || 'none'}
${relevantMoves.map(m => `${m.notation}: ${m.startup}, block ${m.onBlock}, hit ${m.onHit}`).join('\n')}
Answer the current question first. For execution advice, use the latest verification above over any stale chat claims. Quote its hits and damage, distinguish wrong starter from a drop, and focus on one exact transition in the active phase. Compare actual button sequences when available. Timings are observed, not proof of a required frame window. Call a link early or late only when LINK TIMING compares it with the player's own clean run, and quote those frames. Never invent timing, cause, records or a drop. If presses are missing, say what was captured rather than claiming the player pressed a wrong button.
Give a short reproducible exercise with a measurable success check. Without verified evidence, choose a specific two-move link or the starter, describe what to press and what to watch on the counter. Avoid generic route recaps. Keep chat under 120 words unless more detail is requested.
${ctx.screenshotPath ? 'Inspect the attached screenshot and distinguish visible evidence from recent attempts.' : ''}
Player: ${userQuestion || 'Review this practice phase and recommend the next drill.'}`;
  }

  const keyMovesSummary = character.keyMoves
    .map((m) => `- ${m.notation} (${m.name}): ${m.hitLevel}, ${m.startup}, ${m.onBlock} on block, ${m.onHit} on hit — ${m.purpose}`)
    .join('\n');

  const punishersSummary = character.punishers
    .map((p) => `- i${p.frames} (${p.stance}): ${p.notation} (${p.damage} dmg) — ${p.notes}`)
    .join('\n');

  const combosSummary = character.combos
    .map((c) => `- ${c.name} [${c.difficulty}]${c.damage != null ? ` (${c.damage} dmg)` : ''}: ${c.fullNotation}`)
    .join('\n');

  const accuracy =
    stats.totalAttempts > 0
      ? `${Math.round((stats.totalSuccesses / stats.totalAttempts) * 100)}% (${stats.totalSuccesses}/${stats.totalAttempts})`
      : 'No completed drill attempts yet';

  return `${introduction}

=== ACTIVE CHARACTER: ${character.name} (${character.archetype}) ===
Summary: ${character.summary}
Key Moves:
${keyMovesSummary}

Punishers:
${punishersSummary}

Staple Combos:
${combosSummary}

=== LIVE PRACTICE TELEMETRY ===
${practiceEvidence(ctx)}
Last Diagnostic: ${drill.lastDiagnostic ?? 'None'}
Recent Missed Inputs: ${drill.missedInputs.slice(0, 5).join('; ') || 'None'}
Session Drill Accuracy: ${accuracy}
Completed Tutorial Steps: ${stats.completedStepIds.length}/${character.tutorial.length}
Recent Input History: ${recentNotation || 'No inputs recorded yet'}

=== REQUEST TYPE: ${mode.toUpperCase()} ===
${
  mode === 'screenshot_review'
    ? 'An image of Tekken 8 Practice Mode or Replay Mode is attached. Inspect the frame data bar, health/heat gauges, positioning, command history, and combo damage visible on screen. Tell the player clearly: (1) what they are doing well, (2) what they are missing (missed punishes, unsafe moves, spacing, unused Heat, or missed combo damage), (3) specific combo/execution fixes, and (4) one concrete next Practice drill.'
    : mode === 'session_review'
      ? 'Review the player’s live Practice session telemetry above. Highlight what they are executing well, what gaps or missed combos/punishes they should address next, exact execution tips for their missed inputs, and recommend the single best next drill.'
      : `The player asks: "${userQuestion ?? 'How do I improve right now?'}"\nAnswer directly as their Tekken 8 coach using their character data and live telemetry.`
}`;
}

export async function runCodexStructuredCoach(
  ctx: CoachRequestContext
): Promise<StructuredCoachFeedback> {
  if (ctx.userQuestion && isFairPlayViolation(ctx.userQuestion)) {
    return {
      headline: 'Fair-Play Guardrail Active',
      whatYouDidWell: ['Keeping your Tekken 8 training focused on real skill growth.'],
      whatYouAreMissing: [
        'TekkenCoach never assists with live online cheats, auto-blocks, throw-break automation, or memory hacks.',
      ],
      comboAndExecutionFixes: [
        'Use Practice Mode or Replay Mode instead — capture your replay screen and ask Codex which punishes or duckable strings you missed!',
      ],
      nextDrill: {
        title: 'Fair-Play Punishment Lab',
        notation: ctx.character.punishers[0]?.notation ?? '2,4',
        goal: 'Record an unsafe move in Practice Mode and punish it cleanly 5 times in a row.',
      },
      fairPlayNote: 'TekkenCoach strictly enforces non-cheating Practice & Replay coaching.',
    };
  }

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tekkencoach-'));
  const schemaPath = path.join(tmpDir, 'schema.json');
  const outPath = path.join(tmpDir, 'out.json');

  try {
    await fs.writeFile(schemaPath, JSON.stringify(STRUCTURED_FEEDBACK_SCHEMA, null, 2), 'utf8');

    const prompt = buildCoachingPrompt(ctx);
    const chosenModel = ctx.model ?? 'gpt-6-luna';
    const args = [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--ignore-rules',
      '--no-subagents',
      '--sandbox',
      'read-only',
      '-m',
      chosenModel,
      '-c',
      'model_reasoning_effort="low"',
      '--output-schema',
      schemaPath,
      '-o',
      outPath,
    ];

    if (ctx.screenshotPath) {
      args.push('-i', ctx.screenshotPath);
    }

    // Pass prompt via stdin ("-") to avoid Windows command-line length/escaping issues
    args.push('-');

    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        getCodexBinary(),
        args,
        {
          timeout: 90_000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        },
        (error, _stdout, stderr) => {
          if (error) {
            reject(new Error(stderr?.trim() || error.message));
          } else {
            resolve();
          }
        }
      );
      child.stdin?.write(prompt);
      child.stdin?.end();
    });

    const raw = await fs.readFile(outPath, 'utf8');
    const parsed = JSON.parse(raw) as StructuredCoachFeedback;
    return parsed;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Extracts an optional fenced ```drill {...}``` proposal emitted by Luna AI so the user can
 * send an isolated combo link or move straight into the Tekken 8 overlay with 1 click.
 */
export function extractProposedDrill(rawReply: string): {
  reply: string;
  proposedDrill: ProposedMicroDrill | null;
} {
  const match = rawReply.match(/```drill\s*([\s\S]*?)```/i);
  if (!match) {
    return { reply: rawReply.trim(), proposedDrill: null };
  }

  const cleanedReply = rawReply.replace(match[0], '').trim();
  try {
    const parsed = JSON.parse(match[1].trim()) as Partial<ProposedMicroDrill>;
    const notation = typeof parsed.notation === 'string' ? parsed.notation.trim() : '';
    if (!notation || parseTekkenNotation(notation).length === 0) {
      return { reply: cleanedReply || rawReply.trim(), proposedDrill: null };
    }
    const title =
      typeof parsed.title === 'string' && parsed.title.trim()
        ? parsed.title.trim().slice(0, 72)
        : `Aislar: ${notation}`;
    const tip =
      typeof parsed.tip === 'string' && parsed.tip.trim()
        ? parsed.tip.trim().slice(0, 200)
        : 'Repite este enlace aislado despacio hasta clavarlo seguido sin machacar.';
    const rawReps = Number(parsed.targetReps);
    const targetReps = Number.isFinite(rawReps) ? Math.max(2, Math.min(8, Math.round(rawReps))) : 5;
    const ds = parsed.dummySetup;
    const dummySetup =
      ds && typeof ds === 'object'
        ? {
            action: typeof ds.action === 'string' && ds.action.trim() ? ds.action.trim() : 'Stand',
            guard: typeof ds.guard === 'string' && ds.guard.trim() ? ds.guard.trim() : 'Off',
            position: typeof ds.position === 'string' && ds.position.trim() ? ds.position.trim() : 'Midscreen',
            counterHit: Boolean(ds.counterHit),
          }
        : undefined;

    return {
      reply: cleanedReply || `Te he preparado este micro-drill para el overlay: \`${notation}\`.`,
      proposedDrill: {
        id: `luna-drill-${crypto.randomUUID().slice(0, 8)}`,
        title,
        notation,
        targetReps,
        tip,
        dummySetup,
      },
    };
  } catch {
    return { reply: cleanedReply || rawReply.trim(), proposedDrill: null };
  }
}

export async function runCodexChat(
  ctx: CoachRequestContext
): Promise<{
  reply: string;
  proposedDrill: ProposedMicroDrill | null;
  usage: TokenUsageRecord | null;
  tokenStats: TokenUsageSummary;
}> {
  if (ctx.userQuestion && isFairPlayViolation(ctx.userQuestion)) {
    return {
      reply:
        'TekkenCoach only supports fair-play Practice & Replay coaching (no live online hacks, memory reading, or automated reactions). Ask me about your character’s punishers, combos, matchups, or drop a Practice/Replay capture for real coaching!',
      proposedDrill: null,
      usage: null,
      tokenStats: getTokenUsageSummary(),
    };
  }

  const startedAt = Date.now();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tekkencoach-chat-'));
  const outPath = path.join(tmpDir, 'reply.txt');

  try {
    const historyBlock =
      ctx.chatHistory && ctx.chatHistory.length > 0
        ? `\nPrevious messages in THIS conversation:\n${ctx.chatHistory
            .slice(-6)
            .map((m) => `${m.role === 'user' ? 'PLAYER' : 'COACH'}: ${m.content.slice(0, 420)}`)
            .join('\n')}\n`
        : '';
    const drillProposalRule = [
      'Format cleanly in Markdown. Wrap move notations in inline backticks like `df+2`, `ws+4,4`, `b+1,2`, `3,2~b`, `SWA.1+2`, `DPD.1`.',
      'OVERLAY MICRO-DRILL PROPOSAL: Whenever the player says something is not coming out ("no me sale", drops a link, struggles with a transition/cancel/input) OR asks to practice a specific part of a combo or move, isolate ONLY that exact 1-to-3-step link/part (e.g. `3,2~b > SWA.1+2 T!` or `DPD.1 > f,f,f+2` instead of the whole 6-step combo unless they explicitly asked for the full combo) and append ONE fenced ```drill JSON block at the VERY END of your reply with this exact schema:',
      '```drill',
      '{"title":"Enlace: 3,2~b → SWA.1+2","notation":"3,2~b > SWA.1+2 T!","targetReps":5,"tip":"Mantén atrás justo al pulsar 2 y suelta 1+2 sin esperar.","dummySetup":{"action":"Stand","guard":"Off","position":"Midscreen","counterHit":false}}',
      '```',
      'Use ONLY real Tekken notation supported by the active fighter. Omit the ```drill block for pure theory/general questions where no isolated practice drill is needed.',
    ].join('\n');
    const prompt = `${historyBlock}\n${buildCoachingPrompt(ctx)}\n${drillProposalRule}`;
    const chosenModel = ctx.model ?? 'gpt-6-luna';
    const args = [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--ignore-rules',
      '--no-subagents',
      '--sandbox',
      'read-only',
      '-m',
      chosenModel,
      '-c',
      'model_reasoning_effort="low"',
      '--json',
      '-o',
      outPath,
    ];

    if (ctx.screenshotPath) {
      args.push('-i', ctx.screenshotPath);
    }

    args.push('-');

    const stdout = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        getCodexBinary(),
        args,
        {
          timeout: 90_000,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        },
        (error, out, stderr) => {
          if (error) {
            reject(new Error(stderr?.trim() || error.message));
          } else {
            resolve(out);
          }
        }
      );
      child.stdin?.write(prompt);
      child.stdin?.end();
    });

    const latencyMs = Date.now() - startedAt;
    const usage = extractUsageFromJsonl(stdout, chosenModel, latencyMs);
    recordTokenUsage(usage);

    let reply = '';
    try {
      reply = (await fs.readFile(outPath, 'utf8')).trim();
    } catch {
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.startsWith('{')) continue;
        try {
          const evt = JSON.parse(line);
          if (evt.type === 'item.completed' && evt.item?.type === 'agent_message' && evt.item?.text) {
            reply = String(evt.item.text).trim();
          }
        } catch {
          // ignore
        }
      }
    }
    const { reply: cleanedReply, proposedDrill } = extractProposedDrill(reply);
    return { reply: cleanedReply, proposedDrill, usage, tokenStats: getTokenUsageSummary() };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Ultra-fast Live Commentary burst powered by Codex (`gpt-6-luna`, low effort).
 * Designed to fire in background every few reps/drops or on a live Practice/Replay frame
 * without blocking gameplay.
 */
export async function runCodexLiveComment(
  ctx: CoachRequestContext
): Promise<{ text: string; tone: LiveComment['tone']; latencyMs: number }> {
  const startedAt = Date.now();
  const lang = ctx.language ?? 'es';
  const recentNotation = ctx.recentInputs
    .slice(-16)
    .map((f) => formatInputFrame(f))
    .join(' -> ');

  const priorNotes = (ctx.recentComments ?? [])
    .slice(0, 4)
    .map((c) => `- ${c.text}`)
    .join('\n');

  const topCombos = ctx.character.combos
    .slice(0, 4)
    .map((c) => `${c.name}: ${c.fullNotation}${c.damage != null ? ` (${c.damage} dmg)` : ''}`)
    .join(' | ');

  const prompt = `You are TekkenCoach LIVE — an energetic, razor-sharp Tekken 8 esports coach & live commentator speaking directly to the player while they practice ${ctx.character.name}.
Respond in ${lang === 'es' ? 'natural Spanish (Spain/LatAm FGC vibe, punchy, direct, motivating)' : 'punchy English FGC coaching style'}.
STRICT LIMIT: Maximum 2 short sentences (under 32 words total). No markdown headers, no bullet lists, no preamble.
ALWAYS write move inputs in clean Tekken notation like df+2, qcf+2, d+4,2,1+2, b+1,2, 2+3 (never spell them out in words like "abajo-adelante + 2"), because our UI automatically renders those tokens as visual Tekken 8 controller buttons!
Give ONE concrete, high-value live reaction: praise what they nailed OR pinpoint the exact input/timing/combo/punish they are missing right now.
Do NOT repeat these recent comments:
${priorNotes || '(none)'}

Character: ${ctx.character.name}
Active Mode: ${ctx.activePracticeMode ?? 'tutorial'}
${practiceEvidence(ctx)}
${ctx.lastTimingReport ? 'If LINK TIMING has a Timing finding, coach that link and quote its frames.\n' : ''}${ctx.activeComboRoute ? 'Use only the active phase and verified attempts. Never infer a drop or a personal record from total damage.' : `Key Combos: ${topCombos}`}
Live Tekken 8 Practice HUD (REAL in-game telemetry): ${
    ctx.liveHud?.synced
      ? `TotalDmg=${ctx.liveHud.totalDamage}, MaxCombo=${ctx.liveHud.maxComboDamage}, LastCombo=${ctx.liveHud.lastComboHits} hits / ${ctx.liveHud.lastComboDamage} dmg, LastHit=${ctx.liveHud.lastHitDamage ?? '?'} (${ctx.liveHud.hitProperty}), Startup=${ctx.liveHud.startupFrames || '?'}, Advantage=${ctx.liveHud.frameAdvantage || '?'}, Status=${ctx.liveHud.status || '?'}, Distance=${ctx.liveHud.distance ?? '?'}`
      : 'Not synced'
  }
Recent Inputs: ${recentNotation || 'waiting for inputs'}
${ctx.screenshotPath ? 'A live Tekken 8 Practice/Replay screenshot is attached — react directly to what you see on screen (frame bar, positioning, combo counter, heat bar, punish missed)!' : ''}`;

  const chosenModel = ctx.model ?? 'gpt-6-luna';
  const args = [
    'exec',
    '--ephemeral',
    '--skip-git-repo-check',
    '--ignore-user-config',
    '--ignore-rules',
    '--no-subagents',
    '--sandbox',
    'read-only',
    '-m',
    chosenModel,
    '-c',
    'model_reasoning_effort="low"',
    '--json',
  ];

  if (ctx.screenshotPath) {
    args.push('-i', ctx.screenshotPath);
  }
  args.push('-');

  const stdout = await new Promise<string>((resolve, reject) => {
    const child = execFile(
      getCodexBinary(),
      args,
      {
        timeout: 35_000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      },
      (error, out, stderr) => {
        if (error) {
          reject(new Error(stderr?.trim() || error.message));
        } else {
          resolve(out);
        }
      }
    );
    child.stdin?.write(prompt);
    child.stdin?.end();
  });

  let text = '';
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try {
      const evt = JSON.parse(line);
      if (evt.type === 'item.completed' && evt.item?.type === 'agent_message' && evt.item?.text) {
        text = String(evt.item.text).trim();
      }
    } catch {
      // ignore
    }
  }

  const latencyMs = Date.now() - startedAt;
  recordTokenUsage(extractUsageFromJsonl(stdout, chosenModel, latencyMs));
  const tone: LiveComment['tone'] =
    ctx.drill.status === 'missed'
      ? 'warning'
      : ctx.drill.status === 'step_complete' || ctx.drill.status === 'rep_complete'
        ? 'hype'
        : 'coach';

  return {
    text:
      text ||
      (lang === 'es'
        ? `¡Buen ritmo con ${ctx.character.name}! Mantén limpio ${ctx.drill.notation}.`
        : `Good pace with ${ctx.character.name}! Keep ${ctx.drill.notation} crisp.`),
    tone,
    latencyMs,
  };
}

const SESSION_PLAN_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'focusTag', 'briefing', 'winCondition', 'scenarios'],
  properties: {
    title: { type: 'string' },
    focusTag: { type: 'string' },
    briefing: { type: 'string' },
    winCondition: { type: 'string' },
    scenarios: {
      type: 'array',
      minItems: 2,
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'title',
          'kind',
          'notation',
          'targetReps',
          'expectedDamage',
          'dummySetup',
          'objective',
          'coachTip',
        ],
        properties: {
          title: { type: 'string' },
          kind: { type: 'string', enum: ['combo', 'punish', 'scenario', 'wall', 'heat', 'defense'] },
          notation: { type: 'string' },
          targetReps: { type: 'integer', minimum: 2, maximum: 5 },
          expectedDamage: { type: 'integer', minimum: 10, maximum: 130 },
          dummySetup: {
            type: 'object',
            additionalProperties: false,
            required: ['action', 'guard', 'position', 'counterHit'],
            properties: {
              action: { type: 'string' },
              guard: { type: 'string' },
              position: { type: 'string' },
              counterHit: { type: 'boolean' },
            },
          },
          objective: { type: 'string' },
          coachTip: { type: 'string' },
        },
      },
    },
  },
};

/**
 * Asks Codex (`gpt-6-luna` / `gpt-6.3-astra`) to design a LIVE PLAYABLE Coaching Session
 * with 2-4 trackable combos or Practice Mode scenarios calibrated to the player's Tekken 8 rank.
 */
export async function generateCodexCoachingSession(params: {
  character: CharacterGuide;
  goal: string;
  rankNumber: number;
  language: 'es' | 'en';
  model?: CodexModelId;
}): Promise<CoachingSessionPlan> {
  const { character, goal, rankNumber, language, model = 'gpt-6-luna' } = params;
  const rank = getRankByNumber(rankNumber);

  if (isFairPlayViolation(goal)) {
    throw new Error('Fair-play policy: coaching sessions are for Practice Mode & Replay training only.');
  }

  const movesRef = character.keyMoves
    .map((m) => `${m.notation} (${m.name}, ${m.startup}, block ${m.onBlock})`)
    .join('; ');
  const combosRef = character.combos
    .map((c) => `${c.name}: ${c.fullNotation}${c.damage != null ? ` (${c.damage} dmg)` : ''}`)
    .join('\n');
  const punishRef = character.punishers
    .map((p) => `i${p.frames} ${p.stance}: ${p.notation} (${p.damage} dmg)`)
    .join('; ');

  const prompt = `You are an elite Tekken 8 coach setting up a live interactive Practice Mode coaching session for ${character.name}.
Player current rank: #${rank.number} ${rank.name} (${rank.tierLabel}).
Player request / focus: "${goal}"
Language: ${language === 'es' ? 'Spanish (natural FGC Spanish)' : 'English'}.

GROUNDED ${character.name.toUpperCase()} DATA:
Key Moves: ${movesRef}
Punishers: ${punishRef}
Verified Combos:
${combosRef}

STRICT NOTATION RULES (CRITICAL so our live controller tracker can track every input!):
- Every scenario's "notation" MUST use ONLY clean Tekken tokens separated by "," or ">":
  directions (f, b, d, u, df, db, uf, ub, n, qcf, qcb, ws) and buttons (1, 2, 3, 4, 1+2, 3+4, 2+3, 1+4).
  Valid examples: "df+2", "qcf+2", "d+4,2,1+2", "b+1,2", "df+2 > df+4 > b+1,2 > qcf+2", "3,2,b > 4 > qcf+2", "3,2 > d+1+2".
- Do NOT put words like "(CH)" or "Dash" inside the "notation" field (put Counter Hit in dummySetup.counterHit=true and mention dash in coachTip).
- Always reference moves in objective & coachTip using exact Tekken notation (e.g. df+2, qcf+2, d+4,2,1+2) so our UI renders visual Tekken 8 buttons!
- Create 3 progressive, fun, high-impact scenarios/combos calibrated to ${rank.name} rank.`;

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tekkencoach-sess-'));
  const schemaPath = path.join(tmpDir, 'session-schema.json');
  const outPath = path.join(tmpDir, 'session-out.json');

  try {
    await fs.writeFile(schemaPath, JSON.stringify(SESSION_PLAN_SCHEMA, null, 2), 'utf8');
    const args = [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '--ignore-user-config',
      '--ignore-rules',
      '--no-subagents',
      '--sandbox',
      'read-only',
      '-m',
      model,
      '-c',
      'model_reasoning_effort="low"',
      '--output-schema',
      schemaPath,
      '-o',
      outPath,
      '-',
    ];

    await new Promise<void>((resolve, reject) => {
      const child = execFile(
        getCodexBinary(),
        args,
        { timeout: 60_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
        (error, _stdout, stderr) => {
          if (error) reject(new Error(stderr?.trim() || error.message));
          else resolve();
        }
      );
      child.stdin?.write(prompt);
      child.stdin?.end();
    });

    const raw = JSON.parse(await fs.readFile(outPath, 'utf8')) as {
      title: string;
      focusTag: string;
      briefing: string;
      winCondition: string;
      scenarios: Array<{
        title: string;
        kind: CoachingSessionPlan['scenarios'][number]['kind'];
        notation: string;
        targetReps: number;
        expectedDamage: number;
        dummySetup: { action: string; guard: string; position: string; counterHit: boolean };
        objective: string;
        coachTip: string;
      }>;
    };

    const id = `ai-session-${crypto.randomUUID().slice(0, 8)}`;
    return {
      id,
      characterId: character.id,
      title: raw.title,
      rankTier: rank.tier as RankTierId,
      rankRangeLabel: `${rank.name} Custom Session`,
      minRankNumber: rank.number,
      targetRankNumber: rank.number,
      isAiGenerated: true,
      focusTag: raw.focusTag,
      briefing: raw.briefing,
      winCondition: raw.winCondition,
      scenarios: raw.scenarios.map((s, idx) => ({
        id: `${id}-sc-${idx + 1}`,
        ...s,
      })),
    };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
