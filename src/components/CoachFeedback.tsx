import { Sparkles } from 'lucide-react';
import type { StructuredCoachFeedback } from '../../shared/types';
import { useI18n } from '../i18n';
import { MoveNotation, RichCoachText } from './MoveNotation';

export function CoachFeedback({ feedback }: { feedback: StructuredCoachFeedback }) {
  const { t } = useI18n();
  const { nextDrill } = feedback;
  return (
    <section className="card feedback">
      <h2><Sparkles size={20} /><RichCoachText text={feedback.headline} /></h2>
      <div className="coach-cards">
        {([
          ['fb.good', feedback.whatYouDidWell],
          ['fb.missing', feedback.whatYouAreMissing],
          ['fb.fixes', feedback.comboAndExecutionFixes],
        ] as const).filter(([, items]) => items.length).map(([label, items]) => (
          <div key={label}>
            <h3>{t(label)}</h3>
            <ul>{items.map((item, i) => <li key={i}><RichCoachText text={item} /></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="recommendation">
        <div>
          <div className="eyebrow">{t('fb.next')}</div>
          <h3><RichCoachText text={nextDrill.title} /></h3>
          <p><RichCoachText text={nextDrill.goal} /></p>
        </div>
        <MoveNotation notation={nextDrill.notation} />
      </div>
      {feedback.fairPlayNote && <p>{feedback.fairPlayNote}</p>}
    </section>
  );
}
