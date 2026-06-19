const { Router } = require("express");
const jwt = require("jsonwebtoken");
const { v4: uuidv4 } = require("uuid");
const Transaction = require("./models/Transaction");
const Invoice = require("./models/Invoice");
const { TOPICS } = require("@streaming/shared");

// -----------------------------------------------------------------------
// Auth middleware
// -----------------------------------------------------------------------
function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Missing token" });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || "dev-secret");
    next();
  } catch {
    return res.status(401).json({ error: "Invalid token" });
  }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Admin only" });
  next();
}

// -----------------------------------------------------------------------
// Stripe helpers (lazy-loaded to allow running without Stripe key)
// -----------------------------------------------------------------------
let stripeClient = null;
function getStripe() {
  if (!stripeClient && process.env.STRIPE_SECRET_KEY) {
    const Stripe = require("stripe");
    stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  }
  return stripeClient;
}

// -----------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------
function buildRoutes(producer) {
  const router = Router();

  // ===== Create checkout session (Stripe) =====
  router.post("/create-checkout", requireAuth, async (req, res) => {
    const { planId, planName, amount, currency = "usd", successUrl, cancelUrl } = req.body;
    const stripe = getStripe();
    if (!stripe) {
      // Dev mode — simulate a successful payment
      const tx = await Transaction.create({
        userId: req.user.sub,
        planId,
        amount,
        currency,
        provider: "stripe",
        status: "success",
        type: "subscription",
        externalId: `dev_${uuidv4()}`,
        description: `Subscription to ${planName || "Premium"}`,
      });
      // Generate invoice
      const invoice = await Invoice.create({
        userId: req.user.sub,
        transactionId: tx._id.toString(),
        invoiceNumber: `INV-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        status: "paid",
        items: [{ description: planName || "Premium subscription", amount, quantity: 1 }],
        subtotal: amount,
        total: amount,
        currency,
        paidAt: new Date(),
      });
      return res.json({
        mode: "dev",
        transactionId: tx._id.toString(),
        invoiceId: invoice._id.toString(),
        status: "success",
      });
    }

    // Real Stripe flow
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      mode: "subscription",
      line_items: [
        {
          price_data: {
            currency,
            product_data: { name: planName || "Streamly Premium" },
            unit_amount: amount,
            recurring: { interval: "month" },
          },
          quantity: 1,
        },
      ],
      metadata: { userId: req.user.sub, planId },
      success_url: successUrl || `${process.env.FRONTEND_URL || "http://localhost:3000"}/premium/success`,
      cancel_url: cancelUrl || `${process.env.FRONTEND_URL || "http://localhost:3000"}/premium`,
    });

    // Record pending transaction
    await Transaction.create({
      userId: req.user.sub,
      planId,
      amount,
      currency,
      provider: "stripe",
      status: "pending",
      type: "subscription",
      externalId: session.id,
      description: `Checkout for ${planName || "Premium"}`,
    });

    res.json({ sessionId: session.id, url: session.url });
  });

  // ===== Stripe Webhook =====
  router.post("/webhook/stripe", async (req, res) => {
    const stripe = getStripe();
    const sig = req.headers["stripe-signature"];
    let event;
    try {
      if (stripe && process.env.STRIPE_WEBHOOK_SECRET) {
        event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
      } else {
        event = req.body; // dev mode
      }
    } catch (err) {
      return res.status(400).json({ error: `Webhook Error: ${err.message}` });
    }

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object;
        const tx = await Transaction.findOne({ externalId: session.id });
        if (tx) {
          tx.status = "success";
          tx.externalInvoiceId = session.invoice;
          await tx.save();
          // Notify subscription service
          producer.emit("payment.success", "PaymentSuccess", {
            userId: tx.userId.toString(),
            transactionId: tx._id.toString(),
            planId: tx.planId,
          }, tx.userId.toString()).catch(() => { });
        }
        break;
      }
      case "invoice.payment_failed": {
        const invoice = event.data.object;
        const tx = await Transaction.findOne({ externalId: invoice.subscription });
        if (tx) {
          tx.status = "failed";
          tx.failureReason = "Payment declined";
          await tx.save();
          producer.emit("payment.failed", "PaymentFailed", {
            userId: tx.userId.toString(),
            transactionId: tx._id.toString(),
          }, tx.userId.toString()).catch(() => { });
        }
        break;
      }
    }
    res.json({ received: true });
  });

  // ===== User: Transaction history =====
  router.get("/transactions", requireAuth, async (req, res) => {
    const { page = 1, limit = 20 } = req.query;
    const filter = { userId: req.user.sub };
    const total = await Transaction.countDocuments(filter);
    const items = await Transaction.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));
    res.json({ items: items.map((t) => t.toAPI()), total, page: Number(page) });
  });

  // ===== User: Invoices =====
  router.get("/invoices", requireAuth, async (req, res) => {
    const items = await Invoice.find({ userId: req.user.sub }).sort({ createdAt: -1 }).limit(50);
    res.json({ items: items.map((i) => i.toAPI()) });
  });

  // ===== Admin: All transactions =====
  router.get("/admin/transactions", requireAuth, requireAdmin, async (req, res) => {
    const { status, provider, page = 1, limit = 50 } = req.query;
    const filter = {};
    if (status) filter.status = status;
    if (provider) filter.provider = provider;
    const total = await Transaction.countDocuments(filter);
    const items = await Transaction.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));
    res.json({ items: items.map((t) => t.toAPI()), total, page: Number(page), pages: Math.ceil(total / limit) });
  });

  // ===== Refund =====
  router.post("/refund", requireAuth, requireAdmin, async (req, res) => {
    const { transactionId, reason, amount } = req.body;
    const tx = await Transaction.findById(transactionId);
    if (!tx) return res.status(404).json({ error: "Transaction not found" });
    if (tx.status !== "success") return res.status(400).json({ error: "Can only refund successful payments" });

    const refundAmount = amount || tx.amount;
    const stripe = getStripe();
    if (stripe && tx.externalId) {
      await stripe.refunds.create({
        payment_intent: tx.externalId,
        amount: refundAmount,
        reason: "requested_by_customer",
      });
    }

    tx.status = refundAmount >= tx.amount ? "refunded" : "partially_refunded";
    tx.refundAmount = refundAmount;
    tx.refundReason = reason || "Admin refund";
    tx.refundedAt = new Date();
    await tx.save();

    res.json({ transaction: tx.toAPI() });
  });

  // ===== Admin: Revenue stats =====
  router.get("/admin/stats", requireAuth, requireAdmin, async (req, res) => {
    const [totalRevenue] = await Transaction.aggregate([
      { $match: { status: "success" } },
      { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]);
    const [refunds] = await Transaction.aggregate([
      { $match: { status: { $in: ["refunded", "partially_refunded"] } } },
      { $group: { _id: null, total: { $sum: "$refundAmount" }, count: { $sum: 1 } } },
    ]);
    const recentTx = await Transaction.find({ status: "success" })
      .sort({ createdAt: -1 })
      .limit(10);

    res.json({
      revenue: {
        total: totalRevenue?.total || 0,
        count: totalRevenue?.count || 0,
      },
      refunds: {
        total: refunds?.total || 0,
        count: refunds?.count || 0,
      },
      recentTransactions: recentTx.map((t) => t.toAPI()),
    });
  });

  return router;
}

module.exports = { buildRoutes };
