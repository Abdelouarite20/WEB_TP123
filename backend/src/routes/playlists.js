import { Router } from "express";
import mongoose from "mongoose";
import { Playlist } from "../models/Playlist.js";
import { Track } from "../models/Track.js";
import { presentTracks } from "../lib/community.js";

const isId = (value) => typeof value === "string" && /^[a-f\d]{24}$/i.test(value) && mongoose.isValidObjectId(value);
const validName = (value) => typeof value === "string" && value.trim().length > 0 && value.trim().length <= 80;

export function createPlaylistRouter(auth) {
  const router = Router();
  router.use(auth);
  router.use((req, res, next) => {
    if (!isId(req.auth?.sub)) return res.status(401).json({ message: "Authentification requise" });
    next();
  });
  router.param("id", (_req, res, next, id) => {
    if (!isId(id)) return res.status(400).json({ message: "Identifiant de playlist invalide" });
    next();
  });

  router.get("/", async (req, res, next) => {
    try {
      const items = await Playlist.find({ ownerId: req.auth.sub }).sort({ updatedAt: -1, _id: -1 });
      res.json({ items: items.map((playlist) => playlist.toPublic()) });
    } catch (error) {
      console.error("[playlists] Impossible de lister les playlists", error);
      next(error);
    }
  });

  router.post("/", async (req, res, next) => {
    try {
      if (!req.body || Array.isArray(req.body) || !validName(req.body.name) || Object.keys(req.body).some((key) => key !== "name")) {
        return res.status(400).json({ message: "Le nom de la playlist doit contenir entre 1 et 80 caractères" });
      }
      const playlist = await Playlist.create({ ownerId: req.auth.sub, name: req.body.name.trim(), trackIds: [] });
      console.log(`[playlists] Playlist créée : ${playlist.id}`);
      res.status(201).json(playlist.toPublic());
    } catch (error) {
      console.error("[playlists] Impossible de créer la playlist", error);
      next(error);
    }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const playlist = await Playlist.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      const tracks = await Track.find({ _id: { $in: playlist.trackIds }, ownerId: req.auth.sub })
        .select("_id ownerId title originalName mimeType size createdAt visibility artist publishedAt")
        .lean();
      const safeTracks = await presentTracks(tracks);
      const byId = new Map(safeTracks.map((track) => [track.id, track]));

      const ordered = playlist.trackIds.map((id) => byId.get(String(id))).filter(Boolean);
      res.json({ ...playlist.toPublic(), tracks: ordered });
    } catch (error) {
      console.error("[playlists] Impossible de lire la playlist", error);
      next(error);
    }
  });

  router.patch("/:id", async (req, res, next) => {
    try {
      const body = req.body;
      if (!body || Array.isArray(body) || typeof body !== "object" || Object.keys(body).length === 0 || Object.keys(body).some((key) => !["name", "trackIds"].includes(key))) {
        return res.status(400).json({ message: "Indiquez un nom ou une liste de morceaux" });
      }
      if (Object.hasOwn(body, "name") && !validName(body.name)) {
        return res.status(400).json({ message: "Le nom de la playlist doit contenir entre 1 et 80 caractères" });
      }
      let trackIds;
      if (Object.hasOwn(body, "trackIds")) {
        if (!Array.isArray(body.trackIds) || body.trackIds.length > 2000 || !body.trackIds.every(isId)) {
          return res.status(400).json({ message: "La liste doit contenir au maximum 2000 identifiants de morceaux valides" });
        }
        trackIds = body.trackIds.map((id) => id.toLowerCase());
        if (new Set(trackIds).size !== trackIds.length) {
          return res.status(400).json({ message: "Un morceau ne peut pas apparaître deux fois dans la playlist" });
        }
      }
      const playlist = await Playlist.findOne({ _id: req.params.id, ownerId: req.auth.sub });
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      if (trackIds) {
        const ownedTracks = await Track.countDocuments({ _id: { $in: trackIds }, ownerId: req.auth.sub });
        if (ownedTracks !== trackIds.length) {
          return res.status(400).json({ message: "Certains morceaux sont introuvables ou ne vous appartiennent pas" });
        }
        playlist.trackIds = trackIds;
      }
      if (Object.hasOwn(body, "name")) playlist.name = body.name.trim();
      await playlist.save();
      console.log(`[playlists] Playlist mise à jour : ${playlist.id}`);
      res.json(playlist.toPublic());
    } catch (error) {
      console.error("[playlists] Impossible de modifier la playlist", error);
      next(error);
    }
  });

  router.delete("/:id", async (req, res, next) => {
    try {
      const playlist = await Playlist.findOneAndDelete({ _id: req.params.id, ownerId: req.auth.sub });
      if (!playlist) return res.status(404).json({ message: "Playlist inconnue" });
      console.log(`[playlists] Playlist supprimée : ${playlist.id}`);
      res.status(204).end();
    } catch (error) {
      console.error("[playlists] Impossible de supprimer la playlist", error);
      next(error);
    }
  });

  router.use((error, _req, res, _next) => {
    const invalid = error?.name === "ValidationError";
    res.status(invalid ? 400 : 500).json({
      message: invalid ? "Données de playlist invalides" : "Impossible de gérer les playlists. Réessayez.",
    });
  });
  return router;
}
