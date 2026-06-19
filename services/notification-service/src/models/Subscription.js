const mongoose = require("mongoose");

/**
 * Tiny projection of the auth-service subscriptions table. Updated via
 * `user.subscribed` events so we don't need a synchronous lookup on the
 * critical notification path.
 */
const SubscriptionSchema = new mongoose.Schema(
  {
    creatorId: { type: String, required: true, index: true },
    subscriberId: { type: String, required: true, index: true },
  },
  { timestamps: true }
);

SubscriptionSchema.index({ creatorId: 1, subscriberId: 1 }, { unique: true });

module.exports = mongoose.model("Subscription", SubscriptionSchema);
