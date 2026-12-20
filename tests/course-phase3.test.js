// Course phase 3: Read is the only way to play in the course (only the music: no keyboard, no play line, nothing to
// hear before you've played; look first, a 2-bar count-in, play it through while the microphone listens, then the
// checks; Hear it only after), and the course as 6 units in order with The Entertainer last, each with an honest
// time. Each phrase is read in three steps (right hand, left hand, together); the phase 2 versions are easier steps;
// then each section whole and the whole song. Progress from phase 2 stays as history but doesn't count.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');
const { firefox } = require('playwright');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const noMidi = () => { try { delete Navigator.prototype.requestMIDIAccess; } catch (e) {} navigator.requestMIDIAccess = undefined; };
async function openCourse(page) {
  await page.click('#crBtn');
  await page.waitForFunction(() => document.querySelectorAll('#crUnits .crunit').length === 6 && document.querySelectorAll('#crPath .crphrase').length > 10, null, { timeout: 30000 });
}
const stage = page => page.evaluate(() => window.FermataCourse.stage());
async function openStage(page, pid, rid, o) {
  await page.evaluate(([p, r, x]) => window.FermataCourse.open(p, r, x), [pid, rid, o || null]);
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
}

test('The units: in order, the song last, an honest time each; the song opens itself at 3 in 4, or when you say', async () => {
  // progress from phase 2 (not in Read): kept, but it doesn't count
  const { context, page } = await h.openApp(browser, server.url, { init: () => { if (!sessionStorage.getItem('t')) { sessionStorage.setItem('t', '1'); localStorage.setItem('md-course-prog', JSON.stringify({ known: {}, hist: [], path: { p5: { melody: { best: 1, step: 5 }, bass: { best: 0.7 } } } })); } } });
  await openCourse(page);
  const U = await page.evaluate(() => window.FermataCourse.units());
  assert.deepStrictEqual(U.units.map(u => u.n + ' ' + u.name), ['1 You: set-up, self-check, fast-pass', '2 Rhythm and syncopation', '3 Right hand: reading and finding keys fast',
    '4 Bass clef and the left hand', '5 Hands together, building up', '6 The Entertainer, section by section']);
  assert.strictEqual(U.cur, 1);
  assert.strictEqual(U.units[0].when, 'One sitting, about 15 minutes');
  for (const u of U.units.slice(1)) assert.match(u.when, /^About \d+(\.5)?–\d+(\.5)? (weeks|months)$|^About \d+ weeks to \d+(\.5)? months$/, u.when);
  assert.match(U.total, /months$/);
  assert.match(await page.textContent('#crUnitsSum'), /You’re on unit 1\. All of it: about .* at your pace\./);
  // the times follow your minutes a day
  await page.selectOption('#crMins', '10');
  const U10 = await page.evaluate(() => window.FermataCourse.units());
  await page.selectOption('#crMins', '30');
  const U30 = await page.evaluate(() => window.FermataCourse.units());
  assert.notStrictEqual(U10.units[3].when, U30.units[3].when);
  // units 2-5: their levels, and what's there now; the song's unit waits, with a way to open it anyway
  const u2 = await page.textContent('#crUnits [data-unit="2"]');
  assert.match(u2, /The counting \(1 e & a\) shows in the first levels, then fades out/);
  assert.match(u2, /Tied over the middle of the bar: the main ragtime syncopation/);
  assert.match(u2, /Test out: the song’s rhythms mixed, at ♩ = 72/);
  assert.match(u2, /come in course phase 4, all in Read/);
  assert.match(await page.textContent('#crUnits [data-unit="4"]'), /Chord quick check/);
  assert.strictEqual(await page.isVisible('#crPathBox'), false);
  assert.match(await page.textContent('#crUnits [data-unit="6"]'), /Suggested once about 3 in 4 of what the song uses is ready: now 0 of \d+\. You can open it any time\./);
  assert.ok(!(await page.evaluate(() => window.FermataCourse.today())).some(t => /Unit 6/.test(t)));
  // phase 2's progress doesn't count; it's still saved
  assert.deepStrictEqual(await page.evaluate(() => window.FermataCourse.progress()), {});
  assert.deepStrictEqual(await page.evaluate(() => window.FermataCourse.next()), { pid: 'p5', rid: 'rh' });
  assert.ok(JSON.parse(await page.evaluate(() => localStorage.getItem('md-course-prog'))).path.p5.melody);
  // the checklist links to the units; marking unit 2's items known finishes it, and unit 3 is next
  await page.click('.critem[data-id="sync"] .crlinks >> text=Unit 2');
  await page.waitForFunction(() => document.querySelector('#crUnits [data-unit="2"]').classList.contains('flash'));
  for (const id of ['time', 'sixteenths', 'sync', 'ties']) await page.click('.critem[data-id="' + id + '"] .crknow');
  let V = await page.evaluate(() => window.FermataCourse.units());
  assert.strictEqual(V.units[1].done, true); assert.strictEqual(V.units[1].when, 'Done');
  assert.strictEqual(V.units[0].done, false, 'unit 1 needs the microphone and the self-check');
  // half of unit 3 known: its time halves
  const before3 = V.units[2].when;
  for (const id of ['keys', 'range']) await page.click('.critem[data-id="' + id + '"] .crknow');
  V = await page.evaluate(() => window.FermataCourse.units());
  assert.match(V.units[2].when, / left$/); assert.notStrictEqual(V.units[2].when, before3);
  // open the song's unit anyway: the phrases show, and Today has your step
  await page.click('#crUnits [data-unit="6"] [data-go="open"]');
  await page.waitForFunction(() => !document.getElementById('crPathBox').hidden);
  assert.ok((await page.evaluate(() => window.FermataCourse.today())).includes('Unit 6, your step: A 1 · bars 5–8 · Right hand as written at 50%'));
  await context.close();
  // a fresh start: about 3 in 4 of what the song uses ready opens it by itself
  const b = await h.openApp(browser, server.url);
  await openCourse(b.page);
  const ids = (await b.page.evaluate(() => window.FermataCourse.checklist())).map(i => i.id);
  for (const id of ids.slice(0, Math.ceil(ids.length * 0.75))) await b.page.click('.critem[data-id="' + id + '"] .crknow');
  const W = await b.page.evaluate(() => window.FermataCourse.units());
  assert.strictEqual(W.songReady, true); assert.strictEqual(await b.page.isVisible('#crPathBox'), true);
  assert.deepStrictEqual(page.errors, []); assert.deepStrictEqual(b.page.errors, []);
  await b.context.close();
});

