jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const reducer = (state: any = initialState, action: any) => {
      const key = String(action.type).split('/')[1];
      if (!reducers[key]) return state;
      const draft = JSON.parse(JSON.stringify(state));
      reducers[key](draft, action);
      return draft;
    };
    return { actions, reducer };
  },
}));

import reducer, {
  recordAiredEpisodes,
  markNotificationRead,
  markAllNotificationsRead,
  selectUnreadCount,
  type InboxItem,
} from '../notificationsSlice';

const item = (malId: number, episode: number, createdAt = 1): InboxItem => ({
  id: `${malId}:${episode}`,
  malId,
  title: 'T',
  episode,
  airingAt: 1,
  createdAt,
  read: false,
});

describe('notificationsSlice', () => {
  it('records, dedupes by id, tracks baseline and unread count', () => {
    let s = reducer(undefined, recordAiredEpisodes({ baseline: { '1': 2 }, fresh: [item(1, 2)] }));
    s = reducer(s, recordAiredEpisodes({ baseline: { '1': 2 }, fresh: [item(1, 2), item(2, 5, 2)] }));
    expect(s.items.map((i: InboxItem) => i.id)).toEqual(['2:5', '1:2']);
    expect(s.lastAired).toEqual({ '1': 2 });
    expect(selectUnreadCount({ notifications: s })).toBe(2);
    s = reducer(s, markNotificationRead('2:5'));
    expect(selectUnreadCount({ notifications: s })).toBe(1);
    s = reducer(s, markAllNotificationsRead());
    expect(selectUnreadCount({ notifications: s })).toBe(0);
  });
});
