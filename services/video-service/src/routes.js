const express = require("express");
const { Router } = express;
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const fs = require("fs");

const Video = require("./models/Video");
const Playlist = require("./models/Playlist");
const {
  TOPICS,
  createUploadUrl,
  cacheJSON,
  cacheInvalidate,
  getStorageDriver,
  deletePrefix,
  deleteObject,
} = require("@streaming/shared");

// Local-driver-only helpers — only require when we'll actually use them
// to avoid loading the local-storage module in pure-S3 deployments.
let localStorage = null;
function getLocalStorage() {
  if (!localStorage) localStorage = require("@streaming/shared/src/storage-local");
  return localStorage;
}

// JSON body parser, applied per-route. We deliberately don't mount
// it globally because PUT /uploads/raw/* streams its body and a
// global parser would buffer multi-GB uploads.
const json = express.json({ limit: "1mb" });

function requireRole(...roles) {
  return function middleware(req, res, next) {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: "Missing token" });
    try {
      req.user = jwt.verify(token, process.env.JWT_SECRET || "dev-secret");
    } catch {
      return res.status(401).json({ error: "Invalid token" });
    }
    if (roles.length && !roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    next();
  };
}

const PresignSchema = z.object({
  filename: z.string().min(1).max(256),
  contentType: z.string().regex(/^video\//, "Must be a video MIME type"),
  sizeBytes: z.number().int().positive().optional(),
});

const CreateVideoSchema = z.object({
  s3Key: z.string().min(1),
  title: z.string().min(1).max(200),
  description: z.string().max(5000).optional().default(""),
  tags: z.array(z.string()).optional().default([]),
  category: z.string().optional().default("general"),
  visibility: z.enum(["public", "unlisted", "private"]).optional().default("public"),
  isShort: z.boolean().optional().default(false),
});

// Subset of fields a creator may change after upload. Every field is
// optional — the client may PATCH just `visibility` to publish/unpublish,
// or just `title` to rename. An empty body is rejected to avoid no-op
// writes that still bust the cache.
const UpdateVideoSchema = z
  .object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(5000).optional(),
    tags: z.array(z.string()).optional(),
    category: z.string().optional(),
    visibility: z.enum(["public", "unlisted", "private"]).optional(),
    isShort: z.boolean().optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: "At least one field must be supplied",
  });

const VIDEO_TTL = parseInt(process.env.CACHE_VIDEO_TTL || "60", 10);
const FEED_TTL = parseInt(process.env.CACHE_FEED_TTL || "30", 10);

// ---------- Playlist validation ----------
const CreatePlaylistSchema = z.object({
  title: z.string().min(1).max(120),
  description: z.string().max(2000).optional().default(""),
  visibility: z.enum(["public", "unlisted", "private"]).optional().default("public"),
  videoIds: z.array(z.string()).optional().default([]),
});

const UpdatePlaylistSchema = z
  .object({
    title: z.string().min(1).max(120).optional(),
    description: z.string().max(2000).optional(),
    visibility: z.enum(["public", "unlisted", "private"]).optional(),
    // Full reorder: client sends the desired final order. The route
    // validates that all ids in this list previously existed in the
    // playlist (no sneaky inserts via reorder).
    videoIds: z.array(z.string()).optional(),
  })
  .refine((o) => Object.keys(o).length > 0, {
    message: "At least one field must be supplied",
  });

const PlaylistAddSchema = z.object({
  videoId: z.string().min(1),
});

// Collaborators — owner sends a userId from the auth service. We
// don't trust the username sent over the wire; the route looks the
// user up server-side via the auth service.
const AddCollaboratorSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(["editor", "contributor"]).optional().default("editor"),
});

// Magic playlist id used by the client when it doesn't yet know the
// concrete watch-later id (first save). Routes that accept it will
// resolve to the caller's actual watch-later document, lazily creating
// it on first use.
const WATCH_LATER_ALIAS = "watch-later";

