import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDetectCandidates, detectGateways } from './backend-detect.js';

describe('backend auto-detection', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('expands bare router host into standard proxy controller ports', () => {
    expect(buildDetectCandidates('192.168.1.1')).toEqual([
      { url: 'http://192.168.1.1:9527', hint: 'native' },
      { url: 'http://192.168.1.1:9090', hint: 'clash' },
      { url: 'http://192.168.1.1:9091', hint: 'clash' },
      { url: 'http://192.168.1.1:6171', hint: 'surge' },
    ]);
    expect(buildDetectCandidates('http://192.168.8.1:9527/')).toEqual([
      { url: 'http://192.168.8.1:9527' },
    ]);
  });

  it('detects Honk via login + version and Mihomo (OpenClash/Nikki) via /version', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === 'http://192.168.1.1:9527/api/v1/auth/login') {
        return new Response(JSON.stringify({ token: 'jwt-1' }), { status: 200 });
      }
      if (url === 'http://192.168.1.1:9527/api/v1/version') {
        return new Response(JSON.stringify({ engine: { name: 'honk', version: 'v0.1.0-beta.7' } }), { status: 200 });
      }
      if (url === 'http://192.168.1.1:9090/version') {
        return new Response(JSON.stringify({ version: 'v1.19.10', meta: true }), { status: 200 });
      }
      throw new Error('ECONNREFUSED');
    }));

    const found = await detectGateways('192.168.1.1', 'admin:secret');
    expect(found).toHaveLength(2);
    expect(found).toEqual(expect.arrayContaining([
      expect.objectContaining({ url: 'http://192.168.1.1:9527', type: 'honk', engine: 'Honk', version: 'v0.1.0-beta.7', requiresAuth: false }),
      expect.objectContaining({ url: 'http://192.168.1.1:9090', type: 'clash', engine: 'Mihomo (OpenClash / Nikki)', version: 'v1.19.10', requiresAuth: false }),
    ]));
  });

  it('recognizes auth-required Honk/dae and sing-box on explicit URLs', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === 'http://192.168.8.1:9527/api/v1/version') {
        return new Response(JSON.stringify({ error: { code: 'authentication_required' }, request_id: 'req-1' }), { status: 401 });
      }
      if (url === 'http://192.168.8.1:9090/version') {
        return new Response(JSON.stringify({ version: 'sing-box 1.12.0' }), { status: 200 });
      }
      throw new Error('ECONNREFUSED');
    }));

    const honkAuth = await detectGateways('http://192.168.8.1:9527');
    expect(honkAuth).toEqual([
      expect.objectContaining({ url: 'http://192.168.8.1:9527', type: 'honk', requiresAuth: true }),
    ]);

    const singBox = await detectGateways('http://192.168.8.1:9090');
    expect(singBox).toEqual([
      expect.objectContaining({ url: 'http://192.168.8.1:9090', type: 'sing-box', engine: 'sing-box', version: '1.12.0', requiresAuth: false }),
    ]);
  });
});
