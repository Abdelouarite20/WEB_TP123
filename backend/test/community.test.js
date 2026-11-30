import test, { mock } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import express from "express";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { User } from "../src/models/User.js";
import { Track } from "../src/models/Track.js";
import { Friendship } from "../src/models/Friendship.js";
import { Playlist } from "../src/models/Playlist.js";
import { pairKey } from "../src/lib/community.js";

process.env.JWT_SECRET = "community-isolated-test-secret";
const { createApp } = await import("../src/app.js");
const ids = { alice: "000000000000000000000001", bob: "000000000000000000000002", charlie: "000000000000000000000003" };
const trackIds = { private: "100000000000000000000001", public: "100000000000000000000002", old: "100000000000000000000003", otherPrivate: "100000000000000000000004" };
const relationId = "200000000000000000000001";
const users = Object.entries(ids).map(([name, id]) => ({ _id: id, name: name[0].toUpperCase() + name.slice(1), email: `${name}@sensitive.test`, passwordHash: "must-not-leak" }));
let server, base, temporaryDirectory, tracks, relations;

function values(document, parts) {
  if (Array.isArray(document)) return document.flatMap((entry) => values(entry, parts));
  if (!parts.length) return [document];
  return values(document?.[parts[0]], parts.slice(1));
}

function matches(document, filter) {
  return Object.entries(filter).every(([key, expected]) => {
    if (key === "$or") return expected.some((candidate) => matches(document, candidate));
    if (key === "$and") return expected.every((candidate) => matches(document, candidate));
    const actual = values(document, key.split("."));
    if (expected && typeof expected === "object" && "$elemMatch" in expected) return actual.some((entry) => entry && typeof entry === "object" && matches(entry, expected.$elemMatch));
    if (expected instanceof RegExp) return actual.some((value) => typeof value === "string" && expected.test(value));
    if (expected && typeof expected === "object" && "$in" in expected) return actual.some((value) => expected.$in.some((item) => String(value) === String(item)));
    if (expected && typeof expected === "object" && "$ne" in expected) return actual.every((value) => String(value) !== String(expected.$ne));
    return actual.some((value) => String(value) === String(expected));
  });
}

function query(result) {
  let current = Array.isArray(result) ? [...result] : result;
  return {
    sort(order) {
      current.sort((first, second) => {
        for (const [key, direction] of Object.entries(order)) {
          const a = first[key] instanceof Date ? first[key].getTime() : String(first[key] ?? "");
          const b = second[key] instanceof Date ? second[key].getTime() : String(second[key] ?? "");
          if (a !== b) return (a < b ? -1 : 1) * direction;
        }
        return 0;
      });
      return this;
    },
    select() { return this; },
    skip(count) { current = current.slice(count); return this; },
    limit(count) { current = current.slice(0, count); return this; },
    lean() { return Promise.resolve(current); },
    then(resolve, reject) { return Promise.resolve(current).then(resolve, reject); },
  };
}

function makeTrack(id, ownerId, visibility) {
  const track = {
    _id: id, ownerId, title: id === trackIds.public ? "Accord PUBLIC" : "Session privée",
    originalName: id === trackIds.public ? "accord.mp3" : "session.mp3", storedName: "internal-secret.mp3", mimeType: "audio/mpeg", size: 50,
    artist: "Guitariste", sharedWith: [], createdAt: new Date("2026-11-20T10:00:00Z"), updatedAt: new Date("2026-11-20T10:00:00Z"),
    markModified() {},
    async save() { this.updatedAt = new Date(); return this; },
  };
  if (visibility !== undefined) track.visibility = visibility;
  if (visibility === "public") track.publishedAt = new Date("2026-11-21T10:00:00Z");
  return track;
}

function friendship(first = "alice", second = "bob", status = "accepted") {
  return { _id: relationId, pairKey: pairKey(ids[first], ids[second]), requesterId: ids[first], recipientId: ids[second], status,
    createdAt: new Date("2026-11-01T10:00:00Z"), updatedAt: new Date("2026-11-02T10:00:00Z"), acceptedAt: status === "accepted" ? new Date("2026-11-02T10:00:00Z") : null };
}

