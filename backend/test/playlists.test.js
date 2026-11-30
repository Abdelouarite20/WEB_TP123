import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fsPromises from "node:fs/promises";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { Playlist } from "../src/models/Playlist.js";
import { Track } from "../src/models/Track.js";
import { User } from "../src/models/User.js";

process.env.JWT_SECRET = "playlists-local-test-secret";
const { createApp } = await import("../src/app.js");
const ownerId = "000000000000000000000001";
const otherId = "000000000000000000000002";
const firstId = "100000000000000000000001";
const secondId = "100000000000000000000002";
const foreignId = "200000000000000000000001";
const playlistId = "300000000000000000000001";
const foreignPlaylistId = "300000000000000000000002";
const token = jwt.sign({ sub: ownerId }, process.env.JWT_SECRET);
let server;
let base;
let playlists;
let tracks;
let unlink;

function matches(document, filter) {
  return Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === "object" && "$in" in value) {
      return value.$in.some((id) => String(id) === String(document[key]));
    }
    if (Array.isArray(document[key])) return document[key].some((id) => String(id) === String(value));
    return String(document[key]) === String(value);
  });
}

function query(result) {
  let value = Array.isArray(result) ? [...result] : result;
  return {
    sort(order) {
      value.sort((first, second) => {
        for (const [key, direction] of Object.entries(order)) {
          const a = first[key] instanceof Date ? first[key].getTime() : String(first[key]);
          const b = second[key] instanceof Date ? second[key].getTime() : String(second[key]);
          if (a !== b) return (a < b ? -1 : 1) * direction;
        }
        return 0;
      });
      return this;
    },
    select() { return this; },
    skip(count) { value = value.slice(count); return this; },
    limit(count) { value = value.slice(0, count); return this; },
    lean() { return Promise.resolve(value); },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); },
  };
}

function track(id, owner = ownerId) {
  return {
    _id: new mongoose.Types.ObjectId(id), ownerId: new mongoose.Types.ObjectId(owner),
    title: `Piste de test ${id}`, originalName: "test.mp3", storedName: "test-only.mp3",
    mimeType: "audio/mpeg", size: 100, createdAt: new Date("2026-11-01T10:00:00.000Z"),
  };
}

function playlist(id = playlistId, owner = ownerId, trackIds = [firstId, secondId]) {
  return new Playlist({
    _id: id, ownerId: owner, name: "Playlist de test", trackIds,
    createdAt: new Date("2026-11-01T10:00:00.000Z"), updatedAt: new Date("2026-11-01T10:00:00.000Z"),
  });
}

