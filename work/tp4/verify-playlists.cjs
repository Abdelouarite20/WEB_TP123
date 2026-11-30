

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const base = new URL(process.env.GPC_QA_URL || 'http://127.0.0.1:4200');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Serveur Angular local requis.');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gpc-playlists-qa-'));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const requests = [];
const audioRequests = [];
const failures = [];
const browserErrors = [];
const sockets = [];
const playlists = new Map();
let chrome;
let sequence = 0;
let debugSnapshot;
let audioSeconds = 0.8;
let user = { id: '000000000000000000000001', name: 'Compte QA', email: 'qa@example.test', createdAt: '2026-01-01T00:00:00.000Z' };
const tracks = Array.from({ length: 7 }, (_, index) => ({
  id: (0x100 + index).toString(16).padStart(24, '0'),
  title: `Piste de test ${index + 1}`, originalName: `qa-${index + 1}.wav`, mimeType: 'audio/wav',
  size: 12844, createdAt: new Date(Date.UTC(2026, 10, 20 - index, 10)).toISOString(),
}));

function makeWav(seconds) {
  const sampleBytes = Math.round(8000 * seconds) * 2;
  const wav = Buffer.alloc(44 + sampleBytes);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(sampleBytes, 40);
  return wav;
}
fs.writeFileSync(path.join(temporaryDirectory, 'qa-silence.wav'), makeWav(0.8));

async function until(condition, description, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await pause(80);
  }
  throw new Error(`Délai dépassé : ${description}`);
}

