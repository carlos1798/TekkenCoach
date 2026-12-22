import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Eraser, Gamepad2, Keyboard, X } from 'lucide-react';
import { keyBindings, MoveNotation } from './MoveNotation';
import { Popover } from './ui';
import { formatInputFrame } from '../../server/notation';
import type {
  Button,
  Direction,
  InputFrame,
  KeyboardBindingMap,
  LiveGameHudState,
  PlayerSide,
} from '../../shared/types';

const dirs: Direction[] = ['ub', 'u', 'uf', 'b', 'n', 'f', 'db', 'd', 'df'];

const KEYBIND_PRESETS: Array<{ label: string; map: KeyboardBindingMap }> = [
  {
    label: 'WASD + UIJK (Default)',
    map: {
      up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
      b1: 'KeyU', b2: 'KeyI', b3: 'KeyJ', b4: 'KeyK',
      b12: 'KeyO', b34: 'KeyL', b23: 'KeyH', b14: 'KeyP',
    },
  },
  {
    label: 'WASD + Numpad 4512',
    map: {
      up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
      b1: 'Numpad4', b2: 'Numpad5', b3: 'Numpad1', b4: 'Numpad2',
      b12: 'Numpad6', b34: 'Numpad3', b23: 'Numpad0', b14: 'NumpadAdd',
    },
  },
  {
    label: 'WASD + Numpad 7845',
    map: {
      up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
      b1: 'Numpad7', b2: 'Numpad8', b3: 'Numpad4', b4: 'Numpad5',
      b12: 'Numpad9', b34: 'Numpad6', b23: 'Numpad0', b14: 'NumpadAdd',
    },
  },
  {
    label: 'WASD + 1 2 3 4 (Arriba)',
    map: {
      up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
      b1: 'Digit1', b2: 'Digit2', b3: 'Digit3', b4: 'Digit4',
      b12: 'Digit5', b34: 'Digit6', b23: 'KeyH', b14: 'KeyP',
    },
  },
  {
    label: 'Flechas + Numpad 4512',
    map: {
      up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
      b1: 'Numpad4', b2: 'Numpad5', b3: 'Numpad1', b4: 'Numpad2',
      b12: 'Numpad6', b34: 'Numpad3', b23: 'Numpad0', b14: 'NumpadAdd',
    },
  },
];

const BIND_SLOTS: Array<{ key: keyof KeyboardBindingMap; label: string; notation: string }> = [
  { key: 'up', label: 'Arriba', notation: 'u' },
  { key: 'down', label: 'Abajo', notation: 'd' },
  { key: 'left', label: 'Izq', notation: 'b' },
  { key: 'right', label: 'Der', notation: 'f' },
  { key: 'b1', label: '1 (LP)', notation: '1' },
  { key: 'b2', label: '2 (RP)', notation: '2' },
  { key: 'b3', label: '3 (LK)', notation: '3' },
  { key: 'b4', label: '4 (RK)', notation: '4' },
  { key: 'b12', label: '1+2', notation: '1+2' },
  { key: 'b34', label: '3+4', notation: '3+4' },
  { key: 'b23', label: '2+3 (Heat)', notation: '2+3' },
  { key: 'b14', label: '1+4', notation: '1+4' },
];

function prettyCode(code: string): string {
  return code
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .replace(/^Numpad/, 'Num ')
    .replace(/^Arrow/, '');
}

interface InputHistoryStripProps {
  liveHud: LiveGameHudState;
  recentInputs: InputFrame[];
  side: PlayerSide;
  keyboardMode: boolean;
  keybinds: KeyboardBindingMap;
  unmappedKey: string | null;
  onDismissUnmapped: () => void;
  onToggleKeyboardMode: () => void;
  onChangeSide: (side: PlayerSide) => void;
  onSimulateInput: (direction: Direction, buttons: Button[], source: 'pad-ui') => void;
  onClearInputs: () => void;
  onUpdateKeybinds: (patch: Partial<KeyboardBindingMap>) => void;
}

