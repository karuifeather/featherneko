import { mentionsVault, scrubBreadcrumb, scrubEvent, scrubString, scrubUrl, scrubValue } from '../scrub';

const RD_TOKEN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD';

describe('scrubUrl', () => {
  it('drops query strings and fragments', () => {
    expect(scrubUrl('https://api.alldebrid.com/v4/magnet/status?agent=x&apikey=secret')).toBe(
      'https://api.alldebrid.com/[Filtered]?[Filtered]'
    );
    expect(scrubUrl('https://example.com/watch/12?ep=3')).toBe('https://example.com/watch/12?[Filtered]');
    expect(scrubUrl('featherneko://oauth/anilist#access_token=abc&token_type=Bearer')).toBe(
      'featherneko://oauth/anilist?[Filtered]'
    );
    expect(scrubUrl('featherneko://oauth/mal?code=xyz&state=1')).toBe('featherneko://oauth/mal?[Filtered]');
  });

  it('hides local-server proxy targets', () => {
    expect(scrubUrl('http://127.0.0.1:8080/direct-fetch?url=https%3A%2F%2Fanineko.to%2Fwatch')).toBe(
      'http://127.0.0.1:8080/direct-fetch?[Filtered]'
    );
  });

  it('removes the path of debrid download links', () => {
    expect(scrubUrl('https://abc12.download.real-debrid.com/d/XYZ123/Episode%2001.mkv')).toBe(
      'https://abc12.download.real-debrid.com/[Filtered]'
    );
    expect(scrubUrl('https://api.torbox.app/v1/api/torrents/requestdl')).toBe('https://api.torbox.app/[Filtered]');
  });

  it('removes credentials and long tokens in the path', () => {
    expect(scrubUrl('https://user:pass@host.example/a')).toBe('https://[Filtered]@host.example/a');
    expect(scrubUrl(`https://host.example/files/${RD_TOKEN}/x`)).toBe('https://host.example/files/[Filtered]/x');
  });

  it('leaves plain URLs alone', () => {
    expect(scrubUrl('https://graphql.anilist.co')).toBe('https://graphql.anilist.co');
    expect(scrubUrl('https://anineko.to/watch/one-piece')).toBe('https://anineko.to/watch/one-piece');
  });
});

describe('scrubString', () => {
  it('scrubs URLs embedded in text', () => {
    expect(scrubString('HTTP 404 fetching https://anizone.to/anime/x?token=abc now')).toBe(
      'HTTP 404 fetching https://anizone.to/anime/x?[Filtered] now'
    );
  });

  it('redacts auth headers, secret params and long tokens', () => {
    expect(scrubString(`Authorization: Bearer ${RD_TOKEN}`)).toBe('Authorization: Bearer [Filtered]');
    expect(scrubString('failed with apikey=hunter2&x=1')).toBe('failed with apikey=[Filtered]&x=1');
    expect(scrubString('access_token=abc refresh_token=def')).toBe('access_token=[Filtered] refresh_token=[Filtered]');
    expect(scrubString(`token ${RD_TOKEN} rejected`)).toBe('token [Filtered] rejected');
  });

  it('keeps ordinary messages and long slugs without digits', () => {
    expect(scrubString("Cannot read property 'title' of undefined")).toBe("Cannot read property 'title' of undefined");
    expect(scrubString('the-quick-brown-fox-jumps-over-the-lazy-dog')).toBe('the-quick-brown-fox-jumps-over-the-lazy-dog');
  });
});

describe('scrubValue', () => {
  it('deep-scrubs nested objects and arrays, blanking secret keys', () => {
    const out = scrubValue({
      url: 'https://x.example/a?code=1',
      nested: { list: ['Bearer abc.def', { apiToken: 'secret', count: 3 }] },
      password: 'p',
      empty: '',
    });
    expect(out).toEqual({
      url: 'https://x.example/a?[Filtered]',
      nested: { list: ['Bearer [Filtered]', { apiToken: '[Filtered]', count: 3 }] },
      password: '[Filtered]',
      empty: '',
    });
  });
});

describe('breadcrumbs', () => {
  it('drops anything that mentions the vault', () => {
    expect(mentionsVault({ category: 'navigation', data: { to: '/(root)/vault/anime/1' } })).toBe(true);
    expect(scrubBreadcrumb({ category: 'navigation', data: { from: '/vault', to: '/home' } })).toBeNull();
    expect(scrubBreadcrumb({ message: 'Opened vault settings' })).toBeNull();
  });

  it('drops every breadcrumb while in the vault', () => {
    expect(scrubBreadcrumb({ category: 'touch', message: 'tap' }, { inVault: true })).toBeNull();
  });

  it('scrubs urls in http breadcrumbs', () => {
    expect(
      scrubBreadcrumb({ category: 'xhr', data: { url: 'https://api.real-debrid.com/rest/1.0/unrestrict/link?x=1', status_code: 200 } })
    ).toEqual({ category: 'xhr', data: { url: 'https://api.real-debrid.com/[Filtered]?[Filtered]', status_code: 200 } });
  });
});

describe('scrubEvent', () => {
  const event = {
    message: 'boom https://a.example/?apikey=1',
    user: { id: '42', email: 'me@example.com', ip_address: '1.2.3.4' },
    server_name: 'phone',
    request: { url: 'https://b.example/p?q=1', headers: { Authorization: 'Bearer x' }, cookies: { s: '1' }, data: 'body' },
    exception: { values: [{ type: 'Error', value: `Bearer ${RD_TOKEN} invalid` }] },
    breadcrumbs: [
      { category: 'navigation', data: { to: '/vault' } },
      { category: 'console', message: 'GET https://c.example/x#access_token=t' },
    ],
    extra: { link: 'https://d.example/?token=1' },
    tags: { route: 'home' },
  };

  it('removes user, request extras and tokens', () => {
    const out = scrubEvent(event);
    expect(out.user).toBeUndefined();
    expect(out.server_name).toBeUndefined();
    expect(out.request).toEqual({ url: 'https://b.example/p?[Filtered]' });
    expect(out.message).toBe('boom https://a.example/?[Filtered]');
    expect(out.exception?.values?.[0].value).toBe('Bearer [Filtered] invalid');
    expect(out.breadcrumbs).toEqual([{ category: 'console', message: 'GET https://c.example/x?[Filtered]' }]);
    expect(out.extra).toEqual({ link: 'https://d.example/?[Filtered]' });
    expect(out.tags).toEqual({ route: 'home' });
    // input not mutated
    expect(event.user.id).toBe('42');
  });

  it('strips breadcrumbs and extra entirely for crashes in the vault', () => {
    const out = scrubEvent(event, { inVault: true });
    expect(out.breadcrumbs).toBeUndefined();
    expect(out.extra).toBeUndefined();
  });
});
