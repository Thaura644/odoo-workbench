import { describe, expect, it, vi } from 'vitest';
import { AiGateway } from '@/modules/ai/aiGateway';

describe('AiGateway', () => {
  it('redacts PII before sending context to the gateway', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ summary: 'Safe summary' })
    });
    global.fetch = fetchMock as typeof fetch;

    const gateway = new AiGateway('https://example.com/ai');
    const result = await gateway.generate({
      prompt: 'Summarize this demo step',
      context: { email: 'user@example.com', user: 'demo-user', route: '/web' }
    });

    expect(result.approved).toBe(true);
    expect(fetchMock).toHaveBeenCalled();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.context.user).toBe('[redacted]');
    expect(body.context.email).toBe('[redacted]');
  });
});
