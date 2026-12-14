import { redactSaversUrl } from './log-redaction';

describe('redactSaversUrl', () => {
  it('hides the invite token, keeps the rest', () => {
    expect(redactSaversUrl('/api/savers/invites/resolve?token=abcDEF_123-x&x=1')).toBe(
      '/api/savers/invites/resolve?token=[redacted]&x=1',
    );
    expect(redactSaversUrl('/api/savers/invites/resolve?%74oken=abc')).toBe(
      '/api/savers/invites/resolve?%74oken=[redacted]',
    );
  });

  it('leaves other URLs exactly as they were', () => {
    expect(redactSaversUrl('/api/recipes?token=abc')).toBe('/api/recipes?token=abc');
    expect(redactSaversUrl('/api/savers/discover?lat=1&lng=2')).toBe('/api/savers/discover?lat=1&lng=2');
    expect(redactSaversUrl('/api/savers/home')).toBe('/api/savers/home');
  });
});
