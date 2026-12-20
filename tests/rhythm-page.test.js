// The Sight-read page (it replaced the Rhythm page, at the same button): a ladder of levels that each change one
// thing, made-up pieces for them, and a run: a timed look, a count-in, once through with no pausing, an honest
// self-check, then the result. Also Test out, the levels list, the Learn shelf, the warm-up, Check me (timing
// only), progress kept in the backup (even with no scores), and the whole piece on an iPhone screen.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { firefox } = require('playwright');
const h = require('./helpers');

let server, browser, page;
before(async () => {
  server = await h.startServer();
  browser = await firefox.launch({ headless: !process.env.HEADED, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.autoplay.default': 0 } });
  ({ page } = await h.openApp(browser, server.url));
});
after(async () => { if (browser) await browser.close(); if (server) server.stop(); });

const phase = () => page.getAttribute('#rhPanel', 'data-phase');
const state = () => page.evaluate(() => { const s = window.FermataSight.state(); return { phase: s.phase, level: s.level, seed: s.seed, bpm: s.bpm, warm: s.warm, meter: s.piece && s.piece.meter, bars: s.piece && s.piece.bars }; });
const prog = () => page.evaluate(() => JSON.parse(localStorage.getItem('md-sr-prog') || '{}'));
async function waitPiece(L) {
  await page.waitForFunction(L => {
    const s = window.FermataSight.state();
    return s.level === L && document.getElementById('viewer').classList.contains('open') && document.querySelector('#pages .pg svg') && s.layout && s.layout.length;
  }, L, { timeout: 60000 });
  await page.waitForTimeout(250);
}
async function closeCard() { if (await page.isVisible('#srLearnScrim.open')) await page.click('#srLearnClose'); }
// A piece number at this level whose piece is in 2/4 (the quickest run)
const quickSeed = L => page.evaluate(L => { for (let s = 1; s < 3000; s++) { const p = window.FermataSight.piece({ level: L, seed: s }); if (p.meter === '2/4' && p.hand !== 'both') return s; } return 1; }, L);
async function setSeed(L, s) {
  await page.fill('#rhSeed', String(s)); await page.locator('#rhSeed').dispatchEvent('change');
  await page.waitForFunction(s => window.FermataSight.state().seed === s, s); await waitPiece(L);
}
async function answer(answers) {
  await page.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'check', null, { timeout: 60000 });
  for (let i = 0; i < 3; i++) await page.locator('#srCheckQs .srq').nth(i).locator(`[data-a="${answers[i] ? 1 : 0}"]`).click();
  await page.click('#srDone');
  assert.equal(await phase(), 'result');
}
async function run(answers) {
  await page.click('#srStart');
  assert.equal(await phase(), 'look');
  await page.click('#srGo');
  await answer(answers);
}

test('The ladder: 175 levels, all built, each changing one thing; hands together 1 after the G position; tempo limits only rise', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataSight, L = F.levels, out = [];
    for (let i = 1; i < L.length; i++) {
      const a = L[i - 1].st, b = L[i].st, ch = [];
      if (a.cap !== b.cap) ch.push('cap'); ['N', 'F', 'C', 'L'].forEach(k => { if (a[k] !== b[k]) ch.push(k); });
      new Set([...Object.keys(a.it), ...Object.keys(b.it)]).forEach(k => { if (a.it[k] !== b.it[k]) ch.push(k); });
      out.push({ L: i + 1, ch, capUp: b.cap >= a.cap });
    }
    const ht1 = L.filter(l => l.id === 'ht1').map(l => l.L), gpos = L.filter(l => l.id === 'gpos').map(l => l.L);
    return { max: F.max, built: F.built, out, ht1, gpos, start: L.map(l => [l.st.cap, F.startBpm(l.L)]), phases: L.map(l => l.ph).join('') };
  });
  assert.equal(r.max, 175); assert.equal(r.built, 175);
  for (const x of r.out) { assert.equal(x.ch.length, 1, 'level ' + x.L + ' changes ' + x.ch); assert.ok(x.capUp); }
  assert.deepEqual(r.ht1, [42, 43, 44]); assert.ok(r.gpos[2] < r.ht1[0], 'hands together comes after the G position');
  r.start.forEach(([cap, s]) => assert.equal(s, Math.max(52, cap - 12)));
  assert.match(r.phases, /^A{53}B+C+$/);
});

