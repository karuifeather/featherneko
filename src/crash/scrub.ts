/**
 * Privacy scrubbing for crash reports. Pure: no Sentry / React imports so it can be unit-tested and
 * reused. Everything that leaves the device goes through scrubEvent / scrubBreadcrumb.
 *
 * What is removed:
 * - query strings and fragments of every URL (AniList `#access_token=`, OAuth `?code=`, debrid
 *   `apikey=` / `token=`, the local server's `?url=<provider url>`),
 * - the whole path of debrid hosts (download links are per-user secrets),
 * - `Bearer <token>`, `key=value` pairs with secret-looking keys, long opaque tokens,
 * - user, request headers / cookies / bodies.
 */

const FILTERED = '[Filtered]';

/** Any absolute URL, including the app's own `featherneko://` deep links. */
const URL_RE = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi;
const BEARER_RE = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/gi;
const SECRET_PARAM_RE =
  /\b(access_token|refresh_token|id_token|token|apikey|api_key|key|code|client_secret|secret|password|auth|agent)=([^&\s"'#]+)/gi;
/** Opaque API tokens (Real-Debrid / Torbox keys are 32+ alphanumerics, JWT parts are long too). */
const LONG_TOKEN_RE = /\b(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{32,}\b/g;

/** Hosts whose URL paths themselves carry per-user secrets (unrestricted download links). */
const SECRET_PATH_HOSTS = ['real-debrid.com', 'alldebrid.com', 'torbox.app', 'premiumize.me', 'debrid-link.com', 'debrid-link.fr'];

const VAULT_RE = /\bvault\b/i;

function isSecretPathHost(host: string): boolean {
  const h = host.toLowerCase();
  return SECRET_PATH_HOSTS.some((d) => h === d || h.endsWith(`.${d}`));
}

/** Drop query and fragment; drop the path too for debrid hosts. Unparseable input is returned cut at `?`/`#`. */
export function scrubUrl(url: string): string {
  const cut = url.search(/[?#]/);
  const hadExtra = cut >= 0;
  let base = hadExtra ? url.slice(0, cut) : url;
  const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/]*)(\/.*)?$/i.exec(base);
  if (m && m[3] && m[3] !== '/' && isSecretPathHost(m[2].replace(/^[^@]*@/, '').replace(/:\d+$/, ''))) {
    base = `${m[1]}${m[2]}/${FILTERED}`;
  }
  // Credentials in the authority (user:pass@host).
  base = base.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, `$1${FILTERED}@`);
  base = base.replace(LONG_TOKEN_RE, FILTERED);
  return hadExtra ? `${base}?${FILTERED}` : base;
}

/** Scrub free text: embedded URLs, auth headers, secret params, long tokens. */
export function scrubString(text: string): string {
  if (!text) return text;
  return text
    .replace(URL_RE, (u) => scrubUrl(u))
    .replace(BEARER_RE, (_m, scheme: string) => `${scheme} ${FILTERED}`)
    .replace(SECRET_PARAM_RE, (_m, k: string) => `${k}=${FILTERED}`)
    .replace(LONG_TOKEN_RE, FILTERED);
}

const SECRET_KEY_RE = /token|secret|password|apikey|api_key|authorization|cookie|^code$|^auth$/i;
const MAX_DEPTH = 8;

/** Deep-scrub any JSON-ish value. Values under secret-looking keys are replaced outright. */
export function scrubValue<T>(value: T, depth = 0): T {
  if (typeof value === 'string') return scrubString(value) as unknown as T;
  if (!value || typeof value !== 'object' || depth > MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEY_RE.test(k) && v != null && v !== '' ? FILTERED : scrubValue(v, depth + 1);
  }
  return out as T;
}

/** Minimal structural types (kept local so this file does not depend on Sentry). */
export interface ScrubBreadcrumb {
  type?: string;
  category?: string;
  message?: string;
  data?: Record<string, unknown>;
  [k: string]: unknown;
}

export interface ScrubEvent {
  message?: string;
  user?: unknown;
  server_name?: string;
  request?: { url?: string; query_string?: unknown; headers?: unknown; cookies?: unknown; data?: unknown; [k: string]: unknown };
  exception?: { values?: { value?: string; [k: string]: unknown }[] };
  breadcrumbs?: ScrubBreadcrumb[];
  extra?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  [k: string]: unknown;
}

/** True when a breadcrumb references the private area (route, URL or message). */
export function mentionsVault(b: ScrubBreadcrumb): boolean {
  if (b.message && VAULT_RE.test(b.message)) return true;
  const d = b.data;
  if (!d) return false;
  for (const k of ['url', 'to', 'from', 'route', 'path', 'pathname', 'screen']) {
    const v = d[k];
    if (typeof v === 'string' && VAULT_RE.test(v)) return true;
  }
  return false;
}

/** Scrub one breadcrumb; null drops it (anything touching the vault). */
export function scrubBreadcrumb<B extends ScrubBreadcrumb>(b: B, opts: { inVault?: boolean } = {}): B | null {
  if (opts.inVault || mentionsVault(b)) return null;
  const out = { ...b };
  if (typeof out.message === 'string') out.message = scrubString(out.message);
  if (out.data) out.data = scrubValue(out.data);
  return out;
}

/** Scrub a whole event in place-safe fashion (returns a new object). */
export function scrubEvent<E extends ScrubEvent>(event: E, opts: { inVault?: boolean } = {}): E {
  const out: E = { ...event };
  delete out.user;
  delete out.server_name;
  if (typeof out.message === 'string') out.message = scrubString(out.message);
  if (out.request) {
    const { url } = out.request;
    out.request = url ? { url: scrubUrl(url) } : {};
  }
  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((v) => (typeof v.value === 'string' ? { ...v, value: scrubString(v.value) } : v)),
    };
  }
  if (opts.inVault) {
    // A crash inside the private area carries no trail and no extra data at all.
    delete out.breadcrumbs;
    delete out.extra;
  } else {
    if (out.breadcrumbs) {
      out.breadcrumbs = out.breadcrumbs
        .map((b) => scrubBreadcrumb(b))
        .filter((b): b is ScrubBreadcrumb => b !== null);
    }
    if (out.extra) out.extra = scrubValue(out.extra);
  }
  if (out.tags) out.tags = scrubValue(out.tags);
  if (out.contexts) out.contexts = scrubValue(out.contexts);
  return out;
}
