const { Router } = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { z } = require("zod");

const User = require("./models/User");
const { TOPICS } = require("@streaming/shared");

// -----------------------------------------------------------------------
// Validation schemas
// -----------------------------------------------------------------------
const RegisterSchema = z.object({
  email: z.string().email(),
  username: z.string().min(3).max(32),
  password: z.string().min(8).max(128),
  role: z.enum(["user", "creator"]).optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

// PATCH /me — every field is optional. `currentPassword` is required only
// when the caller wants to change `password`.
const UpdateProfileSchema = z
  .object({
    username: z.string().min(3).max(32).optional(),
    bio: z.string().max(500).optional(),
    avatarUrl: z.string().url().nullable().optional(),
    adsEnabled: z.boolean().optional(),
    currentPassword: z.string().min(1).optional(),
    password: z.string().min(8).max(128).optional(),
  })
  .refine((d) => !d.password || d.currentPassword, {
    message: "currentPassword is required when changing password",
    path: ["currentPassword"],
  });

// POST /channel — create or update the caller's channel. Creating a
// channel also promotes the caller's role from "user" → "creator" so
// they immediately unlock the upload + edit endpoints. Calling this
// again after a channel exists just updates the metadata (idempotent).
const CreateChannelSchema = z.object({
  channelName: z.string().min(2).max(100),
  bio: z.string().max(500).optional(),
  channelBanner: z.string().url().nullable().optional(),
  avatarUrl: z.string().url().nullable().optional(),
});

// -----------------------------------------------------------------------
// JWT helpers
// -----------------------------------------------------------------------
function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, username: user.username },
    process.env.JWT_SECRET || "dev-secret",
    { expiresIn: process.env.JWT_EXPIRES_IN || "1d" }
  );
}

/**
 * Auth middleware shared with the gateway via JWT verification. We export
 * it so other services can re-use the same secret if desired.
 */
function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Missing bearer token" });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || "dev-secret");
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
}