test('Pieces, levels 1-53: full bars, the right staves and notes, ending on the key note, the new thing in the right number of bars', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataSight, NAT = [0, 2, 4, 5, 7, 9, 11], out = [];
    for (let level = 1; level <= 53; level++) for (let seed = 1; seed <= 16; seed++) {
      const p = F.piece({ level, seed }), lv = F.level(level);
      const doc = new DOMParser().parseFromString(p.xml, 'application/xml');
      if (doc.querySelector('parsererror')) { out.push({ level, seed, error: 'parse' }); continue; }
      const beats = +doc.querySelector('time beats').textContent, bt = +doc.querySelector('time beat-type').textContent;
      const div = +doc.querySelector('divisions').textContent, barLen = beats * div * 4 / bt;
      const staves = +(doc.querySelector('staves') || { textContent: 1 }).textContent;
      const sums = new Set();
      doc.querySelectorAll('measure').forEach(m => {
        const per = {}; m.querySelectorAll('note').forEach(n => { const st = (n.querySelector('staff') || { textContent: '1' }).textContent; per[st] = (per[st] || 0) + +n.querySelector('duration').textContent; });
        Object.values(per).forEach(v => sums.add(v));
      });
      const midi = n => { const q = n.querySelector('pitch'); return 12 * (+q.querySelector('octave').textContent + 1) + NAT['CDEFGAB'.indexOf(q.querySelector('step').textContent)]; };
      const notes = [...doc.querySelectorAll('note')].filter(n => !n.querySelector('rest'));
      const top = notes.filter(n => !n.querySelector('staff') || n.querySelector('staff').textContent === '1').map(midi);
      out.push({ level, seed, bars: doc.querySelectorAll('measure').length, sums: [...sums], barLen, staves, hand: p.hand, pos: p.pos,
        last: top[top.length - 1], max: Math.max(...top), min: Math.min(...top), tempo: +doc.querySelector('sound[tempo]').getAttribute('tempo'),
        start: F.startBpm(level), same: F.piece({ level, seed }).xml === p.xml, kind: lv.kind, per: lv.per, ramp: lv.ramp, newBars: p.newBars.length });
    }
    return out;
  });
  for (const x of r) {
    assert.ok(!x.error, JSON.stringify(x));
    assert.equal(x.bars, 4); assert.deepEqual(x.sums, [x.barLen], 'full bars ' + JSON.stringify(x));
    assert.equal(x.same, true); assert.equal(x.tempo, x.start);
    assert.equal(x.staves, x.hand === 'both' ? 2 : 1);
    assert.equal(x.last % 12, x.pos === 'G' ? 7 : 0, 'ends on the key note ' + JSON.stringify(x));
    if (x.hand === 'L') assert.ok(x.min >= 43 && x.max <= 55, 'left hand range ' + JSON.stringify(x));
    else assert.ok(x.min >= 60 && x.max <= 74, 'right hand range ' + JSON.stringify(x));
    if (x.kind === 'new' && x.per !== 'piece' && x.ramp < 3) assert.equal(x.newBars, x.ramp, 'new thing in ' + x.ramp + ' of 4 bars: ' + JSON.stringify(x));
  }
  assert.ok(r.filter(x => x.level < 42).every(x => x.hand !== 'both'), 'both hands only from level 42');
  assert.ok(r.filter(x => x.level >= 42 && x.level <= 44).some(x => x.hand === 'both'));
  assert.ok(r.filter(x => x.level <= 20).every(x => x.pos === 'C'), 'C position first');
});

