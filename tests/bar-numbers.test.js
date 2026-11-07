// Item 5: optional bar number on every bar (the renderer's default numbers every other bar + line starts).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// Bar numbers drawn in the score (OSMD labels, styled teal italic), as numbers in order.
// Bar 1 is never numbered (standard engraving convention), so 'every bar' means bars 2-8 here.
const EVERY = [2, 3, 4, 5, 6, 7, 8];
const numbered = page => page.evaluate(() => [...document.querySelectorAll('#vBody .pg svg text.barnum')].map(t => +t.textContent.trim()).sort((a, b) => a - b));
const waitNumbered = (page, n) => page.waitForFunction(k => document.querySelectorAll('#vBody .pg svg text.barnum').length === k, n, { timeout: 20000 });

test('Bar numbers: off by default (every other bar); when on, every bar is numbered and styled apart from fingering', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  const btn = page.locator('#vBarNums');
  assert.equal(await btn.isVisible(), true);
  assert.equal(await btn.getAttribute('aria-pressed'), 'false');
  const before = await numbered(page);
  assert.ok(before.length > 0 && before.length < EVERY.length, 'default numbers some bars: ' + before);

  await btn.click();
  await waitNumbered(page, EVERY.length);
  assert.equal(await btn.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await numbered(page), EVERY);

  // Bar numbers (also the default ones) look different from fingering numbers (plain black, upright)
  const look = await page.evaluate(() => {
    const num = document.querySelector('#vBody .pg svg text.barnum');
    const fing = [...document.querySelectorAll('#vBody .pg svg text')].find(t => !t.classList.contains('barnum') && /^[1-5]$/.test(t.textContent.trim()));
    const a = getComputedStyle(num), b = getComputedStyle(fing);
    return { numFill: a.fill, numStyle: a.fontStyle, fingFill: b.fill, fingStyle: b.fontStyle };
  });
  assert.notEqual(look.numFill, look.fingFill, 'different colour from fingering');
  assert.equal(look.numStyle, 'italic');
  assert.notEqual(look.fingStyle, 'italic');

  await btn.click();
  await waitNumbered(page, before.length);
  assert.deepEqual(await numbered(page), before, 'back to the default (still styled)');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Bar numbers setting is remembered, and works (including after reopening) when storage is blocked', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  await page.click('#vBarNums');
  await waitNumbered(page, EVERY.length);
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Test Minuet' }).first().click();
  await h.waitForSheet(page);
  assert.equal(await page.locator('#vBarNums').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await numbered(page), EVERY);
  await context.close();

  const b = await h.openApp(browser, server.url, { init: () => { const deny = () => { throw new DOMException('blocked', 'SecurityError'); }; Storage.prototype.setItem = deny; Storage.prototype.getItem = deny; } });
  await h.addAndOpen(b.page);
  await b.page.click('#vBarNums');
  await waitNumbered(b.page, EVERY.length);
  assert.equal(await b.page.locator('#vBarNums').getAttribute('aria-pressed'), 'true');
  // Close and reopen the score: still on for this visit
  await b.page.click('#vBack');
  await b.page.locator('.score', { hasText: 'Test Minuet' }).first().click();
  await h.waitForSheet(b.page);
  await waitNumbered(b.page, EVERY.length);
  // Other viewer toggles work with blocked storage too (Note names)
  await b.page.selectOption('#vNames', 'all');
  await b.page.waitForFunction(() => [...document.querySelectorAll('#vBody .pg svg text')].some(t => /^[A-G]$/.test(t.textContent.trim())), null, { timeout: 20000 });
  await b.context.close();
});

test('Bar numbers on a sheet written out from MIDI (drawn as an image) are styled too', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await page.click('#addBtn');
  await page.setInputFiles('#file', require('node:path').join(h.FIXTURES, 'scale.mid'));
  await page.waitForFunction(() => /of music/.test(document.getElementById('midiDrop').textContent), null, { timeout: 60000 });   // MIDI read
  await page.fill('#fTitle', 'Scale');
  await page.click('#formSave');
  await page.waitForFunction(() => !document.getElementById('formScrim').classList.contains('open'), null, { timeout: 60000 });
  await page.locator('.score', { hasText: 'Scale' }).first().click();
  await h.waitForSheet(page);
  await page.click('#vBarNums');
  await page.waitForFunction(() => document.getElementById('vBarNums').getAttribute('aria-pressed') === 'true');
  await page.waitForFunction(() => { const i = document.querySelector('#vBody .pg img'); return i && /barnum/.test(decodeURIComponent(i.src)); }, null, { timeout: 30000 });
  const svg = await page.evaluate(() => decodeURIComponent(document.querySelector('#vBody .pg img').src));
  const labels = [...svg.matchAll(/<text[^>]*class="[^"]*barnum[^"]*"[^>]*>/g)].map(m => m[0]);
  assert.ok(labels.length >= 3, 'bars 2-4 numbered: ' + labels.length);
  assert.ok(labels.every(t => /font-style="italic"/.test(t) && /fill="#0E6E68"/.test(t)), 'styled inside the image');
  assert.deepEqual(page.errors, []);
  await context.close();
});
