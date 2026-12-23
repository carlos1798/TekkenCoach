import { useState } from 'react';
import type { KeyboardBindingMap } from '../../shared/types';
import { useI18n } from '../i18n';
import { BIND_GROUPS, KEYBIND_PRESETS, keybindConflicts, prettyCode, useKeyCapture, type BindSlotId } from '../lib/keybinds';
import { MoveNotation } from './MoveNotation';

/** Click a command, press a key. The dock and the Options menu edit the same live bindings. */
export function KeybindEditor({ keybinds, onChange }: {
  keybinds: KeyboardBindingMap;
  onChange: (patch: Partial<KeyboardBindingMap>) => void;
}) {
  const { t, rich } = useI18n();
  const [listening, setListening] = useState<BindSlotId | null>(null);
  const conflicts = keybindConflicts(keybinds);

  useKeyCapture(listening !== null, code => {
    if (listening) onChange({ [listening]: code });
    setListening(null);
  }, () => setListening(null));

  return (
    <div className="keybind-editor">
      <p>{t('in.keysHelp')}</p>
      {BIND_GROUPS.map(({ title, slots }) => (
        <section key={title}>
          <h4>{t(title)}</h4>
          <div className="keybinds-grid">
            {slots.map(slot => {
              const active = listening === slot.key;
              return (
                <button key={slot.key} type="button" className="keybind-slot" data-listening={active || undefined}
                  data-conflict={conflicts.includes(keybinds[slot.key]) || undefined} aria-pressed={active}
                  onClick={() => setListening(active ? null : slot.key)}>
                  <MoveNotation notation={slot.notation} size="sm" />
                  <small>{slot.label ? t(slot.label) : <bdi>{slot.name}</bdi>}</small>
                  <kbd>{active ? t('in.press') : prettyCode(keybinds[slot.key])}</kbd>
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {conflicts.length > 0 && (
        <p role="status" className="diagnostic-box missed">
          {rich('opt.keyConflict', { key: conflicts.map(code => <kbd key={code}>{prettyCode(code)}</kbd>) })}
        </p>
      )}
      <section>
        <h4>{t('in.schemes')}</h4>
        <div className="controls">
          {KEYBIND_PRESETS.map(({ id, label, map }) => (
            <button key={id} type="button" className="btn small" onClick={() => { setListening(null); onChange(map); }}>
              <bdi>{label(t)}</bdi>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