async function request(method, route, { actor = "alice", body, form, token } = {}) {
  const authorization = actor === null ? {} : { Authorization: `Bearer ${token || jwt.sign({ sub: ids[actor] }, process.env.JWT_SECRET)}` };
  const response = await fetch(base + route, { method, headers: { ...authorization, ...(body === undefined ? {} : { "Content-Type": "application/json" }) }, body: form || (body === undefined ? undefined : JSON.stringify(body)) });
  const json = response.headers.get("content-type")?.includes("application/json");
  return { status: response.status, body: response.status === 204 ? null : json ? await response.json() : await response.text(), headers: response.headers };
}

test.before(async () => {
  temporaryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "gpc-community-tests-"));
  server = createApp({ uploadsDirectory: temporaryDirectory }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  for (const name of await fs.readdir(temporaryDirectory)) {
    const filename = path.resolve(temporaryDirectory, name);
    assert.ok(filename.startsWith(temporaryDirectory + path.sep));
    await fs.unlink(filename);
  }
  await fs.rmdir(temporaryDirectory);
});

test.beforeEach(() => {
  tracks = [makeTrack(trackIds.private, ids.alice, "private"), makeTrack(trackIds.public, ids.alice, "public"), makeTrack(trackIds.old, ids.alice), makeTrack(trackIds.otherPrivate, ids.bob, "private")];
  relations = [];
  mock.method(mongoose, "connect", () => { throw new Error("Aucune connexion MongoDB réelle autorisée"); });
  mock.method(User, "find", (filter) => query(users.filter((user) => matches(user, filter))));
  mock.method(User, "exists", async (filter) => users.some((user) => matches(user, filter)));
  mock.method(Track, "find", (filter) => query(tracks.filter((track) => matches(track, filter))));
  mock.method(Track, "findOne", (filter) => query(tracks.find((track) => matches(track, filter)) ?? null));
  mock.method(Track, "countDocuments", async (filter) => tracks.filter((track) => matches(track, filter)).length);
  mock.method(Track, "create", async (body) => {
    const track = { ...makeTrack(String(new mongoose.Types.ObjectId()), body.ownerId, body.visibility), ...body };
    tracks.push(track); return track;
  });
  mock.method(Track, "updateMany", async (filter, update) => {
    for (const track of tracks.filter((entry) => matches(entry, filter))) track.sharedWith = (track.sharedWith || []).filter((grant) => !matches(grant, update.$pull.sharedWith));
    return { acknowledged: true };
  });
  mock.method(Playlist, "updateMany", async () => ({ acknowledged: true }));
  mock.method(Friendship, "find", (filter) => query(relations.filter((relation) => matches(relation, filter))));
  mock.method(Friendship, "exists", async (filter) => relations.some((relation) => matches(relation, filter)));
  mock.method(Friendship, "create", async (body) => {
    if (relations.some((relation) => relation.pairKey === body.pairKey)) throw Object.assign(new Error("Duplicate pair"), { code: 11000 });
    const relation = { ...body, _id: String(new mongoose.Types.ObjectId()), createdAt: new Date(), updatedAt: new Date() };
    relations.push(relation); return relation;
  });
  mock.method(Friendship, "findOneAndUpdate", async (filter, update) => {
    const relation = relations.find((entry) => matches(entry, filter));
    if (relation) Object.assign(relation, update.$set);
    return relation ?? null;
  });
  mock.method(Friendship, "findOneAndDelete", async (filter) => {
    const relation = relations.find((entry) => matches(entry, filter));
    if (relation) relations = relations.filter((entry) => entry !== relation);
    return relation ?? null;
  });
  mock.method(express.response, "sendFile", function (_filename, callback) { this.send("test-audio-content"); callback?.(); return this; });
  mock.method(express.response, "download", function (_filename, originalName, callback) { this.set("Content-Disposition", `attachment; filename="${originalName}"`); this.send("test-download-content"); callback?.(); return this; });
});

test.afterEach(() => { assert.equal(mongoose.connection.readyState, 0); mock.restoreAll(); });

test("découverte et recherche publiques anonymes excluent les pistes privées et anciennes", async () => {
  const response = await request("GET", "/tracks/public?search=accord&page=1&limit=6", { actor: null });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items.map((track) => track.id), [trackIds.public]);
  assert.equal(response.body.items[0].ownerName, "Alice");
  assert.equal(response.body.items[0].visibility, "public");
  assert.ok(!JSON.stringify(response.body).includes("storedName"));
  assert.ok(!JSON.stringify(response.body).includes("sharedWith"));
  assert.equal((await request("GET", "/tracks/public?search=Session", { actor: null })).body.total, 0);
});

