// The Rhythm page: random rhythms at 12 levels, played along to the metronome (nothing recorded), Hear it, Loop,
// Nailed it / Again with a level-up suggestion, and Check me (the rhythm game) on the rhythm shown.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { firefox } = require('playwright');
const h = require('./helpers');

let server, browser, page;
before(async () => {
  server = await h.startServer();
  browser = await firefox.launch({ headless: !process.env.HEADED, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.autoplay.default': 0 } });
  ({ page } = await h.openApp(browser, server.url));
});
after(async () => { if (browser) await browser.close(); if (server) server.stop(); });

test('12 levels: full bars, ties that land, each level\'s own note values, and the same number gives the same rhythm', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataRhythm, out = [];
    for (let level = 1; level <= 12; level++) for (let seed = 1; seed <= 25; seed++) {
      const xml = F.levelXml({ level, seed });
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (doc.querySelector('parsererror')) { out.push({ level, seed, error: 'parse' }); continue; }
      const beats = +doc.querySelector('time beats').textContent, bt = +doc.querySelector('time beat-type').textContent;
      const barLen = beats * 48 / bt;
      const ms = [...doc.querySelectorAll('measure')];
      const sums = [...new Set(ms.map(m => [...m.querySelectorAll('note')].reduce((s, n) => s + (+n.querySelector('duration').textContent), 0)))];
      const notes = [...doc.querySelectorAll('note')];
      // every tie start is followed by a note with a tie stop
      let tiesOk = true;
      notes.forEach((n, i) => { if (n.querySelector('tie[type="start"]') && !(notes[i + 1] && notes[i + 1].querySelector('tie[type="stop"]'))) tiesOk = false; });
      if (notes.length && notes[notes.length - 1].querySelector('tie[type="start"]')) tiesOk = false;
      const kinds = new Set(notes.map(n => (n.querySelector('rest') ? 'r' : '') + n.querySelector('type').textContent + (n.querySelector('dot') ? '.' : '') + (n.querySelector('time-modification') ? '3' : '')));
      out.push({ level, seed, meter: beats + '/' + bt, bars: ms.length, sums, barLen, tiesOk, firstRest: !!notes[0].querySelector('rest'),
        kinds: [...kinds], ties: notes.filter(n => n.querySelector('tie')).length, same: F.levelXml({ level, seed }) === xml,
        composer: doc.querySelector('creator').textContent, tempo: +doc.querySelector('sound').getAttribute('tempo') });
    }
    return { out, levels: F.rhLevels };
  });
  for (const x of r.out) {
    assert.ok(!x.error, JSON.stringify(x));
    assert.equal(x.bars, 4); assert.deepEqual(x.sums, [x.barLen], 'full bars: ' + JSON.stringify(x));
    assert.ok(x.tiesOk, 'ties land on the next note: ' + JSON.stringify(x));
    assert.equal(x.firstRest, false); assert.equal(x.same, true);
    assert.match(x.composer, new RegExp('^Level ' + x.level + ' · '));
  }
  const at = L => r.out.filter(x => x.level === L), all = L => new Set(at(L).flatMap(x => x.kinds));
  const only = (L, ok) => [...all(L)].every(k => ok.includes(k));
  assert.ok(only(1, ['whole', 'half']), 'level 1: ' + [...all(1)]);
  assert.deepEqual([...all(2)], ['quarter']);
  assert.ok(only(3, ['quarter', 'half']) && all(3).has('half'));
  assert.ok(all(4).has('rquarter'));
  assert.ok(at(5).every(x => x.kinds.includes('eighth')), 'level 5: eighths in every rhythm');
  assert.ok(at(7).every(x => x.kinds.includes('reighth')), 'level 7: eighth rests');
  assert.ok(at(8).every(x => x.ties > 0), 'level 8: ties');
  assert.ok(at(9).every(x => x.kinds.includes('quarter.')), 'level 9: dotted quarters');
  assert.ok(at(11).every(x => x.kinds.includes('16th')), 'level 11: sixteenths');
  assert.ok(!all(10).has('16th') && !all(10).has('eighth3'), 'level 10 has no sixteenths or triplets yet');
  assert.deepEqual(new Set(at(12).map(x => x.meter)), new Set(['4/4', '3/4', '6/8']));
  assert.ok(at(12).filter(x => x.meter !== '6/8').every(x => x.kinds.includes('eighth3')), 'level 12: triplets');
  assert.ok(r.out.filter(x => x.level < 12).every(x => x.meter === '4/4'));
  // the tempo creeps up: never down, at most 4 BPM a level
  const bpms = r.levels.map(l => l.bpm);
  bpms.slice(1).forEach((b, i) => assert.ok(b > bpms[i] && b - bpms[i] <= 4, 'tempo ' + bpms));
  // different numbers give different rhythms
  const l6 = await page.evaluate(() => new Set([1, 2, 3, 4, 5, 6].map(s => window.FermataRhythm.levelXml({ level: 6, seed: s }))).size);
  assert.ok(l6 >= 5);
});

