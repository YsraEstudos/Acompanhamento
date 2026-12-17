import { extractHistoryUrlFromHref, extractUrlFromJsFunction } from '../src/url';

const PAGE = 'https://demo.klassmatt.com.br/ITEM_Edita.aspx?IdItem=1&k=page-token';

describe('native link parsing hardening', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', PAGE);
  });

  it('ignores popup helpers that do not open an ASP.NET page', () => {
    expect(extractUrlFromJsFunction("openDialog('https://attacker.example/payload.js')", ['OpenWindowsWHR'])).toBeNull();
    expect(extractUrlFromJsFunction("openImage('foto.png')", ['OpenWindowsWHR'])).toBeNull();
  });

  it('still accepts an unknown popup helper that opens an ASP.NET page', () => {
    expect(extractUrlFromJsFunction("openHistory('Historico.aspx?Id=1')", ['OpenWindowsWHR']))
      .toBe('https://demo.klassmatt.com.br/Historico.aspx?Id=1');
  });

  it('keeps the native query encoding when it adds the page token', () => {
    const href = "javascript:{OpenWindowsWHR('Historico.aspx?source=SIN&Id=1&Nome=a%20b&SomenteLeitura=1')}";

    expect(extractHistoryUrlFromHref(href))
      .toBe('https://demo.klassmatt.com.br/Historico.aspx?source=SIN&Id=1&Nome=a%20b&SomenteLeitura=1&k=page-token');
  });
});
