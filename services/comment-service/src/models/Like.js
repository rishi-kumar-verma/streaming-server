const mongoose = require("mongoose");

/**
 * One row per (videoId, userId) reaction. Storing one record per
 * reaction makes it cheap to flip without recomputing aggregates.
 *
 *   kind: "like" | "dislike"   — mutually exclusive per (user, video)
 *
 * The compound unique index on (videoId, userId) enforces that
 * exclusivity at the DB level: a user can flip between like and
 * dislike, but never hold both at once.
 *
 * Collection name stays `likes` for back-compat with existing data.
 */
const LikeSchema = new mongoose.Schema(
  {
    videoId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    kind: {
      type: String,
      enum: ["like", "dislike"],
      default: "like",
      required: true,
    },
  },
  { timestamps: true }
);

LikeSchema.index({ videoId: 1, userId: 1 }, { unique: true });
LikeSchema.index({ videoId: 1, kind: 1 });

module.exports = mongoose.model("Like", LikeSchema);
