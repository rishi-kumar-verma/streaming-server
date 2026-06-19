require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const express = require("express");
const mongoose = require("mongoose");
const { createLogger, createKafka, createProducer } = require("@streaming/shared");

const { buildRoutes } = require("./routes");

const log = createLogger("payment-service");
const PORT = process.env.PORT || 4007;
const MONGO_URI = process.env.MONGO_URI_PAYMENTS || process.env.MONGO_URI || "mongodb://localhost:27017";
const DB_NAME = "streamly_payments";

async function main() {
  await mongoose.connect(MONGO_URI, { dbName: DB_NAME });
  log.info("Connected to MongoDB");

  let producer;
  try {
    const kafka = createKafka("payment-service");
    producer = await createProducer(kafka, "payment-service");
  } catch (err) {
    log.warn({ err: err.message }, "Kafka unavailable — running without events");
    producer = { emit: () => Promise.resolve() };
  }

  const app = express();

  // Stripe webhook needs raw body for signature verification
  app.use("/webhook/stripe", express.raw({ type: "application/json" }));
  app.use(express.json());

  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(buildRoutes(producer));

  app.listen(PORT, () => log.info({ port: PORT }, "Payment service listening"));
}

main().catch((err) => {
  log.fatal(err);
  process.exit(1);
});
