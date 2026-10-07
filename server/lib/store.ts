/**
 * Minimal Redis client over the Upstash REST API (Vercel Marketplace → Upstash
 * Redis sets KV_REST_API_URL / KV_REST_API_TOKEN). No SDK dependency.
 */

declare const process: { env: Record<string, string | undefined> };

type Command = Array<string | number>;

export function storeConfigured(): boolean {
  return Boolean(endpoint() && token());
}

const endpoint = () => process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

/** Run commands in one round trip; returns each command's result. */
export async function redis(...commands: Command[]): Promise<unknown[]> {
  const url = endpoint();
  const auth = token();
  if (!url || !auth) throw new Error('store_not_configured');
  const response = await fetch(`${url.replace(/\/$/, '')}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(commands)
  });
  if (!response.ok) throw new Error(`store_${response.status}`);
  const results = (await response.json()) as Array<{ result?: unknown; error?: string }>;
  const failed = results.find((item) => item.error);
  if (failed) throw new Error(`store_error: ${failed.error}`);
  return results.map((item) => item.result);
}

/** HGETALL result ([k1, v1, k2, v2…]) → parsed JSON values keyed by field. */
export function parseHash<T>(flat: unknown): Record<string, T> {
  const out: Record<string, T> = {};
  if (!Array.isArray(flat)) return out;
  for (let i = 0; i + 1 < flat.length; i += 2) {
    try {
      out[String(flat[i])] = JSON.parse(String(flat[i + 1])) as T;
    } catch {
      /* skip corrupt rows */
    }
  }
  return out;
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}
