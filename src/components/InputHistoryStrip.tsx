import React, { useState } from 'react';
import { ArrowLeftRight, Eraser, Gamepad2, Keyboard, X } from 'lucide-react';
import { useI18n } from '../i18n';
import { NUMPAD_PRESETS, prettyCode } from '../lib/keybinds';
import { KeybindEditor } from './KeybindEditor';
import { boundKey, keyBindings, MoveNotation } from './MoveNotation';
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

interface InputHistoryStripProps {
  liveHud: LiveGameHudState;
  /** Python packages for reading the screen are not installed, so the HUD can never connect. */
  captureMissing?: boolean;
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
  captureMissing,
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
  const { t, rich } = useI18n();
  const [padDir, setPadDir] = useState<Direction>('n');
  const [showPad, setShowPad] = useState(false);
  const [showKeybinds, setShowKeybinds] = useState(false);

  const track = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    if (track.current) track.current.scrollLeft = track.current.scrollWidth;
  }, [recentInputs]);

  return (
    <>
      <div className="dock-row">
        <div className="history-track" dir="ltr" ref={track} aria-label={t('in.live')}>
          {recentInputs.length === 0 ? <span className="muted" dir="auto">{t('in.waiting')}</span> :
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

        <LiveHudReadout hud={liveHud} captureMissing={captureMissing} />

        <div className="controls dock-tools">
          <button className="btn small" onClick={() => onChangeSide(side === 'p1' ? 'p2' : 'p1')}
            title={t('in.side')}><ArrowLeftRight size={14} />{side.toUpperCase()}</button>
          <button className="btn small" aria-expanded={showPad} data-active={keyboardMode || undefined}
            title={t(keyboardMode ? 'in.padOn' : 'in.padOff')}
            onClick={() => setShowPad(v => !v)}>
            <Gamepad2 size={16} />{keyboardMode ? 'Pad · KB' : 'Pad'}
          </button>
          <Popover label={t('in.keysTitle')} open={showKeybinds} onOpenChange={setShowKeybinds}
            trigger={<><Keyboard size={16} />{t('in.keys')}</>}>
            <h3>{t('in.keysTitle')}</h3>
            <KeybindEditor keybinds={keybinds} onChange={onUpdateKeybinds} />
          </Popover>
        </div>
      </div>

      {unmappedKey && (
        <div className="dock-notice" role="status">
          <span>{rich('in.unmapped', { key: <kbd>{prettyCode(unmappedKey)}</kbd> })}</span>
          <div className="controls">
            {NUMPAD_PRESETS.map(({ label, map }) => (
              <button key={label} className="btn small" onClick={() => {
                onUpdateKeybinds(map);
                onDismissUnmapped();
              }}>{t('in.use', { label })}</button>
            ))}
            <button className="btn small" onClick={() => {
              setShowKeybinds(true);
              onDismissUnmapped();
            }}>{t('in.chooseKeys')}</button>
            <button className="icon-btn" aria-label={t('in.dismiss')} onClick={onDismissUnmapped}><X size={16} /></button>
          </div>
        </div>
      )}

      {showPad && <div className="pad">
        <div className="dpad" dir="ltr">
          {dirs.map(d => {
            const direction = side === 'p1' ? d : d.replace(/[fb]/, m => m === 'f' ? 'b' : 'f') as Direction;
            return <button key={d} aria-pressed={direction === padDir} onClick={() => {
              setPadDir(direction);
              onSimulateInput(direction, [], 'pad-ui');
            }}><MoveNotation notation={direction} size="sm" /></button>;
          })}
        </div>
        <div className="attacks" dir="ltr">
          {Object.entries(keyBindings).map(([key, buttons]) => (
            <button key={key} onClick={() => onSimulateInput(padDir, buttons, 'pad-ui')}>
              <MoveNotation notation={(padDir === 'n' ? '' : padDir + '+') + buttons.join('+')} size="sm" />
              {keyboardMode && <small>{boundKey(buttons, keybinds)}</small>}
            </button>
          ))}
        </div>
        <div className="pad-options">
          <button className="btn small" aria-pressed={keyboardMode} onClick={onToggleKeyboardMode}
            title={t('in.simulateTitle')}><Keyboard size={16} />{t('in.simulate')}</button>
          <button className="btn small" disabled={!recentInputs.length} onClick={onClearInputs}>
            <Eraser size={15} />{t('in.clear')}
          </button>
          <p>{t(keyboardMode ? 'in.padHelpOn' : 'in.padHelpOff')}</p>
        </div>
      </div>}
    </>
  );
};

function LiveHudReadout({ hud, captureMissing }: { hud: LiveGameHudState; captureMissing?: boolean }) {
  const { t } = useI18n();
  if (!hud.synced) {
    return (
      <div className="hud-readout" title={captureMissing ? undefined : t('hud.help')}>
        <span className="live-dot" />
        <p><strong>{t('hud.standby')}</strong> {t(captureMissing ? 'capture.short' : 'hud.enable')}</p>
      </div>
    );
  }
  const hits = hud.inCombo ? hud.activeComboHits : hud.lastComboHits;
  const damage = hud.inCombo ? hud.activeComboDamage : hud.lastComboDamage;
  return (
    <div className="hud-readout" data-synced>
      <span className="live-dot on green" role="img" aria-label={t('hud.connected')} title={t('hud.connected')} />
      <dl>
        <div data-hot={hud.inCombo || undefined}>
          <dt>{t(hud.inCombo ? 'hud.inCombo' : 'hud.lastCombo')}</dt>
          <dd>{hud.inCombo || damage > 0 ? t('hud.hitsDamage', { hits, damage }) : '—'}</dd>
        </div>
        <div><dt>{t('hud.total')}</dt><dd>{hud.totalDamage ?? '—'}</dd></div>
        <div><dt>{t('hud.max')}</dt><dd>{hud.maxComboDamage ?? '—'}</dd></div>
        <div className="hud-extra"><dt>{t('hud.state')}</dt><dd dir="ltr">{[hud.hitProperty, hud.status].filter(Boolean).join(' · ') || '—'}</dd></div>
        <div className="hud-extra"><dt>{t('hud.distance')}</dt><dd>{hud.distance != null ? hud.distance.toFixed(2) : '—'}</dd></div>
      </dl>
    </div>
  );
}
