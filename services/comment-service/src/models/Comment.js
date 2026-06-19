const mongoose = require("mongoose");

const CommentSchema = new mongoose.Schema(
  {
    videoId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    username: { type: String, required: true },
    content: { type: String, required: true, maxlength: 2000 },
    parentId: { type: String, default: null }, // for threaded replies
    likes: { type: Number, default: 0 },
    flagged: { type: Boolean, default: false },
  },
  { timestamps: true }
);

CommentSchema.index({ videoId: 1, createdAt: -1 });

CommentSchema.methods.toAPI = function toAPI() {
  return {
    id: this._id.toString(),
    videoId: this.videoId,
    userId: this.userId,
    username: this.username,
    content: this.content,
    parentId: this.parentId,
    likes: this.likes,
    createdAt: this.createdAt,
  };
};

module.exports = mongoose.model("Comment", CommentSchema);
