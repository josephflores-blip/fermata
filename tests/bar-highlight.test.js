// Item 3: optional soft box around the bar being played / where the playhead is.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// Visible highlight box and the screen rects of every notehead in the score.
const state = page => page.evaluate(() => {
  const box = document.querySelector('#vBody .pg .barhi');
  const vis = !!box && getComputedStyle(box).display !== 'none' && box.getBoundingClientRect().width > 0;
  const svg = document.querySelector('#vBody .pg svg');
  const heads = [...svg.querySelectorAll('g.vf-stavenote')].map(g => g.querySelector('.vf-notehead path').getBoundingClientRect());
  return { vis, box: box && box.getBoundingClientRect().toJSON(), heads: heads.map(r => r.toJSON()) };
});
const seek = (page, sec) => page.evaluate(t => { const s = document.getElementById('pSeek'); s.value = String(t); s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); }, sec);
const inside = (r, b) => r.x + r.width / 2 >= b.x && r.x + r.width / 2 <= b.x + b.width && r.y + r.height / 2 >= b.y && r.y + r.height / 2 <= b.y + b.height;

test('Bar highlight: off by default; when on, boxes the current bar across both staves and follows the playhead', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  const btn = page.locator('#vBar');
  assert.equal(await btn.isVisible(), true);
  assert.equal(await btn.getAttribute('aria-pressed'), 'false');
  assert.equal((await state(page)).vis, false, 'no box by default');

  await page.evaluate(() => { document.querySelector('#vBody .pg svg').__marker = 1; });
  await btn.click();
  assert.equal(await btn.getAttribute('aria-pressed'), 'true');
  let s = await state(page);
  assert.ok(s.vis, 'box shown');
  // Bar 1 = right-hand notes 1-4 (heads[0..3]) and left-hand whole note; heads are drawn RH bar by bar then LH
  const inBox = s.heads.filter(r => inside(r, s.box)).length;
  assert.equal(inBox, 5, 'bar 1: 4 right-hand + 1 left-hand note inside the box, got ' + inBox);

  // Tempo 120 in 4/4: bar 3 starts at 4 s
  await seek(page, 4.3);
  await page.waitForTimeout(200);
  const s3 = await state(page);
  assert.ok(s3.box.x > s.box.x + s.box.width - 2, 'box moved right to bar 3');
  assert.equal(s3.heads.filter(r => inside(r, s3.box)).length, 5, 'bar 3 notes inside the box');
  // Bar 3 opens on C6, two ledger lines above the treble staff: the whole notehead must be inside
  const top = s3.heads.filter(r => r.x >= s3.box.x && r.x <= s3.box.x + s3.box.width).sort((a, b) => a.y - b.y)[0];
  assert.ok(top.y >= s3.box.y && top.y + top.height <= s3.box.y + s3.box.height, 'ledger-line note fully inside the box');
  // …but the box stays close to the staves (doesn't stretch over neighbouring systems)
  assert.ok(s3.box.height < 260, 'box height ' + s3.box.height);
  assert.equal(await page.evaluate(() => document.querySelector('#vBody .pg svg').__marker), 1, 'no redraw');

  await page.emulateMedia({ media: 'print' });
  assert.equal((await state(page)).vis, false, 'not printed');
  await page.emulateMedia({ media: 'screen' });

  await btn.click();
  assert.equal((await state(page)).vis, false, 'turned off');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Bar highlight is remembered and works when storage is blocked', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  await page.click('#vBar');
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Test Minuet' }).first().click();
  await h.waitForSheet(page);
  assert.equal(await page.locator('#vBar').getAttribute('aria-pressed'), 'true');
  assert.ok((await state(page)).vis);
  await context.close();

  const b = await h.openApp(browser, server.url, { init: () => { const deny = () => { throw new DOMException('blocked', 'SecurityError'); }; Storage.prototype.setItem = deny; Storage.prototype.getItem = deny; } });
  await h.addAndOpen(b.page);
  await b.page.click('#vBar');
  assert.ok((await state(b.page)).vis);
  await b.context.close();
});
