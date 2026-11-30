import { Router } from "express";
import { Track } from "../models/Track.js";
import { friendRelations, otherUserId, publicUsers, publicTrack, sharedTrackFilter, grantMatchesRelation, pagination, pageResult, communityError } from "../lib/community.js";

export function createActivityRouter(auth) {
  const router = Router();
  router.get("/activity", auth, async (req, res, next) => {
    try {
      const { page, limit } = pagination(req.query, 10);
      const relations = await friendRelations(req.auth.sub);
      const ids = relations.map((relation) => otherUserId(relation, req.auth.sub));
      const users = await publicUsers(ids);
      const byUser = new Map(relations.map((relation) => [otherUserId(relation, req.auth.sub), relation]));
      const [published, shared] = await Promise.all([
        Track.find({ ownerId: { $in: ids }, visibility: "public" }).sort({ publishedAt: -1, createdAt: -1, _id: -1 }).limit(100).lean(),
        Track.find(sharedTrackFilter(req.auth.sub, relations)).select("+sharedWith").sort({ updatedAt: -1, _id: -1 }).limit(100).lean(),
      ]);
      const items = [];
      for (const [type, tracks] of [["published", published], ["shared", shared]]) {
        for (const track of tracks) {
          const actor = users.get(String(track.ownerId));
          if (!actor) continue;
          const grant = type === "shared" ? (track.sharedWith || []).find((entry) => String(entry.userId) === req.auth.sub && grantMatchesRelation(entry, byUser.get(String(track.ownerId)))) : null;
          if (type === "shared" && !grant) continue;
          items.push({ id: `${type}:${track._id}`, type, actor, track: publicTrack(track, actor.name), createdAt: type === "published" ? track.publishedAt || track.createdAt : grant.sharedAt || track.updatedAt || track.createdAt });
        }
      }
      const recentRelations = [...relations].sort((first, second) => new Date(second.acceptedAt || second.updatedAt || second.createdAt) - new Date(first.acceptedAt || first.updatedAt || first.createdAt)).slice(0, 100);
      for (const relation of recentRelations) {
        const actor = users.get(otherUserId(relation, req.auth.sub));
        if (actor) items.push({ id: `friendship:${relation._id}`, type: "friendship", actor, createdAt: relation.acceptedAt || relation.updatedAt || relation.createdAt });
      }
      items.sort((first, second) => new Date(second.createdAt) - new Date(first.createdAt) || second.id.localeCompare(first.id));
      res.set("Cache-Control", "private, no-store");
      res.json(pageResult(items.slice((page - 1) * limit, page * limit), items.length, page, limit));
    } catch (error) { next(error); }
  });
  router.use(communityError);
  return router;
}
