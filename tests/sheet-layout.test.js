// Sheet layout follows the screen: on a phone the music is laid out for the phone's width (full-size notes,
// fewer bars per line) instead of a shrunken desktop page, and the Size setting makes it larger or smaller.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// Height on screen of a notehead, and how many bars the first line holds
const measure = page => page.evaluate(() => {
  const head = document.querySelector('#vBody .pg svg .vf-notehead');
  const svg = document.querySelector('#vBody .pg svg');
  return { head: head.getBoundingClientRect().height, svgW: svg.getBoundingClientRect().width };
});

async function open(width, size) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  if (size) await context.addInitScript(s => { try { localStorage.setItem('md-size', s); } catch (e) {} }, size);
  const page = await context.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
  await page.goto(server.url);
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  await h.addAndOpen(page, 'two-hands.musicxml', 'Layout');
  return { context, page };
}

test('On a phone, notes are drawn about as large as on a computer', async () => {
  const d = await open(1280); const desk = await measure(d.page); await d.context.close();
  const p = await open(390); const phone = await measure(p.page);
  assert.ok(phone.svgW <= 390, 'page fits the phone: ' + phone.svgW);
  assert.ok(phone.head > desk.head * 0.85, `notehead ${phone.head.toFixed(1)} px on the phone vs ${desk.head.toFixed(1)} px on the computer`);
  // On a phone the reading options start tucked away under Display
  assert.equal(await p.page.isVisible('#vSizeWrap'), false);
  await p.page.click('#vToolsBtn');
  assert.equal(await p.page.isVisible('#vSizeWrap'), true);
  assert.deepEqual(p.page.errors, []);
  await p.context.close();
});

test('Size: Large draws bigger notes than Medium, Small smaller; the choice is remembered', async () => {
  const m = await open(1280, 'm'); const mid = await measure(m.page);
  await m.page.selectOption('#vSize', 'l');
  await h.waitForSheet(m.page); await m.page.waitForTimeout(500);
  const large = await measure(m.page);
  assert.ok(large.head > mid.head * 1.1, `large ${large.head} vs medium ${mid.head}`);
  assert.equal(await m.page.evaluate(() => localStorage.getItem('md-size')), 'l');
  await m.context.close();
  const s = await open(1280, 's'); const small = await measure(s.page);
  assert.ok(small.head < mid.head * 0.95, `small ${small.head} vs medium ${mid.head}`);
  await s.context.close();
});

test('Turning a phone redraws the sheet for the new width', async () => {
  const { context, page } = await open(390);
  const before = await measure(page);
  await page.setViewportSize({ width: 844, height: 390 });
  // Wait for the redraw (until then the old drawing is simply stretched to the new width)
  await page.waitForFunction(({ w, hd }) => { const s = document.querySelector('#vBody .pg svg'), n = s && s.querySelector('.vf-notehead');
    return s && n && s.getBoundingClientRect().width > w + 200 && n.getBoundingClientRect().height < hd * 1.3; }, { w: before.svgW, hd: before.head }, { timeout: 20000 });
  const after = await measure(page);
  assert.ok(after.head > before.head * 0.85 && after.head < before.head * 1.2, `notes stay the same size (${before.head} -> ${after.head})`);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Display and Practice panels: closed on a phone, open on a computer, and remembered', async () => {
  const p = await open(390);
  const state = pg => pg.evaluate(() => ({ display: document.getElementById('vToolsBtn').getAttribute('aria-expanded'), practice: document.getElementById('pMoreBtn').getAttribute('aria-expanded') }));
  assert.deepEqual(await state(p.page), { display: 'false', practice: 'false' });
  assert.equal(await p.page.isVisible('#pMetro'), false);
  assert.equal(await p.page.isVisible('#pPlay'), true, 'play stays in reach');
  await p.page.click('#pMoreBtn');
  assert.equal(await p.page.isVisible('#pMetro'), true);
  // The music gets most of the phone screen with both panels closed
  await p.page.click('#pMoreBtn');
  const room = await p.page.evaluate(() => document.getElementById('vBody').getBoundingClientRect().height / window.innerHeight);
  assert.ok(room > 0.4, 'sheet area is ' + Math.round(room * 100) + '% of the screen');
  await p.context.close();

  const d = await open(1280);
  assert.deepEqual(await state(d.page), { display: 'true', practice: 'true' });
  await d.page.click('#vToolsBtn');
  assert.equal(await d.page.isVisible('#vBarNums'), false);
  assert.equal(await d.page.evaluate(() => localStorage.getItem('md-display-open')), '0');
  assert.deepEqual(d.page.errors, []);
  await d.context.close();
});
