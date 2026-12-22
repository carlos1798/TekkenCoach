import type { ComboRoute } from '../../shared/types';
import { MoveNotation, RichCoachText } from './MoveNotation';

export const CATEGORY_LABELS: Record<NonNullable<ComboRoute['category']>, string> = {
  beginner: 'Beginner', optimal: 'Optimal', wall: 'Wall', mini: 'Mini',
};

/** Segment-by-segment route, shared by the Dojo and the Combo Lab. */
export function ComboBreakdown({ combo, segmentClass }: {
  combo: ComboRoute;
  segmentClass: (index: number) => string;
}) {
  return (
    <>
      <p>
        <RichCoachText text={combo.whyUseIt} />
        {combo.damageNote && <span className="gold"> {combo.damageNote}</span>}
      </p>
      <div className="combo-segments">
        {combo.segments.map((segment, index) => (
          <div key={index} className={`segment role-${segment.role} ${segmentClass(index)}`}>
            <h3><b>{index + 1}</b> {segment.label}</h3>
            <MoveNotation notation={segment.notation} />
            <p><RichCoachText text={segment.tip} /></p>
          </div>
        ))}
      </div>
      {combo.commonMistakes.length > 0 && (
        <div>
          <h3>Errores frecuentes</h3>
          <ul>{combo.commonMistakes.map((mistake, index) => <li key={index}><RichCoachText text={mistake} /></li>)}</ul>
        </div>
      )}
    </>
  );
}