// -----------------------------------------------------------------------
// Routes
// -----------------------------------------------------------------------
function buildRoutes({ producer, log }) {
  const router = Router();

  router.post("/register", async (req, res) => {
    const parsed = RegisterSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const { email, username, password, role = "user" } = parsed.data;
    const exists = await User.findOne({ $or: [{ email }, { username }] });
    if (exists) return res.status(409).json({ error: "Email or username already in use" });

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({ email, username, passwordHash, role });

    // Fire-and-forget event so other services can react (welcome emails,
    // recommendation seeding, etc.). We do not block the response on this.
    producer
      .emit(TOPICS.USER_REGISTERED, "UserRegistered", user.toSafeJSON(), user.id)
      .catch((err) => log.warn({ err: err.message }, "Failed to emit UserRegistered"));

    const token = signToken({ id: user.id, role: user.role, username: user.username });
    res.status(201).json({ token, user: user.toSafeJSON() });
  });

  router.post("/login", async (req, res) => {
    const parsed = LoginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const user = await User.findOne({ email: parsed.data.email });
    if (!user) return res.status(401).json({ error: "Invalid credentials" });

    const ok = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!ok) return res.status(401).json({ error: "Invalid credentials" });

    const token = signToken({ id: user.id, role: user.role, username: user.username });
    res.json({ token, user: user.toSafeJSON() });
  });

  router.get("/me", requireAuth, async (req, res) => {
    const user = await User.findById(req.user.sub);
    if (!user) return res.status(404).json({ error: "Not found" });
    res.json(user.toSafeJSON());
  });

  // PATCH /me — update profile fields. Returns the updated user *plus* a
  // freshly signed JWT, since `username` is embedded in the token claims.
  router.patch("/me", requireAuth, async (req, res) => {
    const parsed = UpdateProfileSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const me = await User.findById(req.user.sub);
    if (!me) return res.status(404).json({ error: "Not found" });

    const { username, bio, avatarUrl, adsEnabled, currentPassword, password } = parsed.data;

    if (typeof username === "string" && username !== me.username) {
      const taken = await User.findOne({ username, _id: { $ne: me._id } });
      if (taken) return res.status(409).json({ error: "Username already in use" });
      me.username = username;
    }
    if (typeof bio === "string") me.bio = bio;
    if (avatarUrl === null || typeof avatarUrl === "string") me.avatarUrl = avatarUrl;
    if (typeof adsEnabled === "boolean") me.adsEnabled = adsEnabled;

    if (password) {
      const ok = await bcrypt.compare(currentPassword, me.passwordHash);
      if (!ok) return res.status(401).json({ error: "Current password is incorrect" });
      me.passwordHash = await bcrypt.hash(password, 12);
    }

    await me.save();

    // Re-sign so the new username travels in the JWT claims.
    const token = signToken({ id: me.id, role: me.role, username: me.username });
    res.json({ token, user: me.toSafeJSON() });
  });

  // GET /users/:id — public profile. No auth required.
  router.get("/users/:id", async (req, res) => {
    const user = await User.findById(req.params.id).catch(() => null);
    if (!user) return res.status(404).json({ error: "Not found" });
    const safe = user.toSafeJSON();
    // Strip private fields from public lookups.
    delete safe.email;
    res.json(safe);
  });

  // POST /subscribe/:creatorId — toggle subscribe/unsubscribe.
  // Returns { ok, subscribed (bool), subscriptions (array) }
  router.post("/subscribe/:creatorId", requireAuth, async (req, res) => {
    const me = await User.findById(req.user.sub);
    if (!me) return res.status(404).json({ error: "Not found" });
    const { creatorId } = req.params;
    if (creatorId === req.user.sub) return res.status(400).json({ error: "Cannot self-subscribe" });

    const idx = me.subscriptions.map(String).indexOf(creatorId);
    let subscribed;
    if (idx === -1) {
      // Subscribe
      me.subscriptions.push(creatorId);
      subscribed = true;
      await me.save();
      producer
        .emit(TOPICS.USER_SUBSCRIBED, "UserSubscribed", { userId: me.id, creatorId }, me.id)
        .catch((err) => log.warn({ err: err.message }, "emit UserSubscribed"));
    } else {
      // Unsubscribe
      me.subscriptions.splice(idx, 1);
      subscribed = false;
      await me.save();
    }

    res.json({ ok: true, subscribed, subscriptions: me.subscriptions.map(String) });
  });

  // POST /channel — create-or-update the caller's channel.
  //
  // The first call promotes the user's role to "creator" so all the
  // creator-only endpoints (upload, edit, delete) start working
  // immediately. We return a freshly-signed JWT so the new role
  // travels in the token claims without a re-login round trip.
  //
  // Subsequent calls are treated as "edit channel" — no role change,
  // no Kafka event, just a metadata update.
  router.post("/channel", requireAuth, async (req, res) => {
    const parsed = CreateChannelSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const me = await User.findById(req.user.sub);
    if (!me) return res.status(404).json({ error: "Not found" });

    const isFirstTime = !me.channelCreatedAt;
    me.channelName = parsed.data.channelName;
    if (typeof parsed.data.bio === "string") me.bio = parsed.data.bio;
    if (parsed.data.channelBanner === null || typeof parsed.data.channelBanner === "string") {
      me.channelBanner = parsed.data.channelBanner;
    }
    if (parsed.data.avatarUrl === null || typeof parsed.data.avatarUrl === "string") {
      me.avatarUrl = parsed.data.avatarUrl;
    }

    if (isFirstTime) {
      me.channelCreatedAt = new Date();
      // Promote "user" → "creator". Admins keep their elevated role.
      if (me.role === "user") me.role = "creator";
    }

    await me.save();

    if (isFirstTime) {
      producer
        .emit(
          TOPICS.CHANNEL_CREATED,
          "ChannelCreated",
          { userId: me.id, channelName: me.channelName },
          me.id
        )
        .catch((err) => log.warn({ err: err.message }, "emit ChannelCreated"));
    }

    // Re-sign so the new role (creator) lands in the JWT claims.
    const token = signToken({ id: me.id, role: me.role, username: me.username });
    res.json({ token, user: me.toSafeJSON(), promoted: isFirstTime });
  });

  // Internal endpoint used by other services / gateway to validate a token
  // without re-implementing JWT logic everywhere. NOT exposed publicly via
  // ingress in production — gateway will call it server-to-server.
  router.post("/verify", (req, res) => {
    const { token } = req.body || {};
    if (!token) return res.status(400).json({ error: "Missing token" });
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET || "dev-secret");
      res.json({ valid: true, payload });
    } catch {
      res.status(401).json({ valid: false });
    }
  });

  // ================================================================
  // ADMIN — User management
  // ================================================================
  function requireAdmin(req, res, next) {
    if (req.user?.role !== "admin") return res.status(403).json({ error: "Admin only" });
    next();
  }

  // GET /admin/users — list users with pagination + filters
  router.get("/admin/users", requireAuth, requireAdmin, async (req, res) => {
    const { q, role, blocked, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (q) {
      filter.$or = [
        { username: { $regex: q, $options: "i" } },
        { email: { $regex: q, $options: "i" } },
      ];
    }
    if (role) filter.role = role;
    if (blocked === "true") filter.blocked = true;
    if (blocked === "false") filter.$or = [...(filter.$or || [])].length
      ? (filter.blocked = { $ne: true })
      : (filter.blocked = { $ne: true });
    // Simplified blocked filter
    if (blocked === "true") filter.blocked = true;
    else if (blocked === "false") filter.blocked = { $ne: true };

    const skip = (Math.max(1, Number(page)) - 1) * Number(limit);
    const [items, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(Number(limit)),
      User.countDocuments(filter),
    ]);
    res.json({
      items: items.map((u) => ({
        ...u.toSafeJSON(),
        blocked: !!u.blocked,
        blockedAt: u.blockedAt || null,
        blockedReason: u.blockedReason || null,
      })),
      total,
      page: Number(page),
      totalPages: Math.ceil(total / Number(limit)),
    });
  });

  // GET /admin/users/:id — single user detail
  router.get("/admin/users/:id", requireAuth, requireAdmin, async (req, res) => {
    const user = await User.findById(req.params.id).catch(() => null);
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json({
      ...user.toSafeJSON(),
      blocked: !!user.blocked,
      blockedAt: user.blockedAt || null,
      blockedReason: user.blockedReason || null,
    });
  });

  // PATCH /admin/users/:id/role — change user role
  router.patch("/admin/users/:id/role", requireAuth, requireAdmin, async (req, res) => {
    const { role } = req.body;
    if (!["user", "creator", "admin"].includes(role)) {
      return res.status(400).json({ error: "Invalid role" });
    }
    const user = await User.findById(req.params.id).catch(() => null);
    if (!user) return res.status(404).json({ error: "User not found" });
    user.role = role;
    await user.save();
    res.json({ ...user.toSafeJSON(), blocked: !!user.blocked });
  });

  // POST /admin/users/:id/block — block a user
  router.post("/admin/users/:id/block", requireAuth, requireAdmin, async (req, res) => {
    const { reason } = req.body || {};
    const user = await User.findById(req.params.id).catch(() => null);
    if (!user) return res.status(404).json({ error: "User not found" });
    if (user.role === "admin") return res.status(400).json({ error: "Cannot block an admin" });
    user.blocked = true;
    user.blockedAt = new Date();
    user.blockedReason = reason || "Blocked by admin";
    await user.save();
    res.json({
      ...user.toSafeJSON(),
      blocked: true,
      blockedAt: user.blockedAt,
      blockedReason: user.blockedReason,
    });
  });

  // POST /admin/users/:id/unblock — unblock a user
  router.post("/admin/users/:id/unblock", requireAuth, requireAdmin, async (req, res) => {
    const user = await User.findById(req.params.id).catch(() => null);
    if (!user) return res.status(404).json({ error: "User not found" });
    user.blocked = false;
    user.blockedAt = null;
    user.blockedReason = null;
    await user.save();
    res.json({ ...user.toSafeJSON(), blocked: false });
  });

  // GET /admin/stats/users — high-level user counts
  router.get("/admin/stats/users", requireAuth, requireAdmin, async (req, res) => {
    const [total, creators, admins, blocked] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ role: "creator" }),
      User.countDocuments({ role: "admin" }),
      User.countDocuments({ blocked: true }),
    ]);
    res.json({ total, users: total - creators - admins, creators, admins, blocked });
  });

  return router;
}

module.exports = { buildRoutes, requireAuth };
