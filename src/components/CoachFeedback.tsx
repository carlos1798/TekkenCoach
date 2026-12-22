import { Sparkles } from 'lucide-react';
import type { StructuredCoachFeedback } from '../../shared/types';
import { MoveNotation, RichCoachText } from './MoveNotation';

export function CoachFeedback({ feedback }: { feedback: StructuredCoachFeedback }) {
  const { nextDrill } = feedback;
  return (
    <section className="card feedback">
      <h2><Sparkles size={20} /><RichCoachText text={feedback.headline} /></h2>
      <div className="coach-cards">
        {([
          ['Lo que hiciste bien', feedback.whatYouDidWell],
          ['Lo que te faltó', feedback.whatYouAreMissing],
          ['Correcciones de ejecución', feedback.comboAndExecutionFixes],
        ] as const).map(([label, items]) => (
          <div key={label}>
            <h3>{label}</h3>
            <ul>{items.map((item, i) => <li key={i}><RichCoachText text={item} /></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="recommendation">
        <div>
          <div className="eyebrow">Siguiente ejercicio</div>
          <h3><RichCoachText text={nextDrill.title} /></h3>
          <p><RichCoachText text={nextDrill.goal} /></p>
        </div>
        <MoveNotation notation={nextDrill.notation} />
      </div>
      {feedback.fairPlayNote && <p>{feedback.fairPlayNote}</p>}
    </section>
  );
}
