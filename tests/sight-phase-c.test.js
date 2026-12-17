// Sight-reading, phase C: levels 118-175 (slurs, staccato, accents, tenuto, syncopation, the pedal, sixteenths,
// repeats and endings, fermatas, silent bars, D.C. al Fine, D.S. al Coda, 6/8, hands together 3, dotted eighths,
// triplets, all the keys, 8-bar pieces): the pieces, playing the road maps in order, the silent bars and the pedal
// on the page, the knowledge check and Find my level up to the top.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { firefox } = require('playwright');
const h = require('./helpers');

let server, browser, page;
before(async () => {
  server = await h.startServer();
  browser = await firefox.launch({ headless: !process.env.HEADED, firefoxUserPrefs: { 'media.autoplay.default': 0 } });
  ({ page } = await h.openApp(browser, server.url, { init: () => localStorage.setItem('md-sr-placed', '1') }));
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
async function goLevel(L) {
  await page.click('#srLevels');
  await page.locator('#srLvList .srlv').nth(L - 1).click();
  await waitPiece(L); await page.waitForTimeout(300); await closeCard();
}
async function setSeed(L, s) {
  await page.click('.sropts summary');
  await page.fill('#rhSeed', String(s)); await page.locator('#rhSeed').dispatchEvent('change');
  await page.waitForFunction(s => window.FermataSight.state().seed === s, s); await waitPiece(L);
  await page.click('.sropts summary');
}
const seedFor = (L, f) => page.evaluate(([L, f]) => { const ok = new Function('p', 'return ' + f); for (let s = 1; s < 3000; s++) if (ok(window.FermataSight.piece({ level: L, seed: s }))) return s; return 0; }, [L, f]);

test('Phase C pieces: full bars, played in the road map\'s order, the new thing where it should be, a clean pedal, a sensible range', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataSight, out = [];
    const ART = { slur: 'slur', stacc: 'stacc', acc: 'acc', ten: 'ten' }, CELL = { sync: 1, s16: 1, e16: 1, des: 1, trip: 1 };
    for (let level = 118; level <= 175; level++) for (let seed = 1; seed <= 10; seed++) {
      const p = F.piece({ level, seed }), lv = F.level(level), bad = [];
      const doc = new DOMParser().parseFromString(p.xml, 'application/xml');
      if (doc.querySelector('parsererror')) { out.push({ level, seed, bad: ['parse'] }); continue; }
      const beats = +doc.querySelector('time beats').textContent, bt = +doc.querySelector('time beat-type').textContent;
      const div = +doc.querySelector('divisions').textContent, barLen = beats * div * 4 / bt;
      const ms = [...doc.querySelectorAll('measure')];
      if (ms.length !== p.bars) bad.push('bars');
      ms.forEach((m, b) => {
        const per = {};
        m.querySelectorAll('note').forEach(n => { if (n.querySelector('chord')) return; const v = n.querySelector('voice').textContent; per[v] = (per[v] || 0) + +n.querySelector('duration').textContent; });
        Object.values(per).forEach(v => { if (v !== barLen) bad.push('bar ' + (b + 1) + ' not full'); });
      });
      if (JSON.stringify(F.timeline(p.xml).order) !== JSON.stringify(p.order)) bad.push('order');
      // the level's new thing, in the right bars
      const id = lv.id;
      if (lv.kind === 'new' && lv.ramp < 3 && lv.per !== 'piece') {
        if (p.newBars.length !== lv.ramp) bad.push('newBars ' + p.newBars.length);
        for (const b of p.newBars) {
          const ok = ART[id] ? p.artBars[b] === id : CELL[id] ? p.barIds[b].includes(id) : id === 'ferm' ? p.fermBars.includes(b) : id === 'silent' ? p.silent.includes(b) : true;
          if (!ok) bad.push(id + ' missing in bar ' + (b + 1));
        }
      }
      // the pedal: both hands, down and up in turn, no accidentals to blur it
      if (p.ped) {
        if (p.hand !== 'both') bad.push('pedal with one hand');
        let down = false;
        for (const m of p.xml.matchAll(/pedal type="(\w+)"/g)) { if ((m[1] === 'start') === down) bad.push('pedal ' + m[1] + (down ? ' while down' : ' while up')); down = m[1] === 'start'; }
        if (down) bad.push('pedal left down');
        if (Object.keys(p.accBars).length) bad.push('accidentals under the pedal');
      }
      // a Fine bar is a double bar line (a final one would bring the time signature back on the next line)
      if (p.form === 'dc' && !/<words font-weight="bold">Fine<\/words>/.test(p.xml)) bad.push('no Fine');
      if (p.form === 'dc' && (p.xml.match(/light-heavy/g) || []).length !== 1) bad.push('Fine bar line');
      out.push({ level, seed, bad, meter: p.meter, form: p.form, ped: p.ped, ht3: p.ht3, silent: p.silent.length, bars: p.bars, key: p.key });
    }
    return out;
  });
  const bad = r.filter(x => x.bad.length);
  assert.deepEqual(bad.slice(0, 5), [], bad.length + ' pieces wrong');
  // each of the new things turns up
  const count = f => r.filter(f).length;
  assert.ok(count(x => x.meter === '6/8') >= 10, '6/8');
  for (const f of ['rep', 'end', 'dc', 'ds']) assert.ok(count(x => x.form === f) >= 5, f);
  assert.ok(count(x => x.ped) >= 20 && count(x => x.ht3) >= 10 && count(x => x.silent) >= 20, 'pedal, hands together 3, silent bars');
  assert.ok(count(x => x.bars === 8) >= 3, '8-bar pieces');
  assert.ok(count(x => ['E', 'Ab', 'B', 'Db', 'Fs', 'Gb', 'Cs', 'Cb', 'Csm', 'Fm', 'Gsm', 'Bbm'].includes(x.key)) >= 5, 'the keys with 4 to 7 sharps or flats');
  // no piece reaches far above or below the staves (an 8va over a bar already an octave up went to C8)
  const range = await page.evaluate(() => {
    const F = window.FermataSight, S = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, out = [];
    for (let level = 100; level <= 175; level++) for (let seed = 1; seed <= 12; seed++) {
      const p = F.piece({ level, seed }), doc = new DOMParser().parseFromString(p.xml, 'application/xml');
      doc.querySelectorAll('note').forEach(n => {
        const q = n.querySelector('pitch'); if (!q) return;
        const m = 12 * (+q.querySelector('octave').textContent + 1) + S[q.querySelector('step').textContent] + +((q.querySelector('alter') || {}).textContent || 0);
        const lh = p.hand === 'L' || (n.querySelector('staff') || {}).textContent === '2';
        if (!lh && m > 88) out.push(level + '/' + seed + ' high ' + m);
        if (lh && m < 28) out.push(level + '/' + seed + ' low ' + m);
      });
    }
    return out;
  });
  assert.deepEqual(range.slice(0, 5), [], range.length + ' notes out of range');
});

