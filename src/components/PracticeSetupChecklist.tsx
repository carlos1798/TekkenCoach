import { useContext, useState } from 'react';
import { Check, Crosshair, FolderDown, Loader2, Video } from 'lucide-react';
import type { ScenarioKind, SessionScenario } from '../../shared/types';
import { translatorFor, useI18n, type Translate } from '../i18n';
import { OpenDojoContext, useOpenDojoText } from './OpenDojoModal';
import './practice-pro.css';

type DummySetup = SessionScenario['dummySetup'];

/** Setups where the dummy has to play back an attack. */
const RECORDED_ATTACK = /repeat|unsafe|\blow|whiff|sidestep/;

export function classifyPracticeSetup(
  dummySetup: DummySetup,
  kind: ScenarioKind,
  menuKeys: Record<string, string> = {},
  t: Translate = translatorFor('es'),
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
    manualSteps.push(t('chk.wallSplat'));
  } else if (RECORDED_ATTACK.test(action)) {
    const frames = action.match(/[-−]\d+/)?.[0];
    let move = t(/\blow/.test(action) ? 'chk.moveLow' : 'chk.moveAttack');
    if (action.includes('sidestep')) move = t('chk.moveSidestep');
    else if (frames) move = t('chk.moveFrames', { move, frames });
    else if (action.includes('unsafe')) move = t('chk.moveUnsafe');
    manualSteps.push(t('chk.record', { move }));
    if (action.includes('whiff')) manualSteps.push(t('chk.whiff'));
  } else if (recommendPunishmentTraining) {
    manualSteps.push(t('chk.punish'));
  }
  if (/close range|point blank/i.test(dummySetup.position)) {
    manualSteps.push(t('chk.close'));
  } else if (/midrange/i.test(dummySetup.position) && !action.includes('whiff')) {
    manualSteps.push(t('chk.mid'));
  }
  return { autoConfigured, manualSteps, recommendPunishmentTraining };
}

interface PracticeSetupChecklistProps {
  dummySetup: DummySetup;
  kind: ScenarioKind;
  hudSynced: boolean;
  captureMissing?: boolean;
  menuKeys: Record<string, string>;
  /** Set in an Anti-X session: OpenDojo can load that rival's attacks. */
  matchupOpponentId?: string;
  busy?: boolean;
  onLaunchingChange?: (launching: boolean) => void;
}

export function PracticeSetupChecklist({
  dummySetup, kind, hudSynced, captureMissing, menuKeys, matchupOpponentId, busy, onLaunchingChange,
}: PracticeSetupChecklistProps) {
  const { t, locale } = useI18n();
  const ot = useOpenDojoText();
  const openDojo = useContext(OpenDojoContext);
  const { autoConfigured, manualSteps, recommendPunishmentTraining } =
    classifyPracticeSetup(dummySetup, kind, menuKeys, t);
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
        throw new Error((!response.ok || locale === 'es') && data.error ? data.error : t('chk.openError'));
      }
      setResult({ ok: true, text: (locale === 'es' && data.steps?.at(-1)) || t('chk.sent') });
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
            <li key={item}><Check size={13} aria-hidden /><bdi>{item}</bdi></li>
          ))}
        </ul>
      </div>
      {manualSteps.length > 0 && (
        <div className="practice-pro-line manual">
          <strong><Video size={14} aria-hidden /> {t('chk.manual')}</strong>
          <div>{manualSteps.map((step) => <p key={step}>{step}</p>)}</div>
        </div>
      )}
      {(matchupOpponentId || RECORDED_ATTACK.test(dummySetup.action.toLowerCase())) && (
        <button type="button" className="practice-pro-opendojo" aria-haspopup="dialog" title={ot('openTitle')}
          onClick={() => openDojo(matchupOpponentId ? { tab: 'export', opponentId: matchupOpponentId } : { tab: 'library' })}>
          <FolderDown size={15} aria-hidden /> {ot(matchupOpponentId ? 'checklistMatchup' : 'checklistOther')}
        </button>
      )}
      <div className="practice-pro-launch">
        <button
          type="button"
          className="btn small"
          disabled={!hudSynced || busy || launching}
          onClick={launchPunishment}
        >
          {launching ? <Loader2 className="spin" size={15} aria-hidden /> : <Crosshair size={15} aria-hidden />}
          {t('chk.open')}
        </button>
        {recommendPunishmentTraining && <strong>{t('chk.recommended')}</strong>}
        <span role="status" className={result?.ok === false ? 'failed' : ''}>
          {launching ? t('chk.searching') : result?.text ||
            (!hudSynced && t(captureMissing ? 'capture.short' : 'chk.activate'))}
        </span>
      </div>
    </div>
  );
}
