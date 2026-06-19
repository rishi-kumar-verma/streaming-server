const pino = require("pino");

/**
 * Build a structured logger bound to a particular service. Using pino keeps
 * the logger non-blocking and JSON-friendly for log aggregation tools.
 */
function createLogger(service) {
  return pino({
    name: service,
    level: process.env.LOG_LEVEL || "info",
    transport:
      process.env.NODE_ENV === "production"
        ? undefined
        : {
          target: "pino-pretty",
          options: { colorize: true, translateTime: "SYS:HH:MM:ss" },
        },
  });
}

module.exports = { createLogger };
