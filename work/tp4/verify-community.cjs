

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const base = new URL(process.env.GPC_QA_URL || 'http://127.0.0.1:4200');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Serveur Angular local requis.');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gpc-community-qa-'));
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const requests = [], failures = [], browserErrors = [], sockets = [];
const expectedDeniedUrls = new Set();
let chrome, sequence = 0, debugSnapshot, friendship = null;
const alice = { id: '000000000000000000000001', name: 'Alice de test', email: 'alice-qa@example.test', createdAt: '2026-01-01T10:00:00.000Z', token: 'qa-local-alice' };
const camille = { id: '000000000000000000000002', name: 'Camille de test', email: 'camille-qa@example.test', createdAt: '2026-01-01T10:00:00.000Z', token: 'qa-local-camille' };
const users = [alice, camille];
const privateId = '100000000000000000000001', publishId = '100000000000000000000002';
const tracks = [
  { id: privateId, ownerId: alice.id, title: 'Prise confidentielle de test Alice', visibility: 'private' },
  { id: publishId, ownerId: alice.id, title: 'Prise à publier de test Alice', visibility: 'private' },
  { id: '100000000000000000000003', ownerId: alice.id, title: 'Publication publique de test Alice', visibility: 'public' },
  { id: '100000000000000000000004', ownerId: camille.id, title: 'Publication publique de test Camille', visibility: 'public' },
  { id: '100000000000000000000005', ownerId: camille.id, title: 'Prise confidentielle de test Camille', visibility: 'private' },
].map((track, index) => ({ ...track, artist: '', originalName: `qa-community-${index}.wav`, mimeType: 'audio/wav', size: 80044,
  createdAt: `2026-11-${String(25 - index).padStart(2, '0')}T10:00:00.000Z`, publishedAt: track.visibility === 'public' ? '2026-11-25T10:00:00.000Z' : null, shares: [] }));
const now = () => new Date().toISOString();
const publicUser = (user) => ({ id: user.id, name: user.name });
const accountResponse = (user) => ({ id: user.id, name: user.name, email: user.email, createdAt: user.createdAt });
const publicTrack = ({ shares: _shares, ...track }) => ({ ...track, ownerName: users.find((user) => user.id === track.ownerId)?.name || 'Compte indisponible' });
const areFriends = (first, second) => Boolean(friendship?.status === 'accepted' && [friendship.from.id, friendship.to.id].includes(first) && [friendship.from.id, friendship.to.id].includes(second) && first !== second);
const canRead = (track, user) => track.visibility === 'public' || Boolean(user && (track.ownerId === user.id || areFriends(track.ownerId, user.id) && track.shares.some((share) => share.id === user.id)));