test("anciens morceaux restent privés et personnels, recherche insensible à la casse", async () => {
  const response = await request("GET", "/tracks?search=SESSION");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items.map((track) => track.id).sort(), [trackIds.private, trackIds.old].sort());
  assert.ok(response.body.items.every((track) => track.visibility === "private" && track.ownerId === ids.alice));
});

test("les recherches sont littérales et les paginations invalides sont refusées", async () => {
  assert.equal((await request("GET", "/tracks/public?search=.*", { actor: null })).body.total, 0);
  for (const query of ["page=0", "page=1.5", "limit=21", "limit=Infinity", "search=x&search=y", `search=${"x".repeat(101)}`]) {
    assert.equal((await request("GET", `/tracks/public?${query}`, { actor: null })).status, 400);
  }
});

test("création audio publique et privée, défaut privé et validations sans écrire dans les uploads réels", async () => {
  for (const visibility of [undefined, "private", "public"]) {
    const form = new FormData(); form.append("audio", new Blob(["audio-test"], { type: "audio/mpeg" }), "test.mp3"); form.append("title", "Nouvelle piste");
    if (visibility) form.append("visibility", visibility);
    form.append("artist", "Artiste de test");
    const response = await request("POST", "/tracks", { form });
    assert.equal(response.status, 201);
    assert.equal(response.body.visibility, visibility || "private");
    assert.equal(response.body.artist, "Artiste de test");
    assert.equal(Boolean(response.body.publishedAt), visibility === "public");
    assert.equal(response.body.ownerName, "Alice");
  }
  const before = (await fs.readdir(temporaryDirectory)).length;
  const invalid = new FormData(); invalid.append("audio", new Blob(["audio-test"], { type: "audio/mpeg" }), "test.mp3"); invalid.append("visibility", "incorrect");
  assert.equal((await request("POST", "/tracks", { form: invalid })).status, 400);
  assert.equal((await fs.readdir(temporaryDirectory)).length, before);
});

test("seul le propriétaire change la visibilité et une publication révoque les grants privés", async () => {
  tracks[0].sharedWith = [{ userId: ids.bob, friendshipId: relationId, sharedAt: new Date() }];
  assert.equal((await request("PATCH", `/tracks/${trackIds.private}/visibility`, { actor: "bob", body: { visibility: "public" } })).status, 404);
  const published = await request("PATCH", `/tracks/${trackIds.private}/visibility`, { body: { visibility: "public" } });
  assert.equal(published.status, 200); assert.equal(published.body.visibility, "public"); assert.ok(published.body.publishedAt);
  assert.deepEqual(tracks[0].sharedWith, []);
  assert.equal((await request("PATCH", `/tracks/${trackIds.private}/visibility`, { body: { visibility: "private" } })).body.visibility, "private");
  assert.equal((await request("PATCH", `/tracks/${trackIds.private}/visibility`, { body: { visibility: "all" } })).status, 400);
});

test("un échec de lecture du propriétaire pendant l'import nettoie le fichier sans insérer de métadonnée", async () => {
  const before = (await fs.readdir(temporaryDirectory)).length;
  mock.method(User, "find", () => { throw new Error("Lecture du propriétaire indisponible"); });
  const form = new FormData();
  form.append("audio", new Blob(["audio-test"], { type: "audio/mpeg" }), "test.mp3");
  const response = await request("POST", "/tracks", { form });
  assert.equal(response.status, 500);
  assert.equal(Track.create.mock.callCount(), 0);
  assert.equal((await fs.readdir(temporaryDirectory)).length, before);
});

test("lecture et téléchargement publics fonctionnent anonymement, sans divulgation technique", async () => {
  for (const action of ["audio", "download"]) {
    const response = await request("GET", `/tracks/${trackIds.public}/${action}`, { actor: null });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.ok(!String(response.body).includes("internal-secret"));
    if (action === "download") assert.match(response.headers.get("content-disposition"), /accord\.mp3/);
  }
});