test('Road maps play in order: repeats and endings, D.C. al Fine, D.S. al Coda; counting under the notes is drawn', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataSight, ord = m => F.timeline(F.mini({ music: m })).order;
    const kc = [];
    for (let L = 140; L <= 175; L++) for (let s = 1; s <= 8; s++) {
      let x = s * 7919 + L; const R = () => (x = (x * 16807) % 2147483647) / 2147483647;
      F.kcQuestions(L, R).filter(q => /^In what order/.test(q.q)).forEach(q => kc.push([q.opts[q.ans], F.timeline(q.show[0]).order.map(b => b + 1).join(' ')]));
    }
    const counted = F.mini({ music: 'C4e D4e E4e F4e G4h', counting: true });
    return {
      rep: ord('|: C4q D4q E4q F4q | G4w :| C5w'),
      end: ord('C4q D4q E4q F4q | {1 G4w 1} :| {2 E4w 2} | C4w'),
      dc: ord('C4q D4q E4q F4q | G4w !fine | A4q G4q F4q E4q | D4w !dcfine'),
      ds: ord('C4w | !segno D4w | E4w !tocoda | F4w !dscoda | !coda C4w'),
      kc, counted: !new DOMParser().parseFromString(counted, 'application/xml').querySelector('parsererror'),
    };
  });
  assert.deepEqual(r.rep, [0, 1, 0, 1, 2]);
  assert.deepEqual(r.end, [0, 1, 0, 2, 3]);
  assert.deepEqual(r.dc, [0, 1, 2, 3, 0, 1]);
  assert.deepEqual(r.ds, [0, 1, 2, 3, 1, 2, 4]);
  // the knowledge check's "in what order" answers are the order the player plays
  assert.ok(r.kc.length >= 5);
  for (const [ans, played] of r.kc) assert.equal(ans, played);
  // "&" under the notes no longer stops the example being drawn
  assert.equal(r.counted, true);
});

