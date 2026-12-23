import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown } from 'lucide-react';
import type { SessionScenario } from '../../shared/types';
import { useI18n } from '../i18n';

/** Secondary content: closed by default, one consistent header everywhere. */
export function Disclosure({ icon, title, count, children }: {
  icon: ReactNode;
  title: string;
  count?: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="card disclosure">
      <summary>
        {icon}
        <span>{title}</span>
        {count != null && <b className="count">{count}</b>}
        <ChevronDown size={18} className="chevron" />
      </summary>
      <div className="disclosure-body">{children}</div>
    </details>
  );
}

export function Popover({ trigger, label, active, open, onOpenChange, children }: {
  trigger: ReactNode;
  label: string;
  active?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) onOpenChange(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open, onOpenChange]);

  return (
    <div className="popover" ref={root} onKeyDown={event => {
      if (event.key !== 'Escape' || !open) return;
      event.stopPropagation();
      onOpenChange(false);
      button.current?.focus();
    }}>
      <button ref={button} type="button" className="btn small" title={label} aria-label={label} data-active={active || undefined}
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => onOpenChange(!open)}>
        {trigger}
      </button>
      {open && <div id={id} className="popover-panel" role="group" aria-label={label}>{children}</div>}
    </div>
  );
}

/** Keeps the selected row visible inside its own list without moving the page. */
export function useSelectedInView(selected: string | undefined) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-current]');
    if (!box || !row) return;
    const { top, bottom } = box.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    if (rowBox.top < top) box.scrollTop -= top - rowBox.top;
    else if (rowBox.bottom > bottom) box.scrollTop += rowBox.bottom - bottom;
  }, [selected]);
  return list;
}

/** One line of a `.config-list`: a name, what it does and its control. */
export function SettingRow({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label>
      <span><strong>{title}</strong>{hint}</span>
      {children}
    </label>
  );
}

export function SettingSwitch({ title, hint, checked, disabled, onChange }: {
  title: ReactNode;
  hint?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <SettingRow title={title} hint={hint}>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled}
        onChange={event => onChange(event.target.checked)} />
    </SettingRow>
  );
}

export function ScenarioTabs({ scenarios, active, completed, onSelect }: {
  scenarios: SessionScenario[];
  active: number;
  completed: Set<string>;
  onSelect: (index: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="scenario-tabs">
      {scenarios.map((scenario, index) => (
        <button key={scenario.id} className="scenario-tab" aria-pressed={index === active}
          title={scenario.title} onClick={() => onSelect(index)}>
          <b>{index + 1}</b>
          <span>
            <small>
              {t(`kind.${scenario.kind}`)} · <bdi dir="ltr">×{scenario.targetReps}
              {scenario.expectedDamage ? ` · ${scenario.expectedDamage} DMG` : ''}</bdi>
            </small>
            <bdi>{scenario.title}</bdi>
          </span>
          {completed.has(scenario.id) && <CheckCircle2 size={17} className="done" aria-label={t('common.completed')} />}
        </button>
      ))}
    </div>
  );
}

export function RepLine({ done, target }: { done: number; target: number }) {
  const { t } = useI18n();
  return (
    <div className="rep-line">
      <span>{t('ui.cleanReps')}</span>
      <div className="rep-bar" role="progressbar" aria-label={t('ui.cleanReps')} aria-valuemin={0}
        aria-valuenow={Math.min(done, target)} aria-valuemax={target}>
        {Array.from({ length: target }, (_, i) => <i key={i} className={i < done ? 'filled' : ''} />)}
      </div>
      <strong dir="ltr">{done}<small>/{target}</small></strong>
    </div>
  );
}
