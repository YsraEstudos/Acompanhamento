import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeUnspscCode,
  UnspscQuickFillApp
} from '../src/unspsc-quick-fill';

const fixturePath = path.resolve(process.cwd(), 'tests', 'fixtures', 'item-classificacoes.html');

function readFixture(): string {
  return fs.readFileSync(fixturePath, 'utf8');
}

function pendingRecord(stage: string, overrides: Record<string, unknown> = {}) {
  return { code: '27112104', stage,
    itemScope: `${window.location.origin}${window.location.pathname.toLowerCase()}|665709`,
    createdAt: Date.now(), updatedAt: Date.now(), ...overrides };
}

function markSelectedModal(modal: HTMLElement, code = '27112104'): void {
  modal.querySelector<HTMLInputElement>('#txtCodigoUnspsc')!.value = code;
  modal.querySelector('#divUNSPSC')!.innerHTML = `<table id="dgUNSPSC"><tbody><tr><td><input type="checkbox" checked name="ctl00$Body$dgUNSPSC$ckSelUNSPSC"></td><td><a id="lbCodigo">${code}</a></td></tr></tbody></table>`;
}

function buildModal(
  resultCode = '27112104',
  description = 'Drill bits',
  modalId = 'tableUNSPSC'
): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.id = 'unspsc-modal-host';
  wrapper.innerHTML = `
    <table id="${modalId}">
      <tbody>
        <tr>
          <td>
            <input type="button" name="ctl00$Body$ucTabs$SelecionaUNSPSC1$butPesquisar" id="butPesquisar" value="Pesquisar">
            <input name="ctl00$Body$ucTabs$SelecionaUNSPSC1$txtCodigoUnspsc" id="txtCodigoUnspsc">
          </td>
        </tr>
        <tr>
          <td><div id="divUNSPSC"></div></td>
        </tr>
        <tr>
          <td>
            <input type="button" name="ctl00$Body$ucTabs$SelecionaUNSPSC1$butFechar" id="butFechar" value="Selecionar">
            <input type="button" name="ctl00$Body$ucTabs$SelecionaUNSPSC1$butCancelar" id="butCancelar" value="Cancelar">
          </td>
        </tr>
      </tbody>
    </table>
  `;

  const search = wrapper.querySelector<HTMLInputElement>('#butPesquisar')!;
  search.addEventListener('click', () => {
    window.setTimeout(() => {
      const current = wrapper.querySelector<HTMLElement>('#divUNSPSC');
      const replacement = document.createElement('div');
      replacement.id = 'divUNSPSC';
      const requestedCode = wrapper.querySelector<HTMLInputElement>('#txtCodigoUnspsc')?.value;
      replacement.innerHTML = requestedCode === resultCode
        ? `<table id="dgUNSPSC"><tbody><tr><td><input type="button" name="ctl00$Body$ucTabs$SelecionaUNSPSC1$dgUNSPSC$ctl02$ckSelUNSPSC"></td><td><a id="lbCodigo">${resultCode}</a></td><td><a id="txtDescricao">${description}</a></td></tr></tbody></table>`
        : '<table id="dgUNSPSC"><tbody><tr><td>Nenhum resultado</td></tr></tbody></table>';
      current?.replaceWith(replacement);

      const select = replacement.querySelector<HTMLInputElement>('input[name$="$ckSelUNSPSC"]');
      select?.addEventListener('click', () => {
        window.setTimeout(() => {
          replacement.dataset.selectedCode = resultCode;
          replacement.replaceWith(replacement.cloneNode(true));
        }, 0);
      });
    }, 0);
  });

  const close = wrapper.querySelector<HTMLInputElement>('#butFechar')!;
  close.addEventListener('click', () => {
    window.setTimeout(() => {
      const code = resultCode;
      document.querySelector<HTMLInputElement>('#txtUNSPSC')!.value = `${code}. ${description}`;
      document.querySelector<HTMLInputElement>('#txtUNSPSCSegmento')!.value = `${code.slice(0, 2)}000000. Segment`;
      document.querySelector<HTMLInputElement>('#txtUNSPSCFamilia')!.value = `${code.slice(0, 4)}0000. Family`;
      document.querySelector<HTMLInputElement>('#txtUNSPSCClasse')!.value = `${code.slice(0, 6)}00. Class`;
      document.querySelector<HTMLInputElement>('#txtUNSPSCMercadoria')!.value = `${code}. ${description}`;
      wrapper.remove();
    }, 0);
  });

  wrapper.querySelector<HTMLInputElement>('#butCancelar')?.addEventListener('click', () => {
    window.setTimeout(() => wrapper.remove(), 0);
  });

  return wrapper;
}

