// Sight-reading, phase B: levels 54-117 (dynamics, hairpins, ledger lines, moving the hand, sharps, flats and
// naturals, keys up to three sharps or flats, tempo words, rit., beyond an octave, 8va, quarter notes in the left
// hand, the play line off), the knowledge check that comes before going up a level, Note rush, and the placement
// check.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { firefox } = require('playwright');
const h = require('./helpers');

let server, browser, page;
before(async () => {
  server = await h.startServer();
  browser = await firefox.launch({ headless: !process.env.HEADED, firefoxUserPrefs: { 'media.autoplay.default': 0 } });
  ({ page } = await h.openApp(browser, server.url));
});
after(async () => { if (browser) await browser.close(); if (server) server.stop(); });

const phase = () => page.getAttribute('#rhPanel', 'data-phase');
async function waitPiece(L) {
  await page.waitForFunction(L => {
    const s = window.FermataSight.state();
    return s.level === L && document.getElementById('viewer').classList.contains('open') && document.querySelector('#pages .pg svg') && s.layout && s.layout.length;
  }, L, { timeout: 60000 });
  await page.waitForTimeout(250);
}
async function closeCard() { if (await page.isVisible('#srLearnScrim.open')) await page.click('#srLearnClose'); }
async function answer(yes) {
  await page.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'check', null, { timeout: 90000 });
  for (let i = 0; i < 3; i++) await page.locator('#srCheckQs .srq').nth(i).locator(`[data-a="${yes ? 1 : 0}"]`).click();
  await page.click('#srDone');
  assert.equal(await phase(), 'result');
}
async function goLevel(L) {
  await page.click('#srLevels');
  await page.locator('#srLvList .srlv').nth(L - 1).click();
  await waitPiece(L); await page.waitForTimeout(300); await closeCard();
}
const quickSeed = L => page.evaluate(L => { for (let s = 1; s < 3000; s++) { const p = window.FermataSight.piece({ level: L, seed: s }); if (p.meter === '2/4' && p.hand !== 'both') return s; } return 1; }, L);
async function setSeed(L, s) {
  await page.click('.sropts summary');
  await page.fill('#rhSeed', String(s)); await page.locator('#rhSeed').dispatchEvent('change');
  await page.waitForFunction(s => window.FermataSight.state().seed === s, s); await waitPiece(L);
  await page.click('.sropts summary');
}

