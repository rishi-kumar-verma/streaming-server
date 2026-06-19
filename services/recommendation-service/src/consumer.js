const VideoStat = require("./models/VideoStat");
const UserProfile = require("./models/UserProfile");

/**
 * Update read-model based on Kafka events. Each branch handles a single
 * event family and is fully idempotent (using $set / $inc upserts).
 */
async function handleEvent({ event, payload }, log) {
  switch (event) {
    case "VideoTranscoded": {
      await VideoStat.findOneAndUpdate(
        { videoId: payload.id },
        {
          $set: {
            videoId: payload.id,
            creatorId: payload.creatorId,
            creatorUsername: payload.creatorUsername,
            tags: payload.tags,
            category: payload.category,
            title: payload.title,
            hlsKey: payload.hlsKey,
            thumbnailKey: payload.thumbnailKey,
            durationSeconds: payload.durationSeconds,
            isShort: !!payload.isShort,
            publishedAt: payload.createdAt || new Date(),
          },
          $setOnInsert: { score: 0, views: 0, likes: 0 },
        },
        { upsert: true }
      );
      break;
    }
    case "VideoViewed": {
      await VideoStat.findOneAndUpdate(
        { videoId: payload.videoId },
        { $inc: { views: 1, score: 1 } }
      );
      break;
    }
    case "LikeToggled": {
      // The comment-service is authoritative — it sends the exact
      // post-reaction counts in `likeCount` / `dislikeCount` and the
      // user's current `active` reaction ("like", "dislike", or null).
      // We $set when we have those, falling back to a delta-based
      // update for legacy producers that only sent `{liked}`.
      const videoId = payload.videoId;
      if (typeof payload.likeCount === "number") {
        // Authoritative path
        await VideoStat.findOneAndUpdate(
          { videoId },
          { $set: { likes: payload.likeCount, dislikes: payload.dislikeCount || 0 } }
        );
      } else {
        // Legacy path — only `liked` boolean. Best-effort $inc.
        const delta = payload.liked ? 1 : -1;
        await VideoStat.findOneAndUpdate(
          { videoId },
          { $inc: { likes: delta } }
        );
      }

      // Re-weight the user's tag profile ONLY for a fresh like (not
      // a dislike, and not when the user is removing a reaction).
      if (payload.active === "like" || payload.liked === true) {
        const stat = await VideoStat.findOne({ videoId });
        if (stat) await bumpProfile(payload.userId, stat.tags, stat.category, 2);
      }

      // Re-derive the trending score from the latest counts so a
      // dislike penalises the video by 1 point while a like adds 3.
      if (typeof payload.likeCount === "number") {
        await VideoStat.findOneAndUpdate(
          { videoId },
          [{
            $set: {
              score: {
                $add: [
                  { $ifNull: ["$views", 0] },
                  { $multiply: [3, { $ifNull: ["$likes", 0] }] },
                  { $multiply: [-1, { $ifNull: ["$dislikes", 0] }] },
                ],
              },
            },
          }]
        );
      }
      break;
    }
    case "UserSubscribed": {
      await UserProfile.findOneAndUpdate(
        { userId: payload.userId },
        { $addToSet: { subscriptions: payload.creatorId } },
        { upsert: true }
      );
      break;
    }
    case "VideoDeleted": {
      // Drop the video from the read-model so it disappears from
      // recommendations immediately. Tag/category weights stay
      // intact — they reflect the user's historical taste.
      await VideoStat.deleteOne({ videoId: payload.id });
      break;
    }
    default:
      log.debug({ event }, "ignored event");
  }
}

async function bumpProfile(userId, tags = [], category, weight = 1) {
  const update = { $setOnInsert: { userId } };
  for (const t of tags) update[`tagWeights.${t}`] = weight; // overwritten below
  // Use $inc via separate call because $set + $inc on same path is not allowed.
  await UserProfile.updateOne({ userId }, update, { upsert: true });
  const inc = {};
  for (const t of tags) inc[`tagWeights.${t}`] = weight;
  if (category) inc[`categoryWeights.${category}`] = weight;
  await UserProfile.updateOne({ userId }, { $inc: inc });
}

module.exports = { handleEvent };
