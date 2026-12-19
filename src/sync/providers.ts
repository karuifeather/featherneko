/**
 * Remote list providers (AniList GraphQL, MAL REST v2), normalized to RemoteEntry.
 * Every request goes through a per-provider Bottleneck limiter (AniList: 90/min nominal, 30/min
 * when degraded => ~1 req / 2.1s).
 */
import Bottleneck from 'bottleneck';
import type { ProviderUser, RemoteEntry, SavePayload, SaveResult, SyncProviderId } from './types';
import type { StoredToken } from './tokenStore';
import { anilistTimeToMs, isoToMs, malToRemoteStatus, remoteToMalStatus } from './status';
import { formEncode, MAL_TOKEN_URL } from './oauth';
import { SyncHttpError, retryAfterMs, syncFetch } from './http';
import { MAL_OAUTH_CLIENT_ID } from './config';
import type { RemoteStatus } from './types';

export interface ProviderCtx {
  token: string;
  userId?: number;
}

export interface SyncProvider {
  id: SyncProviderId;
  fetchViewer(ctx: ProviderCtx): Promise<ProviderUser>;
  fetchList(ctx: ProviderCtx): Promise<{ entries: RemoteEntry[]; skipped: number }>;
  save(ctx: ProviderCtx, p: SavePayload): Promise<SaveResult>;
  remove(ctx: ProviderCtx, p: { malId: number; mediaId?: number; entryId?: number }): Promise<void>;
  refresh?(t: StoredToken): Promise<StoredToken>;
}

// ---------------- AniList ----------------

const ANILIST_URL = 'https://graphql.anilist.co';
const anilistLimiter = new Bottleneck({ maxConcurrent: 1, minTime: 2100 });