test('Phase B pieces: full bars, the key signature and every accidental it needs, ending at home, the new thing where it should be', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataSight, out = [];
    const FIFTHS_S = 'FCGDAEB', FIFTHS_F = 'BEADGCF';
    const keyAlt = (f, step) => f > 0 ? (FIFTHS_S.indexOf(step) < f ? 1 : 0) : f < 0 ? (FIFTHS_F.indexOf(step) < -f ? -1 : 0) : 0;
    const DYN = { dyn1: ['p', 'f'], dyn2: ['mp', 'mf'], dyn3: ['pp', 'ff'] };
    for (let level = 54; level <= 117; level++) for (let seed = 1; seed <= 12; seed++) {
      const p = F.piece({ level, seed }), lv = F.level(level), bad = [];
      const doc = new DOMParser().parseFromString(p.xml, 'application/xml');
      if (doc.querySelector('parsererror')) { out.push({ level, seed, bad: ['parse'] }); continue; }
      const beats = +doc.querySelector('time beats').textContent, bt = +doc.querySelector('time beat-type').textContent;
      const div = +doc.querySelector('divisions').textContent, barLen = beats * div * 4 / bt;
      const f = +doc.querySelector('key fifths').textContent;
      if (f !== p.fifths) bad.push('fifths');
      if (!!doc.querySelector('key mode') !== /minor/.test(p.keyName)) bad.push('mode');
      const ms = [...doc.querySelectorAll('measure')];
      if (ms.length !== 4) bad.push('bars');
      let top = [];
      ms.forEach((m, b) => {
        const per = {}, state = {};
        m.querySelectorAll('note').forEach(n => {
          const st = (n.querySelector('staff') || { textContent: '1' }).textContent;
          per[st] = (per[st] || 0) + +n.querySelector('duration').textContent;
          const q = n.querySelector('pitch'); if (!q) return;
          const step = q.querySelector('step').textContent, oct = q.querySelector('octave').textContent, alt = +(q.querySelector('alter') || { textContent: 0 }).textContent;
          const k = st + step + oct, tieStop = !!n.querySelector('tie[type="stop"]'), acc = n.querySelector('accidental');
          const want = k in state ? state[k] : keyAlt(f, step);
          if (!tieStop && alt !== want && !acc) bad.push('missing accidental bar ' + (b + 1) + ' ' + step + oct);
          if (!tieStop && alt === want && acc && acc.getAttribute('cautionary') !== 'yes') bad.push('extra accidental bar ' + (b + 1));
          if (acc) { const a = { sharp: 1, flat: -1, natural: 0 }[acc.textContent]; if (a !== alt) bad.push('wrong accidental'); }
          if (!tieStop) state[k] = alt;
          if (st === '1') top.push({ step, alt, midi: 12 * (+oct + 1) + [0, 2, 4, 5, 7, 9, 11]['CDEFGAB'.indexOf(step)] + alt });
        });
        Object.values(per).forEach(v => { if (v !== barLen) bad.push('bar ' + (b + 1) + ' not full'); });
      });
      const last = top[top.length - 1], home = p.handPos.split(' ')[0];
      if (last.step + (last.alt > 0 ? '♯' : last.alt < 0 ? '♭' : '') !== home) bad.push('ends on ' + last.step + last.alt + ' not ' + home);
      if (top.some(n => n.midi < 24 || n.midi > 100)) bad.push('range');
      // the level's new thing, in the right bars
      const id = lv.id, ramp = lv.kind === 'new' && lv.ramp < 3;
      if (ramp && lv.per !== 'piece') {
        if (p.newBars.length !== lv.ramp) bad.push('newBars ' + p.newBars.length);
        for (const b of p.newBars) {
          const m = p.marks[b] || {};
          const ok = DYN[id] ? DYN[id].includes(m.dyn) : id === 'hair' ? !!m.wedge : id === 'shift' || id === 'wide' ? p.moveBars.includes(b)
            : ['sharp', 'flat', 'nat'].includes(id) ? p.accBars[b] === id : id === 'rit' ? (m.words || []).includes('rit.') : id === 'ova' ? p.ovaBars.includes(b) : true;
          if (!ok) bad.push(id + ' missing in bar ' + (b + 1));
        }
      }
      if (ramp && lv.per === 'piece' && p.uses) {
        const ok = { ledT: /^R/.test(p.ledger || ''), ledB: /^L/.test(p.ledger || ''), tword: !!p.word, ht2: p.lhq }[id];
        if (ok === false) bad.push(id + ' not in the piece');
      }
      if (p.word && p.bpm !== Math.max(40, Math.min(lv.st.cap, Math.round(F.startBpm(level) * { Andante: 0.85, Moderato: 1, Allegro: 1.1 }[p.word])))) bad.push('tempo word');
      if (p.marks.some(m => (m.words || []).includes('rit.')) && !/<sound tempo="(\d+)"\/>/.test(p.xml.split('rit.')[1] || '')) bad.push('rit. does not slow');
      out.push({ level, seed, bad, key: p.key, acc: Object.keys(p.accBars).length, dyn: p.marks.filter(m => m.dyn).length });
    }
    return out;
  });
  const bad = r.filter(x => x.bad.length);
  assert.deepEqual(bad.slice(0, 5), [], bad.length + ' pieces wrong');
  // keys arrive in order, and the later levels use all of them
  const keys = L => new Set(r.filter(x => x.level >= L && x.level <= L + 8).map(x => x.key));
  assert.deepEqual([...new Set(r.filter(x => x.level < 84).map(x => x.key))], ['C'], 'no keys before level 84');
  assert.ok(keys(109).size >= 8, 'the last levels mix the keys');
  assert.ok(r.filter(x => x.level >= 54).every(x => x.dyn >= 1), 'dynamics in every piece from level 54');
});

