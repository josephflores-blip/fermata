// Page turns (keys, page-turn pedals, tapping the edges) and keyboard shortcuts in the viewer.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const scrollTop = page => page.evaluate(() => document.getElementById('vBody').scrollTop);
const settle = page => page.waitForTimeout(700);   // smooth scrolling

test('Page Down / Page Up and arrow keys turn a screen at a time, keeping some overlap', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'long-repeat.musicxml', 'Long');
  await page.locator('#vBody').click({ position: { x: 5, y: 5 } }).catch(() => {});
  const view = await page.evaluate(() => document.getElementById('vBody').clientHeight);
  await page.keyboard.press('PageDown'); await settle(page);
  const a = await scrollTop(page);
  assert.ok(a > view * 0.6 && a < view, `moved most of a screen (${a} of ${view})`);
  await page.keyboard.press('ArrowRight'); await settle(page);   // pedals often send arrows
  assert.ok(await scrollTop(page) > a + view * 0.5, 'arrow key turns too');
  await page.keyboard.press('PageUp'); await settle(page);
  near(await scrollTop(page), a, 'back one screen');
  await page.keyboard.press('Home'); await settle(page);
  assert.equal(await scrollTop(page), 0);
  assert.deepEqual(page.errors, []);
  await context.close();
});
function near(a, b, msg) { assert.ok(Math.abs(a - b) < 4, `${msg}: ${a} vs ${b}`); }

test('Tap edges to turn: off by default; when on, tapping the right edge turns forward, left edge back', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'long-repeat.musicxml', 'Long');
  assert.equal(await page.getAttribute('#vTapTurn', 'aria-pressed'), 'false');
  await page.click('#vTapTurn');
  assert.equal(await page.evaluate(() => localStorage.getItem('md-tapturn')), '1');
  const box = await page.locator('#pages').boundingBox();
  await page.mouse.click(box.x + box.width * 0.95, box.y + 200); await settle(page);
  const a = await scrollTop(page);
  assert.ok(a > 100, 'turned forward: ' + a);
  // the tap moved the page under the pointer, so tap the left edge where the music now is
  const b2 = await page.locator('#pages').boundingBox();
  const y = Math.max(b2.y, 0) + 300;
  await page.mouse.click(b2.x + b2.width * 0.05, y); await settle(page);
  assert.ok(await scrollTop(page) < a - 100, 'turned back');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Shortcuts: ? lists them, + and − change tempo, M metronome, L loop, D hides Display', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'two-hands.musicxml', 'Keys');
  await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
  await page.keyboard.press('?');
  assert.equal(await page.isVisible('#keysScrim .panel'), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#keysScrim .panel'), false);
  const bpm = async () => +(await page.textContent('#pBpm'));
  const b0 = await bpm();
  await page.keyboard.press('+'); await page.keyboard.press('+');
  assert.equal(await bpm(), b0 + 2);
  await page.keyboard.press('-');
  assert.equal(await bpm(), b0 + 1);
  await page.keyboard.press('m');
  assert.equal(await page.getAttribute('#pMetro', 'aria-pressed'), 'true');
  await page.keyboard.press('l');
  assert.equal(await page.getAttribute('#pLoop', 'aria-pressed'), 'true');
  await page.keyboard.press('d');
  assert.equal(await page.getAttribute('#vToolsBtn', 'aria-expanded'), 'false');
  // typing in a field doesn't trigger shortcuts
  await page.keyboard.press('d');
  await page.focus('#loopA'); await page.keyboard.press('m');
  assert.equal(await page.getAttribute('#pMetro', 'aria-pressed'), 'true');
  assert.deepEqual(page.errors, []);
  await context.close();
});
