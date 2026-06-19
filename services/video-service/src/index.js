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
const { handleTranscodedEvent } = require("./consumer");

const log = createLogger("video-service");
const PORT = process.env.VIDEO_PORT || 4002;

async function bootstrap() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_video",
  });
  log.info("MongoDB connected");

  const kafka = createKafka("video-service");
  const producer = await createProducer(kafka, "video-service");
  log.info("Kafka producer ready");

  // The worker pool reports back on `video.transcoded`. We update the
  // Mongo document so reads served by this service reflect the new
  // status / S3 keys. We also mirror the like counter from the
  // engagement service so the Video document always carries an
  // up-to-date `likes` field for the player + feed APIs.
  await createConsumer(kafka, {
    groupId: "video-service",
    topics: [TOPICS.VIDEO_TRANSCODED, TOPICS.LIKE_TOGGLED],
    handler: (msg) => handleTranscodedEvent(msg, log),
    dlqProducer: producer,
  });
  log.info("Kafka consumer ready");

  const app = express();
  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(cors());

  // NOTE: do NOT mount express.json() globally here. The local-storage
  // driver exposes PUT /uploads/raw/* which streams the request body
  // straight to disk; a global JSON parser would buffer the entire
  // multi-GB upload before our handler ever runs. The router applies
  // express.json() per-route to the handlers that need it.
  app.use("/", buildRoutes({ producer, log }));

  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.listen(PORT, () => log.info(`video-service listening on :${PORT}`));

  process.on("SIGINT", async () => {
    await producer.disconnect();
    await mongoose.disconnect();
    process.exit(0);
  });
}

bootstrap().catch((err) => {
  log.error({ err: err.message }, "Failed to start video-service");
  process.exit(1);
});
