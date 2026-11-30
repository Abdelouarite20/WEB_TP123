

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const base = new URL(process.env.GPC_QA_URL || 'http://127.0.0.1:4200');
assert.ok(['127.0.0.1', 'localhost'].includes(base.hostname), 'Serveur Angular local requis.');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'gpc-mission1-'));
const outputDirectory = __dirname;
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const requests = [];
const failures = [];
const browserErrors = [];
const sockets = [];
let chrome;
let sequence = 0;
let heldUpload;
let uploadedTitle = '';
let debugSnapshot;
let user = { id: 'qa-user', name: 'Compte Test', email: 'qa@example.test', createdAt: '2026-01-01T00:00:00.000Z' };
let tracks = [{ id: 'qa-track', title: 'Piste de test locale', originalName: 'qa-local.wav', mimeType: 'audio/wav', size: 8044, createdAt: '2026-11-20T10:00:00.000Z' }];

 
const wav = Buffer.alloc(44 + 8000);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(8000, 40);
const audioPath = path.join(temporaryDirectory, 'qa-local.wav');
fs.writeFileSync(audioPath, wav);

async function until(condition, description, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await pause(100);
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
      pending.delete(message.id);
      clearTimeout(task.timeout);
      if (message.error) task.reject(new Error(`${task.method}: ${message.error.message}`));
      else task.resolve(message.result || {});
    } else if (message.method) {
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
    on(method, handler) {
      if (!handlers.has(method)) handlers.set(method, []);
      handlers.get(method).push(handler);
    },
    send(method, params = {}) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => { pending.delete(id); reject(new Error(`Commande Chrome expirée : ${method}`)); }, 12000);
        pending.set(id, { resolve, reject, timeout, method });
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

