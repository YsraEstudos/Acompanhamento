import { PageLifecycle } from '../src/page-lifecycle';

function linkMarkup(): string {
  return '<div class="kl-view"><a id="hlkObs" href="javascript:{OpenWindowsWHR(\'Historico.aspx?source=SIN&Id=1&SomenteLeitura=1&k=t\')}">Acompanhamento</a></div>';
}

function replacementLink(): HTMLAnchorElement {
  const link = document.createElement('a');
  link.id = 'hlkObs';
  link.href = "javascript:{OpenWindowsWHR('Historico.aspx?source=SIN&Id=1&SomenteLeitura=1&k=t')}";
  link.textContent = 'Acompanhamento';
  return link;
}

describe('PageLifecycle mutation refresh', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = linkMarkup();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refreshes when the history link is replaced by an identical one', async () => {
    const onContextChange = vi.fn();
    const lifecycle = new PageLifecycle({ hookAspNet: false, onContextChange, onSettingsChange: vi.fn() });
    try {
      lifecycle.start();
      document.querySelector('#hlkObs')!.replaceWith(replacementLink());
      await vi.advanceTimersByTimeAsync(100);

      expect(onContextChange).toHaveBeenCalledOnce();
    } finally {
      lifecycle.destroy();
    }
  });

  it('keeps quiet for unrelated changes while the panel is mounted', async () => {
    const onContextChange = vi.fn();
    const lifecycle = new PageLifecycle({
      hookAspNet: false,
      onContextChange,
      onSettingsChange: vi.fn(),
      isPanelMounted: () => true
    });
    try {
      lifecycle.start();
      document.querySelector('.kl-view')!.insertAdjacentHTML('beforeend', '<p>Outro texto</p>');
      await vi.advanceTimersByTimeAsync(100);

      expect(onContextChange).not.toHaveBeenCalled();
    } finally {
      lifecycle.destroy();
    }
  });

  it('ignores the NCM card inserted by the script inside the item view', async () => {
    const onContextChange = vi.fn();
    const lifecycle = new PageLifecycle({ hookAspNet: false, onContextChange, onSettingsChange: vi.fn() });
    try {
      lifecycle.start();
      const view = document.querySelector<HTMLElement>('.kl-view')!;
      const card = document.createElement('div');
      card.className = 'km-ncm-card';
      card.dataset.kmNcmRoot = '1';
      view.appendChild(card);
      card.classList.add('km-ncm-show-original');
      await vi.advanceTimersByTimeAsync(100);

      expect(onContextChange).not.toHaveBeenCalled();
    } finally {
      lifecycle.destroy();
    }
  });
});