async function flush(ms = 0): Promise<void> {
  await new Promise((resolve) => window.setTimeout(resolve, ms));
  await Promise.resolve();
}

async function waitForStatus(message: string): Promise<void> {
  const deadline = Date.now() + 1500;
  while (!document.querySelector('[data-role="unspsc-status"]')?.textContent?.includes(message)
    && Date.now() < deadline) {
    await flush(10);
  }
  expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain(message);
}

function installModalOnLookup(resultCode = '27112104'): HTMLInputElement {
  const lookup = document.querySelector<HTMLInputElement>('#ibutUNSPSC')!;
  lookup.addEventListener('click', (event) => {
    event.preventDefault();
    window.setTimeout(() => document.body.appendChild(buildModal(resultCode)), 0);
  });
  return lookup;
}

function addNativeCodeInput(): void {
  const firstRow = document.querySelector<HTMLTableRowElement>('#unspsc-cell')?.closest('tr');
  const row = document.createElement('tr');
  row.innerHTML = `
    <td><span id="lblCodUNSPSC">Código UNSPSC:</span></td>
    <td>
      <input name="ctl00$Body$ucTabs$tabCategoriasMulti$txtCodUNSPSC" id="txtCodUNSPSC" value="0">
    </td>
  `;
  firstRow?.parentElement?.insertBefore(row, firstRow);
}

describe('normalizeUnspscCode', () => {
  it('accepts pasted punctuation without hiding extra digits', () => {
    expect(normalizeUnspscCode('27.112.104')).toBe('27112104');
    expect(normalizeUnspscCode('abc 2711210499')).toBe('2711210499');
  });
});

