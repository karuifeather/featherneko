import bodies from './mal-bodies.fixture.json';
import { malHtmlToBBCode } from '../normalize';
import { parseBBCode } from '../parse-bbcode';

/** Real post bodies from MAL topic 147586 (Dragon Ball Episode 1 Discussion). */
const dump = (n: any): string =>
  n.type === 'text' ? n.text : n.type === 'link' ? `${dump({ children: n.children })}` : (n.children ?? []).map(dump).join('|');

describe('real MAL forum bodies', () => {
  it('never leaks HTML comment markers or tags', () => {
    for (const b of bodies as string[]) {
      const text = dump(parseBBCode(malHtmlToBBCode(b)));
      expect(text).not.toMatch(/!--|&lt;|<\/?(div|strong|span|br)/i);
    }
  });
  it('turns the quotetext div into a quote with its author', () => {
    const ast = parseBBCode(malHtmlToBBCode((bodies as string[])[0]));
    const quote = ast.children.find((c: any) => c.type === 'quote') as any;
    expect(quote?.attribution).toBe('zombie_sama');
    expect(dump(quote)).toContain('how funny Goku is');
    expect(dump(ast)).toContain('SAME!!');
  });
  it('keeps the "Sent with Mal Updater" link text', () => {
    const text = dump(parseBBCode(malHtmlToBBCode((bodies as string[])[1])));
    expect(text).toContain('Mal Updater');
  });
  it('trims the stray leading space on lines', () => {
    expect(dump(parseBBCode(' hello\n world'))).toBe('hello||world');
  });
  it('leaves ordinary divs alone and supports nested quotes', () => {
    const out = malHtmlToBBCode(
      '<div class="quotetext"><strong>a said:</strong><br>x<div class="quotetext"><strong>b said:</strong><br>y</div></div>z'
    );
    expect(out).toBe('[quote=a]x[quote=b]y[/quote][/quote]z');
  });
});
