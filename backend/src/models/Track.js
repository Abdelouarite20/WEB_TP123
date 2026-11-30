import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true },
    artist: { type: String, trim: true, maxlength: 120, default: "" },
    visibility: { type: String, enum: ["private", "public"], default: "private" },
    publishedAt: { type: Date, default: null },
    sharedWith: {
      type: [{
        _id: false,
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
        friendshipId: { type: mongoose.Schema.Types.ObjectId, ref: "Friendship", required: true },
        sharedAt: { type: Date, default: Date.now },
      }],
      default: [], select: false,
    },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true, select: false },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true, min: 0 },
  },
  { timestamps: true, optimisticConcurrency: true },
);

schema.index({ ownerId: 1, createdAt: -1 });
schema.index({ visibility: 1, publishedAt: -1, createdAt: -1 });
schema.index({ "sharedWith.userId": 1 });

schema.methods.toPublic = function () {
  console.debug(`[track-model] Préparation de la piste publique ${this.id}`);
  return {
    id: this.id,
    ownerId: String(this.ownerId),
    title: this.title,
    originalName: this.originalName,
    mimeType: this.mimeType,
    size: this.size,
    createdAt: this.createdAt,
    visibility: this.visibility === "public" ? "public" : "private",
    artist: this.artist || "",
    publishedAt: this.publishedAt || null,
    ownerName: "",
  };
};

export const Track = mongoose.model("Track", schema);
