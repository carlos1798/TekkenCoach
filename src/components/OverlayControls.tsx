import { createContext, useContext, useState } from 'react';
import { PictureInPicture2, SlidersHorizontal } from 'lucide-react';
import type { OverlayConfig, OverlayStatus } from '../../shared/types';
import { useI18n, type TranslationKey } from '../i18n';
import { isWebEdition } from '../lib/assets';
import { Popover, SettingRow, SettingSwitch } from './ui';

export const OverlayContext = createContext<{
  overlay: OverlayStatus | null;
  update: (patch: Partial<OverlayConfig>) => Promise<void>;
}>({ overlay: null, update: async () => {} });

const POSITIONS: Array<[OverlayConfig['position'], TranslationKey]> = [
  ['top-center', 'ov.topCenter'],
  ['top-right', 'ov.topRight'],
  ['bottom-right', 'ov.bottomRight'],
  ['bottom-center', 'ov.bottomCenter'],
];
const SCALES: Array<[OverlayConfig['scale'], TranslationKey]> = [
  ['sm', 'ov.sm'], ['md', 'ov.md'], ['lg', 'ov.lg'],
];

/** One click shows or hides the card on top of Tekken 8. */
export function OverlayButton({ small = false }: { small?: boolean }) {
  const { t } = useI18n();
  const { overlay, update } = useContext(OverlayContext);
  const on = Boolean(overlay?.enabled && overlay.visible);
  return (
    <button type="button" className={small ? 'btn small' : 'btn'} aria-pressed={on} disabled={!overlay}
      title={t(on ? 'ov.hide' : 'ov.show')}
      onClick={() => void update(on ? { enabled: false } : { enabled: true, visible: true })}>
      <PictureInPicture2 size={small ? 14 : 15} /> {t('ov.button')}
    </button>
  );
}

export function OverlayControls() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <OverlayButton small />
      <Popover label={t('ov.settings')} open={open} onOpenChange={setOpen} trigger={<SlidersHorizontal size={16} />}>
        <h3>{t('ov.settings')}</h3>
        <OverlaySettings />
      </Popover>
    </>
  );
}

/** Every overlay setting. The dock popover and the Options menu show the same list. */
export function OverlaySettings() {
  const { t } = useI18n();
  const { overlay, update } = useContext(OverlayContext);
  const [draftOpacity, setDraftOpacity] = useState<number | null>(null);
  const opacity = draftOpacity ?? overlay?.opacity ?? 0.92;
  if (isWebEdition) return <p>{t('web.overlay')}</p>;
  if (!overlay) return <p>{t('opt.overlayOffline')}</p>;
  return (
    <>
      <p>{t('ov.borderless')}</p>
      {overlay.error && <div role="alert" className="diagnostic-box missed"><bdi>{overlay.error}</bdi></div>}
      <div className="config-list">
        <SettingRow title={t('ov.position')} hint={t(overlay.offset ? 'ov.moved' : 'ov.inside')}>
          <select className="select" value={overlay.offset ? '' : overlay.position}
            onChange={e => void update({ position: e.target.value as OverlayConfig['position'] })}>
            {overlay.offset && <option value="" disabled>{t('ov.custom')}</option>}
            {POSITIONS.map(([id, name]) => <option key={id} value={id}>{t(name)}</option>)}
          </select>
        </SettingRow>
        <SettingRow title={t('ov.size')} hint={t('ov.sizeHint')}>
          <select className="select" value={overlay.scale}
            onChange={e => void update({ scale: e.target.value as OverlayConfig['scale'] })}>
            {SCALES.map(([id, name]) => <option key={id} value={id}>{t(name)}</option>)}
          </select>
        </SettingRow>
        <SettingRow title={t('ov.opacity')} hint={<bdi>{opacity === 1 ? '100% (Max FPS)' : `${Math.round(opacity * 100)}%`}</bdi>}>
          <input type="range" min={0.6} max={1} step={0.02} value={opacity}
            onChange={e => {
              setDraftOpacity(Number(e.target.value));
              void update({ opacity: Number(e.target.value) });
            }}
            onPointerUp={() => setDraftOpacity(null)} onBlur={() => setDraftOpacity(null)} />
        </SettingRow>
        <SettingSwitch title={t('ov.maxFps')} hint={t('ov.maxFpsHint')} checked={opacity === 1}
          onChange={checked => void update({ opacity: checked ? 1 : 0.92 })} />
        <SettingSwitch title={t('ov.clickThrough')} hint={t('ov.clickThroughHint')} checked={overlay.clickThrough}
          onChange={clickThrough => void update({ clickThrough })} />
        <SettingSwitch title={t('ov.practiceOnly')} hint={t('ov.practiceOnlyHint')} checked={overlay.autoHideOutsidePractice}
          onChange={autoHideOutsidePractice => void update({ autoHideOutsidePractice })} />
      </div>
    </>
  );
}