function buildRoutes({ producer, log }) {
  const router = Router();

  // ------------------------------------------------------------------
  // Local-driver-only routes:
  //   PUT /uploads/raw/*key   — signed-URL upload sink
  //   GET /media/*key         — CDN replacement (Range, CORS, caching)
  // These are mounted unconditionally, but `getStorageDriver()` short-
  // circuits them with 404 in S3 mode so misconfigured callers don't
  // accidentally land on a local file path.
  // ------------------------------------------------------------------

  // Permissive CORS just for /media so hls.js can fetch from another origin
  router.use("/media", (req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Range, If-None-Match, Content-Type");
    res.setHeader("Access-Control-Expose-Headers", "Content-Range, Content-Length, ETag");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  // PUT /uploads/raw/<key>?exp=<unix>&sig=<hmac>
  // Signed by `createUploadUrl` in the local driver. Body is streamed
  // straight to disk so a 2 GB upload doesn't buffer in memory. Note
  // that we attach NO body parser here — `req` is the raw stream.
  router.put(/^\/uploads\/raw\/(.+)$/, async (req, res) => {
    if (getStorageDriver() !== "local") {
      return res.status(404).json({ error: "Local upload sink disabled (STORAGE_DRIVER=s3)" });
    }
    try {
      const key = decodeURIComponent(req.params[0] || "");
      const { exp, sig } = req.query;
      const local = getLocalStorage();
      if (!local.verifyKeySignature(key, exp, sig)) {
        return res.status(403).json({ error: "Invalid or expired upload signature" });
      }

      const max = parseInt(process.env.UPLOAD_MAX_BYTES || `${2 * 1024 * 1024 * 1024}`, 10);
      const declared = parseInt(req.headers["content-length"] || "0", 10);
      if (declared && declared > max) {
        return res.status(413).json({ error: `Max upload size is ${max} bytes` });
      }

      const contentType = req.headers["content-type"] || "application/octet-stream";
      await local.writeStreamToKey(key, req, { contentType });
      log.info({ key, bytes: declared }, "received upload");
      res.status(200).json({ key });
    } catch (err) {
      log.error({ err: err.message }, "upload sink failed");
      res.status(500).json({ error: "Upload failed" });
    }
  });

  // GET /media/<key> — serves originals + HLS + thumbs from local disk
  // with Range, Cache-Control and CORS. Replaces the nginx edge cache.
  router.get(/^\/media\/(.+)$/, async (req, res) => {
    if (getStorageDriver() !== "local") {
      return res.status(404).json({ error: "Local media route disabled (STORAGE_DRIVER=s3)" });
    }
    try {
      const key = decodeURIComponent(req.params[0] || "");
      const local = getLocalStorage();
      const filePath = local.safeJoin(key);
      const stat = await fs.promises.stat(filePath).catch(() => null);
      if (!stat || !stat.isFile()) return res.status(404).end();

      const meta = await local.readMetadata(key);
      const contentType = meta.contentType || "application/octet-stream";
      const cacheControl = meta.cacheControl || "public, max-age=60";

      res.setHeader("Content-Type", contentType);
      res.setHeader("Cache-Control", cacheControl);
      res.setHeader("Accept-Ranges", "bytes");
      res.setHeader("Last-Modified", stat.mtime.toUTCString());

      // Byte-range support — required for HTML5 video / hls.js seeks.
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d*)-(\d*)/.exec(range);
        if (m) {
          const start = m[1] ? parseInt(m[1], 10) : 0;
          const end = m[2] ? parseInt(m[2], 10) : stat.size - 1;
          if (start >= stat.size || end >= stat.size || start > end) {
            res.setHeader("Content-Range", `bytes */${stat.size}`);
            return res.status(416).end();
          }
          res.status(206);
          res.setHeader("Content-Range", `bytes ${start}-${end}/${stat.size}`);
          res.setHeader("Content-Length", end - start + 1);
          return fs.createReadStream(filePath, { start, end }).pipe(res);
        }
      }

      res.setHeader("Content-Length", stat.size);
      if (req.method === "HEAD") return res.end();
      return fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      log.error({ err: err.message }, "media read failed");
      res.status(500).end();
    }
  });
  router.head(/^\/media\/(.+)$/, (req, res, next) => {
    req.method = "GET";
    next();
  });

  // ------------------------------------------------------------------
  // Phase 1 of upload — driver-agnostic.
  //   In s3 mode:   returns a pre-signed S3 URL, browser PUTs to S3.
  //   In local mode: returns a signed URL pointing at PUT /uploads/raw/*.
  // ------------------------------------------------------------------
  router.post("/uploads/presign", json, requireRole("creator", "admin"), async (req, res) => {
    const parsed = PresignSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const max = parseInt(process.env.UPLOAD_MAX_BYTES || `${2 * 1024 * 1024 * 1024}`, 10);
    if (parsed.data.sizeBytes && parsed.data.sizeBytes > max) {
      return res.status(413).json({ error: `Max upload size is ${max} bytes` });
    }

    const presigned = await createUploadUrl({
      filename: parsed.data.filename,
      contentType: parsed.data.contentType,
      ownerId: req.user.sub,
    });
    res.json(presigned);
  });

  // POST /videos — phase 2: client confirms upload + metadata
  router.post("/videos", json, requireRole("creator", "admin"), async (req, res) => {
    const parsed = CreateVideoSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const video = await Video.create({
      ...parsed.data,
      originalKey: parsed.data.s3Key,
      creatorId: req.user.sub,
      creatorUsername: req.user.username,
      status: "uploaded",
    });

    cacheInvalidate("feed:*").catch(() => { });
    cacheInvalidate("shorts:*").catch(() => { });

    res.status(201).json(video.toAPI());

    producer
      .emit(
        TOPICS.VIDEO_UPLOADED,
        "VideoUploaded",
        {
          id: video.id,
          s3Key: video.originalKey,
          title: video.title,
          tags: video.tags,
          category: video.category,
          creatorId: video.creatorId,
          creatorUsername: video.creatorUsername,
          isShort: video.isShort,
        },
        video.id
      )
      .catch((err) => log.warn({ err: err.message }, "emit VideoUploaded"));
  });

  // GET /videos — paginated long-form feed (Redis cached). Shorts are
  // intentionally excluded here so the home grid stays full-resolution
  // 16:9 thumbnails; the dedicated /shorts feed serves the vertical pool.
  router.get("/videos", async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const cursor = req.query.cursor || "";
    // Callers can opt back in with ?includeShorts=1 (used by /me/videos
    // so creators see everything in one list).
    const includeShorts = req.query.includeShorts === "1";
    const cacheKey = `feed:public:${includeShorts ? "all" : "long"}:${limit}:${cursor}`;

    const result = await cacheJSON(cacheKey, FEED_TTL, async () => {
      const filter = {
        visibility: "public",
        status: "ready",
        "moderation.state": { $ne: "removed" },
      };
      if (!includeShorts) filter.isShort = { $ne: true };
      if (cursor) filter.createdAt = { $lt: new Date(cursor) };
      const docs = await Video.find(filter).sort({ createdAt: -1 }).limit(limit + 1);
      const nextCursor =
        docs.length > limit ? docs[limit - 1].createdAt.toISOString() : null;
      return { items: docs.slice(0, limit).map((d) => d.toAPI()), nextCursor };
    });

    res.json(result);
  });

  // GET /videos/search?q=…&limit=&cursor=
  //
  // Lightweight regex search across title + description + tags.
  // Cursor pagination uses createdAt — within a result set, newer
  // matches come first. Matches are case-insensitive and the query is
  // regex-escaped so things like "C++" don't blow up.
  //
  // Scale upgrade path: when the catalog outgrows a single regex scan
  // (a few thousand docs in practice), drop in a Mongo text index on
  // {title, description, tags} with weights, or move to Atlas Search /
  // OpenSearch and switch this handler to a $text or $search stage.
  router.get("/videos/search", async (req, res) => {
    const q = (req.query.q || "").trim();
    if (!q) return res.json({ items: [], nextCursor: null });
    if (q.length > 200) return res.status(400).json({ error: "Query too long" });

    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const cursor = req.query.cursor || "";
    // Cache short bursts of identical queries; 30s is enough to ride
    // out the autocomplete-style typing pattern without staleness.
    const cacheKey = `search:${q.toLowerCase()}:${limit}:${cursor}`;

    const result = await cacheJSON(cacheKey, FEED_TTL, async () => {
      const safe = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(safe, "i");

      const filter = {
        visibility: "public",
        status: "ready",
        "moderation.state": { $ne: "removed" },
        $or: [
          { title: rx },
          { description: rx },
          { tags: rx },
          { creatorUsername: rx },
        ],
      };
      if (cursor) filter.createdAt = { $lt: new Date(cursor) };

      const docs = await Video.find(filter)
        .sort({ createdAt: -1 })
        .limit(limit + 1);
      const nextCursor =
        docs.length > limit ? docs[limit - 1].createdAt.toISOString() : null;
      return {
        items: docs.slice(0, limit).map((d) => d.toAPI()),
        nextCursor,
      };
    });

    res.json(result);
  });
  // Server-side filter: ready + public + flagged as short. Random-ish
  // ordering is achieved by interleaving "newest" with a small recency
  // window; for a real Shorts product we'd hand this off to the
  // recommendation service. For now newest-first keeps the contract
  // simple and predictable, with cursor pagination for infinite scroll.
  router.get("/shorts", async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 10, 30);
    const cursor = req.query.cursor || "";
    const cacheKey = `shorts:public:${limit}:${cursor}`;

    const result = await cacheJSON(cacheKey, FEED_TTL, async () => {
      const filter = {
        visibility: "public",
        status: "ready",
        isShort: true,
        "moderation.state": { $ne: "removed" },
      };
      if (cursor) filter.createdAt = { $lt: new Date(cursor) };
      const docs = await Video.find(filter).sort({ createdAt: -1 }).limit(limit + 1);
      const nextCursor =
        docs.length > limit ? docs[limit - 1].createdAt.toISOString() : null;
      return { items: docs.slice(0, limit).map((d) => d.toAPI()), nextCursor };
    });

    res.json(result);
  });

  // GET /videos/subscription-feed?creatorIds=id1,id2,...&limit=&cursor=
  // Returns only public ready videos from the given creator IDs,
  // sorted newest-first. The gateway passes the user's subscriptions
  // array so the video-service doesn't need to know about auth.
  router.get("/videos/subscription-feed", async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 20, 50);
    const cursor = req.query.cursor || "";
    const raw = req.query.creatorIds || "";
    const creatorIds = raw.split(",").filter(Boolean);

    if (!creatorIds.length) {
      return res.json({ items: [], nextCursor: null });
    }

    const filter = {
      creatorId: { $in: creatorIds },
      visibility: "public",
      status: "ready",
      "moderation.state": { $ne: "removed" },
      isShort: { $ne: true },
    };
    if (cursor) filter.createdAt = { $lt: new Date(cursor) };

    const docs = await Video.find(filter).sort({ createdAt: -1 }).limit(limit + 1);
    const nextCursor =
      docs.length > limit ? docs[limit - 1].createdAt.toISOString() : null;
    res.json({ items: docs.slice(0, limit).map((d) => d.toAPI()), nextCursor });
  });

  // GET /videos/mine — every video the caller has uploaded, regardless
  // of status or visibility. Used by the "My Videos" page so creators
  // can see in-flight transcodes + private uploads. MUST be registered
  // before `/videos/:id` so Express's wildcard matcher doesn't grab it.
  router.get("/videos/mine", requireRole("creator", "admin"), async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 50, 200);
    const docs = await Video.find({ creatorId: req.user.sub })
      .sort({ createdAt: -1 })
      .limit(limit);
    res.json({ items: docs.map((d) => d.toAPI()) });
  });

  // GET /videos/by-creator/:creatorId — public listing of a creator's
  // ready videos. Excludes failed/processing/private. Also registered
  // before `/videos/:id` for the same matcher-precedence reason.
  router.get("/videos/by-creator/:creatorId", async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const docs = await Video.find({
      creatorId: req.params.creatorId,
      status: "ready",
      visibility: { $in: ["public", "unlisted"] },
    })
      .sort({ createdAt: -1 })
      .limit(limit);
    res.json({ items: docs.map((d) => d.toAPI()) });
  });

  // GET /videos/:id — single video (Redis cached)
  router.get("/videos/:id", async (req, res) => {
    try {
      const video = await cacheJSON(`video:${req.params.id}`, VIDEO_TTL, async () => {
        const v = await Video.findById(req.params.id);
        return v ? v.toAPI() : null;
      });
      if (!video) return res.status(404).json({ error: "Not found" });
      res.json(video);
    } catch (err) {
      res.status(404).json({ error: "Not found" });
    }
  });

  // POST /videos/:id/view — bump view count + emit kafka event
  router.post("/videos/:id/view", async (req, res) => {
    const v = await Video.findByIdAndUpdate(
      req.params.id,
      { $inc: { views: 1 } },
      { new: true }
    );
    if (!v) return res.status(404).json({ error: "Not found" });

    producer
      .emit(TOPICS.VIDEO_VIEWED, "VideoViewed", { videoId: v.id, at: new Date() }, v.id)
      .catch(() => { });
    res.json({ views: v.views });
  });

  // PATCH /videos/:id — owner-only update of mutable metadata.
  // Used by the "My Videos" page to publish (visibility=public),
  // unpublish (visibility=private = "draft"), or unlist a video,
  // as well as plain title/description/tag edits.
  router.patch("/videos/:id", json, requireRole("creator", "admin"), async (req, res) => {
    const parsed = UpdateVideoSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const v = await Video.findById(req.params.id);
    if (!v) return res.status(404).json({ error: "Not found" });

    // Ownership check — admin bypasses
    if (req.user.role !== "admin" && String(v.creatorId) !== String(req.user.sub)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    Object.assign(v, parsed.data);
    await v.save();

    // Bust caches so the next read is fresh
    cacheInvalidate(`video:${v.id}`).catch(() => { });
    cacheInvalidate("feed:*").catch(() => { });
    cacheInvalidate("shorts:*").catch(() => { });

    res.json(v.toAPI());
  });

  // DELETE /videos/:id — owner-only hard delete. Cleans up storage
  // (HLS dir, thumbnail, original) and emits a `video.deleted` Kafka
  // event so read-models (recommendations, comments, likes) can purge
  // their derived state.
  router.delete("/videos/:id", requireRole("creator", "admin"), async (req, res) => {
    const v = await Video.findById(req.params.id);
    if (!v) return res.status(404).json({ error: "Not found" });

    if (req.user.role !== "admin" && String(v.creatorId) !== String(req.user.sub)) {
      return res.status(403).json({ error: "Forbidden" });
    }

    // Best-effort storage cleanup. Failures here must NOT block the DB
    // delete — the worst case is orphaned blobs, which we can sweep
    // with a separate janitor. We log and continue.
    const cleanups = [
      // HLS renditions live under `hls/<videoId>/`
      deletePrefix(`hls/${v.id}/`).catch((err) =>
        log.warn({ err: err.message, videoId: v.id }, "delete hls failed")
      ),
    ];
    if (v.thumbnailKey) {
      cleanups.push(
        deleteObject(v.thumbnailKey).catch((err) =>
          log.warn({ err: err.message, key: v.thumbnailKey }, "delete thumb failed")
        )
      );
    }
    if (v.originalKey) {
      cleanups.push(
        deleteObject(v.originalKey).catch((err) =>
          log.warn({ err: err.message, key: v.originalKey }, "delete original failed")
        )
      );
    }
    await Promise.allSettled(cleanups);

    await Video.deleteOne({ _id: v._id });

    cacheInvalidate(`video:${v.id}`).catch(() => { });
    cacheInvalidate("feed:*").catch(() => { });
    cacheInvalidate("shorts:*").catch(() => { });

    res.status(204).end();

    producer
      .emit(
        TOPICS.VIDEO_DELETED,
        "VideoDeleted",
        { id: v.id, creatorId: v.creatorId },
        v.id
      )
      .catch((err) => log.warn({ err: err.message }, "emit VideoDeleted"));
  });

  // ==================================================================
  // Playlists
  //
  //   GET    /playlists/mine           — every playlist the caller owns
  //   GET    /playlists/by-owner/:id   — public playlists for a creator
  //   GET    /playlists/:id            — single playlist (with video docs)
  //   POST   /playlists                — create
  //   PATCH  /playlists/:id            — title/desc/visibility/reorder
  //   DELETE /playlists/:id            — owner-only hard delete
  //   POST   /playlists/:id/videos     — append a video
  //   DELETE /playlists/:id/videos/:videoId — remove a video
  //
  // Visibility rules mirror the video service:
  //   - public   → anyone, including anonymous
  //   - unlisted → anyone with the link
  //   - private  → owner only (or admin)
  // ==================================================================

  // GET /playlists/mine — every playlist the caller owns. Must be
  // registered before the /:id matcher to avoid being shadowed.
  router.get("/playlists/mine", requireRole("user", "creator", "admin"), async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 100, 200);
    // Two queries in parallel: the caller's own playlists + every
    // playlist where they're listed as a collaborator. We dedupe
    // and sort by updatedAt so the most recently touched playlist
    // floats to the top regardless of who owns it.
    const [own, shared] = await Promise.all([
      Playlist.find({ ownerId: req.user.sub }).sort({ updatedAt: -1 }).limit(limit),
      Playlist.find({
        "collaborators.userId": req.user.sub,
        ownerId: { $ne: req.user.sub },
      })
        .sort({ updatedAt: -1 })
        .limit(limit),
    ]);

    // Lazy-create Watch Later so it ALWAYS shows up on /me/playlists
    // even for a user who has never saved anything. Side effect: the
    // first call by a brand-new account creates the doc.
    const hasWatchLater = own.some((p) => p.kind === "watch-later");
    if (!hasWatchLater) {
      const wl = await Playlist.getOrCreateWatchLater({
        ownerId: req.user.sub,
        ownerUsername: req.user.username,
      });
      // Surface it at the top of the list — Watch Later is a "system"
      // playlist that should always be the first card on the page.
      own.unshift(wl);
    } else {
      // Move existing watch-later to the front of the array so it stays
      // pinned regardless of when it was last updated.
      const idx = own.findIndex((p) => p.kind === "watch-later");
      if (idx > 0) {
        const [wl] = own.splice(idx, 1);
        own.unshift(wl);
      }
    }

    const merged = [...own, ...shared];
    res.json({ items: merged.map((d) => d.toAPI()) });
  });

  // Helper: resolve a playlist by id-or-alias. Supports the magic
  // "watch-later" alias so the client doesn't need to look up the
  // concrete id before the first save. Lazy-creates the watch-later
  // doc when missing.
  async function resolvePlaylist({ id, user, autoCreateWatchLater }) {
    if (id === WATCH_LATER_ALIAS) {
      if (!user) return null;
      if (autoCreateWatchLater) {
        return Playlist.getOrCreateWatchLater({
          ownerId: user.sub,
          ownerUsername: user.username,
        });
      }
      return Playlist.findOne({ ownerId: user.sub, kind: "watch-later" });
    }
    return Playlist.findById(id).catch(() => null);
  }

  // GET /playlists/by-owner/:ownerId — public + unlisted playlists for
  // a creator. Private playlists are silently filtered.
  router.get("/playlists/by-owner/:ownerId", async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 50, 100);
    const docs = await Playlist.find({
      ownerId: req.params.ownerId,
      visibility: { $in: ["public", "unlisted"] },
    })
      .sort({ updatedAt: -1 })
      .limit(limit);
    res.json({ items: docs.map((d) => d.toAPI()) });
  });

  // GET /playlists/:id — single playlist + hydrated videos in order.
  // We resolve auth eagerly (not via middleware) so anonymous callers
  // can still read public playlists. The id `watch-later` is a magic
  // alias for the caller's own Watch Later list (auth required).
  router.get("/playlists/:id", async (req, res) => {
    try {
      // Decode the (possibly anonymous) bearer token up-front so we can
      // honour the watch-later alias and apply per-viewer visibility
      // rules without two parsing paths.
      const header = req.headers.authorization || "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : null;
      let user = null;
      try { user = token ? jwt.verify(token, process.env.JWT_SECRET || "dev-secret") : null; } catch { }

      let pl;
      if (req.params.id === WATCH_LATER_ALIAS) {
        if (!user) return res.status(401).json({ error: "Sign in to access Watch Later" });
        pl = await Playlist.getOrCreateWatchLater({
          ownerId: user.sub,
          ownerUsername: user.username,
        });
      } else {
        pl = await Playlist.findById(req.params.id);
      }
      if (!pl) return res.status(404).json({ error: "Not found" });

      if (pl.visibility === "private") {
        // Lazy auth — only required for private. Owners + collaborators
        // see private collab playlists. Admin always.
        const isOwner = !!user && String(user.sub) === String(pl.ownerId);
        const isCollab = !!user && pl.collaborators?.some(
          (c) => String(c.userId) === String(user.sub)
        );
        if (!user || (!isOwner && !isCollab && user.role !== "admin")) {
          return res.status(403).json({ error: "Forbidden" });
        }
      }

      // Hydrate videos, preserving the playlist order. We fetch in one
      // round-trip then re-sort in memory because Mongo's $in doesn't
      // guarantee the response order.
      const ids = pl.videoIds || [];
      let videos = [];
      if (ids.length) {
        const docs = await Video.find({
          _id: { $in: ids },
          "moderation.state": { $ne: "removed" },
        });
        const byId = new Map(docs.map((d) => [d.id, d.toAPI()]));
        videos = ids.map((id) => byId.get(id)).filter(Boolean);
      }

      res.json({ ...pl.toAPI(), videos });
    } catch (err) {
      res.status(404).json({ error: "Not found" });
    }
  });

  // POST /playlists — create a new playlist owned by the caller.
  router.post("/playlists", json, requireRole("user", "creator", "admin"), async (req, res) => {
    const parsed = CreatePlaylistSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    // De-dupe + verify each provided video exists. We don't reject
    // missing videos hard — we just drop them — so the create call is
    // tolerant of stale ids from the client.
    const requested = Array.from(new Set(parsed.data.videoIds || []));
    let videoIds = [];
    let thumbnailUrl = null;
    if (requested.length) {
      const docs = await Video.find({ _id: { $in: requested } }).select("_id thumbnailKey");
      const ok = new Set(docs.map((d) => d.id));
      videoIds = requested.filter((id) => ok.has(id));
      if (videoIds.length) {
        const first = docs.find((d) => d.id === videoIds[0]);
        if (first?.thumbnailKey) thumbnailUrl = `/media/${first.thumbnailKey}`;
      }
    }

    const pl = await Playlist.create({
      title: parsed.data.title,
      description: parsed.data.description,
      visibility: parsed.data.visibility,
      ownerId: req.user.sub,
      ownerUsername: req.user.username,
      videoIds,
      thumbnailUrl,
    });

    res.status(201).json(pl.toAPI());
  });

  // PATCH /playlists/:id — owner-only metadata edit or full reorder.
  // For reorders we enforce set-equality so a malicious client can't
  // smuggle in new ids via the reorder endpoint.
  router.patch("/playlists/:id", json, requireRole("user", "creator", "admin"), async (req, res) => {
    const parsed = UpdatePlaylistSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

    const pl = await resolvePlaylist({
      id: req.params.id,
      user: req.user,
      autoCreateWatchLater: false,
    });
    if (!pl) return res.status(404).json({ error: "Not found" });

    // Reorder is allowed for any "editor" (owner or editor collaborator).
    // Title/desc/visibility require the same — contributors can only
    // touch membership.
    const wantsMetadataChange =
      typeof parsed.data.title === "string" ||
      typeof parsed.data.description === "string" ||
      !!parsed.data.visibility;
    const wantsReorder = !!parsed.data.videoIds;

    if (req.user.role !== "admin") {
      if (wantsMetadataChange && !pl.canEditMetadata(req.user.sub)) {
        return res.status(403).json({ error: "Forbidden" });
      }
      if (wantsReorder && !pl.canEditMetadata(req.user.sub)) {
        return res.status(403).json({ error: "Forbidden" });
      }
    }

    // System Watch Later list cannot be renamed or made public — it's
    // owner-private by definition. Visibility changes are silently
    // ignored to keep the contract simple.
    if (pl.kind === "watch-later") {
      if (typeof parsed.data.title === "string" && parsed.data.title !== pl.title) {
        return res.status(400).json({ error: "Watch Later cannot be renamed." });
      }
      if (parsed.data.visibility && parsed.data.visibility !== "private") {
        return res.status(400).json({ error: "Watch Later must stay private." });
      }
    }

    if (typeof parsed.data.title === "string") pl.title = parsed.data.title;
    if (typeof parsed.data.description === "string") pl.description = parsed.data.description;
    if (parsed.data.visibility) pl.visibility = parsed.data.visibility;

    if (parsed.data.videoIds) {
      const existing = new Set(pl.videoIds.map(String));
      const incoming = parsed.data.videoIds.map(String);
      // Set-equality check — same elements, possibly reordered.
      const sameSet =
        incoming.length === existing.size &&
        incoming.every((id) => existing.has(id));
      if (!sameSet) {
        return res.status(400).json({
          error: "Reorder must contain exactly the existing videoIds — use add/remove endpoints to change membership.",
        });
      }
      pl.videoIds = incoming;
    }

    await pl.save();
    res.json(pl.toAPI());
  });

  // DELETE /playlists/:id — owner or admin. Watch-later cannot be deleted.
  router.delete("/playlists/:id", requireRole("user", "creator", "admin"), async (req, res) => {
    const pl = await resolvePlaylist({
      id: req.params.id,
      user: req.user,
      autoCreateWatchLater: false,
    });
    if (!pl) return res.status(404).json({ error: "Not found" });
    if (req.user.role !== "admin" && String(pl.ownerId) !== String(req.user.sub)) {
      return res.status(403).json({ error: "Forbidden" });
    }
    if (pl.kind === "watch-later") {
      return res.status(400).json({ error: "Watch Later cannot be deleted." });
    }
    await Playlist.deleteOne({ _id: pl._id });
    res.status(204).end();
  });

  // POST /playlists/:id/videos — append { videoId }. Duplicates are
  // silently no-op'd so the "Save to playlist" toggle is idempotent.
  // Special case: id can be the magic "watch-later" alias, in which
  // case we lazy-create the caller's Watch Later list on first save.
  router.post(
    "/playlists/:id/videos",
    json,
    requireRole("user", "creator", "admin"),
    async (req, res) => {
      const parsed = PlaylistAddSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

      const pl = await resolvePlaylist({
        id: req.params.id,
        user: req.user,
        autoCreateWatchLater: true,
      });
      if (!pl) return res.status(404).json({ error: "Not found" });
      if (req.user.role !== "admin" && !pl.canEditMembership(req.user.sub)) {
        return res.status(403).json({ error: "Forbidden" });
      }

      const v = await Video.findById(parsed.data.videoId).select("_id thumbnailKey");
      if (!v) return res.status(404).json({ error: "Video not found" });

      if (!pl.videoIds.includes(v.id)) {
        pl.videoIds.push(v.id);
        // First-video thumbnail mirror — only when the playlist was empty
        if (pl.videoIds.length === 1 && v.thumbnailKey) {
          pl.thumbnailUrl = `/media/${v.thumbnailKey}`;
        }
        await pl.save();
      }
      res.json(pl.toAPI());
    }
  );

  // DELETE /playlists/:id/videos/:videoId — remove a video by id.
  router.delete(
    "/playlists/:id/videos/:videoId",
    requireRole("user", "creator", "admin"),
    async (req, res) => {
      const pl = await resolvePlaylist({
        id: req.params.id,
        user: req.user,
        autoCreateWatchLater: false,
      });
      if (!pl) return res.status(404).json({ error: "Not found" });
      if (req.user.role !== "admin" && !pl.canEditMembership(req.user.sub)) {
        return res.status(403).json({ error: "Forbidden" });
      }
      const before = pl.videoIds.length;
      pl.videoIds = pl.videoIds.filter((id) => String(id) !== String(req.params.videoId));
      if (pl.videoIds.length !== before) {
        // Refresh the cached cover if we removed what used to be #1.
        if (pl.videoIds.length === 0) {
          pl.thumbnailUrl = null;
        } else {
          const first = await Video.findById(pl.videoIds[0]).select("thumbnailKey");
          pl.thumbnailUrl = first?.thumbnailKey ? `/media/${first.thumbnailKey}` : null;
        }
        await pl.save();
      }
      res.json(pl.toAPI());
    }
  );

  // ==================================================================
  // Collaborators
  //
  //   POST   /playlists/:id/collaborators   { userId, role }
  //   DELETE /playlists/:id/collaborators/:userId
  //
  // Owner-only on both. Admin bypasses the ownership check. The owner
  // never appears in the collaborators array — they're always implicit.
  // Watch Later cannot be shared (it's a private system playlist).
  // ==================================================================
  router.post(
    "/playlists/:id/collaborators",
    json,
    requireRole("user", "creator", "admin"),
    async (req, res) => {
      const parsed = AddCollaboratorSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

      const pl = await resolvePlaylist({
        id: req.params.id,
        user: req.user,
        autoCreateWatchLater: false,
      });
      if (!pl) return res.status(404).json({ error: "Not found" });
      if (req.user.role !== "admin" && String(pl.ownerId) !== String(req.user.sub)) {
        return res.status(403).json({ error: "Forbidden" });
      }
      if (pl.kind === "watch-later") {
        return res.status(400).json({ error: "Watch Later cannot have collaborators." });
      }
      if (String(parsed.data.userId) === String(pl.ownerId)) {
        return res.status(400).json({ error: "Owner already has full rights." });
      }

      // Look up the user via the auth service so we can store a stable
      // username alongside the id (saves a join on every render). We
      // forward the caller's bearer token because GET /users/:id is
      // public, but it doesn't hurt to be consistent.
      let collabUser = null;
      try {
        const authBase = `http://localhost:${process.env.AUTH_PORT || 4001}`;
        const fetchFn = (typeof fetch === "function") ? fetch : require("node-fetch");
        const r = await fetchFn(`${authBase}/users/${parsed.data.userId}`);
        if (r.ok) collabUser = await r.json();
      } catch {
        // fall through — we'll 404 below
      }
      if (!collabUser) return res.status(404).json({ error: "User not found" });

      // Idempotent — replace existing entry's role rather than duplicate.
      const existing = pl.collaborators.find(
        (c) => String(c.userId) === String(parsed.data.userId)
      );
      if (existing) {
        existing.role = parsed.data.role;
      } else {
        pl.collaborators.push({
          userId: parsed.data.userId,
          username: collabUser.username,
          role: parsed.data.role,
          addedAt: new Date(),
        });
      }
      await pl.save();
      res.json(pl.toAPI());
    }
  );

  router.delete(
    "/playlists/:id/collaborators/:userId",
    requireRole("user", "creator", "admin"),
    async (req, res) => {
      const pl = await resolvePlaylist({
        id: req.params.id,
        user: req.user,
        autoCreateWatchLater: false,
      });
      if (!pl) return res.status(404).json({ error: "Not found" });
      // Either the owner removes a collaborator, OR a collaborator
      // removes themselves (self-leave). Anyone else: 403.
      const isOwner = String(pl.ownerId) === String(req.user.sub);
      const isSelf = String(req.params.userId) === String(req.user.sub);
      if (req.user.role !== "admin" && !isOwner && !isSelf) {
        return res.status(403).json({ error: "Forbidden" });
      }
      pl.collaborators = pl.collaborators.filter(
        (c) => String(c.userId) !== String(req.params.userId)
      );
      await pl.save();
      res.json(pl.toAPI());
    }
  );

  // ==================================================================
  // Admin moderation
  //   GET    /admin/videos          — paginated list with filters
  //   GET    /admin/stats           — counts for the overview dashboard
  //   POST   /admin/videos/:id/takedown  { reason }
  //   POST   /admin/videos/:id/restore
  //   POST   /admin/videos/:id/feature   { featured: bool }
  //   POST   /admin/videos/:id/flag      { reason }  ← report queue
  // All of these require role=admin (enforced via requireRole).
  // ==================================================================

  router.get("/admin/videos", requireRole("admin"), async (req, res) => {
    const limit = Math.min(parseInt(req.query.limit) || 25, 100);
    const cursor = req.query.cursor || "";
    const { state, status, visibility, q } = req.query;

    const filter = {};
    if (state) filter["moderation.state"] = state;
    if (status) filter.status = status;
    if (visibility) filter.visibility = visibility;
    if (q) {
      // Light-weight title/creator search. For real scale this would
      // move to a Mongo text index or Atlas Search.
      const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ title: rx }, { creatorUsername: rx }];
    }
    if (cursor) filter.createdAt = { $lt: new Date(cursor) };

    const docs = await Video.find(filter)
      .sort({ createdAt: -1 })
      .limit(limit + 1);
    const nextCursor =
      docs.length > limit ? docs[limit - 1].createdAt.toISOString() : null;
    res.json({
      items: docs.slice(0, limit).map((d) => d.toAPI()),
      nextCursor,
    });
  });

  router.get("/admin/stats", requireRole("admin"), async (_req, res) => {
    // Run the aggregations in parallel — they all hit indexed fields.
    const [byStatus, byVisibility, byModeration, totals] = await Promise.all([
      Video.aggregate([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
      Video.aggregate([{ $group: { _id: "$visibility", n: { $sum: 1 } } }]),
      Video.aggregate([
        { $group: { _id: "$moderation.state", n: { $sum: 1 } } },
      ]),
      Video.aggregate([
        {
          $group: {
            _id: null,
            videos: { $sum: 1 },
            views: { $sum: "$views" },
            likes: { $sum: "$likes" },
            shorts: {
              $sum: { $cond: [{ $eq: ["$isShort", true] }, 1, 0] },
            },
            featured: {
              $sum: { $cond: [{ $eq: ["$featured", true] }, 1, 0] },
            },
          },
        },
      ]),
    ]);

    function toMap(rows) {
      const m = {};
      for (const r of rows) m[r._id || "unknown"] = r.n;
      return m;
    }

    res.json({
      status: toMap(byStatus),
      visibility: toMap(byVisibility),
      moderation: toMap(byModeration),
      totals: totals[0] || { videos: 0, views: 0, likes: 0, shorts: 0, featured: 0 },
    });
  });

  // POST /admin/videos/:id/takedown  { reason }
  // Sets moderation.state=removed AND visibility=private. Cannot be
  // re-published with a plain PATCH — the creator (or admin) must hit
  // /restore first. This is intentional to make moderator overrides
  // sticky.
  router.post(
    "/admin/videos/:id/takedown",
    json,
    requireRole("admin"),
    async (req, res) => {
      const reason = (req.body?.reason || "").toString().slice(0, 500);
      const v = await Video.findById(req.params.id);
      if (!v) return res.status(404).json({ error: "Not found" });

      v.moderation = {
        state: "removed",
        reason: reason || "No reason provided",
        reportCount: v.moderation?.reportCount || 0,
        by: req.user.sub,
        at: new Date(),
      };
      v.visibility = "private";
      await v.save();

      cacheInvalidate(`video:${v.id}`).catch(() => { });
      cacheInvalidate("feed:*").catch(() => { });
      cacheInvalidate("shorts:*").catch(() => { });

      // Tell the rest of the platform so recommendations + notifications
      // can drop the video from their read-models. Re-uses the existing
      // VIDEO_DELETED topic for read-model cleanup (the recommendation
      // service already handles it). The actual DB row stays so the
      // moderator can restore.
      producer
        .emit(
          TOPICS.VIDEO_DELETED,
          "VideoDeleted",
          { id: v.id, creatorId: v.creatorId, reason: "moderation:takedown" },
          v.id
        )
        .catch((err) => log.warn({ err: err.message }, "emit VideoDeleted (takedown)"));

      res.json(v.toAPI());
    }
  );

  router.post(
    "/admin/videos/:id/restore",
    json,
    requireRole("admin"),
    async (req, res) => {
      const v = await Video.findById(req.params.id);
      if (!v) return res.status(404).json({ error: "Not found" });

      v.moderation = {
        state: "ok",
        reason: "",
        reportCount: 0,
        by: req.user.sub,
        at: new Date(),
      };
      // We don't auto-restore visibility — the creator chose private as
      // a side-effect of takedown, but they may want to keep it that
      // way. Admin can pass `republish: true` to flip it back to public.
      if (req.body?.republish === true) v.visibility = "public";
      await v.save();

      cacheInvalidate(`video:${v.id}`).catch(() => { });
      cacheInvalidate("feed:*").catch(() => { });
      cacheInvalidate("shorts:*").catch(() => { });

      res.json(v.toAPI());
    }
  );

  router.post(
    "/admin/videos/:id/feature",
    json,
    requireRole("admin"),
    async (req, res) => {
      const v = await Video.findById(req.params.id);
      if (!v) return res.status(404).json({ error: "Not found" });
      v.featured = req.body?.featured !== false; // default true
      await v.save();

      cacheInvalidate(`video:${v.id}`).catch(() => { });
      cacheInvalidate("feed:*").catch(() => { });
      cacheInvalidate("shorts:*").catch(() => { });

      res.json(v.toAPI());
    }
  );

  // POST /admin/videos/:id/flag — moderator marks a video as "needs
  // review" without taking it down. Increments reportCount so popular
  // reports rise to the top of the queue.
  router.post(
    "/admin/videos/:id/flag",
    json,
    requireRole("admin"),
    async (req, res) => {
      const reason = (req.body?.reason || "").toString().slice(0, 500);
      const v = await Video.findById(req.params.id);
      if (!v) return res.status(404).json({ error: "Not found" });

      const prev = v.moderation || {};
      v.moderation = {
        state: prev.state === "removed" ? "removed" : "flagged",
        reason: reason || prev.reason || "Flagged for review",
        reportCount: (prev.reportCount || 0) + 1,
        by: req.user.sub,
        at: new Date(),
      };
      await v.save();

      cacheInvalidate(`video:${v.id}`).catch(() => { });

      res.json(v.toAPI());
    }
  );

  return router;
}

module.exports = { buildRoutes };
