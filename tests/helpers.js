// Shared setup for Fermata's browser tests: a local web server for the repo folder,
// headless Firefox, and a helper that adds a score through the real "Add score" form.
const { spawn } = require('node:child_process');
const path = require('node:path');
const net = require('node:net');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { firefox } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures');

// The app loads its libraries (the music renderer, PDF reader…) and fonts from CDNs. Each browser context has its
// own cache, so without this every test downloaded them again, and one stalled download (the app waits for a
// script with no time limit) left "Add score" stuck on "Preparing preview…" until the test timed out. Each file
// is fetched once, kept in tests/.cdn-cache (by its URL: the library URLs name exact versions), and served from
// there.
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
const CDN_DIR = path.join(__dirname, '.cdn-cache');
const cdnMem = new Map();
function cdnRead(key) {
  try { const meta = JSON.parse(fs.readFileSync(path.join(CDN_DIR, key + '.json'), 'utf8')); return { type: meta.type, body: fs.readFileSync(path.join(CDN_DIR, key)) }; }
  catch (e) { return null; }
}
async function cdnServe(route) {
  const url = route.request().url(), key = crypto.createHash('sha1').update(url).digest('hex');
  let hit = cdnMem.get(key) || cdnRead(key);
  if (!hit) {
    let res;
    try { res = await route.fetch({ timeout: 30000, maxRetries: 3 }); }
    catch (e) { return route.abort().catch(() => {}); }
    if (!res.ok()) return route.fulfill({ response: res });
    hit = { type: res.headers()['content-type'] || 'application/octet-stream', body: await res.body() };
    try {
      fs.mkdirSync(CDN_DIR, { recursive: true });
      fs.writeFileSync(path.join(CDN_DIR, key), hit.body);
      fs.writeFileSync(path.join(CDN_DIR, key + '.json'), JSON.stringify({ url, type: hit.type }));
    } catch (e) { /* the memory copy still serves this run */ }
  }
  cdnMem.set(key, hit);
  // The body is already decoded, so no content-encoding; fonts are fetched cross-origin and need CORS
  return route.fulfill({ status: 200, headers: { 'content-type': hit.type, 'access-control-allow-origin': '*' }, body: hit.body });
}
async function cacheCdn(context) {
  if (context.cdnCached) return;
  context.cdnCached = true;
  await context.route(CDN, cdnServe);
}

function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
    s.on('error', rej);
  });
}

async function startServer(root = ROOT) {
  const port = await freePort();
  // On Windows "python" can be the Microsoft Store placeholder (it exits with code 9009), so fall back to the
  // py launcher there
  const candidates = process.platform === 'win32' ? ['python', 'py'] : ['python3'];
  let lastErr = null;
  for (const py of candidates) {
    try { return await serveWith(py, port, root); }
    catch (e) { lastErr = e; if (!e.notFound) throw e; }
  }
  throw lastErr;
}

async function serveWith(py, port, root) {
  const proc = spawn(py, ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '', failed = null;
  proc.stderr.on('data', d => { stderr = (stderr + d).slice(-2000); });
  proc.on('error', e => { failed = Object.assign(new Error(`Couldn't start ${py} for the local server (${e.code || e.message}). Install Python 3 and make sure "${py}" is on PATH.`), { notFound: e.code === 'ENOENT' }); });
  proc.on('exit', code => { if (code) failed = failed || Object.assign(new Error(`Local server exited with code ${code}:\n${stderr.trim().split('\n').slice(-3).join('\n')}`), { notFound: code === 9009 }); });
  const url = `http://127.0.0.1:${port}/Fermata.html`;
  for (let i = 0; i < 100; i++) {
    if (failed) throw failed;
    try { const r = await fetch(url); if (r.ok) return { url, stop: () => proc.kill() }; } catch (e) { /* not up yet */ }
    await new Promise(r => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error('Local server did not start within 10 s.' + (stderr ? '\n' + stderr.trim().split('\n').slice(-3).join('\n') : ''));
}

// Headless Firefox whose new contexts serve CDN files from the cache above. The app's offline worker (sw.js)
// is blocked unless a test asks for it ({serviceWorkers:'allow'}): files it fetched would skip that cache.
async function launch() {
  const browser = await firefox.launch({ headless: process.env.HEADED ? false : true });
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts = {}, ...rest) => {
    const context = await newContext({ serviceWorkers: 'block', ...opts }, ...rest);
    await cacheCdn(context);
    return context;
  };
  return browser;
}

// Fresh browser context (own storage) with the app loaded and the library ready.
async function openApp(browser, url, { init } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await cacheCdn(context);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  await page.goto(url);
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  return { context, page };
}

// Add a fixture score through the Add score form, then open it in the viewer.
async function addAndOpen(page, fixture = 'two-hands.musicxml', title = 'Test Minuet') {
  await page.click('#addBtn');
  await page.setInputFiles('#file', path.join(FIXTURES, fixture));
  await page.fill('#fTitle', title);
  await page.click('#formSave');
  await page.waitForFunction(() => !document.getElementById('formScrim').classList.contains('open'), null, { timeout: 60000 });
  const card = page.locator('.score', { hasText: title }).first();
  await card.waitFor({ timeout: 60000 });   // the library redraw can lag under load
  await card.click({ timeout: 60000 });
  await waitForSheet(page);
}

async function waitForSheet(page) {
  await page.waitForFunction(() => {
    const v = document.getElementById('viewer');
    return v.classList.contains('open') && document.querySelector('#vBody .pg svg, #vBody .pg img');
  }, null, { timeout: 60000 });
  await page.waitForTimeout(300);
}

module.exports = { startServer, launch, openApp, addAndOpen, waitForSheet, cacheCdn, ROOT, FIXTURES };
