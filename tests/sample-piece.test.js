// First run: an empty library offers a built-in sample piece that opens ready to play.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

test('Try a sample piece: adds the Minuet in G and opens it, drawn and playable', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  assert.equal(await page.isVisible('#sampleBtn'), true, 'offered in the empty library');
  await page.click('#sampleBtn');
  await h.waitForSheet(page);
  assert.equal((await page.textContent('#vTitle')).trim(), 'Minuet in G');
  await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
  const r = await page.evaluate(() => ({ heads: document.querySelectorAll('#vBody .pg svg .vf-notehead').length, dur: document.getElementById('pDur').textContent }));
  assert.ok(r.heads > 80, 'the whole piece is drawn: ' + r.heads + ' notes');
  assert.match(r.dur, /^0:\d\d$/, 'playback is ready: ' + r.dur);
  await page.click('#vBack');
  const card = page.locator('.score', { hasText: 'Minuet in G' });
  assert.equal(await card.count(), 1, 'it is in the library now');
  assert.equal(await page.isVisible('#sampleBtn'), false, 'no longer offered once the library has a score');
  assert.deepEqual(page.errors, []);
  await context.close();
});
