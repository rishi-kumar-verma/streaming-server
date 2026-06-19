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

const log = createLogger("recommendation-service");
const PORT = process.env.RECO_PORT || 4004;

async function bootstrap() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_reco",
  });
  log.info("MongoDB connected");

  const kafka = createKafka("recommendation-service");
  const producer = await createProducer(kafka, "recommendation-service");

  // Build a denormalised read-model from many topics → fast personalised feed.
  await createConsumer(kafka, {
    groupId: "recommendation-service",
    topics: [
      TOPICS.VIDEO_TRANSCODED,
      TOPICS.VIDEO_VIEWED,
      TOPICS.VIDEO_DELETED,
      TOPICS.LIKE_TOGGLED,
      TOPICS.USER_SUBSCRIBED,
    ],
    handler: (msg) => handleEvent(msg, log),
    dlqProducer: producer,
  });
  log.info("Kafka consumer ready");

  const app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json());
  app.use("/", buildRoutes({ log }));
  app.get("/health", (_req, res) => res.json({ status: "ok" }));

  app.listen(PORT, () => log.info(`recommendation-service listening on :${PORT}`));
}

bootstrap().catch((err) => {
  log.error({ err: err.message }, "Failed to start recommendation-service");
  process.exit(1);
});
