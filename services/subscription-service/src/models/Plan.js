const mongoose = require("mongoose");

/**
 * Plan — defines a subscription tier that users can purchase.
 * Admins CRUD these. Each plan has feature flags that gate functionality.
 */
const PlanSchema = new mongoose.Schema(
  {
    // Display info
    name: { type: String, required: true }, // e.g. "Premium Monthly"
    slug: { type: String, required: true, unique: true, lowercase: true },
    description: { type: String, default: "" },
    badge: { type: String, default: "⭐" }, // emoji shown in UI

    // Pricing
    priceInCents: { type: Number, required: true }, // e.g. 999 = $9.99
    currency: { type: String, default: "USD", uppercase: true },
    interval: { type: String, enum: ["monthly", "quarterly", "yearly", "lifetime"], required: true },
    intervalCount: { type: Number, default: 1 }, // e.g. 3 for quarterly

    // Trial
    trialDays: { type: Number, default: 0 }, // 0 = no trial

    // Feature flags per plan
    features: {
      noAds: { type: Boolean, default: true },
      exclusiveContent: { type: Boolean, default: false },
      earlyAccess: { type: Boolean, default: false },
      offlineDownload: { type: Boolean, default: false },
      higherQuality: { type: Boolean, default: false },
      familySharing: { type: Boolean, default: false },
      maxFamilyMembers: { type: Number, default: 0 },
      prioritySupport: { type: Boolean, default: false },
    },

    // Admin controls
    active: { type: Boolean, default: true }, // can be disabled without deleting
    sortOrder: { type: Number, default: 0 }, // display order
    highlighted: { type: Boolean, default: false }, // "recommended" badge

    // External payment provider IDs
    stripeProductId: { type: String, default: null },
    stripePriceId: { type: String, default: null },
    razorpayPlanId: { type: String, default: null },
  },
  { timestamps: true }
);

PlanSchema.methods.toAPI = function () {
  return {
    id: this._id.toString(),
    name: this.name,
    slug: this.slug,
    description: this.description,
    badge: this.badge,
    priceInCents: this.priceInCents,
    currency: this.currency,
    interval: this.interval,
    intervalCount: this.intervalCount,
    trialDays: this.trialDays,
    features: this.features,
    active: this.active,
    sortOrder: this.sortOrder,
    highlighted: this.highlighted,
    stripeProductId: this.stripeProductId,
    stripePriceId: this.stripePriceId,
    razorpayPlanId: this.razorpayPlanId,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model("Plan", PlanSchema);