test('The page: the Sight-read button, a one-time placement from the old Rhythm level, the first card, levels by slider, − / + and the list', async () => {
  await page.evaluate(() => localStorage.setItem('md-rh-level', '6'));
  assert.equal((await page.textContent('#rhBtn')).trim(), 'Sight-read');
  await page.click('#rhBtn');
  await waitPiece(1);
  assert.equal(await page.textContent('#vTitle'), 'Sight-reading');
  assert.equal(await page.textContent('#vBy'), 'Level 1 of 175');
  // The first level's card opens by itself, once
  await page.waitForSelector('#srLearnScrim.open');
  assert.equal(await page.textContent('#srCardTitle'), 'The staff and the treble clef');
  await page.click('#srLearnClose');
  // Placement from the old page's level 6 (G and F positions)
  assert.equal(await page.isVisible('#srPlace'), true);
  assert.match(await page.textContent('#srPlaceMsg'), /level 6 of the old Rhythm page\. Level 29 here/);
  await page.click('#srPlaceNo');
  assert.equal(await page.isVisible('#srPlace'), false);
  assert.equal(await page.isVisible('#pPlay'), false, 'no play button: a run is the only way to play it');
  assert.equal(await page.isVisible('#loopRow'), false);
  assert.match(await page.textContent('#rhLevelName'), /^Level 1 of 175 · Right hand, C D E/);
  assert.equal(await page.isDisabled('#rhEasier'), true);
  assert.equal(await page.textContent('#srBpm'), '52');
  // + opens level 2 and its card
  await page.click('#rhHarder'); await waitPiece(2);
  await page.waitForSelector('#srLearnScrim.open');
  assert.equal(await page.textContent('#srCardTitle'), 'Whole, half and quarter notes');
  await page.click('#srLearnClose');
  assert.match(await page.textContent('#rhLevelName'), /^Level 2 of 175 · New: Quarter notes · in 1 of 4 bars/);
  await page.$eval('#rhLevel', el => { el.value = '12'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await waitPiece(12); await page.waitForTimeout(400); await closeCard();
  // The same number gives the same piece
  const s0 = (await state()).seed;
  const xml0 = await page.evaluate(() => window.FermataSight.state().piece.xml);
  await page.click('#rhNew'); await page.waitForFunction(s => window.FermataSight.state().seed !== s, s0); await waitPiece(12);
  await page.click('.sropts summary');
  await setSeed(12, s0);
  assert.equal(await page.evaluate(() => window.FermataSight.state().piece.xml), xml0);
  await page.click('.sropts summary');
  // The levels list: every level, all open; tap one to go there
  await page.click('#srLevels');
  assert.equal(await page.locator('#srLvList .srlv').count(), 175);
  assert.equal(await page.locator('#srLvList .srlv:disabled').count(), 0);
  assert.deepEqual(await page.locator('#srLvList h3').allTextContents(), ['Levels 1–53', 'Levels 54–117: notes beyond the hand position, sharps and flats, keys, dynamics',
    'Levels 118–175: articulation, pedal, repeats and road maps, harder rhythms, all the keys']);
  assert.match(await page.textContent('#srLvList .srlv.here'), /^12/);
  await page.locator('#srLvList .srlv').nth(52).click();
  await waitPiece(53); await page.waitForTimeout(400); await closeCard();
  assert.equal(await page.isVisible('#srLvScrim.open'), false);
  assert.equal(await page.evaluate(() => localStorage.getItem('md-sr-level')), '53');
  assert.equal(await page.isDisabled('#rhHarder'), false);
});

test('A run: the look (timer, checklist, tap the hardest bar), then locked play with cover; End run takes two taps and doesn\'t count', async () => {
  await page.evaluate(() => { const o = JSON.parse(localStorage.getItem('md-sr-opts') || '{}'); o.cover = 'after'; o.look = 15; localStorage.setItem('md-sr-opts', JSON.stringify(o)); });
  await page.evaluate(() => document.getElementById('rhBtn').click());   // opening the page again reads the options
  await page.waitForTimeout(500); await waitPiece(53);
  await page.click('.sropts summary');
  assert.equal(await page.inputValue('#srCover'), 'after');
  await setSeed(53, 1);
  await page.click('.sropts summary');
  await page.click('#srStart');
  assert.equal(await phase(), 'look');
  assert.match(await page.textContent('#srTimer'), /^1[45] s$/);
  assert.equal(await page.locator('#srChips .srchip').count(), 4);
  await page.locator('#srChips [data-chip="time"]').click();
  assert.match(await page.textContent('#srChipNote'), /beats in a bar/);
  // Tap bar 2 on the music: it's outlined as the hardest
  const b = await page.evaluate(() => { const L = window.FermataSight.state().layout[1], r = document.querySelector('#pages .pg').getBoundingClientRect(); return { x: r.left + (L.x0 + L.x1) / 2 * r.width, y: r.top + (L.y0 + L.y1) / 2 * r.height }; });
  await page.mouse.click(b.x, b.y);
  assert.equal(await page.getAttribute('.srbox.hard', 'data-bar'), '1');
  // Space doesn't play the piece before you've read it
  await page.keyboard.press(' ');
  await page.waitForTimeout(400);
  assert.equal(await phase(), 'look');
  await page.click('#srGo');
  assert.equal(await phase(), 'play');
  assert.equal(await page.evaluate(() => document.body.classList.contains('sr-run')), true);
  assert.equal(await page.isVisible('#vBack'), false, 'no leaving mid-run but End run');
  await page.waitForFunction(() => /^Bar 2 of 4/.test(document.getElementById('rhMsg').textContent), null, { timeout: 30000 });
  await page.waitForTimeout(300);
  // Cover (after): bar 1 hidden once bar 2 starts, not bar 2
  assert.deepEqual(await page.$$eval('.srbox.cover', els => els.map(e => e.dataset.bar)), ['0']);
  // Keys and taps on the music don't pause or seek
  await page.keyboard.press(' '); await page.mouse.click(b.x, b.y);
  await page.waitForTimeout(300);
  assert.equal(await phase(), 'play');
  assert.match(await page.textContent('#rhMsg'), /^Bar [23] of 4/);
  const runs = (await prog()).runs || 0;
  await page.click('#srEnd');
  assert.equal(await phase(), 'play', 'one tap only arms it');
  assert.match(await page.textContent('#srEnd'), /Tap again/);
  await page.click('#srEnd');
  assert.equal(await phase(), 'ready');
  assert.equal(await page.locator('.srbox').count(), 0);
  assert.equal((await prog()).runs || 0, runs, 'an ended run doesn\'t count');
  assert.equal(await page.isVisible('#vBack'), true);
});

test('Results: 3 passes in a row suggest the next level, a 5th pass offers Check me, Faster goes up 4, practice doesn\'t count, Test out skips', async () => {
  await page.click('.sropts summary');
  await page.selectOption('#srCover', 'off');
  await page.click('.sropts summary');
  // Two passes already somewhere else, so this level's third pass is the 5th in all. (The app keeps settings in
  // memory once read, so set them, then load the page afresh.)
  await page.evaluate(() => { localStorage.setItem('md-sr-prog', JSON.stringify({ lv: { 50: { streak: 0, passes: 2, runs: 2 } }, passes: 2, runs: 2 })); localStorage.setItem('md-sr-level', '52'); });
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  await page.click('#rhBtn');
  await waitPiece(52); await page.waitForTimeout(400); await closeCard();
  assert.equal(await page.inputValue('#srCover'), 'off');
  const L = 52, q = await quickSeed(L);
  await page.click('.sropts summary'); await setSeed(L, q); await page.click('.sropts summary');
  await run([true, false, true]);
  assert.match(await page.textContent('#srVerdict'), /^Not yet/);
  assert.equal(await page.isVisible('#srFaster'), false, 'Faster only after a pass');
  for (let i = 1; i <= 3; i++) {
    await page.click('#srBack');
    await run([true, true, true]);
    assert.match(await page.textContent('#srVerdict'), new RegExp('^Pass: ' + i + ' in a row at level 52'));
    assert.equal(await page.isVisible('#rhSuggest'), i === 3);
    assert.equal(await page.isVisible('#srReality'), i === 3, 'reality check on the 5th pass in all');
  }
  // The suggestion: a knowledge check first, which can be skipped
  assert.match(await page.textContent('#rhSuggestMsg'), /^3 passes in a row\. Before level 53: a quick knowledge check/);
  assert.equal(await page.isVisible('#rhKc'), true);
  assert.equal(await page.textContent('#rhUp'), 'Skip, go up');
  let p = await prog();
  assert.deepEqual([p.lv[L].streak, p.lv[L].passes, p.lv[L].runs, p.lv[L].done, p.passes, p.runs], [3, 3, 4, 1, 5, 6]);
  assert.equal(p.sess.runs, 4);
  await page.click('#srRealityNo');
  await page.click('#rhStay');
  // Faster: the next piece 4 BPM quicker, remembered for the level
  const bpm = (await state()).bpm;
  assert.equal(await page.textContent('#srFaster'), 'Faster: ' + (bpm + 4) + ' BPM');
  await page.click('#srFaster');
  await page.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'look', null, { timeout: 60000 });
  assert.equal((await state()).bpm, bpm + 4);
  assert.equal((await prog()).lv[L].bpm, bpm + 4);
  await page.click('#srCancel');
  // Play again is practice: it doesn't count
  await page.click('.sropts summary'); await setSeed(L, q); await page.click('.sropts summary');
  await run([true, true, true]);
  await page.click('#srAgain');
  assert.equal(await phase(), 'play', 'practice goes straight in, no look');
  await answer([true, true, true]);
  assert.match(await page.textContent('#srVerdict'), /Practice runs don’t count/);
  assert.equal((await prog()).lv[L].runs, 5);
  // Test out: one pass and the level's done
  await page.click('#srBack');
  await page.click('#srLevels'); await page.locator('#srLvList .srlv').nth(50).click(); await waitPiece(51); await page.waitForTimeout(400); await closeCard();
  await page.click('.sropts summary'); await setSeed(51, await quickSeed(51)); await page.click('.sropts summary');
  await page.click('#srTest');
  assert.match(await page.textContent('#srLookHead'), /^Test out/);
  await page.click('#srGo');
  await answer([true, true, true]);
  assert.match(await page.textContent('#srVerdict'), /tested out of level 51/);
  assert.match(await page.textContent('#rhSuggestMsg'), /^Before level 52: a quick knowledge check/);
  p = await prog();
  assert.deepEqual([p.lv[51].done, p.lv[51].tested], [1, 1]);
  await page.click('#rhUp'); await waitPiece(52); await page.waitForTimeout(400); await closeCard();
  assert.match(await page.textContent('#srProg'), /Level 52 done ✓/);
});

test('Warm-up: three short pieces that don\'t touch the streak, then it\'s done for the day', async () => {
  const keep = x => ({ streak: x.streak, passes: x.passes, runs: x.runs, done: x.done }), was = keep((await prog()).lv[52]);
  await page.click('#srWarm');
  for (let i = 0; i < 3; i++) {
    await page.waitForFunction(i => { const s = window.FermataSight.state(); return s.warm && s.warm.i === i && document.getElementById('rhPanel').dataset.phase === 'look'; }, i, { timeout: 60000 });
    assert.equal((await state()).bars, 2); assert.equal(await page.textContent('#vBy'), 'Warm-up ' + (i + 1) + ' of 3');
    await page.click('#srGo');
    await answer([true, true, true]);
    assert.match(await page.textContent('#srVerdict'), i < 2 ? /Warm-up \d of 3 done/ : /Warm-up done for today/);
    await page.click('#srNext');
  }
  await waitPiece(52);
  assert.equal((await state()).warm, null);
  const p = await prog();
  assert.deepEqual(keep(p.lv[52]), was, 'the level\'s streak and passes are untouched');
  assert.equal(p.warm, p.day);
  assert.equal(await page.textContent('#srWarm'), 'Warm-up ✓');
});

test('Learn: every card open from the start, with an example, Hear it and a quiz', async () => {
  await page.$eval('#rhLevel', el => { el.value = '1'; el.dispatchEvent(new Event('change')); });
  await waitPiece(1); await page.waitForTimeout(400); await closeCard();
  await page.click('#srLearn');
  assert.equal(await page.locator('#srLearnItems .srcarditem').count(), 39, '34, and 5 ragtime cards for the Course (phase 2)');
  await page.locator('#srLearnItems .srcarditem', { hasText: 'Dynamics' }).click();
  assert.equal(await page.textContent('#srCardTitle'), 'Dynamics: pp to ff');
  await page.waitForSelector('#srCardEx svg', { timeout: 30000 });
  assert.deepEqual(await page.$$eval('#srCardHear button', bs => bs.map(b => b.textContent)), ['pp', 'p', 'mp', 'mf', 'f', 'ff', 'All six, soft to loud']);
  await page.locator('#srCardHear button').nth(4).click();
  assert.equal(await page.textContent('#srCardHear button.on'), 'Stop');
  await page.locator('#srCardHear button.on').click();
  assert.equal(await page.locator('#srCardHear button.on').count(), 0);
  assert.equal(await page.textContent('#srQuizQ'), 'Which was louder, 1 or 2?');
  await page.click('#srQuizPlay');
  await page.locator('#srQuizOpts button').first().click();
  assert.match(await page.textContent('#srQuizMsg'), /^(Right!|Not quite: it was 2\.) \d of 1 right\./);
  assert.equal(await page.locator('#srQuizOpts .right').count(), 1);
  await page.click('#srQuizNext');
  assert.equal(await page.locator('#srQuizOpts .right, #srQuizOpts .wrong').count(), 0);
  // Back to the list; Escape closes
  await page.click('#srCardBack');
  assert.equal(await page.isVisible('#srLearnList'), true);
  await page.locator('#srLearnItems .srcarditem', { hasText: 'Crescendo' }).click();
  assert.equal(await page.isVisible('#srQuiz'), true);
  await page.keyboard.press('Escape');
  assert.equal(await page.isVisible('#srLearnScrim.open'), false);
});

test('Check me listens for timing only here; leaving goes back to the library with nothing added', async () => {
  await page.click('#rhCheck');
  await page.waitForSelector('#rgSetup', { state: 'visible' });
  assert.equal(await page.isVisible('#rgWhat'), false); assert.equal(await page.isVisible('#rgLevel'), false);
  assert.equal(await page.isVisible('#rgPitch'), false, 'no note checking on this page');
  assert.match(await page.textContent('#rgLevelInfo'), /^Level 1: notes count as in time within ±150 ms/);
  await page.evaluate(() => localStorage.setItem('md-rgcal-clicks', '0.080'));
  await page.selectOption('#rgBeat', 'clicks');
  await page.click('#rgGo');
  await page.waitForFunction(() => /Listening · bar 1/.test(document.getElementById('rgMsg').textContent), null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.click('#rgStop');
  await page.waitForSelector('#rgRes', { state: 'visible', timeout: 30000 });
  assert.match(await page.textContent('#rgResSub'), /^Level 1 · /);
  await page.click('#rgDone');
  await page.click('#vBack');
  await page.waitForFunction(() => !document.getElementById('viewer').classList.contains('open'));
  assert.equal(await page.evaluate(() => document.body.classList.contains('rhythm-on')), false);
  assert.equal(await page.locator('.score').count(), 0, 'nothing added to the library');
  assert.deepEqual(page.errors, []);
});

test('Backup with no scores: settings and sight-reading progress export, and import into a fresh browser', async () => {
  assert.equal(await page.isDisabled('#exportBtn'), false, 'export works with an empty library');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.evaluate(() => document.getElementById('exportBtn').click())]);
  const file = await dl.path();
  assert.match(dl.suggestedFilename(), /^Fermata library .*\.zip$/);
  const saved = await prog();
  assert.ok(saved.passes >= 5);
  const { context, page: p2 } = await h.openApp(browser, server.url);
  await p2.setInputFiles('#importFile', file);
  await p2.waitForFunction(() => localStorage.getItem('md-sr-prog'), null, { timeout: 30000 });
  assert.deepEqual(JSON.parse(await p2.evaluate(() => localStorage.getItem('md-sr-prog'))), saved);
  await context.close();
});

