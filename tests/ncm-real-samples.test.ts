import fs from 'node:fs';
import path from 'node:path';
import { parseNcmDescription, type NcmTreeNode } from '../src/ncm-description';

interface RealNcmSample {
  ncm: string;
  raw: string;
  expected: string[];
}

const fixturePath = path.resolve(process.cwd(), 'tests', 'fixtures', 'ncm-tipi-samples.json');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as {
  source: string;
  samples: RealNcmSample[];
};

function flattenChain(root: NcmTreeNode): NcmTreeNode[] {
  const nodes: NcmTreeNode[] = [];
  let current: NcmTreeNode | undefined = root;
  while (current) {
    nodes.push(current);
    expect(current.children.length).toBeLessThanOrEqual(1);
    current = current.children[0];
  }
  return nodes;
}

describe('real TIPI/SH NCM descriptions', () => {
  it('covers several chapters and hierarchy depths', () => {
    expect(fixture.samples.length).toBeGreaterThanOrEqual(20);
    const chapters = new Set(fixture.samples.map(sample => sample.ncm.slice(0, 2)));
    expect(chapters.size).toBeGreaterThanOrEqual(15);
    expect(Math.max(...fixture.samples.map(sample => sample.expected.length))).toBe(5);
  });

  it.each(fixture.samples.map(sample => [sample.ncm, sample] as const))(
    'parses NCM %s into its hierarchy without losing text',
    (_ncm, sample) => {
      const parsed = parseNcmDescription(sample.raw);
      expect(parsed.kind).toBe('tree');
      if (parsed.kind !== 'tree') return;

      const nodes = flattenChain(parsed.root);
      expect(nodes.map(node => node.level)).toEqual(sample.expected.map((_, index) => index));
      expect(nodes.map(node => node.text)).toEqual(sample.expected);
      expect(nodes[0].text).toBe(sample.expected[0]);
    }
  );

  it.each(fixture.samples.map(sample => [sample.ncm, sample] as const))(
    'parses uppercase NCM %s identically',
    (_ncm, sample) => {
      const parsed = parseNcmDescription(sample.raw.toUpperCase());
      expect(parsed.kind).toBe('tree');
      if (parsed.kind !== 'tree') return;

      const nodes = flattenChain(parsed.root);
      expect(nodes.map(node => node.text)).toEqual(sample.expected.map(text => text.toUpperCase()));
    }
  );

  it.each([
    ['84717040', '(SSD - Solid-State Drive)'],
    ['28353110', 'Organization - Organização Mundial da Saúde (FAO - OMS)'],
    ['48102210', '(L.W.C. - lightweight coated)'],
    ['39019050', 'Copolímeros de etileno - ácido metacrílico']
  ])('keeps prose dashes of NCM %s (%s) inside the same node', (ncm, fragment) => {
    const sample = fixture.samples.find(item => item.ncm === ncm);
    expect(sample).toBeDefined();
    if (!sample) return;

    const parsed = parseNcmDescription(sample.raw);
    expect(parsed.kind).toBe('tree');
    if (parsed.kind !== 'tree') return;

    const texts = flattenChain(parsed.root).map(node => node.text);
    expect(texts).toHaveLength(sample.expected.length);
    expect(texts.some(text => text.includes(fragment))).toBe(true);
    expect(texts.join(' ')).not.toContain('SSD--');
  });
});
