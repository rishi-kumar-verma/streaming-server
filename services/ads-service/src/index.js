require("dotenv").config({ path: require("path").resolve(__dirname, "../../../.env") });
const express = require("express");
const mongoose = require("mongoose");
const { createLogger } = require("@streaming/shared");

const { buildRoutes } = require("./routes");

const log = createLogger("ads-service");
const PORT = process.env.PORT || 4008;
const MONGO_URI = process.env.MONGO_URI_ADS || process.env.MONGO_URI || "mongodb://localhost:27017";
const DB_NAME = "streamly_ads";

async function main() {
  await mongoose.connect(MONGO_URI, { dbName: DB_NAME });
  log.info("Connected to MongoDB");

  const app = express();
  app.use(express.json());
  app.get("/health", (_req, res) => res.json({ status: "ok" }));
  app.use(buildRoutes());

  app.listen(PORT, () => log.info({ port: PORT }, "Ads service listening"));
}

main().catch((err) => {
  log.fatal(err);
  process.exit(1);
});
