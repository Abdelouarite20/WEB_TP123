import { Router } from "express";
import { Track } from "../models/Track.js";
import { isId, fail, pagination, searchFilter, presentTracks, publicUsers, friendRelations, otherUserId, sharedTrackFilter, grantMatchesRelation, pageResult, communityError } from "../lib/community.js";

export function createCommunityTracksRouter(auth) {
  const router = Router();

  router.get("/tracks/public", async (req, res, next) => {
    try {
      const { page, limit } = pagination(req.query, 12);
      const filter = { visibility: "public", ...searchFilter(req.query.search) };
      const [tracks, total] = await Promise.all([
        Track.find(filter).sort({ publishedAt: -1, createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Track.countDocuments(filter),
      ]);
      res.json(pageResult(await presentTracks(tracks), total, page, limit));
    } catch (error) { next(error); }
  });

  router.get("/tracks/shared", auth, async (req, res, next) => {
    try {
      const { page, limit } = pagination(req.query);
      const relations = await friendRelations(req.auth.sub);
      const filter = { $and: [sharedTrackFilter(req.auth.sub, relations), searchFilter(req.query.search)] };
      const [tracks, total] = await Promise.all([
        Track.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        Track.countDocuments(filter),
      ]);
      res.set("Cache-Control", "private, no-store");
      res.json(pageResult(await presentTracks(tracks), total, page, limit));
    } catch (error) { next(error); }
  });

  router.patch("/tracks/:id/visibility", auth, async (req, res, next) => {
    try {
      if (!isId(req.params.id)) throw fail("Identifiant de morceau invalide");
      if (!req.body || Object.keys(req.body).length !== 1 || !["private", "public"].includes(req.body.visibility)) throw fail("Choisissez une visibilité publique ou privée");
      const track = await Track.findOne({ _id: req.params.id, ownerId: req.auth.sub }).select("+sharedWith");
      if (!track) throw fail("Piste inconnue", 404);
      if (track.visibility !== req.body.visibility) {
        track.visibility = req.body.visibility;
        track.publishedAt = track.visibility === "public" ? new Date() : null;

        track.sharedWith = [];
        await track.save();
      }
      res.json((await presentTracks([track]))[0]);
    } catch (error) { next(error); }
  });

  async function shareResponse(track, ownerId) {
    const relations = await friendRelations(ownerId);
    const byUser = new Map(relations.map((relation) => [otherUserId(relation, ownerId), relation]));
    const grants = (track.sharedWith || []).filter((grant) => grantMatchesRelation(grant, byUser.get(String(grant.userId))));
    const users = await publicUsers(grants.map((grant) => grant.userId));
    return { items: grants.flatMap((grant) => {
      const user = users.get(String(grant.userId));
      return user ? [{ ...user, sharedAt: grant.sharedAt }] : [];
    }) };
  }

  router.get("/tracks/:id/shares", auth, async (req, res, next) => {
    try {
      if (!isId(req.params.id)) throw fail("Identifiant de morceau invalide");
      const track = await Track.findOne({ _id: req.params.id, ownerId: req.auth.sub }).select("+sharedWith");
      if (!track) throw fail("Piste inconnue", 404);
      res.json(await shareResponse(track, req.auth.sub));
    } catch (error) { next(error); }
  });

  router.put("/tracks/:id/shares", auth, async (req, res, next) => {
    try {
      if (!isId(req.params.id)) throw fail("Identifiant de morceau invalide");
      const ids = req.body?.userIds;
      if (!req.body || Object.keys(req.body).length !== 1 || !Array.isArray(ids) || ids.length > 200 || !ids.every(isId)) throw fail("Choisissez une liste d'amis valide (200 maximum)");
      const normalized = ids.map((id) => id.toLowerCase());
      if (new Set(normalized).size !== normalized.length) throw fail("Chaque ami ne peut apparaître qu'une fois");
      const track = await Track.findOne({ _id: req.params.id, ownerId: req.auth.sub }).select("+sharedWith");
      if (!track) throw fail("Piste inconnue", 404);
      const relations = await friendRelations(req.auth.sub);
      const byUser = new Map(relations.map((relation) => [otherUserId(relation, req.auth.sub), relation]));
      if (!normalized.every((id) => byUser.has(id))) throw fail("Vous pouvez partager uniquement avec vos amis");
      const previous = new Map((track.sharedWith || []).map((grant) => [String(grant.userId), grant]));
      track.sharedWith = normalized.map((id) => ({
        userId: id, friendshipId: byUser.get(id)._id,
        sharedAt: grantMatchesRelation(previous.get(id) || {}, byUser.get(id)) ? previous.get(id).sharedAt : new Date(),
      }));

      track.markModified("sharedWith");
      await track.save();
      res.json(await shareResponse(track, req.auth.sub));
    } catch (error) { next(error); }
  });

  router.use(communityError);
  return router;
}