test('A Phase B level on the page: the key in the look, sharps drawn, and the play line off during a run', async () => {
  await page.evaluate(() => localStorage.setItem('md-sr-placed', '1'));
  await page.click('#rhBtn');
  await waitPiece(1); await closeCard();
  await goLevel(86);
  const s = await page.evaluate(() => { for (let s = 1; s < 3000; s++) { const p = window.FermataSight.piece({ level: 86, seed: s }); if (p.key === 'G' && p.meter === '2/4' && p.hand !== 'both') return s; } return 0; });
  assert.ok(s > 0);
  await setSeed(86, s);
  assert.match(await page.textContent('#rhLevelName'), /^Level 86 of 175/);
  await page.click('#srStart');
  assert.equal(await phase(), 'look');
  await page.locator('#srChips [data-chip="key"]').click();
  assert.match(await page.textContent('#srChipNote'), /^G major: one sharp \(F♯\)/);
  // level 86 is past "play line off" (level 73): no line while you play
  assert.equal(await page.evaluate(() => window.FermataSight.level(86).st.L >= 1), true);
  await page.click('#srGo');
  await page.waitForFunction(() => document.body.classList.contains('sr-run'));
  assert.equal(await page.evaluate(() => document.body.classList.contains('sr-noline')), true);
  assert.equal(await page.evaluate(() => { const c = document.querySelector('.cursor'); return !c || getComputedStyle(c).display === 'none'; }), true);
  await answer(false);
  assert.equal(await page.evaluate(() => document.body.classList.contains('sr-noline')), false);
  await page.click('#srBack');
  // below level 73 the line stays
  await goLevel(60);
  await setSeed(60, await quickSeed(60));
  await page.click('#srStart'); await page.click('#srGo');
  await page.waitForFunction(() => document.body.classList.contains('sr-run'));
  assert.equal(await page.evaluate(() => document.body.classList.contains('sr-noline')), false);
  await answer(false);
  await page.click('#srBack');
});

test('Knowledge check: up to 6 questions on what the level brought in; passing it comes before going up (and can be skipped)', async () => {
  // what the questions are about
  const t = await page.evaluate(() => {
    const F = window.FermataSight, R = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7), out = {};
    for (const L of [1, 9, 54, 74, 86, 103, 117]) out[L] = F.kcQuestions(L, R).map(q => q.topic);
    return out;
  });
  assert.ok(t[1].length >= 3 && t[1].every(x => x === 'note'), 'level 1: note names only');
  for (const L of [9, 54, 74, 86, 103, 117]) assert.equal(t[L].length, 6, 'level ' + L);
  assert.ok(t[54].filter(x => x === 'dyn').length >= 2, 'dynamics at level 54');
  assert.ok(t[74].filter(x => x === 'acc').length >= 2, 'sharps at level 74');
  assert.ok(t[86].filter(x => x === 'key').length >= 2, 'keys at level 86');
  assert.ok(t[54].includes('ear'), 'one listening question from the Learn cards');
  // Three passes in a row: the suggestion offers the check first
  await page.evaluate(() => { const P = JSON.parse(localStorage.getItem('md-sr-prog') || '{}'); P.lv = P.lv || {}; P.lv[60] = { streak: 2, passes: 2, runs: 2 }; localStorage.setItem('md-sr-prog', JSON.stringify(P)); });
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  await page.click('#rhBtn'); await waitPiece(60); await closeCard();
  await setSeed(60, await quickSeed(60));
  await page.click('#srStart'); await page.click('#srGo');
  await answer(true);
  assert.match(await page.textContent('#rhSuggestMsg'), /^3 passes in a row\. Before level 61: a quick knowledge check/);
  assert.equal(await page.isVisible('#rhKc'), true);
  assert.equal(await page.textContent('#rhUp'), 'Skip, go up');
  // Take it: one wrong answer still passes (5 of 6)
  await page.click('#rhKc');
  await page.waitForSelector('#srKcScrim.open');
  for (let i = 0; i < 6; i++) {
    const k = await page.evaluate(() => window.FermataSight.kc());
    assert.equal(k.i, i);
    assert.match(await page.textContent('#srKcTag'), new RegExp('question ' + (i + 1) + ' of 6'));
    const opts = page.locator('#srKcOpts button');
    const pick = i === 2 ? (k.ans + 1) % (await opts.count()) : k.ans;
    await opts.nth(pick).click();
    assert.match(await page.textContent('#srKcMsg'), i === 2 ? /^Not quite/ : /^Right/);
    await page.click('#srKcNext');
  }
  assert.match(await page.textContent('#srKcResult'), /^5 of 6 right\. Passed: level 61/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('md-sr-prog')).lv[60].kcPass), 1);
  // the suggestion now says so, and Go up goes up
  assert.match(await page.textContent('#rhSuggestMsg'), /Knowledge check passed\. Try level 61/);
  assert.equal(await page.isVisible('#rhKc'), false);
  await page.click('#srKcUp');
  await waitPiece(61); await closeCard();
  // a failed check: no Go up in the dialog, but the suggestion can still be skipped
  await page.click('#srLearn'); await page.click('#srKcOpen');
  for (let i = 0; i < 6; i++) {
    const k = await page.evaluate(() => window.FermataSight.kc());
    await page.locator('#srKcOpts button').nth(k.ans ? 0 : 1).click();
    await page.click('#srKcNext');
  }
  assert.match(await page.textContent('#srKcResult'), /^0 of 6 right\. Have another look/);
  assert.equal(await page.isVisible('#srKcUp'), false);
  assert.equal(await page.textContent('#srKcNext'), 'Try again');
  await page.click('#srKcClose');
});

