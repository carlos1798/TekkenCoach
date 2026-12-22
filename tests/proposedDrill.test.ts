import { describe, expect, it } from 'vitest';
import { getCharacterById } from '../data/characters/index.js';
import { buildFocusedMicroDrillPlan } from '../data/sessions/builder.js';
import { CoachEngine } from '../server/coachEngine.js';
import { extractProposedDrill } from '../server/codexBridge.js';
import { buildOverlayPayload, DEFAULT_OVERLAY_CONFIG } from '../server/overlayPayload.js';

describe('Luna AI proposed micro-drill for Tekken 8 Overlay', () => {
  it('extracts a clean fenced ```drill block and strips raw JSON from visible Markdown', () => {
    const raw = `El enlace se te cae porque sueltas atrás demasiado tarde.\n\nPrueba solo el enlace del Tornado:\n\`\`\`drill\n{"title":"Enlace Backsway → Tornado","notation":"3,2~b > SWA.1+2 T!","targetReps":5,"tip":"Mantén b justo en el 2 y pulsa 1+2."}\n\`\`\``;
    const { reply, proposedDrill } = extractProposedDrill(raw);

    expect(reply).not.toContain('```drill');
    expect(reply).toContain('Prueba solo el enlace del Tornado');
    expect(proposedDrill).not.toBeNull();
    expect(proposedDrill!.title).toBe('Enlace Backsway → Tornado');
    expect(proposedDrill!.notation).toBe('3,2~b > SWA.1+2 T!');
    expect(proposedDrill!.targetReps).toBe(5);
  });

  it('rejects invalid or unparseable drill proposals without breaking the Markdown reply', () => {
    const raw = 'Sigue practicando tu spacing.\n```drill\n{"title":"Bad","notation":"???","targetReps":99}\n```';
    const { reply, proposedDrill } = extractProposedDrill(raw);

    expect(reply).toBe('Sigue practicando tu spacing.');
    expect(proposedDrill).toBeNull();
  });

  it('loads a focused micro-drill directly into CoachEngine and renders it in the overlay payload', () => {
    const paul = getCharacterById('paul')!;
    const plan = buildFocusedMicroDrillPlan(
      paul,
      {
        id: 'luna-drill-test1',
        title: 'Enlace Backsway → Tornado',
        notation: '3,2~b > SWA.1+2 T!',
        targetReps: 5,
        tip: 'Mantén atrás en el 2 y pulsa 1+2.',
      },
      19
    );

    const engine = new CoachEngine('paul');
    engine.setMode('session');
    engine.addCustomSession(plan);

    const payload = buildOverlayPayload({
      config: { ...DEFAULT_OVERLAY_CONFIG, enabled: true, visible: true },
      mode: engine.getMode(),
      character: engine.getCharacter(),
      side: 'p1',
      winRect: null,
      hud: engine.getLiveHud(),
      drill: engine.getDrillProgress(),
      session: engine.getSessionState(),
      comboState: engine.getComboState(),
      stats: engine.getStats(),
    });

    expect(payload.title).toContain('Enlace Backsway → Tornado');
    expect(payload.progress).toEqual({ done: 0, total: 5, label: 'REPS' });
    expect(payload.segments.map((s) => s.notation)).toEqual(['3,2~b', 'SWA.1+2 T!']);
  });
});
