const mongoose = require("mongoose");

/**
 * Per-user affinity profile derived from views, likes and subscriptions.
 * Stored as bag-of-tags / bag-of-categories with weights.
 */
const UserProfileSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true },
    subscriptions: { type: [String], default: [] },
    tagWeights: { type: Map, of: Number, default: {} },
    categoryWeights: { type: Map, of: Number, default: {} },
  },
  { timestamps: true }
);

module.exports = mongoose.model("UserProfile", UserProfileSchema);