async function connect(url) {
  const socket = new WebSocket(url);
  sockets.push(socket);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  const pending = new Map();
  const handlers = new Map();
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const task = pending.get(message.id);
      if (!task) return;
      pending.delete(message.id); clearTimeout(task.timeout);
      if (message.error) task.reject(new Error(`${task.method}: ${message.error.message}`));
      else task.resolve(message.result || {});
    } else {
      for (const handler of handlers.get(message.method) || []) {
        Promise.resolve(handler(message.params || {})).catch((error) => failures.push(error.message));
      }
    }
  });
  socket.addEventListener('close', () => {
    for (const task of pending.values()) { clearTimeout(task.timeout); task.reject(new Error('Connexion Chrome fermée.')); }
    pending.clear();
  });
  return {
    on(method, handler) { if (!handlers.has(method)) handlers.set(method, []); handlers.get(method).push(handler); },
    send(method, params = {}) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Commande Chrome expirée : ${method}`)); }, 15000);
        pending.set(id, { resolve, reject, timeout, method });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

async function main() {
  assert.ok(fs.existsSync(chromePath), 'Chrome est absent du chemin attendu.');
  const readiness = await fetch(new URL('/register', base));
  assert.equal(readiness.status, 200, 'Angular doit répondre sur le port local avant le contrôle.');
  chrome = spawn(chromePath, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${temporaryDirectory}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  chrome.on('error', (error) => failures.push(error.message));
  const portFile = path.join(temporaryDirectory, 'DevToolsActivePort');
  await until(() => fs.existsSync(portFile), 'démarrage Chrome');
  const port = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
  const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' });
  assert.ok(response.ok, 'Création de la page CDP impossible.');
  const cdp = await connect((await response.json()).webSocketDebuggerUrl);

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
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    await frames();
  };
  const input = async (selector, value) => {
    await evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('Champ absent');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, ${JSON.stringify(value)});
      element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('blur', { bubbles: true }));
    })()`);
    await frames();
  };
  const screenshot = async (name) => {
    await evaluate('scrollTo(0, 0)'); await frames();
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    fs.writeFileSync(path.join(__dirname, name), Buffer.from(data, 'base64'));
  };
  debugSnapshot = async () => {
    const state = await evaluate('({ path: location.pathname, text: document.body.innerText, ended: window.__qaEnded, media: window.__qaMedia?.map(audio => ({ paused: audio.paused, ended: audio.ended, duration: audio.duration, time: audio.currentTime })) })');
    console.error(JSON.stringify({ state, requests, audioRequests, failures, browserErrors }, null, 2));
    await screenshot('gpc-playlists-qa-failure.png');
  };
  const fulfill = (id, status, body, contentType = 'application/json; charset=utf-8') => {
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    return cdp.send('Fetch.fulfillRequest', { requestId: id, responseCode: status,
      responseHeaders: [{ name: 'Content-Type', value: contentType }, { name: 'Cache-Control', value: 'no-store' }], body: bytes.toString('base64') });
  };

  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => browserErrors.push(exceptionDetails.exception?.description || exceptionDetails.text));
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => { if (type === 'error') browserErrors.push(args.map((argument) => argument.value ?? argument.description ?? '').join(' ')); });
  cdp.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') browserErrors.push(entry.text); });
  cdp.on('Page.javascriptDialogOpening', () => cdp.send('Page.handleJavaScriptDialog', { accept: true }));
  cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const url = new URL(request.url);
    const method = request.method;
    const entry = { method, path: url.pathname, query: url.search, status: null,
      authorization: Object.keys(request.headers).some((name) => name.toLowerCase() === 'authorization') };
    requests.push(entry);
    const reply = async (status, body, type) => { entry.status = status; await fulfill(requestId, status, body, type); };
    try {
      if (url.pathname === '/api/auth/register' && method === 'POST') {
        const body = JSON.parse(request.postData || '{}');
        assert.equal(body.email, user.email); assert.equal(body.name, user.name);
        return await reply(201, { token: 'qa-local-session', user });
      }
      if (url.pathname === '/api/auth/login' && method === 'POST') return await reply(200, { token: 'qa-local-session', user });
      if (url.pathname === '/api/users/me' && method === 'GET') return await reply(200, user);
      if (url.pathname === '/api/tracks/queue' && method === 'GET') return await reply(200, { items: tracks });
      if (url.pathname === '/api/tracks' && method === 'GET') {
        const page = Number(url.searchParams.get('page') || 1), limit = Number(url.searchParams.get('limit') || 5);
        return await reply(200, { items: tracks.slice((page - 1) * limit, page * limit), page, limit, total: tracks.length, pages: Math.ceil(tracks.length / limit) });
      }
      const audioMatch = url.pathname.match(/^\/api\/tracks\/([a-f\d]{24})\/audio$/i);
      if (audioMatch && method === 'GET') {
        assert.ok(tracks.some((track) => track.id === audioMatch[1]));
        audioRequests.push(audioMatch[1]);
        return await reply(200, makeWav(audioSeconds), 'audio/wav');
      }
      if (url.pathname === '/api/playlists' && method === 'GET') return await reply(200, { items: [...playlists.values()] });
      if (url.pathname === '/api/playlists' && method === 'POST') {
        const body = JSON.parse(request.postData || '{}');
        assert.equal(typeof body.name, 'string');
        const playlist = { id: '300000000000000000000001', name: body.name, trackIds: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
        playlists.set(playlist.id, playlist); return await reply(201, playlist);
      }
      const playlistMatch = url.pathname.match(/^\/api\/playlists\/([a-f\d]{24})$/i);
      if (playlistMatch) {
        const playlist = playlists.get(playlistMatch[1]);
        assert.ok(playlist, 'Playlist QA inconnue');
        if (method === 'GET') return await reply(200, { ...playlist, tracks: playlist.trackIds.map((id) => tracks.find((track) => track.id === id)).filter(Boolean) });
        if (method === 'PATCH') {
          const body = JSON.parse(request.postData || '{}');
          if (body.trackIds) {
            assert.equal(new Set(body.trackIds).size, body.trackIds.length);
            assert.ok(body.trackIds.every((id) => tracks.some((track) => track.id === id)));
          }
          const updated = { ...playlist, ...body, updatedAt: new Date().toISOString() };
          playlists.set(updated.id, updated); return await reply(200, updated);
        }
        if (method === 'DELETE') { playlists.delete(playlist.id); return await reply(204, Buffer.alloc(0)); }
      }
      failures.push(`Route API inattendue : ${method} ${url.pathname}`);
      await reply(500, { message: 'Route QA non prévue' });
    } catch (error) {
      failures.push(error.message); await reply(500, { message: 'Erreur du scénario QA local' });
    }
  });
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable'); await cdp.send('Log.enable');
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
   
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    (() => { const NativeAudio = window.Audio; window.__qaMedia = []; window.__qaEnded = 0;
      window.Audio = function(...args) { const audio = new NativeAudio(...args); window.__qaMedia.push(audio); audio.addEventListener('ended', () => window.__qaEnded++); return audio; };
      window.Audio.prototype = NativeAudio.prototype;
    })();` });

  const viewport = async (width, height, mobile = false) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile }); await frames();
  };
  const overflow = async (label) => {
    const size = await evaluate('({ viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth })');
    assert.ok(size.document <= size.viewport + 1 && size.body <= size.viewport + 1, `${label} : ${JSON.stringify(size)}`);
  };
  const navigate = async (route, heading) => {
    const menuVisible = await evaluate('Boolean(document.querySelector(".menu-toggle")?.getClientRects().length)');
    if (menuVisible) {
      if (await evaluate('document.querySelector(".menu-toggle").getAttribute("aria-expanded") !== "true"')) await click('.menu-toggle');
      await waitFor('document.querySelector(".menu-toggle").getAttribute("aria-expanded") === "true"', 'ouverture du menu');
    }
    await click(`#app-navigation a[href="${route}"]`);
    await waitFor(`location.pathname === ${JSON.stringify(route)} && document.querySelector('main h1')?.textContent.includes(${JSON.stringify(heading)})`, `navigation ${route}`);
    await waitFor('!document.querySelector("[aria-busy=true]")', `fin de chargement ${route}`);
    assert.equal(await evaluate(`document.querySelector('#app-navigation a[href="${route}"]').getAttribute('aria-current')`), 'page');
  };
  const stop = async () => { if (await evaluate('Boolean(document.querySelector(".global-player"))')) await click('.close-player'); };
  const playerTitle = () => evaluate('document.querySelector(".player-track-copy strong")?.textContent.trim()');
  const endedCount = () => evaluate('window.__qaEnded');
  const waitForCycle = async (start, ended, expectedIds, label) => {
    await until(() => audioRequests.length >= start + expectedIds.length, `${label} : chargement de chaque titre`);
    await until(async () => (await endedCount()) >= ended + expectedIds.length, `${label} : ended natif de chaque WAV`);
    assert.equal(audioRequests.length, start + expectedIds.length, `${label} : aucune répétition après fin de file`);
    return audioRequests.slice(start);
  };

  await viewport(1440, 1100);
  await cdp.send('Page.navigate', { url: new URL('/register', base).href });
  await waitFor('Boolean(document.querySelector("#register-name"))', 'inscription');
  await input('#register-name', user.name); await input('#register-email', user.email); await input('#register-password', 'OnlyForLocalQA123');
  await click('form button[type="submit"]');
  await waitFor('location.pathname === "/home" && document.body.textContent.includes("Bonjour, Compte QA.")', 'inscription puis accueil');
  assert.equal(requests.filter((request) => request.path === '/api/auth/register' && request.status === 201).length, 1);
  console.log('Inscription puis accueil : OK');

  await navigate('/playlists', 'Mes playlists');
  await click('.create-playlist-button'); await waitFor('Boolean(document.querySelector("#playlist-name"))', 'formulaire playlist');
  await input('#playlist-name', 'Playlist QA'); await click('#create-playlist-form button[type="submit"]');
  await waitFor('Boolean(document.querySelector(".add-tracks-button"))', 'playlist créée');
  await click('.add-tracks-button'); await waitFor('document.querySelectorAll(".track-checkbox input").length === 7', 'bibliothèque complète pour ajout');
  for (let index = 1; index <= 3; index++) await click(`.track-choices li:nth-child(${index}) input[type="checkbox"]`);
  await click('.confirm-add-tracks'); await waitFor('document.querySelectorAll(".playlist-track").length === 3 && !document.querySelector("#add-playlist-tracks")', 'trois morceaux ajoutés');
  await click('.playlist-track:first-child .order-actions button:last-child');
  await waitFor('document.querySelector(".playlist-track .track-copy strong")?.textContent === "Piste de test 2"', 'ordre personnalisé');
  await click('.edit-actions button:first-child'); await waitFor('Boolean(document.querySelector("#rename-playlist"))', 'renommage');
  await input('#rename-playlist', 'Playlist QA ordonnée'); await click('.rename-form button[type="submit"]');
  await waitFor('document.querySelector(".playlist-heading h2")?.textContent === "Playlist QA ordonnée" && !document.querySelector(".rename-form")', 'nom enregistré');
  const expected = [tracks[1].id, tracks[0].id, tracks[2].id];
  assert.deepEqual([...playlists.values()][0].trackIds, expected);
  const detailReads = requests.filter((request) => request.method === 'GET' && /^\/api\/playlists\//.test(request.path)).length;
  await cdp.send('Page.reload');
  await until(() => requests.filter((request) => request.method === 'GET' && /^\/api\/playlists\//.test(request.path)).length > detailReads, 'nouvelle lecture serveur après rechargement');
  await waitFor('document.querySelector(".playlist-heading h2")?.textContent === "Playlist QA ordonnée" && document.querySelectorAll(".playlist-track").length === 3', 'playlist relue après rechargement');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".playlist-track .track-copy strong")].map(element => element.textContent)'), ['Piste de test 2', 'Piste de test 1', 'Piste de test 3']);
  console.log('Création, ajout, ordre, renommage et rechargement : OK');

  let start = audioRequests.length, ended = await endedCount();
  await click('.play-playlist-button');
  const normalOrder = await waitForCycle(start, ended, expected, 'lecture normale playlist');
  assert.deepEqual(normalOrder, expected);
  assert.equal(await playerTitle(), 'Piste de test 3');
  await stop();
  await click('.playlist-toolbar .shuffle-button');
  await waitFor('document.querySelector(".playlist-toolbar .shuffle-button").getAttribute("aria-pressed") === "true"', 'mode aléatoire');
  start = audioRequests.length; ended = await endedCount();
  await click('.play-playlist-button');
  const randomOrder = await waitForCycle(start, ended, expected, 'lecture aléatoire playlist');
  assert.equal(new Set(randomOrder).size, expected.length);
  assert.deepEqual([...randomOrder].sort(), [...expected].sort());
  await stop(); await click('.playlist-toolbar .shuffle-button');
  await waitFor('document.querySelector(".playlist-toolbar .shuffle-button").getAttribute("aria-pressed") === "false"', 'retour ordre normal');
  console.log('Enchaînement natif et aléatoire sans doublons : OK');

  audioSeconds = 30;
  await click('.play-playlist-button');
  await waitFor('document.querySelector(".play-toggle")?.getAttribute("aria-label") === "Mettre en pause"', 'lecture avant navigation');
  const beforeNavigation = audioRequests.length;
  const currentTitle = await playerTitle();
  await click('.play-toggle'); await waitFor('window.__qaMedia.at(-1).paused', 'pause');
  await click('.play-toggle'); await waitFor('!window.__qaMedia.at(-1).paused', 'reprise');
  await navigate('/home', 'Bonjour');
  assert.equal(await playerTitle(), currentTitle);
  assert.equal(audioRequests.length, beforeNavigation, 'La navigation ne doit pas redemander le morceau.');
  assert.equal(await evaluate('window.__qaMedia.at(-1).paused'), false);
  await stop(); audioSeconds = 0.8;
  await navigate('/tracks', 'Ma bibliothèque');
  await waitFor('document.querySelectorAll(".track-row").length === 5', 'première page de cinq titres');
  start = audioRequests.length; ended = await endedCount();
  await click('.track-list li:last-child .play-button');
  const libraryOrder = await waitForCycle(start, ended, tracks.slice(4).map((track) => track.id), 'enchaînement au-delà de page 1');
  assert.deepEqual(libraryOrder, tracks.slice(4).map((track) => track.id));
  assert.ok(requests.some((request) => request.path === '/api/tracks/queue'));
  await stop();
  console.log('Lecture continue en navigation et au-delà de la pagination : OK');

  await navigate('/playlists', 'Mes playlists'); audioSeconds = 20;
  await click('.play-playlist-button'); await waitFor('document.querySelector(".play-toggle")?.getAttribute("aria-label") === "Mettre en pause"', 'lecteur affiché pour captures');
  await click('.play-toggle'); await waitFor('window.__qaMedia.at(-1).paused', 'pause des captures');
  await overflow('Playlists desktop'); await screenshot('gpc-playlists-desktop.png');
  for (const [width, height] of [[390, 844], [320, 800]]) {
    await viewport(width, height, true); await overflow(`Playlists et lecteur ${width}px`);
    if (width === 390) await screenshot('gpc-playlists-mobile.png');
    await navigate('/home', 'Bonjour'); await overflow(`Accueil et lecteur ${width}px`);
    await navigate('/tracks', 'Ma bibliothèque'); await overflow(`Bibliothèque et lecteur ${width}px`);
    await navigate('/playlists', 'Mes playlists'); await overflow(`Retour playlists ${width}px`);
  }
  await click('.playlist-track:first-child .remove-track');
  await waitFor('document.querySelectorAll(".playlist-track").length === 2 && !document.querySelector(".global-player")', 'retrait du morceau courant arrête le lecteur');
  await click('.delete-playlist'); await waitFor('document.querySelectorAll(".playlist-choice").length === 0', 'suppression de playlist');
  assert.equal(playlists.size, 0); assert.equal(tracks.length, 7, 'La suppression de playlist doit conserver tous les fichiers.');
  await navigate('/tracks', 'Ma bibliothèque'); await waitFor('document.querySelectorAll(".track-row").length === 5', 'bibliothèque conservée');
  await click('.menu-toggle'); await click('.logout'); await waitFor('location.pathname === "/login" && !localStorage.getItem("gpc_token")', 'déconnexion');
  assert.deepEqual(failures, []); assert.deepEqual(browserErrors, []);
  assert.ok(requests.filter((request) => !request.path.startsWith('/api/auth/')).every((request) => request.authorization), 'JWT requis sur toutes les nouvelles routes.');
  console.log(JSON.stringify({ result: 'passed', checks: ['inscription vers accueil', 'playlists CRUD et ordre', 'relecture après rechargement', 'ended natif normal et aléatoire', 'lecture sans répétition', 'bibliothèque au-delà pagination', 'navigation pendant lecture', 'rendu 1440/390/320px', 'suppression sans perte de morceaux', 'déconnexion'], normalOrder, randomOrder, libraryOrder, requests, consoleErrors: browserErrors,
    screenshots: ['gpc-playlists-desktop.png', 'gpc-playlists-mobile.png'], api: 'Fixtures en mémoire CDP ; aucun backend ou Atlas contacté.' }, null, 2));
}

const watchdog = setTimeout(() => { if (chrome) chrome.kill(); }, 120000);
watchdog.unref();
main().catch(async (error) => {
  console.error(error.stack || error.message);
  if (debugSnapshot) await debugSnapshot().catch(console.error);
  process.exitCode = 1;
}).finally(() => {
  clearTimeout(watchdog);
  for (const socket of sockets) socket.close();
  if (chrome) chrome.kill();
   
});
