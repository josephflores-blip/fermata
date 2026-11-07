// Item 7b: optional counting ("1 & 2 &") under the right-hand notes.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const COUNT_RE = /^(\d+|&|e|a|trip|let)$/;
// Counting labels in reading order (line by line, left to right). Fingering digits are excluded by
// only taking labels below the top staff's bottom line.
const counts = page => page.evaluate(src => {
  const re = new RegExp(src);
  const svg = document.querySelector('#vBody .pg svg');
  const staffBottoms = [...svg.querySelectorAll('g.staffline')].map(g => Math.max(...[...g.querySelectorAll('path')].slice(0, 5).map(p => p.getBoundingClientRect().y)));
  return [...svg.querySelectorAll('text')]
    .filter(t => re.test(t.textContent.trim()) && !t.closest('.barnum') && !t.classList.contains('barnum'))
    .map(t => ({ t: t.textContent.trim(), r: t.getBoundingClientRect() }))
    .filter(x => staffBottoms.some(b => x.r.y > b && x.r.y < b + 60))
    .sort((a, b) => (Math.round(a.r.y / 40) - Math.round(b.r.y / 40)) || (a.r.x - b.r.x))
    .map(x => x.t);
}, COUNT_RE.source);
const waitCounts = (page, n) => page.waitForFunction(([src, k]) => { const re = new RegExp(src); return [...document.querySelectorAll('#vBody .pg svg text')].filter(t => re.test(t.textContent.trim()) && !t.classList.contains('barnum')).length >= k; }, [COUNT_RE.source, n], { timeout: 30000 });

test('Counting: off by default; on, it counts each right-hand note by its place in the bar', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'counting.musicxml', 'Counting Test');
  const btn = page.locator('#vCounting');
  assert.equal(await btn.isVisible(), true);
  assert.equal(await btn.getAttribute('aria-pressed'), 'false');
  assert.deepEqual(await counts(page), []);

  await btn.click();
  await waitCounts(page, 19);
  assert.equal(await btn.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await counts(page), [
    '3',                                   // pickup bar: a single beat-3 quarter
    '1', 'e', '&', 'a', '2', 'trip', 'let', '3',   // sixteenths, triplet, quarter
    '1', 'a', '2', '&',                    // dotted eighth + sixteenth, quarter, rest, eighth on 3&
    '1', '&', 'a', '2', '&', 'a',          // 6/8 counted in two beats
  ]);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Counting works alongside note names and skips tied-over notes; setting is remembered', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'slurs-ties.musicxml', 'Slurs Test');
  await page.click('#vCounting');
  await page.selectOption('#vNames', 'all');
  await page.waitForFunction(() => [...document.querySelectorAll('#vBody .pg svg text')].some(t => t.textContent.trim() === 'G'), null, { timeout: 30000 });
  // 3/4: bar 1 = four eighths + a tied quarter (1 & 2 & 3); bar 2 starts with the tied-over note (no count), then 2 3
  assert.deepEqual(await counts(page), ['1', '&', '2', '&', '3', '2', '3']);
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Slurs Test' }).first().click();
  await h.waitForSheet(page);
  assert.equal(await page.locator('#vCounting').getAttribute('aria-pressed'), 'true');
  await context.close();
});

test('Counting stays on its own line: not over real lyrics, not under other parts, and note names never share its row', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page, 'count-cases.musicxml', 'Count Cases');
  await page.click('#vCounting');
  await page.selectOption('#vNames', 'all');
  await page.waitForFunction(() => [...document.querySelectorAll('#vBody .pg svg text')].some(t => t.textContent.trim() === 'F'), null, { timeout: 30000 });
  const r = await page.evaluate(() => {
    const ts = [...document.querySelectorAll('#vBody .pg svg text')].map(t => ({ t: t.textContent.trim(), y: Math.round(t.getBoundingClientRect().y) }));
    return { counts: ts.filter(x => /^(\d|&|e|a|trip|let)$/.test(x.t)), names: ts.filter(x => /^[A-G][♯♭]?$/.test(x.t)), la: ts.filter(x => x.t === 'la').length };
  });
  // beat 1 has the song's word "la" (no count); beat 3's chord starts with a held note but E5 is new (counted)
  assert.deepEqual(r.counts.map(x => x.t), ['2', '3', '4'], JSON.stringify(r.counts));
  assert.equal(r.la, 1, 'the real lyric is still there');
  const countRows = new Set(r.counts.map(x => x.y));
  assert.equal(countRows.size, 1, 'all counts on one row');
  assert.ok(r.names.every(x => !countRows.has(x.y)), 'no note name on the counting row: ' + JSON.stringify(r.names));
  // nothing counted under the left-hand part (its C3 is the lowest note on the page)
  const lowest = Math.max(...r.names.map(x => x.y));
  assert.ok(r.counts.every(x => x.y < lowest - 20), 'counts are under the right hand only');
  assert.deepEqual(page.errors, []);
  await context.close();
});
