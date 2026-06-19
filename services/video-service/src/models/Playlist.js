const mongoose = require("mongoose");

/**
 * Playlist document.
 *
 * A creator-owned ordered list of video ids. Videos are NOT embedded —
 * we keep just the id so deletes/edits to the underlying video don't
 * require touching every playlist that references it. The watch page
 * hydrates the rest at render time via the existing `video(id)` query.
 *
 *   visibility:
 *     - "public"   → anyone can open the playlist URL
 *     - "unlisted" → reachable by direct link only (hidden from /me/playlists of others)
 *     - "private"  → owner only
 *
 *   videoIds: ordered list. New videos are appended, dragged within
 *             the editor, or removed individually. Duplicates are
 *             rejected at the route layer.
 *
 *   thumbnailUrl: lazily mirrored from the first video so we can show a
 *                 cover without a JOIN. The video service updates this
 *                 when the playlist is first populated.
 */
/**
 * A single collaborator on a playlist. Stored as an array of subdocuments
 * so we can add/remove without touching the rest of the playlist and so
 * the access check is a cheap `Array.some` against an in-memory list.
 *
 * `role`:
 *   - "editor"  → can add/remove/reorder videos AND edit title/desc/visibility
 *   - "contributor" → can add/remove videos only (cannot edit metadata or
 *                     remove other people's contributions)
 *
 * Only the original `ownerId` can change the collaborators list itself
 * or delete the playlist outright.
 */
const CollaboratorSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true },
    username: { type: String, required: true },
    role: {
      type: String,
      enum: ["editor", "contributor"],
      default: "editor",
    },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const PlaylistSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: "", maxlength: 2000 },
    ownerId: { type: String, required: true, index: true },
    ownerUsername: { type: String, required: true },
    videoIds: { type: [String], default: [] },
    visibility: {
      type: String,
      enum: ["public", "unlisted", "private"],
      default: "public",
      index: true,
    },
    // Cached thumbnail URL from the first video — refreshed on add/remove
    // so the index pages don't need a join. Cleared when the playlist
    // becomes empty.
    thumbnailUrl: { type: String, default: null },

    // ---------- System playlists ----------
    // `kind` differentiates user-created playlists from system-managed
    // ones (Watch Later). System playlists live in the same collection
    // so all the existing routes work, but they're created lazily on
    // first use, can't be deleted by the owner, and their title is
    // protected from rename. There's at most one of each kind per user.
    //
    //   "user"        — normal, user-created playlist (default)
    //   "watch-later" — auto-created Watch Later list (one per user)
    kind: {
      type: String,
      enum: ["user", "watch-later"],
      default: "user",
    },

    // ---------- Collaborators ----------
    // Empty for personal playlists. When non-empty the playlist becomes
    // collaborative: any listed user can add/remove (and reorder if
    // role=editor) videos. Owner is implicit — they always have full
    // rights and aren't repeated here.
    collaborators: { type: [CollaboratorSchema], default: [] },
  },
  { timestamps: true }
);

// Owner → playlist lookups are the hot path (My Playlists page,
// "Save to playlist" dropdown). Compound index makes them O(1).
PlaylistSchema.index({ ownerId: 1, createdAt: -1 });
// Lookups for "every playlist this user can edit" — both the ones they
// own and the ones they collaborate on. Multikey index over the
// collaborator userIds is enough.
PlaylistSchema.index({ "collaborators.userId": 1, updatedAt: -1 });
// At most one watch-later per user. Sparse so the unique constraint
// only applies to documents that actually have kind=watch-later.
PlaylistSchema.index(
  { ownerId: 1, kind: 1 },
  { unique: true, partialFilterExpression: { kind: "watch-later" } }
);

/**
 * True iff `userId` can add/remove videos to this playlist.
 *  - owner: always
 *  - any collaborator: yes (regardless of role)
 *  - admin: handled by the route layer (it bypasses this check)
 */
PlaylistSchema.methods.canEditMembership = function canEditMembership(userId) {
  if (!userId) return false;
  if (String(this.ownerId) === String(userId)) return true;
  return this.collaborators.some((c) => String(c.userId) === String(userId));
};

/**
 * True iff `userId` can edit metadata (title/desc/visibility) AND
 * reorder. Stricter than membership editing — contributors cannot
 * rename a shared playlist out from under everyone.
 */
PlaylistSchema.methods.canEditMetadata = function canEditMetadata(userId) {
  if (!userId) return false;
  if (String(this.ownerId) === String(userId)) return true;
  return this.collaborators.some(
    (c) => String(c.userId) === String(userId) && c.role === "editor"
  );
};

PlaylistSchema.methods.toAPI = function toAPI() {
  return {
    id: this._id.toString(),
    title: this.title,
    description: this.description || "",
    ownerId: this.ownerId,
    ownerUsername: this.ownerUsername,
    videoIds: this.videoIds || [],
    videoCount: (this.videoIds || []).length,
    visibility: this.visibility,
    thumbnailUrl: this.thumbnailUrl || null,
    kind: this.kind || "user",
    collaborators: (this.collaborators || []).map((c) => ({
      userId: c.userId,
      username: c.username,
      role: c.role,
      addedAt: c.addedAt,
    })),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

/**
 * Find or lazily create the caller's Watch Later playlist. We do this
 * here (rather than in routes.js) so multiple call sites — `addVideo`
 * to a magic id of "watch-later", the dedicated endpoint, etc. — share
 * the same logic. Idempotent: safe to call on every "Save → Watch
 * Later" click.
 */
PlaylistSchema.statics.getOrCreateWatchLater = async function getOrCreateWatchLater({
  ownerId,
  ownerUsername,
}) {
  let pl = await this.findOne({ ownerId, kind: "watch-later" });
  if (pl) return pl;
  // Race-safe insert via upsert. Two concurrent requests are fine —
  // the second one will read back the doc the first one created.
  try {
    pl = await this.create({
      ownerId,
      ownerUsername,
      title: "Watch later",
      description: "Videos you've saved to watch later.",
      visibility: "private",
      kind: "watch-later",
    });
  } catch (err) {
    if (err.code === 11000) {
      pl = await this.findOne({ ownerId, kind: "watch-later" });
    } else {
      throw err;
    }
  }
  return pl;
};

module.exports = mongoose.model("Playlist", PlaylistSchema);
