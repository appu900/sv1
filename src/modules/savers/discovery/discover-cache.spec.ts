import { discoverCacheKey, round3 } from './discover-cache';

describe('discover cache key (V1 task 6)', () => {
  it('rounds the point to 3 dp', () => {
    expect(round3(-37.83961)).toBe(-37.84);
    expect(round3(144.99241)).toBe(144.992);
  });

  it('is the same for the same filters in any order, and never contains a user', () => {
    const a = discoverCacheKey({ lat: -37.84, lng: 144.992, categories: ['B', 'A'], sort: 'NEAREST', q: undefined });
    const b = discoverCacheKey({ sort: 'NEAREST', categories: ['A', 'B'], lng: 144.992, lat: -37.84 });
    expect(a).toBe(b);
    expect(a).toMatch(/^savers:discover:v1:[0-9a-f]{40}$/);
  });

  it('differs per filter, page and point', () => {
    const base = { lat: 1, lng: 1 };
    const keys = new Set([
      discoverCacheKey(base),
      discoverCacheKey({ ...base, page: 2 }),
      discoverCacheKey({ ...base, kind: 'BAG' }),
      discoverCacheKey({ ...base, lat: 1.001 }),
      discoverCacheKey({ ...base, siteRefs: ['site_1'] }),
    ]);
    expect(keys.size).toBe(5);
  });
});