const by = () => page.textContent('#vBy');
const sheetText = () => page.evaluate(() => document.getElementById('pages').textContent);
async function waitLevel(L) {
  await page.waitForFunction(L => document.getElementById('vBy').textContent.startsWith('Level ' + L + ' ·') && document.querySelector('#pages .pg svg'), L, { timeout: 60000 });
  await page.waitForTimeout(200);
}

test('Rhythm page: its own page with the counting, levels by slider and − / +, rhythm numbers to repeat one', async () => {
  await page.evaluate(() => localStorage.setItem('md-rh-level', '1'));
  assert.equal(await page.isVisible('#rhBtn'), true, 'Rhythm button in the library header');
  await page.click('#rhBtn');
  await waitLevel(1);
  assert.equal(await page.textContent('#vTitle'), 'Rhythm');
  assert.equal(await by(), 'Level 1 · Whole and half notes');
  assert.equal(await page.isVisible('#rhPanel'), true);
  assert.equal(await page.isVisible('#pRhythm'), false, 'Check me is on the page itself');
  assert.equal(await page.isVisible('#vEdit'), false);
  assert.match(await page.textContent('#rhLevelName'), /Level 1 of 12 · Whole and half notes/);
  assert.equal(await page.isDisabled('#rhEasier'), true);
  assert.equal(await page.textContent('#pBpm'), '60');
  // Harder: level 2, tempo up a little; the slider: level 5 with "&" counted under the eighths
  await page.click('#rhHarder');
  await waitLevel(2);
  assert.equal(await page.textContent('#pBpm'), '63');
  assert.match(await sheetText(), /1.*2.*3.*4/);
  await page.$eval('#rhLevel', el => { el.value = '5'; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); });
  await waitLevel(5);
  assert.match(await sheetText(), /&/, 'counting under the notes');
  assert.equal(await page.inputValue('#rhLevel'), '5');
  // The same number brings back the same rhythm; New rhythm gives another
  await page.fill('#rhSeed', '1234'); await page.press('#rhSeed', 'Enter'); await page.locator('#rhSeed').blur();
  await page.waitForTimeout(1500); await waitLevel(5);
  const a = await sheetText();
  await page.click('#rhNew'); await page.waitForTimeout(1500); await waitLevel(5);
  assert.notEqual(await page.inputValue('#rhSeed'), '1234');
  await page.fill('#rhSeed', '1234'); await page.locator('#rhSeed').blur();
  await page.waitForTimeout(1500); await waitLevel(5);
  assert.equal(await sheetText(), a);
  assert.equal(await page.evaluate(() => localStorage.getItem('md-rh-level')), '5', 'level remembered');
});

