import { ensureShell, renderTimeline, appendTimeline, renderIframeFallback } from '../src/ui';
import type { TimelineEvent } from '../src/parse';

const historyUrl = 'https://demo.klassmatt.com.br/Historico.aspx?Id=1';
function event(overrides: Partial<TimelineEvent> = {}): TimelineEvent {
  return {
    dia: '05/10/2026', hora: '12:00', usuario: 'Teste', descricao: 'Descrição',
    descricaoHtml: '', stage: null, yellowComments: [], hasAttentionHighlight: false,
    attentionMatches: [], ...overrides
  };
}
function shell() {
  document.body.replaceChildren();
  const root = document.createElement('div');
  document.body.append(root);
  return ensureShell(root);
}

describe('timeline rendering', () => {
  it('opens snapshot links from outside the isolated iframe', () => {
    const refs = shell();
    renderIframeFallback(refs, { url: historyUrl,
      rawHtml: '<p><a href="https://example.com/product">Produto</a><a href="javascript:alert(1)">Perigoso</a></p>' });
    const links = Array.from(refs.bodyEl.querySelectorAll<HTMLAnchorElement>('a'));
    expect(links.some(link => link.href === historyUrl)).toBe(true);
    expect(links.some(link => link.href === 'https://example.com/product')).toBe(true);
    expect(links.every(link => link.target === '_blank' && link.rel.includes('noopener'))).toBe(true);
    const iframe = refs.bodyEl.querySelector<HTMLIFrameElement>('iframe')!;
    expect(iframe.getAttribute('sandbox')).toBe('');
    expect(iframe.srcdoc).not.toContain('<a ');
    expect(iframe.srcdoc).toContain('Produto');
  });
  it('renders the first event without a day under Sem data', () => {
    const refs = shell();
    renderTimeline(refs, { historyUrl, timeline: [event({ dia: '' })] });
    expect(refs.bodyEl.querySelectorAll('.km-sin-item')).toHaveLength(1);
    expect(refs.bodyEl.querySelector('.km-sin-day')?.textContent).toBe('Sem data');
    appendTimeline(refs, { historyUrl, timeline: [event({ dia: '' })] });
    expect(refs.bodyEl.querySelectorAll('.km-sin-group')).toHaveLength(1);
    expect(refs.bodyEl.querySelectorAll('.km-sin-item')).toHaveLength(2);
  });

  it.each([31, 60, 61])('preserves nodes and counts across batches of %i events', (totalCount) => {
    const refs = shell();
    const timeline = Array.from({ length: totalCount }, (_, i) => event({ dia: i < 31 ? '05/10/2026' : '04/10/2026' }));
    const onLoadMore = vi.fn();
    renderTimeline(refs, { historyUrl, timeline: timeline.slice(0, 30), loadedCount: 30, totalCount, onLoadMore });
    const first = refs.bodyEl.querySelector('.km-sin-item');
    for (let from = 30; from < totalCount; from += 30) {
      const loadedCount = Math.min(from + 30, totalCount);
      appendTimeline(refs, { historyUrl, timeline: timeline.slice(from, loadedCount), loadedCount, totalCount, onLoadMore });
      expect(refs.bodyEl.querySelectorAll('.km-sin-item')).toHaveLength(loadedCount);
      expect(refs.bodyEl.querySelector('.km-sin-item')).toBe(first);
    }
    expect(refs.bodyEl.querySelectorAll('.km-sin-group')).toHaveLength(totalCount > 31 ? 2 : 1);
    expect(refs.bodyEl.querySelector('[data-act="load-more"]')).toBeNull();
  });
  it('preserves literal markup in plain comments and descriptions', () => {
    const refs = shell();
    const text = 'Literal <b>texto</b> <item> &amp; <script>alert(1)</script>';
    renderTimeline(refs, { historyUrl, timeline: [event({ descricao: text, yellowComments: [text] })] });
    expect(refs.bodyEl.querySelector('.km-sin-note')?.textContent).toBe(text);
    expect(refs.bodyEl.querySelector('.km-sin-desc')?.textContent).toBe(text);
    expect(refs.bodyEl.querySelector('b, item, script')).toBeNull();
  });

  it('keeps safe links in plain comments while preserving markup and punctuation', () => {
    const refs = shell();
    const text = '<item> https://example.com/item. javascript:alert(1)';
    renderTimeline(refs, { historyUrl, timeline: [event({ yellowComments: [text] })] });
    const note = refs.bodyEl.querySelector('.km-sin-note');
    expect(note?.textContent).toBe(text);
    const links = note?.querySelectorAll('a');
    expect(links).toHaveLength(1);
    expect(links?.[0].href).toBe('https://example.com/item');
    expect(links?.[0].target).toBe('_blank');
    expect(links?.[0].rel).toContain('noopener');
  });

  it('continues sanitizing descriptions that contain real HTML', () => {
    const refs = shell();
    renderTimeline(refs, { historyUrl, timeline: [event({ descricaoHtml: '<b>Texto</b><img src="/pixel"><a href="javascript:alert(1)">js</a>' })] });
    expect(refs.bodyEl.querySelector('.km-sin-desc b')?.textContent).toBe('Texto');
    expect(refs.bodyEl.querySelector('img, a')).toBeNull();
  });
});

describe('shell recovery', () => {
  it('gives the SIN content back when a broken shell is rebuilt', () => {
    document.body.replaceChildren();
    const root = document.createElement('div');
    root.innerHTML = '<p id="sin-page">Conteúdo da SIN</p>';
    document.body.append(root);
    const refs = ensureShell(root);
    refs.bodyEl.remove();

    ensureShell(root);

    expect(root.querySelectorAll('.km-sin-layout')).toHaveLength(1);
    expect(root.querySelector('.km-sin-main #sin-page')?.textContent).toBe('Conteúdo da SIN');
  });
});
