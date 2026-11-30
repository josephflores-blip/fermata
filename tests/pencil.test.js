// Pencil markings: drawing, saving with the score, following the bar when the layout changes, undo and eraser.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const marks = page => page.$$eval('#vBody .pg > svg.ink path', ps => ps.map(p => p.getBoundingClientRect()).map(r => ({ x: r.x, y: r.y, w: r.width, h: r.height })));
// The box of bar 2 on screen
const bar2 = page => page.evaluate(() => {
  const head = [...document.querySelectorAll('#vBody .pg svg .vf-stavenote')][4];   // a note in bar 2 (4 quarters per bar)
  const r = head.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
async function scribble(page, x, y) {
  await page.mouse.move(x - 15, y - 10); await page.mouse.down();
  for (let k = 0; k <= 10; k++) await page.mouse.move(x - 15 + k * 3, y - 10 + (k % 2) * 20);
  await page.mouse.up();
}

test('Draw with the pencil; the mark is saved, follows its bar when Size changes, and undo / eraser remove it', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'two-hands.musicxml', 'Ink');
  await page.click('#vInk');
  assert.equal(await page.isVisible('#inkBar'), true);
  const b = await bar2(page);
  await scribble(page, b.x, b.y);
  let m = await marks(page);
  assert.equal(m.length, 1, 'one stroke drawn');
  // playback position doesn't jump while drawing
  assert.equal(await page.textContent('#pCur'), '0:00');
  await page.click('#inkDone');

  // saved: reopen the score
  await page.waitForTimeout(900);
  await page.click('#vBack');
  await page.locator('.score', { hasText: 'Ink' }).first().click();
  await h.waitForSheet(page);
  m = await marks(page);
  assert.equal(m.length, 1, 'still there after reopening');

  // Large size: bar 2 moves; the mark moves with it
  await page.selectOption('#vSize', 'l');
  await h.waitForSheet(page); await page.waitForTimeout(400);
  const b2 = await bar2(page), m2 = (await marks(page))[0];
  assert.ok(Math.abs((m2.x + m2.w / 2) - b2.x) < 40 && Math.abs((m2.y + m2.h / 2) - b2.y) < 40,
    `mark stays on bar 2 (mark ${Math.round(m2.x + m2.w / 2)},${Math.round(m2.y + m2.h / 2)} vs note ${Math.round(b2.x)},${Math.round(b2.y)})`);

  // Undo, then draw again and erase it
  await page.click('#vInk');
  await page.click('#inkUndo');
  assert.equal((await marks(page)).length, 0, 'undo removes it');
  await scribble(page, b2.x, b2.y);
  assert.equal((await marks(page)).length, 1);
  await page.click('#inkBar [data-tool="erase"]');
  await page.mouse.move(b2.x - 20, b2.y); await page.mouse.down(); await page.mouse.move(b2.x + 20, b2.y, { steps: 8 }); await page.mouse.up();
  assert.equal((await marks(page)).length, 0, 'eraser removes it');
  assert.deepEqual(page.errors, []);
  await context.close();
});
