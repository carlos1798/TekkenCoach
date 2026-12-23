import type { ComboRoute } from '../../shared/types';
import { useI18n } from '../i18n';
import { MoveNotation, RichCoachText } from './MoveNotation';

export const COMBO_CATEGORIES = ['all', 'beginner', 'optimal', 'wall', 'mini'] as const;
export type ComboCategory = (typeof COMBO_CATEGORIES)[number];

/** Segment-by-segment route, shared by the Dojo and the Combo Lab. */
export function ComboBreakdown({ combo, segmentClass }: {
  combo: ComboRoute;
  segmentClass: (index: number) => string;
}) {
  const { t } = useI18n();
  return (
    <>
      <p>
        <RichCoachText text={combo.whyUseIt} />
        {combo.damageNote && <span className="gold"> <bdi>{combo.damageNote}</bdi></span>}
      </p>
      <div className="combo-segments">
        {combo.segments.map((segment, index) => (
          <div key={index} className={`segment role-${segment.role} ${segmentClass(index)}`}>
            <h3><b>{index + 1}</b> <bdi>{segment.label}</bdi></h3>
            <MoveNotation notation={segment.notation} />
            <p><RichCoachText text={segment.tip} /></p>
          </div>
        ))}
      </div>
      {combo.commonMistakes.length > 0 && (
        <div>
          <h3>{t('combo.mistakes')}</h3>
          <ul>{combo.commonMistakes.map((mistake, index) => <li key={index}><RichCoachText text={mistake} /></li>)}</ul>
        </div>
      )}
    </>
  );
}
