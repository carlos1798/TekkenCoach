import fs from 'node:fs';
import path from 'node:path';
import { CHARACTER_GUIDES, getCharacterById } from '../data/characters/index.js';
import { buildRankedSessionsForCharacter, buildSessionFromCombo } from '../data/sessions/builder.js';
import { coachMessage } from '../shared/coachMessages.js';
import { ComboRecorder, IDLE_RECORDING } from '../shared/comboRecorder.js';
import {
  CustomComboError, readCustomCombos, sameInputs, saveCustomCombo, withCustomCombos, type CustomComboStore,
} from '../shared/customCombos.js';
import type {
  ActivePracticeMode,
  ActiveSessionState,
  Button,
  CharacterFrameDataPack,
  CharacterGuide,
  CoachingSessionPlan,
  ComboRecordingState,
  ComboRoute,
  ComboVerification,
  Direction,
  DrillMatchProgress,
  InputFrame,
  KeyboardBindingMap,
  LanguageId,
  LiveCoachConfig,
  LiveGameHudState,
  OverlayConfig,
  ParsedToken,
  SessionScenario,
  SessionStats,
  TutorialStep,
} from '../shared/types.js';
import {
  CHORD_WINDOW_MS, formatInputFrame, matchesToken, parseTekkenNotation, pressedButtons, SAME_FRAME_MS,
} from './notation.js';
import {
  attackPresses, attackPressTimes, evaluateComboAttempt, isBlockingDrill, matchComboInputs, parseComboSegments,
  type ComboEvaluation, type ComboHudResult,
} from './comboVerifier.js';
import { buildSegmentHitResults, expectedHitsForRoute, HitLedger, parseScaling } from './hitTracker.js';
import { DATA_DIR } from './paths.js';
import {
  analyzeComboTiming, readTimingBaselines, timingRouteKey, withTimingBaseline,
  type ComboTimingBaseline, type ComboTimingReport,
} from './timingAnalyzer.js';
import { hydrateCharacterGuide, hydrateSessionPlans } from './tekkendocsSync.js';

const MAX_RECENT_INPUTS = 36;
const HUD_IDLE_MS = 1750;
// Includes move startup, game display latency and the interval between OCR samples.
const HUD_INPUT_LOOKBACK_MS = 850;

export type HudSample = Pick<LiveGameHudState, 'synced'> & Partial<Pick<LiveGameHudState,
  'totalDamage' | 'maxComboDamage' | 'hitProperty' | 'lastHitDamage' | 'lastHitScaling' |
  'startupFrames' | 'frameAdvantage' | 'status' | 'distance'>> & {
  timestamp: number;
  comboHits?: number;
  comboDamage?: number;
};

interface VerifiedEvent {
  kind: 'hit_rep' | 'combo_landed' | 'combo_dropped' | 'wrong_move';
  summary: string;
  damage: number;
  hits: number;
}
const SEQUENCE_TIMEOUT_MS = 1800;
const COMBO_SEGMENT_IDLE_TIMEOUT_MS = 2300;
const DIAGONAL_GRACE_MS = 55; // ~3.3 frames Tekken-like diagonal input buffer
const PROGRESS_FILE = path.join(DATA_DIR, 'progress.json');
/** Combo Dojo classes and every other custom session each keep this many, so neither evicts the other. */
const MAX_CUSTOM_SESSIONS = 12;
const isDojoSession = (id: string) => id.startsWith('combo-class-');

export const DEFAULT_KEYBINDS: KeyboardBindingMap = {
  up: 'KeyW',
  down: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  b1: 'KeyU',
  b2: 'KeyI',
  b3: 'KeyJ',
  b4: 'KeyK',
  b12: 'KeyO',
  b34: 'KeyL',
  b23: 'KeyH',
  b14: 'KeyP',
};

interface PersistedRankProgress {
  byCharacter: Record<
    string,
    {
      currentRankNumber: number;
      completedScenarioIds: string[];
      completedSessionIds: string[];
      completedStepIds?: string[];
    }
  >;
  customSessions?: CoachingSessionPlan[];
  /** The player's own combos per fighter, newest first. */
  customCombos?: CustomComboStore;
  keybinds?: KeyboardBindingMap;
  liveConfig?: Partial<LiveCoachConfig>;
  overlay?: OverlayConfig;
  comboTimingBaselines?: Record<string, ComboTimingBaseline>;
  lastCharacterId?: string;
}

export class CoachEngine {
  private character: CharacterGuide;
  private activeMode: ActivePracticeMode = 'session';
  private activeStepIndex = 0;
  private activeComboId: string | null = null;
  private recentInputs: InputFrame[] = [];
  private nextInputId = 1;

  // Presses are button edges: `lastFrame` tells what was already held.
  private lastFrame: InputFrame | null = null;
  private livePress: { startedAt: number; buttons: Button[]; partial: boolean } | null = null;
  /** Half a chord looks like a wrong button until its window closes. */
  private pendingMiss: (() => void) | null = null;

  private drillProgress: DrillMatchProgress;
  private sequenceStartedAt: number | null = null;
  private lastMatchedAt: number | null = null;

  // Combo lab tracking (per-segment cadence aware)
  private comboSegmentIndex = 0;
  private comboTokenIndex = 0;
  private comboSegmentTokens: ParsedToken[][] = [];
  private lastComboHitAt: number | null = null;
  private comboSegmentTimestamps: number[] = [];

  private stats: SessionStats;
  private language: LanguageId = 'es';

  // Coaching Session state (Ranked Classes & AI Custom Scenarios)
  private frameDataPacks = new Map<string, CharacterFrameDataPack>();
  private customSessions: CoachingSessionPlan[] = [];
  private customCombos: CustomComboStore = {};
  private recorder: ComboRecorder | null = null;
  private activeSession: CoachingSessionPlan | null = null;
  private activeScenarioIndex = 0;
  private sessionDrill: DrillMatchProgress | null = null;
  private sessionStartedAt: number | null = null;
  private sessionLastMatchedAt: number | null = null;
  private progressStore: PersistedRankProgress = { byCharacter: {} };

  // Real-time Tekken 8 Practice Mode HUD telemetry (read directly from Tekken 8 screen via WinRT OCR)
  private liveHud: LiveGameHudState = {
    synced: false,
    updatedAt: null,
    totalDamage: null,
    maxComboDamage: null,
    hitProperty: '',
    lastHitDamage: null,
    lastHitScaling: '',
    startupFrames: '',
    frameAdvantage: '',
    status: '',
    distance: null,
    activeComboDamage: 0,
    activeComboHits: 0,
    inCombo: false,
    lastComboDamage: 0,
    lastComboHits: 0,
    lastHitVerifiedAt: null,
  };
  private hudStart: number | null = null;
  private starterDamageMatched = false;
  private conflictingMove?: string;
  private previousWindowEnd = -Infinity;
  private sawScaledHit = false;
  private damageDelta = 0;
  private hitLedger = new HitLedger();
  /** Starter press of the route being typed while no HUD can confirm it. */
  private inputRunStart: number | null = null;
  private firstTargetInputId = 1;
  private verificationId = Date.now();
  private inputHistory: InputFrame[] = [];
  private hudUpdates: HudSample[] = [];
  private evaluations: ComboEvaluation[] = [];
  private timingBaselines: Record<string, ComboTimingBaseline> = {};
  private lastTimingReport: ComboTimingReport | null = null;

  /** Without an id, resumes with the last fighter the player chose. */
  constructor(initialCharacterId?: string) {
    this.progressStore = this.loadProgressStore();
    if (Array.isArray(this.progressStore.customSessions)) {
      this.customSessions = this.progressStore.customSessions;
    }
    this.timingBaselines = readTimingBaselines(this.progressStore.comboTimingBaselines);
    this.customCombos = readCustomCombos(this.progressStore.customCombos);
    this.progressStore.customCombos = this.customCombos;
    this.character = this.withCustom(
      getCharacterById(initialCharacterId ?? this.progressStore.lastCharacterId ?? 'paul') ?? CHARACTER_GUIDES[0]);
    this.stats = this.createEmptyStats(this.character.id);
    this.stats.completedStepIds = [...(this.getCharProgress(this.character.id).completedStepIds ?? [])];
    this.drillProgress = this.createDrillProgress(this.getActiveStep());
    if (this.character.combos.length > 0) {
      this.selectCombo(this.character.combos[0].id);
    }
    this.initDefaultSessionForCharacter(this.character.id);
  }

  /** Language of the diagnostics and combo verdicts. */
  public setLanguage(language: LanguageId) {
    this.language = language;
  }

  public exportProgress(): PersistedRankProgress {
    return this.progressStore;
  }