export const InputHistoryStrip: React.FC<InputHistoryStripProps> = ({
  liveHud,
  recentInputs,
  side,
  keyboardMode,
  keybinds,
  unmappedKey,
  onDismissUnmapped,
  onToggleKeyboardMode,
  onChangeSide,
  onSimulateInput,
  onClearInputs,
  onUpdateKeybinds,
}) => {
  const [padDir, setPadDir] = useState<Direction>('n');
  const [showPad, setShowPad] = useState(false);
  const [showKeybinds, setShowKeybinds] = useState(false);
  const [listeningSlot, setListeningSlot] = useState<keyof KeyboardBindingMap | null>(null);

  const openKeybinds = useCallback((open: boolean) => {
    setShowKeybinds(open);
    if (!open) setListeningSlot(null);
  }, []);

  const track = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    if (track.current) track.current.scrollLeft = track.current.scrollWidth;
  }, [recentInputs]);

  useEffect(() => {
    if (!listeningSlot) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setListeningSlot(null);
        return;
      }
      onUpdateKeybinds({ [listeningSlot]: e.code });
      setListeningSlot(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listeningSlot, onUpdateKeybinds]);

  return (
    <>
      <div className="dock-row">
        <div className="history-track" ref={track} aria-label="Inputs en vivo">
          {recentInputs.length === 0 ? <span className="muted">Esperando inputs…</span> :
            recentInputs.slice(-36).map(frame => {
              const isNeutral = frame.direction === 'n' && frame.buttons.length === 0;
              return (
                <span key={frame.id}
                  className={`input-chip ${isNeutral ? 'neutral-chip' : ''} ${frame.buttons.length > 0 ? 'attack-chip' : ''}`}>
                  <MoveNotation notation={formatInputFrame(frame)} size="sm" />
                  {frame.holdFrames != null && !isNeutral && <small>{frame.holdFrames}f</small>}
                </span>
              );
            })}
        </div>

        <LiveHudReadout hud={liveHud} />

        <div className="controls dock-tools">
          <button className="btn small" onClick={() => onChangeSide(side === 'p1' ? 'p2' : 'p1')}
            title="Cambiar lado P1 / P2"><ArrowLeftRight size={14} />{side.toUpperCase()}</button>
          <button className="btn small" aria-expanded={showPad} data-active={keyboardMode || undefined}
            title={keyboardMode ? 'Simulador de teclado activo' : 'Pad en pantalla y simulador de teclado'}
            onClick={() => setShowPad(v => !v)}>
            <Gamepad2 size={16} />{keyboardMode ? 'Pad · KB' : 'Pad'}
          </button>
          <Popover label="Teclas y keybinds" open={showKeybinds} onOpenChange={openKeybinds}
            trigger={<><Keyboard size={16} />Teclas</>}>
            <h3>Tus teclas en Tekken 8</h3>
            <p>Haz clic en un comando y pulsa la tecla que usas en el juego. Se aplica al momento.</p>
            <div className="keybinds-grid">
              {BIND_SLOTS.map((slot) => {
                const isListening = listeningSlot === slot.key;
                return (
                  <button key={slot.key} className="keybind-slot" data-listening={isListening || undefined}
                    onClick={() => setListeningSlot(isListening ? null : slot.key)}>
                    <MoveNotation notation={slot.notation} size="sm" />
                    <small>{slot.label}</small>
                    <kbd>{isListening ? 'Pulsa…' : prettyCode(keybinds[slot.key])}</kbd>
                  </button>
                );
              })}
            </div>
            <h4>Esquemas rápidos</h4>
            <div className="controls">
              {KEYBIND_PRESETS.map((p) => (
                <button key={p.label} className="btn small" onClick={() => onUpdateKeybinds(p.map)}>{p.label}</button>
              ))}
            </div>
          </Popover>
        </div>
      </div>

      {unmappedKey && (
        <div className="dock-notice" role="status">
          <span>Tekken 8 recibió <kbd>{prettyCode(unmappedKey)}</kbd>, pero no está asignada a ningún golpe.</span>
          <div className="controls">
            {([[2, 'Numpad 7/8/4/5'], [1, 'Numpad 4/5/1/2']] as const).map(([preset, label]) => (
              <button key={preset} className="btn small" onClick={() => {
                onUpdateKeybinds(KEYBIND_PRESETS[preset].map);
                onDismissUnmapped();
              }}>Usar {label}</button>
            ))}
            <button className="btn small" onClick={() => {
              setShowKeybinds(true);
              onDismissUnmapped();
            }}>Elegir teclas</button>
            <button className="icon-btn" aria-label="Descartar aviso" onClick={onDismissUnmapped}><X size={16} /></button>
          </div>
        </div>
      )}

      {showPad && <div className="pad">
        <div className="dpad">
          {dirs.map(d => {
            const direction = side === 'p1' ? d : d.replace(/[fb]/, m => m === 'f' ? 'b' : 'f') as Direction;
            return <button key={d} aria-pressed={direction === padDir} onClick={() => {
              setPadDir(direction);
              onSimulateInput(direction, [], 'pad-ui');
            }}><MoveNotation notation={direction} size="sm" /></button>;
          })}
        </div>
        <div className="attacks">
          {Object.entries(keyBindings).map(([key, buttons]) => (
            <button key={key} onClick={() => onSimulateInput(padDir, buttons, 'pad-ui')}>
              <MoveNotation notation={(padDir === 'n' ? '' : padDir + '+') + buttons.join('+')} size="sm" />
              {keyboardMode && <small>{key.toUpperCase()}</small>}
            </button>
          ))}
        </div>
        <div className="pad-options">
          <button className="btn small" aria-pressed={keyboardMode} onClick={onToggleKeyboardMode}
            title="Simular inputs con el teclado dentro del navegador"><Keyboard size={16} />Simular con teclado</button>
          <button className="btn small" disabled={!recentInputs.length} onClick={onClearInputs}>
            <Eraser size={15} />Limpiar inputs
          </button>
          <p>{keyboardMode ? 'Usa tus teclas configuradas.' : 'Elige dirección y pulsa un ataque. La estrella es neutral.'}</p>
        </div>
      </div>}
    </>
  );
};

