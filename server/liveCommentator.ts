import crypto from 'node:crypto';
import { coachMessage } from '../shared/coachMessages.js';
import { isLanguageId } from '../shared/languages.js';
import type {
  ActivePracticeMode,
  CharacterGuide,
  ComboRoute,
  DrillMatchProgress,
  LiveCoachConfig,
  LiveComment,
  SessionStats,
} from '../shared/types.js';

const MAX_LIVE_COMMENTS = 24;

export class LiveCommentator {
  private comments: LiveComment[] = [];
  private config: LiveCoachConfig = {
    autoCodexComments: true,
    voiceEnabled: false,
    autoAdvance: true,
    language: 'es',
    autoCaptureWithCodex: false,
    liveModel: 'gpt-6-luna',
    deepModel: 'gpt-6-luna',
  };

  private lastMissCommentAt = 0;
  private consecutiveSuccesses = 0;
  private consecutiveMisses = 0;
  private missesSinceLastTip = 0;

  public getConfig(): LiveCoachConfig {
    return this.config;
  }

  public updateConfig(patch: Partial<LiveCoachConfig>): LiveCoachConfig {
    // The language also comes from saved files, so an unknown one keeps the current value.
    const language = isLanguageId(patch.language) ? patch.language : this.config.language;
    this.config = { ...this.config, ...patch, language };
    return this.config;
  }

  public getComments(): LiveComment[] {
    return this.comments;
  }

  public pushComment(comment: Omit<LiveComment, 'id' | 'timestamp'>): LiveComment {
    const entry: LiveComment = {
      id: crypto.randomUUID(),
      timestamp: Date.now(),
      ...comment,
    };
    this.comments.unshift(entry);
    if (this.comments.length > MAX_LIVE_COMMENTS) {
      this.comments.pop();
    }
    return entry;
  }

  /**
   * Calm, high-signal, rhythm-respecting live commentary:
   * - Never spams on every button press.
   * - Never interrupts mid-combo.
   * - Only voices milestones, real combo drops, and genuine 3x repeated mistakes (max once per 12s).
   */
  public evaluateInstantReaction(params: {
    mode: ActivePracticeMode;
    character: CharacterGuide;
    prevReps: number;
    drill: DrillMatchProgress;
    prevComboSeg: number;
    comboSeg: number;
    combo: ComboRoute | null;
    prevComboHistoryLen: number;
    stats: SessionStats;
  }): LiveComment | null {
    const {
      mode,
      character,
      prevReps,
      drill,
      comboSeg,
      combo,
      prevComboHistoryLen,
      stats,
    } = params;

    const lang = this.config.language;
    const reps = { notation: drill.notation, done: drill.completedReps, total: drill.targetReps };
    const now = Date.now();

    // --- COMBO LAB MODE ---
    if (mode === 'combos') {
      if (stats.comboPracticeHistory.length > prevComboHistoryLen) {
        const latest = stats.comboPracticeHistory[0];
        if (latest.completed) {
          this.consecutiveSuccesses += 1;
          this.consecutiveMisses = 0;
          return this.pushComment({
            source: 'instant',
            tone: 'hype',
            speakable: true,
            moveNotation: combo?.fullNotation,
            text: coachMessage(lang, 'comboClean', { name: latest.comboName, count: latest.totalSegments }),
          });
        } else {
          this.consecutiveMisses += 1;
          this.consecutiveSuccesses = 0;
          const seg = combo?.segments[latest.reachedSegment];
          return this.pushComment({
            source: 'instant',
            tone: 'warning',
            speakable: true,
            moveNotation: seg?.notation,
            text: coachMessage(lang, 'comboDropped', {
              done: latest.reachedSegment, total: latest.totalSegments, next: seg?.label ?? 'ender', tip: seg?.tip ?? '',
            }),
          });
        }
      }

      // Stay completely silent while mid-combo so we NEVER throw off the player's rhythm!
      if (comboSeg > 0) return null;
      return null;
    }

    // --- COACHING SESSION MODE ---
    if (mode === 'session') {
      if (drill.completedReps > prevReps && drill.status === 'step_complete') {
        this.consecutiveSuccesses += 1;
        this.consecutiveMisses = 0;
        this.missesSinceLastTip = 0;
        return this.pushComment({
          source: 'instant',
          tone: 'hype',
          speakable: true,
          moveNotation: drill.notation,
          text: coachMessage(lang, 'scenarioCleared', reps),
        });
      }
      if (drill.completedReps > prevReps) {
        this.consecutiveSuccesses += 1;
        this.consecutiveMisses = 0;
        return this.pushComment({
          source: 'instant',
          tone: 'hype',
          speakable: false,
          moveNotation: drill.notation,
          text: coachMessage(lang, 'repTimed', { ...reps, label: coachMessage(lang, 'labelClean'), ms: drill.lastAttemptMs ?? 50 }),
        });
      }
      return null;
    }

    // --- TUTORIAL MODE ---
    if (mode !== 'tutorial') return null;

    // 1. Tutorial step mastered! (Speak aloud!)
    if (drill.completedReps > prevReps && drill.status === 'step_complete') {
      this.consecutiveSuccesses += 1;
      this.consecutiveMisses = 0;
      this.missesSinceLastTip = 0;
      return this.pushComment({
        source: 'instant',
        tone: 'hype',
        speakable: true,
        moveNotation: drill.notation,
        text: coachMessage(lang, 'stepMastered', reps),
      });
    }

    // 2. Single clean rep (quiet visual celebration — doesn't talk over your rep rhythm!)
    if (drill.completedReps > prevReps) {
      this.consecutiveSuccesses += 1;
      this.consecutiveMisses = 0;
      this.missesSinceLastTip = 0;
      const isDeathfist = drill.notation.toLowerCase().includes('qcf+2');
      const isDemoman = drill.notation.toLowerCase().includes('d+4,2,1+2');
      const label = coachMessage(lang, isDeathfist ? 'labelDeathfist' : isDemoman ? 'labelDemoman' : 'labelClean');
      return this.pushComment({
        source: 'instant',
        tone: 'hype',
        speakable: false,
        moveNotation: drill.notation,
        text: coachMessage(lang, 'repTimed', { ...reps, label, ms: drill.lastAttemptMs ?? 50 }),
      });
    }

    // 3. Genuine relevant miss — ONLY speak up after 3 real mistakes & max once every 12 seconds!
    if (drill.status === 'missed' && drill.lastDiagnostic) {
      this.consecutiveMisses += 1;
      this.missesSinceLastTip += 1;
      this.consecutiveSuccesses = 0;

      const latest = this.comments[0];
      if (latest && latest.source !== 'instant' && now - latest.timestamp < 10_000) {
        return null;
      }
      if (this.missesSinceLastTip < 3 || now - this.lastMissCommentAt < 12_000) {
        return null;
      }

      this.lastMissCommentAt = now;
      this.missesSinceLastTip = 0;

      return this.pushComment({
        source: 'instant',
        tone: 'tip',
        speakable: false, // Keep voice calm for Luna AI & milestones only
        moveNotation: drill.notation,
        text: coachMessage(lang, 'quickFix', { notation: drill.notation, name: character.name, reason: drill.lastDiagnostic }),
      });
    }

    return null;
  }
}
