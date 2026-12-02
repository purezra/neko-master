import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBackendVersions } from './backend-versions.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('backend versions', () => {
  it('returns the live Mihomo version and separately recorded Nikki packages', async () => {
    vi.stubEnv('BACKEND_RECORDED_VERSIONS', JSON.stringify({
      'clash@http://router.test:9090': { Nikki: '2026.10.10-r1', 'luci-app-nikki': '1.26.2-r1' },
    }));
    const fetch = vi.fn(async () => Response.json({ meta: true, version: 'v1.19.32' }));
    vi.stubGlobal('fetch', fetch);

    expect(await getBackendVersions({ url: 'http://router.test:9090/connections', token: 'test', type: 'clash' }))
      .toEqual([
        { component: 'Mihomo', version: 'v1.19.32', source: 'live' },
        { component: 'Nikki', version: '2026.10.10-r1', source: 'recorded' },
        { component: 'luci-app-nikki', version: '1.26.2-r1', source: 'recorded' },
      ]);
    expect(fetch).toHaveBeenCalledWith('http://router.test:9090/version', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer test' }),
    }));
  });

  it('rejects a Honk response for an archived dae config that shares the same URL', async () => {
    vi.stubEnv('BACKEND_RECORDED_VERSIONS', JSON.stringify({ 'dae@http://router.test:9527': { dae: 'v2.1.3' } }));
    vi.stubGlobal('fetch', async () => Response.json({ engine: { name: 'honk', version: 'v0.1.0-beta.7' } }));

    const gateway = { url: 'http://router.test:9527', token: 'test' };
    expect(await getBackendVersions({ ...gateway, type: 'dae' }))
      .toEqual([{ component: 'dae', version: 'v2.1.3', source: 'recorded' }]);
    expect(await getBackendVersions({ ...gateway, type: 'honk' }))
      .toEqual([{ component: 'Honk', version: 'v0.1.0-beta.7', source: 'live' }]);
  });

  it('returns an empty list when the controller is offline', async () => {
    vi.stubEnv('BACKEND_RECORDED_VERSIONS', '');
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    expect(await getBackendVersions({ url: 'http://router.test:9090', token: '', type: 'clash' })).toEqual([]);
  });
});
