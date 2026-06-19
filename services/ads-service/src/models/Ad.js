const mongoose = require("mongoose");

/**
 * Ad — a single ad unit (video or image banner) managed by admins.
 * Targeted to specific user segments and tracked for metrics.
 */
const AdSchema = new mongoose.Schema(
  {
    // Content
    title: { type: String, required: true },
    advertiser: { type: String, required: true },
    type: { type: String, enum: ["video", "image", "overlay"], required: true },
    mediaUrl: { type: String, required: true }, // video URL or image URL
    thumbnailUrl: { type: String, default: null },
    clickUrl: { type: String, default: null }, // landing page
    ctaText: { type: String, default: "Learn More" },

    // Playback config
    skippable: { type: Boolean, default: true },
    skipAfterSeconds: { type: Number, default: 5 }, // skip button appears after
    durationSeconds: { type: Number, default: 15 },
    position: {
      type: String,
      enum: ["pre_roll", "mid_roll", "post_roll", "overlay"],
      default: "pre_roll",
    },

    // Frequency & scheduling
    maxImpressions: { type: Number, default: 0 }, // 0 = unlimited
    maxImpressionsPerUser: { type: Number, default: 3 }, // per day
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null },
    priority: { type: Number, default: 0 }, // higher = shown first
    weight: { type: Number, default: 1 }, // for weighted random selection

    // Targeting
    targeting: {
      geos: [String], // country codes: ["US", "IN", "GB"]
      devices: [String], // ["mobile", "desktop", "tablet"]
      categories: [String], // video categories to show alongside
      excludePremium: { type: Boolean, default: true }, // don't show to premium
    },

    // A/B Testing
    abTestGroup: { type: String, default: null }, // null = show to all
    abTestVariant: { type: String, default: null },

    // Status
    active: { type: Boolean, default: true },

    // Metrics (denormalized for fast reads)
    metrics: {
      impressions: { type: Number, default: 0 },
      clicks: { type: Number, default: 0 },
      completions: { type: Number, default: 0 },
      skips: { type: Number, default: 0 },
      revenue: { type: Number, default: 0 }, // in cents
    },
  },
  { timestamps: true }
);

AdSchema.index({ active: 1, startDate: 1, endDate: 1 });
AdSchema.index({ "targeting.geos": 1 });

AdSchema.virtual("ctr").get(function () {
  return this.metrics.impressions > 0
    ? (this.metrics.clicks / this.metrics.impressions * 100).toFixed(2)
    : 0;
});

AdSchema.methods.toAPI = function () {
  return {
    id: this._id.toString(),
    title: this.title,
    advertiser: this.advertiser,
    type: this.type,
    mediaUrl: this.mediaUrl,
    thumbnailUrl: this.thumbnailUrl,
    clickUrl: this.clickUrl,
    ctaText: this.ctaText,
    skippable: this.skippable,
    skipAfterSeconds: this.skipAfterSeconds,
    durationSeconds: this.durationSeconds,
    position: this.position,
    maxImpressions: this.maxImpressions,
    maxImpressionsPerUser: this.maxImpressionsPerUser,
    startDate: this.startDate,
    endDate: this.endDate,
    priority: this.priority,
    weight: this.weight,
    targeting: this.targeting,
    abTestGroup: this.abTestGroup,
    abTestVariant: this.abTestVariant,
    active: this.active,
    metrics: this.metrics,
    ctr: this.ctr,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model("Ad", AdSchema);
