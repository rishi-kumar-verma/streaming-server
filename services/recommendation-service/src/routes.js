const { Router } = require("express");
const jwt = require("jsonwebtoken");

const VideoStat = require("./models/VideoStat");
const UserProfile = require("./models/UserProfile");

function optionalAuth(req, _res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (token) {
    try {
      req.user = jwt.verify(token, process.env.JWT_SECRET || "dev-secret");
    } catch {
      // ignore — recommendations are available anonymously too
    }
  }
  next();
}

function buildRoutes() {
  const router = Router();

  /**
   * GET /trending — global, anonymous-friendly hot list.
   * Excludes shorts by default so the long-form discovery surfaces stay
   * clean; pass ?includeShorts=1 to mix them in.
   */
  router.get("/trending", async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const includeShorts = req.query.includeShorts === "1";
    const filter = includeShorts ? {} : { isShort: { $ne: true } };
    const docs = await VideoStat.find(filter).sort({ score: -1 }).limit(limit);
    res.json({ items: docs });
  });

  /**
   * GET /personalized — uses the per-user profile to score recently
   * published videos. Falls back to /trending if no profile exists.
   * Shorts are excluded from both branches; they have their own feed.
   */
  router.get("/personalized", optionalAuth, async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const includeShorts = req.query.includeShorts === "1";
    const baseFilter = includeShorts ? {} : { isShort: { $ne: true } };
    if (!req.user) {
      const docs = await VideoStat.find(baseFilter).sort({ score: -1 }).limit(limit);
      return res.json({ items: docs, personalized: false });
    }

    const profile = await UserProfile.findOne({ userId: req.user.sub });
    if (!profile) {
      const docs = await VideoStat.find(baseFilter).sort({ score: -1 }).limit(limit);
      return res.json({ items: docs, personalized: false });
    }

    const tagWeights = Object.fromEntries(profile.tagWeights || []);
    const catWeights = Object.fromEntries(profile.categoryWeights || []);

    // Pull a candidate pool of recent videos and score in-process. For high
    // scale this would move into Redis sorted sets or a vector database.
    const candidates = await VideoStat.find(baseFilter).sort({ publishedAt: -1 }).limit(500);
    const scored = candidates
      .map((v) => {
        const tagScore = (v.tags || []).reduce((s, t) => s + (tagWeights[t] || 0), 0);
        const catScore = catWeights[v.category] || 0;
        const subBoost = profile.subscriptions.includes(v.creatorId) ? 10 : 0;
        return { video: v, score: v.score + tagScore + catScore + subBoost };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.video);

    res.json({ items: scored, personalized: true });
  });

  return router;
}

module.exports = { buildRoutes };
