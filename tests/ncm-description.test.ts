import { parseNcmDescription, type NcmTreeNode } from '../src/ncm-description';

function expectTree(result: ReturnType<typeof parseNcmDescription>): asserts result is Extract<ReturnType<typeof parseNcmDescription>, { kind: 'tree' }> {
  expect(result.kind).toBe('tree');
}

describe('parseNcmDescription', () => {
  it('splits the position and TIPI/SH sublevels using the dash markers', () => {
    const result = parseNcmDescription(
      'PARAFUSOS, PINOS OU PERNOS, ROSCADOS OU NÃO, DE FERRO FUNDIDO, FERRO OU AÇO. - ARTIGOS NÃO ROSCADOS: -- OUTRAS ARRUELAS (ANILHAS)'
    );
    expectTree(result);

    expect(result.root.level).toBe(0);
    expect(result.root.text).toBe('PARAFUSOS, PINOS OU PERNOS, ROSCADOS OU NÃO, DE FERRO FUNDIDO, FERRO OU AÇO.');
    expect(result.root.children).toHaveLength(1);

    const sublevel1 = result.root.children[0];
    expect(sublevel1.level).toBe(1);
    expect(sublevel1.text).toBe('ARTIGOS NÃO ROSCADOS:');
    expect(sublevel1.children).toHaveLength(1);

    const sublevel2 = sublevel1.children[0];
    expect(sublevel2.level).toBe(2);
    expect(sublevel2.text).toBe('OUTRAS ARRUELAS (ANILHAS)');
    expect(sublevel2.children).toHaveLength(0);
  });

  it('handles the real input variant with a separator dash before the double-dash marker', () => {
    const result = parseNcmDescription(
      'PARAFUSOS, PINOS OU PERNOS... DE FERRO FUNDIDO, FERRO OU AÇO. - ARTIGOS NÃO ROSCADOS: - -- OUTRAS ARRUELAS (ANILHAS)'
    );
    expectTree(result);

    expect(result.root.text).toBe('PARAFUSOS, PINOS OU PERNOS... DE FERRO FUNDIDO, FERRO OU AÇO.');
    expect(result.root.children).toHaveLength(1);
    expect(result.root.children[0].level).toBe(1);
    expect(result.root.children[0].text).toBe('ARTIGOS NÃO ROSCADOS:');
    expect(result.root.children[0].children).toHaveLength(1);
    expect(result.root.children[0].children[0]).toMatchObject({
      level: 2,
      text: 'OUTRAS ARRUELAS (ANILHAS)',
      children: []
    });
  });

  it('nests three dash levels along the NCM hierarchy', () => {
    const result = parseNcmDescription(
      'MÁQUINAS E APARELHOS MECÂNICOS. - PARTES: -- DE MOTORES: --- DE ÊMBOLOS'
    );
    expectTree(result);

    const parts = result.root.children[0];
    expect(parts.text).toBe('PARTES:');
    expect(parts.level).toBe(1);

    const motors = parts.children[0];
    expect(motors).toMatchObject({ level: 2, text: 'DE MOTORES:' });
    expect(motors.children[0]).toMatchObject({ level: 3, text: 'DE ÊMBOLOS', children: [] });
  });

  it.each([
    ['inside parentheses', 'PRODUTOS. - APARELHOS: -- De estado sólido (SSD - Solid-State Drive)', 'De estado sólido (SSD - Solid-State Drive)'],
    ['a prose dash outside parentheses', 'POLÍMEROS. - OUTROS: -- Copolímeros de etileno - ácido metacrílico, em peso', 'Copolímeros de etileno - ácido metacrílico, em peso'],
    ['an Ex line inside the deepest level', 'PRODUTOS. - APARELHOS: --- Ex 01 - Embalagens de conteúdo não superior a 5 kg', 'Ex 01 - Embalagens de conteúdo não superior a 5 kg']
  ])('does not treat a prose dash %s as a new hierarchy marker', (_label, input, expectedText) => {
    const result = parseNcmDescription(input);
    expectTree(result);

    let node = result.root;
    while (node.children.length > 0) node = node.children[0];
    expect(node.text).toBe(expectedText);
  });

  it('opens a sublevel after a colon even when the next marker repeats the parent dash count', () => {
    const result = parseNcmDescription(
      'PRODUTOS DIVERSOS. - APARELHOS ELÉTRICOS: - PARA USO DOMÉSTICO'
    );
    expectTree(result);

    const appliances = result.root.children[0];
    expect(appliances).toMatchObject({ level: 1, text: 'APARELHOS ELÉTRICOS:' });
    expect(appliances.children).toHaveLength(1);
    expect(appliances.children[0]).toMatchObject({ level: 2, text: 'PARA USO DOMÉSTICO' });
  });

  it('keeps a prose dash in the base text when the real marker follows the position period', () => {
    const result = parseNcmDescription('PRODUTOS - DIVERSOS. - ARTIGOS NÃO ROSCADOS: -- OUTRAS ARRUELAS');
    expectTree(result);

    expect(result.root.text).toBe('PRODUTOS - DIVERSOS.');
    expect(result.root.children[0]).toMatchObject({ level: 1, text: 'ARTIGOS NÃO ROSCADOS:' });
    expect(result.root.children[0].children[0]).toMatchObject({ level: 2, text: 'OUTRAS ARRUELAS' });
  });

  it('recognizes a marker glued to the colon that closes the parent heading', () => {
    const result = parseNcmDescription('PRODUTOS DIVERSOS. - APARELHOS:-- OUTROS');
    expectTree(result);

    expect(result.root.text).toBe('PRODUTOS DIVERSOS.');
    expect(result.root.children[0]).toMatchObject({ level: 1, text: 'APARELHOS:' });
    expect(result.root.children[0].children[0]).toMatchObject({ level: 2, text: 'OUTROS' });
  });

  it('normalizes line breaks and repeated spaces without dropping words', () => {
    const result = parseNcmDescription('  PRODUTOS   DIVERSOS.\n - ARTIGOS  NÃO ROSCADOS:\n\t-- OUTRAS ARRUELAS  ');
    expectTree(result);

    const texts: string[] = [];
    const collect = (node: NcmTreeNode): void => {
      texts.push(node.text);
      node.children.forEach(collect);
    };
    collect(result.root);
    expect(texts).toEqual(['PRODUTOS DIVERSOS.', 'ARTIGOS NÃO ROSCADOS:', 'OUTRAS ARRUELAS']);
  });

  it.each([
    ['empty text', ''],
    ['text without markers', 'PRODUTOS DIVERSOS CONFORME DESCRIÇÃO'],
    ['only hyphenated words', 'PARAFUSOS TIRA-FUNDOS, PINOS ROSQUEADOS E ARRUELAS'],
    ['text starting with a marker', '- ARTIGOS NÃO ROSCADOS: -- OUTRAS ARRUELAS'],
    ['first sublevel jumping to double dash', 'POSIÇÃO. -- OUTRAS ARRUELAS'],
    ['marker with too many hyphens', 'POSIÇÃO. ------- OUTRAS ARRUELAS'],
    ['marker with no content after it', 'POSIÇÃO. -   ']
  ])('falls back to the complete plain text for %s', (_label, input) => {
    const result = parseNcmDescription(input);
    expect(result.kind).toBe('plain');
    expect(result.raw).toBe(input.replace(/\r\n?/g, '\n').trim());
    if (result.kind === 'plain') expect(result.text).toBe(result.raw);
  });

  it('keeps punctuation and long text intact in buffer-safe time', () => {
    const long = `${'A'.repeat(4000)} (${'B'.repeat(40)}): ${'C'.repeat(4000)}`;
    const input = `${long}. - SUBNÍVEL UM: -- SUBNÍVEL DOIS (TESTE)`;
    const result = parseNcmDescription(input);
    expectTree(result);

    expect(result.root.text).toBe(`${long}.`);
    expect(result.root.children[0].text).toBe('SUBNÍVEL UM:');
    expect(result.root.children[0].children[0].text).toBe('SUBNÍVEL DOIS (TESTE)');
  });
});
