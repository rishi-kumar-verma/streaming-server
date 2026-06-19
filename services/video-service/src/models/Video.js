const mongoose = require("mongoose");
const { signCdnUrl, cdnUrlForKey } = require("@streaming/shared");

/**
 * Video metadata.
 *
 * Bytes live in S3. The DB only tracks **keys** so we can swap CDNs or
 * regions without rewriting every URL.
 *   - status:       "uploaded" → "processing" → "ready" / "failed"
 *   - originalKey:  S3 key of the source uploaded by the creator
 *   - hlsKey:       S3 key of master.m3u8 produced by the worker
 *   - thumbnailKey: S3 key of the auto-generated thumbnail
 *
 * `toAPI()` returns *signed* CDN URLs so links shipped to the browser
 * expire after `CDN_SIGNED_URL_TTL` seconds.
 */
const VideoSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: "", maxlength: 5000 },
    creatorId: { type: String, required: true, index: true },
    creatorUsername: { type: String, required: true },
    tags: { type: [String], default: [], index: true },
    category: { type: String, default: "general", index: true },
    visibility: { type: String, enum: ["public", "unlisted", "private"], default: "public" },

    status: {
      type: String,
      enum: ["uploaded", "processing", "ready", "failed"],
      default: "uploaded",
      index: true,
    },

    // S3 object keys — bytes live in object storage, not Mongo.
    originalKey: { type: String, required: true },
    hlsKey: { type: String, default: null },
    thumbnailKey: { type: String, default: null },

    durationSeconds: { type: Number, default: 0 },
    renditions: {
      type: [{ name: String, height: Number, bitrate: Number }],
      default: [],
    },

    views: { type: Number, default: 0 },
    likes: { type: Number, default: 0 },
    dislikes: { type: Number, default: 0 },

    // Shorts are a separate vertical feed. We set this flag from two
    // sources:
    //   1. Creator opt-in at upload time (UI checkbox)
    //   2. Auto-flip in the consumer when the transcoder reports a
    //      duration ≤ SHORT_MAX_SECONDS (default 60s).
    // The long-form `videos()` feed filters these out by default so the
    // home grid doesn't get cluttered with 30-second clips.
    isShort: { type: Boolean, default: false, index: true },

    // ---------- Moderation ----------
    // Set by an admin via the moderation panel. We keep both the state
    // and an audit trail (reason + who + when) so we can present a
    // history view and so creators have a paper-trail if they appeal.
    //
    //   "ok"        — default; nothing has happened
    //   "flagged"   — a user has reported it; awaiting review
    //   "removed"   — admin took it down (forces visibility=private)
    moderation: {
      state: {
        type: String,
        enum: ["ok", "flagged", "removed"],
        default: "ok",
        index: true,
      },
      reason: { type: String, default: "" },
      reportCount: { type: Number, default: 0 },
      by: { type: String, default: null }, // admin user id
      at: { type: Date, default: null },
    },

    // Admin-curated boost. Featured videos surface at the top of
    // trending and get a small badge in the feed.
    featured: { type: Boolean, default: false, index: true },
  },
  { timestamps: true }
);

VideoSchema.index({ createdAt: -1 });
VideoSchema.index({ creatorId: 1, createdAt: -1 });
// Compound index powers the Shorts feed (newest shorts, ready+public only).
VideoSchema.index({ isShort: 1, status: 1, visibility: 1, createdAt: -1 });
// Powers the admin moderation queue.
VideoSchema.index({ "moderation.state": 1, createdAt: -1 });

VideoSchema.methods.toAPI = function toAPI() {
  return {
    id: this._id.toString(),
    title: this.title,
    description: this.description,
    creatorId: this.creatorId,
    creatorUsername: this.creatorUsername,
    tags: this.tags,
    category: this.category,
    visibility: this.visibility,
    status: this.status,

    // Public, time-limited URLs the browser can fetch directly from the CDN.
    hlsManifest: this.hlsKey ? signCdnUrl(this.hlsKey) : null,
    thumbnailUrl: this.thumbnailKey ? cdnUrlForKey(this.thumbnailKey) : null,

    // Raw keys are exposed for service-to-service callers (admin, worker).
    hlsKey: this.hlsKey,
    thumbnailKey: this.thumbnailKey,

    durationSeconds: this.durationSeconds,
    renditions: this.renditions,
    views: this.views,
    likes: this.likes,
    dislikes: this.dislikes,
    isShort: !!this.isShort,
    featured: !!this.featured,
    moderation: {
      state: this.moderation?.state || "ok",
      reason: this.moderation?.reason || "",
      reportCount: this.moderation?.reportCount || 0,
      by: this.moderation?.by || null,
      at: this.moderation?.at || null,
    },
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("Video", VideoSchema);
