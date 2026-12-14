import { CircuitBreaker } from './circuit-breaker';

describe('CircuitBreaker (5 failures in 30 s → open 15 s)', () => {
  let now = 0;
  const b = () => new CircuitBreaker(undefined, () => now);

  beforeEach(() => (now = 1_000_000));

  it('opens on the 5th consecutive failure within 30 s', () => {
    const cb = b();
    for (let i = 0; i < 4; i++) expect(cb.onFailure()).toBe(false);
    expect(cb.onFailure()).toBe(true);
    expect(cb.state()).toBe('OPEN');
    expect(cb.allowRequest()).toBe(false);
  });

  it('a success in between resets the count', () => {
    const cb = b();
    for (let i = 0; i < 4; i++) cb.onFailure();
    cb.onSuccess();
    for (let i = 0; i < 4; i++) cb.onFailure();
    expect(cb.state()).toBe('CLOSED');
  });

  it('failures older than 30 s do not count', () => {
    const cb = b();
    for (let i = 0; i < 4; i++) cb.onFailure();
    now += 30_001;
    expect(cb.onFailure()).toBe(false);
    expect(cb.state()).toBe('CLOSED');
  });

  it('after 15 s lets exactly one trial through; its failure re-opens, its success closes', () => {
    const cb = b();
    for (let i = 0; i < 5; i++) cb.onFailure();
    now += 15_000;
    expect(cb.state()).toBe('HALF_OPEN');
    expect(cb.allowRequest()).toBe(true);
    expect(cb.allowRequest()).toBe(false);
    expect(cb.onFailure()).toBe(true);
    expect(cb.state()).toBe('OPEN');
    now += 15_000;
    expect(cb.allowRequest()).toBe(true);
    cb.onSuccess();
    expect(cb.state()).toBe('CLOSED');
    expect(cb.openedCount).toBe(2);
  });
});
