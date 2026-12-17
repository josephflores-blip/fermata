// Phase A.5: the compact view, the home-screen app (offline files, the note about moving the library across),
// and playing on in the background.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

async function phone(opts = {}, init) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...opts });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = [];
  page.on('pageerror', e => page.errors.push(String(e)));
  await page.goto(server.url);
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  return { context, page };
}
const shown = (page, sel) => page.evaluate(s => { const el = document.querySelector(s); return !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; }, sel);

test('Compact view: one tap hides the extras and gives the music the room; remembered; the same button brings it back', async () => {
  const { context, page } = await phone();
  await page.click('#sampleBtn'); await h.waitForSheet(page);
  await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
  const roomBefore = await page.evaluate(() => document.getElementById('vBody').clientHeight);
  for (const s of ['#kbd', '#vToolsBtn', '#vInk', '#vPrint', '#pMoreBtn', '#vBy']) assert.equal(await shown(page, s), true, s + ' shows normally');
  assert.equal(await page.getAttribute('#vCompact', 'aria-pressed'), 'false');

  await page.click('#vCompact');
  await page.waitForTimeout(200);
  assert.equal(await page.getAttribute('#vCompact', 'aria-pressed'), 'true');
  for (const s of ['#kbd', '#vToolsBtn', '#vInk', '#vPrint', '#pMoreBtn', '#vBy', '#pRH', '#pLH']) assert.equal(await shown(page, s), false, s + ' hidden in compact view');
  for (const s of ['#vBack', '#vTitle', '#vCompact', '#pPlay', '#pSeek', '#pSlower', '#pFaster']) assert.equal(await shown(page, s), true, s + ' still there');
  const roomAfter = await page.evaluate(() => document.getElementById('vBody').clientHeight);
  assert.ok(roomAfter > roomBefore + 150, `the music gets much more room (${roomBefore} -> ${roomAfter}px)`);
  const bars = await page.evaluate(() => [document.querySelector('.vbar').getBoundingClientRect().height, document.getElementById('pbar').getBoundingClientRect().height]);
  assert.ok(bars[0] <= 46 && bars[1] <= 60, 'slim title bar and one row of play controls: ' + bars);

  // Remembered: a fresh visit opens compact
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Minuet in G' }).first().click(); await h.waitForSheet(page);
  assert.equal(await page.evaluate(() => document.getElementById('viewer').classList.contains('compact')), true, 'remembered');
  await page.click('#vCompact');
  await page.waitForTimeout(200);
  for (const s of ['#kbd', '#vToolsBtn', '#pMoreBtn']) assert.equal(await shown(page, s), true, s + ' back again');
  assert.equal(await page.evaluate(() => localStorage.getItem('md-compact')), '0');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Compact view on the Sight-read page: the buttons stay, the extras go, and the music is drawn larger', async () => {
  const { context, page } = await phone({}, () => localStorage.setItem('md-sr-placed', '1'));
  await page.click('#rhBtn');
  const ready = () => page.waitForFunction(() => { const s = window.FermataSight && window.FermataSight.state(); return s && s.layout && s.layout.length && document.querySelector('#pages .pg svg'); }, null, { timeout: 60000 });
  await ready();
  await page.waitForSelector('#srLearnScrim.open'); await page.click('#srLearnClose');
  const head = () => page.evaluate(() => { const n = document.querySelector('#pages .pg svg .vf-notehead'); return n ? n.getBoundingClientRect().height : 0; });
  const small = await head();
  await page.evaluate(() => { document.querySelector('#pages .pg svg').__old = 1; });
  await page.click('#vCompact');
  await page.waitForFunction(() => { const s = document.querySelector('#pages .pg svg'); return s && !s.__old && window.FermataSight.state().layout; }, null, { timeout: 60000 });
  await page.waitForTimeout(300);
  const big = await head();
  assert.ok(big > small * 1.3, `notes drawn larger (${small.toFixed(1)} -> ${big.toFixed(1)}px)`);
  for (const s of ['#srStart', '#srTest', '#rhNew', '#srLearn', '#rhCheck', '#srLevels', '#rhEasier', '#rhHarder', '#vBy']) assert.equal(await shown(page, s), true, s + ' still there');
  for (const s of ['#rhLevel', '#rhLevelName', '#srProg']) assert.equal(await shown(page, s), false, s + ' hidden');
  // Two bars a line, all four on screen above the controls
  const fit = await page.evaluate(() => {
    const L = window.FermataSight.state().layout, pg = document.querySelector('#pages .pg').getBoundingClientRect();
    const tops = [...new Set(L.map(b => b.y0.toFixed(3)))].length;
    return { lines: tops, bottom: pg.top + pg.height * Math.max(...L.map(b => b.y1)), panel: document.getElementById('pbar').getBoundingClientRect().top };
  });
  assert.equal(fit.lines, 2, 'two lines');
  assert.ok(fit.bottom <= fit.panel, 'the last line shows above the controls');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Home-screen app: manifest, icons and iPhone tags; the offline worker opens the app with no connection', async () => {
  // Its own web server, so the connection can be cut by stopping it
  const own = await h.startServer();
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, serviceWorkers: 'allow' });
  const page = await context.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
  await page.goto(own.url);
  const head = await page.evaluate(async () => {
    const m = document.querySelector('link[rel=manifest]');
    const man = await (await fetch(m.href)).json();
    const icons = await Promise.all(man.icons.map(async i => [i.src, (await fetch(i.src)).status, i.purpose]));
    return { man, icons, touch: document.querySelector('link[rel=apple-touch-icon]').getAttribute('href'),
      capable: document.querySelector('meta[name=apple-mobile-web-app-capable]').content };
  });
  assert.equal(head.man.name, 'Fermata');
  assert.equal(head.man.display, 'standalone');
  assert.equal(head.man.start_url, './Fermata.html');
  assert.ok(head.icons.every(i => i[1] === 200), JSON.stringify(head.icons));
  assert.ok(head.icons.some(i => i[2] === 'maskable'), 'a maskable icon');
  assert.equal(head.touch, 'icons/icon-180.png');
  assert.equal(head.capable, 'yes');

  // The worker takes over, then the app opens offline from the saved copy
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  own.stop();
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => document.getElementById('lib') && !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 20000 });
  assert.equal(await page.title(), 'Fermata');
  assert.equal(await page.isVisible('#addBtn'), true, 'the library works offline');
  assert.equal(await page.evaluate(() => fetch('manifest.webmanifest').then(r => r.ok, () => false)), true, 'its files come from the saved copies');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Moving the library: on an iPhone, a one-time tip in Safari and a one-time note in the home-screen app', async () => {
  // Safari on an iPhone
  let { context, page } = await phone({ userAgent: IPHONE_UA });
  await page.waitForSelector('#moveNote:not([hidden])');
  assert.match(await page.textContent('#moveText'), /Add to Home Screen/);
  assert.equal(await page.textContent('#moveAct'), 'Export library');
  await page.click('#moveOk');
  assert.equal(await page.isVisible('#moveNote'), false);
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#moveNote'), false, 'only once');
  await context.close();

  // The home-screen app (its own, empty storage)
  ({ context, page } = await phone({ userAgent: IPHONE_UA }, () => Object.defineProperty(navigator, 'standalone', { get: () => true })));
  await page.waitForSelector('#moveNote:not([hidden])');
  assert.match(await page.textContent('#moveText'), /separate from Safari/);
  assert.equal(await page.textContent('#moveAct'), 'Import library');
  const picker = page.waitForEvent('filechooser');
  await page.click('#moveAct');
  await picker;
  assert.equal(await page.isVisible('#moveNote'), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('md-movenote-app')), '1');
  await context.close();

  // Not on a computer
  ({ context, page } = await phone());
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('#moveNote'), false, 'no note off iPhone and iPad');
  await context.close();
});

