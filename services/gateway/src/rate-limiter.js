const Redis = require("ioredis");
const { RateLimiterRedis, RateLimiterMemory } = require("rate-limiter-flexible");

/**
 * Build a sliding-window rate limiter. Uses Redis when available so
 * limits are shared across multiple gateway replicas. Falls back to an
 * in-memory limiter for local development.
 */
function buildRateLimiter() {
  const points = parseInt(process.env.GQL_RATE_LIMIT_PER_MIN || "120", 10);
  const opts = {
    keyPrefix: "gql:rl",
    points,
    duration: 60, // 1 minute
    blockDuration: 30,
  };

  if (process.env.REDIS_URL) {
    try {
      const redis = new Redis(process.env.REDIS_URL, { enableOfflineQueue: false });
      redis.on("error", () => {
        /* swallow — limiter will fail open if Redis is unreachable */
      });
      return new RateLimiterRedis({ storeClient: redis, ...opts });
    } catch {
      // fall through
    }
  }
  return new RateLimiterMemory(opts);
}

module.exports = { buildRateLimiter };
