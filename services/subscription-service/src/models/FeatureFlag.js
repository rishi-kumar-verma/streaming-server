const mongoose = require("mongoose");

/**
 * FeatureFlag — global or per-plan feature toggles.
 * Used for A/B testing, gradual rollouts, and premium gating.
 */
const FeatureFlagSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // e.g. "ads.show_preroll"
    name: { type: String, required: true },
    description: { type: String, default: "" },
    enabled: { type: Boolean, default: false },

    // Targeting rules
    rules: [
      {
        // Who gets this flag
        target: {
          type: String,
          enum: ["all", "premium", "free", "percentage", "user_ids"],
          default: "all",
        },
        percentage: { type: Number, default: 100 }, // for gradual rollout
        userIds: [String], // specific user targeting
        value: { type: mongoose.Schema.Types.Mixed, default: true },
      },
    ],

    // Metadata
    category: { type: String, default: "general" },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

FeatureFlagSchema.methods.toAPI = function () {
  return {
    id: this._id.toString(),
    key: this.key,
    name: this.name,
    description: this.description,
    enabled: this.enabled,
    rules: this.rules,
    category: this.category,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("FeatureFlag", FeatureFlagSchema);