test('Silent bars on the page: no click in them, "keep the beat", and a question for after', async () => {
  await page.click('#rhBtn');
  await waitPiece(1); await closeCard();
  await goLevel(146);
  const s = await seedFor(146, "p.silent.length && p.meter==='2/4' && p.hand!=='both' && !p.form && !p.ped");
  assert.ok(s > 0);
  await setSeed(146, s);
  const silent = await page.evaluate(() => window.FermataSight.state().piece.silent);
  assert.equal(silent.length, 1);
  await page.click('#srStart');
  assert.equal(await phase(), 'look');
  assert.equal(await page.locator('#srChips [data-chip="silent"]').count(), 1);
  await page.click('#srGo');
  await page.waitForFunction(() => document.body.classList.contains('sr-run'));
  assert.deepEqual(await page.evaluate(() => window.FermataSight.muted()), silent);
  await page.waitForFunction(() => / · silent: keep the beat$/.test(document.getElementById('rhMsg').textContent), null, { timeout: 60000 });
  await page.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'check', null, { timeout: 90000 });
  assert.equal(await page.evaluate(() => window.FermataSight.muted()), null, 'the click comes back after the run');
  const qs = page.locator('#srCheckQs .srq:visible');
  assert.equal(await qs.count(), 4);
  assert.equal((await qs.nth(3).locator('span').textContent()).trim(), 'Right with the click when it came back?');
  for (let i = 0; i < 4; i++) await qs.nth(i).locator('[data-a="1"]').click();
  await page.click('#srDone');
  assert.equal(await phase(), 'result');
  assert.match(await page.textContent('#srVerdict'), /^Pass/);
  assert.equal(await page.isVisible('#srHearNoPed'), false, 'no pedal, no "without pedal"');
  await page.click('#srBack');
});

test('A pedal piece: pedal marks under the left hand, a fourth question, and Hear it without pedal', async () => {
  await goLevel(134);
  const s = await seedFor(134, "p.ped && p.meter!=='4/4' && !p.form && !p.silent.length");
  assert.ok(s > 0);
  await setSeed(134, s);
  assert.ok(await page.locator('#pages .pg svg').count() > 0);
  await page.click('#srStart');
  assert.equal(await page.locator('#srChips [data-chip="ped"]').count(), 1);
  await page.click('#srGo');
  await page.waitForFunction(() => document.getElementById('rhPanel').dataset.phase === 'check', null, { timeout: 90000 });
  const qs = page.locator('#srCheckQs .srq:visible');
  assert.equal(await qs.count(), 4);
  assert.equal((await qs.nth(0).locator('span').textContent()).trim(), 'All the notes and marks right, in both hands?');
  assert.equal((await qs.nth(3).locator('span').textContent()).trim(), 'Pedal clean, not blurry?');
  // a blurry pedal is not a pass
  for (let i = 0; i < 4; i++) await qs.nth(i).locator(`[data-a="${i === 3 ? 0 : 1}"]`).click();
  await page.click('#srDone');
  assert.equal(await phase(), 'result');
  assert.doesNotMatch(await page.textContent('#srVerdict'), /^Pass/);
  assert.equal(await page.isVisible('#srHearNoPed'), true);
  page.errors.length = 0;
  await page.click('#srHearNoPed'); await page.waitForTimeout(400);
  assert.deepEqual(page.errors, []);
  await page.click('#srBack');
});

test('Knowledge check and Find my level reach the top: questions on each new thing, 18 parts, road maps in the last parts', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataSight, R = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(11), out = {};
    for (const L of [119, 122, 125, 128, 131, 135, 138, 141, 144, 147, 150, 153, 156, 159, 162, 165, 168, 171, 174]) out[L] = F.kcQuestions(L, R).map(q => q.topic);
    const parts = F.placeLevels.map((L, k) => F.findPart(k, R));
    return { out, levels: F.placeLevels, parts: parts.map(p => p.map(q => q.kind || 'q')), bars: parts.map(p => (p[3].show[0].match(/<measure /g) || []).length) };
  });
  const own = { 119: 'slur', 122: 'stacc', 125: 'acc', 128: 'ten', 131: 'sync', 135: 'ped', 138: 's16', 141: 'rep', 144: 'ferm', 147: 'silent', 150: 'e16',
    153: 'dc', 156: 'ds', 159: 'time68', 162: 'note', 165: 'des', 168: 'trip', 171: 'key', 174: 'look' };
  for (const [L, t] of Object.entries(own)) {
    assert.equal(r.out[L].length, 6, 'level ' + L);
    assert.ok(r.out[L].filter(x => x === t).length >= 2, 'level ' + L + ' asks about ' + t + ': ' + r.out[L]);
  }
  assert.deepEqual(r.levels.slice(-5), [129, 139, 151, 163, 175]);
  r.parts.forEach(p => assert.deepEqual(p, ['q', 'q', 'q', 'play']));
  assert.deepEqual(r.bars.slice(-3).map(b => b >= 4), [true, true, true], 'from level 140 the bars to rate are 4, so a road map fits');
  assert.ok(r.bars.slice(0, 15).every(b => b === 2));
});