test('Note rush: name notes against the clock; a wrong answer shows the right one; the best score is kept', async () => {
  await page.evaluate(() => window.FermataSight.rushTime(4000));
  await page.click('#srRush');
  await page.waitForSelector('#srRushScrim.open');
  assert.match(await page.textContent('#srRushHint'), /notes, treble and bass clef/);
  assert.equal(await page.isDisabled('#srRushKeys button >> nth=0'), true, 'letters wait for Start');
  await page.click('#srRushGo');
  assert.equal(await page.locator('#srRushStaff svg path').count() >= 2, true, 'a clef and a note, in the music font');
  for (let i = 0; i < 3; i++) {
    const n = await page.evaluate(() => window.FermataSight.rush());
    await page.locator('#srRushKeys button').nth(n.letter).click();
    await page.waitForTimeout(250);
  }
  assert.match(await page.textContent('#srRushStat'), /3 right/);
  const n = await page.evaluate(() => window.FermataSight.rush());
  await page.keyboard.press('CDEFGAB'[(n.letter + 1) % 7].toLowerCase());
  assert.match(await page.textContent('#srRushMsg'), new RegExp('^That was ' + 'CDEFGAB'[n.letter]));
  await page.waitForFunction(() => /^Time!/.test(document.getElementById('srRushMsg').textContent), null, { timeout: 8000 });
  assert.match(await page.textContent('#srRushMsg'), /^Time! 3 right, 1 wrong\./);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('md-sr-rush'))), { level: 3 });
  assert.equal(await page.textContent('#srRushGo'), 'Again');
  // all notes: ledger lines too
  await page.selectOption('#srRushRange', 'all');
  const all = await page.evaluate(() => window.FermataSight.notePool(117, true).length), mine = await page.evaluate(() => window.FermataSight.notePool(5).length);
  assert.ok(all >= 35 && mine === 5, `${mine} notes at level 5, ${all} in all`);
  await page.click('#srRushClose');
});

