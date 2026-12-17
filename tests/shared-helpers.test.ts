import { splitTrailingChars } from '../src/text';
import { isAbortError } from '../src/http-errors';
import { getSearchParamInsensitive } from '../src/url-params';
import { isHiddenElement, injectStyleOnce } from '../src/dom';
import { getSafeHistoryUrl } from '../src/history-identity';

describe('shared contracts', () => {
  it('recognizes structural cancellation without confusing timeout', () => {
    expect(isAbortError({ name: 'AbortError' })).toBe(true);
    expect(isAbortError({ name: 'TimeoutError' })).toBe(false);
    expect(isAbortError(null)).toBe(false);
  });
  it('normalizes the first query parameter case-insensitively', () => {
    const url = new URL('https://example.com/?ID=%20one%20&id=two&EMPTY=');
    expect(getSearchParamInsensitive(url, 'id')).toBe('one');
    expect(getSearchParamInsensitive(url, 'empty')).toBeNull();
    expect(getSearchParamInsensitive(url, 'missing')).toBeNull();
  });
  it('checks inline visibility without requiring attachment', () => {
    const element = document.createElement('div');
    expect(isHiddenElement(element)).toBe(false);
    element.style.display = 'none';
    expect(isHiddenElement(element)).toBe(true);
    element.style.display = '';
    element.style.visibility = 'hidden';
    expect(isHiddenElement(element)).toBe(true);
  });
  it('skips elements hidden by a stylesheet rule or by a hidden ancestor', () => {
    const style = document.createElement('style');
    style.textContent = '.css-hidden { display: none; }';
    document.head.append(style);
    const wrapper = document.createElement('div');
    const child = document.createElement('span');
    wrapper.append(child);
    document.body.append(wrapper);
    try {
      expect(isHiddenElement(child)).toBe(false);
      wrapper.classList.add('css-hidden');
      expect(isHiddenElement(child)).toBe(true);
      wrapper.classList.remove('css-hidden');
      wrapper.hidden = true;
      expect(isHiddenElement(child)).toBe(true);
    } finally {
      wrapper.remove();
      style.remove();
    }
  });
  it('injects the same stylesheet once', () => {
    injectStyleOnce('shared-style-test', '.test { color: red; }');
    injectStyleOnce('shared-style-test', '.test { color: blue; }');
    expect(document.querySelectorAll('#shared-style-test')).toHaveLength(1);
    expect(document.querySelector('#shared-style-test')?.textContent).toContain('red');
    document.querySelector('#shared-style-test')?.remove();
  });
  it('revalidates the history URL at the consumer boundary', () => {
    expect(getSafeHistoryUrl('/Historico.aspx?Id=1')).toContain('/Historico.aspx?Id=1');
    expect(getSafeHistoryUrl('https://attacker.example/Historico.aspx?Id=1')).toBeNull();
    expect(getSafeHistoryUrl('/ITEM_Edita.aspx?Id=1')).toBeNull();
  });
});

describe('splitTrailingChars', () => {
  it.each([
    ['https://a.test/x.,;', '.,;', ['https://a.test/x', '.,;']],
    ['ANA**', '*', ['ANA', '**']],
    ['abc', '*', ['abc', '']],
    ['***', '*', ['', '***']],
    ['', '*', ['', '']]
  ])('splits %s', (value, chars, expected) => {
    expect(splitTrailingChars(value, chars)).toEqual(expected);
  });
});
