const mongoose = require("mongoose");

/**
 * AdEvent — granular tracking for impressions, clicks, skips, completions.
 * Used for analytics dashboard and billing.
 */
const AdEventSchema = new mongoose.Schema(
  {
    adId: { type: mongoose.Schema.Types.ObjectId, ref: "Ad", required: true, index: true },
    userId: { type: String, default: null, index: true }, // null = anonymous
    videoId: { type: String, default: null },
    type: {
      type: String,
      enum: ["impression", "click", "skip", "complete", "quartile_25", "quartile_50", "quartile_75"],
      required: true,
    },
    // Context
    device: { type: String, default: null },
    geo: { type: String, default: null },
    timestamp: { type: Date, default: Date.now },
  },
  { timestamps: false }
);

AdEventSchema.index({ adId: 1, type: 1 });
AdEventSchema.index({ timestamp: -1 });

module.exports = mongoose.model("AdEvent", AdEventSchema);
