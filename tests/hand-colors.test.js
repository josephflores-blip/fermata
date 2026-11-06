// Item 2: optional colouring of right-hand (blue) and left-hand (orange) notes in the score.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// Colour of every notehead that isn't currently lit by playback, grouped by hue.
const headColors = page => page.evaluate(() => {
  const out = { blue: 0, orange: 0, black: 0, other: [] };
  document.querySelectorAll('#vBody .pg svg g.vf-stavenote').forEach(g => {
    if (/\blit[RL]\b/.test(g.getAttribute('class'))) return;
    const p = g.querySelector('.vf-notehead path'); if (!p) return;
    const [r, gg, b] = getComputedStyle(p).fill.match(/\d+/g).map(Number);
    if (b > r + 40) out.blue++; else if (r > b + 60 && gg > 40) out.orange++; else if (r < 60 && gg < 60 && b < 60) out.black++; else out.other.push([r, gg, b]);
  });
  return out;
});
const litCount = page => page.evaluate(() => ({
  R: document.querySelectorAll('#vBody .pg svg g.vf-stavenote.litR').length,
  L: document.querySelectorAll('#vBody .pg svg g.vf-stavenote.litL').length }));

test('Hand colours: off by default, colours right hand blue and left hand orange when turned on', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  const btn = page.locator('#vHands');
  assert.equal(await btn.isVisible(), true, 'Hand colours button shown for MusicXML');
  assert.equal(await btn.getAttribute('aria-pressed'), 'false');
  const off = await headColors(page);
  assert.equal(off.blue + off.orange, 0, 'plain black notes by default');

  await page.evaluate(() => { document.querySelector('#vBody .pg svg').__marker = 1; });
  await btn.click();
  assert.equal(await btn.getAttribute('aria-pressed'), 'true');
  const on = await headColors(page), lit = await litCount(page);
  // Fixture: 32 right-hand quarter notes, 8 left-hand whole notes
  assert.equal(on.blue + lit.R, 32, 'right-hand notes blue: ' + JSON.stringify(on));
  assert.equal(on.orange + lit.L, 8, 'left-hand notes orange: ' + JSON.stringify(on));
  assert.equal(on.black, 0);
  assert.equal(await page.evaluate(() => document.querySelector('#vBody .pg svg').__marker), 1, 'toggling does not redraw the score');

  // The note under the playhead (lit at the start) must stand out from the resting hand colour:
  // clearly lighter and drawn bolder.
  const look = await page.evaluate(() => {
    const lum = c => { const [r, g, b] = c.match(/\d+/g).map(Number); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const lit = document.querySelector('#vBody .pg svg g.hR.litR .vf-notehead path');
    const rest = document.querySelector('#vBody .pg svg g.hR:not(.litR) .vf-notehead path');
    if (!lit || !rest) return null;
    const a = getComputedStyle(lit), b = getComputedStyle(rest);
    return { lumGap: lum(a.fill) - lum(b.fill), litStroke: parseFloat(a.strokeWidth), restStroke: parseFloat(b.strokeWidth) };
  });
  assert.ok(look, 'a right-hand note is lit at the start of the piece');
  assert.ok(look.lumGap > 50, 'playing note is clearly lighter: ' + JSON.stringify(look));
  assert.ok(look.litStroke > look.restStroke, 'playing note is drawn bolder: ' + JSON.stringify(look));

  // Printed scores stay black
  await page.emulateMedia({ media: 'print' });
  const printed = await headColors(page);
  assert.equal(printed.blue + printed.orange, 0, 'black when printing');
  await page.emulateMedia({ media: 'screen' });

  await btn.click();
  assert.equal((await headColors(page)).blue, 0, 'turning it off removes the colours');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Hand colours setting is remembered next time a score is opened', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  await page.click('#vHands');
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Test Minuet' }).first().click();
  await h.waitForSheet(page);
  assert.equal(await page.locator('#vHands').getAttribute('aria-pressed'), 'true');
  const c = await headColors(page);
  assert.ok(c.blue > 0 && c.orange > 0, JSON.stringify(c));
  await context.close();
});

test('Hand colours still toggle when the browser blocks storage', async () => {
  const { context, page } = await h.openApp(browser, server.url, {
    init: () => { const deny = () => { throw new DOMException('blocked', 'SecurityError'); };
      Storage.prototype.setItem = deny; Storage.prototype.getItem = deny; },
  });
  await h.addAndOpen(page);
  await page.click('#vHands');
  assert.equal(await page.locator('#vHands').getAttribute('aria-pressed'), 'true');
  assert.ok((await headColors(page)).blue > 0);
  await context.close();
});

test('No Hand colours button for a single-staff part (no real left/right hands)', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'one-staff.musicxml', 'Flute Line');
  assert.equal(await page.locator('#vHands').isVisible(), false);
  const c = await headColors(page);
  assert.equal(c.blue + c.orange, 0);
  await context.close();
});