async function anilistGql<T>(token: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  return anilistLimiter.schedule(async () => {
    const res = await syncFetch(ANILIST_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    const json = (await res.json().catch(() => null)) as {
      data?: T;
      errors?: { message: string; status?: number }[];
    } | null;
    if (!res.ok || json?.errors?.length) {
      const status = res.ok ? (json?.errors?.[0]?.status ?? 400) : res.status;
      throw new SyncHttpError(json?.errors?.[0]?.message ?? `AniList HTTP ${res.status}`, status, retryAfterMs(res));
    }
    return json!.data as T;
  });
}

interface AlEntry {
  id: number;
  status: RemoteStatus;
  progress: number | null;
  updatedAt: number | null;
  media: {
    id: number;
    idMal: number | null;
    title?: { romaji?: string; english?: string };
    coverImage?: { large?: string };
  };
}

const AL_ENTRY_FIELDS = 'id status progress updatedAt';

export const anilistProvider: SyncProvider = {
  id: 'anilist',
  async fetchViewer({ token }) {
    const d = await anilistGql<{
      Viewer: { id: number; name: string; avatar?: { medium?: string } };
    }>(token, 'query { Viewer { id name avatar { medium } } }');
    return {
      id: d.Viewer.id,
      name: d.Viewer.name,
      avatar: d.Viewer.avatar?.medium,
    };
  },
  async fetchList({ token, userId }) {
    if (!userId) throw new SyncHttpError('Missing AniList user id', 401);
    const d = await anilistGql<{
      MediaListCollection: { lists: { entries: AlEntry[] }[] };
    }>(
      token,
      `query ($userId: Int) { MediaListCollection(userId: $userId, type: ANIME) { lists { entries {
        ${AL_ENTRY_FIELDS} media { id idMal title { romaji english } coverImage { large } } } } } }`,
      { userId }
    );
    const seen = new Set<number>();
    const entries: RemoteEntry[] = [];
    let skipped = 0;
    for (const list of d.MediaListCollection?.lists ?? []) {
      for (const e of list.entries ?? []) {
        if (seen.has(e.id)) continue; // same entry can sit in several custom lists
        seen.add(e.id);
        if (!e.media?.idMal) {
          skipped++;
          continue;
        }
        entries.push({
          malId: e.media.idMal,
          mediaId: e.media.id,
          entryId: e.id,
          status: e.status,
          progress: e.progress ?? 0,
          updatedAt: anilistTimeToMs(e.updatedAt),
          title: e.media.title?.english || e.media.title?.romaji,
          coverImage: e.media.coverImage?.large,
        });
      }
    }
    return { entries, skipped };
  },
  async save({ token }, p) {
    let mediaId = p.mediaId;
    if (!mediaId) {
      const d = await anilistGql<{ Media: { id: number } | null }>(
        token,
        'query ($idMal: Int) { Media(idMal: $idMal, type: ANIME) { id } }',
        { idMal: p.malId }
      );
      mediaId = d.Media?.id;
      if (!mediaId) throw new SyncHttpError(`No AniList media for MAL ${p.malId}`, 404);
    }
    const d = await anilistGql<{
      SaveMediaListEntry: {
        id: number;
        status: RemoteStatus;
        progress: number;
        updatedAt: number;
      };
    }>(
      token,
      `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int) {
        SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress) { ${AL_ENTRY_FIELDS} } }`,
      { mediaId, status: p.status, progress: p.progress }
    );
    const e = d.SaveMediaListEntry;
    return {
      mediaId,
      entryId: e.id,
      status: e.status,
      progress: e.progress ?? p.progress,
      updatedAt: anilistTimeToMs(e.updatedAt) || Date.now(),
    };
  },
  async remove({ token, userId }, p) {
    let entryId = p.entryId;
    if (!entryId && p.mediaId && userId) {
      try {
        const d = await anilistGql<{ MediaList: { id: number } | null }>(
          token,
          'query ($userId: Int, $mediaId: Int) { MediaList(userId: $userId, mediaId: $mediaId) { id } }',
          { userId, mediaId: p.mediaId }
        );
        entryId = d.MediaList?.id;
      } catch (e) {
        if (e instanceof SyncHttpError && e.status === 404) return; // not on the list
        throw e;
      }
    }
    if (!entryId) return; // nothing known remotely
    await anilistGql(token, 'mutation ($id: Int) { DeleteMediaListEntry(id: $id) { deleted } }', { id: entryId });
  },
};

// ---------------- MyAnimeList ----------------

const MAL_API = 'https://api.myanimelist.net/v2';
const malLimiter = new Bottleneck({ maxConcurrent: 1, minTime: 1000 });

async function malRequest<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  return malLimiter.schedule(async () => {
    const res = await syncFetch(path.startsWith('http') ? path : `${MAL_API}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) throw new SyncHttpError(`MAL HTTP ${res.status}`, res.status, retryAfterMs(res));
    if (res.status === 204) return undefined as T;
    return (await res.json().catch(() => undefined)) as T;
  });
}

interface MalListStatus {
  status: string;
  num_episodes_watched?: number;
  is_rewatching?: boolean;
  updated_at?: string;
}

export const malProvider: SyncProvider = {
  id: 'mal',
  async fetchViewer({ token }) {
    const u = await malRequest<{ id: number; name: string; picture?: string }>(token, '/users/@me');
    return { id: u.id, name: u.name, avatar: u.picture };
  },
  async fetchList({ token }) {
    const entries: RemoteEntry[] = [];
    let url: string | undefined = `${MAL_API}/users/@me/animelist?fields=list_status&limit=1000&nsfw=true`;
    for (let page = 0; url && page < 20; page++) {
      const d: {
        data: {
          node: {
            id: number;
            title: string;
            main_picture?: { large?: string; medium?: string };
          };
          list_status: MalListStatus;
        }[];
        paging?: { next?: string };
      } = await malRequest(token, url);
      for (const { node, list_status: ls } of d.data ?? []) {
        entries.push({
          malId: node.id,
          status: malToRemoteStatus(ls.status, ls.is_rewatching),
          progress: ls.num_episodes_watched ?? 0,
          updatedAt: isoToMs(ls.updated_at),
          title: node.title,
          coverImage: node.main_picture?.large ?? node.main_picture?.medium,
        });
      }
      url = d.paging?.next;
    }
    return { entries, skipped: 0 };
  },
  async save({ token }, p) {
    const m = remoteToMalStatus(p.status);
    const ls = await malRequest<MalListStatus>(token, `/anime/${p.malId}/my_list_status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formEncode({
        status: m.status,
        is_rewatching: m.isRewatching,
        num_watched_episodes: p.progress,
      }),
    });
    return {
      status: ls ? malToRemoteStatus(ls.status, ls.is_rewatching) : p.status,
      progress: ls?.num_episodes_watched ?? p.progress,
      updatedAt: isoToMs(ls?.updated_at) || Date.now(),
    };
  },
  async remove({ token }, p) {
    try {
      await malRequest(token, `/anime/${p.malId}/my_list_status`, {
        method: 'DELETE',
      });
    } catch (e) {
      if (e instanceof SyncHttpError && e.status === 404) return;
      throw e;
    }
  },
  async refresh(t) {
    if (!t.refreshToken) throw new SyncHttpError('No refresh token', 401);
    const res = await syncFetch(MAL_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formEncode({
        client_id: MAL_OAUTH_CLIENT_ID,
        grant_type: 'refresh_token',
        refresh_token: t.refreshToken,
      }),
    });
    if (!res.ok) throw new SyncHttpError(`MAL refresh HTTP ${res.status}`, res.status === 400 ? 401 : res.status);
    return parseMalTokenResponse(await res.json(), Date.now());
  },
};

export function parseMalTokenResponse(
  j: { access_token?: string; refresh_token?: string; expires_in?: number },
  now: number
): StoredToken {
  if (!j?.access_token) throw new SyncHttpError('MAL token response missing access_token', 401);
  return {
    accessToken: j.access_token,
    refreshToken: j.refresh_token,
    expiresAt: j.expires_in ? now + j.expires_in * 1000 : undefined,
  };
}

export const PROVIDERS: Record<SyncProviderId, SyncProvider> = {
  anilist: anilistProvider,
  mal: malProvider,
};