test("connaître un identifiant privé ou ancien ne donne accès ni à l'audio ni au téléchargement", async () => {
  for (const id of [trackIds.private, trackIds.old]) for (const action of ["audio", "download"]) {
    assert.equal((await request("GET", `/tracks/${id}/${action}`, { actor: null })).status, 404);
    assert.equal((await request("GET", `/tracks/${id}/${action}`, { actor: "bob" })).status, 404);
    assert.equal((await request("GET", `/tracks/${id}/${action}`)).status, 200);
  }
});

test("recherche d'utilisateurs exclut soi, email et hash et indique les relations", async () => {
  relations.push(friendship());
  const response = await request("GET", "/users/search?q=bo");
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items, [{ id: ids.bob, name: "Bob", relationship: "friend" }]);
  assert.equal((await request("GET", "/users/search?q=alice")).body.items.length, 0);
  assert.equal((await request("GET", "/users/search?q=b")).status, 400);
  assert.ok(!JSON.stringify(response.body).includes("sensitive.test"));
  assert.ok(!JSON.stringify(response.body).includes("passwordHash"));
});

test("invitation personnelle, refus des doublons/croisées et invitations à soi-même", async () => {
  assert.equal((await request("POST", "/friend-requests", { body: { userId: ids.alice } })).status, 400);
  const created = await request("POST", "/friend-requests", { body: { userId: ids.bob } });
  assert.equal(created.status, 201); assert.equal(created.body.from.id, ids.alice); assert.equal(created.body.to.id, ids.bob);
  assert.equal((await request("POST", "/friend-requests", { body: { userId: ids.bob } })).status, 409);
  assert.equal((await request("POST", "/friend-requests", { actor: "bob", body: { userId: ids.alice } })).status, 409);
  assert.ok(!JSON.stringify(created.body).includes("sensitive.test"));
});

test("invitations envoyées/reçues et acceptation réservée au destinataire", async () => {
  relations.push(friendship("alice", "bob", "pending"));
  assert.equal((await request("GET", "/friend-requests")).body.sent.length, 1);
  assert.equal((await request("GET", "/friend-requests", { actor: "bob" })).body.received.length, 1);
  assert.equal((await request("PATCH", `/friend-requests/${relationId}`, { body: { action: "accept" } })).status, 404);
  assert.equal((await request("PATCH", `/friend-requests/${relationId}`, { actor: "charlie", body: { action: "accept" } })).status, 404);
  const accepted = await request("PATCH", `/friend-requests/${relationId}`, { actor: "bob", body: { action: "accept" } });
  assert.equal(accepted.status, 200); assert.equal(accepted.body.status, "accepted");
  assert.deepEqual((await request("GET", "/friends")).body.items, [{ id: ids.bob, name: "Bob" }]);
  assert.equal((await request("GET", "/friend-requests")).body.sent.length, 0);
});

test("refus et annulation ne sont possibles que par leurs acteurs autorisés", async () => {
  relations.push(friendship("alice", "bob", "pending"));
  assert.equal((await request("PATCH", `/friend-requests/${relationId}`, { actor: "bob", body: { action: "cancel" } })).status, 404);
  assert.equal((await request("PATCH", `/friend-requests/${relationId}`, { body: { action: "decline" } })).status, 404);
  assert.equal((await request("PATCH", `/friend-requests/${relationId}`, { actor: "bob", body: { action: "decline" } })).body.status, "declined");
  assert.equal(relations.length, 0);
  relations.push(friendship("alice", "bob", "pending"));
  assert.equal((await request("PATCH", `/friend-requests/${relationId}`, { body: { action: "cancel" } })).body.status, "cancelled");
  assert.equal(relations.length, 0);
});

test("partage propriétaire vers amis acceptés, écoute et téléchargement autorisés", async () => {
  relations.push(friendship());
  const shared = await request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [ids.bob] } });
  assert.equal(shared.status, 200); assert.equal(shared.body.items[0].id, ids.bob); assert.equal(shared.body.items[0].name, "Bob");
  for (const action of ["audio", "download"]) assert.equal((await request("GET", `/tracks/${trackIds.private}/${action}`, { actor: "bob" })).status, 200);
  const received = await request("GET", "/tracks/shared", { actor: "bob" });
  assert.deepEqual(received.body.items.map((track) => track.id), [trackIds.private]);
  assert.ok(!JSON.stringify(received.body).includes("sharedWith"));
  assert.equal((await request("GET", `/tracks/${trackIds.private}/shares`, { actor: "bob" })).status, 404);
});

