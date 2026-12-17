import fs from 'node:fs';
import path from 'node:path';
import { NcmAssistApp, normalizeNcmCode, type NcmAssistOptions } from '../src/ncm-assist';

const fixturePath = path.resolve(process.cwd(), 'tests', 'fixtures', 'item-fiscal.html');
const ITEM_URL = 'https://demo.klassmatt.com.br/ITEM_Edita.aspx?IdItem=235095';
const STATE_KEY = 'km_ncm_fiscal_auto_v1';

function readFixture(): string {
  return fs.readFileSync(fixturePath, 'utf8');
}

async function flush(ms = 0): Promise<void> {
  await new Promise((resolve) => window.setTimeout(resolve, ms));
  await Promise.resolve();
}

function getNcmInput(): HTMLInputElement {
  return document.querySelector<HTMLInputElement>('#txtNCMTIPI')!;
}

function getDescription(): HTMLTextAreaElement {
  return document.querySelector<HTMLTextAreaElement>('#txtDescricaNCM')!;
}

function typeNcm(value: string, event: 'input' | 'change' | 'focusout' = 'input'): void {
  const input = getNcmInput();
  input.value = value;
  input.dispatchEvent(new Event(event, { bubbles: true }));
}

function spyFiscalClick(): ReturnType<typeof vi.spyOn> {
  const link = document.querySelector<HTMLAnchorElement>('#lbutSelMenu')!;
  return vi.spyOn(link, 'click').mockImplementation(() => {});
}

function readState(): { ncm: string; scope: string } | null {
  const raw = sessionStorage.getItem(STATE_KEY);
  return raw ? JSON.parse(raw) as { ncm: string; scope: string } : null;
}

function replaceUpdatePanel(description: string): HTMLTextAreaElement {
  const panel = document.querySelector('#UpdatePanel1')!;
  panel.innerHTML = `
    <div class="kl-view">
      <div id="tab-menu">
        <a id="lbutSelMenu" class="AtalhoSequencial" href="javascript:__doPostBack('ctl00$Body$ucTabs$dlTab$ctl03$lbutSelMenu','')">Fiscal<label class="scL altButton">4</label></a>
      </div>
      <table>
        <tbody>
          <tr><td>Classificação:</td><td><textarea id="txtDescricaNCM" name="ctl00$Body$ucTabs$tabFiscal$txtDescricaNCM" readonly></textarea></td></tr>
        </tbody>
      </table>
      <input id="txtNumero" type="text" value="235095" readonly>
    </div>
  `;
  const textarea = panel.querySelector<HTMLTextAreaElement>('#txtDescricaNCM')!;
  textarea.value = description;
  return textarea;
}

