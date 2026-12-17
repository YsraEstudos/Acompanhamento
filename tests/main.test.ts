import fs from 'node:fs';
import path from 'node:path';

const fixturesDir = path.resolve(process.cwd(), 'tests', 'fixtures');

function readFixture(name: string): string {
  return fs.readFileSync(path.join(fixturesDir, name), 'utf8');
}

function buildHistoryResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' }
  });
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
}

describe('main bootstrap', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    localStorage.clear();
    document.body.innerHTML = '<div id="boot-placeholder"></div>';
    window.history.replaceState({}, '', 'https://demo.klassmatt.com.br/ITEM_Edita.aspx?IdItem=665709&IdSIN=486905');
  });

  afterEach(() => {
    window.dispatchEvent(new Event('pagehide'));
  });

  it('does not tear down the panel controls on beforeunload', async () => {
    document.body.innerHTML = readFixture('item.html');
    await import('../src/main');
    await flush();

    window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

    expect(document.querySelector('.km-sin-inline-toggle')).not.toBeNull();
  });

  it('restarts both apps after a persisted pageshow without duplicate controls', async () => {
    document.body.innerHTML = readFixture('item-classificacoes.html');
    await import('../src/main');
    await flush();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(document.querySelector('[data-km-unspsc-quick="1"]')).toBeNull();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await flush();
    expect(document.querySelectorAll('[data-km-unspsc-quick="1"]')).toHaveLength(1);
  });

  it('boots UNSPSC from its own controls without SIN layout hints', async () => {
    document.body.innerHTML = '<div><input id="txtUNSPSC" readonly value="40141607"><input id="ibutUNSPSC" type="button"></div>';
    await import('../src/main');
    await flush();
    expect(document.querySelector('[data-km-unspsc-quick="1"]')).not.toBeNull();
    expect(document.querySelector('.km-sin-layout')).toBeNull();
  });

  it('retries bootstrap when the Klassmatt item context appears after startup', async () => {
    const fetchMock = vi.fn(async () => buildHistoryResponse(readFixture('hist-strict.html')));
    vi.stubGlobal('fetch', fetchMock);

    localStorage.setItem('km_sin_sidebar_settings_v2', JSON.stringify({ alwaysOpen: true, timelineMode: 'yellow-only' }));

    await import('../src/main');

    expect(document.querySelector('.km-sin-layout')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(0);

    document.body.innerHTML = readFixture('item.html');
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    expect(document.querySelector('.km-sin-layout')).not.toBeNull();
    expect(document.querySelector('.km-sin-title')?.textContent).toBe('KM Acompanhamento');
  });

  it('keeps waiting for the SIN context after the old 15 second window', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => buildHistoryResponse(readFixture('hist-strict.html')));
      vi.stubGlobal('fetch', fetchMock);
      localStorage.setItem('km_sin_sidebar_settings_v2', JSON.stringify({ alwaysOpen: true, timelineMode: 'yellow-only' }));

      await import('../src/main');
      await vi.advanceTimersByTimeAsync(20000);
      expect(fetchMock).not.toHaveBeenCalled();

      document.body.innerHTML = readFixture('item.html');
      await vi.advanceTimersByTimeAsync(1000);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(document.querySelector('.km-sin-layout')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('boots the UNSPSC quick field on the classifications tab without opening the SIN panel', async () => {
    document.body.innerHTML = readFixture('item-classificacoes.html');

    await import('../src/main');
    await flush();

    expect(document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')?.value).toBe('40141607');
    expect(document.querySelector('.km-sin-layout')).toBeNull();
  });

  it('does not boot the quick field when Klassmatt already renders txtCodUNSPSC', async () => {
    document.body.innerHTML = readFixture('item-classificacoes.html');
    const nativeCode = document.createElement('input');
    nativeCode.id = 'txtCodUNSPSC';
    nativeCode.name = 'ctl00$Body$ucTabs$tabCategoriasMulti$txtCodUNSPSC';
    document.querySelector('#unspsc-cell')?.prepend(nativeCode);

    await import('../src/main');
    await flush();

    expect(document.querySelector('#txtCodUNSPSC')).not.toBeNull();
    expect(document.querySelector('[data-km-unspsc-quick="1"]')).toBeNull();
  });

  it('boots the NCM assist on the fiscal tab without opening the SIN panel', async () => {
    sessionStorage.clear();
    window.history.replaceState({}, '', 'https://demo.klassmatt.com.br/ITEM_Edita.aspx?IdItem=235095');
    document.body.innerHTML = readFixture('item-fiscal.html');
    const description = 'PARAFUSOS, PINOS OU PERNOS. - ARTIGOS NÃO ROSCADOS: -- OUTRAS ARRUELAS (ANILHAS)';
    const textarea = document.querySelector<HTMLTextAreaElement>('#txtDescricaNCM')!;
    textarea.value = description;

    await import('../src/main');
    await flush();

    expect(document.querySelectorAll('[data-km-ncm-root="1"]')).toHaveLength(1);
    expect(document.querySelectorAll('.km-ncm-node')).toHaveLength(3);
    expect(textarea.value).toBe(description);
    expect(document.querySelector('.km-sin-layout')).toBeNull();

    window.dispatchEvent(new Event('pagehide'));
    expect(document.querySelector('[data-km-ncm-root="1"]')).toBeNull();
    expect(textarea.outerHTML).not.toContain('display');
  });

  it('restarts the NCM assist after a persisted pageshow without duplicate cards', async () => {
    sessionStorage.clear();
    window.history.replaceState({}, '', 'https://demo.klassmatt.com.br/ITEM_Edita.aspx?IdItem=235095');
    document.body.innerHTML = readFixture('item-fiscal.html');
    document.querySelector<HTMLTextAreaElement>('#txtDescricaNCM')!.value = 'MÓVEIS. - OUTROS MÓVEIS DE MADEIRA';

    await import('../src/main');
    await flush();
    expect(document.querySelectorAll('[data-km-ncm-root="1"]')).toHaveLength(1);

    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(document.querySelector('[data-km-ncm-root="1"]')).toBeNull();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await flush();

    expect(document.querySelectorAll('[data-km-ncm-root="1"]')).toHaveLength(1);
    expect(document.querySelector('.km-ncm-node[data-level="1"] .km-ncm-text')?.textContent)
      .toBe('OUTROS MÓVEIS DE MADEIRA');
  });

  it('keeps the menu and panel usable when storage rejects preference writes', async () => {
    document.body.innerHTML = readFixture('item.html');
    vi.stubGlobal('fetch', vi.fn(async () => buildHistoryResponse(readFixture('hist-strict.html'))));
    let nextMenuId = 0;
    const registerMenu = vi.fn((_caption: string, _callback: () => void) => ++nextMenuId);
    vi.stubGlobal('GM_registerMenuCommand', registerMenu);
    vi.stubGlobal('GM_unregisterMenuCommand', vi.fn());
    await import('../src/main');
    await flush();
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    try {
      expect(document.querySelector('.km-sin-layout')).toBeNull();
      registerMenu.mock.calls.at(-1)![1]();
      await flush();
      expect(registerMenu.mock.calls.at(-1)![0]).toBe('Desativar acompanhamento sempre visível');
      expect(document.querySelector('.km-sin-layout')).not.toBeNull();
      expect(document.querySelector<HTMLElement>('.km-sin-aside')?.hidden).toBe(false);
      document.querySelector<HTMLButtonElement>('[data-role="mode"]')!.click();
      expect(document.querySelector<HTMLElement>('[data-role="mode"]')?.dataset.mode).toBe('all');
      registerMenu.mock.calls.at(-1)![1]();
      await flush();
      expect(registerMenu.mock.calls.at(-1)![0]).toBe('Ativar acompanhamento sempre visível');
      expect(document.querySelector<HTMLElement>('.km-sin-aside')?.hidden).toBe(true);
      expect(localStorage.getItem('km_sin_sidebar_settings_v2')).toBeNull();
    } finally {
      write.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
