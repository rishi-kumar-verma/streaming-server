const { Router } = require("express");
const jwt = require("jsonwebtoken");

const Notification = require("./models/Notification");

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

function buildRoutes() {
  const router = Router();

  router.get("/notifications", requireAuth, async (req, res) => {
    const items = await Notification.find({ userId: req.user.sub })
      .sort({ createdAt: -1 })
      .limit(50);
    res.json({ items: items.map((n) => n.toAPI()) });
  });

  router.post("/notifications/:id/read", requireAuth, async (req, res) => {
    const n = await Notification.findOne({ _id: req.params.id, userId: req.user.sub });
    if (!n) return res.status(404).json({ error: "Not found" });
    n.read = true;
    await n.save();
    res.json(n.toAPI());
  });

  // Bulk mark-as-read. Cheaper than firing N requests when the user
  // clicks "Mark all as read" on a notifications dropdown that has 30
  // items in it.
  router.post("/notifications/read-all", requireAuth, async (req, res) => {
    const result = await Notification.updateMany(
      { userId: req.user.sub, read: false },
      { $set: { read: true } }
    );
    res.json({ modified: result.modifiedCount || 0 });
  });

  return router;
}

module.exports = { buildRoutes };
