import { createSlice } from '@reduxjs/toolkit';

interface UserState {
  hasSeenOnboarding: boolean;
}

const initialState: UserState = {
  hasSeenOnboarding: false,
};

const userSlice = createSlice({
  name: 'user',
  initialState,
  reducers: {
    completeOnboarding: (state) => {
      state.hasSeenOnboarding = true;
    },
  },
});

export const { completeOnboarding } = userSlice.actions;
export default userSlice.reducer;
