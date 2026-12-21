import { useState } from 'react';
import { Check, Crosshair, Loader2, Video } from 'lucide-react';
import type { ScenarioKind, SessionScenario } from '../../shared/types';
import './practice-pro.css';

type DummySetup = SessionScenario['dummySetup'];

export function classifyPracticeSetup(
  dummySetup: DummySetup,
  kind: ScenarioKind,
  menuKeys: Record<string, string> = {},
) {
  const action = dummySetup.action.toLowerCase();
  const guard = dummySetup.guard.trim().toLowerCase();
  const second = /2nd|after/.test(guard);
  const crouchBlock = guard.includes('crouch') || (action.includes('crouch') && guard.includes('block'));
  const wall = /wall|muro|pared/i.test(dummySetup.position);

  // Mirror the precedence of the verified Opponent Actions dropdown in practice_setup.py.
  let opponent = 'Standing';
  if (crouchBlock) opponent = 'Crouching Block';
  else if (/crouch|agach/.test(action)) opponent = 'Crouching';
  else if (!second && !guard.includes('off') && /guard|block all/.test(guard)) opponent = 'Block All';

  const autoConfigured = [`Opponent Actions → ${opponent}`];
  if (second || guard === 'off') {
    autoConfigured.push(`Action After a Hit or Block → ${second ? 'Block All' : 'Not Set'}`);
  }
  const mod = (menuKeys.restartMod ?? 'KeyV').replace(/^Key/, '');
  const confirm = (menuKeys.confirm ?? 'KeyJ').replace(/^Key/, '');
  autoConfigured.push(
    `Player Counter → ${dummySetup.counterHit ? 'Counter Hit' : 'Not Set'}`,
    `Restart Position → ${wall ? 'Wall' : 'Default 1 (Midscreen)'}`,
    `Quick Restart ${mod}+${confirm}`,
  );

  const recommendPunishmentTraining = kind === 'punish' || /repeat.*(?:unsafe|[-−]1\d\b)/.test(action);
  const manualSteps: string[] = [];
  if (/wall[ -]?splat/.test(action)) {
    manualSteps.push('Con el rival de espaldas al muro, usa un golpe que lo deje pegado a la pared (Wall Splat).');
  } else if (/repeat|unsafe|\blow|whiff|sidestep/.test(action)) {
    const frames = action.match(/[-−]\d+/)?.[0];
    let move = /\blow/.test(action) ? 'un golpe bajo' : 'el ataque del rival';
    if (action.includes('sidestep')) move = 'un paso lateral del rival';
    else if (frames) move += ` de ${frames} al bloqueo`;
    else if (action.includes('unsafe')) move = 'un ataque castigable';
    manualSteps.push(`En Record, graba ${move}. Activa Repeat en esa ranura.`);
    if (action.includes('whiff')) manualSteps.push('Retrocede hasta que el golpe falle y castiga la recuperación.');
  } else if (recommendPunishmentTraining) {
    manualSteps.push('En Punishment Training, elige el ataque del rival y practica el castigo tras bloquearlo.');
  }
  if (/close range|point blank/i.test(dummySetup.position)) {
    manualSteps.push('Tras el reinicio, acércate al rival hasta quedar cuerpo a cuerpo.');
  } else if (/midrange/i.test(dummySetup.position) && !action.includes('whiff')) {
    manualSteps.push('Tras el reinicio, colócate a media distancia.');
  }
  return { autoConfigured, manualSteps, recommendPunishmentTraining };
}

interface PracticeSetupChecklistProps {
  dummySetup: DummySetup;
  kind: ScenarioKind;
  hudSynced: boolean;
  menuKeys: Record<string, string>;
  busy?: boolean;
  onLaunchingChange?: (launching: boolean) => void;
}

export function PracticeSetupChecklist({
  dummySetup, kind, hudSynced, menuKeys, busy, onLaunchingChange,
}: PracticeSetupChecklistProps) {
  const { autoConfigured, manualSteps, recommendPunishmentTraining } =
    classifyPracticeSetup(dummySetup, kind, menuKeys);
  const [launching, setLaunching] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function launchPunishment() {
    if (busy || launching || !hudSynced) return;
    setLaunching(true);
    onLaunchingChange?.(true);
    setResult(null);
    try {
      const response = await fetch('/api/practice/punishment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ menuKeys }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.error || 'No se pudo abrir Punishment Training.');
      }
      setResult({ ok: true, text: data.steps?.at(-1) || 'Confirmación enviada a Tekken 8.' });
    } catch (error) {
      setResult({ ok: false, text: (error as Error).message });
    } finally {
      setLaunching(false);
      onLaunchingChange?.(false);
    }
  }

  return (
    <div className="practice-pro">
      <div className="practice-pro-line">
        <strong>Auto-Setup</strong>
        <ul>
          {autoConfigured.map((item) => (
            <li key={item}><Check size={13} aria-hidden />{item}</li>
          ))}
        </ul>
      </div>
      {manualSteps.length > 0 && (
        <div className="practice-pro-line manual">
          <strong><Video size={14} aria-hidden /> Manual</strong>
          <div>{manualSteps.map((step) => <p key={step}>{step}</p>)}</div>
        </div>
      )}
      <div className="practice-pro-launch">
        <button
          type="button"
          className="btn preset-btn"
          disabled={!hudSynced || busy || launching}
          onClick={launchPunishment}
        >
          {launching ? <Loader2 className="spin" size={15} aria-hidden /> : <Crosshair size={15} aria-hidden />}
          Abrir Punishment Training (Tekken 8)
        </button>
        {recommendPunishmentTraining && <strong>Recomendado para este ejercicio</strong>}
        <span role="status" className={result?.ok === false ? 'failed' : ''}>
          {launching ? 'Buscando el entrenamiento de castigo…' : result?.text ||
            (!hudSynced && 'Activa Attack Info en Practice Mode para conectar el HUD.')}
        </span>
      </div>
    </div>
  );
}
