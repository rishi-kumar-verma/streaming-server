const mongoose = require("mongoose");

/**
 * User document.
 *
 * `role` controls authorization across the platform:
 *   - "user"    → consume content
 *   - "creator" → upload videos
 *   - "admin"   → moderation dashboard
 *
 * `subscriptions` is the list of creator user-ids the user has subscribed
 * to and is read by the recommendation/notification services.
 */
const UserSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, index: true },
    username: { type: String, required: true, unique: true, index: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["user", "creator", "admin"], default: "user" },
    avatarUrl: { type: String, default: null },
    bio: { type: String, default: "", maxlength: 500 },
    subscriptions: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],

    // -------- Channel info --------
    // Users start without a channel — they can consume but not create.
    // Calling POST /channel populates these fields and (importantly)
    // upgrades the user's role from "user" to "creator" so the next
    // JWT they receive lets them hit the upload endpoints.
    //
    // channelName  — display title shown above the avatar on the
    //                public channel page; defaults to username if unset
    // channelBanner — landscape cover image URL (1280×320-ish), shown
    //                 at the top of the public profile/channel page
    // channelCreatedAt — separate timestamp from `createdAt` so we can
    //                    tell "joined" vs "became a creator"
    channelName: { type: String, default: "", maxlength: 100 },
    channelBanner: { type: String, default: null },
    channelCreatedAt: { type: Date, default: null },

    // -------- Monetisation --------
    // Creators opt-in to ads on their videos. When false, no ads are
    // served during playback of this creator's content.
    adsEnabled: { type: Boolean, default: false },

    // -------- Admin controls --------
    blocked: { type: Boolean, default: false },
    blockedAt: { type: Date, default: null },
    blockedReason: { type: String, default: null },
  },
  { timestamps: true }
);

UserSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id.toString(),
    email: this.email,
    username: this.username,
    role: this.role,
    avatarUrl: this.avatarUrl,
    bio: this.bio || "",
    subscriptions: this.subscriptions.map(String),
    channelName: this.channelName || "",
    channelBanner: this.channelBanner || null,
    channelCreatedAt: this.channelCreatedAt || null,
    hasChannel: !!this.channelCreatedAt,
    adsEnabled: !!this.adsEnabled,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("User", UserSchema);