test("un partage public explicite apparaît dans les reçus et l'activité avec sa propre date", async () => {
  relations.push(friendship());
  const unsharedPublic = makeTrack("100000000000000000000005", ids.alice, "public");
  tracks.push(unsharedPublic);
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 0);
  const shared = await request("PUT", `/tracks/${trackIds.public}/shares`, { body: { userIds: [ids.bob] } });
  assert.equal(shared.status, 200);
  assert.deepEqual(shared.body.items.map(({ id, name }) => ({ id, name })), [{ id: ids.bob, name: "Bob" }]);
  assert.equal(String(tracks[1].sharedWith[0].friendshipId), relationId);
  const sharedAt = shared.body.items[0].sharedAt;
  assert.ok(sharedAt);
  assert.notEqual(sharedAt, tracks[1].publishedAt.toISOString());
  assert.deepEqual((await request("GET", `/tracks/${trackIds.public}/shares`)).body, shared.body);
  assert.deepEqual((await request("PUT", `/tracks/${trackIds.public}/shares`, { body: { userIds: [ids.bob] } })).body, shared.body);

  const received = await request("GET", "/tracks/shared?search=accord", { actor: "bob" });
  assert.equal(received.status, 200);
  assert.deepEqual(received.body.items.map((track) => track.id), [trackIds.public]);
  assert.equal(received.body.items[0].visibility, "public");
  assert.ok(!JSON.stringify(received.body).includes("sharedWith"));
  assert.equal((await request("GET", "/tracks/shared", { actor: "charlie" })).body.total, 0);
  const activity = await request("GET", "/activity", { actor: "bob" });
  const events = activity.body.items.filter((item) => item.track?.id === trackIds.public);
  assert.deepEqual(events.map((item) => item.type), ["shared", "published"]);
  assert.equal(events[0].createdAt, sharedAt);
  assert.equal(events[1].createdAt, tracks[1].publishedAt.toISOString());
  assert.ok(!activity.body.items.some((item) => item.type === "shared" && item.track?.id === unsharedPublic._id));
  assert.ok(!JSON.stringify(activity.body).includes("sharedWith"));

  await request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [ids.bob] } });
  assert.deepEqual(new Set((await request("GET", "/tracks/shared", { actor: "bob" })).body.items.map((track) => track.id)), new Set([trackIds.private, trackIds.public]));
});

test("les grants ne peuvent être accordés à un non-ami, dupliqués ou modifiés par le destinataire", async () => {
  relations.push(friendship());
  for (const trackId of [trackIds.private, trackIds.public]) {
    assert.equal((await request("PUT", `/tracks/${trackId}/shares`, { body: { userIds: [ids.charlie] } })).status, 400);
    assert.equal((await request("PUT", `/tracks/${trackId}/shares`, { body: { userIds: [ids.bob, ids.bob] } })).status, 400);
    assert.equal((await request("PUT", `/tracks/${trackId}/shares`, { actor: "bob", body: { userIds: [] } })).status, 404);
    assert.equal((await request("GET", `/tracks/${trackId}/shares`, { actor: "bob" })).status, 404);
  }
});

test("révocation d'un partage refuse immédiatement les nouvelles requêtes et masque le fil", async () => {
  relations.push(friendship());
  await request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [ids.bob] } });
  assert.equal((await request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [] } })).status, 200);
  for (const action of ["audio", "download"]) assert.equal((await request("GET", `/tracks/${trackIds.private}/${action}`, { actor: "bob" })).status, 404);
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 0);
  assert.ok(!(await request("GET", "/activity", { actor: "bob" })).body.items.some((item) => item.type === "shared"));
});

