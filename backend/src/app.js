import express from "express";
import cors from "cors";
import multer from "multer";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import mongoose from "mongoose";
import { User } from "./models/User.js";
import { Track } from "./models/Track.js";
import { Playlist } from "./models/Playlist.js";
import { createPlaylistRouter } from "./routes/playlists.js";
import { createCommunityTracksRouter } from "./routes/community-tracks.js";
import { createFriendsRouter } from "./routes/friends.js";
import { createActivityRouter } from "./routes/activity.js";
import { isId, fail, pagination, searchFilter, presentTracks, publicUsers, publicTrack, canReadTrack } from "./lib/community.js";

const UPLOADS = path.resolve("data/uploads");

try {

fs.mkdirSync(UPLOADS, { recursive: true });
  console.log(`[startup] Dossier des uploads prêt : ${UPLOADS}`);
} catch (error) {
  console.error("[startup] Impossible de créer le dossier des uploads", error);
  throw error;
}

const SECRET = process.env.JWT_SECRET || "tp1-development-secret";

const MAX_FILE_SIZE = 25 * 1024 * 1024;

const allowed = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/mp4",
  "audio/x-m4a",
]);

function token(user) {
  console.log(`[auth] Création d'un token pour l'utilisateur ${user.id}`);
  return jwt.sign({ sub: user.id, email: user.email }, SECRET, {
    expiresIn: "2h",
  });
}

function auth(req, res, next) {
  const raw = req.headers.authorization;

if (!raw?.startsWith("Bearer ")) {
    console.warn(`[auth] Authorization absente pour ${req.method} ${req.path}`);
    return res.status(401).json({ message: "Authentification requise" });
  }

  try {

req.auth = jwt.verify(raw.slice(7), SECRET);
    if (!isId(req.auth?.sub)) return res.status(401).json({ message: "Authentification requise" });
    req.auth.sub = req.auth.sub.toLowerCase();
    console.log(`[auth] Token accepté pour ${req.auth.sub}`);
    next();
  } catch (error) {
    console.error("[auth] Token invalide ou expiré", error);
    return res.status(401).json({ message: "Jeton invalide ou expiré" });
  }
}

function optionalAuth(req, res, next) {
  if (!req.headers.authorization) return next();
  return auth(req, res, next);
}

const storage = multer.diskStorage({
  destination: (_request, _file, callback) => {
    console.debug(`[multer] Destination sélectionnée : ${_request.app.locals.uploadsDirectory}`);
    callback(null, _request.app.locals.uploadsDirectory);
  },
  filename: (_request, file, callback) => {
    const filename =
      crypto.randomUUID() + path.extname(file.originalname).toLowerCase();
    console.log(`[multer] Nom de stockage généré pour ${file.originalname}`);
    callback(null, filename);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_FILE_SIZE },
  fileFilter: (_request, file, callback) => {

    if (allowed.has(file.mimetype)) {
      console.log(`[multer] Type accepté : ${file.mimetype}`);
      return callback(null, true);
    }

    const error = new Error("Format audio non accepté");
    console.error(`[multer] Type refusé : ${file.mimetype}`, error);
    return callback(error);
  },
});

export function createApp({ uploadsDirectory = UPLOADS } = {}) {
  const app = express();

  app.locals.uploadsDirectory = path.resolve(uploadsDirectory);
  fs.mkdirSync(app.locals.uploadsDirectory, { recursive: true });

app.use((req, res, next) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      console.log(
        `[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - startedAt} ms)`,
      );
    });
    next();
  });

app.use(cors());

app.use(express.json());

app.get("/api/health", (_req, res) => {
    console.log("[health] Vérification de l'API");
    res.json({ status: "ok" });
  });

app.post("/api/auth/register", async (req, res, next) => {
    try {
      const { name, email, password } = req.body || {};
      console.log(`[auth] Tentative d'inscription pour ${email || "email absent"}`);

      if (!name || !email || !password || password.length < 8) {
        console.warn("[auth] Inscription refusée : données invalides ou incomplètes");
        return res.status(400).json({
          message: "Nom, email et mot de passe de 8 caractères requis",
        });
      }

if (await User.exists({ email: String(email).toLowerCase() })) {
        console.warn(`[auth] Email déjà utilisé : ${email}`);
        return res.status(409).json({ message: "Email déjà utilisé" });
      }

const user = await User.create({ name, email, password });
      console.log(`[auth] Utilisateur créé : ${user.id}`);
      res.status(201).json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant l'inscription", error);
      next(error);
    }
  });