test('Find my level: a big quiz up the whole ladder (questions and "could you play this?") places you; Check by playing confirms it', async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await h.cacheCdn(ctx);
  const p2 = await ctx.newPage();
  await p2.goto(server.url);
  await p2.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  await p2.click('#rhBtn');
  await p2.waitForSelector('#srLearnScrim.open', { timeout: 60000 }); await p2.click('#srLearnClose');
  assert.equal(await p2.isVisible('#srPlace'), true);
  assert.match(await p2.textContent('#srPlaceMsg'), /^New here\? Find my level: a quiz across all the levels/);
  assert.equal(await p2.isVisible('#srPlaceGo'), false);
  // each part: 3 questions on what its levels bring in, then 2 bars to rate
  const parts = await p2.evaluate(() => window.FermataSight.placeLevels.map((L, k) => window.FermataSight.findPart(k, Math.random).map(q => q.kind || 'q')));
  assert.equal(parts.length, 13);
  parts.forEach(p => assert.deepEqual(p, ['q', 'q', 'q', 'play']));
  await p2.click('#srPlaceCheck');
  await p2.waitForSelector('#srKcScrim.open');
  assert.equal(await p2.textContent('#srKcTitle'), 'Find my level');
  assert.equal(await p2.textContent('#srKcTag'), 'Part 1 of 13 · levels 1–4 · question 1 of 4');
  const L = await p2.evaluate(() => window.FermataSight.placeLevels);
  // parts 1-3 known and played confidently, part 4: the questions right but "Not yet"
  for (let step = 0; step < 16; step++) {
    const k = await p2.evaluate(() => window.FermataSight.kc());
    assert.equal(k.mode, 'find');
    if (k.kind === 'play') {
      await p2.waitForSelector('#srKcShow .srexsvg svg', { timeout: 30000 });
      await p2.locator('#srKcOpts button').nth(k.k < 3 ? 0 : 2).click();
    } else await p2.locator('#srKcOpts button').nth(k.ans).click();
    await p2.click('#srKcNext');
  }
  assert.match(await p2.textContent('#srKcResult'), new RegExp('^Levels 1–' + L[2] + ' look comfortable for you\\. Start at level ' + (L[2] + 1)));
  assert.equal(await p2.textContent('#srKcUp'), 'Start at level ' + (L[2] + 1));
  assert.equal(await p2.evaluate(() => localStorage.getItem('md-sr-placed')), '1');
  assert.equal(await p2.isVisible('#srPlace'), false);
  // Check by playing: from the last part passed, test-out style
  await p2.click('#srKcNext');
  await p2.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'look', null, { timeout: 60000 });
  assert.equal(await p2.textContent('#srLookHead'), 'Placement piece 3 (level ' + L[2] + '). Look first');
  assert.match(await p2.textContent('#rhLevelName'), /^Placement check · piece 3/);
  assert.equal(await p2.isVisible('#srTest'), false);
  const run = async yes => {
    await p2.click('#srGo');
    await p2.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'check', null, { timeout: 90000 });
    for (let i = 0; i < 3; i++) await p2.locator('#srCheckQs .srq').nth(i).locator(`[data-a="${yes ? 1 : 0}"]`).click();
    await p2.click('#srDone');
  };
  await run(true);
  assert.match(await p2.textContent('#srVerdict'), new RegExp('^Pass\\. Placement piece 4 of up to \\d+ is from level ' + L[3]));
  assert.equal(await p2.textContent('#srNext'), 'Next placement piece');
  await p2.click('#srNext');
  await p2.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'look', null, { timeout: 60000 });
  await run(false);
  assert.match(await p2.textContent('#srVerdict'), new RegExp('Start at level ' + (L[2] + 1)));
  await p2.click('#srNext');
  await p2.waitForFunction(L => window.FermataSight.state().level === L && window.FermataSight.state().phase === 'ready', L[2] + 1, { timeout: 60000 });
  const P = await p2.evaluate(() => JSON.parse(localStorage.getItem('md-sr-prog')));
  assert.deepEqual([P.lv[L[2]].done, P.lv[L[2]].tested], [1, 1]);
  assert.match(await p2.textContent('#rhLevelName'), new RegExp('^Level ' + (L[2] + 1) + ' of 175'));
  // From the Levels list: all questions right but "a few slips" on the first part's bars: start at its top level
  await p2.click('#srLevels');
  assert.equal(await p2.isVisible('#srPlacePlay'), true);
  await p2.click('#srPlaceOpen');
  for (let step = 0; step < 4; step++) {
    const k = await p2.evaluate(() => window.FermataSight.kc());
    await p2.locator('#srKcOpts button').nth(k.kind === 'play' ? 1 : k.ans).click();
    await p2.click('#srKcNext');
  }
  assert.match(await p2.textContent('#srKcResult'), new RegExp('^Levels up to ' + L[0] + ' are nearly comfortable for you\\. Start at level ' + L[0]));
  await p2.click('#srKcUp');
  await p2.waitForFunction(L => window.FermataSight.state().level === L, L[0], { timeout: 60000 });
  await ctx.close();
});
