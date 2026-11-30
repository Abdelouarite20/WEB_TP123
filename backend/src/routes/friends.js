import { Router } from "express";
import { User } from "../models/User.js";
import { Track } from "../models/Track.js";
import { Friendship } from "../models/Friendship.js";
import { isId, fail, pairKey, publicUsers, friendRelations, otherUserId, communityError } from "../lib/community.js";

async function presentRequests(relations) {
  const users = await publicUsers(relations.flatMap((relation) => [relation.requesterId, relation.recipientId]));
  return relations.flatMap((relation) => {
    const from = users.get(String(relation.requesterId)), to = users.get(String(relation.recipientId));
    return from && to ? [{ id: String(relation._id), from, to, createdAt: relation.createdAt }] : [];
  });
}

export function createFriendsRouter(auth) {
  const router = Router();
  router.use(["/friends", "/friend-requests", "/users/search"], auth);

  router.get("/users/search", async (req, res, next) => {
    try {
      if (typeof req.query.q !== "string" || req.query.q.trim().length < 2 || req.query.q.length > 80) throw fail("Saisissez un nom de 2 à 80 caractères");
      const expression = new RegExp(req.query.q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      const [users, relations] = await Promise.all([
        User.find({ _id: { $ne: req.auth.sub }, name: expression }).select("_id name").sort({ name: 1, _id: 1 }).limit(20).lean(),
        Friendship.find({ $or: [{ requesterId: req.auth.sub }, { recipientId: req.auth.sub }] }).lean(),
      ]);
      const byUser = new Map(relations.map((relation) => [otherUserId(relation, req.auth.sub), relation]));
      res.json({ items: users.map((user) => {
        const relation = byUser.get(String(user._id));
        const relationship = !relation ? "none" : relation.status === "accepted" ? "friend" : String(relation.requesterId) === req.auth.sub ? "sent" : "received";
        return { id: String(user._id), name: user.name, relationship, ...(relation?.status === "pending" ? { requestId: String(relation._id) } : {}) };
      }) });
    } catch (error) { next(error); }
  });

  router.get("/friends", async (req, res, next) => {
    try {
      const relations = await friendRelations(req.auth.sub);
      const users = await publicUsers(relations.map((relation) => otherUserId(relation, req.auth.sub)));
      res.json({ items: [...users.values()].sort((first, second) => first.name.localeCompare(second.name, "fr")) });
    } catch (error) { next(error); }
  });

  router.delete("/friends/:userId", async (req, res, next) => {
    try {
      if (!isId(req.params.userId)) throw fail("Identifiant d'ami invalide");
      const relation = await Friendship.findOneAndDelete({ pairKey: pairKey(req.auth.sub, req.params.userId), status: "accepted" });
      if (!relation) throw fail("Amitié inconnue", 404);

await Track.updateMany({ $or: [{ ownerId: req.auth.sub, "sharedWith.userId": req.params.userId }, { ownerId: req.params.userId, "sharedWith.userId": req.auth.sub }] }, {
        $pull: { sharedWith: { userId: { $in: [req.auth.sub, req.params.userId] } } },
      });
      res.status(204).end();
    } catch (error) { next(error); }
  });

  router.get("/friend-requests", async (req, res, next) => {
    try {
      const relations = await Friendship.find({ status: "pending", $or: [{ requesterId: req.auth.sub }, { recipientId: req.auth.sub }] }).sort({ createdAt: -1, _id: -1 }).lean();
      const requests = await presentRequests(relations);
      res.json({ received: requests.filter((request) => request.to.id === req.auth.sub), sent: requests.filter((request) => request.from.id === req.auth.sub) });
    } catch (error) { next(error); }
  });

  router.post("/friend-requests", async (req, res, next) => {
    try {
      const recipientId = req.body?.userId;
      if (!req.body || Object.keys(req.body).length !== 1 || !isId(recipientId)) throw fail("Identifiant de destinataire invalide");
      if (recipientId.toLowerCase() === req.auth.sub.toLowerCase()) throw fail("Vous ne pouvez pas vous inviter vous-même");
      if (!(await User.exists({ _id: recipientId }))) throw fail("Utilisateur inconnu", 404);
      const key = pairKey(req.auth.sub, recipientId);
      if (await Friendship.exists({ pairKey: key })) throw fail("Une invitation ou une amitié existe déjà", 409);
      const relation = await Friendship.create({ pairKey: key, requesterId: req.auth.sub, recipientId, status: "pending" });
      res.status(201).json((await presentRequests([relation]))[0]);
    } catch (error) { next(error); }
  });

  router.patch("/friend-requests/:id", async (req, res, next) => {
    try {
      if (!isId(req.params.id)) throw fail("Identifiant d'invitation invalide");
      const action = req.body?.action;
      if (!req.body || Object.keys(req.body).length !== 1 || !["accept", "decline", "cancel"].includes(action)) throw fail("Action d'invitation invalide");
      const filter = { _id: req.params.id, status: "pending", [action === "cancel" ? "requesterId" : "recipientId"]: req.auth.sub };
      if (action === "accept") {
        const relation = await Friendship.findOneAndUpdate(filter, { $set: { status: "accepted", acceptedAt: new Date() } }, { new: true, runValidators: true });
        if (!relation) throw fail("Invitation inconnue", 404);
      } else if (!(await Friendship.findOneAndDelete(filter))) throw fail("Invitation inconnue", 404);
      res.json({ status: action === "accept" ? "accepted" : action === "decline" ? "declined" : "cancelled" });
    } catch (error) { next(error); }
  });

  router.use(communityError);
  return router;
}
