import { Redis } from 'ioredis';
import { config } from '../config.js';
import { cacheRequestsTotal } from '../lib/metrics.js';

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
});

export async function cacheAside<T>(
  key: string,
  resource: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
  shouldCache: (value: T) => boolean = () => true,
): Promise<{ data: T; hit: boolean }> {
  const cached = await redis.get(key);
  if (cached) {
    cacheRequestsTotal.inc({ result: 'hit', resource });
    return { data: JSON.parse(cached) as T, hit: true };
  }

  cacheRequestsTotal.inc({ result: 'miss', resource });
  const fresh = await fetcher();
  if (shouldCache(fresh)) {
    await redis.set(key, JSON.stringify(fresh), 'EX', ttlSeconds);
  }
  return { data: fresh, hit: false };
}