function LiveHudReadout({ hud }: { hud: LiveGameHudState }) {
  if (!hud.synced) {
    return (
      <div className="hud-readout" title="Entra en Practice Mode con Attack Info y Display Settings visibles para verificar impactos y combos reales.">
        <span className="live-dot" />
        <p><strong>HUD en espera</strong> Activa Attack Info en Practice Mode</p>
      </div>
    );
  }
  const hits = hud.inCombo ? hud.activeComboHits : hud.lastComboHits;
  const damage = hud.inCombo ? hud.activeComboDamage : hud.lastComboDamage;
  return (
    <div className="hud-readout" data-synced>
      <span className="live-dot on green" role="img" aria-label="HUD de Tekken 8 conectado" title="HUD de Tekken 8 conectado" />
      <dl>
        <div data-hot={hud.inCombo || undefined}>
          <dt>{hud.inCombo ? 'En combo' : 'Último combo'}</dt>
          <dd>{hud.inCombo || damage > 0 ? `${hits} hits · ${damage} dmg` : '—'}</dd>
        </div>
        <div><dt>Total</dt><dd>{hud.totalDamage ?? '—'}</dd></div>
        <div><dt>Máximo</dt><dd>{hud.maxComboDamage ?? '—'}</dd></div>
        <div className="hud-extra"><dt>Estado</dt><dd>{[hud.hitProperty, hud.status].filter(Boolean).join(' · ') || '—'}</dd></div>
        <div className="hud-extra"><dt>Distancia</dt><dd>{hud.distance != null ? hud.distance.toFixed(2) : '—'}</dd></div>
      </dl>
    </div>
  );
}
