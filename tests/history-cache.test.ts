import fs from 'node:fs';
import { HistoryRepository, type HistoryRequestContext } from '../src/history-repository';
import { extractHistoryIdentityFromUrl } from '../src/history-identity';

const history = fs.readFileSync('tests/fixtures/hist-strict.html', 'utf8');

function context(sinId: string): HistoryRequestContext {
  const historyUrl = `https://demo.klassmatt.com.br/Historico.aspx?source=SIN&Id=${sinId}&SomenteLeitura=1`;
  return { itemId: null, historyUrl, historyIdentity: extractHistoryIdentityFromUrl(historyUrl) };
}

function cacheOf(repository: HistoryRepository): Map<string, unknown> {
  return (repository as unknown as { cache: Map<string, unknown> }).cache;
}

describe('history cache memory', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('drops pages whose validity has expired when a later request runs', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100000);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const id = new URL(String(input)).searchParams.get('Id')!;
      return new Response(history.replaceAll('209355', id), { headers: { 'content-type': 'text/html' } });
    }));
    const repository = new HistoryRepository();

    await repository.get(context('209355'));
    expect(cacheOf(repository).size).toBe(1);

    clock.mockReturnValue(106000);
    await repository.get(context('209360'));

    expect(cacheOf(repository).size).toBe(1);
    expect(cacheOf(repository).has('sem-item|' + extractHistoryIdentityFromUrl(context('209360').historyUrl)!.fingerprint)).toBe(true);
  });
});