  /** Replaces the saved progress with a backup. Returns false, changing nothing, when it is not one. */
  public importProgress(data: unknown): boolean {
    const progress = data as PersistedRankProgress | null;
    const byCharacter = progress?.byCharacter;
    if (!byCharacter || typeof byCharacter !== 'object' || Array.isArray(byCharacter)) return false;
    const strings = (value: unknown) => Array.isArray(value) && value.every(item => typeof item === 'string');
    const valid = Object.values(byCharacter).every(entry =>
      Number.isInteger(entry?.currentRankNumber) && entry.currentRankNumber >= 1 && entry.currentRankNumber <= 30 &&
      strings(entry.completedScenarioIds) && strings(entry.completedSessionIds) &&
      (entry.completedStepIds === undefined || strings(entry.completedStepIds)));
    const sessions = progress.customSessions ?? [];
    if (!valid || !Array.isArray(sessions) || !sessions.every(s =>
      s && typeof s.id === 'string' && typeof s.characterId === 'string' && Array.isArray(s.scenarios) &&
      s.scenarios.length > 0 && s.scenarios.every(sc => typeof sc?.notation === 'string' && sc.dummySetup))) return false;
    const keybinds = Object.fromEntries(Object.keys(DEFAULT_KEYBINDS).flatMap(slot => {
      const code = progress.keybinds?.[slot as keyof KeyboardBindingMap];
      return typeof code === 'string' ? [[slot, code]] : [];
    }));

    this.progressStore = {
      byCharacter, customSessions: sessions,
      customCombos: readCustomCombos(progress.customCombos),
      keybinds: { ...DEFAULT_KEYBINDS, ...keybinds },
      liveConfig: progress.liveConfig, overlay: progress.overlay,
      comboTimingBaselines: readTimingBaselines(progress.comboTimingBaselines),
    };
    this.customSessions = sessions;
    this.customCombos = this.progressStore.customCombos!;
    this.timingBaselines = this.progressStore.comboTimingBaselines!;
    this.lastTimingReport = null;
    this.selectCharacter(this.character.id); // Also saves
    return true;
  }

  public getKeybinds(): KeyboardBindingMap {
    return { ...DEFAULT_KEYBINDS, ...(this.progressStore.keybinds ?? {}) };
  }

  public updateKeybinds(patch: Partial<KeyboardBindingMap>): KeyboardBindingMap {
    this.progressStore.keybinds = { ...this.getKeybinds(), ...patch };
    this.saveProgressStore();
    return this.progressStore.keybinds;
  }

  public getSavedLiveConfig(): Partial<LiveCoachConfig> | undefined {
    return this.progressStore.liveConfig;
  }

  public saveLiveConfig(cfg: LiveCoachConfig) {
    this.progressStore.liveConfig = cfg;
    this.saveProgressStore();
  }

  public getSavedOverlayConfig(): OverlayConfig | undefined {
    return this.progressStore.overlay;
  }

  public saveOverlayConfig(cfg: OverlayConfig) {
    this.progressStore.overlay = cfg;
    this.saveProgressStore();
  }

  private loadProgressStore(): PersistedRankProgress {
    if (!fs.existsSync(PROGRESS_FILE)) return { byCharacter: {} };
    try {
      const parsed = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')) as PersistedRankProgress | null;
      if (parsed?.byCharacter && typeof parsed.byCharacter === 'object') return parsed;
    } catch {
      // Damaged: handled below
    }
    try {
      // The next save replaces the file, so keep what the player had.
      fs.copyFileSync(PROGRESS_FILE, `${PROGRESS_FILE}.corrupt.bak`);
      console.warn('[progress] progress.json is damaged. Kept a copy as progress.json.corrupt.bak');
    } catch {
      // Nothing left to rescue
    }
    return { byCharacter: {} };
  }

