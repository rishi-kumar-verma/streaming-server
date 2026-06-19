/**
 * Shared library for all microservices.
 *
 * Re-exports utilities for:
 *  - Structured logging (pino)
 *  - Kafka producer / consumer factories
 *  - A registry of well-known topic names
 *  - Pluggable object storage (S3 or local filesystem) via STORAGE_DRIVER
 *  - Redis cache client + helpers
 *  - CDN URL helpers
 */
module.exports = {
  ...require("./logger"),
  ...require("./kafka"),
  ...require("./topics"),
  ...require("./storage"),
  ...require("./redis"),
  ...require("./cdn"),
};
