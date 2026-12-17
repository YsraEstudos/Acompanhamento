export const NCM_MAX_LEVEL = 6;

export interface NcmTreeNode {
  level: number;
  text: string;
  children: NcmTreeNode[];
}

export type ParsedNcmDescription =
  | { kind: 'tree'; raw: string; root: NcmTreeNode }
  | { kind: 'plain'; raw: string; text: string };

interface MarkerCandidate {
  markerStart: number;
  contentStart: number;
  level: number;
}

function asPlain(raw: string): ParsedNcmDescription {
  return { kind: 'plain', raw, text: raw };
}

// Tracks (), [] and {} so prose dashes inside parentheses (for example "SSD - Solid-State Drive")
// are never mistaken for TIPI/SH level markers.
function buildNestingDepth(text: string): Uint16Array {
  const depthAt = new Uint16Array(text.length + 1);
  let depth = 0;

  for (let index = 0; index < text.length; index++) {
    depthAt[index] = depth;
    const char = text[index];
    if (char === '(' || char === '[' || char === '{') depth++;
    else if (char === ')' || char === ']' || char === '}') depth = Math.max(0, depth - 1);
  }
  depthAt[text.length] = depth;
  return depthAt;
}

function collectMarkerCandidates(text: string): MarkerCandidate[] | null {
  const markerPattern = /(?:^|[\s:.;])((?:-+)(?:\s+-+)*)\s+/g;
  const depthAt = buildNestingDepth(text);
  const candidates: MarkerCandidate[] = [];
  let match: RegExpExecArray | null;

  while ((match = markerPattern.exec(text)) !== null) {
    const group = match[1];
    const groupOffset = match[0].indexOf(group);
    const markerStart = match.index + groupOffset;

    if (depthAt[markerStart] > 0) continue;

    const runs = group.split(/\s+/);
    let level = 0;
    for (const run of runs) {
      if (!/^-+$/.test(run) || run.length > NCM_MAX_LEVEL) return null;
      level = Math.max(level, run.length);
    }

    candidates.push({
      markerStart,
      contentStart: markerPattern.lastIndex,
      level
    });
  }

  return candidates;
}

// Parses the concatenated TIPI/SH description into a tree rooted at the position text.
// The hierarchy path moves from the position into progressively deeper dash levels.
// Anything that does not match the expected marker pattern falls back to the whole original text.
export function parseNcmDescription(input: string): ParsedNcmDescription {
  const raw = String(input ?? '').replace(/\r\n?/g, '\n').trim();
  if (!raw) return asPlain('');

  const text = raw.replace(/\s+/g, ' ').trim();
  const candidates = collectMarkerCandidates(text);
  if (!candidates || candidates.length === 0) return asPlain(raw);

  // The base text (position) ends with "." in TIPI. Prefer the first level-1 marker after punctuation
  // so a prose dash in the middle of the position text is not taken as the hierarchy start.
  let firstIndex = -1;
  let punctuationFallback = -1;
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    if (candidate.level !== 1) continue;
    const prefix = text.slice(0, candidate.markerStart).trim();
    if (!prefix) continue;

    if (/[.:;]$/.test(prefix)) {
      firstIndex = index;
      break;
    }
    if (punctuationFallback === -1) punctuationFallback = index;
  }
  if (firstIndex === -1) firstIndex = punctuationFallback;
  if (firstIndex === -1) return asPlain(raw);

  const first = candidates[firstIndex];
  const baseText = text.slice(0, first.markerStart).trim();
  if (!baseText) return asPlain(raw);

  const markers: MarkerCandidate[] = [{ ...first, level: 1 }];
  let previous = markers[0];

  for (let index = firstIndex + 1; index < candidates.length; index++) {
    const candidate = candidates[index];
    const previousText = text.slice(previous.contentStart, candidate.markerStart).trim();
    let level = candidate.level;

    // A colon at the end of a heading opens its children even when the marker repeats the parent's dash count.
    if (previousText.endsWith(':')) {
      level = Math.max(level, previous.level + 1);
    }

    // A dash marker that does not go deeper is ordinary punctuation inside the current text
    // (for example "Copolímeros de etileno - ácido metacrílico" or "Ex 01 - ...").
    if (level <= previous.level) continue;
    if (level > NCM_MAX_LEVEL) return asPlain(raw);

    previous = { ...candidate, level };
    markers.push(previous);
  }

  const root: NcmTreeNode = { level: 0, text: baseText, children: [] };
  let parent = root;

  for (let index = 0; index < markers.length; index++) {
    const end = index + 1 < markers.length ? markers[index + 1].markerStart : text.length;
    const segmentText = text.slice(markers[index].contentStart, end).trim();
    if (!segmentText) return asPlain(raw);

    const node: NcmTreeNode = { level: markers[index].level, text: segmentText, children: [] };
    parent.children.push(node);
    parent = node;
  }

  return { kind: 'tree', raw, root };
}
