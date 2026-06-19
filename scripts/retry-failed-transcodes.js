/* eslint-disable no-console */
/**
 * Retry failed transcodes.
 *
 * Useful after switching STORAGE_DRIVER (or after worker upgrades): finds
 * every Video document with `status: "failed"`, resets it to "uploaded",
 * and re-emits `video.uploaded` on Kafka so the transcoder picks it up.
 *
 * Idempotent — safe to run multiple times.
 */
require("dotenv").config({ path: require("path").resolve(__dirname, "../.env") });

const mongoose = require("mongoose");
const { createKafka, createProducer, TOPICS } = require("../services/shared/src");

async function main() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017", {
    dbName: "streaming_video",
  });

  const Video = mongoose.model(
    "Video",
    new mongoose.Schema({}, { strict: false, collection: "videos" })
  );

  const failed = await Video.find({ status: "failed" }).lean();
  if (!failed.length) {
    console.log("✅ No failed videos to retry.");
    await mongoose.disconnect();
    return;
  }

  const kafka = createKafka("retry-transcode");
  const producer = await createProducer(kafka, "retry-transcode");
  console.log(`Found ${failed.length} failed video(s). Retrying…`);

  for (const v of failed) {
    const id = v._id.toString();
    await Video.updateOne({ _id: v._id }, { $set: { status: "uploaded" } });
    await producer.emit(
      TOPICS.VIDEO_UPLOADED,
      "VideoUploaded",
      {
        id,
        s3Key: v.originalKey,
        title: v.title,
        tags: v.tags || [],
        category: v.category || "general",
        creatorId: v.creatorId,
        creatorUsername: v.creatorUsername,
      },
      id
    );
    console.log(`   ↻ ${id}  ${v.title}`);
  }

  await producer.disconnect();
  await mongoose.disconnect();
  console.log("✅ Retry events emitted. Watch the worker terminal for progress.");
}

main().catch((err) => {
  console.error("❌ Retry failed:", err.message);
  process.exit(1);
});
