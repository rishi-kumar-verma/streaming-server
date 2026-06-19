/**
 * Centralised registry of every Kafka topic the platform uses. Importing
 * from a single source prevents drift between producers and consumers.
 */
const TOPICS = Object.freeze({
  USER_REGISTERED: "user.registered",
  USER_SUBSCRIBED: "user.subscribed",
  CHANNEL_CREATED: "channel.created",

  VIDEO_UPLOADED: "video.uploaded",
  VIDEO_TRANSCODED: "video.transcoded",
  VIDEO_VIEWED: "video.viewed",
  VIDEO_DELETED: "video.deleted",

  COMMENT_CREATED: "comment.created",
  LIKE_TOGGLED: "like.toggled",

  NOTIFICATION_DISPATCH: "notification.dispatch",

  // Premium / Payments
  PREMIUM_ACTIVATED: "user.premium.activated",
  PREMIUM_CANCELLED: "user.premium.cancelled",
  PREMIUM_EXPIRED: "user.premium.expired",
  PAYMENT_SUCCESS: "payment.success",
  PAYMENT_FAILED: "payment.failed",
  PAYMENT_REFUNDED: "payment.refunded",

  // Ads
  AD_IMPRESSION: "ad.impression",
  AD_CLICK: "ad.click",

  DLQ: "platform.dlq",
});

module.exports = { TOPICS };
