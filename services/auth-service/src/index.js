require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const mongoose = require("mongoose");

const { createLogger, createKafka, createProducer } = require("@streaming/shared");
const { buildRoutes } = require("./routes");

const log = createLogger("auth-service");
const PORT = process.env.AUTH_PORT || 4001;

async function bootstrap() {
  // ---- Mongo ----
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_auth",
  });
  log.info("MongoDB connected");

  // ---- Kafka ----
  const kafka = createKafka("auth-service");
  const producer = await createProducer(kafka, "auth-service");
  log.info("Kafka producer ready");

  // ---- HTTP ----
  const app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));
  app.use("/", buildRoutes({ producer, log }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.listen(PORT, () => log.info(`auth-service listening on :${PORT}`));

  // ---- Graceful shutdown ----
  process.on("SIGINT", async () => {
    log.info("Shutting down…");
    await producer.disconnect();
    await mongoose.disconnect();
    process.exit(0);
  });
}

bootstrap().catch((err) => {
  log.error({ err: err.message }, "Failed to start auth-service");
  process.exit(1);
});
