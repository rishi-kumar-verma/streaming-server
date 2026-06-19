/* eslint-disable no-console */
/**
 * One-off backfill: recompute `Video.likes` and `Video.dislikes` for
 * every video from the authoritative `Like` collection in the
 * engagement DB.
 *
 * Needed once after fixing the bug where the video-service didn't
 * consume `LikeToggled` events, and again whenever the reaction
 * schema changes. The script is idempotent — re-running is safe.
 *
 *   node scripts/resync-like-counts.js
 *
 * Rows in the `likes` collection that pre-date the dislike feature
 * have no `kind` field; the script treats those as `like`.
 */
require("dotenv").config({
  path: require("path").resolve(__dirname, "../.env"),
});
const mongoose = require("mongoose");

const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017";

(async () => {
  const videoConn = await mongoose.createConnection(MONGO_URI, {
    dbName: "streaming_video",
  }).asPromise();
  const engConn = await mongoose.createConnection(MONGO_URI, {
    dbName: "streaming_engagement",
  }).asPromise();

  const Video = videoConn.collection("videos");
  const Like = engConn.collection("likes");

  // One-shot migration: any pre-dislike row missing `kind` is a like.
  const fillRes = await Like.updateMany(
    { kind: { $exists: false } },
    { $set: { kind: "like" } }
  );
  if (fillRes.modifiedCount) {
    console.log(`migrated ${fillRes.modifiedCount} legacy rows → kind:"like"`);
  }

  // Aggregate (likes, dislikes) per video in a single pass.
  const grouped = await Like.aggregate([
    {
      $group: {
        _id: "$videoId",
        likes: { $sum: { $cond: [{ $eq: ["$kind", "like"] }, 1, 0] } },
        dislikes: { $sum: { $cond: [{ $eq: ["$kind", "dislike"] }, 1, 0] } },
      },
    },
  ]).toArray();

  const counts = new Map(grouped.map((g) => [String(g._id), g]));
  const cursor = Video.find({}, { projection: { _id: 1, likes: 1, dislikes: 1 } });

  let scanned = 0;
  let updated = 0;
  while (await cursor.hasNext()) {
    const v = await cursor.next();
    scanned++;
    const live = counts.get(String(v._id)) || { likes: 0, dislikes: 0 };
    const before = { likes: v.likes || 0, dislikes: v.dislikes || 0 };
    if (live.likes !== before.likes || live.dislikes !== before.dislikes) {
      await Video.updateOne(
        { _id: v._id },
        { $set: { likes: live.likes, dislikes: live.dislikes } }
      );
      updated++;
      console.log(
        `  ${v._id} : likes ${before.likes}→${live.likes}, dislikes ${before.dislikes}→${live.dislikes}`
      );
    }
  }

  console.log(`\n✅ Backfill complete. Scanned ${scanned} videos, updated ${updated}.`);
  await videoConn.close();
  await engConn.close();
})().catch((err) => {
  console.error("❌ resync-like-counts failed:", err);
  process.exit(1);
});
