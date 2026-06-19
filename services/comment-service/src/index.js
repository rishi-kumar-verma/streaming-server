require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const mongoose = require("mongoose");

const { createLogger, createKafka, createProducer, createConsumer, TOPICS } = require("@streaming/shared");
const { buildRoutes } = require("./routes");
const { handleEvent } = require("./consumer");

const log = createLogger("comment-service");
const PORT = process.env.COMMENT_PORT || 4003;

async function bootstrap() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_engagement",
  });
  log.info("MongoDB connected");

  const kafka = createKafka("comment-service");
  const producer = await createProducer(kafka, "comment-service");
  log.info("Kafka producer ready");

  // Listen for video deletions so we can purge engagement rows.
  await createConsumer(kafka, {
    groupId: "comment-service",
    topics: [TOPICS.VIDEO_DELETED],
    handler: (msg) => handleEvent(msg, log),
    dlqProducer: producer,
  });
  log.info("Kafka consumer ready");

  const app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: "1mb" }));
  app.use("/", buildRoutes({ producer, log }));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.listen(PORT, () => log.info(`comment-service listening on :${PORT}`));

  process.on("SIGINT", async () => {
    await producer.disconnect();
    await mongoose.disconnect();
    process.exit(0);
  });
}

bootstrap().catch((err) => {
  log.error({ err: err.message }, "Failed to start comment-service");
  process.exit(1);
});
