export const SAVERS_ACCOUNT_QUEUE = 'savers-account';
export const ANONYMISE_JOB = 'anonymise';
export const anonymiseJobId = (userId: string) => `savers-anon-${userId}`;
/** 15 attempts, exponential from 1 min: retries for about three weeks before alerting. */
export const ANONYMISE_JOB_OPTS = {
  attempts: 15,
  backoff: { type: 'exponential' as const, delay: 60_000 },
  removeOnComplete: { count: 1_000 },
  removeOnFail: { age: 90 * 24 * 3600 },
};
/** svforb just failed (or Savers is off): the first retry waits a minute. */
export const ANONYMISE_FIRST_DELAY_MS = 60_000;
