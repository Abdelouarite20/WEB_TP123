import mongoose from "mongoose";

const schema = new mongoose.Schema({
  pairKey: { type: String, required: true, unique: true },
  requesterId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  status: { type: String, enum: ["pending", "accepted"], default: "pending", required: true },
  acceptedAt: { type: Date, default: null },
}, { timestamps: true });

export const Friendship = mongoose.model("Friendship", schema);
