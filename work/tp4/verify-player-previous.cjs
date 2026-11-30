

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const base = new URL(process.env.GPC_QA_URL || 'http://127.0.0.1:4200');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gpc-previous-qa-'));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const requests = [], audioRequests = [], failures = [], browserErrors = [], sockets = [];
const user = { id: '000000000000000000000001', name: 'Compte QA', email: 'qa@example.test', createdAt: '2026-01-01T10:00:00.000Z' };
const tracks = Array.from({ length: 3 }, (_, index) => ({
  id: (0x100 + index).toString(16).padStart(24, '0'), title: `Piste de test ${index + 1}`,
  ownerId: user.id, ownerName: user.name, visibility: 'private', artist: '',
  originalName: `qa-${index + 1}.wav`, mimeType: 'audio/wav', size: 960044,
  createdAt: new Date(Date.UTC(2026, 10, 25 - index, 10)).toISOString(),
}));
const playlists = [
  { id: '300000000000000000000001', name: 'Trois morceaux QA', trackIds: tracks.map((track) => track.id) },
  { id: '300000000000000000000002', name: 'Solo QA', trackIds: [tracks[0].id] },
].map((playlist) => ({ ...playlist, createdAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z' }));
let chrome, sequence = 0, debugSnapshot;
function makeWav() {
  const bytes = 8000 * 60 * 2, wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40);
  return wav;
}
const wav = makeWav();
function pageOf(items, url) {
  const page = Number(url.searchParams.get('page') || 1), limit = Number(url.searchParams.get('limit') || 5);
  return { items: items.slice((page - 1) * limit, page * limit), page, limit, total: items.length, pages: Math.max(1, Math.ceil(items.length / limit)) };
}
async function until(condition, description, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await condition()) return; await pause(60); }
  throw new Error('Délai dépassé : ' + description);
}
async function connect(url) {
  const socket = new WebSocket(url); sockets.push(socket);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  const pending = new Map(), handlers = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const task = pending.get(message.id); if (!task) return;
      pending.delete(message.id); clearTimeout(task.timeout);
      if (message.error) task.reject(new Error(task.method + ': ' + message.error.message)); else task.resolve(message.result || {});
    } else for (const handler of handlers.get(message.method) || []) Promise.resolve(handler(message.params || {})).catch((error) => failures.push(error.message));
  });
  socket.addEventListener('close', () => { for (const task of pending.values()) { clearTimeout(task.timeout); task.reject(new Error('Chrome fermé.')); } pending.clear(); });
  return {
    on(method, handler) { if (!handlers.has(method)) handlers.set(method, []); handlers.get(method).push(handler); },
    send(method, params = {}) { const id = ++sequence; return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { pending.delete(id); reject(new Error('Commande Chrome expirée : ' + method)); }, 15000);
      pending.set(id, { resolve, reject, timeout, method }); socket.send(JSON.stringify({ id, method, params }));
    }); },
  };
}
async function main() {
  assert.equal((await fetch(new URL('/login', base))).status, 200);
  chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--disable-extensions', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  chrome.on('error', (error) => failures.push(error.message));
  const portFile = path.join(profile, 'DevToolsActivePort');
  await until(() => fs.existsSync(portFile), 'démarrage Chrome');
  const port = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }); assert.ok(target.ok);
  const cdp = await connect((await target.json()).webSocketDebuggerUrl);
  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const frames = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const waitFor = (expression, description) => until(() => evaluate(expression), description);
  const click = async (selector) => {
    const point = await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)});
      if (!element || !element.getClientRects().length || element.disabled) throw new Error('Action absente, masquée ou désactivée : ' + ${JSON.stringify(selector)});
      element.scrollIntoView({ block: 'center' }); const box = element.getBoundingClientRect();
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      if (!element.contains(document.elementFromPoint(point.x, point.y))) throw new Error('Cible occultée : ' + ${JSON.stringify(selector)});
      return point;
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }); await frames();
  };
  const input = async (selector, value) => {
    await evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, ${JSON.stringify(value)}); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('blur', { bubbles: true })); })()`); await frames();
  };
  debugSnapshot = async () => console.error(JSON.stringify({ state: await evaluate('({ path: location.pathname, text: document.body.innerText })'), requests, audioRequests, failures, browserErrors }, null, 2));
  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => browserErrors.push(exceptionDetails.exception?.description || exceptionDetails.text));
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => { if (type === 'error') browserErrors.push(args.map((value) => value.value ?? value.description ?? '').join(' ')); });
  cdp.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') browserErrors.push(entry.text); });
  cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const url = new URL(request.url), method = request.method;
    const entry = { method, path: url.pathname, status: null, authorization: Object.keys(request.headers).some((name) => name.toLowerCase() === 'authorization') }; requests.push(entry);
    const reply = async (status, body, type = 'application/json; charset=utf-8') => {
      entry.status = status;
      await cdp.send('Fetch.fulfillRequest', { requestId, responseCode: status,
        responseHeaders: [{ name: 'Content-Type', value: type }, { name: 'Cache-Control', value: 'no-store' }],
        body: (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))).toString('base64') });
    };
    try {
      if (url.pathname === '/api/auth/login' && method === 'POST') return await reply(200, { token: 'qa-local-session', user });
      if (url.pathname === '/api/users/me' && method === 'GET') return await reply(200, user);
      if (url.pathname === '/api/tracks' && method === 'GET') return await reply(200, pageOf(tracks, url));
      if (['/api/tracks/public', '/api/tracks/shared', '/api/activity'].includes(url.pathname) && method === 'GET') return await reply(200, pageOf([], url));
      if (url.pathname === '/api/tracks/queue' && method === 'GET') return await reply(200, { items: tracks });
      const audio = url.pathname.match(/^\/api\/tracks\/([a-f\d]{24})\/audio$/i);
      if (audio && method === 'GET') { assert.ok(tracks.some((track) => track.id === audio[1])); audioRequests.push(audio[1]); return await reply(200, wav, 'audio/wav'); }
      if (url.pathname === '/api/playlists' && method === 'GET') return await reply(200, { items: playlists });
      const detail = playlists.find((playlist) => url.pathname === '/api/playlists/' + playlist.id);
      if (detail && method === 'GET') return await reply(200, { ...detail, tracks: detail.trackIds.map((id) => tracks.find((track) => track.id === id)) });
      failures.push(`Route QA inattendue : ${method} ${url.pathname}`); return await reply(500, { message: 'Route QA non prévue' });
    } catch (error) { failures.push(error.message); await reply(500, { message: 'Erreur du scénario de test' }); }
  });
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable'); await cdp.send('Log.enable');
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  const previous = '.global-player [aria-label="Morceau précédent"]';
  const next = '.global-player [aria-label="Morceau suivant"]';
  const shuffle = '.global-player .shuffle-button';
  const progress = '.global-player [aria-label="Position dans le morceau"]';
  const disabled = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.disabled`);
  const settled = () => waitFor('Boolean(document.querySelector(".global-player")) && !document.querySelector(".player-loading")', 'audio chargé');
  const title = () => evaluate('document.querySelector(".player-track-copy strong")?.textContent');
  const expectTrack = async (index) => { await settled(); await waitFor(`document.querySelector('.player-track-copy strong')?.textContent === ${JSON.stringify(tracks[index].title)}`, 'titre ' + index); assert.equal(audioRequests.at(-1), tracks[index].id); };
  const change = async (selector) => { const count = audioRequests.length; await click(selector); await until(() => audioRequests.length === count + 1, 'nouvel audio après ' + selector); await settled(); };
  const stop = async () => { await click('.global-player .close-player'); await waitFor('!document.querySelector(".global-player")', 'lecteur fermé'); };
  const navigate = async (route, heading) => { await click(`#app-navigation a[href="${route}"]`); await waitFor(`location.pathname === ${JSON.stringify(route)} && document.querySelector('main h1')?.textContent.includes(${JSON.stringify(heading)}) && !document.querySelector('[aria-busy=true]')`, 'navigation ' + route); };
  const seek = async () => { await waitFor(`Number(document.querySelector(${JSON.stringify(progress)})?.max) > 10`, 'durée native disponible'); await input(progress, '8'); await waitFor(`Number(document.querySelector(${JSON.stringify(progress)})?.value) >= 8`, 'position à huit secondes'); };
  const checkContext = async (selector, shuffleBeforeSelection, label) => {
    await change(selector(2)); await expectTrack(2);
    assert.equal(await disabled(next), true, label + ' : fin normale bornée');
    assert.equal(await disabled(previous), false, label + ' : précédent dès première sélection');
    await change(previous); await expectTrack(1);
    await seek(); await change(previous); await expectTrack(0);
    await seek(); const beforeBoundary = audioRequests.length;
    await click(previous); await settled();
    assert.equal(audioRequests.length, beforeBoundary, label + ' : premier titre sans reboucler');
    assert.equal(await title(), tracks[0].title);
    await stop();

    await click(shuffleBeforeSelection); await change(selector(1)); await expectTrack(1);
    assert.equal(await disabled(previous), false, label + ' : précédent aléatoire disponible sans historique');
    await change(previous); const initialPrevious = await title();
    assert.ok(tracks.some((track) => track.title === initialPrevious) && initialPrevious !== tracks[1].title);
    await change(next); await expectTrack(1);
    await change(selector(1)); await expectTrack(1);
    const history = [await title()];
    for (let index = 0; index < 3; index++) { await change(next); history.push(await title()); }
    assert.equal(await disabled(next), false, label + ' : suivant toujours disponible au nouveau cycle');
    await seek(); await change(previous);
    assert.equal(await title(), history[2], label + ' : précédent réel à travers un changement de cycle');
    await click(shuffle); await settled();
    await stop();
    console.log(label + ' : précédent initial, après huit secondes, aléatoire et raccord de cycle : OK');
  };
  await cdp.send('Page.navigate', { url: new URL('/login', base).href });
  await waitFor('Boolean(document.querySelector("#login-email"))', 'connexion');
  await input('#login-email', user.email); await input('#login-password', 'OnlyForLocalQA123'); await click('form button[type="submit"]');
  await waitFor('location.pathname === "/home" && !document.querySelector("[aria-busy=true]")', 'accueil');
  await navigate('/tracks', 'Ma bibliothèque');
  await checkContext((index) => `.track-list > li:nth-child(${index + 1}) .play-button`, '.library-tools .shuffle-button', 'Bibliothèque');
  await navigate('/playlists', 'Mes playlists');
  await checkContext((index) => `.playlist-track:nth-child(${index + 1}) .track-play`, '.playlist-toolbar .shuffle-button', 'Playlist');
  await click('.playlist-list li:last-child .playlist-choice');
  await waitFor('document.querySelector(".playlist-heading h2")?.textContent === "Solo QA" && document.querySelectorAll(".playlist-track").length === 1', 'playlist solo');
  await click('.playlist-toolbar .shuffle-button'); await change('.playlist-track .track-play'); await expectTrack(0);
  assert.equal(await disabled(next), true, 'Solo : aucun autre titre suivant');
  await seek(); const soloCount = audioRequests.length;
  if (!await disabled(previous)) await click(previous);
  await settled(); assert.equal(audioRequests.length, soloCount, 'Solo : aucun rechargement d’un faux précédent');
  assert.equal(await title(), tracks[0].title); await stop();
  assert.deepEqual(failures, []); assert.deepEqual(browserErrors, []);
  assert.ok(requests.every((request) => request.status === 200));
  assert.ok(requests.filter((request) => request.path !== '/api/auth/login' && request.path !== '/api/tracks/public').every((request) => request.authorization));
  console.log(JSON.stringify({ result: 'passed', checks: ['précédent dès première sélection', 'précédent après plus de trois secondes', 'premier titre normal borné', 'aléatoire initial avec retour Suivant', 'historique précédent au raccord de cycle', 'suivant aléatoire conservé', 'bibliothèque et playlists', 'solo sans faux précédent'], audioRequests, networkRequests: requests.length, consoleErrors: browserErrors, api: 'Toutes les API sont simulées en mémoire ; aucun backend ni Atlas contacté.' }, null, 2));
}
const watchdog = setTimeout(() => { if (chrome) chrome.kill(); }, 120000); watchdog.unref();
main().catch(async (error) => { console.error(error.stack || error.message); if (debugSnapshot) await debugSnapshot().catch(console.error); process.exitCode = 1; }).finally(() => {
  clearTimeout(watchdog); for (const socket of sockets) socket.close(); if (chrome) chrome.kill();
});
