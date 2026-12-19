/** Route helpers for the vault. The watch route is owned by the playback module. */
export const vaultDetailHref = (anilistId: number) => `/(root)/vault/anime/${anilistId}` as never;
export const vaultGenreHref = (name: string, kind: 'genre' | 'tag' | 'list' = 'genre') =>
  `/(root)/vault/genre/${encodeURIComponent(name)}?kind=${kind}` as never;
export const vaultWatchHref = (anilistId: number, episode: number) =>
  `/(root)/vault/watch/${anilistId}?episode=${episode}` as never;
