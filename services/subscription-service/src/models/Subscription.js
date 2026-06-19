const mongoose = require("mongoose");

/**
 * Subscription — a user's active/past subscription to a plan.
 * Manages the full lifecycle: trial → active → cancelled/expired.
 */
const SubscriptionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    planId: { type: mongoose.Schema.Types.ObjectId, ref: "Plan", required: true },

    // Lifecycle state machine
    status: {
      type: String,
      enum: ["trial", "active", "past_due", "cancelled", "expired", "paused"],
      default: "trial",
      index: true,
    },

    // Dates
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true }, // next billing date or expiry
    trialEnd: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    pausedAt: { type: Date, default: null },

    // Grace period — after payment failure, keep access for N days
    gracePeriodEnd: { type: Date, default: null },

    // Auto-renewal
    autoRenew: { type: Boolean, default: true },
    renewalAttempts: { type: Number, default: 0 },
    lastRenewalAttempt: { type: Date, default: null },
    nextRetryDate: { type: Date, default: null },

    // Payment references
    paymentProvider: { type: String, enum: ["stripe", "razorpay", "manual"], default: "stripe" },
    externalSubscriptionId: { type: String, default: null }, // Stripe sub ID
    lastPaymentId: { type: String, default: null },

    // Metadata
    cancelReason: { type: String, default: null },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { timestamps: true }
);

// Compound index for quick "is user premium?" lookups
SubscriptionSchema.index({ userId: 1, status: 1 });
SubscriptionSchema.index({ endDate: 1, status: 1 }); // for cron expiry checks

SubscriptionSchema.methods.isActive = function () {
  const now = new Date();
  if (this.status === "active" || this.status === "trial") return true;
  // Grace period still counts as active
  if (this.status === "past_due" && this.gracePeriodEnd && this.gracePeriodEnd > now) return true;
  return false;
};

SubscriptionSchema.methods.toAPI = function () {
  return {
    id: this._id.toString(),
    userId: this.userId.toString(),
    planId: this.planId.toString(),
    status: this.status,
    startDate: this.startDate,
    endDate: this.endDate,
    trialEnd: this.trialEnd,
    cancelledAt: this.cancelledAt,
    autoRenew: this.autoRenew,
    gracePeriodEnd: this.gracePeriodEnd,
    renewalAttempts: this.renewalAttempts,
    paymentProvider: this.paymentProvider,
    externalSubscriptionId: this.externalSubscriptionId,
    cancelReason: this.cancelReason,
    isActive: this.isActive(),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model("Subscription", SubscriptionSchema);