test("révoquer un partage public retire les reçus et l'activité shared en conservant la publication et l'audio anonyme", async () => {
  relations.push(friendship());
  await request("PUT", `/tracks/${trackIds.public}/shares`, { body: { userIds: [ids.bob] } });
  const response = await request("PUT", `/tracks/${trackIds.public}/shares`, { body: { userIds: [] } });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items, []);
  assert.equal(tracks[1].visibility, "public");
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 0);
  const activity = (await request("GET", "/activity", { actor: "bob" })).body.items;
  assert.ok(!activity.some((item) => item.type === "shared"));
  assert.ok(activity.some((item) => item.type === "published" && item.track.id === trackIds.public));
  for (const action of ["audio", "download"]) {
    assert.equal((await request("GET", `/tracks/${trackIds.public}/${action}`, { actor: null })).status, 200);
  }
});

test("rendre privé un morceau public partagé efface ses grants et retire les accès de l'ancien destinataire", async () => {
  relations.push(friendship());
  await request("PUT", `/tracks/${trackIds.public}/shares`, { body: { userIds: [ids.bob] } });
  const response = await request("PATCH", `/tracks/${trackIds.public}/visibility`, { body: { visibility: "private" } });
  assert.equal(response.status, 200);
  assert.equal(response.body.visibility, "private");
  assert.deepEqual(tracks[1].sharedWith, []);
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 0);
  assert.ok(!(await request("GET", "/activity", { actor: "bob" })).body.items.some((item) => item.track?.id === trackIds.public));
  for (const actor of [null, "bob"]) {
    for (const action of ["audio", "download"]) assert.equal((await request("GET", `/tracks/${trackIds.public}/${action}`, { actor })).status, 404);
  }
});

test("suppression d'ami révoque les partages dans les deux sens et les futurs accès", async () => {
  relations.push(friendship());
  tracks[0].sharedWith = [{ userId: ids.bob, friendshipId: relationId, sharedAt: new Date() }];
  tracks[1].sharedWith = [{ userId: ids.bob, friendshipId: relationId, sharedAt: new Date() }];
  tracks[3].sharedWith = [{ userId: ids.alice, friendshipId: relationId, sharedAt: new Date() }];
  assert.equal((await request("DELETE", `/friends/${ids.bob}`)).status, 204);
  assert.deepEqual(tracks[0].sharedWith, []); assert.deepEqual(tracks[1].sharedWith, []); assert.deepEqual(tracks[3].sharedWith, []);
  assert.equal((await request("GET", `/tracks/${trackIds.private}/audio`, { actor: "bob" })).status, 404);
  assert.equal((await request("GET", `/tracks/${trackIds.otherPrivate}/download`)).status, 404);
  assert.equal((await request("GET", "/friends")).body.items.length, 0);
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 0);
  assert.equal((await request("GET", "/activity", { actor: "bob" })).body.total, 0);
  for (const action of ["audio", "download"]) assert.equal((await request("GET", `/tracks/${trackIds.public}/${action}`, { actor: null })).status, 200);
});

test("un ancien grant sans amitié actuelle ne permet jamais lecture, recherche ou activité", async () => {
  tracks[0].sharedWith = [{ userId: ids.bob, friendshipId: relationId, sharedAt: new Date() }];
  assert.equal((await request("GET", `/tracks/${trackIds.private}/audio`, { actor: "bob" })).status, 404);
  assert.equal((await request("GET", "/tracks/shared?search=session", { actor: "bob" })).body.total, 0);
  assert.equal((await request("GET", "/activity", { actor: "bob" })).body.total, 0);
});

async function assertShareDeniedEverywhere() {
  for (const action of ["audio", "download"]) assert.equal((await request("GET", `/tracks/${trackIds.private}/${action}`, { actor: "bob" })).status, 404);
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 0);
  assert.ok(!(await request("GET", "/activity", { actor: "bob" })).body.items.some((item) => item.type === "shared"));
  assert.deepEqual((await request("GET", `/tracks/${trackIds.private}/shares`)).body.items, []);
}

test("une amitié recréée ne réactive pas de grants lorsque leur nettoyage a échoué", async () => {
  relations.push(friendship());
  await request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [ids.bob] } });
  tracks[0].sharedWith[0].sharedAt = new Date("2000-01-01T00:00:00Z");
  mock.method(Track, "updateMany", async () => { throw new Error("Nettoyage de grants indisponible"); });
  assert.equal((await request("DELETE", `/friends/${ids.bob}`)).status, 500);
  assert.equal(relations.length, 0);
  assert.equal(tracks[0].sharedWith.length, 1);
  const newRelationId = "200000000000000000000002";
  relations.push({ ...friendship(), _id: newRelationId });
  await assertShareDeniedEverywhere();
  const newShare = await request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [ids.bob] } });
  assert.equal(newShare.status, 200);
  assert.equal(String(tracks[0].sharedWith[0].friendshipId), newRelationId);
  assert.ok(new Date(newShare.body.items[0].sharedAt) > new Date("2000-01-01T00:00:00Z"));
  assert.equal((await request("GET", `/tracks/${trackIds.private}/audio`, { actor: "bob" })).status, 200);
});

