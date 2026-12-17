import { normalizeSpaces } from './text';

export function getSearchParamInsensitive(url: URL, name: string): string | null {
  const expected = name.toLowerCase();
  for (const [key, value] of url.searchParams) {
    if (key.toLowerCase() === expected) return normalizeSpaces(value) || null;
  }
  return null;
}
