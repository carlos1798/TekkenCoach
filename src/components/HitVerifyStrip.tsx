import { Check, CircleDashed, RotateCcw, ShieldAlert, X } from 'lucide-react';
import type { LiveGameHudState, SegmentHitResult } from '../../shared/types';
import { useI18n } from '../i18n';
import { hitVerifyText, type HitVerifyKey } from '../lib/hitVerifyI18n';
import './hit-verify.css';

/** The attempt in progress, or else the last one at the same target. */
export function currentSegmentHits(hud: LiveGameHudState, targetId?: string): SegmentHitResult[] | undefined {
  const last = hud.lastComboVerification;
  return hud.liveSegmentHits ?? (!hud.inCombo && last && (!targetId || last.targetId === targetId) ? last.segmentHits : undefined);
}

const MAX_PIPS = 4;

function chipLabel({ state, blocked, inputMatched, expectedHits }: SegmentHitResult): HitVerifyKey {
  if (state === 'dropped') return blocked ? 'blocked' : inputMatched ? 'droppedInputOk' : 'dropped';
  return state === 'input_only' && !expectedHits ? 'noHitDue' : state;
}

function StateIcon({ hit: { state, blocked } }: { hit: SegmentHitResult }) {
  if (state === 'connected') return <Check size={14} />;
  if (state === 'reset') return <RotateCcw size={13} />;
  if (state === 'dropped') return blocked ? <ShieldAlert size={13} /> : <X size={14} />;
  return state === 'partial' || state === 'input_only' ? <CircleDashed size={13} /> : null;
}

function Hits({ connected, expected }: { connected: number; expected: number }) {
  if (expected > MAX_PIPS) return <b className="hit-count">{connected}/{expected}H</b>;
  return (
    <span className="hit-pips">
      {Array.from({ length: expected }, (_, i) => <i key={i} className={i < connected ? 'filled' : ''} />)}
    </span>
  );
}

/** Which segments really hit the dummy, and which were only pressed. */
export function HitVerifyStrip({ hits, synced }: { hits?: SegmentHitResult[]; synced: boolean }) {
  const { locale } = useI18n();
  const t = (key: HitVerifyKey, vars?: Record<string, string | number>) => hitVerifyText(locale, key, vars);
  return (
    <div className="hit-verify" role="group" aria-label={t('title')}>
      <span className="hit-source" data-synced={synced || undefined} title={t(synced ? 'hudHint' : 'inputsHint')}>
        {t(synced ? 'hud' : 'inputs')}
      </span>
      {hits && hits.length > 0 && (
        // A route reads left to right in every language, like the notation above it.
        <ol dir="ltr">
          {hits.map(hit => {
            const label = t(chipLabel(hit));
            const description = t('chip', {
              move: hit.notation, state: label, connected: hit.connectedHits, expected: hit.expectedHits, damage: hit.damage,
            });
            const waiting = hit.state === 'pending' || hit.state === 'current';
            return (
              <li key={hit.routeIndex} data-state={hit.state} title={description}>
                <span className="hit-chip" role="img" aria-label={description}>
                  <StateIcon hit={hit} />
                  <code dir="ltr">{hit.notation}</code>
                  {!waiting && <Hits connected={hit.connectedHits} expected={hit.expectedHits} />}
                  {hit.damage > 0 && <b className="hit-damage" dir="ltr">+{hit.damage}</b>}
                  {!waiting && hit.state !== 'connected' && <small dir="auto">{label}</small>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