test('iPhone: all four bars on screen, two to a line, above the controls', async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await h.cacheCdn(context);
  await context.addInitScript(() => { localStorage.setItem('md-sr-level', '48'); localStorage.setItem('md-sr-seed', '5'); localStorage.setItem('md-sr-placed', '1'); });
  const p = await context.newPage(); p.errors = []; p.on('pageerror', e => p.errors.push(String(e)));
  await p.goto(server.url);
  await p.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  await p.click('#rhBtn');
  await p.waitForFunction(() => { const s = window.FermataSight.state(); return s.level === 48 && s.layout && s.layout.length === 4 && document.querySelector('#pages .pg svg'); }, null, { timeout: 60000 });
  await p.waitForTimeout(500);
  const r = await p.evaluate(() => {
    const L = window.FermataSight.state().layout, pg = document.querySelector('#pages .pg').getBoundingClientRect(), panel = document.getElementById('pbar').getBoundingClientRect();
    return { lines: new Set(L.map(m => m.y0.toFixed(2))).size, bottom: Math.max(...L.map(m => pg.top + m.y1 * pg.height)), panelTop: panel.top, vh: innerHeight };
  });
  assert.equal(r.lines, 2, 'two lines of two bars');
  assert.ok(r.bottom < r.panelTop && r.bottom < r.vh, 'all four bars above the controls: ' + JSON.stringify(r));
  fs.mkdirSync(path.join(__dirname, 'screens'), { recursive: true });
  await p.screenshot({ path: path.join(__dirname, 'screens', 'sight-read-iphone.png') });
  assert.deepEqual(p.errors, []);
  await context.close();
});