  private saveProgressStore() {
    const temp = `${PROGRESS_FILE}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(PROGRESS_FILE), { recursive: true });
      // A crash halfway through the write must not cost the player their progress.
      fs.writeFileSync(temp, JSON.stringify(this.progressStore, null, 2), 'utf8');
      fs.renameSync(temp, PROGRESS_FILE);
    } catch (err) {
      console.warn('[progress] Could not save:', (err as Error).message);
      fs.rmSync(temp, { force: true });
    }
  }

  private getCharProgress(characterId: string) {
    if (!this.progressStore.byCharacter[characterId]) {
      this.progressStore.byCharacter[characterId] = {
        currentRankNumber: 1,
        completedScenarioIds: [],
        completedSessionIds: [],
        completedStepIds: [],
      };
    }
    if (!this.progressStore.byCharacter[characterId].completedStepIds) {
      this.progressStore.byCharacter[characterId].completedStepIds = [];
    }
    return this.progressStore.byCharacter[characterId];
  }

  private createScenarioDrill(sc: SessionScenario): DrillMatchProgress {
    return {
      drillId: sc.id,
      notation: sc.notation,
      tokens: parseTekkenNotation(sc.notation),
      matchedCount: 0,
      completedReps: 0,
      targetReps: sc.targetReps,
      status: 'idle',
      lastDiagnostic: null,
      lastAttemptMs: null,
      attempts: 0,
      successes: 0,
      missedInputs: [],
    };
  }

  private initDefaultSessionForCharacter(characterId: string) {
    const sessions = this.getAvailableSessions(characterId);
    if (sessions.length === 0) {
      // Build a lightweight fallback session from the character's tutorial so every character works
      const fallback: CoachingSessionPlan = {
        id: `${characterId}-class-starter`,
        characterId,
        title: `${this.character.name} Starter Coaching Session`,
        rankTier: 'beginner',
        rankRangeLabel: 'Beginner → 2nd Dan',
        minRankNumber: 1,
        targetRankNumber: 3,
        focusTag: 'Core Fundamentals',
        briefing: this.character.summary,
        winCondition: 'Complete the starter drills cleanly.',
        scenarios: this.character.tutorial.slice(0, 3).map((t) => ({
          id: `sc-${t.id}`,
          title: t.title,
          kind: 'scenario',
          notation: t.notation,
          targetReps: t.targetReps,
          expectedDamage: t.expectedDamage,
          dummySetup: { action: 'Stand', guard: 'Off', position: 'Midscreen' },
          objective: t.explanation,
          coachTip: t.commonMistake,
        })),
      };
      this.loadSessionPlan(fallback, 0);
      return;
    }
    const charProg = this.getCharProgress(characterId);
    const matching =
      sessions.find(
        (s) =>
          charProg.currentRankNumber >= s.minRankNumber &&
          charProg.currentRankNumber <= s.targetRankNumber
      ) ?? sessions[0];
    this.loadSessionPlan(matching, 0);
  }

  public applyOfficialFrameData(pack: CharacterFrameDataPack) {
    this.frameDataPacks.set(pack.characterId, pack);
    if (this.character.id === pack.characterId) {
      const base = getCharacterById(pack.characterId) ?? this.character;
      this.character = this.withCustom(hydrateCharacterGuide(base, pack));
      // If active tutorial step came from the pre-sync placeholder, refresh drill to the real hydrated tutorial!
      if (!this.character.tutorial.some((s) => s.id === this.drillProgress.drillId)) {
        this.activeStepIndex = 0;
        this.drillProgress = this.createDrillProgress(this.getActiveStep());
      }
      if (this.activeSession && !this.activeSession.isAiGenerated) {
        const refreshed = this.getAvailableSessions(pack.characterId).find(
          (s) => s.id === this.activeSession?.id
        );
        if (refreshed) {
          this.activeSession = refreshed;
        } else {
          this.initDefaultSessionForCharacter(pack.characterId);
        }
      }
    }
  }

  public getFrameDataPack(characterId = this.character.id): CharacterFrameDataPack | null {
    return this.frameDataPacks.get(characterId) ?? null;
  }

  public getAvailableSessions(characterId = this.character.id): CoachingSessionPlan[] {
    const guide =
      characterId === this.character.id
        ? this.character
        : (getCharacterById(characterId) ?? this.character);
    const rawBuiltIn = buildRankedSessionsForCharacter(guide);
    const pack = this.frameDataPacks.get(characterId);
    const builtIn = pack ? hydrateSessionPlans(rawBuiltIn, pack) : rawBuiltIn;
    const custom = this.customSessions.filter((s) => s.characterId === characterId);
    return [...custom, ...builtIn];
  }

  public addCustomSession(plan: CoachingSessionPlan): ActiveSessionState {
    const kept = { dojo: 0, other: 0 };
    this.customSessions = [plan, ...this.customSessions.filter((s) => s.id !== plan.id)]
      .filter((s) => ++kept[isDojoSession(s.id) ? 'dojo' : 'other'] <= MAX_CUSTOM_SESSIONS);
    this.progressStore.customSessions = this.customSessions;
    this.saveProgressStore();
    return this.loadSessionPlan(plan, 0);
  }

  public deleteCustomSession(sessionId: string): ActiveSessionState | null {
    this.customSessions = this.customSessions.filter((s) => s.id !== sessionId);
    this.progressStore.customSessions = this.customSessions;
    this.saveProgressStore();
    if (this.activeSession?.id === sessionId) {
      this.initDefaultSessionForCharacter(this.character.id);
    }
    return this.getSessionState();
  }

  private withCustom(guide: CharacterGuide): CharacterGuide {
    return withCustomCombos(guide, this.customCombos[guide.id]);
  }

  private storeCustomCombos(characterId: string, list: ComboRoute[]) {
    const { [characterId]: _previous, ...others } = this.customCombos;
    this.customCombos = list.length ? { ...others, [characterId]: list } : others;
    this.progressStore.customCombos = this.customCombos;
    if (this.character.id === characterId) this.character = this.withCustom(this.character);
    this.saveProgressStore();
  }

  /** Creates a combo, or updates the one with its id. Throws `CustomComboError` when it cannot be trained. */
  public saveCustomCombo(input: unknown, characterId = this.character.id): ComboRoute {
    if (!getCharacterById(characterId)) throw new CustomComboError('character');
    const list = this.customCombos[characterId] ?? [];
    const { list: next, combo } = saveCustomCombo(list, characterId, input);
    const previous = list.find(c => c.id === combo.id);
    this.storeCustomCombos(characterId, next);
    if (previous) this.refreshComboClass(characterId, previous, combo);
    if (this.character.id === characterId) this.selectCombo(combo.id);
    return combo;
  }

  public deleteCustomCombo(comboId: string, characterId = this.character.id): void {
    const list = this.customCombos[characterId] ?? [];
    if (!list.some(c => c.id === comboId)) throw new CustomComboError('not_found');
    this.storeCustomCombos(characterId, list.filter(c => c.id !== comboId));
    this.deleteCustomSession(`combo-class-${characterId}-${comboId}`);
    if (this.activeComboId !== comboId) return;
    const [first] = this.character.combos;
    if (first) this.selectCombo(first.id);
    else this.activeComboId = null;
  }

  /** The Dojo keeps each class it built. An edited combo needs a new one, and its old reps no longer count. */
  private refreshComboClass(characterId: string, previous: ComboRoute, combo: ComboRoute) {
    const id = `combo-class-${characterId}-${combo.id}`;
    if (!this.customSessions.some(s => s.id === id)) return;
    const guide = characterId === this.character.id ? this.character : getCharacterById(characterId)!;
    const progress = this.getCharProgress(characterId);
    const plan = buildSessionFromCombo(guide, combo, progress.currentRankNumber);
    this.customSessions = this.customSessions.map(s => s.id === id ? plan : s);
    this.progressStore.customSessions = this.customSessions;
    if (!sameInputs(previous.fullNotation, combo.fullNotation)) {
      progress.completedScenarioIds = progress.completedScenarioIds.filter(done => !done.startsWith(`${combo.id}-step-`));
      progress.completedSessionIds = progress.completedSessionIds.filter(done => done !== id);
    }
    this.saveProgressStore();
    if (this.activeSession?.id === id) this.loadSessionPlan(plan, 0);
  }

  public isRecording(): boolean {
    return this.recorder !== null;
  }

  /** Records every input until `finishRecording`. The active drill waits: these inputs are not attempts at it. */
  public startRecording(now = Date.now()): ComboRecordingState {
    if (!this.recorder) {
      this.pendingMiss = null;
      this.resetHudTarget();
      this.recorder = new ComboRecorder(now, { moves: this.getFrameDataPack()?.moves, previous: this.recentInputs.at(-1) });
    }
    return this.getRecordingState();
  }

  public getRecordingState(): ComboRecordingState {
    return this.recorder?.state() ?? IDLE_RECORDING;
  }

  /** Stops taking inputs. Returns how many milliseconds the HUD may still need to show the last hit. */
  public closeRecording(now = Date.now()): number {
    const wait = this.recorder?.close(now) ?? 0;
    return this.liveHud.synced ? wait : 0;
  }

  /** The recorded combo, or null when nothing was attacked. */
  public finishRecording(): ComboRoute | null {
    const draft = this.recorder?.draft(this.language) ?? null;
    this.cancelRecording();
    return draft;
  }

  public cancelRecording() {
    if (!this.recorder) return;
    this.recorder = null;
    this.setMode(this.activeMode); // Half-done drills start again
    this.resetHudTarget();
  }

  public clearInputs() {
    this.recentInputs = [];
    this.inputHistory = [];
  }

  public resetCombo() {
    if (this.activeMode === 'combos') this.resetHudTarget();
    this.comboSegmentIndex = 0;
    this.comboTokenIndex = 0;
    this.lastComboHitAt = null;
    this.comboSegmentTimestamps = [];
    return this.getComboState();
  }

  public advanceNext(): { advanced: boolean; label: string } {
    if (this.activeMode === 'session' && this.activeSession) {
      if (this.activeScenarioIndex < this.activeSession.scenarios.length - 1) {
        this.selectSessionScenario(this.activeScenarioIndex + 1);
        return {
          advanced: true,
          label: this.activeSession.scenarios[this.activeScenarioIndex].title,
        };
      }
      const all = this.getAvailableSessions();
      const idx = all.findIndex((s) => s.id === this.activeSession?.id);
      if (idx >= 0 && idx < all.length - 1) {
        this.loadSessionPlan(all[idx + 1], 0);
        return { advanced: true, label: all[idx + 1].title };
      }
      return { advanced: false, label: '' };
    }
    if (this.activeMode === 'tutorial') {
      if (this.activeStepIndex < this.character.tutorial.length - 1) {
        this.selectStep(this.character.tutorial[this.activeStepIndex + 1].id);
        return { advanced: true, label: this.getActiveStep().title };
      }
    }
    return { advanced: false, label: '' };
  }

  public selectSessionById(sessionId: string, scenarioIndex = 0): ActiveSessionState {
    const found = this.getAvailableSessions().find((s) => s.id === sessionId);
    if (!found) {
      throw new Error(`Unknown coaching session: ${sessionId}`);
    }
    return this.loadSessionPlan(found, scenarioIndex);
  }

  public loadSessionPlan(plan: CoachingSessionPlan, scenarioIndex = 0): ActiveSessionState {
    if (this.activeMode === 'session') this.resetHudTarget();
    this.activeSession = plan;
    const clampedIdx = Math.max(0, Math.min(plan.scenarios.length - 1, scenarioIndex));
    this.activeScenarioIndex = clampedIdx;
    this.pendingMiss = null;
    this.sessionDrill = this.createScenarioDrill(plan.scenarios[clampedIdx]);
    this.sessionStartedAt = null;
    this.sessionLastMatchedAt = null;
    return this.getSessionState()!;
  }

  public selectSessionScenario(scenarioIndex: number): ActiveSessionState {
    if (!this.activeSession) {
      throw new Error('No active coaching session');
    }
    return this.loadSessionPlan(this.activeSession, scenarioIndex);
  }

  public resetSessionScenario(): ActiveSessionState {
    if (!this.activeSession) {
      throw new Error('No active coaching session');
    }
    return this.loadSessionPlan(this.activeSession, this.activeScenarioIndex);
  }

  public setCurrentRank(rankNumber: number): ActiveSessionState {
    const prog = this.getCharProgress(this.character.id);
    prog.currentRankNumber = Math.max(1, Math.min(30, Math.round(rankNumber)));
    this.saveProgressStore();
    return this.getSessionState()!;
  }

  public getSessionState(): ActiveSessionState | null {
    if (!this.activeSession || !this.sessionDrill) return null;
    const prog = this.getCharProgress(this.character.id);
    return {
      session: this.activeSession,
      scenarioIndex: this.activeScenarioIndex,
      drill: this.sessionDrill,
      completedScenarioIds: prog.completedScenarioIds,
      completedSessionIds: prog.completedSessionIds,
      currentRankNumber: prog.currentRankNumber,
    };
  }

  private createEmptyStats(characterId: string): SessionStats {
    return {
      characterId,
      totalInputs: 0,
      totalAttempts: 0,
      totalSuccesses: 0,
      completedStepIds: [],
      comboPracticeHistory: [],
      recentEvents: [],
    };
  }

  private createDrillProgress(step: TutorialStep): DrillMatchProgress {
    return {
      drillId: step.id,
      notation: step.notation,
      tokens: parseTekkenNotation(step.notation),
      matchedCount: 0,
      completedReps: 0,
      targetReps: step.targetReps,
      status: 'idle',
      lastDiagnostic: null,
      lastAttemptMs: null,
      attempts: 0,
      successes: 0,
      missedInputs: [],
    };
  }

  public getMode(): ActivePracticeMode {
    return this.activeMode;
  }

  public setMode(mode: ActivePracticeMode): ActivePracticeMode {
    if (mode !== this.activeMode) this.resetHudTarget();
    this.activeMode = mode;
    // Reset in-flight partial buffers cleanly when switching mode
    this.pendingMiss = null;
    this.drillProgress.matchedCount = 0;
    this.sequenceStartedAt = null;
    this.lastMatchedAt = null;
    this.comboSegmentIndex = 0;
    this.comboTokenIndex = 0;
    this.lastComboHitAt = null;
    this.comboSegmentTimestamps = [];
    if (this.sessionDrill) {
      this.sessionDrill.matchedCount = 0;
    }
    this.sessionStartedAt = null;
    this.sessionLastMatchedAt = null;
    return this.activeMode;
  }

  public getCharacter(): CharacterGuide {
    return this.character;
  }

  public selectCharacter(characterId: string): CharacterGuide {
    const found = getCharacterById(characterId);
    if (!found) {
      throw new Error(`Unknown character: ${characterId}`);
    }
    const pack = this.frameDataPacks.get(found.id);
    this.resetHudTarget();
    this.recorder = null; // It was recording the previous fighter
    this.character = this.withCustom(pack ? hydrateCharacterGuide(found, pack) : found);
    this.activeStepIndex = 0;
    this.stats = this.createEmptyStats(found.id);
    this.stats.completedStepIds = [...(this.getCharProgress(found.id).completedStepIds ?? [])];
    this.drillProgress = this.createDrillProgress(this.getActiveStep());
    this.sequenceStartedAt = null;
    this.lastMatchedAt = null;
    if (found.combos.length > 0) {
      this.selectCombo(found.combos[0].id);
    } else {
      this.activeComboId = null;
    }
    this.initDefaultSessionForCharacter(found.id);
    this.progressStore.lastCharacterId = found.id;
    this.saveProgressStore();
    return this.character;
  }

  public getActiveStep(): TutorialStep {
    return this.character.tutorial[this.activeStepIndex] ?? this.character.tutorial[0];
  }

  public selectStep(stepId: string): DrillMatchProgress {
    const idx = this.character.tutorial.findIndex((s) => s.id === stepId);
    if (idx === -1) {
      throw new Error(`Unknown tutorial step: ${stepId}`);
    }
    if (this.activeMode === 'tutorial') this.resetHudTarget();
    this.activeStepIndex = idx;
    this.pendingMiss = null;
    this.drillProgress = this.createDrillProgress(this.character.tutorial[idx]);
    this.sequenceStartedAt = null;
    this.lastMatchedAt = null;
    return this.drillProgress;
  }

  public resetDrill(): DrillMatchProgress {
    if (this.activeMode === 'tutorial') this.resetHudTarget();
    this.pendingMiss = null;
    this.drillProgress = this.createDrillProgress(this.getActiveStep());
    this.sequenceStartedAt = null;
    this.lastMatchedAt = null;
    return this.drillProgress;
  }

  public selectCombo(comboId: string): ComboRoute {
    const combo = this.character.combos.find((c) => c.id === comboId);
    if (!combo) {
      throw new Error(`Unknown combo: ${comboId}`);
    }
    this.activeComboId = combo.id;
    if (this.activeMode === 'combos') this.resetHudTarget();
    this.comboSegmentTokens = combo.segments.map((s) => parseTekkenNotation(s.notation));
    this.comboSegmentIndex = 0;
    this.comboTokenIndex = 0;
    this.lastComboHitAt = null;
    this.comboSegmentTimestamps = [];
    return combo;
  }

  public getComboState() {
    const combo = this.character.combos.find((c) => c.id === this.activeComboId) ?? null;
    return {
      activeComboId: this.activeComboId,
      combo,
      segmentIndex: this.activeMode === 'combos'
        ? this.liveHud.liveSegmentIndex ?? this.comboSegmentIndex : this.comboSegmentIndex,
      tokenIndex: this.comboTokenIndex,
      totalSegments: this.comboSegmentTokens.length,
    };
  }

  public getDrillProgress(): DrillMatchProgress {
    return this.drillProgress;
  }

  public getRecentInputs(): InputFrame[] {
    return this.recentInputs;
  }

  public getLiveHud(): LiveGameHudState {
    return this.liveHud;
  }

  public getComboTrace() {
    return {
      hudUpdates: this.hudUpdates.slice(),
      inputs: this.inputHistory.slice(-40),
      evaluations: this.evaluations.slice(),
      lastTimingReport: this.lastTimingReport,
      liveSegmentHits: this.liveHud.liveSegmentHits ?? [],
      hitEvents: this.hitLedger.events.slice(),
    };
  }

  /** Link timing of the latest attempt at the active target, or null when practicing something else. */
  public getLastTimingReport(): ComboTimingReport | null {
    const report = this.lastTimingReport;
    return report && report.characterId === this.character.id && report.notation === this.hudTarget()?.notation
      ? report : null;
  }

  private recordTiming(
    verification: ComboVerification, notation: string, inputs: InputFrame[], hud: ComboHudResult
  ) {
    const characterId = this.character.id;
    const key = timingRouteKey(characterId, notation);
    const timing = analyzeComboTiming({
      characterId, notation, verification, inputs, hud, baseline: this.timingBaselines[key],
    });
    if (!timing) return;
    this.lastTimingReport = timing.report;
    if (!timing.nextBaseline) return;
    this.timingBaselines = withTimingBaseline(this.timingBaselines, key, timing.nextBaseline);
    this.progressStore.comboTimingBaselines = this.timingBaselines;
    this.saveProgressStore();
  }

  public getCoachContext() {
    const session = this.activeMode === 'session' ? this.getSessionState() : null;
    const scenario = session?.session.scenarios[session.scenarioIndex];
    const combo = this.activeMode === 'combos' ? this.getComboState().combo :
      this.character.combos.find(c => session?.session.id === `combo-class-${this.character.id}-${c.id}`);
    const target = this.hudTarget();
    const drill = session?.drill ?? this.drillProgress;
    const attempts = this.evaluations.filter(e =>
      e.characterId === this.character.id && e.targetId === target?.id && e.notation === target.notation
    );
    return {
      character: this.character,
      drill,
      stats: this.stats,
      recentInputs: this.recentInputs.filter(f => f.id >= this.firstTargetInputId),
      activePracticeMode: this.activeMode,
      activeComboName: combo?.name,
      activeComboRoute: combo?.fullNotation,
      activeScenario: scenario,
      comboAttempts: attempts,
      lastTimingReport: this.getLastTimingReport(),
      liveHud: this.liveHud,
    };
  }

  /** The session drill the dummy blocks, which only the inputs can confirm. */
  private isBlockingSession() {
    const scenario = this.activeMode === 'session' && this.activeSession?.scenarios[this.activeScenarioIndex];
    return Boolean(scenario) && isBlockingDrill(scenario as SessionScenario);
  }

  /** Tutorial steps the dummy can confirm: an attack that it does not block. */
  private isHitTutorial() {
    const step = this.getActiveStep();
    return this.activeMode === 'tutorial' && parseComboSegments(step.notation).length > 0 && !isBlockingDrill({
      kind: step.module === 'Punishment' ? 'punish' : 'scenario',
      dummySetup: { action: '', guard: step.practiceSetup, position: '' },
    });
  }

  /** What HUD damage is checked against. */
  private hudTarget() {
    // Without the HUD, a tutorial counts its inputs, so there is nothing to check.
    return this.activeMode === 'tutorial' && !this.liveHud.synced && this.hudStart === null ? null : this.routeTarget();
  }

  private routeTarget() {
    if (this.recorder || this.isBlockingSession()) return null;
    if (this.activeMode === 'session' && this.activeSession) {
      return this.activeSession.scenarios[this.activeScenarioIndex];
    }
    if (this.activeMode === 'combos') {
      const combo = this.getComboState().combo;
      if (combo) return { id: combo.id, notation: combo.fullNotation, expectedDamage: combo.damage ?? undefined };
    }
    if (this.isHitTutorial()) {
      const step = this.getActiveStep();
      return { id: step.id, notation: step.notation, expectedDamage: step.expectedDamage };
    }
    return null;
  }

  private clearHudWindow() {
    this.hitLedger.clear();
    this.inputRunStart = null;
    this.liveHud.liveSegmentHits = undefined;
    if (this.hudStart !== null) this.previousWindowEnd = this.liveHud.lastHitVerifiedAt!;
    this.hudStart = null;
    this.starterDamageMatched = false;
    this.conflictingMove = undefined;
    this.sawScaledHit = false;
    this.damageDelta = 0;
    this.liveHud.inCombo = false;
    this.liveHud.activeComboDamage = 0;
    this.liveHud.activeComboHits = 0;
    this.liveHud.liveSegmentIndex = undefined;
  }

  private resetHudTarget() {
    this.clearHudWindow();
    this.liveHud.lastComboVerification = undefined;
    this.firstTargetInputId = this.nextInputId;
  }

  private windowInputs() {
    return this.inputHistory.filter(f => f.id >= this.firstTargetInputId && f.timestamp > this.previousWindowEnd &&
      f.timestamp >= this.hudStart! - HUD_INPUT_LOOKBACK_MS);
  }

  private checkStarterDamage(damage: number) {
    const target = this.hudTarget();
    const first = target?.notation.split('>')[0].trim().toLowerCase();
    const motion = first?.match(/^qc([bf])\+([1-4](?:\+[1-4])*)$/);
    if (!motion) return;
    const moves = this.getFrameDataPack()?.moves ?? [];
    const expected = moves.find(m => m.command.toLowerCase() === first)?.totalDamage ??
      this.character.keyMoves.find(m => m.notation.toLowerCase() === first)?.damage;
    if (!expected) return;
    this.starterDamageMatched = expected === damage;
    if (this.starterDamageMatched) return;
    const [, dir, buttons] = motion;
    const alternatives = [buttons, dir + '+' + buttons, 'd' + dir + '+' + buttons];
    this.conflictingMove = moves.find(m =>
      m.totalDamage === damage && alternatives.includes(m.command.toLowerCase()))?.command;
  }

  private windowHud() {
    return {
      comboStartTs: this.hudStart!,
      inputLookbackMs: HUD_INPUT_LOOKBACK_MS,
      starterDamageMatched: this.starterDamageMatched,
      conflictingMove: this.conflictingMove,
      comboEndTs: this.liveHud.lastHitVerifiedAt!,
      hudDamage: this.liveHud.activeComboDamage,
      hudHits: this.liveHud.activeComboHits,
      hitEvents: this.hitLedger.events,
      resetDetected: this.hitLedger.resetDetected,
    };
  }

  private expectedHits(notation: string) {
    return expectedHitsForRoute(parseComboSegments(notation), this.getFrameDataPack());
  }

  /** The route so far, with every input up to now. The hits may still be on their way. */
  private matchWindow(notation: string) {
    return matchComboInputs(notation, this.windowInputs(), {
      ...this.windowHud(), comboEndTs: undefined, expectedHitsBySegment: this.expectedHits(notation),
    });
  }

  /** When the player pressed the starter again, instead of a press that belongs to the route. */
  private restartPress(notation: string, inputs: InputFrame[], after: number, matched: readonly number[]) {
    const starter = parseComboSegments(notation)[0]?.attacks[0];
    if (!starter) return null;
    return attackPressTimes(starter, inputs).filter(at => at > after && !matched.includes(at)).at(-1) ?? null;
  }

  private updateLiveSegments() {
    const target = this.hudTarget();
    if (!target || this.hudStart === null) return;
    const match = this.matchWindow(target.notation);
    this.liveHud.liveSegmentIndex = match.liveSegmentIndex;
    this.liveHud.liveSegmentHits = buildSegmentHitResults({
      match, expectedHits: match.expectedHits!, hitEvents: this.hitLedger.events,
      hudHits: this.liveHud.activeComboHits, hudSynced: true, inCombo: true,
    });
    const drill = this.activeMode === 'session' ? this.sessionDrill : this.activeMode === 'tutorial' ? this.drillProgress : null;
    if (drill) {
      drill.status = 'in_progress';
      drill.lastDiagnostic = null;
    }
  }

  /** With the HUD off, shows which inputs were right without ever calling them hits. */
  private trackInputsOnly(now: number) {
    const target = this.routeTarget();
    if (!target) return;
    const inputs = this.inputHistory.filter(f => f.id >= this.firstTargetInputId &&
      f.timestamp >= (this.inputRunStart ?? now) - HUD_INPUT_LOOKBACK_MS);
    // The short lookback keeps a direction that was released just before the starter.
    const match = (start: number) => matchComboInputs(target.notation, inputs, {
      hudHits: 0, hudDamage: 0, comboStartTs: start, inputLookbackMs: 250, expectedHitsBySegment: this.expectedHits(target.notation),
    });
    let run = this.inputRunStart === null ? null : match(this.inputRunStart);
    const previous = run?.matchedPresses.filter(at => at < now - CHORD_WINDOW_MS).at(-1) ?? now;
    if (now - previous > COMBO_SEGMENT_IDLE_TIMEOUT_MS) run = null;
    const restart = this.restartPress(target.notation, inputs, run ? this.inputRunStart! : now - HUD_INPUT_LOOKBACK_MS,
      run?.matchedPresses ?? []);
    if (restart !== null) run = match(this.inputRunStart = restart);
    if (!run) this.inputRunStart = null;
    this.liveHud.liveSegmentHits = run?.starterMatched ? buildSegmentHitResults({
      match: run, expectedHits: run.expectedHits!, hudHits: 0, hudSynced: false, inCombo: false,
    }) : undefined;
  }

  private finishHudCombo(now: number): VerifiedEvent | null {
    if (this.hudStart === null) return null;
    const target = this.hudTarget();
    const hud = this.windowHud();
    const inputs = this.windowInputs();
    const { events: hitEvents, blockedSegment } = this.hitLedger;
    // Presses that come after the drop, up to the next attempt, still show what the player did right.
    const full = target && this.matchWindow(target.notation);
    const restartedAt = full && this.restartPress(target.notation, inputs, hud.comboEndTs, full.matchedPresses);
    this.liveHud.lastComboDamage = hud.hudDamage;
    this.liveHud.lastComboHits = hud.hudHits;
    this.clearHudWindow();
    if (!target) return null;

    const expectedHits = this.expectedHits(target.notation);
    const result = evaluateComboAttempt(target.notation, inputs, {
      ...hud, expectedDamage: target.expectedDamage, expectedHitsBySegment: expectedHits,
    }, this.language);
    const attempt = restartedAt === null ? inputs : inputs.filter(f => f.timestamp < restartedAt);
    const verification: ComboVerification & typeof result = {
      ...result, timestamp: now, id: ++this.verificationId, targetId: target.id, hitEvents,
      segmentHits: buildSegmentHitResults({
        match: matchComboInputs(target.notation, attempt, { ...hud, comboEndTs: undefined, expectedHitsBySegment: expectedHits }),
        expectedHits, hitEvents, hudHits: hud.hudHits, hudSynced: true, inCombo: false, outcome: result.outcome, blockedSegment,
      }),
    };
    this.liveHud.lastComboVerification = verification;
    const frames = inputs.filter(f => f.timestamp <= hud.comboEndTs + 150);
    const presses = attackPresses(frames).map(({ start, index, buttons }) => ({
      input: formatInputFrame({ ...frames[index], buttons }), ms: frames[start].timestamp - hud.comboStartTs,
    }));
    this.evaluations.push({
      ...verification, ...hud, notation: target.notation, characterId: this.character.id, presses,
    });
    if (this.evaluations.length > 10) this.evaluations.shift();
    this.recordTiming(verification, target.notation, inputs, hud);

    const landed = result.outcome === 'landed';
    if (this.activeMode === 'session' && this.activeSession && this.sessionDrill) {
      const sc = this.activeSession.scenarios[this.activeScenarioIndex];
      const dp = this.sessionDrill;
      dp.lastAttemptMs = hud.comboEndTs - hud.comboStartTs;
      if (landed) {
        this.creditSessionRep(sc, result.summary);
      } else {
        if (result.outcome === 'dropped') {
          dp.attempts++;
          this.stats.totalAttempts++;
        }
        dp.matchedCount = 0;
        dp.status = 'missed';
        dp.lastDiagnostic = result.summary;
      }
    } else if (this.activeMode === 'tutorial') {
      const dp = this.drillProgress;
      dp.lastAttemptMs = Math.max(16, hud.comboEndTs - hud.comboStartTs);
      if (landed) this.completeDrillRep(done => `${result.summary} (${done}/${dp.targetReps})`);
      else {
        if (result.outcome === 'dropped') {
          dp.attempts++;
          this.stats.totalAttempts++;
        }
        this.restartDrillSequence();
        dp.status = 'missed';
        dp.lastDiagnostic = result.summary;
      }
    } else if (this.activeMode === 'combos' && result.outcome !== 'wrong_move') {
      const combo = this.getComboState().combo!;
      this.stats.comboPracticeHistory.unshift({
        comboId: combo.id, comboName: combo.name,
        reachedSegment: landed ? result.totalSegments : result.segmentStates.indexOf('dropped'),
        totalSegments: result.totalSegments, completed: landed, estimatedDamage: hud.hudDamage,
        optimalDamage: combo.damage ?? hud.hudDamage, timestamp: now, diagnostic: result.summary,
      });
      this.stats.comboPracticeHistory.splice(12);
    }
    return {
      kind: landed ? (result.totalSegments === 1 ? 'hit_rep' : 'combo_landed')
        : result.outcome === 'dropped' ? 'combo_dropped' : 'wrong_move',
      summary: result.summary, damage: hud.hudDamage, hits: hud.hudHits,
    };
  }

  private hudResult(verifiedEvent: VerifiedEvent | null) {
    return {
      liveHud: this.liveHud, verifiedEvent, sessionState: this.getSessionState(), drill: this.drillProgress,
    };
  }

  public finalizeIdleHudCombo(now: number) {
    const lastHit = this.liveHud.lastHitVerifiedAt;
    return this.hudResult(lastHit !== null && now - lastHit >= HUD_IDLE_MS ? this.finishHudCombo(now) : null);
  }

  public processHudState(incoming: HudSample) {
    this.hudUpdates.push({ ...incoming });
    if (this.hudUpdates.length > 25) this.hudUpdates.shift();
    const { timestamp: now, synced, totalDamage, comboHits, comboDamage, ...info } = incoming;
    const hud = this.liveHud;
    if (synced && !hud.synced && !hud.inCombo) hud.liveSegmentHits = undefined; // Typed before the HUD could confirm it
    hud.synced = synced;
    if (!synced) return this.hudResult(null);
    const previous = hud.totalDamage;
    const delta = previous != null && totalDamage != null ? totalDamage - previous : 0;
    const elapsed = now - (hud.lastHitVerifiedAt ?? now);
    const hit = delta > 0 && delta <= 150;
    const target = hud.inCombo ? this.hudTarget() : null;
    const match = target && this.matchWindow(target.notation);
    const lastHitAt = hud.lastHitVerifiedAt ?? now;
    const restartedAt = match && this.restartPress(target.notation, this.windowInputs(), lastHitAt, match.matchedPresses);
    const wasReset = this.hitLedger.resetDetected;
    const reset = hit && match !== null && this.hitLedger.isReset({
      timestamp: now, scalingPct: parseScaling(info.lastHitScaling), comboHits, activeHits: hud.activeComboHits,
      sawScaledHit: this.sawScaledHit, lastHitAt, match, restartedAt,
    });
    // After a reset, only pressing the starter again opens another attempt. Its other hits belong to the broken one.
    const restarted = match !== null && restartedAt !== null;
    const routeDone = restarted && match.connectedSegments === match.segments.length;
    const freshStarter = hit && !reset && (restarted || !wasReset) &&
      ((info.lastHitScaling === '100%' && (this.sawScaledHit || elapsed >= 900 || routeDone)) ||
        (restarted && comboHits === 1 && hud.activeComboHits >= 2));
    let event: VerifiedEvent | null = null;
    // Status describes P1's own stance. Only damage/scaling and time delimit hit windows.
    if (hud.inCombo && (elapsed >= HUD_IDLE_MS || freshStarter || delta < 0)) {
      if (delta >= 0 || hud.activeComboHits >= 2 || hud.activeComboDamage >= 15 ||
          this.hudTarget()?.notation.includes('>') === false) {
        event = this.finishHudCombo(now);
      } else {
        this.clearHudWindow();
        if (this.activeMode === 'session' && this.sessionDrill?.status === 'in_progress') {
          this.sessionDrill.status = 'idle';
        }
      }
    }
    if (match && hud.inCombo && delta === 0 && !wasReset) this.hitLedger.noteContact(hud, info, now, lastHitAt, match);
    hud.updatedAt = now;
    hud.totalDamage = totalDamage ?? previous;
    if (info.maxComboDamage != null) hud.maxComboDamage = info.maxComboDamage;
    if (info.hitProperty) hud.hitProperty = info.hitProperty;
    if (info.lastHitDamage != null) hud.lastHitDamage = info.lastHitDamage;
    if (info.lastHitScaling !== undefined) hud.lastHitScaling = info.lastHitScaling;
    if (info.startupFrames) hud.startupFrames = info.startupFrames;
    if (info.frameAdvantage) hud.frameAdvantage = info.frameAdvantage;
    if (info.status) hud.status = info.status;
    if (info.distance != null) hud.distance = info.distance;
    const hitProperty = info.hitProperty || undefined;
    const scalingPct = parseScaling(info.lastHitScaling);
    if (hit && hud.inCombo && (reset || wasReset)) {
      // The dummy recovered: the hit is on record, but the true combo keeps the hits it had.
      this.hitLedger.record({
        timestamp: now, damageDelta: delta, cumulativeHits: hud.activeComboHits, cumulativeDamage: hud.activeComboDamage,
        scalingPct, hitProperty, ...(reset && { isReset: true }),
      });
      hud.lastHitVerifiedAt = now;
    } else if (hit) {
      if (!hud.inCombo && info.lastHitScaling === '100%' && (comboHits ?? 1) === 1) {
        this.checkStarterDamage(delta);
      }
      this.hudStart ??= now;
      hud.inCombo = true;
      hud.lastHitVerifiedAt = now;
      this.damageDelta += delta;
      hud.activeComboDamage = this.damageDelta;
      hud.activeComboHits++;
      this.hitLedger.record({
        timestamp: now, damageDelta: delta, cumulativeHits: hud.activeComboHits, cumulativeDamage: this.damageDelta,
        scalingPct, hitProperty,
      });
    }
    if (hud.inCombo && this.hitLedger.resetDetected) this.updateLiveSegments();
    else if (hud.inCombo) {
      // The scaling row can update one OCR sample after Total Damage.
      const scaling = parseInt(info.lastHitScaling ?? '', 10);
      if (scaling > 0 && scaling < 100) this.sawScaledHit = true;
      // Counter OCR can lag or still show the previous combo. Reconcile against
      // cumulative Attack Info damage, never add the counter to the delta.
      const consistent = comboDamage == null ||
        (Number.isInteger(comboDamage) && comboDamage > 0 && Math.abs(comboDamage - this.damageDelta) <= 2);
      if (consistent && !(hit && info.lastHitScaling === '100%' && comboDamage == null)) {
        if (comboHits != null && Number.isInteger(comboHits) && comboHits <= this.damageDelta) {
          hud.activeComboHits = Math.max(hud.activeComboHits, comboHits);
        }
        if (comboDamage != null && comboDamage >= hud.activeComboHits) hud.activeComboDamage = comboDamage;
      }
      this.hitLedger.reconcile(hud.activeComboHits, hud.activeComboDamage);
      this.updateLiveSegments();
      this.recorder?.observeHud({
        hits: hud.activeComboHits, damage: hud.activeComboDamage, startedAt: this.hudStart!, endedAt: hud.lastHitVerifiedAt!,
      });
    }
    return this.hudResult(event);
  }

  private creditSessionRep(scenario: SessionScenario, note: string) {
    const dp = this.sessionDrill;
    const session = this.activeSession;
    if (!dp || !session) return;

    dp.attempts += 1;
    dp.successes += 1;
    this.stats.totalAttempts += 1;
    this.stats.totalSuccesses += 1;
    dp.completedReps += 1;
    dp.matchedCount = 0;
    this.sessionStartedAt = null;
    this.sessionLastMatchedAt = null;

    if (dp.completedReps >= dp.targetReps) {
      dp.status = 'step_complete';
      dp.lastDiagnostic = note;
      const prog = this.getCharProgress(this.character.id);
      if (!prog.completedScenarioIds.includes(scenario.id)) {
        prog.completedScenarioIds.push(scenario.id);
      }
      const allDone = session.scenarios.every((s) => prog.completedScenarioIds.includes(s.id));
      if (allDone && !prog.completedSessionIds.includes(session.id)) {
        prog.completedSessionIds.push(session.id);
        if (!session.isAiGenerated && session.targetRankNumber >= prog.currentRankNumber) {
          prog.currentRankNumber = Math.min(30, session.targetRankNumber + 1);
        }
      }
      this.saveProgressStore();
    } else {
      dp.status = 'rep_complete';
      dp.lastDiagnostic = `${note} (${dp.completedReps}/${dp.targetReps})`;
    }
  }

  public getStats(): SessionStats {
    return this.stats;
  }

  public isMidComboOrSequence(): boolean {
    return (
      this.liveHud.inCombo ||
      this.comboSegmentIndex > 0 ||
      this.drillProgress.matchedCount > 0 ||
      (this.sessionDrill?.matchedCount ?? 0) > 0
    );
  }

  public recordEvent(
    kind: SessionStats['recentEvents'][number]['kind'],
    summary: string
  ) {
    this.stats.recentEvents.unshift({
      timestamp: Date.now(),
      kind,
      summary,
    });
    if (this.stats.recentEvents.length > 30) {
      this.stats.recentEvents.pop();
    }
  }

  /**
   * Checks if the player held the required diagonal within the Tekken 8 ~3-frame grace window
   * right before pressing the attack button (prevents harsh keyboard/stick release misses).
   */
  private applyDiagonalGrace(frame: InputFrame, expectedDir: Direction | null): InputFrame {
    if (!expectedDir || frame.buttons.length === 0 || frame.direction === expectedDir) {
      return frame;
    }
    for (let i = this.recentInputs.length - 1; i >= 0; i--) {
      const past = this.recentInputs[i];
      if (frame.timestamp - past.timestamp > DIAGONAL_GRACE_MS) break;
      if (past.direction === expectedDir) {
        return { ...frame, direction: expectedDir };
      }
    }
    return frame;
  }

  /**
   * Determines whether an attack button press was genuinely an attempt at the expected drill token,
   * vs an unrelated press (e.g., menu confirm `3`, random movement kick, etc.).
   */
  private isRelevantDrillAttempt(
    frame: InputFrame,
    expected: ParsedToken,
    matchedCount: number
  ): boolean {
    if (frame.buttons.length === 0) return false;
    if (matchedCount > 0) return true;

    const sharesButton = expected.buttons.some((b) => frame.buttons.includes(b));
    const matchesDir = expected.direction !== null && frame.direction === expected.direction;

    // Also treat near-miss cardinal directions (d or f when expecting df) with the expected button as relevant
    const nearDiagonal =
      sharesButton &&
      expected.direction !== null &&
      ((expected.direction === 'df' && (frame.direction === 'd' || frame.direction === 'f' || frame.direction === 'n')) ||
        (expected.direction === 'db' && (frame.direction === 'd' || frame.direction === 'b' || frame.direction === 'n')) ||
        (expected.direction === 'uf' && (frame.direction === 'u' || frame.direction === 'f' || frame.direction === 'n')) ||
        (expected.direction === 'ub' && (frame.direction === 'u' || frame.direction === 'b' || frame.direction === 'n')));

    return sharesButton || matchesDir || nearDiagonal;
  }

  /**
   * The frame as the matchers read it: only the buttons that went down now. The second button of a chord
   * brings the first one along, and drops the miss the first one alone would have been.
   */
  private readPress(frame: InputFrame): InputFrame {
    const pressed = pressedButtons(frame, this.lastFrame);
    this.lastFrame = frame;
    const press = this.livePress;
    const elapsed = press ? frame.timestamp - press.startedAt : Infinity;
    const held = press?.buttons.every(b => frame.buttons.includes(b) && !pressed.includes(b)) ?? false;
    const inWindow = held && elapsed <= CHORD_WINDOW_MS;
    // A button that already matched stays separate unless the other one came on the same game frame.
    const completes = pressed.length > 0 && inWindow && (press!.partial || elapsed <= SAME_FRAME_MS);

    if (completes) this.pendingMiss = null;
    else if (pressed.length > 0 || !inWindow) this.settleMiss();
    if (!pressed.length) return { ...frame, buttons: [] };
    const buttons = completes ? [...press!.buttons, ...pressed].sort() : pressed;
    this.livePress = { startedAt: completes ? press!.startedAt : frame.timestamp, buttons, partial: false };
    return { ...frame, buttons };
  }

  private settleMiss() {
    const miss = this.pendingMiss;
    this.pendingMiss = null;
    miss?.();
  }

  /** Marks a press that may still grow into the expected chord. */
  private startsChord(press: InputFrame, expected: ParsedToken): boolean {
    const partial = !press.tap && press.buttons.length > 0 && press.buttons.length < expected.buttons.length &&
      press.buttons.every(b => expected.buttons.includes(b));
    if (partial && this.livePress) this.livePress.partial = true;
    return partial;
  }

  public processInput(raw: Omit<InputFrame, 'id'>): {
    frame: InputFrame;
    drill: DrillMatchProgress;
    comboState: ReturnType<CoachEngine['getComboState']>;
    sessionState: ActiveSessionState | null;
  } {
    const frame: InputFrame = {
      ...raw,
      id: this.nextInputId++,
      buttons: [...raw.buttons].sort(),
    };

    const prev = this.recentInputs[this.recentInputs.length - 1];
    if (prev && frame.timestamp >= prev.timestamp) {
      prev.holdFrames = Math.max(
        1,
        Math.min(999, Math.round((frame.timestamp - prev.timestamp) / 16.667))
      );
    }

    this.recentInputs.push(frame);
    // Keep multi-second 120 Hz windows independent of the short UI input strip.
    this.inputHistory.push(frame);
    if (this.inputHistory.length > 2048) this.inputHistory.shift();
    if (this.recentInputs.length > MAX_RECENT_INPUTS) {
      this.recentInputs.shift();
    }
    this.stats.totalInputs++;

    const press = this.readPress(frame);
    this.recorder?.push(frame);
    // Only run the matcher for the currently active practice mode so tabs never clash!
    const needsHud = !this.isBlockingSession() && (this.liveHud.updatedAt !== null ||
      (this.activeMode === 'session' && this.activeSession !== null && isDojoSession(this.activeSession.id)));
    if (this.recorder) {
      // Nothing to match: the recording reads its own inputs
    } else if (needsHud && (this.activeMode === 'session' || this.activeMode === 'combos')) {
      // The dummy decides here, so only the live hits below follow the inputs.
    } else if (this.activeMode === 'session') {
      this.updateSessionMatcher(press);
    } else if (this.activeMode === 'tutorial') {
      this.updateDrillMatcher(press, this.hudTarget() !== null);
    } else if (this.activeMode === 'combos') {
      this.updateComboMatcher(press);
    }
    if (!this.recorder && press.buttons.length) {
      if (this.liveHud.inCombo) this.updateLiveSegments();
      else if (!this.liveHud.synced) this.trackInputsOnly(frame.timestamp);
    }

    return {
      frame,
      drill: this.drillProgress,
      comboState: this.getComboState(),
      sessionState: this.getSessionState(),
    };
  }

  private updateSessionMatcher(frame: InputFrame) {
    const dp = this.sessionDrill;
    const session = this.activeSession;
    if (!dp || !session || dp.tokens.length === 0) return;

    const scenario = session.scenarios[this.activeScenarioIndex];
    const isMultiHitCombo =
      scenario.kind === 'combo' || scenario.kind === 'heat' || dp.tokens.length >= 4;
    const idleLimit = isMultiHitCombo ? COMBO_SEGMENT_IDLE_TIMEOUT_MS : SEQUENCE_TIMEOUT_MS;

    if (
      dp.matchedCount > 0 &&
      this.sessionLastMatchedAt !== null &&
      frame.timestamp - this.sessionLastMatchedAt > idleLimit
    ) {
      dp.matchedCount = 0;
      this.sessionStartedAt = null;
      this.sessionLastMatchedAt = null;
    }

    const expected = dp.tokens[dp.matchedCount];
    const effectiveFrame = this.applyDiagonalGrace(frame, expected.direction);
    const check = matchesToken(effectiveFrame, expected, this.language);

    if (check.matched) {
      if (dp.matchedCount === 0) {
        this.sessionStartedAt = frame.timestamp;
      }
      dp.matchedCount += 1;
      this.sessionLastMatchedAt = frame.timestamp;
      dp.status = 'in_progress';
      dp.lastDiagnostic = null;

      if (dp.matchedCount >= dp.tokens.length) {
        dp.attempts += 1;
        dp.successes += 1;
        this.stats.totalAttempts += 1;
        this.stats.totalSuccesses += 1;
        dp.completedReps += 1;
        dp.lastAttemptMs =
          this.sessionStartedAt !== null
            ? Math.max(16, frame.timestamp - this.sessionStartedAt)
            : 16;
        dp.matchedCount = 0;
        this.sessionStartedAt = null;
        this.sessionLastMatchedAt = null;

        if (dp.completedReps >= dp.targetReps) {
          dp.status = 'step_complete';
          dp.lastDiagnostic = coachMessage(this.language, 'scenarioDone', { title: scenario.title, done: dp.completedReps, total: dp.targetReps });

          const prog = this.getCharProgress(this.character.id);
          if (!prog.completedScenarioIds.includes(scenario.id)) {
            prog.completedScenarioIds.push(scenario.id);
          }

          // Check if entire Rank Class is now completed -> Promote Tekken 8 Rank!
          const allDone = session.scenarios.every((s) => prog.completedScenarioIds.includes(s.id));
          if (allDone && !prog.completedSessionIds.includes(session.id)) {
            prog.completedSessionIds.push(session.id);
            if (!session.isAiGenerated && session.targetRankNumber >= prog.currentRankNumber) {
              prog.currentRankNumber = Math.min(30, session.targetRankNumber + 1);
            }
          }
          this.saveProgressStore();
          this.recordEvent('milestone', `Completed coaching scenario: ${scenario.title} (${scenario.notation})`);
        } else {
          dp.status = 'rep_complete';
          dp.lastDiagnostic = coachMessage(this.language, 'repDone', { done: dp.completedReps, total: dp.targetReps, ms: dp.lastAttemptMs });
          this.recordEvent('success', `Clean session rep ${scenario.notation} (${dp.lastAttemptMs}ms)`);
        }
      }
      return;
    }

    const { reason } = check;
    const startsChord = this.startsChord(frame, expected);
    // For multi-hit combos, ignore intermediate dash/neutral frames silently; only flag genuine misses on short drills
    if (isMultiHitCombo || !reason || !this.isRelevantDrillAttempt(effectiveFrame, expected, dp.matchedCount)) return;
    const miss = () => {
      if (dp.matchedCount > 0 && matchesToken(effectiveFrame, dp.tokens[0]).matched) {
        dp.matchedCount = 1;
        this.sessionStartedAt = frame.timestamp;
        this.sessionLastMatchedAt = frame.timestamp;
        return;
      }
      dp.attempts += 1;
      this.stats.totalAttempts += 1;
      dp.status = 'missed';
      dp.lastDiagnostic = reason;
      dp.missedInputs.unshift(`${formatInputFrame(frame)} (expected ${expected.display})`);
      if (dp.missedInputs.length > 8) dp.missedInputs.pop();
      dp.matchedCount = 0;
      this.sessionStartedAt = null;
      this.sessionLastMatchedAt = null;
    };
    if (startsChord) this.pendingMiss = miss;
    else miss();
  }

  private restartDrillSequence() {
    this.drillProgress.matchedCount = 0;
    this.sequenceStartedAt = null;
    this.lastMatchedAt = null;
  }

  private completeDrillRep(note: (done: number) => string, mastered = note) {
    const dp = this.drillProgress;
    dp.attempts += 1;
    dp.successes += 1;
    this.stats.totalAttempts += 1;
    this.stats.totalSuccesses += 1;
    dp.completedReps += 1;
    this.restartDrillSequence();

    if (dp.completedReps >= dp.targetReps) {
      dp.status = 'step_complete';
      dp.lastDiagnostic = mastered(dp.completedReps);
      if (!this.stats.completedStepIds.includes(dp.drillId)) {
        this.stats.completedStepIds.push(dp.drillId);
        const prog = this.getCharProgress(this.character.id);
        if (!prog.completedStepIds!.includes(dp.drillId)) {
          prog.completedStepIds!.push(dp.drillId);
          this.saveProgressStore();
        }
        this.recordEvent('milestone', `Completed tutorial step: ${this.getActiveStep().title} (${dp.notation})`);
      }
    } else {
      dp.status = 'rep_complete';
      dp.lastDiagnostic = note(dp.completedReps);
      this.recordEvent('success', `Clean ${dp.notation} (${dp.lastAttemptMs}ms)`);
    }
  }

  /** With `needsHit`, the inputs only light up. The HUD decides whether the rep counts. */
  private updateDrillMatcher(frame: InputFrame, needsHit = false) {
    const dp = this.drillProgress;
    if (dp.tokens.length === 0) return;
    if (dp.matchedCount >= dp.tokens.length) {
      if (!frame.buttons.length) return; // Every input is in, waiting for the hit
      this.restartDrillSequence();
    }

    if (
      dp.matchedCount > 0 &&
      this.lastMatchedAt !== null &&
      frame.timestamp - this.lastMatchedAt > SEQUENCE_TIMEOUT_MS
    ) {
      dp.matchedCount = 0;
      this.sequenceStartedAt = null;
      this.lastMatchedAt = null;
    }

    const expected = dp.tokens[dp.matchedCount];
    const effectiveFrame = this.applyDiagonalGrace(frame, expected.direction);
    const check = matchesToken(effectiveFrame, expected, this.language);

    if (check.matched) {
      if (dp.matchedCount === 0) {
        this.sequenceStartedAt = frame.timestamp;
      }
      dp.matchedCount += 1;
      this.lastMatchedAt = frame.timestamp;
      dp.status = 'in_progress';
      dp.lastDiagnostic = null;

      if (dp.matchedCount >= dp.tokens.length && !needsHit) {
        const ms = dp.lastAttemptMs =
          this.sequenceStartedAt !== null
            ? Math.max(16, frame.timestamp - this.sequenceStartedAt)
            : 16;
        const total = dp.targetReps;
        this.completeDrillRep(
          done => coachMessage(this.language, 'repDone', { done, total, ms }),
          done => coachMessage(this.language, 'drillMastered', { notation: dp.notation, done, total }),
        );
      }
      return;
    }

    const { reason } = check;
    const startsChord = this.startsChord(frame, expected);
    // Ignore completely unrelated button presses (e.g., menu confirm `3` while practicing `df+2`)!
    if (!reason || !this.isRelevantDrillAttempt(effectiveFrame, expected, dp.matchedCount)) return;
    const miss = () => {
      if (dp.matchedCount > 0 && matchesToken(effectiveFrame, dp.tokens[0]).matched) {
        dp.matchedCount = 1;
        this.sequenceStartedAt = frame.timestamp;
        this.lastMatchedAt = frame.timestamp;
        return;
      }

      // The HUD counts attempts when it can, so a wrong button that still hits is not counted twice.
      if (!needsHit) {
        dp.attempts += 1;
        this.stats.totalAttempts += 1;
      }
      dp.status = 'missed';
      dp.lastDiagnostic = reason;
      dp.missedInputs.unshift(`${formatInputFrame(frame)} (expected ${expected.display})`);
      if (dp.missedInputs.length > 8) dp.missedInputs.pop();
      this.recordEvent('miss', `Drill ${dp.notation}: ${reason}`);

      dp.matchedCount = 0;
      this.sequenceStartedAt = null;
      this.lastMatchedAt = null;
    };
    if (startsChord) this.pendingMiss = miss;
    else miss();
  }

  /** The first segment from `index` on that has an input. "dash" or "ssl" are instructions, not commands. */
  private nextComboSegment(index: number): number {
    while (this.comboSegmentTokens[index]?.length === 0) index++;
    return index;
  }

  private updateComboMatcher(frame: InputFrame) {
    const combo = this.character.combos.find((c) => c.id === this.activeComboId);
    if (!combo || this.comboSegmentTokens.length === 0) return;

    // Per-segment idle timeout: real Tekken 8 combos take 4-7s total, so only time out
    // if >2.3s elapse AFTER the last landed segment!
    if (
      (this.comboSegmentIndex > 0 || this.comboTokenIndex > 0) &&
      this.lastComboHitAt !== null &&
      frame.timestamp - this.lastComboHitAt > COMBO_SEGMENT_IDLE_TIMEOUT_MS
    ) {
      if (this.comboSegmentIndex > 0) {
        const dropSegment = combo.segments[this.comboSegmentIndex];
        const diagnostic = coachMessage(this.language, 'comboCut', {
          done: this.comboSegmentIndex, total: this.comboSegmentTokens.length,
          label: dropSegment?.label ?? '', notation: dropSegment?.notation ?? '',
        });
        this.stats.comboPracticeHistory.unshift({
          comboId: combo.id,
          comboName: combo.name,
          reachedSegment: this.comboSegmentIndex,
          totalSegments: this.comboSegmentTokens.length,
          completed: false,
          estimatedDamage: 0,
          optimalDamage: combo.damage ?? 0,
          timestamp: Date.now(),
          diagnostic,
        });
        if (this.stats.comboPracticeHistory.length > 12) {
          this.stats.comboPracticeHistory.pop();
        }
        this.recordEvent('combo_drop', `${combo.name}: ${diagnostic}`);
      }
      this.comboSegmentIndex = 0;
      this.comboTokenIndex = 0;
      this.lastComboHitAt = null;
      this.comboSegmentTimestamps = [];
    }

    const segmentIndex = this.nextComboSegment(this.comboSegmentIndex);
    const segTokens = this.comboSegmentTokens[segmentIndex];
    if (!segTokens) return;

    const expected = segTokens[this.comboTokenIndex];
    const effectiveFrame = this.applyDiagonalGrace(frame, expected.direction);
    const check = matchesToken(effectiveFrame, expected, this.language);

    if (!check.matched) this.startsChord(frame, expected);
    else {
      this.lastComboHitAt = frame.timestamp;
      this.comboSegmentIndex = segmentIndex;
      this.comboTokenIndex += 1;

      if (this.comboTokenIndex >= segTokens.length) {
        this.comboSegmentTimestamps.push(frame.timestamp);
        this.comboSegmentIndex = this.nextComboSegment(segmentIndex + 1);
        this.comboTokenIndex = 0;

        if (this.comboSegmentIndex >= this.comboSegmentTokens.length) {
          // Check launcher -> pickup cadence for helpful rhythm feedback
          let rhythmNote = '';
          if (this.comboSegmentTimestamps.length >= 2) {
            const pickupGap =
              this.comboSegmentTimestamps[1] - this.comboSegmentTimestamps[0];
            if (pickupGap < 180) {
              rhythmNote = ' ' + coachMessage(this.language, 'pickupFast', { ms: pickupGap });
            } else {
              rhythmNote = ' ' + coachMessage(this.language, 'pickupRhythm', { ms: pickupGap });
            }
          }

          this.stats.comboPracticeHistory.unshift({
            comboId: combo.id,
            comboName: combo.name,
            reachedSegment: this.comboSegmentTokens.length,
            totalSegments: this.comboSegmentTokens.length,
            completed: true,
            estimatedDamage: combo.damage ?? 0,
            optimalDamage: combo.damage ?? 0,
            timestamp: Date.now(),
            diagnostic: coachMessage(this.language, 'comboDone', { total: this.comboSegmentTokens.length }) + rhythmNote,
          });
          if (this.stats.comboPracticeHistory.length > 12) {
            this.stats.comboPracticeHistory.pop();
          }
          this.recordEvent('milestone', `Landed full combo: ${combo.name}`);
          this.comboSegmentIndex = 0;
          this.comboTokenIndex = 0;
          this.lastComboHitAt = null;
          this.comboSegmentTimestamps = [];
        }
      }
    }
  }
}