test('The path in Read: three steps a phrase, each section whole, then the whole song with its repeats', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await openCourse(page);
  const P = await page.evaluate(() => window.FermataCourse.path());
  assert.deepStrictEqual(P.steps, ['rh', 'lh', 'full']);
  assert.deepStrictEqual(P.easier, [{ id: 'melody', for: 'rh' }, { id: 'bass', for: 'lh' }, { id: 'ht1', for: 'full' }, { id: 'ht2', for: 'full' }]);
  assert.deepStrictEqual(P.wholes.map(w => [w.id, w.first, w.last]), [['w5', 5, 21], ['w22', 22, 38], ['w39', 39, 54], ['w55', 55, 71], ['w76', 76, 92]]);
  assert.deepStrictEqual(P.order.slice(0, 6), ['p5', 'p9', 'p13', 'p17', 'w5', 'p1']);
  assert.strictEqual(P.order[P.order.length - 1], 'song');
  // the whole song: as written, repeats played, numbered as the score
  await openStage(page, 'song', 'full');
  const pl = await page.evaluate(() => window.FermataCourse.player());
  assert.strictEqual(pl.barNums, null); assert.ok(pl.bars > 140, 'repeats played: ' + pl.bars);
  assert.strictEqual(await page.textContent('#crPTitle'), 'The whole song');
  assert.match(await page.textContent('#crPWhat'), /with its repeats and endings/);
  assert.strictEqual(await page.isVisible('#crPEasier'), true);
  await page.click('#crPEasier');
  const offer = await page.textContent('#crPOffer');
  assert.ok(/Slower/.test(offer) && !/Half/.test(offer) && !/Melody over/.test(offer), offer);
  // a whole section: both hands, its endings one after the other; easier: the simpler hands-together versions
  await page.click('#crPBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  await openStage(page, 'w22', 'full');
  assert.match(await page.textContent('#crPTitle'), /^B, whole section · bars 22–38$/);
  await page.click('#crPEasier');
  assert.match(await page.textContent('#crPOffer'), /Melody over the bass notes.*Melody over the left hand.*Half the section/);
  await page.click('#crPOffer >> text=Melody over the bass notes');
  await page.waitForFunction(() => window.FermataCourse.stage().v && window.FermataCourse.stage().v.rung === 'ht1');
  await h.waitForSheet(page);
  assert.match(await page.textContent('#crPTitle'), /easier step: melody over the bass notes/);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('Read: only the music, look first, nothing to hear before you play; then Hear it, and the weakest bar', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: () => { localStorage.setItem('md-names', 'all'); localStorage.setItem('md-counting', '1'); } });
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCourse(page);
  // the taste: the song's first phrase, right hand, in Read (your choice, from unit 1)
  await page.click('#crUnits [data-taste]');
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
  let s = await stage(page);
  assert.strictEqual(s.pid, 'p5'); assert.strictEqual(s.rid, 'rh');
  assert.deepStrictEqual(s.settings.countBars, 2);
  // only the music: no keyboard, no play controls, no practice tools, no note names or counting
  assert.ok(await page.evaluate(() => document.body.classList.contains('cr-read')));
  for (const sel of ['#kbd', '#pbar .pin', '#pbar .popts', '#loopRow', '#vNamesWrap', '#vCounting']) assert.strictEqual(await page.isVisible(sel), false, sel);
  assert.strictEqual(await page.evaluate(() => { const c = document.querySelector('.cursor'); return c ? getComputedStyle(c).display : 'none'; }), 'none', 'no play line');
  assert.strictEqual(await page.locator('#pages .litR, #pages .litL').count(), 0, 'no note lit to show where to start');
  assert.strictEqual(await page.isVisible('#crPHear'), false, 'nothing to hear before you’ve played');
  assert.strictEqual(await page.textContent('#crPStart'), 'Read it');
  await page.keyboard.press(' ');
  await page.waitForTimeout(400);
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.player())).playing, false, 'Space doesn’t play it');
  assert.match(await page.textContent('#crPBeat'), /Beat: clicks\. Headphones keep them out of the microphone/);
  // not calibrated yet: calibrate first
  await page.click('#crPStart');
  await page.waitForFunction(() => !document.getElementById('rgCal').hidden && document.getElementById('rgScrim').classList.contains('open'));
  assert.match(await page.textContent('#crPMsg'), /First, calibrate once/);
  await page.click('#rgCalBack');
  await page.click('#rgCancel');
  await page.evaluate(() => localStorage.setItem('md-rgcal-clicks', '0.08'));
  // the look step: what to look at, a timer, tap the hardest bar
  await page.click('#crPStart');
  await page.waitForSelector('#crPLook:not([hidden])');
  assert.strictEqual(await page.isVisible('#crPReady'), false);
  assert.deepStrictEqual(await page.$$eval('#crPChips .srchip', b => b.map(x => x.dataset.chip)), ['key', 'time', 'acc', 'ties', 'hard']);
  assert.match(await page.textContent('#crPTimer'), /^(20|19) s$/);
  await page.click('#crPChips [data-chip="time"]');
  assert.match(await page.textContent('#crPChipNote'), /The count-in is 2 bars/);
  const pg = await page.evaluate(() => { const r = document.querySelector('#pages .pg').getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; });
  for (let y = 0.02; y < 0.6; y += 0.03) { await page.mouse.click(pg[0] + pg[2] * 0.35, pg[1] + pg[3] * y); if (await page.locator('#pages .srbox.hard').count()) break; }
  assert.strictEqual(await page.locator('#pages .srbox.hard').count(), 1);
  assert.match(await page.textContent('#crPChipNote'), /^Bar \d: read it twice/);
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.player())).playing, false, 'a tap on the music doesn’t play');
  // Escape leaves the look step (not the music)
  await page.keyboard.press('Escape');
  assert.strictEqual(await page.isVisible('#crPLook'), false);
  assert.ok(await page.evaluate(() => document.getElementById('viewer').classList.contains('open')));
  // after a run: Hear it, and the weakest bar to read on its own
  await page.evaluate(() => window.FermataCourse.take({ accuracy: 0.86, notes: { checked: 12, right: 12 }, pitchOn: true, bars: [{ bar: 0, score: 1, n: 4 }, { bar: 1, score: 0.4, n: 5 }] }));
  await page.evaluate(() => [...document.querySelectorAll('#rgCourse .crask button')].find(b => b.textContent === 'Yes').click());
  s = await stage(page);
  assert.strictEqual(s.played, true); assert.strictEqual(s.weak, 6);
  assert.strictEqual(await page.isVisible('#crPHear'), true);
  assert.strictEqual(await page.textContent('#crPBar'), 'Read bar 6 again');
  assert.strictEqual(await page.textContent('#crPStart'), 'Read it again');
  await page.click('#crPHear');
  await page.waitForFunction(() => window.FermataCourse.player().playing, null, { timeout: 20000 });
  assert.ok(await page.evaluate(() => document.body.classList.contains('cr-hear')));
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.cursor')).display), 'block', 'the line, while you hear it');
  assert.strictEqual(await page.textContent('#crPHear'), 'Stop');
  await page.click('#crPHear');
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('cr-hear'))));
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.player())).playing, false);
  // Hear it stays once you've played it, next time too; leaving puts the viewer back as it was
  await page.click('#crPBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  assert.ok(!(await page.evaluate(() => document.body.classList.contains('cr-read'))));
  assert.match(await page.textContent('#crUnits [data-unit="1"] [data-taste]'), /^✓ Optional: a taste of the song \(bars 5–8\)$/);
  await page.click('#crUnits [data-taste]');
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  assert.strictEqual(await page.isVisible('#crPHear'), true);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('A real Read run with the microphone: a 2-bar count-in, your beat, no line, marked bars, then Hear it', async () => {
  const micBrowser = await firefox.launch({ headless: !process.env.HEADED, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.autoplay.default': 0 } });
  try {
  const { context, page } = await h.openApp(micBrowser, server.url, { init: noMidi });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { localStorage.setItem('md-rgcal-clicks', '0.08'); localStorage.setItem('md-rgcal-visual', '0.12'); });
  await openCourse(page);
  // the beat, chosen once on the microphone page; the flashing beat has its own calibration
  await page.click('#crMicBtn');
  assert.match(await page.textContent('#crBeatMsg'), /Not chosen yet/);
  await page.click('#crBeatPick [data-beat="visual"]');
  assert.strictEqual(await page.getAttribute('#crBeatPick [data-beat="visual"]', 'aria-checked'), 'true');
  assert.match(await page.textContent('#crCalText'), /Watch the dots/);
  assert.match(await page.textContent('#crCalMsg'), /Calibrated for the flashing beat: 120 ms/);
  await page.click('#crBeatPick [data-beat="phones"]');
  assert.match(await page.textContent('#crCalMsg'), /^Calibrated: 80 ms/);
  assert.strictEqual(JSON.parse(await page.evaluate(() => localStorage.getItem('md-course-mic'))).beat, 'phones');
  await page.click('#crMicDone');
  // the taste: bars 5-8, the right hand at 50%
  await page.click('#crUnits [data-taste]');
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
  assert.strictEqual(await page.textContent('#crPBeat'), 'Beat: clicks, in your headphones.');
  await page.click('#crPStart');
  await page.waitForSelector('#crPLook:not([hidden])');
  await page.click('#crPGo');
  // the run: a 2-bar count-in (4 beats of 2/4), no play line, the beat lights, Stop
  await page.waitForFunction(() => !document.getElementById('rgRow').hidden, null, { timeout: 20000 });
  await page.waitForFunction(() => window.FermataCourse.player().countIn != null, null, { timeout: 20000 });
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.player())).countIn, 4);
  assert.strictEqual(await page.isVisible('#crPReady'), false);
  assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('.cursor')).display), 'none');
  // played through to the end (about 20 s): the results, the bars marked, the step's verdict
  await page.waitForFunction(() => !document.getElementById('rgRes').hidden && document.getElementById('rgScrim').classList.contains('open'), null, { timeout: 60000 });
  assert.match(await page.textContent('#rgCourse'), /Course · A 1 · Right hand at 50%: timing \d+% in time/);
  assert.strictEqual(await page.isVisible('#rgWeak'), false, 'no loop of the weakest bars: in Read you read it again');
  assert.ok(await page.locator('#pages .rgbox').count() >= 1, 'the bars are marked');
  await page.click('#rgDone');
  const s = await stage(page);
  assert.strictEqual(s.played, true);
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.progress())).p5.rh.tries >= 0, true);
  assert.strictEqual(await page.isVisible('#crPHear'), true);
  assert.strictEqual(await page.isVisible('#crPTake'), true, 'your take, to listen back');
  // the flashing beat: no clicks, the dots flash; stopped early, it doesn't count
  await page.evaluate(() => window.FermataCourse.beat('visual'));
  await page.click('#crPStart');
  await page.waitForSelector('#crPLook:not([hidden])');
  await page.click('#crPGo');
  await page.waitForFunction(() => !document.getElementById('rgRow').hidden && document.getElementById('rgRow').classList.contains('visual'), null, { timeout: 20000 });
  assert.strictEqual((await stage(page)).settings.beat, 'visual');
  await page.waitForTimeout(1500);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('rgRes').hidden && document.getElementById('rgScrim').classList.contains('open'), null, { timeout: 30000 });
  assert.match(await page.textContent('#rgCourse'), /stopped early, so this run doesn’t count/);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
  } finally { await micBrowser.close(); }
});
