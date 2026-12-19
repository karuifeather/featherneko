import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { pushRecentSearch } from '@/utils/animeUi';

interface SearchHistoryState {
  recent: string[];
}

const initialState: SearchHistoryState = { recent: [] };

const searchHistorySlice = createSlice({
  name: 'searchHistory',
  initialState,
  reducers: {
    addRecentSearch: (state, action: PayloadAction<string>) => {
      state.recent = pushRecentSearch(state.recent ?? [], action.payload);
    },
    removeRecentSearch: (state, action: PayloadAction<string>) => {
      state.recent = (state.recent ?? []).filter((s) => s !== action.payload);
    },
    clearRecentSearches: (state) => {
      state.recent = [];
    },
  },
});

export const { addRecentSearch, removeRecentSearch, clearRecentSearches } =
  searchHistorySlice.actions;
export default searchHistorySlice.reducer;