test('Metronome: count-in, then clicks and beat lights, looping without a gap; then Nailed it / Again', async () => {
  await page.$eval('#rhLevel', el => { el.value = '1'; el.dispatchEvent(new Event('change')); });
  await waitLevel(1);
  // As fast as it goes (half as fast again), so two times through are quick
  await page.locator('#pFaster').dispatchEvent('pointerdown'); await page.waitForTimeout(3000); await page.locator('#pFaster').dispatchEvent('pointerup');
  assert.equal(await page.textContent('#pBpm'), '90');
  assert.equal(await page.getAttribute('#rhLoop', 'aria-pressed'), 'true');
  await page.click('#rhFlash');
  await page.click('#rhAlong');
  assert.equal(await page.textContent('#rhAlong'), 'Stop');
  await page.waitForFunction(() => /Count-in|Get ready/.test(document.getElementById('rhMsg').textContent), null, { timeout: 20000 });
  await page.waitForFunction(() => /Your turn · time 1 through/.test(document.getElementById('rhMsg').textContent), null, { timeout: 20000 });
  assert.ok(await page.locator('#rhBeats i.on').count() === 1, 'a beat light');
  await page.waitForFunction(() => /time 2 through/.test(document.getElementById('rhMsg').textContent), null, { timeout: 30000 });
  assert.equal(await page.textContent('#pBpm'), '90', 'the tempo carries on round the loop');
  await page.waitForSelector('#rhRate', { state: 'visible', timeout: 30000 });
  // Again: from the top, count-in first
  await page.click('#rhAgain');
  await page.waitForFunction(() => /Count-in|Get ready/.test(document.getElementById('rhMsg').textContent), null, { timeout: 20000 });
  assert.equal(await page.isVisible('#rhRate'), false);
  await page.click('#rhAlong');   // stop
  assert.equal(await page.textContent('#rhAlong'), 'Metronome');
  // Nailed it: a new rhythm each time at the same level and tempo; 3 in a row suggest the next level
  for (let i = 0; i < 3; i++) {
    const seed = await page.inputValue('#rhSeed');
    await page.evaluate(() => { document.getElementById('rhRate').hidden = false; });
    await page.click('#rhNailed');
    await page.waitForFunction(s => document.getElementById('rhSeed').value !== s, seed);
    await waitLevel(1);
    assert.equal(await page.textContent('#pBpm'), '90');
    assert.equal(await page.isVisible('#rhSuggest'), i === 2);
  }
  assert.match(await page.textContent('#rhSuggestMsg'), /3 times in a row\. Try level 2: quarter notes\?/);
  await page.click('#rhUp');
  await waitLevel(2);
  assert.equal(await page.isVisible('#rhSuggest'), false);
  assert.equal(await page.textContent('#pBpm'), '63', 'a new level starts at its own tempo');
});

test('Hear it plays the rhythm; Check me opens the rhythm game for this rhythm; leaving goes back to the library', async () => {
  await page.click('#rhHear');
  await page.waitForFunction(() => /Listen · time 1/.test(document.getElementById('rhMsg').textContent), null, { timeout: 60000 });
  await page.click('#rhHear');
  assert.equal(await page.textContent('#rhHear'), 'Hear it');
  await page.click('#rhCheck');
  await page.waitForSelector('#rgSetup', { state: 'visible' });
  assert.equal(await page.isVisible('#rgWhat'), false); assert.equal(await page.isVisible('#rgLevel'), false);
  assert.match(await page.textContent('#rgLevelInfo'), /Level 2: notes count as in time within ±150 ms · at your tempo \(63 BPM\)/);
  // A take with the fake microphone, stopped early: results for this rhythm
  await page.evaluate(() => localStorage.setItem('md-rgcal-clicks', '0.080'));
  await page.selectOption('#rgBeat', 'clicks');
  await page.click('#rgGo');
  await page.waitForFunction(() => /Listening · bar 1/.test(document.getElementById('rgMsg').textContent), null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  await page.click('#rgStop');
  await page.waitForSelector('#rgRes', { state: 'visible', timeout: 30000 });
  assert.match(await page.textContent('#rgResSub'), /^Level 2 · 100% speed \(63 BPM\)/);
  await page.click('#rgDone');
  assert.equal(await by(), 'Level 2 · Quarter notes');
  await page.click('#vBack');
  await page.waitForFunction(() => !document.getElementById('viewer').classList.contains('open'));
  assert.equal(await page.evaluate(() => document.body.classList.contains('rhythm-on')), false);
  assert.equal(await page.locator('.score').count(), 0, 'nothing added to the library');
  assert.deepEqual(page.errors, []);
});
