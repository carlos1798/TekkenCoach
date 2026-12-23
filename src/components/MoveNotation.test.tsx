import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MoveNotation, NotationContext, RichCoachText, type ButtonStyle } from './MoveNotation';
import { DEFAULT_KEYBINDS } from '../lib/keybinds';
import { parseTekkenNotation } from '../../server/notation';
import { CHARACTER_GUIDES } from '../../data/characters';

const render = (notation: string, style: ButtonStyle = 'playstation') =>
  renderToStaticMarkup(<MoveNotation notation={notation} style={style} />);

describe('MoveNotation', () => {
  it('highlights a whole active segment and keeps the previous string marked done', () => {
    const html = renderToStaticMarkup(
      <MoveNotation notation="b+2,4 > df+1~b ws+1,2 > wr+2" matchedCount={0} liveSegmentIndex={1} />
    );
    expect(html.match(/command matched/g)).toHaveLength(2);
    expect(html.match(/command current/g)).toHaveLength(3);
    expect(html.match(/command queued/g)).toHaveLength(1);
  });

  it('distinguishes simultaneous attacks from successive attacks and route breaks', () => {
    const html = render('df+2 > d+4,2,1+2');
    expect(html.match(/class="command /g)).toHaveLength(4);
    expect(html.match(/face playstation/g)).toHaveLength(5);
    expect(html.match(/route-break/g)).toHaveLength(1);
    expect(html.match(/sequence/g)).toHaveLength(2);
  });

  it('maps all styles, chords and keyboard shortcuts', () => {
    expect(render('1+4', 'xbox')).toContain('face xbox limb-4');
    expect(render('2+3', 'tekken').match(/class="lit limb-/g)).toHaveLength(2);
    const html = render('1,2,3,4,1+2,3+4,2+3,1+4', 'keyboard');
    expect([...html.matchAll(/<kbd>(.)<\/kbd>/g)].map(m => m[1]).join('')).toBe('UIJKOLHP');
  });

  it('draws the keys the player bound in Keyboard style', () => {
    const keybinds = {
      ...DEFAULT_KEYBINDS, b1: 'Numpad4', b2: 'Numpad5', b3: 'Numpad1', b4: 'Numpad2', b12: 'NumpadAdd', b34: 'Digit6', b23: 'KeyZ', b14: '',
    };
    const html = renderToStaticMarkup(
      <NotationContext.Provider value={{ style: 'keyboard', side: 'p1', keybinds }}>
        <MoveNotation notation="1,2,3,4,1+2,3+4,2+3,1+4" />
      </NotationContext.Provider>
    );
    // A chord without its own key shows the two single keys
    expect([...html.matchAll(/<kbd>([^<]+)<\/kbd>/g)].map(m => m[1])).toEqual(['N4', 'N5', 'N1', 'N2', 'N+', '6', 'Z', 'N4', 'N2']);
  });

  it('keeps modifiers and neutral separate from attack buttons', () => {
    const html = render('f,n,d,df+2 (CH) > ws+4 > qcb+2 > qcf+2 T!');
    expect(html.match(/class="direction"/g)).toHaveLength(4);
    for (const badge of ['ch', 'ws', 'qcb', 'qcf', 't!']) expect(html).toContain('>' + badge + '<');
  });

  it('mirrors directions for player two', () => {
    const html = renderToStaticMarkup(
      <NotationContext.Provider value={{ style: 'xbox', side: 'p2' }}>
        <MoveNotation notation="df+2" />
      </NotationContext.Provider>
    );
    expect(html).toContain('rotate(135 20 20)');
    expect(html).toContain('face xbox limb-2');
  });

  it('preserves one live highlight per server token in every tutorial', () => {
    for (const guide of CHARACTER_GUIDES) {
      for (const step of guide.tutorial) {
        const tokens = parseTekkenNotation(step.notation);
        const html = renderToStaticMarkup(
          <MoveNotation notation={tokens.map(t => t.raw).join(',')} matchedCount={tokens.length - 1} />
        );
        expect(html.match(/command current/g)).toHaveLength(1);
        expect(html.match(/command matched/g) ?? []).toHaveLength(tokens.length - 1);
      }
    }
  });

  it('renders dotted Wavu stance notation like SWA.1+2 and DPD.1 without dropping buttons', () => {
    const html = render('df+2 > 3,2 > 3,2~b > SWA.1+2 T! > DPD.1 > f,f,f+2', 'tekken');
    expect(html).toContain('>swa<');
    expect(html).toContain('>dpd<');
    expect(html).toContain('>t!<');
    const swaHtml = render('SWA.1+2', 'playstation');
    expect(swaHtml).toContain('>swa<');
    expect(swaHtml).toContain('face playstation limb-1');
    expect(swaHtml).toContain('face playstation limb-2');
    const dpdHtml = render('DPD.1', 'playstation');
    expect(dpdHtml).toContain('>dpd<');
    expect(dpdHtml).toContain('face playstation limb-1');
  });

  it('paints inline Tekken 8 buttons inside live coach commentary text', () => {
    const html = renderToStaticMarkup(
      <RichCoachText text="Aún no has tirado df+2 ni qcf+2; prueba d+4,2,1+2 en 3.6s." />
    );
    expect(html.match(/class="inline-move"/g)).toHaveLength(3);
    expect(html).toContain('3.6s.');
    expect(html).toContain('t8-cluster');
  });
});
