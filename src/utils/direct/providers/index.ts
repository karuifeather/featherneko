import type { DirectProviderId, DirectProviderMeta, DirectProviderModule } from '@/utils/direct/types';
import { anibdProvider } from './anibd';
import { anikotoProvider } from './anikoto';
import { animeggProvider } from './animegg';
import { animeonsenProvider } from './animeonsen';
import { aninekoProvider } from './anineko';
import { aniwavesProvider } from './aniwaves';
import { anizoneProvider } from './anizone';
import { kaaProvider } from './kaa';
import { mkissaProvider } from './mkissa';
import { reanimeProvider } from './reanime';

export const DIRECT_PROVIDER_CATALOG: DirectProviderMeta[] = [
  {
    id: 'anineko',
    name: 'AniNeko',
    description: 'Fast HLS streaming (sub & dub)',
    defaultEnabled: true,
    supportsDub: true,
    streamTypes: ['hls'],
  },
  {
    id: 'anizone',
    name: 'AniZone',
    description: 'HLS streams with soft VTT subtitles (sub)',
    defaultEnabled: true,
    supportsDub: false,
    streamTypes: ['hls'],
  },
  {
    id: 'anikoto',
    name: 'AniKoto',
    description: 'MegaPlay HLS + subtitles (sub & dub)',
    defaultEnabled: true,
    supportsDub: true,
    streamTypes: ['hls'],
  },
  {
    id: 'reanime',
    name: 'ReAnime',
    description: 'FlixCloud HLS streams + subtitles (sub & dub)',
    defaultEnabled: true,
    supportsDub: true,
    streamTypes: ['hls'],
  },
  {
    id: 'aniwaves',
    name: 'AniWaves',
    description: 'Vidplay / MegaPlay HLS & MP4 (sub & dub)',
    defaultEnabled: true,
    supportsDub: true,
    streamTypes: ['hls', 'mp4'],
  },
  {
    id: 'kaa',
    name: 'KickAssAnime',
    description: 'Fast JSON API HLS streams (sub & dub)',
    defaultEnabled: true,
    supportsDub: true,
    streamTypes: ['hls'],
  },
  {
    id: 'anibd',
    name: 'AniBD',
    description: 'AniList-keyed HLS extractor (sub)',
    defaultEnabled: true,
    supportsDub: false,
    streamTypes: ['hls'],
  },
  {
    id: 'animegg',
    name: 'AnimeGG',
    description: 'Direct MP4 & HLS sources (sub & dub)',
    defaultEnabled: true,
    supportsDub: true,
    streamTypes: ['mp4', 'hls'],
  },
  {
    id: 'mkissa',
    name: 'MKissa',
    description: 'AllAnime-backed HLS & MP4 (sub & dub)',
    defaultEnabled: true,
    supportsDub: true,
    streamTypes: ['hls', 'mp4'],
  },
  {
    id: 'animeonsen',
    name: 'AnimeOnsen',
    description: 'DASH streams with VTT subtitles (sub, Android)',
    defaultEnabled: true,
    supportsDub: false,
    streamTypes: ['dash'],
  },
];

export const DEFAULT_DIRECT_PROVIDERS: DirectProviderId[] = DIRECT_PROVIDER_CATALOG.filter(
  (p) => p.defaultEnabled
).map((p) => p.id);

const PROVIDER_MAP: Record<DirectProviderId, DirectProviderModule> = {
  anineko: aninekoProvider,
  anizone: anizoneProvider,
  anikoto: anikotoProvider,
  reanime: reanimeProvider,
  aniwaves: aniwavesProvider,
  kaa: kaaProvider,
  anibd: anibdProvider,
  animegg: animeggProvider,
  mkissa: mkissaProvider,
  animeonsen: animeonsenProvider,
};

export function getDirectProvider(id: DirectProviderId): DirectProviderModule | null {
  return PROVIDER_MAP[id] ?? null;
}

export function getDirectProviderMeta(id: DirectProviderId): DirectProviderMeta | undefined {
  return DIRECT_PROVIDER_CATALOG.find((p) => p.id === id);
}
