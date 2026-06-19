const Redis = require("ioredis");

let _client;

/** Lazy singleton ioredis client shared across a single process. */
function getRedis() {
  if (_client) return _client;
  _client = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });
  _client.on("error", () => { /* swallow — caching is best-effort */ });
  return _client;
}

/**
 * Cache-aside helper. Returns cached JSON if present, otherwise runs
 * `loader`, stores the result with `ttlSeconds`, and returns it.
 *
 * Failures of Redis NEVER prevent `loader` from running — caching is
 * always optional, never on the critical path.
 */
async function cacheJSON(key, ttlSeconds, loader) {
  const r = getRedis();
  try {
    const hit = await r.get(key);
    if (hit) return JSON.parse(hit);
  } catch {
    /* fall through */
  }
  const value = await loader();
  try {
    await r.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch {
    /* ignore */
  }
  return value;
}

/**
 * Invalidate a single key or every key matching a glob. SCAN is used to
 * avoid blocking Redis on big keyspaces (KEYS * is forbidden in prod).
 */
async function cacheInvalidate(pattern) {
  const r = getRedis();
  if (!pattern.includes("*")) {
    return r.del(pattern);
  }
  const stream = r.scanStream({ match: pattern, count: 200 });
  return new Promise((resolve, reject) => {
    let removed = 0;
    stream.on("data", async (keys) => {
      if (!keys.length) return;
      stream.pause();
      try {
        await r.del(...keys);
        removed += keys.length;
      } finally {
        stream.resume();
      }
    });
    stream.on("end", () => resolve(removed));
    stream.on("error", reject);
  });
}

module.exports = { getRedis, cacheJSON, cacheInvalidate };
