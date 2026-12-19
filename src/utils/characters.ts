/** Pure helpers for AniList character / voice-actor data. */

export interface VoiceActor {
  id: number;
  name: { full: string | null };
  image?: { large?: string | null } | null;
  languageV2?: string | null;
}

export interface CharacterEdge {
  role: string;
  node: {
    id: number;
    name: { full: string };
    image?: { large?: string | null } | null;
  };
  voiceActors?: VoiceActor[] | null;
}

/** Drop malformed edges (no node/name); keep order (AniList sorts by ROLE). */
export function normalizeCharacterEdges(edges: unknown): CharacterEdge[] {
  if (!Array.isArray(edges)) return [];
  return edges.filter((e): e is CharacterEdge => !!e && !!(e as CharacterEdge).node?.name?.full && (e as CharacterEdge).node.id != null);
}

export function japaneseVoiceActor(edge: Pick<CharacterEdge, 'voiceActors'>): VoiceActor | null {
  const list = edge.voiceActors ?? [];
  return list.find((v) => !v.languageV2 || v.languageV2 === 'Japanese') ?? list[0] ?? null;
}

/** Unique voice actors by id; Japanese first, then alphabetical by language, then name. */
export function mergeVoiceActors(lists: (VoiceActor[] | null | undefined)[]): VoiceActor[] {
  const seen = new Map<number, VoiceActor>();
  for (const l of lists) for (const v of l ?? []) if (v && v.id != null && !seen.has(v.id)) seen.set(v.id, v);
  const rank = (v: VoiceActor) => (v.languageV2 === 'Japanese' ? 0 : 1);
  return [...seen.values()].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.languageV2 ?? '').localeCompare(b.languageV2 ?? '') ||
      (a.name.full ?? '').localeCompare(b.name.full ?? '')
  );
}

/**
 * AniList character descriptions are markdown ([text](url), __bold__, _italic_, ~!spoiler!~,
 * ~~~center~~~, <br>). Convert to BBCode for the rich-text pipeline (`parseBBCode`), so links
 * render as links and spoilers as tap-to-reveal blocks instead of raw syntax.
 */
export function characterDescriptionToBBCode(raw?: string | null): string {
  if (!raw) return '';
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '[url=$2]$1[/url]')
    .replace(/~!([\s\S]*?)!~/g, (_, s: string) => (s.trim() ? `[spoiler]${s.trim()}[/spoiler]` : ''))
    .replace(/~~~([\s\S]*?)~~~/g, '$1')
    .replace(/~~(.+?)~~/g, '[s]$1[/s]')
    .replace(/(\*\*|__)(.+?)\1/g, '[b]$2[/b]')
    .replace(/(?<![\w*])([*_])(?!\s)(.+?)(?<!\s)\1(?![\w*])/g, '[i]$2[/i]')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
