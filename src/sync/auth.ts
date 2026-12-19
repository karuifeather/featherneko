/**
 * Interactive sign-in. Uses expo-web-browser's auth session (Custom Tabs / ASWebAuthenticationSession
 * / popup on web) and returns once the provider redirects back to `<scheme>://oauth/<provider>`.
 */
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { getRandomBytes } from 'expo-crypto';
import { ANILIST_CLIENT_ID, MAL_OAUTH_CLIENT_ID, PROVIDER_LABEL } from './config';
import {
  anilistAuthorizeUrl,
  formEncode,
  makeCodeVerifier,
  malAuthorizeUrl,
  MAL_TOKEN_URL,
  parseImplicitRedirect,
  parseRedirectParams,
  REDIRECT_PATHS,
} from './oauth';
import { parseMalTokenResponse } from './providers';
import type { StoredToken } from './tokenStore';
import type { SyncProviderId } from './types';

export type AuthResult = { ok: true; token: StoredToken } | { ok: false; error: string; cancelled?: boolean };

/** The redirect URI to register with the provider (featherneko://oauth/<p> in dev/release builds). */
export function redirectUriFor(p: SyncProviderId): string {
  return Linking.createURL(REDIRECT_PATHS[p]);
}

async function openSession(url: string, redirect: string): Promise<{ url?: string; cancelled: boolean }> {
  const res = await WebBrowser.openAuthSessionAsync(url, redirect);
  if (res.type === 'success') return { url: res.url, cancelled: false };
  return { cancelled: true };
}

export async function signInAniList(): Promise<AuthResult> {
  if (!ANILIST_CLIENT_ID)
    return {
      ok: false,
      error: 'AniList client id is not configured (EXPO_PUBLIC_ANILIST_CLIENT_ID).',
    };
  const { url, cancelled } = await openSession(anilistAuthorizeUrl(ANILIST_CLIENT_ID), redirectUriFor('anilist'));
  if (cancelled || !url) return { ok: false, error: 'Sign-in cancelled', cancelled: true };
  const r = parseImplicitRedirect(url, Date.now());
  return r.ok
    ? {
        ok: true,
        token: { accessToken: r.accessToken, expiresAt: r.expiresAt },
      }
    : { ok: false, error: r.error };
}

export async function signInMal(): Promise<AuthResult> {
  if (!MAL_OAUTH_CLIENT_ID)
    return {
      ok: false,
      error: 'MyAnimeList client id is not configured (EXPO_PUBLIC_MAL_CLIENT_ID).',
    };
  const redirectUri = redirectUriFor('mal');
  const verifier = makeCodeVerifier(getRandomBytes(128));
  const state = makeCodeVerifier(getRandomBytes(32), 43);
  const { url, cancelled } = await openSession(
    malAuthorizeUrl({
      clientId: MAL_OAUTH_CLIENT_ID,
      redirectUri,
      codeChallenge: verifier,
      state,
    }),
    redirectUri
  );
  if (cancelled || !url) return { ok: false, error: 'Sign-in cancelled', cancelled: true };
  const p = parseRedirectParams(url);
  if (p.error) return { ok: false, error: p.message || p.error };
  if (p.state !== state) return { ok: false, error: 'State mismatch; try again.' };
  if (!p.code) return { ok: false, error: 'No authorization code in redirect' };
  try {
    const res = await fetch(MAL_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formEncode({
        client_id: MAL_OAUTH_CLIENT_ID,
        grant_type: 'authorization_code',
        code: p.code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
      }),
    });
    if (!res.ok)
      return {
        ok: false,
        error: `${PROVIDER_LABEL.mal} token exchange failed (HTTP ${res.status})`,
      };
    return {
      ok: true,
      token: parseMalTokenResponse(await res.json(), Date.now()),
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message : 'Token exchange failed',
    };
  }
}

export function signIn(p: SyncProviderId): Promise<AuthResult> {
  return p === 'anilist' ? signInAniList() : signInMal();
}
