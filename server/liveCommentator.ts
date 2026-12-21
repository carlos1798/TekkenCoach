import crypto from 'node:crypto';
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
    this.config = { ...this.config, ...patch };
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

    const es = this.config.language === 'es';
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
            text: es
              ? `¡COMBO LIMPIO! ${latest.comboName} (${latest.totalSegments}/${latest.totalSegments} segmentos).`
              : `CLEAN COMBO! ${latest.comboName} (${latest.totalSegments}/${latest.totalSegments} segments).`,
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
            text: es
              ? `Drop en segmento ${latest.reachedSegment}/${latest.totalSegments} antes de ${seg?.label ?? 'ender'}. ${seg?.tip ?? ''}`
              : `Dropped at segment ${latest.reachedSegment}/${latest.totalSegments} before ${seg?.label ?? 'ender'}. ${seg?.tip ?? ''}`,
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
          text: es
            ? `¡ESCENARIO SUPERADO! ${drill.notation} (${drill.completedReps}/${drill.targetReps}) — pasa al siguiente ejercicio de la clase.`
            : `SCENARIO CLEARED! ${drill.notation} (${drill.completedReps}/${drill.targetReps}) — move to the next drill in class.`,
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
          text: es
            ? `¡Bien! ${drill.notation} (${drill.completedReps}/${drill.targetReps}) en ${drill.lastAttemptMs ?? 50}ms.`
            : `Clean! ${drill.notation} (${drill.completedReps}/${drill.targetReps}) in ${drill.lastAttemptMs ?? 50}ms.`,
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
        text: es
          ? `¡DOMINADO! ${drill.notation} (${drill.completedReps}/${drill.targetReps}). Ya puedes pasar al siguiente paso.`
          : `MASTERED! ${drill.notation} (${drill.completedReps}/${drill.targetReps}). Ready for the next step.`,
      });
    }

    // 2. Single clean rep (quiet visual celebration — doesn't talk over your rep rhythm!)
    if (drill.completedReps > prevReps) {
      this.consecutiveSuccesses += 1;
      this.consecutiveMisses = 0;
      this.missesSinceLastTip = 0;
      const isDeathfist = drill.notation.toLowerCase().includes('qcf+2');
      const isDemoman = drill.notation.toLowerCase().includes('d+4,2,1+2');
      const label = isDeathfist
        ? '¡BOOOOM Deathfist!'
        : isDemoman
          ? '¡Demoman limpio!'
          : es
            ? '¡Limpio!'
            : 'Clean!';
      return this.pushComment({
        source: 'instant',
        tone: 'hype',
        speakable: false,
        moveNotation: drill.notation,
        text: es
          ? `${label} ${drill.notation} (${drill.completedReps}/${drill.targetReps}) en ${drill.lastAttemptMs ?? 50}ms.`
          : `${label} ${drill.notation} (${drill.completedReps}/${drill.targetReps}) in ${drill.lastAttemptMs ?? 50}ms.`,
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
        text: es
          ? `Ajuste en ${drill.notation} con ${character.name}: ${drill.lastDiagnostic}`
          : `Quick fix on ${drill.notation} (${character.name}): ${drill.lastDiagnostic}`,
      });
    }

    return null;
  }
}
