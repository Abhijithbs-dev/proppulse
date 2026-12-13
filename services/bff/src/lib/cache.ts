import { Redis } from 'ioredis';
import { config } from '../config.js';
import { cacheRequestsTotal } from '../lib/metrics.js';

export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
});

const inFlight = new Map<string, Promise<unknown>>();

export async function cacheAside<T>(
  key: string,
  resource: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
  shouldCache: (value: T) => boolean = () => true,
): Promise<{ data: T; hit: boolean }> {
  try {
    const cached = await redis.get(key);
    if (cached) {
      cacheRequestsTotal.inc({ result: 'hit', resource });
      return { data: JSON.parse(cached) as T, hit: true };
    }
  } catch {
    // Redis read failure should fall through to origin fetcher
  }

  cacheRequestsTotal.inc({ result: 'miss', resource });

  const existing = inFlight.get(key) as Promise<T> | undefined;
  if (existing) {
    const data = await existing;
    return { data, hit: false };
  }

  const pending = (async () => {
    const fresh = await fetcher();
    if (shouldCache(fresh)) {
      try {
        await redis.set(key, JSON.stringify(fresh), 'EX', ttlSeconds);
      } catch {
        // Redis write failure must not fail the request
      }
    }
    return fresh;
  })();

  inFlight.set(key, pending);
  try {
    const data = await pending;
    return { data, hit: false };
  } finally {
    inFlight.delete(key);
  }
}