async function main() {
  assert.ok(fs.existsSync(chromePath), 'Chrome est absent du chemin attendu.');
  chrome = spawn(chromePath, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${temporaryDirectory}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--mute-audio',
    '--autoplay-policy=no-user-gesture-required', 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  chrome.on('error', (error) => failures.push(error.message));
  const portFile = path.join(temporaryDirectory, 'DevToolsActivePort');
  await until(() => fs.existsSync(portFile), 'démarrage de Chrome');
  const debugPort = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/)[0];
  const targetResponse = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' });
  assert.ok(targetResponse.ok, 'Création de la page CDP impossible.');
  const target = await targetResponse.json();
  const cdp = await connect(target.webSocketDebuggerUrl);

  const evaluate = async (expression) => {
    const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  debugSnapshot = async () => {
    const state = await evaluate('({ path: location.pathname, text: document.body.innerText, invalid: [...document.querySelectorAll("input[aria-invalid=true]")].map(input => input.id) })');
    console.error(JSON.stringify({ state, requests, failures, browserErrors }, null, 2));
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(outputDirectory, 'gpc-qa-failure.png'), Buffer.from(data, 'base64'));
  };
  const waitFor = (expression, description) => until(() => evaluate(expression), description);
  const click = async (selector) => {
    const point = await evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element || !element.getClientRects().length) throw new Error('Élément absent ou masqué : ' + ${JSON.stringify(selector)}); element.scrollIntoView({ block: 'center' }); const box = element.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  };
  const input = (selector, value) => evaluate(`(() => { const element = document.querySelector(${JSON.stringify(selector)}); if (!element) throw new Error('Champ absent'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, ${JSON.stringify(value)}); element.dispatchEvent(new Event('input', { bubbles: true })); element.dispatchEvent(new Event('blur', { bubbles: true })); return true; })()`);
  const escape = async () => {
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  };
  const fulfill = async (requestId, status, body, contentType = 'application/json; charset=utf-8') => {
    const bytes = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    await cdp.send('Fetch.fulfillRequest', { requestId, responseCode: status,
      responseHeaders: [{ name: 'Content-Type', value: contentType }, { name: 'Cache-Control', value: 'no-store' }],
      body: bytes.toString('base64'),
    });
  };

  cdp.on('Runtime.exceptionThrown', ({ exceptionDetails }) => browserErrors.push(exceptionDetails.exception?.description || exceptionDetails.text));
  cdp.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (type === 'error') browserErrors.push(args.map((value) => value.value ?? value.description ?? '').join(' '));
  });
  cdp.on('Log.entryAdded', ({ entry }) => { if (entry.level === 'error') browserErrors.push(entry.text); });
  cdp.on('Page.javascriptDialogOpening', () => cdp.send('Page.handleJavaScriptDialog', { accept: true }));
  cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
     
    const url = new URL(request.url);
    const method = request.method;
    const entry = { method, path: url.pathname, status: null, authorization: Object.keys(request.headers).some((name) => name.toLowerCase() === 'authorization') };
    requests.push(entry);
    try {
      if (url.pathname === '/api/auth/login' && method === 'POST') {
        entry.status = 200;
        return await fulfill(requestId, 200, { token: 'qa-local-session', user });
      }
      if (url.pathname === '/api/users/me' && method === 'GET') {
        entry.status = 200; return await fulfill(requestId, 200, user);
      }
      if (url.pathname === '/api/users/me' && method === 'PUT') {
        const data = JSON.parse(request.postData || '{}');
        assert.equal(typeof data.name, 'string');
        user = { ...user, name: data.name }; entry.status = 200;
        return await fulfill(requestId, 200, user);
      }
      if (url.pathname === '/api/tracks' && method === 'GET') {
        const page = Number(url.searchParams.get('page') || 1);
        const limit = Number(url.searchParams.get('limit') || 5);
        entry.status = 200;
        return await fulfill(requestId, 200, { items: tracks.slice((page - 1) * limit, page * limit), page, limit, total: tracks.length, pages: Math.max(1, Math.ceil(tracks.length / limit)) });
      }
      if (url.pathname === '/api/tracks' && method === 'POST') {
        const contentType = Object.entries(request.headers).find(([name]) => name.toLowerCase() === 'content-type')?.[1] || '';
        assert.ok(contentType.startsWith('multipart/form-data; boundary='), 'Upload multipart réel attendu.');
        entry.multipart = true;
        heldUpload = { requestId, entry };
        return;
      }
      if (/^\/api\/tracks\/[^/]+\/audio$/.test(url.pathname) && method === 'GET') {
        entry.status = 200; return await fulfill(requestId, 200, wav, 'audio/wav');
      }
      if (/^\/api\/tracks\/[^/]+$/.test(url.pathname) && method === 'DELETE') {
        tracks = tracks.filter((track) => track.id !== url.pathname.split('/').pop());
        entry.status = 204; return await fulfill(requestId, 204, Buffer.alloc(0));
      }
      failures.push(`Route API inattendue : ${method} ${url.pathname}`);
      entry.status = 500;
      await fulfill(requestId, 500, { message: 'Route QA non prévue' });
    } catch (error) {
      failures.push(error.message); entry.status = 500;
      await fulfill(requestId, 500, { message: 'Erreur du scénario QA local' });
    }
  });

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  await cdp.send('Log.enable');
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

  const viewport = async (width, height, mobile) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
    await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  };
  const overflow = async (label) => {
    const dimensions = await evaluate(`({ width: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth })`);
    assert.ok(dimensions.document <= dimensions.width + 1 && dimensions.body <= dimensions.width + 1, `${label} : débordement horizontal ${JSON.stringify(dimensions)}`);
  };
  const screenshot = async (name) => {
    await evaluate('scrollTo(0, 0); new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    fs.writeFileSync(path.join(outputDirectory, name), Buffer.from(data, 'base64'));
  };
  const navigate = async (route, heading) => {
    const mobile = await evaluate(`(() => { const button = document.querySelector('.menu-toggle'); return Boolean(button && button.getClientRects().length); })()`);
    if (mobile) await click('.menu-toggle');
    await click(`#app-navigation a[href="${route}"]`);
    await waitFor(`location.pathname === ${JSON.stringify(route)} && document.querySelector('main h1')?.textContent.includes(${JSON.stringify(heading)})`, `navigation ${route}`);
    await waitFor(`!document.querySelector('[aria-busy="true"]')`, `chargement ${route}`);
    assert.equal(await evaluate(`document.querySelector('#app-navigation a[href="${route}"]').getAttribute('aria-current')`), 'page');
    if (mobile) assert.equal(await evaluate(`document.querySelector('.menu-toggle').getAttribute('aria-expanded')`), 'false');
  };

  await viewport(1440, 1000, false);
  await cdp.send('Page.navigate', { url: new URL('/login', base).href });
  await waitFor(`Boolean(document.querySelector('#login-email'))`, 'formulaire de connexion');
  await overflow('Connexion desktop');
  await screenshot('gpc-login-desktop.png');
  await click('.guest-header a[href="/register"]');
  await waitFor(`Boolean(document.querySelector('#register-name'))`, 'formulaire d’inscription');
  await overflow('Inscription desktop');
  await screenshot('gpc-register-desktop.png');
  await click('form button[type="submit"]');
  await waitFor(`document.querySelectorAll('input[aria-invalid="true"]').length === 3`, 'validation inscription vide');
  await click('.guest-header a[href="/login"]');
  await waitFor(`Boolean(document.querySelector('#login-email'))`, 'retour à la connexion');
  await input('#login-email', user.email);
  await input('#login-password', 'OnlyForLocalQA123');
  await click('form button[type="submit"]');
  await waitFor(`location.pathname === '/home' && document.body.textContent.includes('Bonjour, Compte Test.')`, 'connexion puis accueil personnalisé');
  await waitFor(`Boolean(document.querySelector('.recent-track'))`, 'derniers morceaux');
  await overflow('Accueil desktop');
  await screenshot('gpc-home-desktop.png');

  await navigate('/tracks', 'Ma bibliothèque');
  await waitFor(`Boolean(document.querySelector('.track-row'))`, 'bibliothèque chargée');
  await overflow('Bibliothèque desktop');
  await screenshot('gpc-library-desktop.png');
  await click('.import-button');
  await waitFor(`document.querySelector('#import-dialog').open`, 'ouverture du dialogue');
  assert.ok(await evaluate(`Boolean(document.activeElement.closest('#import-dialog'))`), 'Le focus doit entrer dans le dialogue.');
  await escape();
  await waitFor(`!document.querySelector('#import-dialog').open`, 'fermeture par Échap');
  await click('.import-button');
  const { root: domRoot } = await cdp.send('DOM.getDocument');
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: domRoot.nodeId, selector: '#audio-file' });
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [audioPath] });
  await waitFor(`Boolean(document.querySelector('.selected-file'))`, 'fichier WAV sélectionné');
  uploadedTitle = 'Import QA local';
  await input('#track-title', uploadedTitle);
  await click('.dialog-actions button[type="submit"]');
  await until(() => Boolean(heldUpload), 'requête multipart interceptée');
  assert.ok(await evaluate(`document.querySelector('#track-title').disabled && document.querySelector('.dialog-close').disabled && document.querySelector('.dialog-actions button[type="submit"]').disabled`), 'Les contrôles doivent être bloqués pendant l’envoi.');
  assert.ok(await evaluate(`Boolean(document.querySelector('.upload-progress progress'))`), 'La progression doit être visible.');
  await escape();
  assert.ok(await evaluate(`document.querySelector('#import-dialog').open`), 'Échap ne doit pas masquer un envoi en cours.');
  const uploaded = { ...tracks[0], id: 'qa-upload', title: uploadedTitle, originalName: 'qa-local.wav', size: wav.length };
  tracks.unshift(uploaded);
  heldUpload.entry.status = 201;
  await fulfill(heldUpload.requestId, 201, uploaded);
  heldUpload = null;
  await waitFor(`!document.querySelector('#import-dialog').open && document.querySelectorAll('.track-row').length === 2`, 'succès de l’import et rafraîchissement');
  await click('.play-button');
  await waitFor(`Boolean(document.querySelector('.player audio')) && document.querySelector('.player audio').readyState >= 1`, 'lecture WAV authentifiée');

  await navigate('/profile', 'Mon profil');
  await input('#profile-name', 'Compte QA');
  await click('.profile-editor button[type="submit"]');
  await waitFor(`document.querySelector('.profile-avatar')?.textContent.trim() === 'CQ' && document.querySelector('.sidebar-account .avatar')?.textContent.trim() === 'CQ'`, 'profil et initiales réactives');
  await overflow('Profil desktop');
  await screenshot('gpc-profile-desktop.png');

  for (const [width, height] of [[390, 844], [320, 800]]) {
    await viewport(width, height, true);
    await click('.menu-toggle');
    assert.equal(await evaluate(`document.querySelector('.menu-toggle').getAttribute('aria-expanded')`), 'true');
    await overflow(`Menu ${width}px`);
    await escape();
    assert.equal(await evaluate(`document.querySelector('.menu-toggle').getAttribute('aria-expanded')`), 'false');
    await navigate('/home', 'Bonjour');
    await overflow(`Accueil ${width}px`);
    await navigate('/tracks', 'Ma bibliothèque');
    await overflow(`Bibliothèque ${width}px`);
    await click('.import-button');
    await waitFor(`document.querySelector('#import-dialog').open`, 'dialogue mobile');
    await overflow(`Dialogue ${width}px`);
    await click('.dialog-close');
    if (width === 390) await screenshot('gpc-library-mobile.png');
    await navigate('/profile', 'Mon profil');
    await overflow(`Profil ${width}px`);
    if (width === 320) await screenshot('gpc-profile-mobile.png');
  }

  await click('.menu-toggle');
  await click('.logout');
  await waitFor(`location.pathname === '/login' && !localStorage.getItem('gpc_token')`, 'déconnexion');
  await overflow('Connexion mobile 320px');
  await screenshot('gpc-login-mobile.png');
  await click('.guest-header a[href="/register"]');
  await waitFor(`Boolean(document.querySelector('#register-name'))`, 'inscription mobile');
  await overflow('Inscription mobile 320px');
  await screenshot('gpc-register-mobile.png');
  assert.deepEqual(failures, [], 'Erreurs de protocole ou route inattendue.');
  assert.deepEqual(browserErrors, [], 'Erreurs console ou JavaScript dans Chrome.');
  assert.ok(requests.some((request) => request.method === 'POST' && request.multipart && request.status === 201));
  assert.ok(requests.filter((request) => request.path.startsWith('/api/tracks') || request.path === '/api/users/me').every((request) => request.authorization), 'JWT attendu sur les routes protégées.');
  console.log(JSON.stringify({ result: 'passed', checks: ['connexion et accueil', 'navigation active', 'import multipart et progression', 'lecture WAV', 'profil et initiales', 'menu et Échap', 'absence de débordement 1440/390/320px', 'déconnexion'], screenshots: ['gpc-home-desktop.png', 'gpc-library-desktop.png', 'gpc-library-mobile.png'], requests, consoleErrors: browserErrors, api: 'Fixtures mémoire CDP ; aucune requête API transmise à un backend.' }, null, 2));
}

const watchdog = setTimeout(() => { if (chrome) chrome.kill(); }, 90000);
watchdog.unref();
main().catch(async (error) => { console.error(error.stack || error.message); if (debugSnapshot) await debugSnapshot().catch(console.error); process.exitCode = 1; }).finally(() => {
  clearTimeout(watchdog);
  for (const socket of sockets) socket.close();
  if (chrome) chrome.kill();
   
});
