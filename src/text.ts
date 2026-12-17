export function normalizeSpaces(value: string | null | undefined): string {
  // \s already matches U+00A0, so no separate non-breaking space replacement is needed.
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripDiacritics(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

export function normalizeTextNoAccent(value: string | null | undefined): string {
  return normalizeSpaces(stripDiacritics(value)).toLowerCase();
}

/** Splits off the trailing run of `chars` in linear time, avoiding backtracking-prone `[...]+$` patterns. */
export function splitTrailingChars(value: string, chars: string): [string, string] {
  let end = value.length;
  while (end > 0 && chars.includes(value[end - 1])) end--;
  return [value.slice(0, end), value.slice(end)];
}
