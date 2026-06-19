require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const mongoose = require("mongoose");

const {
  createLogger,
  createKafka,
  createProducer,
  createConsumer,
  TOPICS,
} = require("@streaming/shared");
const { buildRoutes } = require("./routes");
const { handleEvent } = require("./consumer");

const log = createLogger("notification-service");
const PORT = process.env.NOTIF_PORT || 4005;

async function bootstrap() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_notifications",
  });
  log.info("MongoDB connected");

  const kafka = createKafka("notification-service");
  const producer = await createProducer(kafka, "notification-service");

  await createConsumer(kafka, {
    groupId: "notification-service",
    topics: [
      TOPICS.VIDEO_UPLOADED,
      TOPICS.VIDEO_TRANSCODED,
      TOPICS.COMMENT_CREATED,
      TOPICS.USER_SUBSCRIBED,
    ],
    handler: (msg) => handleEvent(msg, { producer, log }),
    dlqProducer: producer,
  });
  log.info("Kafka consumer ready");

  const app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json());
  app.use("/", buildRoutes());
  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.listen(PORT, () => log.info(`notification-service listening on :${PORT}`));
}

bootstrap().catch((err) => {
  log.error({ err: err.message }, "Failed to start notification-service");
  process.exit(1);
});