test('Background: hidden, notes are scheduled seconds ahead; a silent sound and the lock-screen details follow play and pause', async () => {
  const { context, page } = await phone({}, () => {
    window.__hidden = false;
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__hidden });
  });
  await page.click('#sampleBtn'); await h.waitForSheet(page);
  await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
  await page.click('#pPlay');
  await page.waitForTimeout(600);
  const lead = () => page.evaluate(() => {
    return window.FermataPlay ? window.FermataPlay.lead() : null;
  });
  // The lead: the furthest scheduled sound, in seconds ahead of the sound engine's clock
  const visible = await lead();
  assert.ok(visible !== null, 'debug hook available');
  assert.ok(visible < 1.2, 'normally under a second ahead: ' + visible);
  await page.evaluate(() => { window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
  const hidden = await lead();
  assert.ok(hidden > 4, 'hidden: several seconds ahead: ' + hidden);
  assert.deepEqual(await page.evaluate(() => window.FermataPlay.bg()), { playing: true, meta: 'Minuet in G' });
  await page.evaluate(() => { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
  await page.click('#pPlay');   // pause: everything scheduled stops, and the silent sound too
  await page.waitForTimeout(100);
  assert.equal(await lead(), 0, 'nothing left scheduled after pause');
  assert.deepEqual(await page.evaluate(() => window.FermataPlay.bg()), { playing: false, meta: 'Minuet in G' });

  // Turned off: no silent sound
  await page.click('#pMoreBtn');
  await page.click('#pBg');
  assert.equal(await page.getAttribute('#pBg', 'aria-pressed'), 'false');
  assert.equal(await page.evaluate(() => localStorage.getItem('md-bgplay')), '0');
  await page.click('[data-close="pMoreBtn"]');
  await page.click('#pPlay');
  await page.waitForTimeout(400);
  assert.equal((await page.evaluate(() => window.FermataPlay.bg())).playing, false, 'off: no silent sound');
  await page.click('#pPlay');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Metronome: stopping it cancels the clicks scheduled ahead', async () => {
  const { context, page } = await phone({}, () => {
    window.__hidden = false;
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => window.__hidden });
  });
  await page.evaluate(() => window.FermataPlay.metro(true));
  await page.waitForTimeout(300);
  await page.evaluate(() => { window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); });
  assert.ok(await page.evaluate(() => window.FermataPlay.lead()) > 4, 'hidden: clicks scheduled ahead');
  await page.evaluate(() => { window.__hidden = false; window.FermataPlay.metro(false); });
  assert.equal(await page.evaluate(() => window.FermataPlay.lead()), 0, 'none left after stopping');
  await context.close();
});
