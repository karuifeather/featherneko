/** Robust title candidates for provider search: romaji / english / native / synonyms, normalized. */

export interface TitleSources {
  english?: string | null;
  romaji?: string | null;
  native?: string | null;
  synonyms?: (string | null | undefined)[] | null;
  /** Hint from route params; lowest priority. */
  hint?: string | null;
}

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Ordered unique titles; drops blanks and near-identical (punctuation/case only) duplicates. */
export function buildTitleCandidates(src: TitleSources, max = 6): string[] {
  const raw = [src.english, src.romaji, src.native, ...(src.synonyms ?? []), src.hint];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of raw) {
    if (typeof t !== 'string') continue;
    const clean = t.replace(/\s+/g, ' ').trim();
    const k = key(clean);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}
