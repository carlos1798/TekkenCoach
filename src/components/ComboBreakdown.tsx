import type { ComboRoute } from '../../shared/types';
import { useI18n } from '../i18n';
import { creatorText } from '../lib/comboCreatorI18n';
import { MoveNotation, RichCoachText } from './MoveNotation';

export const COMBO_CATEGORIES = ['all', 'custom', 'beginner', 'optimal', 'wall', 'mini'] as const;
export type ComboCategory = (typeof COMBO_CATEGORIES)[number];

/** "custom" crosses the others: a wall combo made by the player is in both lists. */
export const inCategory = (combo: ComboRoute, category: ComboCategory) =>
  category === 'all' || (category === 'custom' ? Boolean(combo.isCustom) : combo.category === category);

export function CategoryFilter({ combos, value, counts, onChange }: {
  combos: ComboRoute[];
  value: ComboCategory;
  /** Shows how many combos each category has. "My combos" always does. */
  counts?: boolean;
  onChange: (category: ComboCategory) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="controls">
      {COMBO_CATEGORIES.map(category => (
        <button key={category} className="btn small" aria-pressed={value === category} onClick={() => onChange(category)}>
          {category === 'all' ? t('common.all') : category === 'custom' ? creatorText(locale, 'myCombos') : t(`cat.${category}`)}
          {(counts || category === 'custom') && <span className="count">{combos.filter(c => inCategory(c, category)).length}</span>}
        </button>
      ))}
    </div>
  );
}

/** The type of a combo, and whether the player made it. */
export function ComboTags({ combo }: { combo: ComboRoute }) {
  const { t, locale } = useI18n();
  return (
    <>
      {combo.isCustom && <span className="tag" data-kind="custom">{creatorText(locale, 'mine')}</span>}
      <span className="tag" data-kind={combo.category}>{t(`cat.${combo.category ?? 'optimal'}`)}</span>
    </>
  );
}

/** Segment-by-segment route, shared by the Dojo and the Combo Lab. */
export function ComboBreakdown({ combo, segmentClass }: {
  combo: ComboRoute;
  segmentClass: (index: number) => string;
}) {
  const { t, locale } = useI18n();
  return (
    <>
      <p>
        <RichCoachText text={combo.whyUseIt} />
        {combo.damageNote && <span className="gold"> <bdi>{combo.damageNote}</bdi></span>}
      </p>
      <div className="combo-segments">
        {combo.segments.map((segment, index) => (
          <div key={index} className={`segment role-${segment.role} ${segmentClass(index)}`}>
            <h3><b>{index + 1}</b> <bdi>{combo.isCustom ? creatorText(locale, `role_${segment.role}`) : segment.label}</bdi></h3>
            <MoveNotation notation={segment.notation} />
            {segment.tip && <p><RichCoachText text={segment.tip} /></p>}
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
