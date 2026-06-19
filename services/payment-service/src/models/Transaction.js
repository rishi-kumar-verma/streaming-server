const mongoose = require("mongoose");

/**
 * Transaction — records every payment event (success, failure, refund).
 * Immutable append-only ledger.
 */
const TransactionSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    subscriptionId: { type: String, default: null },
    planId: { type: String, default: null },

    // Payment info
    amount: { type: Number, required: true }, // in cents
    currency: { type: String, default: "USD", uppercase: true },
    provider: { type: String, enum: ["stripe", "razorpay", "manual"], required: true },

    // Status
    status: {
      type: String,
      enum: ["pending", "success", "failed", "refunded", "partially_refunded"],
      default: "pending",
      index: true,
    },

    // Type
    type: {
      type: String,
      enum: ["subscription", "one_time", "refund"],
      default: "subscription",
    },

    // Provider references
    externalId: { type: String, default: null }, // Stripe payment_intent ID, etc.
    externalInvoiceId: { type: String, default: null },
    receiptUrl: { type: String, default: null },

    // Payment method
    paymentMethod: {
      type: { type: String, default: null }, // card, upi, wallet
      last4: { type: String, default: null },
      brand: { type: String, default: null }, // visa, mastercard
      wallet: { type: String, default: null }, // paytm, gpay
    },

    // Refund info
    refundAmount: { type: Number, default: 0 },
    refundReason: { type: String, default: null },
    refundedAt: { type: Date, default: null },

    // Metadata
    description: { type: String, default: "" },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    failureReason: { type: String, default: null },
  },
  { timestamps: true }
);

TransactionSchema.index({ userId: 1, createdAt: -1 });
TransactionSchema.index({ externalId: 1 });

TransactionSchema.methods.toAPI = function () {
  return {
    id: this._id.toString(),
    userId: this.userId.toString(),
    subscriptionId: this.subscriptionId,
    planId: this.planId,
    amount: this.amount,
    currency: this.currency,
    provider: this.provider,
    status: this.status,
    type: this.type,
    externalId: this.externalId,
    externalInvoiceId: this.externalInvoiceId,
    receiptUrl: this.receiptUrl,
    paymentMethod: this.paymentMethod,
    refundAmount: this.refundAmount,
    refundReason: this.refundReason,
    refundedAt: this.refundedAt,
    description: this.description,
    failureReason: this.failureReason,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("Transaction", TransactionSchema);