test("un ancien partage public ne revient pas après réamitié même si le nettoyage des grants échoue", async () => {
  relations.push(friendship());
  await request("PUT", `/tracks/${trackIds.public}/shares`, { body: { userIds: [ids.bob] } });
  tracks[1].sharedWith[0].sharedAt = new Date("2000-01-01T00:00:00Z");
  mock.method(Track, "updateMany", async () => { throw new Error("Nettoyage de grants indisponible"); });
  assert.equal((await request("DELETE", `/friends/${ids.bob}`)).status, 500);
  assert.equal(relations.length, 0);
  assert.equal(tracks[1].sharedWith.length, 1);
  const newRelationId = "200000000000000000000002";
  relations.push({ ...friendship(), _id: newRelationId });
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 0);
  assert.deepEqual((await request("GET", `/tracks/${trackIds.public}/shares`)).body.items, []);
  const activity = (await request("GET", "/activity", { actor: "bob" })).body.items;
  assert.ok(!activity.some((item) => item.type === "shared"));
  assert.ok(activity.some((item) => item.type === "published" && item.track.id === trackIds.public));
  for (const action of ["audio", "download"]) assert.equal((await request("GET", `/tracks/${trackIds.public}/${action}`, { actor: null })).status, 200);
  const newShare = await request("PUT", `/tracks/${trackIds.public}/shares`, { body: { userIds: [ids.bob] } });
  assert.equal(newShare.status, 200);
  assert.equal(String(tracks[1].sharedWith[0].friendshipId), newRelationId);
  assert.ok(new Date(newShare.body.items[0].sharedAt) > new Date("2000-01-01T00:00:00Z"));
  assert.equal((await request("GET", "/tracks/shared", { actor: "bob" })).body.total, 1);
});

test("un PUT de partage tardif reste lié à l'ancienne amitié après suppression et réamitié", async () => {
  relations.push(friendship());
  let releaseSave;
  let started;
  const enteredSave = new Promise((resolve) => { started = resolve; });
  const pendingSave = new Promise((resolve) => { releaseSave = resolve; });
  tracks[0].save = async function () {
    const delayedGrants = this.sharedWith.map((grant) => ({ ...grant }));
    started();
    await pendingSave;
    this.sharedWith = delayedGrants;
    return this;
  };
  const delayedRequest = request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [ids.bob] } });
  await enteredSave;
  assert.equal((await request("DELETE", `/friends/${ids.bob}`)).status, 204);
  relations.push({ ...friendship(), _id: "200000000000000000000002" });
  releaseSave();
  const response = await delayedRequest;
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items, []);
  assert.equal(String(tracks[0].sharedWith[0].friendshipId), relationId);
  await assertShareDeniedEverywhere();
});

test("userId et friendshipId doivent correspondre dans un même grant et pas deux éléments différents", async () => {
  relations.push(friendship());
  tracks[0].sharedWith = [
    { userId: ids.bob, friendshipId: "200000000000000000000099", sharedAt: new Date() },
    { userId: ids.charlie, friendshipId: relationId, sharedAt: new Date() },
  ];
  await assertShareDeniedEverywhere();
});

test("les anciens grants sans identifiant d'amitié ne deviennent pas autorisés", async () => {
  relations.push(friendship());
  tracks[0].sharedWith = [{ userId: ids.bob, sharedAt: new Date() }];
  await assertShareDeniedEverywhere();
});

