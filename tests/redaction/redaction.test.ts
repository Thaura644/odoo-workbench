import { describe, expect, it } from 'vitest';
import { redactSensitiveText } from '@/security/redaction';

describe('redaction', () => {
  it('masks emails and tokens in strings', () => {
    const redacted = redactSensitiveText('Email: user@example.com, token=secret-token-123');
    expect(redacted).not.toContain('user@example.com');
    expect(redacted).not.toContain('secret-token-123');
    expect(redacted).toContain('[redacted]');
  });
});
