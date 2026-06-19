const { Router } = require("express");
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const Plan = require("./models/Plan");
const Subscription = require("./models/Subscription");
const FeatureFlag = require("./models/FeatureFlag");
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
// Validation schemas
// -----------------------------------------------------------------------
const CreatePlanSchema = z.object({
  name: z.string().min(2).max(100),
  slug: z.string().min(2).max(50).regex(/^[a-z0-9-]+$/),
  description: z.string().max(500).optional(),
  badge: z.string().max(10).optional(),
  priceInCents: z.number().int().min(0),
  currency: z.string().length(3).optional(),
  interval: z.enum(["monthly", "quarterly", "yearly", "lifetime"]),
  intervalCount: z.number().int().min(1).optional(),
  trialDays: z.number().int().min(0).optional(),
  features: z.object({
    noAds: z.boolean().optional(),
    exclusiveContent: z.boolean().optional(),
    earlyAccess: z.boolean().optional(),
    offlineDownload: z.boolean().optional(),
    higherQuality: z.boolean().optional(),
    familySharing: z.boolean().optional(),
    maxFamilyMembers: z.number().int().min(0).optional(),
    prioritySupport: z.boolean().optional(),
  }).optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
  highlighted: z.boolean().optional(),
});

// -----------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------
function buildRoutes(producer) {
  const router = Router();

  // ===== PUBLIC: List active plans =====
  router.get("/plans", async (req, res) => {
    const plans = await Plan.find({ active: true }).sort({ sortOrder: 1 });
    res.json({ items: plans.map((p) => p.toAPI()) });
  });

  router.get("/plans/:idOrSlug", async (req, res) => {
    const { idOrSlug } = req.params;
    const plan = idOrSlug.match(/^[0-9a-f]{24}$/)
      ? await Plan.findById(idOrSlug)
      : await Plan.findOne({ slug: idOrSlug });
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    res.json(plan.toAPI());
  });

  // ===== ADMIN: Plan CRUD =====
  router.get("/admin/plans", requireAuth, requireAdmin, async (req, res) => {
    const plans = await Plan.find().sort({ sortOrder: 1 });
    res.json({ items: plans.map((p) => p.toAPI()) });
  });

  router.post("/admin/plans", requireAuth, requireAdmin, async (req, res) => {
    const parsed = CreatePlanSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    const existing = await Plan.findOne({ slug: parsed.data.slug });
    if (existing) return res.status(409).json({ error: "Slug already exists" });
    const plan = await Plan.create(parsed.data);
    res.status(201).json(plan.toAPI());
  });

  router.patch("/admin/plans/:id", requireAuth, requireAdmin, async (req, res) => {
    const plan = await Plan.findById(req.params.id);
    if (!plan) return res.status(404).json({ error: "Plan not found" });
    const allowed = [
      "name", "description", "badge", "priceInCents", "currency",
      "interval", "intervalCount", "trialDays", "features",
      "active", "sortOrder", "highlighted",
      "stripeProductId", "stripePriceId", "razorpayPlanId",
    ];
    for (const key of allowed) {
      if (req.body[key] !== undefined) plan[key] = req.body[key];
    }
    await plan.save();
    res.json(plan.toAPI());
  });

  router.delete("/admin/plans/:id", requireAuth, requireAdmin, async (req, res) => {
    await Plan.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  });

  // ===== USER: My subscription =====
  router.get("/my-subscription", requireAuth, async (req, res) => {
    const sub = await Subscription.findOne({
      userId: req.user.sub,
      status: { $in: ["active", "trial", "past_due"] },
    }).populate("planId").sort({ createdAt: -1 });
    if (!sub) return res.json({ subscription: null, isPremium: false, features: {} });
    const plan = sub.planId;
    res.json({
      subscription: sub.toAPI(),
      isPremium: sub.isActive(),
      features: plan ? plan.features : {},
      plan: plan ? plan.toAPI() : null,
    });
  });

  // ===== USER: Subscribe to a plan =====
  router.post("/subscribe", requireAuth, async (req, res) => {
    const { planId, paymentProvider = "stripe" } = req.body;
    const plan = await Plan.findById(planId);
    if (!plan || !plan.active) return res.status(404).json({ error: "Plan not available" });

    // Check if already subscribed
    const existing = await Subscription.findOne({
      userId: req.user.sub,
      status: { $in: ["active", "trial", "past_due"] },
    });
    if (existing) return res.status(409).json({ error: "Already subscribed", subscription: existing.toAPI() });

    const now = new Date();
    const hasTrial = plan.trialDays > 0;
    const trialEnd = hasTrial ? new Date(now.getTime() + plan.trialDays * 86400000) : null;

    // Calculate end date based on interval
    const endDate = new Date(hasTrial ? trialEnd : now);
    if (plan.interval === "monthly") endDate.setMonth(endDate.getMonth() + plan.intervalCount);
    else if (plan.interval === "quarterly") endDate.setMonth(endDate.getMonth() + 3);
    else if (plan.interval === "yearly") endDate.setFullYear(endDate.getFullYear() + 1);
    else if (plan.interval === "lifetime") endDate.setFullYear(endDate.getFullYear() + 100);

    const sub = await Subscription.create({
      userId: req.user.sub,
      planId: plan._id,
      status: hasTrial ? "trial" : "active",
      startDate: now,
      endDate,
      trialEnd,
      paymentProvider,
      autoRenew: plan.interval !== "lifetime",
    });

    // Emit Kafka event
    producer
      .emit(TOPICS.USER_SUBSCRIBED || "user.premium.activated", "PremiumActivated", {
        userId: req.user.sub,
        planId: plan._id.toString(),
        status: sub.status,
      }, req.user.sub)
      .catch(() => { });

    res.status(201).json({
      subscription: sub.toAPI(),
      isPremium: true,
      features: plan.features,
      plan: plan.toAPI(),
    });
  });

  // ===== USER: Cancel subscription =====
  router.post("/cancel", requireAuth, async (req, res) => {
    const { reason } = req.body || {};
    const sub = await Subscription.findOne({
      userId: req.user.sub,
      status: { $in: ["active", "trial", "past_due"] },
    });
    if (!sub) return res.status(404).json({ error: "No active subscription" });
    sub.status = "cancelled";
    sub.cancelledAt = new Date();
    sub.autoRenew = false;
    sub.cancelReason = reason || null;
    await sub.save();
    res.json({ subscription: sub.toAPI() });
  });

  // ===== USER: Reactivate =====
  router.post("/reactivate", requireAuth, async (req, res) => {
    const sub = await Subscription.findOne({
      userId: req.user.sub,
      status: "cancelled",
      endDate: { $gt: new Date() }, // only if not yet expired
    }).sort({ cancelledAt: -1 });
    if (!sub) return res.status(404).json({ error: "No reactivatable subscription" });
    sub.status = "active";
    sub.cancelledAt = null;
    sub.autoRenew = true;
    sub.cancelReason = null;
    await sub.save();
    res.json({ subscription: sub.toAPI() });
  });

  // ===== ADMIN: List all subscriptions =====
  router.get("/admin/subscriptions", requireAuth, requireAdmin, async (req, res) => {
    const { status, page = 1, limit = 50 } = req.query;
    const filter = {};
    if (status) filter.status = status;
    const total = await Subscription.countDocuments(filter);
    const items = await Subscription.find(filter)
      .populate("planId")
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));
    res.json({
      items: items.map((s) => ({ ...s.toAPI(), plan: s.planId?.toAPI() })),
      total,
      page: Number(page),
      pages: Math.ceil(total / limit),
    });
  });

  // ===== ADMIN: Check if user is premium (internal) =====
  router.get("/check/:userId", async (req, res) => {
    const sub = await Subscription.findOne({
      userId: req.params.userId,
      status: { $in: ["active", "trial", "past_due"] },
    }).populate("planId");
    if (!sub || !sub.isActive()) {
      return res.json({ isPremium: false, features: {} });
    }
    res.json({
      isPremium: true,
      features: sub.planId?.features || {},
      plan: sub.planId?.toAPI(),
      subscription: sub.toAPI(),
    });
  });

  // ===== FEATURE FLAGS =====
  router.get("/feature-flags", async (req, res) => {
    const flags = await FeatureFlag.find({ enabled: true });
    res.json({ items: flags.map((f) => f.toAPI()) });
  });

  router.get("/admin/feature-flags", requireAuth, requireAdmin, async (req, res) => {
    const flags = await FeatureFlag.find().sort({ key: 1 });
    res.json({ items: flags.map((f) => f.toAPI()) });
  });

  router.post("/admin/feature-flags", requireAuth, requireAdmin, async (req, res) => {
    const { key, name, description, enabled, rules, category } = req.body;
    const flag = await FeatureFlag.create({ key, name, description, enabled, rules, category });
    res.status(201).json(flag.toAPI());
  });

  router.patch("/admin/feature-flags/:id", requireAuth, requireAdmin, async (req, res) => {
    const flag = await FeatureFlag.findById(req.params.id);
    if (!flag) return res.status(404).json({ error: "Not found" });
    const allowed = ["name", "description", "enabled", "rules", "category"];
    for (const k of allowed) if (req.body[k] !== undefined) flag[k] = req.body[k];
    await flag.save();
    res.json(flag.toAPI());
  });

  router.delete("/admin/feature-flags/:id", requireAuth, requireAdmin, async (req, res) => {
    await FeatureFlag.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  });

  // ===== WEBHOOK: payment success (called by payment service) =====
  router.post("/webhook/payment-success", async (req, res) => {
    const { userId, subscriptionId } = req.body;
    const sub = await Subscription.findById(subscriptionId);
    if (!sub) return res.status(404).json({ error: "Not found" });
    sub.status = "active";
    sub.renewalAttempts = 0;
    sub.gracePeriodEnd = null;
    sub.lastRenewalAttempt = new Date();
    await sub.save();
    res.json({ ok: true });
  });

  // ===== WEBHOOK: payment failed =====
  router.post("/webhook/payment-failed", async (req, res) => {
    const { subscriptionId } = req.body;
    const sub = await Subscription.findById(subscriptionId);
    if (!sub) return res.status(404).json({ error: "Not found" });
    sub.renewalAttempts += 1;
    sub.lastRenewalAttempt = new Date();
    // Grace period: 7 days after first failure
    if (sub.renewalAttempts === 1) {
      sub.status = "past_due";
      sub.gracePeriodEnd = new Date(Date.now() + 7 * 86400000);
    }
    // After 3 attempts, expire
    if (sub.renewalAttempts >= 3) {
      sub.status = "expired";
    } else {
      // Retry in 2 days
      sub.nextRetryDate = new Date(Date.now() + 2 * 86400000);
    }
    await sub.save();
    res.json({ ok: true });
  });

  return router;
}

module.exports = { buildRoutes };