test("Mongoose versionne une visibilité même quand la liste de partages était déjà vide", () => {
  for (const visibility of ["public", "private"]) {
    const document = Track.hydrate({
      _id: trackIds.private, ownerId: ids.alice, title: "Test", originalName: "test.mp3", storedName: "internal.mp3", mimeType: "audio/mpeg", size: 10,
      visibility: visibility === "public" ? "private" : "public", sharedWith: [], __v: 4,
    });
    document.visibility = visibility;
    document.sharedWith = [];
    const [condition, update] = document.$__delta();
    assert.equal(condition.__v, 4, "La sauvegarde doit comparer la version lue");
    assert.equal(update.$inc.__v, 1, "Chaque changement doit invalider les anciennes sauvegardes");
  }
});

test("une révocation déjà vide force une écriture versionnée pour invalider un PUT plus ancien", async () => {
  const markModified = mock.fn();
  tracks[0].markModified = markModified;
  const response = await request("PUT", `/tracks/${trackIds.private}/shares`, { body: { userIds: [] } });
  assert.equal(response.status, 200);
  assert.deepEqual(markModified.mock.calls[0].arguments, ["sharedWith"]);
  const document = Track.hydrate({
    _id: trackIds.private, ownerId: ids.alice, title: "Test", originalName: "test.mp3", storedName: "internal.mp3", mimeType: "audio/mpeg", size: 10,
    visibility: "private", artist: "", publishedAt: null, sharedWith: [], __v: 4,
  });
  document.sharedWith = [];
  document.markModified("sharedWith");
  const [condition, update] = document.$__delta();
  assert.equal(condition.__v, 4);
  assert.equal(update.$inc.__v, 1);
  assert.deepEqual(update.$set.sharedWith, []);
});

test("un ancien partage ou changement de visibilité reçoit409 si le morceau a été modifié entre-temps", async () => {
  relations.push(friendship());
  mock.method(Track, "findOne", (filter) => {
    const original = tracks.find((track) => matches(track, filter));
    return query(original ? { ...original, sharedWith: [...original.sharedWith], async save() { throw Object.assign(new Error("Détails de version internes"), { name: "VersionError" }); } } : null);
  });
  for (const [trackId, method, suffix, body] of [[trackIds.private, "PUT", "shares", { userIds: [ids.bob] }], [trackIds.public, "PUT", "shares", { userIds: [ids.bob] }], [trackIds.private, "PATCH", "visibility", { visibility: "public" }]]) {
    const response = await request(method, `/tracks/${trackId}/${suffix}`, { body });
    assert.equal(response.status, 409);
    assert.match(response.body.message, /Actualisez/);
    assert.ok(!response.body.message.includes("internes"));
  }
  assert.equal(tracks[0].visibility, "private");
  assert.deepEqual(tracks[0].sharedWith, []);
  assert.equal(tracks[1].visibility, "public");
  assert.deepEqual(tracks[1].sharedWith, []);
});

test("activité ne montre que publications publiques, partages autorisés et amitiés actuelles", async () => {
  relations.push(friendship());
  tracks[0].sharedWith = [{ userId: ids.bob, friendshipId: relationId, sharedAt: new Date("2026-11-22T10:00:00Z") }];
  const response = await request("GET", "/activity?limit=10", { actor: "bob" });
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.items.map((item) => item.type), ["shared", "published", "friendship"]);
  assert.ok(!JSON.stringify(response.body).includes(trackIds.old));
  assert.ok(!JSON.stringify(response.body).includes("storedName"));
  assert.ok(!JSON.stringify(response.body).includes("sensitive.test"));
  assert.equal((await request("GET", "/activity", { actor: "charlie" })).body.total, 0);
  const page = await request("GET", "/activity?page=2&limit=1", { actor: "bob" });
  assert.equal(page.body.items.length, 1); assert.equal(page.body.total, 3); assert.equal(page.body.pages, 3);
});

test("les nouvelles opérations privées nécessitent une session et valident les identifiants", async () => {
  for (const route of ["/friends", "/friend-requests", "/users/search?q=bo", "/activity", "/tracks/shared", `/tracks/${trackIds.private}/shares`]) assert.equal((await request("GET", route, { actor: null })).status, 401);
  assert.equal((await request("GET", "/friends", { token: "invalid-token" })).status, 401);
  assert.equal((await request("PATCH", "/tracks/wrong/visibility", { body: { visibility: "public" } })).status, 400);
  assert.equal((await request("DELETE", "/friends/wrong")).status, 400);
  assert.equal((await request("POST", "/friend-requests", { body: { userId: { $ne: null } } })).status, 400);
});
