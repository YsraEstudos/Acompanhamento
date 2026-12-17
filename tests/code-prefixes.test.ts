import { VALID_NBS_PREFIXES, VALID_NCM_PREFIXES } from '../src/code-prefixes';

// Lookups use Set membership, so the tables only need to be unique; sorted order keeps reviews of the official update simple.
function isSortedAndUnique(values: readonly string[]): boolean {
  return values.every((value, index) => index === 0 || values[index - 1] < value);
}

describe('official code prefix tables', () => {
  it('keeps NCM prefixes as unique, sorted four-digit codes', () => {
    expect(VALID_NCM_PREFIXES.every((prefix) => /^\d{4}$/.test(prefix))).toBe(true);
    expect(isSortedAndUnique(VALID_NCM_PREFIXES)).toBe(true);
  });

  it('keeps NBS prefixes as unique, sorted five-digit codes in the 1 chapter', () => {
    expect(VALID_NBS_PREFIXES.every((prefix) => /^1\d{4}$/.test(prefix))).toBe(true);
    expect(isSortedAndUnique(VALID_NBS_PREFIXES)).toBe(true);
  });
});
