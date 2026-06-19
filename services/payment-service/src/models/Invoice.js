const mongoose = require("mongoose");

/**
 * Invoice — generated for each billing cycle / payment.
 * Stored as a permanent record for tax + accounting.
 */
const InvoiceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
    subscriptionId: { type: String, default: null },
    transactionId: { type: String, default: null },

    invoiceNumber: { type: String, required: true, unique: true },
    status: { type: String, enum: ["draft", "open", "paid", "void", "uncollectible"], default: "draft" },

    // Line items
    items: [
      {
        description: { type: String },
        amount: { type: Number }, // in cents
        quantity: { type: Number, default: 1 },
      },
    ],

    subtotal: { type: Number, default: 0 },
    tax: { type: Number, default: 0 },
    total: { type: Number, required: true },
    currency: { type: String, default: "USD" },

    // Dates
    dueDate: { type: Date },
    paidAt: { type: Date, default: null },

    // Metadata
    billingAddress: { type: mongoose.Schema.Types.Mixed, default: {} },
    notes: { type: String, default: "" },
    pdfUrl: { type: String, default: null },
  },
  { timestamps: true }
);

InvoiceSchema.methods.toAPI = function () {
  return {
    id: this._id.toString(),
    userId: this.userId.toString(),
    subscriptionId: this.subscriptionId,
    transactionId: this.transactionId,
    invoiceNumber: this.invoiceNumber,
    status: this.status,
    items: this.items,
    subtotal: this.subtotal,
    tax: this.tax,
    total: this.total,
    currency: this.currency,
    dueDate: this.dueDate,
    paidAt: this.paidAt,
    pdfUrl: this.pdfUrl,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("Invoice", InvoiceSchema);
