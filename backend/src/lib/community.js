import mongoose from "mongoose";
import { User } from "../models/User.js";
import { Friendship } from "../models/Friendship.js";

export const isId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);
export const pairKey = (first, second) => [String(first).toLowerCase(), String(second).toLowerCase()].sort().join(":");
export const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function pagination(query, defaultLimit = 5) {
  const page = query.page === undefined ? 1 : Number(query.page);
  const limit = query.limit === undefined ? defaultLimit : Number(query.limit);
  if ((query.page !== undefined && typeof query.page !== "string") || (query.limit !== undefined && typeof query.limit !== "string") || !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw fail("Pagination invalide : page positive et limite de 1 à 20 requises");
  return { page, limit };
}

export function searchFilter(value) {
  if (value === undefined || value === "") return {};
  if (typeof value !== "string" || value.length > 100) throw fail("La recherche doit contenir au maximum 100 caractères");
  const text = value.trim();
  if (!text) return {};
  const expression = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  return { $or: [{ title: expression }, { originalName: expression }, { artist: expression }] };
}

export function publicTrack(track, ownerName = "") {
  return {
    id: String(track._id ?? track.id), ownerId: String(track.ownerId), title: track.title,
    originalName: track.originalName, mimeType: track.mimeType, size: track.size,
    createdAt: track.createdAt, visibility: track.visibility === "public" ? "public" : "private",
    artist: track.artist || "", publishedAt: track.publishedAt || null, ownerName,
  };
}

export async function publicUsers(ids) {
  const unique = [...new Set(ids.map(String))];
  if (!unique.length) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select("_id name").lean();
  return new Map(users.map((user) => [String(user._id), { id: String(user._id), name: user.name }]));
}

export async function presentTracks(tracks) {
  const users = await publicUsers(tracks.map((track) => track.ownerId));
  return tracks.map((track) => publicTrack(track, users.get(String(track.ownerId))?.name || "Compte indisponible"));
}

export async function friendRelations(userId) {
  return Friendship.find({ status: "accepted", $or: [{ requesterId: userId }, { recipientId: userId }] }).lean();
}

export const otherUserId = (relation, userId) => String(relation.requesterId) === String(userId) ? String(relation.recipientId) : String(relation.requesterId);

export async function friendIds(userId) {
  return (await friendRelations(userId)).map((relation) => otherUserId(relation, userId));
}

export function sharedTrackFilter(userId, relations) {
  if (!relations.length) return { _id: { $in: [] } };
  return { $or: relations.map((relation) => ({
    ownerId: otherUserId(relation, userId),

sharedWith: { $elemMatch: { userId, friendshipId: relation._id } },
  })) };
}

export const grantMatchesRelation = (grant, relation) => Boolean(grant.friendshipId) && String(grant.friendshipId) === String(relation?._id);

export async function canReadTrack(track, userId) {
  if (track.visibility === "public") return true;
  if (!userId) return false;
  if (String(track.ownerId) === String(userId)) return true;
  const grant = (track.sharedWith || []).find((entry) => String(entry.userId) === String(userId));
  if (!grant?.friendshipId) return false;
  return Boolean(await Friendship.exists({ _id: grant.friendshipId, pairKey: pairKey(track.ownerId, userId), status: "accepted" }));
}

export const pageResult = (items, total, page, limit) => ({ items, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) });

export function communityError(error, _req, res, _next) {
  console.error("[community] Échec de l'opération", { name: error?.name, status: error?.status });
  const status = error?.code === 11000 || error?.name === "VersionError" ? 409 : error?.status || (error?.name === "ValidationError" ? 400 : 500);
  res.status(status).json({ message: status === 500 ? "Impossible de terminer cette opération. Réessayez." : error?.code === 11000 ? "Une invitation ou une amitié existe déjà" : error?.name === "VersionError" ? "Ce morceau a changé. Actualisez la bibliothèque avant de réessayer." : error.message });
}
