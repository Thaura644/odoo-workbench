const DEFAULT_SENSITIVE_PATTERNS = [
  /(?<=\b)(?:email|mail|e-mail)\s*[:=]?\s*[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,
  /\b(?:\d[ -]?){9,}\b/g,
  /\b(?:VAT|vat|tax|nif)[A-Z0-9-: ]{4,}\b/gi,
  /\b(?:token|secret|password|api[_-]?key|session)[\s:=\"]+[A-Za-z0-9._-]{6,}/gi
];

/** Query keys whose values are considered secret even inside URLs. */
const SENSITIVE_QUERY_KEYS = new Set([
  'token', 'access_token', 'auth', 'key', 'apikey', 'api_key', 'session', 'session_id', 'password', 'code'
]);

/** Redact the values of sensitive query parameters while keeping the URL readable. */
export function redactUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;
  try {
    const url = new URL(rawUrl);
    const search = [...url.searchParams.entries()]
      .map(([key, value]) => `${key}=${SENSITIVE_QUERY_KEYS.has(key.toLowerCase()) ? '[redacted]' : value}`)
      .join('&');
    return `${url.origin}${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
  } catch {
    return redactSensitiveText(rawUrl);
  }
}

export function redactSensitiveText(input: string): string {
  let value = input ?? '';
  for (const pattern of DEFAULT_SENSITIVE_PATTERNS) {
    value = value.replace(pattern, '[redacted]');
  }
  return value;
}

export function sanitizeForStorage<T>(value: T): T {
  if (typeof value === 'string') return redactSensitiveText(value) as T;
  if (Array.isArray(value)) return value.map((item) => sanitizeForStorage(item)) as T;
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, nestedValue] of Object.entries(value as Record<string, unknown>)) {
      output[key] = sanitizeForStorage(nestedValue);
    }
    return output as T;
  }
  return value;
}
