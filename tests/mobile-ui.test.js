// Phone layout: Display and Practice options in named groups. On a phone each panel is a sheet that slides up
// over the music, just above the play controls (one at a time, the first group open); turned sideways the play
// controls fit on one row; on a computer every option shows in line as before, with no headings. Every control
// is at least 44px.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

async function open(width, height) {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
  await page.goto(server.url);
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  await h.addAndOpen(page, 'two-hands.musicxml', 'Phone');
  await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
  return { context, page };
}
const box = (page, sel) => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; }, sel);
const expanded = (page, id) => page.getAttribute('#' + id, 'aria-expanded');
// Controls on screen inside the given containers that are smaller than a fingertip
const tooSmall = (page, sels) => page.evaluate(sels => {
  const out = [];
  for (const s of sels) for (const el of document.querySelectorAll(s + ' :is(button, select, input)')) {
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const label = el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 20);
    if (r.height < 43.5 || (el.type !== 'range' && r.width < 43.5)) out.push(`${label} ${Math.round(r.width)}x${Math.round(r.height)}`);
  }
  return out;
}, sels);

test('Phone, upright: Practice and Display open as sheets above the play bar, one at a time, first group open', async () => {
  const { context, page } = await open(390, 844);
  assert.equal(await expanded(page, 'pMoreBtn'), 'false');
  assert.equal(await page.isVisible('#sheetScrim'), false);
  await page.click('#pMoreBtn');
  assert.equal(await page.isVisible('#pMore'), true);
  const sheet = await box(page, '#pMore'), bar = await box(page, '#pbar');
  assert.ok(Math.abs(sheet.bottom - bar.top) < 2, `the sheet sits on the play bar (${sheet.bottom} vs ${bar.top})`);
  assert.equal(await page.isVisible('#pMetro'), true, 'Playback starts open');
  assert.equal(await page.isVisible('#pLoop'), false, 'Practice tools start closed');
  assert.equal(await page.isVisible('#sheetScrim'), true, 'the music behind is dimmed');
  assert.deepEqual(await tooSmall(page, ['#pbar']), [], 'play bar and Practice sheet controls are at least 44px');
  // Open a group: remembered
  await page.click('#pMore .ghead[aria-controls="gTools"]');
  assert.equal(await page.isVisible('#pLoop'), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('md-grp-tools')), '1');
  // Display replaces Practice (one sheet at a time) and its Page group starts open
  await page.click('#vToolsBtn');
  assert.equal(await expanded(page, 'pMoreBtn'), 'false');
  assert.equal(await page.isVisible('#vSizeWrap'), true);
  assert.equal(await page.isVisible('#vHands'), false, 'Reading aids start closed');
  const disp = await box(page, '#vTools'), head = await box(page, '.vhead');
  assert.ok(disp.top >= head.bottom - 1, 'the sheet stays below the title bar');
  assert.deepEqual(await tooSmall(page, ['#vTools', '.vbar']), [], 'Display sheet and title bar controls are at least 44px');
  // Tapping the dimmed music closes it; the choice isn't saved as "open" for next time
  await page.click('#sheetScrim', { position: { x: 195, y: 130 } });
  assert.equal(await expanded(page, 'vToolsBtn'), 'false');
  assert.equal(await page.isVisible('#sheetScrim'), false);
  // Done closes too
  await page.click('#pMoreBtn');
  await page.click('#pMore .shead [data-close]');
  assert.equal(await expanded(page, 'pMoreBtn'), 'false');
  // The music has most of the screen
  const room = (await box(page, '#vBody')).height / 844;
  assert.ok(room > 0.6, 'sheet area is ' + Math.round(room * 100) + '% of the screen');
  // Closing the score with a sheet open leaves nothing behind
  await page.click('#pMoreBtn');
  await page.click('#vBack');
  assert.equal(await page.isVisible('#sheetScrim'), false);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Phone, sideways: play controls on one row, a slim title bar, and room for the music', async () => {
  const { context, page } = await open(844, 390);
  const play = await box(page, '#pPlay'), more = await box(page, '#pMoreBtn'), tempo = await box(page, '#pFaster');
  assert.ok(Math.abs(play.top + play.height / 2 - (more.top + more.height / 2)) < 8, 'Play and Practice share a row');
  assert.ok(Math.abs(play.top + play.height / 2 - (tempo.top + tempo.height / 2)) < 8, 'Play and tempo share a row');
  const bar = await box(page, '#pbar'), head = await box(page, '.vhead'), music = await box(page, '#vBody');
  assert.ok(bar.height < 80, 'play bar ' + Math.round(bar.height) + 'px tall');
  assert.ok(head.height < 60, 'title bar ' + Math.round(head.height) + 'px tall');
  assert.ok(music.height > 390 * 0.45, 'music area ' + Math.round(music.height) + 'px of 390');
  await page.click('#pMoreBtn');
  const sheet = await box(page, '#pMore');
  assert.ok(sheet.top >= head.bottom - 1 && Math.abs(sheet.bottom - bar.top) < 2, 'the sheet fits between the title bar and the play bar');
  assert.equal(await page.isVisible('#pMetro'), true);
  assert.deepEqual(await tooSmall(page, ['#pbar']), []);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Computer: every option shows in line, with no group headings and no sheet', async () => {
  const { context, page } = await open(1280, 900);
  assert.equal(await expanded(page, 'pMoreBtn'), 'true');
  for (const id of ['#pMetro', '#pLoop', '#pRec', '#vHands', '#vSizeWrap', '#vEdit']) assert.equal(await page.isVisible(id), true, id + ' shown');
  assert.equal(await page.isVisible('#pMore .shead'), false);
  assert.equal(await page.isVisible('#vTools .ghead[aria-controls="gAids"]'), false, 'no group headings');
  assert.equal(await page.isVisible('#sheetScrim'), false);
  // With both panels open the music keeps the room it had before the groups (headings would add a row to each)
  assert.ok((await box(page, '#vBody')).height > 300, 'room for the music');
  // The play bar sits where it always did: Play beside the position slider, tempo and hands underneath
  const play = await box(page, '#pPlay'), tempo = await box(page, '#pFaster');
  assert.ok(tempo.top > play.bottom - 4, 'tempo on the row under Play');
  assert.equal((await page.innerText('#pRH')).trim(), 'Right hand');
  // A group folded on a phone-sized window is still all there on a computer-sized one
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click('#vToolsBtn');
  await page.click('#vTools .ghead[aria-controls="gPage"]');
  assert.equal(await page.isVisible('#vSizeWrap'), false, 'Page folded in the sheet');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForFunction(() => document.getElementById('vToolsBtn').getAttribute('aria-expanded') === 'true');
  assert.equal(await page.isVisible('#vSizeWrap'), true, 'Page items shown on a computer');
  assert.equal(await page.isVisible('#sheetScrim'), false);
  assert.deepEqual(page.errors, []);
  await context.close();
});
