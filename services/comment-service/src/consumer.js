const Comment = require("./models/Comment");
const Like = require("./models/Like");

/**
 * Engagement read-model maintenance. We only listen for video-level
 * lifecycle events here — the actual comment + like writes happen
 * synchronously in REST routes, so there's no need to consume our
 * own events.
 */
async function handleEvent({ event, payload }, log) {
  switch (event) {
    case "VideoDeleted": {
      // When a creator deletes a video we drop all engagement rows
      // attached to it. Both collections are indexed by videoId so
      // this is an indexed range delete.
      const [c, l] = await Promise.all([
        Comment.deleteMany({ videoId: payload.id }),
        Like.deleteMany({ videoId: payload.id }),
      ]);
      log.info(
        { videoId: payload.id, comments: c.deletedCount, likes: l.deletedCount },
        "purged engagement for deleted video"
      );
      break;
    }
    default:
      log.debug({ event }, "ignored event");
  }
}

module.exports = { handleEvent };
