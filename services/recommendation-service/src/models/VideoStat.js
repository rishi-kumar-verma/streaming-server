const mongoose = require("mongoose");

/**
 * Lightweight projection of the video catalog used purely for recommending.
 * Updated by the Kafka consumer; never written to via HTTP.
 */
const VideoStatSchema = new mongoose.Schema(
  {
    videoId: { type: String, required: true, unique: true },
    creatorId: { type: String, required: true, index: true },
    creatorUsername: String,
    tags: { type: [String], index: true },
    category: { type: String, index: true },
    title: String,
    thumbnailUrl: String,
    hlsKey: String,
    thumbnailKey: String,
    durationSeconds: Number,
    score: { type: Number, default: 0 }, // hotness score: views + 3·likes − dislikes
    views: { type: Number, default: 0 },
    likes: { type: Number, default: 0 },
    dislikes: { type: Number, default: 0 },
    isShort: { type: Boolean, default: false, index: true },
    publishedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

VideoStatSchema.index({ score: -1 });
VideoStatSchema.index({ category: 1, score: -1 });
VideoStatSchema.index({ isShort: 1, score: -1 });

module.exports = mongoose.model("VideoStat", VideoStatSchema);
