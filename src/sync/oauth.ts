/** Pure OAuth helpers: authorize URLs, redirect parsing, PKCE verifier. */

export const ANILIST_AUTHORIZE_URL = 'https://anilist.co/api/v2/oauth/authorize';
export const MAL_AUTHORIZE_URL = 'https://myanimelist.net/v1/oauth2/authorize';
export const MAL_TOKEN_URL = 'https://myanimelist.net/v1/oauth2/token';

/** Path (under the app scheme) each provider redirects to. Must match what is registered. */
export const REDIRECT_PATHS = {
  anilist: 'oauth/anilist',
  mal: 'oauth/mal',
} as const;

/** Query + fragment params of a redirect URL (fragment wins on conflicts). */
export function parseRedirectParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const hashIdx = url.indexOf('#');
  const beforeHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const hash = hashIdx >= 0 ? url.slice(hashIdx + 1) : '';
  const qIdx = beforeHash.indexOf('?');
  const query = qIdx >= 0 ? beforeHash.slice(qIdx + 1) : '';
  for (const part of [query, hash]) {
    for (const pair of part.split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const k = decodeURIComponent((eq >= 0 ? pair.slice(0, eq) : pair).replace(/\+/g, ' '));
      const v = eq >= 0 ? decodeURIComponent(pair.slice(eq + 1).replace(/\+/g, ' ')) : '';
      if (k) out[k] = v;
    }
  }
  return out;
}

export type ImplicitResult = { ok: true; accessToken: string; expiresAt?: number } | { ok: false; error: string };

/** AniList implicit grant: token arrives as `#access_token=...&token_type=Bearer&expires_in=...`. */
export function parseImplicitRedirect(url: string, now: number): ImplicitResult {
  const p = parseRedirectParams(url);
  if (p.error) return { ok: false, error: p.error_description || p.error };
  if (!p.access_token) return { ok: false, error: 'No access token in redirect' };
  const exp = Number(p.expires_in);
  return {
    ok: true,
    accessToken: p.access_token,
    expiresAt: Number.isFinite(exp) && exp > 0 ? now + exp * 1000 : undefined,
  };
}

export function anilistAuthorizeUrl(clientId: string): string {
  // Implicit grant: AniList redirects to the URI registered for this client.
  return `${ANILIST_AUTHORIZE_URL}?client_id=${encodeURIComponent(clientId)}&response_type=token`;
}

const PKCE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

/**
 * PKCE code verifier from random bytes (RFC 7636: 43-128 unreserved chars).
 * MAL only supports `plain`, so the challenge equals the verifier.
 */
export function makeCodeVerifier(bytes: Uint8Array, length = 128): string {
  const len = Math.max(43, Math.min(128, length));
  let out = '';
  for (let i = 0; i < len; i++) out += PKCE_CHARS[bytes[i % bytes.length] % PKCE_CHARS.length];
  return out;
}

export function malAuthorizeUrl(opts: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
}): string {
  const q = [
    ['response_type', 'code'],
    ['client_id', opts.clientId],
    ['redirect_uri', opts.redirectUri],
    ['code_challenge', opts.codeChallenge],
    ['code_challenge_method', 'plain'],
    ['state', opts.state],
  ]
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&');
  return `${MAL_AUTHORIZE_URL}?${q}`;
}

export function formEncode(body: Record<string, string | number | boolean | undefined>): string {
  return Object.entries(body)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}
