import React, { useEffect, useState } from 'react';
import { Activity, ArrowLeftRight, Eraser, Gamepad2, Keyboard, SlidersHorizontal } from 'lucide-react';
import { keyBindings, MoveNotation } from './MoveNotation';
import { formatInputFrame } from '../../server/notation';
import type {
  Button,
  Direction,
  InputFrame,
  KeyboardBindingMap,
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

const BIND_SLOTS: Array<{ key: keyof KeyboardBindingMap; label: string; notation?: string }> = [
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

  const track = React.useRef<HTMLDivElement>(null);
  const expanded = showPad || keyboardMode;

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
    <section className="console">
      <div className="input-strip">
        <h2><Activity size={19} /> Live inputs</h2>
        <div className="history-track" ref={track}>
          {recentInputs.length === 0 ? <span>Waiting for input…</span> :
            recentInputs.slice(-36).map(frame => {
              const isNeutral = frame.direction === 'n' && frame.buttons.length === 0;
              return (
                <span
                  className={`input-chip ${isNeutral ? 'neutral-chip' : ''} ${
                    frame.buttons.length > 0 ? 'attack-chip' : ''
                  }`}
                  key={frame.id}
                >
                  <MoveNotation notation={formatInputFrame(frame)} size={isNeutral ? 'sm' : 'md'} />
                  {frame.holdFrames != null && !isNeutral && (
                    <small className="hold-f">{frame.holdFrames}f</small>
                  )}
                </span>
              );
            })}
        </div>
        <div className="controls">
          <button className="btn" onClick={() => onChangeSide(side === 'p1' ? 'p2' : 'p1')}
            title="Cambiar lado P1 / P2"><ArrowLeftRight size={15} />{side.toUpperCase()}</button>
          <button className="btn" aria-expanded={showKeybinds} onClick={() => setShowKeybinds((v) => !v)}
            title="Configura tus teclas reales de Tekken 8 en PC">
            <SlidersHorizontal size={15} />Teclas
          </button>
          <button className="btn" aria-pressed={keyboardMode} onClick={onToggleKeyboardMode}
            title="Simular inputs con el teclado dentro del navegador"><Keyboard size={17} />KB Sim</button>
          <button className="btn" aria-expanded={expanded} onClick={() => {
            if (keyboardMode) onToggleKeyboardMode();
            setShowPad(!expanded);
          }}><Gamepad2 size={17} />{expanded ? 'Hide pad' : 'Quick pad'}</button>
          {recentInputs.length > 0 && (
            <button className="btn quiet" onClick={onClearInputs} title="Limpiar historial de inputs">
              <Eraser size={15} />
            </button>
          )}
        </div>
      </div>

      {unmappedKey && (
        <div className="unmapped-hint">
          <span>
            Detecté la tecla <kbd>{prettyCode(unmappedKey)}</kbd> en Tekken 8 pero no está mapeada a ningún golpe.
          </span>
          <div className="controls">
            <button
              className="btn preset-btn"
              onClick={() => {
                onUpdateKeybinds(KEYBIND_PRESETS[2].map);
                onDismissUnmapped();
              }}
            >
              Usar Numpad 7/8/4/5
            </button>
            <button
              className="btn preset-btn"
              onClick={() => {
                onUpdateKeybinds(KEYBIND_PRESETS[1].map);
                onDismissUnmapped();
              }}
            >
              Usar Numpad 4/5/1/2
            </button>
            <button
              className="btn preset-btn"
              onClick={() => {
                setShowKeybinds(true);
                onDismissUnmapped();
              }}
            >
              Elegir teclas manualmente
            </button>
          </div>
        </div>
      )}

      {showKeybinds && (
        <div className="keybinds-drawer">
          <div className="keybinds-top">
            <div>
              <strong>Mapeo de Teclado en Tekken 8</strong>
              <span className="keybinds-hint">
                Haz clic en cualquier botón y pulsa la tecla que usas en Tekken 8 (se guarda y se aplica en vivo).
              </span>
            </div>
            <div className="controls">
              {KEYBIND_PRESETS.map((p) => (
                <button
                  key={p.label}
                  className="btn preset-btn"
                  onClick={() => onUpdateKeybinds(p.map)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div className="keybinds-grid">
            {BIND_SLOTS.map((slot) => {
              const isListening = listeningSlot === slot.key;
              return (
                <button
                  key={slot.key}
                  className={`keybind-slot ${isListening ? 'listening' : ''}`}
                  onClick={() => setListeningSlot(isListening ? null : slot.key)}
                >
                  <span className="slot-label">
                    {slot.notation ? <MoveNotation notation={slot.notation} size="sm" /> : slot.label}
                    <small>{slot.label}</small>
                  </span>
                  <kbd>{isListening ? 'Pulsa tecla…' : prettyCode(keybinds[slot.key])}</kbd>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {expanded && <div className="pad">
        <div className="dpad">
          {dirs.map(d => {
            const direction = side === 'p1' ? d : d.replace(/[fb]/, m => m === 'f' ? 'b' : 'f') as Direction;
            return <button key={d} aria-pressed={direction === padDir} onClick={() => {
              setPadDir(direction);
              onSimulateInput(direction, [], 'pad-ui');
            }}><MoveNotation notation={direction} size="sm" /></button>;
          })}
        </div>
        <div>
          <p>Elige dirección y pulsa ataque. La estrella vuelve a neutral.</p>
          {keyboardMode && <p>Usa tus teclas configuradas para probar en vivo aquí.</p>}
        </div>
        <div className="attacks">
          {Object.entries(keyBindings).map(([key, buttons]) => (
            <button key={key} onClick={() => onSimulateInput(padDir, buttons, 'pad-ui')}>
              <MoveNotation notation={(padDir === 'n' ? '' : padDir + '+') + buttons.join('+')} size="sm" />
              {keyboardMode && <small>{key.toUpperCase()}</small>}
            </button>
          ))}
        </div>
      </div>}
    </section>
  );
};
