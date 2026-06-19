#!/usr/bin/env node
/**
 * Seed script — populates subscription plans, sample ads,
 * and feature flags directly via MongoDB so the Premium page
 * and admin dashboard have data to display.
 *
 * Run:  node scripts/seed-premium.js
 */
const mongoose = require("mongoose");

const MONGO_SUBS = process.env.MONGO_SUBS || "mongodb://localhost:27017/streamly_subscriptions";
const MONGO_ADS = process.env.MONGO_ADS || "mongodb://localhost:27017/streamly_ads";

// ---- Inline schemas (matches the service models) ----

const PlanSchema = new mongoose.Schema({
  name: String, slug: { type: String, unique: true, lowercase: true },
  description: { type: String, default: "" }, badge: { type: String, default: "⭐" },
  priceInCents: Number, currency: { type: String, default: "USD" },
  interval: String, intervalCount: { type: Number, default: 1 },
  trialDays: { type: Number, default: 0 },
  features: {
    noAds: { type: Boolean, default: true }, exclusiveContent: { type: Boolean, default: false },
    earlyAccess: { type: Boolean, default: false }, offlineDownload: { type: Boolean, default: false },
    higherQuality: { type: Boolean, default: false }, familySharing: { type: Boolean, default: false },
    maxFamilyMembers: { type: Number, default: 0 }, prioritySupport: { type: Boolean, default: false },
  },
  active: { type: Boolean, default: true }, sortOrder: { type: Number, default: 0 },
  highlighted: { type: Boolean, default: false },
  stripeProductId: String, stripePriceId: String, razorpayPlanId: String,
}, { timestamps: true });

const FeatureFlagSchema = new mongoose.Schema({
  key: { type: String, unique: true }, name: String, description: String,
  enabled: { type: Boolean, default: false }, category: String,
  rules: [{ target: String, percentage: Number, value: mongoose.Schema.Types.Mixed }],
}, { timestamps: true });

const AdSchema = new mongoose.Schema({
  title: String, advertiser: String, type: { type: String, default: "image" },
  mediaUrl: String, thumbnailUrl: String, clickUrl: String, ctaText: String,
  skippable: { type: Boolean, default: true }, skipAfterSeconds: { type: Number, default: 5 },
  durationSeconds: { type: Number, default: 15 }, position: { type: String, default: "pre_roll" },
  startDate: Date, endDate: Date,
  targeting: {
    geos: [String], devices: [String], categories: [String],
    excludePremium: { type: Boolean, default: true },
  },
  maxImpressions: { type: Number, default: 0 }, maxImpressionsPerUser: { type: Number, default: 0 },
  priority: { type: Number, default: 0 }, weight: { type: Number, default: 1 },
  abTestGroup: String, abTestVariant: String,
  metrics: {
    impressions: { type: Number, default: 0 }, clicks: { type: Number, default: 0 },
    completions: { type: Number, default: 0 }, skips: { type: Number, default: 0 },
    revenue: { type: Number, default: 0 },
  },
  active: { type: Boolean, default: true },
}, { timestamps: true });

// ---- Data ----

const plans = [
  {
    name: "Premium Monthly", slug: "premium-monthly",
    description: "Ad-free streaming, exclusive content, and early access to new videos.",
    badge: "⭐", priceInCents: 999, currency: "USD", interval: "monthly",
    intervalCount: 1, trialDays: 7,
    features: {
      noAds: true, exclusiveContent: true, earlyAccess: true,
      offlineDownload: false, higherQuality: true, familySharing: false,
      maxFamilyMembers: 0, prioritySupport: false
    },
    active: true, sortOrder: 1, highlighted: true,
  },
  {
    name: "Premium Yearly", slug: "premium-yearly",
    description: "Everything in Monthly, save 33%. Best value for committed viewers.",
    badge: "💎", priceInCents: 7999, currency: "USD", interval: "yearly",
    intervalCount: 1, trialDays: 14,
    features: {
      noAds: true, exclusiveContent: true, earlyAccess: true,
      offlineDownload: true, higherQuality: true, familySharing: false,
      maxFamilyMembers: 0, prioritySupport: true
    },
    active: true, sortOrder: 2, highlighted: false,
  },
  {
    name: "Family Plan", slug: "premium-family",
    description: "Share premium with up to 5 family members. Everyone gets ad-free.",
    badge: "👨‍👩‍👧‍👦", priceInCents: 1499, currency: "USD", interval: "monthly",
    intervalCount: 1, trialDays: 7,
    features: {
      noAds: true, exclusiveContent: true, earlyAccess: true,
      offlineDownload: true, higherQuality: true, familySharing: true,
      maxFamilyMembers: 5, prioritySupport: true
    },
    active: true, sortOrder: 3, highlighted: false,
  },
];

const ads = [
  {
    title: "Summer Sale — 50% Off", advertiser: "TechStore Pro", type: "image",
    mediaUrl: "https://picsum.photos/seed/ad1/1280/720",
    clickUrl: "https://example.com/summer-sale", ctaText: "Shop Now",
    skippable: true, skipAfterSeconds: 5, durationSeconds: 15, position: "pre_roll",
    priority: 10, weight: 5,
    targeting: { geos: [], devices: [], categories: [], excludePremium: true },
    active: true,
  },
  {
    title: "Learn to Code — Free Course", advertiser: "CodeAcademy Plus", type: "image",
    mediaUrl: "https://picsum.photos/seed/ad2/1280/720",
    clickUrl: "https://example.com/code-course", ctaText: "Start Learning",
    skippable: false, durationSeconds: 10, position: "pre_roll",
    priority: 5, weight: 3,
    targeting: { geos: [], devices: [], categories: ["technology", "education"], excludePremium: true },
    active: true,
  },
];

const featureFlags = [
  {
    key: "ads.preroll_enabled", name: "Pre-roll Ads",
    description: "Show pre-roll ads to free users", enabled: true, category: "ads"
  },
  {
    key: "premium.early_access", name: "Early Access",
    description: "Enable early access feature for premium users", enabled: true, category: "premium"
  },
  {
    key: "premium.offline_download", name: "Offline Download",
    description: "Allow premium users to download videos", enabled: false, category: "premium"
  },
];

// ---- Main ----

async function main() {
  console.log("🌱 Seeding premium data...\n");

  // Connect to subscriptions DB
  const subConn = await mongoose.createConnection(MONGO_SUBS).asPromise();
  const Plan = subConn.model("Plan", PlanSchema);
  const Flag = subConn.model("FeatureFlag", FeatureFlagSchema);

  // Connect to ads DB
  const adsConn = await mongoose.createConnection(MONGO_ADS).asPromise();
  const Ad = adsConn.model("Ad", AdSchema);

  // Seed plans (upsert by slug)
  for (const p of plans) {
    const res = await Plan.findOneAndUpdate({ slug: p.slug }, p, { upsert: true, new: true });
    console.log(`  ✅ Plan "${res.name}" (${res._id})`);
  }

  // Seed ads (upsert by title)
  for (const a of ads) {
    const res = await Ad.findOneAndUpdate({ title: a.title }, a, { upsert: true, new: true });
    console.log(`  ✅ Ad "${res.title}" (${res._id})`);
  }

  // Seed feature flags (upsert by key)
  for (const f of featureFlags) {
    const res = await Flag.findOneAndUpdate({ key: f.key }, f, { upsert: true, new: true });
    console.log(`  ✅ Flag "${res.key}" (${res._id})`);
  }

  await subConn.close();
  await adsConn.close();
  console.log("\n🎉 Seed complete!");
  process.exit(0);
}

main().catch((err) => { console.error(err); process.exit(1); });
