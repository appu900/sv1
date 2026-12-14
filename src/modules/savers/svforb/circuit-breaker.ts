/**
 * Per-process circuit breaker for svforb (V1 task 1, CONTRACT §I `SAVERS_UPSTREAM_UNAVAILABLE`).
 * 5 consecutive failures within 30 s → open for 15 s (calls fail fast). After that one trial call is let through
 * (half-open): success closes it, failure opens it again for another 15 s.
 */
export interface BreakerOptions {
  failureThreshold: number;
  windowMs: number;
  openMs: number;
}

export const DEFAULT_BREAKER: BreakerOptions = { failureThreshold: 5, windowMs: 30_000, openMs: 15_000 };

export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export class CircuitBreaker {
  private failures: number[] = [];
  private openUntil = 0;
  private trialInFlight = false;
  /** How many times the breaker has opened since start (for alerts / metrics). */
  openedCount = 0;

  constructor(
    private readonly opts: BreakerOptions = DEFAULT_BREAKER,
    private readonly now: () => number = Date.now,
  ) {}

  state(): BreakerState {
    if (this.openUntil === 0) return 'CLOSED';
    return this.now() < this.openUntil ? 'OPEN' : 'HALF_OPEN';
  }

  /** False while open (and while a half-open trial is running). Callers that get true must report the outcome. */
  allowRequest(): boolean {
    const s = this.state();
    if (s === 'CLOSED') return true;
    if (s === 'OPEN') return false;
    if (this.trialInFlight) return false;
    this.trialInFlight = true;
    return true;
  }

  onSuccess(): void {
    this.failures = [];
    this.openUntil = 0;
    this.trialInFlight = false;
  }

  /** Returns true when this failure opened the breaker. */
  onFailure(): boolean {
    const t = this.now();
    if (this.state() === 'HALF_OPEN') {
      this.trialInFlight = false;
      this.openUntil = t + this.opts.openMs;
      this.openedCount += 1;
      return true;
    }
    this.failures = this.failures.filter((f) => t - f <= this.opts.windowMs);
    this.failures.push(t);
    if (this.failures.length >= this.opts.failureThreshold) {
      this.failures = [];
      this.openUntil = t + this.opts.openMs;
      this.openedCount += 1;
      return true;
    }
    return false;
  }
}
