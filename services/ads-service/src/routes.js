const { Router } = require("express");
const jwt = require("jsonwebtoken");
const Ad = require("./models/Ad");
const AdEvent = require("./models/AdEvent");

// Auth middleware
function optionalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (token) {
    try { req.user = jwt.verify(token, process.env.JWT_SECRET || "dev-secret"); } catch { }
  }
  next();
}

function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Missing token" });
  try { req.user = jwt.verify(token, process.env.JWT_SECRET || "dev-secret"); next(); }
  catch { return res.status(401).json({ error: "Invalid token" }); }
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Admin only" });
  next();
}

function buildRoutes() {
  const router = Router();

  // ===== PUBLIC: Get ads for a video play =====
  // Called by the player before/during playback.
  // Premium users get nothing; free users get targeted ads.
  router.get("/serve", optionalAuth, async (req, res) => {
    const { position = "pre_roll", videoCategory, geo, device } = req.query;
    const isPremium = req.query.isPremium === "true";

    // Premium users see no ads
    if (isPremium) return res.json({ ads: [] });

    const now = new Date();
    const filter = {
      active: true,
      position,
      $or: [
        { startDate: null },
        { startDate: { $lte: now } },
      ],
      $and: [
        { $or: [{ endDate: null }, { endDate: { $gte: now } }] },
        { $or: [{ maxImpressions: 0 }, { "metrics.impressions": { $lt: "$maxImpressions" } }] },
      ],
      "targeting.excludePremium": true,
    };

    // Geo targeting
    if (geo) {
      filter.$or = [
        { "targeting.geos": { $size: 0 } },
        { "targeting.geos": geo.toUpperCase() },
      ];
    }

    // Device targeting
    if (device) {
      filter.$and.push({
        $or: [
          { "targeting.devices": { $size: 0 } },
          { "targeting.devices": device },
        ],
      });
    }

    // Get candidates sorted by priority + weighted random
    const candidates = await Ad.find({
      active: true,
      position,
      "targeting.excludePremium": true,
    })
      .sort({ priority: -1, weight: -1 })
      .limit(10);

    // Filter by date
    const eligible = candidates.filter((ad) => {
      if (ad.startDate && ad.startDate > now) return false;
      if (ad.endDate && ad.endDate < now) return false;
      if (ad.maxImpressions > 0 && ad.metrics.impressions >= ad.maxImpressions) return false;
      return true;
    });

    // Weighted random selection — pick 1–2 ads
    const selected = weightedSelect(eligible, position === "mid_roll" ? 1 : 1);

    res.json({
      ads: selected.map((ad) => ({
        id: ad._id.toString(),
        type: ad.type,
        mediaUrl: ad.mediaUrl,
        thumbnailUrl: ad.thumbnailUrl,
        clickUrl: ad.clickUrl,
        ctaText: ad.ctaText,
        skippable: ad.skippable,
        skipAfterSeconds: ad.skipAfterSeconds,
        durationSeconds: ad.durationSeconds,
        position: ad.position,
        advertiser: ad.advertiser,
        title: ad.title,
      })),
    });
  });

  // ===== Track ad event =====
  router.post("/event", optionalAuth, async (req, res) => {
    const { adId, type, videoId, device, geo } = req.body;
    if (!adId || !type) return res.status(400).json({ error: "adId and type required" });

    await AdEvent.create({
      adId,
      userId: req.user?.sub || null,
      videoId,
      type,
      device,
      geo,
    });

    // Update denormalized metrics on the ad
    const metricMap = {
      impression: "metrics.impressions",
      click: "metrics.clicks",
      complete: "metrics.completions",
      skip: "metrics.skips",
    };
    if (metricMap[type]) {
      await Ad.updateOne({ _id: adId }, { $inc: { [metricMap[type]]: 1 } });
    }

    res.json({ ok: true });
  });

  // ===== ADMIN: CRUD ads =====
  router.get("/admin/ads", requireAuth, requireAdmin, async (req, res) => {
    const { active, type, page = 1, limit = 50 } = req.query;
    const filter = {};
    if (active !== undefined) filter.active = active === "true";
    if (type) filter.type = type;
    const total = await Ad.countDocuments(filter);
    const items = await Ad.find(filter)
      .sort({ priority: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(Number(limit));
    res.json({ items: items.map((a) => a.toAPI()), total, page: Number(page) });
  });

  router.post("/admin/ads", requireAuth, requireAdmin, async (req, res) => {
    const ad = await Ad.create(req.body);
    res.status(201).json(ad.toAPI());
  });

  router.patch("/admin/ads/:id", requireAuth, requireAdmin, async (req, res) => {
    const ad = await Ad.findById(req.params.id);
    if (!ad) return res.status(404).json({ error: "Ad not found" });
    Object.assign(ad, req.body);
    await ad.save();
    res.json(ad.toAPI());
  });

  router.delete("/admin/ads/:id", requireAuth, requireAdmin, async (req, res) => {
    await Ad.findByIdAndDelete(req.params.id);
    res.json({ ok: true });
  });

  // ===== ADMIN: Ads analytics =====
  router.get("/admin/analytics", requireAuth, requireAdmin, async (req, res) => {
    const { days = 7 } = req.query;
    const since = new Date(Date.now() - days * 86400000);

    const [totals] = await Ad.aggregate([
      {
        $group: {
          _id: null,
          totalImpressions: { $sum: "$metrics.impressions" },
          totalClicks: { $sum: "$metrics.clicks" },
          totalCompletions: { $sum: "$metrics.completions" },
          totalSkips: { $sum: "$metrics.skips" },
          totalRevenue: { $sum: "$metrics.revenue" },
        }
      },
    ]);

    const daily = await AdEvent.aggregate([
      { $match: { timestamp: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$timestamp" } },
          impressions: { $sum: { $cond: [{ $eq: ["$type", "impression"] }, 1, 0] } },
          clicks: { $sum: { $cond: [{ $eq: ["$type", "click"] }, 1, 0] } },
          completions: { $sum: { $cond: [{ $eq: ["$type", "complete"] }, 1, 0] } },
        }
      },
      { $sort: { _id: 1 } },
    ]);

    const topAds = await Ad.find({ active: true })
      .sort({ "metrics.impressions": -1 })
      .limit(5)
      .then((ads) => ads.map((a) => a.toAPI()));

    res.json({
      totals: totals || { totalImpressions: 0, totalClicks: 0, totalCompletions: 0, totalSkips: 0, totalRevenue: 0 },
      daily,
      topAds,
    });
  });

  return router;
}

// Weighted random selection helper
function weightedSelect(items, count) {
  if (!items.length) return [];
  const totalWeight = items.reduce((s, i) => s + (i.weight || 1), 0);
  const selected = [];
  for (let i = 0; i < Math.min(count, items.length); i++) {
    let rand = Math.random() * totalWeight;
    for (const item of items) {
      rand -= item.weight || 1;
      if (rand <= 0) {
        selected.push(item);
        break;
      }
    }
  }
  return selected.length ? selected : [items[0]];
}

module.exports = { buildRoutes };
