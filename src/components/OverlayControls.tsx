import { createContext, useContext, useState } from 'react';
import { PictureInPicture2, SlidersHorizontal } from 'lucide-react';
import type { OverlayConfig, OverlayStatus } from '../../shared/types';
import { Popover } from './ui';

export const OverlayContext = createContext<{
  overlay: OverlayStatus | null;
  update: (patch: Partial<OverlayConfig>) => Promise<void>;
}>({ overlay: null, update: async () => {} });

const POSITIONS: Array<[OverlayConfig['position'], string]> = [
  ['top-center', 'Arriba, centro'],
  ['top-right', 'Arriba, derecha'],
  ['bottom-right', 'Abajo, derecha'],
  ['bottom-center', 'Abajo, centro'],
];
const SCALES: Array<[OverlayConfig['scale'], string]> = [
  ['sm', 'Compacto'], ['md', 'Medio'], ['lg', 'Grande (sofá / TV)'],
];

/** One click shows or hides the card on top of Tekken 8. */
export function OverlayButton({ label = 'Overlay en Tekken', small = false }: { label?: string; small?: boolean }) {
  const { overlay, update } = useContext(OverlayContext);
  const on = Boolean(overlay?.enabled && overlay.visible);
  return (
    <button type="button" className={small ? 'btn small' : 'btn'} aria-pressed={on} disabled={!overlay}
      title={on ? 'Ocultar el overlay (F7 dentro de Tekken 8)' : 'Ver este combo o lección encima de Tekken 8 (F7)'}
      onClick={() => void update(on ? { enabled: false } : { enabled: true, visible: true })}>
      <PictureInPicture2 size={small ? 14 : 15} /> {label}
    </button>
  );
}

export function OverlayControls() {
  const { overlay, update } = useContext(OverlayContext);
  const [open, setOpen] = useState(false);
  const [draftOpacity, setDraftOpacity] = useState<number | null>(null);
  const opacity = draftOpacity ?? overlay?.opacity ?? 0.92;
  return (
    <>
      <OverlayButton label="Overlay Tekken" small />
      <Popover label="Ajustes del overlay" open={open} onOpenChange={setOpen} trigger={<SlidersHorizontal size={16} />}>
        <h3>Overlay en Tekken 8</h3>
        <p>Pon Tekken 8 en Sin Bordes / Borderless para ver el overlay encima.</p>
        {overlay?.error && <div role="alert" className="diagnostic-box missed">{overlay.error}</div>}
        {overlay && (
          <div className="config-list">
            <label>
              <span>
                <strong>Posición</strong>
                {overlay.offset ? 'Movido a mano. Elige una para recolocarlo' : 'Dentro de la ventana de Tekken 8'}
              </span>
              <select className="select" value={overlay.offset ? '' : overlay.position}
                onChange={e => void update({ position: e.target.value as OverlayConfig['position'] })}>
                {overlay.offset && <option value="" disabled>Personalizada</option>}
                {POSITIONS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label>
              <span><strong>Tamaño</strong>Se adapta a tu resolución</span>
              <select className="select" value={overlay.scale}
                onChange={e => void update({ scale: e.target.value as OverlayConfig['scale'] })}>
                {SCALES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label>
              <span><strong>Opacidad</strong>{opacity === 1 ? '100% (Max FPS)' : `${Math.round(opacity * 100)}%`}</span>
              <input type="range" min={0.6} max={1} step={0.02} value={opacity}
                onChange={e => {
                  setDraftOpacity(Number(e.target.value));
                  void update({ opacity: Number(e.target.value) });
                }}
                onPointerUp={() => setDraftOpacity(null)} onBlur={() => setDraftOpacity(null)} />
            </label>
            <label>
              <span><strong>Modo Max FPS (opaco)</strong>Sin transparencia, menos trabajo para la GPU</span>
              <input type="checkbox" role="switch" checked={opacity === 1}
                onChange={e => void update({ opacity: e.target.checked ? 1 : 0.92 })} />
            </label>
            <label>
              <span><strong>Click-through</strong>Los clics pasan al juego. Apágalo para arrastrar el overlay</span>
              <input type="checkbox" role="switch" checked={overlay.clickThrough}
                onChange={e => void update({ clickThrough: e.target.checked })} />
            </label>
            <label>
              <span><strong>Solo Practice Mode</strong>Se oculta si no se lee el HUD de práctica</span>
              <input type="checkbox" role="switch" checked={overlay.autoHideOutsidePractice}
                onChange={e => void update({ autoHideOutsidePractice: e.target.checked })} />
            </label>
          </div>
        )}
      </Popover>
    </>
  );
}