describe('UnspscQuickFillApp', () => {
  it('rejects an unknown persisted stage without starting a native lookup', async () => {
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify({ code: '27112104', stage: 'unknown' }));
    const lookup = installModalOnLookup();
    const click = vi.spyOn(lookup, 'click');
    const app = new UnspscQuickFillApp({ hookAspNet: false });
    try {
      app.init();
      await flush();
      expect(click).not.toHaveBeenCalled();
      expect(document.querySelector('#tableUNSPSC')).toBeNull();
      expect(document.body.classList.contains('km-unspsc-running')).toBe(false);
    } finally { app.destroy(); }
  });
  beforeEach(() => {
    document.documentElement.innerHTML = readFixture();
    sessionStorage.clear();
    window.history.replaceState({}, '', 'https://demo.klassmatt.com.br/ITEM_Edita.aspx?IdItem=665709');
  });

  afterEach(() => {
    document.body.classList.remove('km-unspsc-running');
  });

  it.each(['legacy', 'other-item', 'expired', 'too-old', 'future'])(
    'discards a %s pending operation before a manual modal appears', async (kind) => {
      const record = kind === 'legacy' ? { code: '27112104', stage: 'searching' }
        : pendingRecord('searching', kind === 'other-item' ? { itemScope: 'other-item' }
          : kind === 'expired' ? { createdAt: Date.now() - 31000, updatedAt: Date.now() - 31000 }
          : kind === 'too-old' ? { createdAt: Date.now() - 121000 }
          : { createdAt: Date.now() + 1000, updatedAt: Date.now() + 1000 });
      sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(record));
      const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 100 });
      try {
        app.init();
        expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
        const modal = buildModal();
        const search = vi.spyOn(modal.querySelector<HTMLInputElement>('#butPesquisar')!, 'click');
        document.body.append(modal);
        await flush(100);
        expect(search).not.toHaveBeenCalled();
        expect(document.querySelector<HTMLInputElement>('#txtUNSPSC')?.value).toContain('40141607');
      } finally { app.destroy(); }
    }
  );

  it('resumes a fresh operation when its modal arrives later on the same item', async () => {
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord('opening')));
    const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 500 });
    try {
      app.init();
      expect(sessionStorage.getItem('km_unspsc_pending_v1')).not.toBeNull();
      document.body.append(buildModal());
      await waitForStatus('preenchida');
      expect(document.querySelector<HTMLInputElement>('#txtUNSPSC')?.value).toContain('27112104');
    } finally { app.destroy(); }
  });

  it('retries an interrupted selection instead of closing an unselected modal', async () => {
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord('selecting')));
    const modal = buildModal('40141607');
    const search = vi.spyOn(modal.querySelector<HTMLInputElement>('#butPesquisar')!, 'click');
    const close = vi.spyOn(modal.querySelector<HTMLInputElement>('#butFechar')!, 'click');
    document.body.append(modal);
    const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 100 });
    try {
      app.init();
      await waitForStatus('não encontrado');
      expect(search).toHaveBeenCalledOnce();
      expect(close).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
    } finally { app.destroy(); }
  });

  it('does not close an incompatible modal when resuming closing', async () => {
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord('closing')));
    const modal = buildModal('40141607');
    const close = vi.spyOn(modal.querySelector<HTMLInputElement>('#butFechar')!, 'click');
    document.body.append(modal);
    const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 100 });
    try {
      app.init();
      await waitForStatus('Falha na consulta');
      expect(close).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
    } finally { app.destroy(); }
  });

  it('preserves an already checked selection instead of toggling it off on resume', async () => {
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord('selecting')));
    const modal = buildModal();
    markSelectedModal(modal);
    const selector = modal.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    const click = vi.spyOn(selector, 'click');
    document.body.append(modal);
    const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 100 });
    try {
      app.init();
      await waitForStatus('preenchida');
      expect(click).not.toHaveBeenCalled();
    } finally { app.destroy(); }
  });

  it('cancels an active lookup before acting on another item', async () => {
    const lookup = installModalOnLookup();
    lookup.replaceWith(lookup.cloneNode(true));
    const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 300 });
    try {
      app.init();
      const input = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
      input.value = '27112104';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      window.history.replaceState({}, '', '/ITEM_Edita.aspx?IdItem=999999');
      const modal = buildModal();
      const search = vi.spyOn(modal.querySelector<HTMLInputElement>('#butPesquisar')!, 'click');
      document.body.append(modal);
      await flush(100);
      expect(search).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
    } finally { app.destroy(); }
  });

  it('cancels a lookup when the native item changes without changing the URL', async () => {
    const item = document.createElement('input');
    item.id = 'txtNumero';
    item.value = '111111';
    document.body.append(item);
    const lookup = installModalOnLookup();
    lookup.replaceWith(lookup.cloneNode(true));
    const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 300 });
    try {
      app.init();
      const input = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
      input.value = '27112104';
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      item.value = '222222';
      const modal = buildModal();
      const search = vi.spyOn(modal.querySelector<HTMLInputElement>('#butPesquisar')!, 'click');
      document.body.append(modal);
      await flush(100);
      expect(search).not.toHaveBeenCalled();
    } finally { app.destroy(); }
  });

  it('injects one quick field initialized from the native UNSPSC', () => {
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    app.init();
    app.sync();

    expect(document.querySelectorAll('[data-km-unspsc-quick="1"]')).toHaveLength(1);
    expect(document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')?.value).toBe('40141607');
    expect(document.querySelector('#ibutUNSPSC')).not.toBeNull();

    app.destroy();
  });

  it('does not inject when the page already provides txtCodUNSPSC', () => {
    addNativeCodeInput();
    const app = new UnspscQuickFillApp({ hookAspNet: false });
    app.init();

    expect(document.querySelector('[data-km-unspsc-quick="1"]')).toBeNull();
    expect(document.querySelector('#txtCodUNSPSC')).not.toBeNull();

    app.destroy();
  });

  it('uses the modal results when the page has a duplicate divUNSPSC id', async () => {
    document.body.insertAdjacentHTML('afterbegin', '<div id="divUNSPSC">Classification summary</div>');
    const lookup = installModalOnLookup();
    const lookupSpy = vi.spyOn(lookup, 'click');
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 500 });
    app.init();

    const quickInput = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
    quickInput.value = '27112104';
    quickInput.dispatchEvent(new Event('input', { bubbles: true }));

    await waitForStatus('preenchida');

    expect(lookupSpy).toHaveBeenCalledTimes(1);
    expect(document.querySelector<HTMLInputElement>('#txtUNSPSC')?.value).toBe('27112104. Drill bits');
    expect(document.querySelector<HTMLInputElement>('#txtUNSPSCSegmento')?.value).toMatch(/^27000000\./);
    expect(document.querySelector<HTMLInputElement>('#txtUNSPSCFamilia')?.value).toMatch(/^27110000\./);
    expect(document.querySelector<HTMLInputElement>('#txtUNSPSCClasse')?.value).toMatch(/^27112100\./);
    expect(document.querySelector<HTMLInputElement>('#txtUNSPSCMercadoria')?.value).toBe('27112104. Drill bits');
    expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('preenchida');
    expect(document.querySelector('#tableUNSPSC')).toBeNull();

    app.destroy();
  });

  it('replaces an existing UNSPSC instead of treating its old grid as search results', async () => {
    document.documentElement.innerHTML = readFixture().replaceAll('tabCategoriasMulti', 'tabCategorias');
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord('opening')));
    const modal = buildModal('27112104', 'Drill bits', 'table1');
    modal.querySelector<HTMLElement>('#divUNSPSC')!.innerHTML = `
      <table id="dgUNSPSC"><tbody><tr>
        <td><input type="button" name="ctl00$Body$SelecionaUNSPSC1$dgUNSPSC$ctl02$ckSelUNSPSC"></td>
        <td><a id="lbCodigo">40141607</a></td>
        <td><a id="txtDescricao">Ball valves</a></td>
      </tr></tbody></table>
    `;
    document.body.appendChild(modal);

    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 500 });
    app.init();
    await waitForStatus('preenchida');

    expect(document.querySelector<HTMLInputElement>('#txtUNSPSC')?.value).toBe('27112104. Drill bits');
    expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
    expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('preenchida');

    app.destroy();
  });

  it.each(['opening', 'searching', 'selecting', 'closing'])(
    'waits for delayed native application when resuming %s', async (stage) => {
      vi.useFakeTimers();
      sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord(stage)));
      const modal = buildModal();
      if (stage === 'closing') markSelectedModal(modal);
      const close = modal.querySelector<HTMLInputElement>('#butFechar')!;
      const delayedClose = close.cloneNode(true) as HTMLInputElement;
      close.replaceWith(delayedClose);
      delayedClose.addEventListener('click', () => {
        modal.remove();
        window.setTimeout(() => {
          document.querySelector<HTMLInputElement>('#txtUNSPSC')!.value = '27112104. Drill bits';
        }, 80);
      });
      document.body.appendChild(modal);
      const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 300 });

      try {
        app.init();
        await vi.advanceTimersByTimeAsync(40);
        expect(document.querySelector('#tableUNSPSC')).toBeNull();
        expect(document.body.classList.contains('km-unspsc-running')).toBe(true);
        expect(document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')?.disabled).toBe(true);

        await vi.advanceTimersByTimeAsync(120);
        expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('preenchida');
        expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
        expect(document.body.classList.contains('km-unspsc-running')).toBe(false);
        expect(document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')?.disabled).toBe(false);
      } finally {
        app.destroy();
        vi.useRealTimers();
      }
    }
  );

  it('cleans up a resumed application timeout and allows another lookup', async () => {
    vi.useFakeTimers();
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord('closing')));
    const modal = buildModal();
    markSelectedModal(modal);
    const close = modal.querySelector<HTMLInputElement>('#butFechar')!;
    const stalledClose = close.cloneNode(true) as HTMLInputElement;
    close.replaceWith(stalledClose);
    stalledClose.addEventListener('click', () => modal.remove());
    document.body.appendChild(modal);
    installModalOnLookup();
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 100 });

    try {
      app.init();
      await vi.advanceTimersByTimeAsync(150);
      expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('Falha na consulta');
      expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
      expect(document.body.classList.contains('km-unspsc-running')).toBe(false);
      const input = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
      expect(input.disabled).toBe(false);

      input.value = '27112104';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(150);
      expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('preenchida');
    } finally {
      app.destroy();
      vi.useRealTimers();
    }
  });

  it('resumes closing without a modal and waits for a property-only update', async () => {
    vi.useFakeTimers();
    sessionStorage.setItem('km_unspsc_pending_v1', JSON.stringify(pendingRecord('closing')));
    const app = new UnspscQuickFillApp({ hookAspNet: false, timeoutMs: 300 });
    try {
      app.init();
      expect(document.body.classList.contains('km-unspsc-running')).toBe(true);
      document.querySelector<HTMLInputElement>('#txtUNSPSC')!.value = '27112104. Drill bits';
      await vi.advanceTimersByTimeAsync(120);
      expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('preenchida');
      expect(sessionStorage.getItem('km_unspsc_pending_v1')).toBeNull();
      expect(document.body.classList.contains('km-unspsc-running')).toBe(false);
    } finally {
      app.destroy();
      vi.useRealTimers();
    }
  });

  it('limits attribute observers to classification containers', async () => {
    const observe = vi.spyOn(MutationObserver.prototype, 'observe');
    installModalOnLookup();
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    try {
      app.init();
      const input = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
      input.value = '27112104';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await waitForStatus('preenchida');
      expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('preenchida');
      const broadObservations = observe.mock.calls.filter(([root]) => root === document.body || root === document.documentElement);
      expect(broadObservations).toHaveLength(1);
      expect(broadObservations.every(([, options]) => options?.attributes !== true)).toBe(true);
      expect(observe.mock.calls.some(([, options]) => options?.attributes === true)).toBe(true);
    } finally {
      app.destroy();
      observe.mockRestore();
    }
  });

  it('does not start the native flow before eight digits', async () => {
    const lookup = installModalOnLookup();
    const lookupSpy = vi.spyOn(lookup, 'click');
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    app.init();

    const quickInput = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
    quickInput.value = '2711210';
    quickInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush(20);

    expect(lookupSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('8 dígitos');

    app.destroy();
  });

  it('rejects extra digits instead of selecting a truncated code', async () => {
    const lookup = installModalOnLookup();
    const lookupSpy = vi.spyOn(lookup, 'click');
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    app.init();

    const quickInput = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
    quickInput.value = '2711210499';
    quickInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush(20);

    expect(lookupSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('deve ter 8 dígitos');

    app.destroy();
  });

  it('does not reopen the selector when the typed code is already applied', async () => {
    const lookup = installModalOnLookup();
    const lookupSpy = vi.spyOn(lookup, 'click');
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    app.init();

    const quickInput = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
    quickInput.dispatchEvent(new Event('input', { bubbles: true }));
    await flush(20);

    expect(lookupSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('já preenchida');

    app.destroy();
  });

  it('keeps the previous classification when no exact result exists', async () => {
    installModalOnLookup('40141607');
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    app.init();

    const quickInput = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
    quickInput.value = '27112104';
    quickInput.dispatchEvent(new Event('input', { bubbles: true }));
    await waitForStatus('não encontrado');

    expect(document.querySelector<HTMLInputElement>('#txtUNSPSC')?.value).toBe('40141607. Ball valves');
    expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('não encontrado');
    expect(document.querySelector('#tableUNSPSC')).toBeNull();

    app.destroy();
  });

  it('reinjects once after ASP.NET replaces the classification cell', async () => {
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    try {
      app.init();
      const oldCell = document.querySelector<HTMLElement>('#unspsc-cell')!;
      const replacement = oldCell.cloneNode(true) as HTMLElement;
      replacement.querySelector('[data-km-unspsc-quick="1"]')?.remove();
      oldCell.replaceWith(replacement);
      await vi.waitFor(() => {
        expect(document.querySelectorAll('[data-km-unspsc-quick="1"]')).toHaveLength(1);
      }, { timeout: 1500, interval: 10 });
    } finally { app.destroy(); }
  });

  it('ignores unrelated external mutations instead of rescanning classification controls', async () => {
    vi.useFakeTimers();
    const app = new UnspscQuickFillApp({ hookAspNet: false });
    try {
      app.init();
      await vi.advanceTimersByTimeAsync(100);
      const syncSpy = vi.spyOn(app, 'sync');
      document.body.appendChild(document.createElement('div'));
      await vi.advanceTimersByTimeAsync(220);
      expect(syncSpy).not.toHaveBeenCalled();
      syncSpy.mockRestore();
    } finally {
      app.destroy();
      vi.useRealTimers();
    }
  });

  it('does not serialize results HTML while waiting for a native lookup', async () => {
    installModalOnLookup();
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    app.init();
    const innerReads = vi.spyOn(Element.prototype, 'innerHTML', 'get');
    const outerReads = vi.spyOn(Element.prototype, 'outerHTML', 'get');
    try {
      const input = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
      input.value = '27112104';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await waitForStatus('preenchida');
      expect(document.querySelector('[data-role="unspsc-status"]')?.textContent).toContain('preenchida');
      expect(innerReads).not.toHaveBeenCalled();
      expect(outerReads).not.toHaveBeenCalled();
    } finally {
      innerReads.mockRestore();
      outerReads.mockRestore();
      app.destroy();
    }
  });

  it('cancels all pending waits immediately on destroy', async () => {
    vi.useFakeTimers();
    const lookup = document.querySelector<HTMLInputElement>('#ibutUNSPSC')!;
    lookup.addEventListener('click', event => event.preventDefault());
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 1000 });
    try {
      app.init();
      const input = document.querySelector<HTMLInputElement>('[data-role="unspsc-code"]')!;
      input.value = '27112104';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(1);
      expect(document.body.classList.contains('km-unspsc-running')).toBe(true);
      app.destroy();
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
      expect(document.body.classList.contains('km-unspsc-running')).toBe(false);
      expect(document.querySelector('[data-km-unspsc-quick="1"]')).toBeNull();
    } finally {
      app.destroy();
      vi.useRealTimers();
    }
  });

  it('removes the quick field when a postback switches to the native code model', async () => {
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    try {
      app.init();
      expect(document.querySelector('[data-km-unspsc-quick="1"]')).not.toBeNull();
      addNativeCodeInput();
      await vi.waitFor(() => {
        expect(document.querySelector('[data-km-unspsc-quick="1"]')).toBeNull();
        expect(document.querySelector('#txtCodUNSPSC')).not.toBeNull();
      }, { timeout: 1500, interval: 10 });
    } finally { app.destroy(); }
  });

  it('leaves the native lookup click untouched', () => {
    const lookup = installModalOnLookup();
    const lookupSpy = vi.spyOn(lookup, 'click');
    const app = new UnspscQuickFillApp({ hookAspNet: false, autoSubmitDelayMs: 0, timeoutMs: 300 });
    app.init();

    lookup.click();

    expect(lookupSpy).toHaveBeenCalledTimes(1);
    app.destroy();
  });
});
