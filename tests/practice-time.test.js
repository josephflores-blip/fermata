// Practice time: counted while a score is open and in use, shown on the library card, and the
// "Needs practice" sort. Uses Playwright's clock to move time on without waiting.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

async function openWithClock() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.clock.install();
  page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
  await page.goto(server.url);
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  return { context, page };
}
// Use the viewer for a while: a touch every 50 s keeps it counting
async function practise(page, minutes) {
  for (let s = 0; s < minutes * 60; s += 50) { await page.mouse.move(600, 400); await page.mouse.down(); await page.mouse.up(); await page.clock.runFor(50000); }
}

test('Time spent practising shows on the score card; idle time doesn\'t count', async () => {
  const { context, page } = await openWithClock();
  await h.addAndOpen(page, 'two-hands.musicxml', 'Minuet');
  await practise(page, 3);
  // then leave it open untouched for 10 minutes: no more time added
  await page.clock.runFor(600000);
  await page.click('#vBack');
  const card = page.locator('.score', { hasText: 'Minuet' }).first();
  const txt = await card.locator('.practised').textContent();
  const m = /^(\d+) min · Today$/.exec(txt.trim());
  assert.ok(m, 'card shows minutes and Today: ' + txt);
  assert.ok(+m[1] >= 3 && +m[1] <= 5, 'about 3 minutes counted, not the idle 10: ' + txt);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Needs practice sort: learning pieces first, longest since practised first', async () => {
  const { context, page } = await openWithClock();
  // Two pieces marked Learning; practise only the second
  for (const t of ['Alpha', 'Beta']) {
    await page.click('#addBtn');
    await page.setInputFiles('#file', require('node:path').join(h.FIXTURES, 'two-hands.musicxml'));
    await page.waitForFunction(() => document.getElementById('dropHelp').textContent !== 'Reading file…');
    await page.fill('#fTitle', t);
    await page.selectOption('#fStatus', 'learning');
    await page.click('#formSave');
    await page.waitForFunction(() => !document.getElementById('formScrim').classList.contains('open'), null, { timeout: 60000 });
    await page.locator('.score', { hasText: t }).first().waitFor({ timeout: 60000 });
  }
  await page.locator('.score', { hasText: 'Beta' }).first().click();
  await h.waitForSheet(page);
  await practise(page, 2);
  await page.click('#vBack');
  await page.selectOption('#sort', 'practice');
  const titles = await page.$$eval('.score h3', els => els.map(e => e.textContent));
  assert.deepEqual(titles.slice(0, 2), ['Alpha', 'Beta'], 'never-practised Alpha comes before Beta');
  assert.deepEqual(page.errors, []);
  await context.close();
});
