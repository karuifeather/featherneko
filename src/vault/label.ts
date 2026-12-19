/**
 * The ONLY place the private area's user-visible name lives. Keep every other string neutral and
 * reference these constants. Never write explicit words in UI copy, except the one-time age
 * confirmation below (the legally relevant moment).
 */
export const VAULT_LABEL = 'Archive';
export const VAULT_SETTINGS_SUBTITLE = 'A separate, locked space with its own library.';
export const VAULT_LOCK_PROMPT = `Unlock ${VAULT_LABEL}`;

/** One-time confirmation shown when the setting is first enabled. */
export const VAULT_AGE_CONFIRM = {
  title: `Enable ${VAULT_LABEL}?`,
  message:
    `${VAULT_LABEL} contains mature (18+) titles. Confirm that you are at least 18 years old. ` +
    'It is kept locked, separate from the rest of the app, and sends no notifications.',
  confirm: 'I am 18 or older',
  cancel: 'Cancel',
} as const;

export const VAULT_DISABLE_CONFIRM = {
  title: `Turn off ${VAULT_LABEL}?`,
  message: `Everything saved in ${VAULT_LABEL} (library, history, progress) will be permanently erased.`,
  confirm: 'Erase and turn off',
  cancel: 'Cancel',
} as const;

/** Neutral UI copy for the vault screens. Keep wording plain. */
export const VAULT_UI = {
  tabs: { home: 'Home', discover: 'Discover', search: 'Search', genres: 'Genres', library: 'Library' },
  rails: {
    trending: 'Trending',
    popular: 'Popular',
    top: 'Top rated',
    fresh: 'New',
    continue: 'Continue watching',
    forYou: 'For you',
    more: 'More like this',
  },
  seeAll: 'See all',
  retry: 'Retry',
  loading: 'Loading…',
  loadFailed: 'Could not load. Pull to retry.',
  empty: 'Nothing here yet.',
  noResults: 'No results. Try different filters.',
  backToHome: 'Back',
  search: {
    placeholder: 'Search titles',
    recent: 'Recent searches',
    clear: 'Clear',
    filters: 'Filters',
    genre: 'Genre',
    tags: 'Tags',
    year: 'Year',
    sort: 'Sort by',
    reset: 'Reset filters',
    any: 'Any',
  },
  sort: {
    POPULARITY_DESC: 'Popular',
    SCORE_DESC: 'Top rated',
    TRENDING_DESC: 'Trending',
    START_DATE_DESC: 'Newest',
  },
  genres: {
    title: 'Browse genres',
    popularTags: 'Popular tags',
    allGenres: 'All genres',
    trending: 'Popular right now',
    moreGenres: 'More genres',
    sections: {
      relationships: 'Relationships',
      characters: 'Characters',
      scenarios: 'Scenarios',
      settings: 'Settings',
      stories: 'Stories',
    },
  },
  library: {
    title: 'Library',
    all: 'All',
    watching: 'Watching',
    plan: 'Plan to watch',
    completed: 'Completed',
    dropped: 'Dropped',
    history: 'History',
    emptyList: 'Your library is empty.',
    emptyHistory: 'Nothing watched yet.',
    clearHistory: 'Clear history',
    remove: 'Remove',
    hidden: 'Hidden titles',
    restore: 'Restore',
    emptyHidden: 'No hidden titles.',
    untitled: 'Hidden title',
    episodeShort: 'Ep',
  },
  discover: {
    forYou: 'For you',
    surprise: 'Surprise',
    like: 'Like',
    undo: 'Undo',
    dismissed: 'Hidden from your feed',
    liked: 'Liked',
    saved: 'Added to library',
    seen: 'Marked completed',
    endTitle: 'You have seen it all',
    endBody: 'Try Surprise for something different.',
    reasonLiked: 'Because of your likes',
    reasonGenre: (g: string) => `More ${g}`,
    reasonTop: 'Highly rated',
    reasonTrending: 'Trending now',
    reasonWild: 'Something different',
    reasonPopular: 'Popular pick',
  },
  details: {
    synopsis: 'Synopsis',
    episodes: 'Episodes',
    related: 'More like this',
    addToLibrary: 'Add to library',
    inLibrary: 'In library',
    watch: 'Watch',
    resume: (ep: number) => `Resume Ep ${ep}`,
    start: (ep: number) => `Start Ep ${ep}`,
    notYetReleased: 'Not yet released',
    like: 'Like',
    liked: 'Liked',
    notFound: 'Title not available.',
    genres: 'Genres',
    tags: 'Tags',
    studio: 'Studio',
    upcoming: 'Upcoming',
    airing: 'Airing',
    finished: 'Finished',
    status: 'Status',
    unknownEpisodes: 'Episode list unavailable.',
  },
} as const;

/** Neutral copy for the vault playback settings screen. */
export const VAULT_PLAYBACK_SETTINGS_UI = {
  title: 'Playback',
  openA11y: 'Playback settings',
  sourcesHeader: 'Sources',
  sourcesHint: 'Tried in this order. Turn off any you do not want used.',
  autoNext: 'Play next episode automatically',
  autoNextSub: 'Continue when an episode ends',
  healthy: 'Working',
  cooling: (t: string) => `Paused, retry in ${t}`,
  resetHealth: 'Reset status',
  resetAllHealth: 'Reset status for all',
  moveUp: 'Move up',
  moveDown: 'Move down',
  resetDefaults: 'Reset to defaults',
  resetDefaultsConfirm: 'Restore the default order and settings?',
  cancel: 'Cancel',
  reset: 'Reset',
  none: 'No sources available.',
} as const;