describe('NcmAssistApp', () => {
  const apps: NcmAssistApp[] = [];

  function mount(options: Partial<NcmAssistOptions> = {}): NcmAssistApp {
    const app = new NcmAssistApp({
      hookAspNet: false,
      inputIdleDelayMs: 20,
      syncDelayMs: 10,
      ...options
    });
    apps.push(app);
    app.init();
    return app;
  }

  beforeEach(() => {
    document.documentElement.innerHTML = readFixture();
    sessionStorage.clear();
    window.history.replaceState({}, '', ITEM_URL);
  });

  afterEach(() => {
    apps.splice(0).forEach(app => app.destroy());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('normalizes formatted NCM codes to eight digits', () => {
    expect(normalizeNcmCode('7318.22.00')).toBe('73182200');
    expect(normalizeNcmCode(' 73 18 22 00 ')).toBe('73182200');
    expect(normalizeNcmCode('abc')).toBe('');
  });

  describe('automatic Fiscal tab click', () => {
    it('clicks the Fiscal tab once after the NCM finishes typing', async () => {
      const click = spyFiscalClick();
      mount();

      typeNcm('73182200');
      await flush(5);
      expect(click).not.toHaveBeenCalled();

      await flush(40);
      expect(click).toHaveBeenCalledTimes(1);
      expect(readState()).toMatchObject({ ncm: '73182200' });
      expect(readState()?.scope).toContain('235095');

      typeNcm('73182200', 'change');
      typeNcm('73182200', 'focusout');
      await flush(40);
      expect(click).toHaveBeenCalledTimes(1);
    });

    it('waits for the idle delay while the user is still typing', async () => {
      const click = spyFiscalClick();
      mount();

      typeNcm('7318');
      await flush(5);
      typeNcm('73182200');
      await flush(40);
      expect(click).toHaveBeenCalledTimes(1);
    });

    it('clicks immediately on change or blur with a complete formatted code', () => {
      const click = spyFiscalClick();
      mount();

      typeNcm('7318.22.00', 'change');
      expect(click).toHaveBeenCalledTimes(1);
      expect(getNcmInput().value).toBe('7318.22.00');

      typeNcm('7318.22.00', 'focusout');
      expect(click).toHaveBeenCalledTimes(1);
    });

    it.each(['', '7318220', '731822000', '7318220A', 'abc'])(
      'does not click for incomplete or invalid value %j',
      async (value) => {
        const click = spyFiscalClick();
        mount();

        typeNcm(value, 'change');
        typeNcm(value, 'input');
        await flush(50);
        expect(click).not.toHaveBeenCalled();
        expect(readState()).toBeNull();
      }
    );

    it('does not click again for the same NCM after a simulated postback reload', async () => {
      const firstClick = spyFiscalClick();
      mount();
      typeNcm('73182200', 'change');
      expect(firstClick).toHaveBeenCalledTimes(1);

      document.documentElement.innerHTML = readFixture();
      const secondClick = spyFiscalClick();
      mount();
      typeNcm('73182200', 'input');
      typeNcm('73182200', 'change');
      await flush(50);
      expect(secondClick).not.toHaveBeenCalled();
      expect(readState()).toMatchObject({ ncm: '73182200' });
    });

    it('clicks once for each new NCM change', () => {
      const click = spyFiscalClick();
      mount();

      typeNcm('73182200', 'change');
      typeNcm('73181500', 'change');
      typeNcm('73181500', 'focusout');
      expect(click).toHaveBeenCalledTimes(2);
      expect(readState()?.ncm).toBe('73181500');
    });

    it('tracks the last processed NCM separately per item', () => {
      const click = spyFiscalClick();
      mount();
      typeNcm('73182200', 'change');
      expect(click).toHaveBeenCalledTimes(1);

      window.history.replaceState({}, '', 'https://demo.klassmatt.com.br/ITEM_Edita.aspx?IdItem=999999');
      document.querySelector<HTMLInputElement>('#txtNumero')!.value = '999999';
      typeNcm('73182200', 'change');

      expect(click).toHaveBeenCalledTimes(2);
      expect(readState()?.scope).toContain('999999');
    });

    it('does not click automatically when the page loads with a pre-filled NCM', async () => {
      getNcmInput().value = '73182200';
      const click = spyFiscalClick();
      mount();
      await flush(50);
      expect(click).not.toHaveBeenCalled();

      typeNcm('73182200', 'focusout');
      expect(click).toHaveBeenCalledTimes(1);
    });

    it('retries a pending click when the Fiscal tab appears later', async () => {
      const menu = document.querySelector('#tab-menu')!;
      const link = document.querySelector<HTMLAnchorElement>('#lbutSelMenu')!;
      const click = vi.spyOn(link, 'click').mockImplementation(() => {});
      link.remove();

      mount();
      typeNcm('73182200', 'change');
      await flush(30);
      expect(click).not.toHaveBeenCalled();
      expect(readState()).toBeNull();

      menu.appendChild(link);
      await flush(40);
      expect(click).toHaveBeenCalledTimes(1);
      expect(readState()?.ncm).toBe('73182200');
    });

    it('keeps the in-memory guard when sessionStorage is blocked', () => {
      vi.spyOn(sessionStorage, 'getItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
      vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
      const click = spyFiscalClick();
      mount();

      typeNcm('73182200', 'change');
      typeNcm('73182200', 'focusout');
      typeNcm('73182200', 'change');
      expect(click).toHaveBeenCalledTimes(1);
    });

    it('removes listeners and pending timers on destroy', async () => {
      const click = spyFiscalClick();
      const app = mount();
      typeNcm('73182200');
      app.destroy();
      await flush(50);

      typeNcm('73182200', 'change');
      await flush(20);
      expect(click).not.toHaveBeenCalled();
    });
  });

  describe('hierarchical NCM description view', () => {
    const description = 'PARAFUSOS, PINOS OU PERNOS... DE FERRO FUNDIDO, FERRO OU AÇO. - ARTIGOS NÃO ROSCADOS: - -- OUTRAS ARRUELAS (ANILHAS)';

    it('renders the tree before the original textarea without changing its DOM or value', () => {
      const textarea = getDescription();
      textarea.value = description;
      const originalMarkup = textarea.outerHTML;
      const originalName = textarea.name;
      const app = mount();

      const host = document.querySelector<HTMLElement>('[data-km-ncm-root="1"]')!;
      expect(host).not.toBeNull();
      expect(host.previousElementSibling).toBe(null);
      expect(host.nextElementSibling).toBe(textarea);
      expect(textarea.previousElementSibling).toBe(host);

      expect(textarea.isConnected).toBe(true);
      expect(textarea.value).toBe(description);
      expect(textarea.outerHTML).toBe(originalMarkup);
      expect(textarea.name).toBe(originalName);
      expect(new FormData(document.querySelector<HTMLFormElement>('#aspnetForm')!).get(originalName)).toBe(description);

      const nodes = Array.from(host.querySelectorAll<HTMLElement>('.km-ncm-node'));
      expect(nodes).toHaveLength(3);
      expect(nodes.map(node => node.dataset.level)).toEqual(['0', '1', '2']);
      expect(Array.from(host.querySelectorAll('.km-ncm-badge')).map(el => el.textContent))
        .toEqual(['Posição', 'Subnível 1', 'Subnível 2']);
      expect(Array.from(host.querySelectorAll('.km-ncm-connector')).map(el => el.textContent))
        .toEqual(['└─', '└─']);

      const rootNode = host.querySelector<HTMLElement>('.km-ncm-tree > .km-ncm-node')!;
      expect(rootNode.querySelector('.km-ncm-row .km-ncm-text')?.textContent)
        .toBe('PARAFUSOS, PINOS OU PERNOS... DE FERRO FUNDIDO, FERRO OU AÇO.');
      const level1 = rootNode.querySelector<HTMLElement>('.km-ncm-children > .km-ncm-node')!;
      expect(level1.querySelector('.km-ncm-row .km-ncm-text')?.textContent).toBe('ARTIGOS NÃO ROSCADOS:');
      const level2 = level1.querySelector<HTMLElement>('.km-ncm-children > .km-ncm-node')!;
      expect(level2.querySelector('.km-ncm-row .km-ncm-text')?.textContent).toBe('OUTRAS ARRUELAS (ANILHAS)');

      expect(document.querySelector('#km-ncm-assist-style')?.textContent)
        .toContain('.km-ncm-card[data-km-ncm-root="1"]:not(.km-ncm-show-original) + textarea');
      app.destroy();
      expect(document.querySelector('[data-km-ncm-root="1"]')).toBeNull();
      expect(textarea.isConnected).toBe(true);
      expect(textarea.outerHTML).toBe(originalMarkup);
    });

    it('toggles between the tree and the original text with a small button', () => {
      const textarea = getDescription();
      textarea.value = description;
      const originalMarkup = textarea.outerHTML;
      mount();

      const host = document.querySelector<HTMLElement>('[data-km-ncm-root="1"]')!;
      const button = host.querySelector<HTMLButtonElement>('.km-ncm-toggle-btn')!;
      expect(button.type).toBe('button');
      expect(button.textContent).toBe('Ver texto original');
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(host.classList.contains('km-ncm-show-original')).toBe(false);

      button.click();
      expect(host.classList.contains('km-ncm-show-original')).toBe(true);
      expect(button.textContent).toBe('Ver árvore');
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(textarea.outerHTML).toBe(originalMarkup);
      expect(textarea.value).toBe(description);

      button.click();
      expect(host.classList.contains('km-ncm-show-original')).toBe(false);
      expect(button.textContent).toBe('Ver texto original');
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(textarea.value).toBe(description);
    });

    it('re-renders when an UpdatePanel replacement brings a new textarea', async () => {
      getDescription().value = description;
      mount();
      expect(document.querySelector('[data-km-ncm-root="1"]')).not.toBeNull();

      const newDescription = 'MÁQUINAS E APARELHOS. - PARTES: -- DE MOTORES: --- DE ÊMBOLOS';
      const newTextarea = replaceUpdatePanel(newDescription);
      await flush(50);

      const hosts = document.querySelectorAll<HTMLElement>('[data-km-ncm-root="1"]');
      expect(hosts).toHaveLength(1);
      expect(hosts[0].nextElementSibling).toBe(newTextarea);
      expect(newTextarea.previousElementSibling).toBe(hosts[0]);
      expect(Array.from(hosts[0].querySelectorAll('.km-ncm-node')).map(node => (node as HTMLElement).dataset.level))
        .toEqual(['0', '1', '2', '3']);
      expect(hosts[0].querySelector('.km-ncm-node[data-level="3"] .km-ncm-text')?.textContent).toBe('DE ÊMBOLOS');
      expect(newTextarea.value).toBe(newDescription);
    });

    it('re-renders same textarea value changes after an ASP.NET endRequest notification', async () => {
      vi.useFakeTimers();
      try {
        let endRequest: (() => void) | null = null;
        const manager = {
          add_endRequest: vi.fn((callback: () => void) => { endRequest = callback; }),
          remove_endRequest: vi.fn()
        };
        vi.stubGlobal('unsafeWindow', {
          Sys: { WebForms: { PageRequestManager: { getInstance: () => manager } } }
        });

        const textarea = getDescription();
        textarea.value = description;
        const app = new NcmAssistApp({ syncDelayMs: 10 });
        apps.push(app);
        app.init();
        expect(document.querySelector('.km-ncm-text')?.textContent).toContain('PARAFUSOS');
        await vi.advanceTimersByTimeAsync(250);
        expect(typeof endRequest).toBe('function');

        textarea.value = 'PRODUTOS DIVERSOS. - NOVO SUBNÍVEL: -- OUTRA DESCRIÇÃO';
        (endRequest as (() => void) | null)?.();
        await vi.advanceTimersByTimeAsync(20);

        expect(textarea.value).toBe('PRODUTOS DIVERSOS. - NOVO SUBNÍVEL: -- OUTRA DESCRIÇÃO');
        expect(document.querySelectorAll('[data-km-ncm-root="1"]')).toHaveLength(1);
        expect(document.querySelector('.km-ncm-node[data-level="0"] .km-ncm-text')?.textContent).toBe('PRODUTOS DIVERSOS.');
        expect(document.querySelector('.km-ncm-node[data-level="2"] .km-ncm-text')?.textContent).toBe('OUTRA DESCRIÇÃO');
      } finally {
        apps.splice(0).forEach(app => app.destroy());
        vi.useRealTimers();
      }
    });

    it('waits until the field is visible with text and renders once it appears', async () => {
      const textarea = getDescription();
      textarea.style.display = 'none';
      textarea.value = description;
      mount();
      await flush(30);
      expect(document.querySelector('[data-km-ncm-root="1"]')).toBeNull();

      textarea.style.display = '';
      await flush(50);
      expect(document.querySelector('[data-km-ncm-root="1"]')).not.toBeNull();
    });

    it('renders when an empty textarea receives text after load', async () => {
      const textarea = getDescription();
      mount();
      expect(document.querySelector('[data-km-ncm-root="1"]')).toBeNull();

      textarea.value = description;
      document.querySelector('#tab-menu')!.appendChild(document.createElement('span'));
      await flush(50);
      expect(document.querySelectorAll('[data-km-ncm-root="1"]')).toHaveLength(1);
    });

    it('removes the card when the description becomes empty or the textarea disappears', async () => {
      const textarea = getDescription();
      textarea.value = description;
      mount();
      expect(document.querySelector('[data-km-ncm-root="1"]')).not.toBeNull();

      textarea.value = '';
      document.querySelector('#tab-menu')!.appendChild(document.createElement('span'));
      await flush(50);
      expect(document.querySelector('[data-km-ncm-root="1"]')).toBeNull();
      expect(textarea.isConnected).toBe(true);

      textarea.value = description;
      document.querySelector('#tab-menu')!.appendChild(document.createElement('span'));
      await flush(50);
      expect(document.querySelector('[data-km-ncm-root="1"]')).not.toBeNull();

      textarea.remove();
      await flush(50);
      expect(document.querySelector('[data-km-ncm-root="1"]')).toBeNull();
    });

    it('does not duplicate the card on repeated mutations', async () => {
      getDescription().value = description;
      mount();
      const menu = document.querySelector('#tab-menu')!;
      menu.appendChild(document.createElement('span'));
      menu.appendChild(document.createElement('span'));
      menu.setAttribute('data-test', '1');
      await flush(50);
      expect(document.querySelectorAll('[data-km-ncm-root="1"]')).toHaveLength(1);
    });

    it('shows the whole text safely inside the card when there are no markers', () => {
      const raw = 'PRODUTOS DIVERSOS <img src=x onerror="window.__kmXss=1"> SEM MARCADORES';
      const textarea = getDescription();
      textarea.value = raw;
      mount();

      const host = document.querySelector<HTMLElement>('[data-km-ncm-root="1"]')!;
      expect(host.querySelectorAll('.km-ncm-node')).toHaveLength(0);
      expect(host.querySelector('.km-ncm-plain')?.textContent).toBe(raw);
      expect(host.querySelector('img')).toBeNull();
      expect((window as Window & { __kmXss?: number }).__kmXss).toBeUndefined();
      expect(document.querySelector('#km-ncm-assist-style')?.textContent).toContain('overflow-wrap: anywhere');
    });

    it('escapes tree text as text instead of injecting markup', () => {
      getDescription().value = 'PRODUTOS <b>DIVERSOS</b>. - <img src=x onerror="window.__kmXss=1"> SUB: -- OUTRO';
      mount();

      const host = document.querySelector<HTMLElement>('[data-km-ncm-root="1"]')!;
      expect(host.querySelector('b')).toBeNull();
      expect(host.querySelector('img')).toBeNull();
      expect(host.textContent).toContain('<b>DIVERSOS</b>');
      expect((window as Window & { __kmXss?: number }).__kmXss).toBeUndefined();
    });

    it('finds the classification textarea by its label when the usual id is absent', () => {
      const textarea = getDescription();
      textarea.id = 'outroCampo';
      textarea.name = 'outroNome';
      textarea.value = description;
      mount();

      const host = document.querySelector<HTMLElement>('[data-km-ncm-root="1"]')!;
      expect(host).not.toBeNull();
      expect(host.nextElementSibling).toBe(textarea);
      expect(textarea.previousElementSibling).toBe(host);
      expect(host.querySelectorAll('.km-ncm-node')).toHaveLength(3);
    });
  });
});
