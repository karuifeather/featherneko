import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { DownloadRecord, DownloadsState } from '@/downloads/types';
import { downloadIdFor } from '@/downloads/paths';

const initialState: DownloadsState = { items: {} };

const downloadsSlice = createSlice({
  name: 'downloads',
  initialState,
  reducers: {
    upsertDownload(state, action: PayloadAction<DownloadRecord>) {
      state.items[action.payload.id] = action.payload;
    },
    updateDownload(state, action: PayloadAction<{ id: string; patch: Partial<DownloadRecord> }>) {
      const cur = state.items[action.payload.id];
      if (!cur) return;
      state.items[action.payload.id] = { ...cur, ...action.payload.patch, updatedAt: Date.now() };
    },
    removeDownload(state, action: PayloadAction<string>) {
      delete state.items[action.payload];
    },
  },
});

export const { upsertDownload, updateDownload, removeDownload } = downloadsSlice.actions;
export default downloadsSlice.reducer;

type WithDownloads = { downloads?: DownloadsState };
const EMPTY: Record<string, DownloadRecord> = {};

export const selectDownloadItems = (state: WithDownloads): Record<string, DownloadRecord> =>
  state.downloads?.items ?? EMPTY;

export const selectDownload = (state: WithDownloads, malId: number, episodeNumber: number): DownloadRecord | null =>
  state.downloads?.items?.[downloadIdFor(malId, episodeNumber)] ?? null;