function makeWav(seconds = 5) {
  const bytes = Math.round(8000 * seconds) * 2, wav = Buffer.alloc(44 + bytes);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(bytes, 40);
  return wav;
}
function pageOf(items, url) {
  const term = (url.searchParams.get('search') || '').trim().toLocaleLowerCase('fr');
  const filtered = term ? items.filter((track) => `${track.title} ${track.artist} ${track.originalName}`.toLocaleLowerCase('fr').includes(term)) : items;
  const page = Number(url.searchParams.get('page') || 1), limit = Number(url.searchParams.get('limit') || 10);
  return { items: filtered.slice((page - 1) * limit, page * limit).map(publicTrack), page, limit, total: filtered.length, pages: Math.max(1, Math.ceil(filtered.length / limit)) };
}
function activityFor(user, url) {
  const entries = [];
  if (friendship?.status === 'accepted' && [friendship.from.id, friendship.to.id].includes(user.id)) {
    const other = users.find((candidate) => candidate.id !== user.id);
    entries.push({ id: 'friendship:' + friendship.id, type: 'friendship', actor: publicUser(other), createdAt: friendship.acceptedAt });
    for (const track of tracks.filter((track) => track.ownerId === other.id)) {
      if (track.visibility === 'public') entries.push({ id: 'published:' + track.id, type: 'published', actor: publicUser(other), track: publicTrack(track), createdAt: track.publishedAt });
      else {
        const share = track.shares.find((candidate) => candidate.id === user.id);
        if (share && canRead(track, user)) entries.push({ id: 'shared:' + track.id, type: 'shared', actor: publicUser(other), track: publicTrack(track), createdAt: share.sharedAt });
      }
    }
  }
  entries.sort((first, second) => new Date(second.createdAt) - new Date(first.createdAt));
  const page = Number(url.searchParams.get('page') || 1), limit = Number(url.searchParams.get('limit') || 10);
  return { items: entries.slice((page - 1) * limit, page * limit), page, limit, total: entries.length, pages: Math.max(1, Math.ceil(entries.length / limit)) };
}
async function until(condition, description, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) { if (await condition()) return; await pause(80); }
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
  assert.ok(fs.existsSync(chromePath));
  assert.equal((await fetch(new URL('/discover', base))).status, 200, 'Angular doit répondre avant la QA.');
  chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${temporaryDirectory}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  chrome.on('error', (error) => failures.push(error.message));
  const portFile = path.join(temporaryDirectory, 'DevToolsActivePort');
  await until(() => fs.existsSync(portFile), 'démarrage de Chrome');
  const port = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
  const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }); assert.ok(response.ok);
  const cdp = await connect((await response.json()).webSocketDebuggerUrl);
  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const frames = () => evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const waitFor = (expression, description) => until(() => evaluate(expression), description);
  const click = async (selector) => {
    const point = await evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element || !element.getClientRects().length || element.disabled) throw new Error('Action absente, masquée ou désactivée : ' + ${JSON.stringify(selector)}); element.scrollIntoView({ block: 'center' }); const box = element.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 }); await frames();
  };
  const input = async (selector, value) => {
    await evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('Champ absent'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, ${JSON.stringify(value)}); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('blur', { bubbles: true })); })()`); await frames();
  };
  const screenshot = async (name) => { await evaluate('scrollTo(0, 0)'); await frames(); const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false }); fs.writeFileSync(path.join(__dirname, name), Buffer.from(data, 'base64')); };
  debugSnapshot = async () => {
    console.error(JSON.stringify({ state: await evaluate('({ path: location.pathname, text: document.body.innerText })'), requests, friendship, tracks: tracks.map((track) => ({ id: track.id, visibility: track.visibility, shares: track.shares })), failures, browserErrors }, null, 2));
    await screenshot('gpc-community-qa-failure.png');
  };
  const fulfill = (id, status, body, contentType = 'application/json; charset=utf-8') => cdp.send('Fetch.fulfillRequest', { requestId: id, responseCode: status, responseHeaders: [{ name: 'Content-Type', value: contentType }, { name: 'Cache-Control', value: 'no-store' }], body: (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))).toString('base64') });

  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => browserErrors.push(exceptionDetails.exception?.description || exceptionDetails.text));
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => { if (type === 'error') browserErrors.push(args.map((value) => value.value ?? value.description ?? '').join(' ')); });
  cdp.on('Log.entryAdded', ({ entry }) => {
    if (entry.level !== 'error') return;
    let expected = false; try { expected = expectedDeniedUrls.has(new URL(entry.url).pathname); } catch {   }
    if (!expected) browserErrors.push(entry.text);
  });
  cdp.on('Page.javascriptDialogOpening', () => cdp.send('Page.handleJavaScriptDialog', { accept: true }));
  cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const url = new URL(request.url), method = request.method;
    const raw = Object.entries(request.headers).find(([key]) => key.toLowerCase() === 'authorization')?.[1];
    const user = users.find((candidate) => raw === `Bearer ${candidate.token}`);
    const entry = { method, path: url.pathname, query: url.search, userId: user?.id || null, authorization: Boolean(raw), status: null }; requests.push(entry);
    const reply = async (status, body, type) => { entry.status = status; await fulfill(requestId, status, body, type); };
    const body = request.postData ? JSON.parse(request.postData) : {};
    try {
      if (url.pathname === '/api/auth/login' && method === 'POST') {
        const account = users.find((candidate) => candidate.email === body.email);
        return account ? await reply(200, { token: account.token, user: accountResponse(account) }) : await reply(401, { message: 'Compte de test inconnu' });
      }
      if (url.pathname === '/api/tracks/public' && method === 'GET') return await reply(200, pageOf(tracks.filter((track) => track.visibility === 'public'), url));
      const binary = url.pathname.match(/^\/api\/tracks\/([a-f\d]{24})\/(audio|download)$/i);
      if (binary && method === 'GET') {
        const track = tracks.find((candidate) => candidate.id === binary[1]);
        return track && canRead(track, user) ? await reply(200, makeWav(), 'audio/wav') : await reply(404, { message: 'Piste inconnue' });
      }
      if (!user) return await reply(401, { message: 'Authentification requise' });
      if (url.pathname === '/api/users/me' && method === 'GET') return await reply(200, accountResponse(user));
      if (url.pathname === '/api/tracks' && method === 'GET') return await reply(200, pageOf(tracks.filter((track) => track.ownerId === user.id), url));
      if (url.pathname === '/api/tracks/queue' && method === 'GET') return await reply(200, { items: tracks.filter((track) => track.ownerId === user.id).map(publicTrack) });
      if (url.pathname === '/api/tracks/shared' && method === 'GET') return await reply(200, pageOf(tracks.filter((track) => track.ownerId !== user.id && track.visibility === 'private' && canRead(track, user)), url));
      const visibility = url.pathname.match(/^\/api\/tracks\/([a-f\d]{24})\/visibility$/i);
      if (visibility && method === 'PATCH') {
        const track = tracks.find((candidate) => candidate.id === visibility[1] && candidate.ownerId === user.id);
        if (!track) return await reply(404, { message: 'Piste inconnue' });
        assert.ok(['private', 'public'].includes(body.visibility)); track.visibility = body.visibility;
        track.publishedAt = body.visibility === 'public' ? now() : null; track.shares = [];
        return await reply(200, publicTrack(track));
      }
      const shares = url.pathname.match(/^\/api\/tracks\/([a-f\d]{24})\/shares$/i);
      if (shares) {
        const track = tracks.find((candidate) => candidate.id === shares[1] && candidate.ownerId === user.id);
        if (!track) return await reply(404, { message: 'Piste inconnue' });
        if (method === 'GET') return await reply(200, { items: track.shares });
        if (method === 'PUT') {
          if (track.visibility !== 'private' || !Array.isArray(body.userIds) || body.userIds.some((id) => !areFriends(user.id, id))) return await reply(400, { message: 'Partage réservé aux amis' });
          track.shares = body.userIds.map((id) => ({ ...publicUser(users.find((candidate) => candidate.id === id)), sharedAt: track.shares.find((share) => share.id === id)?.sharedAt || now() }));
          return await reply(200, { items: track.shares });
        }
      }
      if (url.pathname === '/api/friends' && method === 'GET') return await reply(200, { items: users.filter((candidate) => areFriends(user.id, candidate.id)).map(publicUser) });
      if (url.pathname === '/api/friend-requests' && method === 'GET') return await reply(200, { received: friendship?.status === 'pending' && friendship.to.id === user.id ? [friendship] : [], sent: friendship?.status === 'pending' && friendship.from.id === user.id ? [friendship] : [] });
      if (url.pathname === '/api/users/search' && method === 'GET') {
        const term = (url.searchParams.get('q') || '').trim().toLocaleLowerCase('fr');
        const items = users.filter((candidate) => candidate.id !== user.id && candidate.name.toLocaleLowerCase('fr').includes(term)).map((candidate) => ({ ...publicUser(candidate), relationship: areFriends(user.id, candidate.id) ? 'friend' : friendship?.status === 'pending' ? friendship.from.id === user.id ? 'sent' : 'received' : 'none', ...(friendship?.status === 'pending' ? { requestId: friendship.id } : {}) }));
        return await reply(200, { items });
      }
      if (url.pathname === '/api/friend-requests' && method === 'POST') {
        if (friendship) return await reply(409, { message: 'Invitation déjà existante' });
        const recipient = users.find((candidate) => candidate.id === body.userId && candidate.id !== user.id);
        assert.ok(recipient); friendship = { id: '300000000000000000000001', from: publicUser(user), to: publicUser(recipient), status: 'pending', createdAt: now() };
        return await reply(201, friendship);
      }
      if (/^\/api\/friend-requests\/[a-f\d]{24}$/i.test(url.pathname) && method === 'PATCH') {
        if (!friendship || friendship.status !== 'pending') return await reply(404, { message: 'Invitation inconnue' });
        if (body.action === 'accept' && friendship.to.id === user.id) { friendship.status = 'accepted'; friendship.acceptedAt = now(); return await reply(200, { status: 'accepted' }); }
        if (body.action === 'decline' && friendship.to.id === user.id || body.action === 'cancel' && friendship.from.id === user.id) { const status = body.action === 'decline' ? 'declined' : 'cancelled'; friendship = null; return await reply(200, { status }); }
        return await reply(404, { message: 'Invitation inconnue' });
      }
      const removal = url.pathname.match(/^\/api\/friends\/([a-f\d]{24})$/i);
      if (removal && method === 'DELETE') {
        if (!areFriends(user.id, removal[1])) return await reply(404, { message: 'Amitié inconnue' });
        friendship = null;
        for (const track of tracks) if ([user.id, removal[1]].includes(track.ownerId)) track.shares = track.shares.filter((share) => ![user.id, removal[1]].includes(share.id));
        return await reply(204, Buffer.alloc(0));
      }
      if (url.pathname === '/api/activity' && method === 'GET') return await reply(200, activityFor(user, url));
      if (url.pathname === '/api/playlists' && method === 'GET') return await reply(200, { items: [] });
      failures.push(`Route QA non prévue : ${method} ${url.pathname}`); await reply(500, { message: 'Route QA non prévue' });
    } catch (error) { failures.push(error.message); await reply(500, { message: 'Erreur du scénario de test' }); }
  });

  await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable'); await cdp.send('Log.enable');
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  const viewport = async (width, height, mobile = false) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile }); await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile }); await frames(); };
  const overflow = async (label) => { const size = await evaluate('({ width: innerWidth, doc: document.documentElement.scrollWidth, body: document.body.scrollWidth })'); assert.ok(size.doc <= size.width + 1 && size.body <= size.width + 1, `${label} : ${JSON.stringify(size)}`); };
  const stop = async () => { if (await evaluate('Boolean(document.querySelector(".global-player"))')) await click('.close-player'); };
  const navigate = async (route, heading) => {
    if (await evaluate('Boolean(document.querySelector(".menu-toggle")?.getClientRects().length)')) {
      if (await evaluate('document.querySelector(".menu-toggle").getAttribute("aria-expanded") !== "true"')) await click('.menu-toggle');
      await waitFor('document.querySelector(".menu-toggle").getAttribute("aria-expanded") === "true"', 'menu ouvert');
    }
    await click(`#app-navigation a[href="${route}"]`);
    await waitFor(`location.pathname === ${JSON.stringify(route)} && document.querySelector('main h1')?.textContent.includes(${JSON.stringify(heading)})`, `navigation ${route}`);
    await waitFor('!document.querySelector("[aria-busy=true]")', `chargement ${route}`);
  };
  const logout = async () => {
    if (await evaluate('Boolean(document.querySelector(".menu-toggle")?.getClientRects().length)') && await evaluate('document.querySelector(".menu-toggle").getAttribute("aria-expanded") !== "true"')) await click('.menu-toggle');
    await click('.logout'); await waitFor('location.pathname === "/login" && !localStorage.getItem("gpc_token")', 'déconnexion');
  };
  const login = async (user) => {
    if (await evaluate('Boolean(localStorage.getItem("gpc_token"))')) await logout();
    else if (await evaluate('location.pathname !== "/login"')) await click('.guest-header a[href="/login"]');
    await waitFor('Boolean(document.querySelector("#login-email"))', 'connexion affichée');
    await input('#login-email', user.email); await input('#login-password', 'OnlyForLocalQA123'); await click('form button[type="submit"]');
    await waitFor(`location.pathname === '/home' && document.body.textContent.includes(${JSON.stringify('Bonjour, ' + user.name + '.')})`, 'accueil de ' + user.name);
    await waitFor('!document.querySelector("[aria-busy=true]")', 'accueil chargé');
  };
  const row = (id) => `.track-row[aria-labelledby="track-${id}"]`;
  const openShares = async () => {
    const summary = row(privateId) + ' .track-menu summary';
    if (!await evaluate(`Boolean(document.querySelector(${JSON.stringify(row(privateId) + ' .track-menu')})?.open)`)) await click(summary);
    await click(row(privateId) + ' .share-track-button');
    await waitFor('document.querySelector("#share-dialog")?.open && !document.querySelector("#share-dialog[aria-busy=true]")', 'dialogue de partage prêt');
  };

  await viewport(1440, 1100);
  await cdp.send('Page.navigate', { url: new URL('/discover', base).href });
  await waitFor('document.querySelectorAll(".music-card").length === 2', 'découverte publique');
  assert.equal(await evaluate('Boolean(localStorage.getItem("gpc_token"))'), false);
  assert.equal(await evaluate(`document.body.textContent.includes(${JSON.stringify(tracks[0].title)})`), false);
  await overflow('Découvrir visiteur desktop'); await screenshot('gpc-discover-desktop.png');
  await click('.public-grid .music-card .track-play'); await waitFor('Boolean(document.querySelector(".global-player"))', 'lecteur public sans compte');
  await click('.public-grid .music-card .download-button'); await until(() => requests.some((entry) => entry.path.endsWith('/download') && !entry.authorization && entry.status === 200), 'téléchargement public anonyme');
  assert.ok(requests.some((entry) => entry.path.endsWith('/audio') && !entry.authorization && entry.status === 200)); await stop();
  console.log('Découverte, lecture et téléchargement publics sans compte : OK');

  await login(alice); await navigate('/friends', 'Mes amis'); await click('#friends-tab-search');
  await input('#people-search', 'Camille'); await click('.people-search button'); await waitFor('Boolean(document.querySelector(".invite-person"))', 'Camille trouvée');
  await click('.invite-person'); await until(() => friendship?.status === 'pending', 'invitation envoyée');
  await waitFor('!document.querySelector("[aria-busy=true]")', 'invitation affichée');
  await login(camille); await navigate('/friends', 'Mes amis'); await click('#friends-tab-invitations');
  await waitFor('Boolean(document.querySelector(".accept-invitation"))', 'invitation reçue'); await click('.accept-invitation');
  await until(() => friendship?.status === 'accepted', 'invitation acceptée'); await waitFor('!document.querySelector("[aria-busy=true]")', 'amis rechargés');
  await click('#friends-tab-friends'); await waitFor('document.querySelector(".person-row .person-copy strong")?.textContent === "Alice de test"', 'amitié réciproque');
  await overflow('Amis desktop'); await screenshot('gpc-friends-desktop.png');
  console.log('Recherche de personne, invitation et acceptation entre deux comptes : OK');

  await login(alice); await navigate('/tracks', 'Ma bibliothèque'); await openShares();
  await waitFor('document.querySelectorAll(".share-friend input").length === 1', 'ami disponible pour partage');
  await click('.share-friend input'); await click('.save-shares');
  await waitFor('!document.querySelector("#share-dialog").open', 'partage enregistré');
  assert.deepEqual(tracks.find((track) => track.id === privateId).shares.map((share) => share.id), [camille.id]);
  if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(row(privateId) + ' .track-menu')})?.open)`)) await click(row(privateId) + ' summary');
  await click(row(publishId) + ' summary'); await click(row(publishId) + ' .visibility-button');
  await waitFor(`document.querySelector(${JSON.stringify(row(publishId) + ' .track-visibility')})?.textContent === 'Public'`, 'publication publique');
  if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(row(publishId) + ' .track-menu')})?.open)`)) await click(row(publishId) + ' summary');
  await input('#library-search', 'Prise à publier'); await waitFor('document.querySelectorAll(".track-row").length === 1', 'recherche personnelle');
  assert.ok(await evaluate(`Boolean(document.querySelector(${JSON.stringify(row(publishId))}))`));
  await input('#library-search', ''); await waitFor('document.querySelectorAll(".track-row").length === 3', 'bibliothèque complète');
  console.log('Partage privé et modification de visibilité depuis la bibliothèque : OK');

  await login(camille); await navigate('/shared', 'Partagés avec moi');
  await waitFor('document.querySelectorAll(".shared-track").length === 1', 'morceau privé reçu');
  assert.ok(await evaluate(`document.querySelector('.shared-track')?.textContent.includes(${JSON.stringify(tracks[0].title)}) && document.querySelector('.shared-track')?.textContent.includes('Alice de test')`));
  await click('.shared-track .track-play'); await waitFor(`document.querySelector('.player-track-copy strong')?.textContent === ${JSON.stringify(tracks[0].title)}`, 'lecture du partage');
  await click('.shared-track .download-button');
  await until(() => requests.some((entry) => entry.path === `/api/tracks/${privateId}/download` && entry.userId === camille.id && entry.status === 200), 'téléchargement privé autorisé');
  if (await evaluate('document.querySelector(".play-toggle")?.getAttribute("aria-label") === "Mettre en pause"')) await click('.play-toggle');
  for (const [width, height] of [[390, 844], [320, 800]]) {
    await viewport(width, height, true); await overflow('Partagés ' + width);
    if (width === 390) await screenshot('gpc-shared-mobile.png');
    await navigate('/activity', 'activité'); await overflow('Activité ' + width);
    await waitFor(`document.querySelector('.activity-list')?.textContent.includes(${JSON.stringify(tracks[0].title)})`, 'activité de partage autorisée');
    await navigate('/friends', 'Mes amis'); await overflow('Amis ' + width);
    await navigate('/discover', 'Découvrir'); await overflow('Découvrir connecté ' + width);
    await navigate('/shared', 'Partagés avec moi'); await overflow('Partagés retour ' + width);
  }
  await stop(); await viewport(1440, 1100);
  console.log('Morceau reçu, lecture/téléchargement autorisés, activité et mobile : OK');

  await login(alice); await navigate('/tracks', 'Ma bibliothèque'); await openShares();
  await waitFor('!document.querySelector(".revoke-shares").disabled', 'révocation disponible');
  await click('.revoke-shares'); await waitFor('!document.querySelector("#share-dialog").open', 'partage révoqué');
  assert.equal(tracks.find((track) => track.id === privateId).shares.length, 0);
  await navigate('/friends', 'Mes amis'); await waitFor('Boolean(document.querySelector(".remove-friend"))', 'ami présent'); await click('.remove-friend');
  await until(() => friendship === null, 'amitié supprimée');
  await login(camille); await navigate('/shared', 'Partagés avec moi');
  await waitFor('!document.querySelector("[aria-busy=true]")', 'partages après révocation');
  assert.equal(await evaluate('document.querySelectorAll(".shared-track").length'), 0);
  for (const kind of ['audio', 'download']) {
    const target = `/api/tracks/${privateId}/${kind}`; expectedDeniedUrls.add(target);
    const status = await evaluate(`fetch(${JSON.stringify(target)}, { headers: { Authorization: ${JSON.stringify('Bearer ' + camille.token)} } }).then(response => response.status)`);
    assert.equal(status, 404, 'Toute nouvelle requête privée doit être refusée après révocation.');
  }
  await navigate('/discover', 'Découvrir'); await input('#discover-search', tracks[0].title);
  await waitFor('document.querySelector("#public-tracks-title")?.textContent === "Résultats de recherche" && !document.querySelector("[aria-busy=true]")', 'recherche publique privée absente');
  assert.equal(await evaluate('document.querySelectorAll(".music-card").length'), 0);
  await navigate('/activity', 'activité');
  assert.equal(await evaluate(`document.querySelector('.activity-feed')?.textContent.includes(${JSON.stringify(tracks[0].title)})`), false);
  await logout();
  assert.deepEqual(failures, []); assert.deepEqual(browserErrors, []);
  assert.ok(requests.filter((entry) => !entry.path.startsWith('/api/auth/') && entry.path !== '/api/tracks/public' && !/\/(audio|download)$/.test(entry.path)).every((entry) => entry.authorization));
  console.log(JSON.stringify({ result: 'passed', checks: ['public anonyme metadata/audio/download', 'recherche de personne et invitations réciproques', 'partage privé propriétaire', 'visibilité et recherche personnelle', 'lecture/téléchargement partagé', 'activité sans fuite', 'révocation et suppression ami', 'refus nouveaux accès audio/download', 'rendu 1440/390/320px'], requests, consoleErrors: browserErrors, screenshots: ['gpc-discover-desktop.png', 'gpc-friends-desktop.png', 'gpc-shared-mobile.png'], api: 'Serveur de test CDP en mémoire ; aucun backend ni Atlas contacté.' }, null, 2));
}

const watchdog = setTimeout(() => { if (chrome) chrome.kill(); }, 120000); watchdog.unref();
main().catch(async (error) => { console.error(error.stack || error.message); if (debugSnapshot) await debugSnapshot().catch(console.error); process.exitCode = 1; }).finally(() => {
  clearTimeout(watchdog); for (const socket of sockets) socket.close(); if (chrome) chrome.kill();
   
});
