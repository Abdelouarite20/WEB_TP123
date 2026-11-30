import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 80 },

    trackIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Track" }],
      default: [],
      validate: [
        { validator: (ids) => ids.length <= 2000, message: "Une playlist contient au maximum 2000 morceaux" },
        { validator: (ids) => new Set(ids.map(String)).size === ids.length, message: "Un morceau ne peut pas apparaître deux fois" },
      ],
    },
  },
  { timestamps: true },
);

schema.index({ ownerId: 1, updatedAt: -1, _id: -1 });

schema.methods.toPublic = function () {
  return {
    id: this.id,
    name: this.name,
    trackIds: this.trackIds.map(String),
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const Playlist = mongoose.model("Playlist", schema);