app.post("/api/auth/login", async (req, res, next) => {
    try {

const email = String(req.body?.email || "").toLowerCase();
      console.log(`[auth] Tentative de connexion pour ${email || "email absent"}`);

const user = await User.findOne({ email }).select("+passwordHash");

      if (!user || !(await user.verifyPassword(req.body?.password || ""))) {
        console.warn(`[auth] Identifiants incorrects pour ${email}`);
        return res.status(401).json({ message: "Identifiants incorrects" });
      }

      console.log(`[auth] Connexion réussie : ${user.id}`);
      res.json({ token: token(user), user: user.toPublic() });
    } catch (error) {
      console.error("[auth] Erreur pendant la connexion", error);
      next(error);
    }
  });

app.get("/api/users/me", auth, async (req, res, next) => {
    try {

const user = await User.findById(req.auth.sub);
      if (!user) {
        console.warn(`[user] Profil introuvable : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Profil envoyé : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de lecture du profil", error);
      next(error);
    }
  });

app.put("/api/users/me", auth, async (req, res, next) => {
    try {
      const user = await User.findByIdAndUpdate(
        req.auth.sub,
        { $set: { name: req.body?.name } },
        { new: true, runValidators: true },
      );

      if (!user) {
        console.warn(`[user] Mise à jour impossible : ${req.auth.sub}`);
        return res.status(404).json({ message: "Utilisateur inconnu" });
      }

      console.log(`[user] Nom mis à jour : ${user.id}`);
      res.json(user.toPublic());
    } catch (error) {
      console.error("[user] Erreur de mise à jour du profil", error);
      next(error);
    }
  });

app.get("/api/tracks/queue", auth, async (req, res) => {
    if (typeof req.auth?.sub !== "string" || !mongoose.isValidObjectId(req.auth.sub)) {
      return res.status(401).json({ message: "Authentification requise" });
    }
    try {
      const tracks = await Track.find({ ownerId: req.auth.sub })
        .sort({ createdAt: -1, _id: -1 })
        .select("_id ownerId title originalName mimeType size createdAt visibility artist publishedAt")
        .lean();
      res.json({ items: await presentTracks(tracks) });
    } catch (error) {
      console.error("[tracks] Impossible de préparer la file de lecture", error);
      res.status(500).json({ message: "Impossible de charger la file de lecture. Réessayez." });
    }
  });

  app.use("/api/playlists", createPlaylistRouter(auth));
  app.use("/api", createCommunityTracksRouter(auth));
  app.use("/api", createFriendsRouter(auth));
  app.use("/api", createActivityRouter(auth));

app.get("/api/tracks", auth, async (req, res, next) => {
    try {
      const { page, limit } = pagination(req.query);
      const filter = { ownerId: req.auth.sub, ...searchFilter(req.query.search) };

      console.log(`[tracks] Lecture page=${page}, limit=${limit}, user=${req.auth.sub}`);

const [items, total] = await Promise.all([
        Track.find(filter)
          .sort({ createdAt: -1, _id: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .select("-storedName")
          .lean(),
        Track.countDocuments(filter),
      ]);

const publicItems = await presentTracks(items);

      console.log(`[tracks] ${publicItems.length} piste(s) envoyée(s) sur ${total}`);

res.json({
        items: publicItems,
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      });
    } catch (error) {
      console.error("[tracks] Erreur de pagination", error);
      next(error);
    }
  });

app.post(
    "/api/tracks",
    auth,
    upload.single("audio"),
    async (req, res, next) => {
      try {
        if (!req.file) {
          console.warn(`[tracks] Upload sans fichier par ${req.auth.sub}`);
          return res.status(400).json({ message: "Fichier audio requis" });
        }

        const visibility = req.body.visibility ?? "private";
        const artist = req.body.artist ?? "";
        if (!["private", "public"].includes(visibility) || typeof artist !== "string" || artist.trim().length > 120) throw fail("Visibilité ou artiste invalide");

const owner = (await publicUsers([req.auth.sub])).get(req.auth.sub);
        const track = await Track.create({
          ownerId: req.auth.sub,
          title: req.body.title || req.file.originalname,
          originalName: req.file.originalname,
          storedName: req.file.filename,
          mimeType: req.file.mimetype,
          size: req.file.size,
          visibility,
          artist: artist.trim(),
          publishedAt: visibility === "public" ? new Date() : null,
        });

        console.log(`[tracks] Upload enregistré : ${track.id}`);
        res.status(201).json(publicTrack(track, owner?.name || "Compte indisponible"));
      } catch (error) {
        console.error("[tracks] Erreur après l'enregistrement du fichier", error);

if (req.file) {
          const uploadedPath = path.join(app.locals.uploadsDirectory, req.file.filename);
          try {
            await fsPromises.unlink(uploadedPath);
            console.log(`[tracks] Fichier temporaire supprimé : ${uploadedPath}`);
          } catch (cleanupError) {
            console.error(
              `[tracks] Impossible de supprimer le fichier temporaire ${uploadedPath}`,
              cleanupError,
            );
          }
        }
        next(error);
      }
    },
  );

app.get(["/api/tracks/:id/audio", "/api/tracks/:id/download"], optionalAuth, async (req, res, next) => {
    try {
      if (!isId(req.params.id)) throw fail("Piste inconnue", 404);
      const track = await Track.findOne({ _id: req.params.id }).select("+storedName +sharedWith");

      if (!track || !(await canReadTrack(track, req.auth?.sub))) {
        console.warn(`[tracks] Audio introuvable ou interdit : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const audioPath = path.join(app.locals.uploadsDirectory, track.storedName);
      res.set("Cache-Control", "private, no-store");
      res.type(track.mimeType);

      const finished = (error) => {
        if (error) {
          console.error(`[tracks] Erreur d'envoi audio ${track.id}`, error);
          if (!res.headersSent) next(error);
          return;
        }
        console.log(`[tracks] Audio envoyé : ${track.id}`);
      };
      if (req.path.endsWith("/download")) res.download(audioPath, track.originalName, finished);
      else res.sendFile(audioPath, finished);
    } catch (error) {
      console.error("[tracks] Erreur de préparation du flux audio", error);
      next(error);
    }
  });

app.delete("/api/tracks/:id", auth, async (req, res, next) => {
    try {
      const track = await Track.findOneAndDelete({
        _id: req.params.id,
        ownerId: req.auth.sub,
      }).select("+storedName");

      if (!track) {
        console.warn(`[tracks] Suppression impossible : ${req.params.id}`);
        return res.status(404).json({ message: "Piste inconnue" });
      }

      const audioPath = path.join(app.locals.uploadsDirectory, track.storedName);

      await Playlist.updateMany(
        { ownerId: req.auth.sub, trackIds: track._id },
        { $pull: { trackIds: track._id } },
      );
      try {
        await fsPromises.unlink(audioPath);
        console.log(`[tracks] Fichier supprimé : ${audioPath}`);
      } catch (error) {

console.error(`[tracks] Fichier audio non supprimé : ${audioPath}`, error);
        return res.status(500).json({
          message: "Métadonnée supprimée, mais fichier audio non supprimé",
        });
      }

      res.status(204).end();
    } catch (error) {
      console.error("[tracks] Erreur de suppression", error);
      next(error);
    }
  });

app.use((error, _req, res, next) => {
    console.error("[error] Erreur reçue par le gestionnaire central", error);

    if (
      error instanceof multer.MulterError ||
      error?.message === "Format audio non accepté"
    ) {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "ValidationError") {
      return res.status(400).json({ message: error.message });
    }
    if (error?.name === "CastError") {
      return res.status(404).json({ message: "Ressource inconnue" });
    }
    if (error?.status === 400) return res.status(400).json({ message: error.message });
    if (!res.headersSent) return res.status(500).json({ message: "Impossible de terminer cette opération. Réessayez." });
    next(error);
  });

  return app;
}
