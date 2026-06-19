const { Router } = require("express");
const jwt = require("jsonwebtoken");
const { z } = require("zod");

const Comment = require("./models/Comment");
const Like = require("./models/Like");
const { TOPICS } = require("@streaming/shared");

function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Missing token" });
  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET || "dev-secret");
    next();
  } catch {
    res.status(401).json({ error: "Invalid token" });
  }
}

const CommentSchema = z.object({
  videoId: z.string().min(1),
  content: z.string().min(1).max(2000),
  parentId: z.string().nullable().optional(),
});

function buildRoutes({ producer, log }) {
  const router = Router();

  // ----- Comments -----
  router.get("/comments/:videoId", async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const docs = await Comment.find({ videoId: req.params.videoId, flagged: false })
      .sort({ createdAt: -1 })
      .limit(limit);
    res.json({ items: docs.map((d) => d.toAPI()) });
  });

  router.post("/comments", requireAuth, async (req, res) => {
    const parsed = CommentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const comment = await Comment.create({
      ...parsed.data,
      userId: req.user.sub,
      username: req.user.username,
    });

    producer
      .emit(TOPICS.COMMENT_CREATED, "CommentCreated", comment.toAPI(), comment.videoId)
      .catch((err) => log.warn({ err: err.message }, "emit CommentCreated"));

    res.status(201).json(comment.toAPI());
  });

  router.delete("/comments/:id", requireAuth, async (req, res) => {
    const c = await Comment.findById(req.params.id);
    if (!c) return res.status(404).json({ error: "Not found" });
    if (c.userId !== req.user.sub && req.user.role !== "admin") {
      return res.status(403).json({ error: "Forbidden" });
    }
    await c.deleteOne();
    res.json({ ok: true });
  });

  // ----- Reactions (like / dislike) -----
  // One row per (videoId, userId). A user can:
  //   - have no row              (no reaction)
  //   - have a "like" row        (👍)
  //   - have a "dislike" row     (👎)
  // Posting the same kind they already hold removes it (toggle off).
  // Posting the opposite kind flips the row in place.
  const ReactionSchema = z.object({
    kind: z.enum(["like", "dislike"]),
  });

  async function applyReaction({ videoId, userId, kind }) {
    const existing = await Like.findOne({ videoId, userId });
    let active = null; // "like" | "dislike" | null

    if (existing && existing.kind === kind) {
      // same reaction again → toggle off
      await existing.deleteOne();
      active = null;
    } else if (existing) {
      // flip from like ↔ dislike
      existing.kind = kind;
      await existing.save();
      active = kind;
    } else {
      await Like.create({ videoId, userId, kind });
      active = kind;
    }

    const [likeCount, dislikeCount] = await Promise.all([
      Like.countDocuments({ videoId, kind: "like" }),
      Like.countDocuments({ videoId, kind: "dislike" }),
    ]);
    return { active, likeCount, dislikeCount };
  }

  // POST /reactions/:videoId { kind: "like" | "dislike" }
  router.post("/reactions/:videoId", requireAuth, async (req, res) => {
    const parsed = ReactionSchema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
    const { videoId } = req.params;
    const userId = req.user.sub;

    const result = await applyReaction({ videoId, userId, kind: parsed.data.kind });

    producer
      .emit(
        TOPICS.LIKE_TOGGLED,
        "LikeToggled",
        {
          videoId,
          userId,
          active: result.active,
          likeCount: result.likeCount,
          dislikeCount: result.dislikeCount,
          // Back-compat fields for any older consumer still on the
          // pre-dislike payload shape.
          liked: result.active === "like",
          count: result.likeCount,
        },
        videoId
      )
      .catch((err) => log.warn({ err: err.message }, "emit LikeToggled"));

    res.json(result);
  });

  // GET /reactions/:videoId — public counts only
  router.get("/reactions/:videoId", async (req, res) => {
    const [likeCount, dislikeCount] = await Promise.all([
      Like.countDocuments({ videoId: req.params.videoId, kind: "like" }),
      Like.countDocuments({ videoId: req.params.videoId, kind: "dislike" }),
    ]);
    res.json({ likeCount, dislikeCount });
  });

  // GET /reactions/:videoId/mine — caller's current reaction (or null)
  router.get("/reactions/:videoId/mine", requireAuth, async (req, res) => {
    const row = await Like.findOne({ videoId: req.params.videoId, userId: req.user.sub });
    res.json({ active: row ? row.kind : null });
  });

  // ----- Back-compat: legacy /likes endpoints -----
  // Old clients POST /likes/:videoId to toggle a like. We keep this so
  // a stale browser tab doesn't blow up; it just forwards to the
  // reaction handler with kind=like.
  router.post("/likes/:videoId", requireAuth, async (req, res) => {
    const result = await applyReaction({
      videoId: req.params.videoId,
      userId: req.user.sub,
      kind: "like",
    });
    producer
      .emit(
        TOPICS.LIKE_TOGGLED,
        "LikeToggled",
        {
          videoId: req.params.videoId,
          userId: req.user.sub,
          active: result.active,
          likeCount: result.likeCount,
          dislikeCount: result.dislikeCount,
          liked: result.active === "like",
          count: result.likeCount,
        },
        req.params.videoId
      )
      .catch((err) => log.warn({ err: err.message }, "emit LikeToggled"));
    res.json({ liked: result.active === "like", count: result.likeCount });
  });

  router.get("/likes/:videoId", async (req, res) => {
    const count = await Like.countDocuments({ videoId: req.params.videoId, kind: "like" });
    res.json({ count });
  });

  // ----- Admin moderation -----
  function requireAdmin(req, res, next) {
    if (req.user?.role !== "admin") return res.status(403).json({ error: "Forbidden" });
    next();
  }

  router.get("/admin/flagged", requireAuth, requireAdmin, async (_req, res) => {
    const items = await Comment.find({ flagged: true }).sort({ createdAt: -1 }).limit(100);
    res.json({ items: items.map((d) => d.toAPI()) });
  });

  router.post("/admin/flag/:id", requireAuth, requireAdmin, async (req, res) => {
    const c = await Comment.findByIdAndUpdate(req.params.id, { flagged: true }, { new: true });
    if (!c) return res.status(404).json({ error: "Not found" });
    res.json(c.toAPI());
  });

  router.post("/admin/unflag/:id", requireAuth, requireAdmin, async (req, res) => {
    const c = await Comment.findByIdAndUpdate(req.params.id, { flagged: false }, { new: true });
    if (!c) return res.status(404).json({ error: "Not found" });
    res.json(c.toAPI());
  });

  return router;
}

module.exports = { buildRoutes };
