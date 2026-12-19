import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export interface InboxItem {
  /** `${malId}:${episode}` */
  id: string;
  malId: number;
  anilistId?: number;
  /** Legacy/fallback display string; prefer getDisplayTitle() with the two fields below. */
  title: string;
  titleEnglish?: string;
  titleRomaji?: string;
  coverImage?: string;
  episode: number;
  /** Unix seconds the episode aired */
  airingAt: number;
  /** ms epoch when we noticed it */
  createdAt: number;
  read: boolean;
}

interface NotificationsState {
  items: InboxItem[];
  /** malId -> latest episode number already accounted for */
  lastAired: Record<string, number>;
}

export const MAX_INBOX_ITEMS = 100;

const initialState: NotificationsState = { items: [], lastAired: {} };

const notificationsSlice = createSlice({
  name: 'notifications',
  initialState,
  reducers: {
    recordAiredEpisodes: (
      state,
      action: PayloadAction<{ baseline: Record<string, number>; fresh: InboxItem[] }>
    ) => {
      state.lastAired = { ...(state.lastAired ?? {}), ...action.payload.baseline };
      const items = state.items ?? [];
      const have = new Set(items.map((i) => i.id));
      const added = action.payload.fresh.filter((i) => !have.has(i.id));
      state.items = [...added, ...items]
        .sort((a, b) => b.createdAt - a.createdAt || b.airingAt - a.airingAt)
        .slice(0, MAX_INBOX_ITEMS);
    },
    markNotificationRead: (state, action: PayloadAction<string>) => {
      const it = (state.items ?? []).find((i) => i.id === action.payload);
      if (it) it.read = true;
    },
    markAllNotificationsRead: (state) => {
      for (const i of state.items ?? []) i.read = true;
    },
    removeNotification: (state, action: PayloadAction<string>) => {
      state.items = (state.items ?? []).filter((i) => i.id !== action.payload);
    },
    clearNotifications: (state) => {
      state.items = [];
    },
  },
});

export const {
  recordAiredEpisodes,
  markNotificationRead,
  markAllNotificationsRead,
  removeNotification,
  clearNotifications,
} = notificationsSlice.actions;
export default notificationsSlice.reducer;

export const selectUnreadCount = (s: { notifications?: NotificationsState }): number =>
  (s.notifications?.items ?? []).filter((i) => !i.read).length;