async function request(method, route, options = {}) {
  const response = await fetch(base + route, {
    method,
    headers: {
      ...(options.token === null ? {} : { Authorization: `Bearer ${options.token ?? token}` }),
      ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
  return { status: response.status, body: response.status === 204 ? null : await response.json() };
}

test.before(async () => {
  server = createApp().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test.beforeEach(() => {
  playlists = new Map([[playlistId, playlist()], [foreignPlaylistId, playlist(foreignPlaylistId, otherId, [foreignId])]]);
  tracks = [track(firstId), track(secondId), track(foreignId, otherId)];
  mock.method(mongoose, "connect", () => { throw new Error("Une connexion réelle est interdite dans ces tests"); });
  mock.method(Playlist, "find", (filter) => query([...playlists.values()].filter((item) => matches(item, filter))));
  mock.method(Playlist, "findOne", async (filter) => [...playlists.values()].find((item) => matches(item, filter)) ?? null);
  mock.method(Playlist, "create", async (body) => {
    const item = new Playlist({ ...body, createdAt: new Date(), updatedAt: new Date() });
    playlists.set(item.id, item);
    return item;
  });
  mock.method(Playlist.prototype, "save", async function () {
    this.updatedAt = new Date();
    playlists.set(this.id, this);
    return this;
  });
  mock.method(Playlist, "findOneAndDelete", async (filter) => {
    const item = [...playlists.values()].find((entry) => matches(entry, filter));
    if (!item) return null;
    playlists.delete(item.id);
    return item;
  });
  mock.method(Playlist, "updateMany", async (filter, update) => {
    let count = 0;
    for (const item of playlists.values()) {
      if (matches(item, filter)) {
        item.trackIds = item.trackIds.filter((id) => String(id) !== String(update.$pull.trackIds));
        count += 1;
      }
    }
    return { modifiedCount: count };
  });
  mock.method(Track, "find", (filter) => query(tracks.filter((item) => matches(item, filter))));
  mock.method(User, "find", (filter) => query([ownerId, otherId].filter((id) => filter._id.$in.map(String).includes(id)).map((id) => ({ _id: id, name: "Compte de test" }))));
  mock.method(Track, "countDocuments", async (filter) => tracks.filter((item) => matches(item, filter)).length);
  mock.method(Track, "findOneAndDelete", (filter) => {
    const item = tracks.find((entry) => matches(entry, filter));
    if (item) tracks = tracks.filter((entry) => entry !== item);
    return query(item ?? null);
  });
  unlink = mock.method(fsPromises, "unlink", async () => {});
});

test.afterEach(() => {
  assert.equal(mongoose.connection.readyState, 0);
  mock.restoreAll();
});

test("toutes les routes de playlists et de file de lecture exigent un JWT", async () => {
  for (const [method, route, body] of [
    ["GET", "/playlists"], ["POST", "/playlists", { name: "Test" }],
    ["GET", `/playlists/${playlistId}`], ["PATCH", `/playlists/${playlistId}`, { name: "Test" }],
    ["DELETE", `/playlists/${playlistId}`], ["GET", "/tracks/queue"],
  ]) {
    assert.equal((await request(method, route, { body, token: null })).status, 401);
  }
  assert.equal((await request("GET", "/playlists", { token: "jeton-invalide" })).status, 401);
});

test("crée une playlist vide personnelle avec un nom nettoyé", async () => {
  const response = await request("POST", "/playlists", { body: { name: "  Mes sessions  " } });
  assert.equal(response.status, 201);
  assert.equal(response.body.name, "Mes sessions");
  assert.deepEqual(response.body.trackIds, []);
  assert.ok(response.body.createdAt);
  assert.equal(response.body.ownerId, undefined);
  assert.equal(String(playlists.get(response.body.id).ownerId), ownerId);
});

test("refuse les noms invalides et les propriétés de création non autorisées", async () => {
  for (const name of ["", "   ", "x".repeat(81), 15, [], { $ne: null }]) {
    assert.equal((await request("POST", "/playlists", { body: { name } })).status, 400);
  }
  assert.equal((await request("POST", "/playlists", { body: { name: "Test", ownerId: otherId } })).status, 400);
  assert.equal(playlists.size, 2);
});

test("liste exclusivement les playlists du compte connecté", async () => {
  const response = await request("GET", "/playlists");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items.map((item) => item.id), [playlistId]);
});

test("restitue les morceaux dans l'ordre de la playlist et masque les données techniques", async () => {
  playlists.get(playlistId).trackIds = [secondId, "100000000000000000000099", firstId];
  const response = await request("GET", `/playlists/${playlistId}`);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.tracks.map((item) => item.id), [secondId, firstId]);
  assert.ok(response.body.tracks.every((item) => item.storedName === undefined && item._id === undefined));
});

test("les playlists d'un autre utilisateur restent introuvables en lecture, modification et suppression", async () => {
  for (const [method, body] of [["GET"], ["PATCH", { name: "Interdit" }], ["DELETE"]]) {
    assert.equal((await request(method, `/playlists/${foreignPlaylistId}`, { body })).status, 404);
  }
  assert.ok(playlists.has(foreignPlaylistId));
});

test("valide les identifiants avant de consulter les modèles", async () => {
  for (const method of ["GET", "PATCH", "DELETE"]) {
    assert.equal((await request(method, "/playlists/incorrect", { body: method === "PATCH" ? { name: "Test" } : undefined })).status, 400);
  }
  const invalidSubject = jwt.sign({ sub: "incorrect" }, process.env.JWT_SECRET);
  assert.equal((await request("GET", "/playlists", { token: invalidSubject })).status, 401);
  assert.equal((await request("GET", "/tracks/queue", { token: invalidSubject })).status, 401);
});

test("renomme une playlist et remplace son ordre avec des morceaux personnels", async () => {
  const response = await request("PATCH", `/playlists/${playlistId}`, { body: { name: "  Nouvelle session  ", trackIds: [secondId, firstId] } });
  assert.equal(response.status, 200);
  assert.equal(response.body.name, "Nouvelle session");
  assert.deepEqual(response.body.trackIds, [secondId, firstId]);
  const detail = await request("GET", `/playlists/${playlistId}`);
  assert.deepEqual(detail.body.tracks.map((item) => item.id), [secondId, firstId]);
});

test("autorise le retrait de tous les morceaux sans supprimer la playlist", async () => {
  const response = await request("PATCH", `/playlists/${playlistId}`, { body: { trackIds: [] } });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.trackIds, []);
  assert.ok(playlists.has(playlistId));
});

test("refuse les doublons, identifiants mal formés et tableaux trop longs", async () => {
  for (const trackIds of [[firstId, firstId], ["invalide"], [{ $ne: null }], "incorrect", Array(2001).fill(firstId)]) {
    assert.equal((await request("PATCH", `/playlists/${playlistId}`, { body: { trackIds } })).status, 400);
  }
  assert.deepEqual(playlists.get(playlistId).trackIds.map(String), [firstId, secondId]);
});

test("refuse les morceaux étrangers ou disparus sans modifier la playlist", async () => {
  for (const id of [foreignId, "100000000000000000000099"]) {
    assert.equal((await request("PATCH", `/playlists/${playlistId}`, { body: { trackIds: [firstId, id] } })).status, 400);
  }
  assert.deepEqual(playlists.get(playlistId).trackIds.map(String), [firstId, secondId]);
});

test("refuse une modification vide, un nom invalide ou une tentative de modifier le propriétaire", async () => {
  for (const body of [{}, [], { name: " " }, { name: { $ne: null } }, { ownerId: otherId }, { name: "Test", ownerId: otherId }]) {
    assert.equal((await request("PATCH", `/playlists/${playlistId}`, { body })).status, 400);
  }
});

test("supprimer une playlist ne supprime aucun morceau ni fichier audio", async () => {
  const response = await request("DELETE", `/playlists/${playlistId}`);
  assert.equal(response.status, 204);
  assert.equal(playlists.has(playlistId), false);
  assert.equal(tracks.length, 3);
  assert.equal(unlink.mock.callCount(), 0);
});

test("la file dépasse la pagination, reste personnelle et suit un ordre stable", async () => {
  tracks = Array.from({ length: 25 }, (_, index) => track((index + 100).toString(16).padStart(24, "0")));
  tracks.push(track(foreignId, otherId));
  const response = await request("GET", "/tracks/queue");
  assert.equal(response.status, 200);
  assert.equal(response.body.items.length, 25);
  const ids = tracks.filter((item) => String(item.ownerId) === ownerId).map((item) => String(item._id)).sort().reverse();
  assert.deepEqual(response.body.items.map((item) => item.id), ids);
  assert.ok(response.body.items.every((item) => item.storedName === undefined));
  const page = await request("GET", "/tracks?page=2&limit=5");
  assert.equal(page.body.items.length, 5);
  assert.deepEqual(page.body.items.map((item) => item.id), ids.slice(5, 10));
});

test("supprimer un morceau le retire des playlists personnelles associées", async () => {
  playlists.set("300000000000000000000003", playlist("300000000000000000000003", ownerId, [firstId]));
  const response = await request("DELETE", `/tracks/${firstId}`);
  assert.equal(response.status, 204);
  assert.deepEqual(playlists.get(playlistId).trackIds.map(String), [secondId]);
  assert.deepEqual(playlists.get("300000000000000000000003").trackIds.map(String), []);
  assert.deepEqual(playlists.get(foreignPlaylistId).trackIds.map(String), [foreignId]);
  assert.equal(unlink.mock.callCount(), 1);
});

test("renvoie une erreur JSON compréhensible si la persistance échoue", async () => {
  mock.method(Playlist, "find", () => { throw new Error("Panne de persistance simulée"); });
  const response = await request("GET", "/playlists");
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { message: "Impossible de gérer les playlists. Réessayez." });
});
