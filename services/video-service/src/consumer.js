const Video = require("./models/Video");
const { cacheInvalidate } = require("@streaming/shared");

// Anything ≤ this is auto-promoted to a Short. Configurable via env so
// ops can dial it down to 30s or up to 90s without a redeploy.
const SHORT_MAX_SECONDS = parseInt(process.env.SHORT_MAX_SECONDS || "60", 10);

/**
 * Reacts to events produced by the transcoder worker pool and the
 * engagement service.
 *
 *   "VideoTranscoded"       → mark ready, store HLS / thumbnail keys
 *   "VideoTranscodeFailed"  → mark failed
 *   "LikeToggled"           → bump or decrement Video.likes
 *
 * The worker is the source of truth for transcoding outcome; the
 * comment-service is the source of truth for likes (one row per
 * (user, video) in `streaming_engagement`). This service mirrors
 * the like count onto the Video document so the player + feed APIs
 * can serve it without a cross-service fan-out.
 */
async function handleTranscodedEvent({ event, payload }, log) {
  if (!payload?.id && !payload?.videoId) return;

  if (event === "VideoTranscoded") {
    const duration = payload.durationSeconds || 0;
    // Auto-flip to a Short when the file is short enough. We never
    // *clear* isShort here — a creator who flagged it manually at
    // upload time keeps that intent even if their clip happens to
    // come back at 61s (the worker's duration can be off by a frame).
    const existing = await Video.findById(payload.id, { isShort: 1 }).lean();
    const isShort = !!existing?.isShort || (duration > 0 && duration <= SHORT_MAX_SECONDS);

    await Video.findByIdAndUpdate(payload.id, {
      status: "ready",
      hlsKey: payload.hlsKey,
      thumbnailKey: payload.thumbnailKey,
      durationSeconds: duration,
      renditions: payload.renditions || [],
      isShort,
    });
    await cacheInvalidate(`video:${payload.id}`).catch(() => { });
    await cacheInvalidate("feed:*").catch(() => { });
    await cacheInvalidate("shorts:*").catch(() => { });
    log.info({ videoId: payload.id, duration, isShort }, "video marked ready");
    return;
  }

  if (event === "VideoTranscodeFailed") {
    await Video.findByIdAndUpdate(payload.id, { status: "failed" });
    await cacheInvalidate(`video:${payload.id}`).catch(() => { });
    log.warn({ videoId: payload.id, error: payload.error }, "video marked failed");
    return;
  }

  if (event === "LikeToggled") {
    // The comment-service is authoritative — it sends the exact
    // post-reaction counts in `likeCount` / `dislikeCount`. Using
    // $set with those keeps the Video doc consistent even if a
    // message is replayed. We fall back to a delta-based update
    // for messages from very old producers that didn't send the
    // counts at all.
    const videoId = payload.videoId;
    if (!videoId) return;

    if (typeof payload.likeCount === "number" && typeof payload.dislikeCount === "number") {
      await Video.findByIdAndUpdate(videoId, {
        $set: { likes: payload.likeCount, dislikes: payload.dislikeCount },
      });
    } else {
      // Legacy payload — only `liked` boolean. Best-effort $inc.
      const delta = payload.liked ? 1 : -1;
      const updated = await Video.findByIdAndUpdate(
        videoId,
        { $inc: { likes: delta } },
        { new: true }
      );
      if (updated && updated.likes < 0) {
        updated.likes = 0;
        await updated.save();
      }
    }
    await cacheInvalidate(`video:${videoId}`).catch(() => { });
  }
}

module.exports = { handleTranscodedEvent };
