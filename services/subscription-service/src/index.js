require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const express = require("express");
const mongoose = require("mongoose");
const { createLogger, createKafka, createProducer } = require("@streaming/shared");

const { buildRoutes } = require("./routes");

const log = createLogger("subscription-service");
const PORT = process.env.PORT || 4006;
const MONGO_URI = process.env.MONGO_URI_SUBSCRIPTIONS || process.env.MONGO_URI || "mongodb://localhost:27017";
const DB_NAME = "streamly_subscriptions";

async function main() {
  await mongoose.connect(MONGO_URI, { dbName: DB_NAME });
  log.info("Connected to MongoDB");

  let producer;
  try {
    const kafka = createKafka("subscription-service");
    producer = await createProducer(kafka, "subscription-service");
  } catch (err) {
    log.warn({ err: err.message }, "Kafka unavailable — running without events");
    producer = { emit: () => Promise.resolve() };
  }

  const app = express();
  app.use(express.json());
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(buildRoutes(producer));

  app.listen(PORT, () => log.info({ port: PORT }, "Subscription service listening"));
}

main().catch((err) => {
  log.fatal(err);
  process.exit(1);
});
