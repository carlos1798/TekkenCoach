import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CoachMarkdown } from './CoachMarkdown';
import { NotationContext } from './MoveNotation';

const render = (content: string) => renderToStaticMarkup(
  <NotationContext.Provider value={{ style: 'keyboard', side: 'p2' }}>
    <CoachMarkdown content={content} />
  </NotationContext.Provider>
);

describe('Luna coach Markdown', () => {
  it('uses the player side and button layout in prose and inline shorthand', () => {
    const html = render('Prueba **df+2**, `d/f+2` o `df2`. Después \``qcf+2`.');
    expect(html).not.toContain('`');
    expect(html.match(/<kbd>I<\/kbd>/g)).toHaveLength(4);
    expect(html.match(/rotate\(135 20 20\)/g)).toHaveLength(4);
  });

  it('keeps frame data and ratios as text in GFM tables', () => {
    const html = render('| Golpe | Datos |\n|---|---|\n| `ws+4,4` | `i14` `-15` `+3` `1/2` `80%` |');
    expect(html).toContain('class="coach-table"');
    expect(html.match(/<kbd>K<\/kbd>/g)).toHaveLength(2);
    expect(html.match(/<code>/g)).toHaveLength(5);
  });

  it('preserves fenced examples inside a single pre element', () => {
    const html = render('```\ndf+2\n```');
    expect(html).toContain('<pre><code>df+2\n</code></pre>');
    expect(html.match(/<pre>/g)).toHaveLength(1);
  });
});
