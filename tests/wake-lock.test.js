// Item 1: keep the screen awake while a score is open (Screen Wake Lock API).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

// Stub navigator.wakeLock that behaves like a real browser:
// - request() is refused while the page is hidden
// - the lock is dropped when the page is hidden, and can be dropped while visible (Low Power Mode)
// - window.__hold() makes the next request wait until the test settles it
const stub = () => {
  const log = (window.__wl = { requests: 0, active: 0, sentinels: [] });
  let vis = 'visible', held = null;
  const make = () => {
    const s = new EventTarget(); s.released = false; s.type = 'screen';
    s.release = async () => { if (!s.released) { s.released = true; log.active--; s.dispatchEvent(new Event('release')); } };
    return s;
  };
  const grant = () => { log.active++; const s = make(); log.sentinels.push(s); return s; };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
    request: () => {
      log.requests++;
      if (held) { const hd = held; held = null; return new Promise((res, rej) => { hd.res = () => res(grant()); hd.rej = () => rej(new DOMException('Page not visible', 'NotAllowedError')); }); }
      if (vis !== 'visible') return Promise.reject(new DOMException('Page not visible', 'NotAllowedError'));
      return Promise.resolve(grant());
    },
  } });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
  window.__setVisible = v => {
    vis = v ? 'visible' : 'hidden';
    if (!v) log.sentinels.forEach(s => s.release());
    document.dispatchEvent(new Event('visibilitychange'));
  };
  window.__dropAll = () => log.sentinels.forEach(s => s.release());
  window.__hold = () => { held = {}; window.__held = held; };
};
const active = page => page.evaluate(() => window.__wl.active);
const waitActive = (page, n, timeout = 6000) => page.waitForFunction(k => window.__wl.active === k, n, { timeout });

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

test('screen stays awake while a score is open, and is released when it closes', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: stub });
  await h.addAndOpen(page);
  await waitActive(page, 1);

  // Tab hidden: browser releases the lock. Back to visible: the app asks again.
  await page.evaluate(() => window.__setVisible(false));
  assert.equal(await active(page), 0);
  await page.evaluate(() => window.__setVisible(true));
  await waitActive(page, 1);

  await page.click('#vBack');
  await waitActive(page, 0);
  assert.equal(await page.evaluate(() => document.getElementById('viewer').classList.contains('open')), false);
  // Showing the tab again on the library must not ask for the lock
  const before = await page.evaluate(() => window.__wl.requests);
  await page.evaluate(() => { window.__setVisible(false); window.__setVisible(true); });
  assert.equal(await page.evaluate(() => window.__wl.requests), before);
  assert.equal(await active(page), 0);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('the lock is taken again if the browser drops it while the score is on screen', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: stub });
  await h.addAndOpen(page);
  await waitActive(page, 1);
  await page.evaluate(() => window.__dropAll());
  assert.equal(await active(page), 0);
  await waitActive(page, 1);
  await context.close();
});

test('a request refused while the page was hidden is retried once the page is back', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: stub });
  await h.addAndOpen(page);
  await waitActive(page, 1);
  // Switch away and back quickly: the new request is still in flight when the page shows again…
  await page.evaluate(() => { window.__setVisible(false); window.__hold(); window.__setVisible(true); window.__setVisible(false); window.__setVisible(true); });
  // …and is then refused because the page had been hidden.
  await page.evaluate(() => window.__held.rej());
  await waitActive(page, 1);
  await context.close();
});

test('closing the score while a request is still in flight does not leave the screen awake', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: stub });
  await h.addAndOpen(page);
  await waitActive(page, 1);
  await page.evaluate(() => { window.__setVisible(false); window.__hold(); window.__setVisible(true); });
  await page.click('#vBack');
  await page.evaluate(() => window.__held.res());   // the late grant arrives after the score closed
  await waitActive(page, 0);
  await page.waitForTimeout(2000);                   // longer than the retry delay
  assert.equal(await active(page), 0);
  await context.close();
});

test('browsers without wake lock still open and close scores without errors', async () => {
  const { context, page } = await h.openApp(browser, server.url, {
    init: () => { Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: undefined }); },
  });
  await h.addAndOpen(page);
  assert.ok(await page.locator('#vBody .pg svg').count() > 0, 'score rendered');
  await page.click('#vBack');
  assert.equal(await page.evaluate(() => document.getElementById('viewer').classList.contains('open')), false);
  assert.deepEqual(page.errors, []);
  await context.close();
});
