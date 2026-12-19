/**
 * Thin adapter: existing direct providers (src/utils/direct/providers) -> VaultProvider.
 * Direct providers without an adult catalogue report 'unsupported' without making any request.
 */
import { getDirectProvider, getDirectProviderMeta } from '@/utils/direct/providers';
import { isPlayableDirectStream } from '@/utils/direct/race';
import type { DirectProviderId, DirectStream } from '@/utils/direct/types';
import type { VaultProvider, VaultSource, VaultSubtitle } from './types';

export interface DirectAdapterOptions {
  /** True only for providers whose catalogue can include adult titles (set per registry line). */
  adult: boolean;
  /** Pass 'per-title' for providers whose search works best with one title at a time. */
  titleMode?: VaultProvider['titleMode'];
}

function toSource(s: DirectStream): VaultSource | null {
  if (s.type !== 'hls' && s.type !== 'mp4' && s.type !== 'dash') return null;
  const headers: Record<string, string> = {};
  if (s.referer) {
    headers.Referer = s.referer;
    headers.Origin = s.referer.replace(/\/+$/, '');
  }
  Object.assign(headers, s.headers);
  return {
    url: s.url,
    type: s.type,
    label: s.quality ? `${s.server} · ${s.quality}` : s.server,
    audio: s.audio,
    headers: Object.keys(headers).length ? headers : undefined,
  };
}

export function adaptDirectProvider(id: DirectProviderId, options: DirectAdapterOptions): VaultProvider {
  const meta = getDirectProviderMeta(id);
  return {
    id: `direct:${id}`,
    name: meta?.name ?? id,
    titleMode: options.titleMode,
    async resolve(req, { signal }) {
      if (!options.adult) return { status: 'unsupported' };
      const mod = getDirectProvider(id);
      if (!mod) return { status: 'unsupported' };
      const raw = await mod.watch(req.anilistId, req.audio ?? 'sub', req.episode, {
        media: {
          id: req.anilistId,
          idMal: req.malId ?? null,
          title: { english: req.titles[0] ?? null, romaji: req.titles[1] ?? null, native: null },
          synonyms: req.titles.slice(2),
          format: req.format ?? null,
          episodes: req.episodes ?? null,
          seasonYear: req.seasonYear ?? null,
        },
        anizip: null,
        allowAdult: true,
      });
      if (signal?.aborted) throw new Error('aborted');
      const playable = (raw ?? []).filter(isPlayableDirectStream);
      const sources = playable.map(toSource).filter((s): s is VaultSource => s != null);
      if (!sources.length) return { status: 'empty' };
      const seen = new Set<string>();
      const subtitles: VaultSubtitle[] = [];
      for (const s of playable) {
        for (const sub of s.subtitles ?? []) {
          if (sub.url && !seen.has(sub.url)) {
            seen.add(sub.url);
            subtitles.push(sub);
          }
        }
      }
      return { status: 'ok', sources, subtitles };
    },
  };
}
