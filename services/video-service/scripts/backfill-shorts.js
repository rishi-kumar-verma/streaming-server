/**
 * One-shot backfill: promote any already-transcoded video shorter
 * than SHORT_MAX_SECONDS to a Short (isShort: true).
 *
 * Run after deploying the Shorts feature so the existing catalog
 * populates the Shorts feed without waiting for re-transcoding.
 *
 *   node services/video-service/scripts/backfill-shorts.js
 *
 * Idempotent — re-running it is a no-op.
 */
require("dotenv").config({
  path: require("path").resolve(__dirname, "../../../.env"),
});
const mongoose = require("mongoose");
const Video = require("../src/models/Video");
const { cacheInvalidate } = require("@streaming/shared");

const SHORT_MAX_SECONDS = parseInt(process.env.SHORT_MAX_SECONDS || "60", 10);

async function main() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_video",
  });

  // Promote: anything that's ready + short enough + not already a short.
  const promoteResult = await Video.updateMany(
    {
      isShort: { $ne: true },
      status: "ready",
      durationSeconds: { $gt: 0, $lte: SHORT_MAX_SECONDS },
    },
    { $set: { isShort: true } }
  );

  // Demote: anything currently flagged as a short but the duration
  // says otherwise AND the file is now > 2× the cap, suggesting it
  // was mistakenly flagged. (We only demote large clips so creator
  // opt-ins on, say, a 70s clip aren't second-guessed.)
  const demoteResult = await Video.updateMany(
    {
      isShort: true,
      durationSeconds: { $gt: SHORT_MAX_SECONDS * 2 },
    },
    { $set: { isShort: false } }
  );

  // Bust all the read-side caches so the next API call sees the new flags.
  await cacheInvalidate("feed:*").catch(() => { });
  await cacheInvalidate("shorts:*").catch(() => { });
  await cacheInvalidate("video:*").catch(() => { });

  console.log(
    `Promoted ${promoteResult.modifiedCount} videos to Shorts ` +
    `(≤ ${SHORT_MAX_SECONDS}s)`
  );
  console.log(
    `Demoted ${demoteResult.modifiedCount} oversized clips from Shorts`
  );

  await mongoose.disconnect();
}

main().catch((err) => {
  console.error("backfill failed:", err);
  process.exit(1);
});
