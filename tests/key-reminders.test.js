// Item 4: optional reminder marks on notes that are sharp/flat only because of the key signature.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// Visible reminder marks, and for each the index of the notehead it belongs to: like a printed accidental, a
// mark sits just left of its note, so its note is the nearest head starting to the right of the mark's middle.
// (With the handwritten music font the notes sit closer together, so the previous note can be as near.)
// OSMD draws each line of music right hand first (all its notes), then the left hand.
// First line = bars 1-5: right-hand notes are heads 0-19, left-hand notes 20-24.
const marks = page => page.evaluate(() => {
  const heads = [...document.querySelectorAll('#vBody .pg svg g.vf-stavenote')].map(g => g.querySelector('.vf-notehead path').getBoundingClientRect());
  return [...document.querySelectorAll('#vBody .pg svg .ksmark')]
    .filter(m => getComputedStyle(m).display !== 'none' && m.getBoundingClientRect().width > 0)
    .map(m => {
      const r = m.getBoundingClientRect(), cx = r.x + r.width / 2, cy = r.y + r.height / 2;
      let best = -1, bd = 1e9;
      heads.forEach((hd, i) => {
        if (hd.x + hd.width / 2 < cx) return;
        const d = Math.hypot(hd.x + hd.width / 2 - cx, hd.y + hd.height / 2 - cy); if (d < bd) { bd = d; best = i; }
      });
      return { head: best, dist: Math.round(bd), text: m.textContent };
    });
});

test('Key reminders: off by default; marks only the notes sharpened by the key signature', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  const btn = page.locator('#vKeySig');
  assert.equal(await btn.isVisible(), true);
  assert.equal(await btn.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await marks(page), [], 'no marks by default');

  await page.evaluate(() => { document.querySelector('#vBody .pg svg').__marker = 1; });
  await btn.click();
  assert.equal(await btn.getAttribute('aria-pressed'), 'true');
  const m = await marks(page);
  // G major: F#5 bar 2 beat 2 (head 5), F#5 bar 4 beat 1 (head 12), F#4 bar 5 beat 4 (head 19).
  // Bar 6 has written accidentals (F♮, F carried, F♯ written, F♯ carried): no marks there.
  assert.deepEqual(m.map(x => x.head).sort((a, b) => a - b), [5, 12, 19], JSON.stringify(m));
  m.forEach(x => { assert.equal(x.text.replace(/[()]/g, ''), '♯'); assert.ok(x.dist < 30, 'mark sits next to its note: ' + x.dist + 'px'); });
  assert.equal(await page.evaluate(() => document.querySelector('#vBody .pg svg').__marker), 1, 'no redraw');

  await page.emulateMedia({ media: 'print' });
  assert.deepEqual(await marks(page), [], 'not printed');
  await page.emulateMedia({ media: 'screen' });
  await btn.click();
  assert.deepEqual(await marks(page), [], 'turned off');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Key reminders: no button for a piece in C major (nothing to remind)', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'one-staff.musicxml', 'Flute Line');
  assert.equal(await page.locator('#vKeySig').isVisible(), false);
  await context.close();
});

test('Key reminders are remembered between visits', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  await page.click('#vKeySig');
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Test Minuet' }).first().click();
  await h.waitForSheet(page);
  await page.waitForFunction(() => document.querySelectorAll('#vBody .pg svg .ksmark').length > 0, null, { timeout: 10000 });
  assert.equal((await marks(page)).length, 3);
  await context.close();
});

// For each visible mark: its note group, how many heads that group has, whether an accidental is
// printed beside the head the mark lines up with (left of it and taller than it), and which head that is
// (0 = lowest on the page), plus the group's x position.
const markInfo = page => page.evaluate(() => [...document.querySelectorAll('#vBody .pg svg .ksmark')]
  .filter(m => getComputedStyle(m).display !== 'none')
  .map(m => {
    const g = m.closest('g.vf-stavenote'), r = m.getBoundingClientRect(), cy = r.y + r.height * 0.6;
    const heads = [...g.querySelectorAll('.vf-notehead path')].map(p => p.getBoundingClientRect()).sort((a, b) => (b.y + b.height / 2) - (a.y + a.height / 2));
    let near = 0; heads.forEach((hd, i) => { if (Math.abs(hd.y + hd.height / 2 - cy) < Math.abs(heads[near].y + heads[near].height / 2 - cy)) near = i; });
    const hd = heads[near], hy = hd.y + hd.height / 2;
    const printedAcc = [...g.querySelectorAll('.vf-modifiers path')].map(p => p.getBoundingClientRect())
      .some(a => a.height > hd.height * 1.3 && a.x + a.width <= hd.x + 1 && a.y <= hy && a.y + a.height >= hy);
    return { heads: heads.length, near, printedAcc, x: Math.round(g.getBoundingClientRect().x) };
  }));

test('Key reminders follow engraving rules: voices in time order, per staff, no mark beside a printed sharp, right chord tone', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'key-cases.musicxml', 'Voices Test');
  await page.click('#vKeySig');
  const m = await markInfo(page);
  // bar 1: voice-2 F#4 on beat 1 (written after a beat-3 F♮ in the file) + left-hand F#3, both on beat 1;
  // bar 2: both F#4s (the right-hand one's written courtesy sharp isn't drawn by the renderer, so it gets a reminder);
  // bar 3: the F#4 in the D–F#–A chord
  assert.equal(m.length, 5, JSON.stringify(m));
  assert.ok(m.every(x => !x.printedAcc), 'never beside a printed accidental: ' + JSON.stringify(m));
  const left = Math.min(...m.map(x => x.x));
  assert.equal(m.filter(x => x.x - left < 6).length, 2, 'beat 1 of bar 1 marked in BOTH staves (voice order): ' + JSON.stringify(m));
  const chord = m.filter(x => x.heads === 3);
  assert.equal(chord.length, 1);
  assert.equal(chord[0].near, 1, 'mark lines up with the middle (F#) notehead of the chord');
  await context.close();
});

test('Key reminders stay correct after transposing (written accidentals are dropped by transposition)', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  await page.click('#vKeySig');
  const val = await page.evaluate(() => [...document.querySelectorAll('#vTrans option')].find(o => /A major/.test(o.textContent)).value);
  await page.selectOption('#vTrans', val);
  // Wait for the transposed drawing's own marks (the old drawing's marks can still be on screen for a moment)
  await page.waitForFunction(() => /A major/.test((document.querySelector('#vTrans option:checked')?.textContent || '')) && document.querySelectorAll('#vBody .pg svg .ksmark').length === 8, null, { timeout: 30000 });
  const m = await markInfo(page);
  // A major (F#, C#, G#): B->C# x4 (bars 1,3,5,7), E->F# x1 (bar 4), F#->G# x3 (bars 2,4,5).
  // Bar 6 (G♮ G♮ G# G#, the sharps following a natural) gets none.
  assert.equal(m.length, 8, JSON.stringify(m));
  assert.ok(m.every(x => !x.printedAcc), 'never beside a printed accidental');
  assert.deepEqual(page.errors, []);
  await context.close();
});
