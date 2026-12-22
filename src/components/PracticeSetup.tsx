import { useEffect, useState } from 'react';
import { ChevronDown, Loader2, RotateCcw, Wand2 } from 'lucide-react';
import type { SessionScenario } from '../../shared/types';
import { readMenuKeys, saveMenuKeys } from '../lib/practiceMenu';
import { PracticeSetupChecklist } from './PracticeSetupChecklist';

const MENU_FIELDS = [
  ['menu', 'Abrir menú'], ['confirm', 'Confirmar'], ['back', 'Atrás'], ['restartMod', 'Restart'],
] as const;

/** One slim row to stage a scenario in Tekken 8. The checklist and menu keys stay behind a toggle. */
export function PracticeSetup({ scenario, hudSynced }: { scenario: SessionScenario; hudSynced: boolean }) {
  const [menuKeys, setMenuKeys] = useState(readMenuKeys);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const { dummySetup } = scenario;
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
      if (!data.ok) throw new Error(data.error || 'Tekken 8 no respondió.');
      setStatus({ ok: true, text: Array.isArray(data.steps) ? data.steps.join(' · ') : done });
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
          <div><dt>Dummy</dt><dd>{dummySetup.action}</dd></div>
          <div><dt>Guardia</dt><dd>{dummySetup.guard}</dd></div>
          <div><dt>Posición</dt><dd>{dummySetup.position}</dd></div>
          {dummySetup.counterHit && <div className="setup-ch"><dt>Counter Hit</dt><dd>ON</dd></div>}
        </dl>
        <div className="controls">
          <button className="btn live" disabled={blocked}
            title={hudSynced
              ? 'Configura este escenario en Practice Mode (solo offline)'
              : 'Entra en Practice Mode con Attack Info visible para conectar el HUD'}
            onClick={() => send('auto-setup', { scenario: dummySetup }, 'Escenario configurado en Tekken 8.')}>
            {busy ? <Loader2 size={15} className="spin" /> : <Wand2 size={15} />}
            {busy ? 'Preparando…' : 'Preparar Tekken 8'}
          </button>
          <button className="btn" disabled={blocked} title="Reinicia la posición en Practice Mode (V+J)"
            onClick={() => send('restart', {}, 'Practice Mode reiniciado en Tekken 8.')}>
            <RotateCcw size={14} /> Restart
          </button>
          <button className="btn quiet" aria-expanded={open} onClick={() => setOpen(v => !v)}>
            Checklist <ChevronDown size={15} className="chevron" />
          </button>
        </div>
      </div>
      {status && <div role="status" className={`diagnostic-box ${status.ok ? 'success' : 'missed'}`}>{status.text}</div>}
      <div className="setup-more" hidden={!open}>
        <PracticeSetupChecklist
          key={scenario.id}
          dummySetup={dummySetup}
          kind={scenario.kind}
          hudSynced={hudSynced}
          menuKeys={menuKeys}
          busy={busy || launching}
          onLaunchingChange={value => {
            setLaunching(value);
            if (value) setStatus(null);
          }}
        />
        <div className="menu-keys">
          <strong>Teclas de menú</strong>
          {MENU_FIELDS.map(([field, label]) => (
            <label key={field}>
              {label}
              <input readOnly value={(menuKeys[field] ?? '').replace(/^Key/, '')} title="Haz clic y pulsa la tecla"
                onKeyDown={event => {
                  if (event.key === 'Tab') return;
                  event.preventDefault();
                  const next = { ...menuKeys, [field]: event.code };
                  setMenuKeys(next);
                  saveMenuKeys(next);
                }} />
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}
