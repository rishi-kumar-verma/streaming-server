const mongoose = require("mongoose");

/**
 * Single inbox row for one user. Polled by clients via the gateway and
 * marked as read on click.
 */
const NotificationSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    type: {
      type: String,
      enum: [
        // Subscriber/comment events
        "video.published",
        "comment.reply",
        "subscriber.new",
        // Uploader-side events (sent to the creator about THEIR upload)
        "upload.received",
        "upload.ready",
        "upload.failed",
      ],
      required: true,
    },
    title: String,
    body: String,
    link: String, // e.g. /watch/<videoId>
    read: { type: Boolean, default: false },
  },
  { timestamps: true }
);

NotificationSchema.index({ userId: 1, createdAt: -1 });

NotificationSchema.methods.toAPI = function toAPI() {
  return {
    id: this._id.toString(),
    userId: this.userId,
    type: this.type,
    title: this.title,
    body: this.body,
    link: this.link,
    read: this.read,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("Notification", NotificationSchema);
