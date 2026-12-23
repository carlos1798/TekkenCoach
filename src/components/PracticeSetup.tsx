import { useEffect, useState } from 'react';
import { ChevronDown, Loader2, RotateCcw, Wand2 } from 'lucide-react';
import { getRawDummySetup, useI18n, type LocalizedScenario } from '../i18n';
import { prettyCode } from '../lib/keybinds';
import { MENU_FIELDS, saveMenuKeys, useMenuKeys } from '../lib/practiceMenu';
import { PracticeSetupChecklist } from './PracticeSetupChecklist';

/** The Windows bridge reports in Spanish. Its step names are the game's own English menu labels. */
function bridgeSteps(steps: string[], done: string) {
  const details = steps.filter(step => step.includes('→') || step.startsWith('Aviso')).map(step => step.replace(/^Aviso /, '⚠ '));
  return [done, ...details].join(' · ');
}

export const CAPTURE_INSTALL_COMMAND = 'pip install pillow numpy';

/** One slim row to stage a scenario in Tekken 8. The checklist and menu keys stay behind a toggle. */
export function PracticeSetup({ scenario, hudSynced, captureMissing = false, matchupOpponentId }: {
  scenario: LocalizedScenario;
  /** The rival of an Anti-X session. */
  matchupOpponentId?: string;
  hudSynced: boolean;
  /** Reading the HUD needs Python packages that are not installed. */
  captureMissing?: boolean;
}) {
  const { t, rich, locale } = useI18n();
  const menuKeys = useMenuKeys();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const { dummySetup } = scenario;
  // practice_setup.py and the checklist read English keywords, never the translated labels.
  const rawSetup = getRawDummySetup(scenario);
  const blocked = busy || launching || !hudSynced;

  useEffect(() => setStatus(null), [scenario.id]);

  async function send(route: string, body: object, done: string) {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const res = await fetch('/api/practice/' + route, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, menuKeys }),
      });
      const data = await res.json();
      if (!data.ok) {
        // Refusals come translated from the server. Failures inside the game come from the bridge.
        const translated = !res.ok || locale === 'es';
        throw new Error(translated && data.error ? data.error : `${t('setup.noResponse')} ${data.error ? `(${data.error})` : ''}`.trim());
      }
      const steps: string[] | null = Array.isArray(data.steps) ? data.steps : null;
      setStatus({ ok: true, text: !steps ? done : locale === 'es' ? steps.join(' · ') : bridgeSteps(steps, done) });
    } catch (err) {
      setStatus({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="setup">
      <div className="setup-row">
        <dl>
          <div><dt>Dummy</dt><dd><bdi>{dummySetup.action}</bdi></dd></div>
          <div><dt>{t('setup.guard')}</dt><dd><bdi>{dummySetup.guard}</bdi></dd></div>
          <div><dt>{t('setup.position')}</dt><dd><bdi>{dummySetup.position}</bdi></dd></div>
          {dummySetup.counterHit && <div className="setup-ch"><dt>Counter Hit</dt><dd>ON</dd></div>}
        </dl>
        <div className="controls">
          <button className="btn live" disabled={blocked}
            title={t(hudSynced ? 'setup.prepareTitle' : captureMissing ? 'capture.short' : 'setup.needHud')}
            onClick={() => send('auto-setup', { scenario: rawSetup }, t('setup.done'))}>
            {busy ? <Loader2 size={15} className="spin" /> : <Wand2 size={15} />}
            {t(busy ? 'setup.preparing' : 'setup.prepare')}
          </button>
          <button className="btn" disabled={blocked} title={t('setup.restartTitle', { keys: `${prettyCode(menuKeys.restartMod)}+${prettyCode(menuKeys.confirm)}` })}
            onClick={() => send('restart', {}, t('setup.restarted'))}>
            <RotateCcw size={14} /> {t('setup.restart')}
          </button>
          <button className="btn quiet" aria-expanded={open} onClick={() => setOpen(v => !v)}>
            {t('setup.checklist')} <ChevronDown size={15} className="chevron" />
          </button>
        </div>
      </div>
      {captureMissing && !hudSynced && (
        <p className="setup-capture">{rich('capture.hint', { cmd: <code dir="ltr">{CAPTURE_INSTALL_COMMAND}</code> })}</p>
      )}
      {status && <div role="status" className={`diagnostic-box ${status.ok ? 'success' : 'missed'}`}><bdi>{status.text}</bdi></div>}
      <div className="setup-more" hidden={!open}>
        <PracticeSetupChecklist
          key={scenario.id}
          dummySetup={rawSetup}
          kind={scenario.kind}
          hudSynced={hudSynced}
          captureMissing={captureMissing}
          menuKeys={menuKeys}
          matchupOpponentId={matchupOpponentId}
          busy={busy || launching}
          onLaunchingChange={value => {
            setLaunching(value);
            if (value) setStatus(null);
          }}
        />
        <div className="menu-keys">
          <strong>{t('setup.menuKeys')}</strong>
          {MENU_FIELDS.map(([field, label]) => (
            <label key={field}>
              {t(label)}
              <input readOnly dir="ltr" value={prettyCode(menuKeys[field] ?? '')} title={t('setup.keyHint')}
                onKeyDown={event => {
                  if (event.key === 'Tab') return;
                  event.preventDefault();
                  saveMenuKeys({ ...menuKeys, [field]: event.code });
                }} />
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
