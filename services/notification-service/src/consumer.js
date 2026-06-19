const Notification = require("./models/Notification");
const Subscription = require("./models/Subscription");
const { TOPICS } = require("@streaming/shared");

/**
 * Convert events into notification rows. We also re-emit a generic
 * `notification.dispatch` so a future websocket / push-notification
 * fan-out service can consume from a single topic without re-deriving.
 */
async function handleEvent({ event, payload }, { producer, log }) {
  switch (event) {
    case "VideoUploaded": {
      // Tell the uploader we received the file and queued it for transcode.
      // This is the FIRST signal they get after the browser PUT completes,
      // so it's the difference between "did my upload work?" and silence.
      if (!payload.creatorId) break;
      const n = await Notification.create({
        userId: payload.creatorId,
        type: "upload.received",
        title: "Upload received",
        body: `"${payload.title}" is queued for processing.`,
        link: `/me/videos`,
      });
      producer
        .emit(TOPICS.NOTIFICATION_DISPATCH, "NotificationCreated", n.toAPI(), n.userId)
        .catch(() => { });
      log.info({ userId: payload.creatorId, video: payload.id }, "Notified uploader (received)");
      break;
    }

    case "VideoTranscoded": {
      const tasks = [];

      // 1) Tell the uploader their video is live.
      if (payload.creatorId) {
        tasks.push(
          Notification.create({
            userId: payload.creatorId,
            type: "upload.ready",
            title: "Your video is live ✨",
            body: `"${payload.title}" is now ready to watch.`,
            link: `/watch/${payload.id}`,
          }).then((n) => {
            producer
              .emit(TOPICS.NOTIFICATION_DISPATCH, "NotificationCreated", n.toAPI(), n.userId)
              .catch(() => { });
          })
        );
      }

      // 2) Fan out to every subscriber of the creator.
      const subs = await Subscription.find({ creatorId: payload.creatorId });
      const docs = subs.map((s) => ({
        userId: s.subscriberId,
        type: "video.published",
        title: `${payload.creatorUsername} just uploaded a video`,
        body: payload.title,
        link: `/watch/${payload.id}`,
      }));
      if (docs.length) {
        tasks.push(
          Notification.insertMany(docs).then((inserted) => {
            for (const n of inserted) {
              producer
                .emit(TOPICS.NOTIFICATION_DISPATCH, "NotificationCreated", n.toAPI(), n.userId)
                .catch(() => { });
            }
            log.info({ count: inserted.length, video: payload.id }, "Notified subscribers");
          })
        );
      }

      await Promise.all(tasks);
      break;
    }

    case "VideoTranscodeFailed": {
      // Tell the uploader something went wrong so they can retry instead
      // of waiting forever. The body surfaces the underlying error so
      // they can see "Cannot find ffprobe" etc. — short-circuiting the
      // "why is my video stuck?" loop.
      if (!payload.creatorId) break;
      const n = await Notification.create({
        userId: payload.creatorId,
        type: "upload.failed",
        title: "Upload failed",
        body: payload.error
          ? `Transcode error: ${payload.error}`
          : "We couldn't process this video. Please retry.",
        link: `/me/videos`,
      });
      producer
        .emit(TOPICS.NOTIFICATION_DISPATCH, "NotificationCreated", n.toAPI(), n.userId)
        .catch(() => { });
      log.info({ userId: payload.creatorId, video: payload.id }, "Notified uploader (failed)");
      break;
    }

    case "UserSubscribed": {
      await Subscription.updateOne(
        { creatorId: payload.creatorId, subscriberId: payload.userId },
        { $setOnInsert: { creatorId: payload.creatorId, subscriberId: payload.userId } },
        { upsert: true }
      );
      const n = await Notification.create({
        userId: payload.creatorId,
        type: "subscriber.new",
        title: "You have a new subscriber",
        body: "Someone subscribed to your channel.",
        link: "/me",
      });
      producer
        .emit(TOPICS.NOTIFICATION_DISPATCH, "NotificationCreated", n.toAPI(), n.userId)
        .catch(() => { });
      break;
    }

    case "CommentCreated": {
      // Notify the creator of the video. We use the videoId as the link
      // and rely on the gateway/UI to fetch surrounding context.
      if (!payload.parentId) {
        const n = await Notification.create({
          userId: payload.userId, // placeholder until we look up creator id
          type: "comment.reply",
          title: "New comment on your video",
          body: payload.content.slice(0, 120),
          link: `/watch/${payload.videoId}`,
        });
        producer
          .emit(TOPICS.NOTIFICATION_DISPATCH, "NotificationCreated", n.toAPI(), n.userId)
          .catch(() => { });
      }
      break;
    }

    default:
      break;
  }
}

module.exports = { handleEvent };
