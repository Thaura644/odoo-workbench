import { describe, expect, it } from 'vitest';
import { OdooRpcClient, OdooRpcError, OdooSessionExpiredError } from '@/rpc/odooRpcClient';

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 400,
    status,
    redirected: false,
    url: 'https://example.com/web/session/get_session_info',
    json: async () => body
  } as unknown as Response;
}

describe('OdooRpcClient', () => {
  it('returns session info from the JSON-RPC bridge', async () => {
    const client = new OdooRpcClient('https://example.com', async () => jsonResponse({ result: { uid: 1, db: 'demo', server_version: '18.0' } }));

    await expect(client.sessionInfo()).resolves.toMatchObject({ uid: 1, db: 'demo' });
  });

  it('wraps RPC faults as OdooRpcError', async () => {
    const client = new OdooRpcClient('https://example.com', async () => jsonResponse({ error: { code: 100, message: 'Access denied' } }));

    await expect(client.sessionInfo()).rejects.toBeInstanceOf(OdooRpcError);
  });

  it('raises OdooSessionExpiredError on 401/403 and login redirects', async () => {
    const expired = new OdooRpcClient('https://example.com', async () => jsonResponse({}, 401));
    await expect(expired.sessionInfo()).rejects.toBeInstanceOf(OdooSessionExpiredError);

    const redirected = new OdooRpcClient('https://example.com', async () => ({
      ok: true,
      status: 200,
      redirected: true,
      url: 'https://example.com/web/login',
      json: async () => ({})
    }) as unknown as Response);
    await expect(redirected.sessionInfo()).rejects.toBeInstanceOf(OdooSessionExpiredError);
  });

  it('verifies writes with a read-back', async () => {
    const calls: Array<{ model: string; method: string }> = [];
    const client = new OdooRpcClient('https://example.com', async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { params: { model: string; method: string; args: unknown[] } };
      calls.push({ model: body.params.model, method: body.params.method });
      if (body.params.method === 'write') return jsonResponse({ result: true });
      return jsonResponse({ result: [{ name: 'Updated' }] });
    });

    const result = await client.writeWithReadBack('res.partner', [7], { name: 'Updated' });
    expect(result.ok).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(['write', 'read']);
  });

  it('reports a failed read-back when the write did not persist', async () => {
    const client = new OdooRpcClient('https://example.com', async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { params: { method: string } };
      if (body.params.method === 'write') return jsonResponse({ result: true });
      return jsonResponse({ result: [{ name: 'SomethingElse' }] });
    });

    const result = await client.writeWithReadBack('res.partner', [7], { name: 'Updated' });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/mismatch/i);
  });
});
