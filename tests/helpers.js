// Shared setup for Fermata's browser tests: a local web server for the repo folder,
// headless Firefox, and a helper that adds a score through the real "Add score" form.
const { spawn } = require('node:child_process');
const path = require('node:path');
const net = require('node:net');
const { firefox } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures');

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

async function launch() {
  return firefox.launch({ headless: process.env.HEADED ? false : true });
}

// Fresh browser context (own storage) with the app loaded and the library ready.
async function openApp(browser, url, { init } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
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

module.exports = { startServer, launch, openApp, addAndOpen, waitForSheet, ROOT, FIXTURES };
