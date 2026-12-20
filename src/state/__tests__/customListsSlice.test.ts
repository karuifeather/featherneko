jest.mock('@reduxjs/toolkit', () => ({
  createSlice: ({ name, initialState, reducers }: any) => {
    const actions: Record<string, any> = {};
    Object.keys(reducers).forEach((k) => {
      actions[k] = (payload?: unknown) => ({ type: `${name}/${k}`, payload });
    });
    const reducer = (state: any = initialState, action: any) => {
      const key = String(action.type).split('/')[1];
      if (!reducers[key]) return state;
      const draft = JSON.parse(JSON.stringify(state));
      const out = reducers[key](draft, action);
      return out === undefined ? draft : out;
    };
    return { actions, reducer };
  },
}));

import reducer, {
  addToList,
  cleanListName,
  createList,
  deleteList,
  initialCustomListsState,
  listIdsContaining,
  moveList,
  moveListItem,
  newListId,
  removeFromList,
  renameList,
} from '../customListsSlice';

const run = (...actions: any[]) => actions.reduce((s, a) => reducer(s, a), initialCustomListsState);
const anime = (malId: number) => ({ malId, title: `T${malId}`, coverImage: `c${malId}`, titleEnglish: `E${malId}` });

describe('customListsSlice', () => {
  it('creates lists with trimmed names and ignores blanks / duplicate ids', () => {
    const s = run(
      createList({ id: 'a', name: '  Comfy   rewatch ', emoji: '🍵', createdAt: 5 }),
      createList({ id: 'a', name: 'Dup' }),
      createList({ id: 'b', name: '   ' })
    );
    expect(s.lists).toEqual([{ id: 'a', name: 'Comfy rewatch', emoji: '🍵', createdAt: 5, itemIds: [] }]);
  });

  it('can create a list with a first anime (inline create)', () => {
    const s = run(createList({ id: 'a', name: 'Friends', anime: anime(1) }));
    expect(s.lists[0].itemIds).toEqual([1]);
    expect(s.animeById['1']).toEqual({ malId: 1, title: 'T1', coverImage: 'c1', titleEnglish: 'E1' });
  });

  it('adds without duplicates (newest first) and removes', () => {
    let s = run(createList({ id: 'a', name: 'A' }), addToList({ listId: 'a', anime: anime(1) }), addToList({ listId: 'a', anime: anime(2) }));
    s = reducer(s, addToList({ listId: 'a', anime: { ...anime(1), title: 'New' } }));
    expect(s.lists[0].itemIds).toEqual([2, 1]);
    expect(s.animeById['1'].title).toBe('New');
    s = reducer(s, removeFromList({ listId: 'a', malId: 1 }));
    expect(s.lists[0].itemIds).toEqual([2]);
    expect(s.animeById['1']).toBeUndefined();
  });

  it('ignores adds to unknown lists', () => {
    const s = run(addToList({ listId: 'x', anime: anime(1) }));
    expect(s.animeById).toEqual({});
  });

  it('keeps card data while another list still references it', () => {
    let s = run(
      createList({ id: 'a', name: 'A', anime: anime(1) }),
      createList({ id: 'b', name: 'B', anime: anime(1) })
    );
    s = reducer(s, deleteList('a'));
    expect(s.lists.map((l: any) => l.id)).toEqual(['b']);
    expect(s.animeById['1']).toBeDefined();
    s = reducer(s, removeFromList({ listId: 'b', malId: 1 }));
    expect(s.animeById).toEqual({});
  });

  it('renames, sets and clears the emoji', () => {
    let s = run(createList({ id: 'a', name: 'A', emoji: '🍵' }));
    s = reducer(s, renameList({ id: 'a', name: 'B' }));
    expect(s.lists[0]).toMatchObject({ name: 'B', emoji: '🍵' });
    s = reducer(s, renameList({ id: 'a', name: '  ', emoji: null }));
    expect(s.lists[0].name).toBe('B');
    expect(s.lists[0].emoji).toBeUndefined();
  });

  it('reorders lists and items, clamping at the ends', () => {
    let s = run(
      createList({ id: 'a', name: 'A' }),
      createList({ id: 'b', name: 'B' }),
      createList({ id: 'c', name: 'C' })
    );
    s = reducer(s, moveList({ id: 'c', delta: -1 }));
    expect(s.lists.map((l: any) => l.id)).toEqual(['a', 'c', 'b']);
    s = reducer(s, moveList({ id: 'a', delta: -1 }));
    expect(s.lists.map((l: any) => l.id)).toEqual(['a', 'c', 'b']);

    s = run(createList({ id: 'a', name: 'A' }), addToList({ listId: 'a', anime: anime(1) }), addToList({ listId: 'a', anime: anime(2) }), addToList({ listId: 'a', anime: anime(3) }));
    expect(s.lists[0].itemIds).toEqual([3, 2, 1]);
    s = reducer(s, moveListItem({ listId: 'a', malId: 3, delta: 1 }));
    expect(s.lists[0].itemIds).toEqual([2, 3, 1]);
    s = reducer(s, moveListItem({ listId: 'a', malId: 1, delta: 1 }));
    expect(s.lists[0].itemIds).toEqual([2, 3, 1]);
  });

  it('tolerates a partially rehydrated state', () => {
    const s = reducer({} as any, createList({ id: 'a', name: 'A', anime: anime(1) }));
    expect(s.lists).toHaveLength(1);
    expect(listIdsContaining(s, 1)).toEqual(['a']);
    expect(listIdsContaining(undefined, 1)).toEqual([]);
  });

  it('helpers', () => {
    expect(cleanListName('x'.repeat(100))).toHaveLength(40);
    expect(newListId(1)).not.toBe(newListId(1));
  });
});
