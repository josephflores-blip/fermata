// Item 7a: note names Off / Ledger-line notes only / All notes, in larger type.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// Note-name labels drawn in the score: text, size, and size of one staff space for comparison.
const names = page => page.evaluate(() => {
  const ts = [...document.querySelectorAll('#vBody .pg svg text')].filter(t => /^[A-G][♯♭𝄪𝄫]?$/.test(t.textContent.trim()));
  const lines = [...document.querySelectorAll('#vBody .pg svg g.staffline path')].slice(0, 2).map(p => p.getBBox().y);
  return { list: ts.map(t => t.textContent.trim()), size: ts.length ? parseFloat(getComputedStyle(ts[0]).fontSize) : 0, space: lines[1] - lines[0] };
});
const pick = async (page, mode, count) => {
  await page.selectOption('#vNames', mode);
  await page.waitForFunction(n => [...document.querySelectorAll('#vBody .pg svg text')].filter(t => /^[A-G][♯♭𝄪𝄫]?$/.test(t.textContent.trim())).length === n, count, { timeout: 30000 });
};

test('Note names: Off by default; "Ledger-line notes" names only notes above/below the staves; "All notes" names every note, larger', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  assert.equal(await page.locator('#vNames').isVisible(), true);
  assert.equal(await page.inputValue('#vNames'), 'off');
  assert.equal((await names(page)).list.length, 0);

  // Fixture ledger-line notes (treble): A5 in bar 2; C6, B5, A5 in bar 3. Nothing in the bass needs ledger lines.
  await pick(page, 'ledger', 4);
  const l = await names(page);
  assert.deepEqual(l.list.slice().sort(), ['A', 'A', 'B', 'C']);


  await pick(page, 'all', 40);   // 32 right-hand + 8 left-hand notes
  const a = await names(page);
  assert.ok(a.size >= 2.5 * a.space);
  assert.ok(a.list.includes('F♯'), 'sharps shown');

  await pick(page, 'off', 0);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Ledger-line names follow each staff\'s clef', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  // Treble: C4 (ledger below), E4 (bottom line), G5 (space above top line). Bass: E2 (ledger below), A2 (on staff), C4 (ledger above).
  await h.addAndOpen(page, 'ledger-clefs.musicxml', 'Ledger Test');
  await pick(page, 'ledger', 3);
  assert.deepEqual((await names(page)).list.slice().sort(), ['C', 'C', 'E'], 'treble C4, bass E2 and bass C4');
  await context.close();
});

test('Ledger-line names work on MIDI-generated sheets', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  // scale.mid: C4 D4 E4 F4 G4 A4 B4 C5, twice; written out in treble clef, so only middle C (C4) needs a ledger line
  await page.click('#addBtn');
  await page.setInputFiles('#file', path.join(h.FIXTURES, 'scale.mid'));
  await page.waitForFunction(() => /of music/.test(document.getElementById('midiDrop').textContent), null, { timeout: 30000 });
  await page.fill('#fTitle', 'Scale');
  await page.click('#formSave');
  await page.waitForFunction(() => !document.getElementById('formScrim').classList.contains('open'), null, { timeout: 60000 });
  await page.locator('.score', { hasText: 'Scale' }).first().click();
  await h.waitForSheet(page);
  assert.equal(await page.locator('#vNames').isVisible(), true);
  await page.selectOption('#vNames', 'ledger');
  // MIDI sheets are drawn as images: read the names from the image's SVG
  await page.waitForFunction(() => { const i = document.querySelector('#vBody .pg img'); return i && />C</.test(decodeURIComponent(i.src)); }, null, { timeout: 30000 });
  const svg = await page.evaluate(() => decodeURIComponent(document.querySelector('#vBody .pg img').src));
  const found = [...svg.matchAll(/<text[^>]*>([A-G][♯♭]?)<\/text>/g)].map(m => m[1]);
  assert.deepEqual([...new Set(found)], ['C'], 'only C4 is named: ' + found);
  assert.equal(found.length, 2, 'both C4s: ' + found);
  await context.close();
});

test('Note names choice is remembered (old on/off setting still means "All notes")', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: () => { if (!localStorage.getItem('md-names')) localStorage.setItem('md-names', '1'); } });
  await h.addAndOpen(page);
  assert.equal(await page.inputValue('#vNames'), 'all');
  await page.waitForFunction(() => [...document.querySelectorAll('#vBody .pg svg text')].filter(t => /^[A-G][♯♭]?$/.test(t.textContent.trim())).length === 40, null, { timeout: 30000 });
  await pick(page, 'ledger', 4);
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Test Minuet' }).first().click();
  await h.waitForSheet(page);
  assert.equal(await page.inputValue('#vNames'), 'ledger');
  await context.close();
});
