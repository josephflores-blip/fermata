// Course phase 2: the song phrase by phrase, for the microphone. Phrases from the score's sections; practice versions
// (melody, bass, left hand, hands together) made from the score by tools/song-build.js; a 50-100% tempo ladder per
// step; Check me's verdict with an honest yes/no where the microphone can't tell; easier steps after misses; the
// microphone set-up page; Review my take (Basic Pitch hints, not a grade); tricky bars with fingering; ragtime Learn
// cards; the phrases as sections on the song; a loop set when the song opens scrolls into view.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');
const { firefox } = require('playwright');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// (course phase 3: the song's unit is unit 6; it opens itself later, or when you open it)
async function openCourse(page) {
  await page.click('#crBtn');
  await page.waitForFunction(() => document.querySelectorAll('#crPath .crphrase').length > 10, null, { timeout: 30000 });
  if (await page.evaluate(() => document.getElementById('crPathBox').hidden)) {
    await page.click('#crUnits [data-unit="6"] [data-go="open"]');
    await page.waitForFunction(() => !document.getElementById('crPathBox').hidden);
  }
}
// The honest question after a take, answered
const answer = (page, a) => page.evaluate(a => [...document.querySelectorAll('#rgCourse .crask button')].find(b => b.textContent === a).click(), a);
// The notes of one bar in a MusicXML: [{p:'C3', staff, voice, t (in quarters), rest}]
const barNotes = (xml, bar) => {
  const d = new DOMParser().parseFromString(xml, 'application/xml');
  const m = [...d.querySelectorAll('measure')].find(x => x.getAttribute('number') === String(bar));
  const div = 12; let pos = 0, last = 0; const out = [];
  for (const c of m.children) {
    if (c.tagName === 'backup') { pos -= +c.querySelector('duration').textContent; continue; }
    if (c.tagName === 'forward') { pos += +c.querySelector('duration').textContent; continue; }
    if (c.tagName !== 'note' || c.querySelector('grace')) continue;
    const du = +c.querySelector('duration').textContent, ch = !!c.querySelector('chord'), st = ch ? last : pos;
    if (!ch) { last = pos; pos += du; }
    const s = c.querySelector('pitch');
    out.push({ p: s ? s.querySelector('step').textContent + ({ '1': '#', '-1': 'b' }[(s.querySelector('alter') || {}).textContent] || '') + s.querySelector('octave').textContent : null,
      rest: !!c.querySelector('rest'), staff: +((c.querySelector('staff') || {}).textContent || 1), t: st / div, tieStop: !!c.querySelector('tie[type="stop"]'),
      hidden: c.getAttribute('print-object') === 'no', type: (c.querySelector('type') || {}).textContent });
  }
  return out;
};

test('The path: phrases from the score, practice versions made from it, tricky bars with fingering', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await openCourse(page);
  const P = await page.evaluate(() => window.FermataCourse.path());
  assert.deepStrictEqual(P.sections.map(s => [s.name, s.from, s.to]),
    [['Intro', 1, 4], ['A', 5, 21], ['B', 22, 38], ['A again', 39, 54], ['C', 55, 71], ['Link', 72, 75], ['D', 76, 92]]);
  const ph = id => P.phrases.find(p => p.id === id);
  assert.deepStrictEqual(ph('p5').bars, [5, 6, 7, 8]);
  assert.deepStrictEqual(ph('p17').bars, [17, 18, 19, 20, 21], 'the 1st and 2nd endings join the last phrase');
  assert.strictEqual(ph('p17').label, 'A 4');
  assert.strictEqual(ph('p39').same, 'p5', 'A again repeats A 1');
  assert.strictEqual(ph('p63').same, 'p55');
  // every written bar is in exactly one phrase
  const all = P.phrases.flatMap(p => p.bars).sort((a, b) => a - b);
  assert.deepStrictEqual(all, Array.from({ length: 92 }, (_, i) => i + 1));
  // the practice versions: notes from the score, thinned
  const rx = {};
  for (const r of ['melody', 'bass', 'lh', 'rh', 'ht1', 'ht2']) rx[r] = await page.evaluate(r => window.FermataCourse.rungXml(r), r);
  const pitches = (xml, bar, staff) => page.evaluate(([x, b, s, f]) => eval(f)(x, b).filter(n => n.staff === s && !n.rest && !n.hidden && !n.tieStop).map(n => n.p + '@' + n.t), [xml, bar, staff, barNotes.toString()]);
  assert.deepStrictEqual(await pitches(rx.bass, 5, 2), ['C3@0', 'G2@1'], 'bar 5 bass: the bass notes on the beats');
  assert.deepStrictEqual(await pitches(rx.melody, 5, 2), [], 'the melody has no left hand');
  assert.deepStrictEqual(await pitches(rx.melody, 7, 1), ['E6@0', 'C6@0.25', 'D6@0.5', 'E6@0.75', 'B5@1.25', 'D6@1.5'], 'bar 7 melody: the top of each octave');
  assert.deepStrictEqual(await pitches(rx.lh, 5, 2), await pitches(await page.evaluate(() => window.FermataCourse.xml()), 5, 2), 'left hand as written');
  assert.deepStrictEqual(await pitches(rx.rh, 7, 1), await pitches(await page.evaluate(() => window.FermataCourse.xml()), 7, 1), 'right hand as written (course phase 3)');
  assert.deepStrictEqual(await pitches(rx.rh, 7, 2), [], 'the right hand has no left hand');
  assert.deepStrictEqual(await pitches(rx.ht1, 5, 2), ['C3@0', 'G2@1'], 'hands together, simple: melody over the bass notes');
  // one line at a time in the melody, everywhere
  const poly = await page.evaluate(([x, f]) => { const d = new DOMParser().parseFromString(x, 'application/xml'); let bad = []; for (const m of d.querySelectorAll('measure')) { const ns = eval(f)(x, +m.getAttribute('number')).filter(n => !n.rest && !n.hidden && n.staff === 1); const at = new Map(); ns.forEach(n => at.set(n.t, (at.get(n.t) || 0) + 1)); if ([...at.values()].some(c => c > 1)) bad.push(m.getAttribute('number')); } return bad; }, [rx.melody, barNotes.toString()]);
  assert.deepStrictEqual(poly, []);
  // tricky bars: from the score, each a different 2-bar loop, with why
  assert.strictEqual(P.tricky.length, 8);
  assert.strictEqual(new Set(P.tricky.map(t => t.bars.join())).size, 8);
  const t6 = P.tricky.find(t => t.hard === 6);
  assert.deepStrictEqual(t6.bars, [6, 7]); assert.deepStrictEqual(t6.also, [14, 40, 48]);
  assert.ok(t6.why.some(w => /outside the key/.test(w)) && t6.why.some(w => /octaves and chords/.test(w)), t6.why.join(', '));
  assert.ok(P.tricky.find(t => t.hard === 4).why.some(w => /left-hand jump of two octaves/.test(w)));
  // fingering in them (the build read songs/entertainer/fingering.txt), shown with the Fingering button
  const xml = await page.evaluate(() => window.FermataCourse.xml());
  assert.strictEqual((xml.match(/<fingering>/g) || []).length, 203);
  const fingBars = new Set([...xml.matchAll(/<measure number="(\d+)"[^>]*>([\s\S]*?)<\/measure>/g)].filter(m => /<fingering>/.test(m[2])).map(m => +m[1]));
  for (const t of P.tricky) for (const b of t.bars) assert.ok(fingBars.has(b), 'fingering in bar ' + b);
  assert.ok(fs.readFileSync(path.join(h.ROOT, 'songs/entertainer/fingering.txt'), 'utf8').includes("Fermata's suggestion"));
  // the Course page: the next step, every phrase with its steps
  assert.match(await page.textContent('#crPathNext'), /^A 1 · bars 5–8 · Right hand as written at 50%$/);
  assert.match(await page.textContent('#crPathSum'), /^0 of \d+ steps done$/);
  assert.match(await page.textContent('#crTricky'), /Tricky bar 6.*the same bar comes back in 14, 40, 48/);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('A phrase step: 50% and its own bar numbers, up the ladder, easier steps, the honest yes/no', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await openCourse(page);
  const today = await page.evaluate(() => window.FermataCourse.today());
  assert.ok(today.includes('Unit 6, your step: A 1 · bars 5–8 · Right hand as written at 50%'), today.join(' | '));
  await page.click('#crPathGo');
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
  const pl = await page.evaluate(() => window.FermataCourse.player());
  assert.strictEqual(pl.bpm, 36); assert.strictEqual(await page.textContent('#pBpm'), '36');
  assert.deepStrictEqual(pl.barNums, [5, 6, 7, 8]); assert.strictEqual(pl.bars, 4);
  assert.match(await page.textContent('#crPTitle'), /A 1 · bars 5–8 · step 1 of 3: Right hand as written/);
  assert.match(await page.textContent('#crPCheck'), /checks each single note’s key and your timing; octaves and chords for timing only/);
  assert.strictEqual(await page.isVisible('#rhPanel'), false);
  const take = res => page.evaluate(r => window.FermataCourse.take(r), res);
  const st = () => page.evaluate(() => ({ s: window.FermataCourse.stage(), p: window.FermataCourse.progress() }));
  // a pass (the right hand has octaves and chords here, so you're asked about them): up a step
  await take({ accuracy: 0.86, notes: { checked: 10, right: 10 }, pitchOn: true });
  assert.match(await page.textContent('#rgCourse'), /Be honest: Were the octaves and chords the right keys\?/);
  await answer(page, 'Yes');
  let s = await st();
  assert.strictEqual(s.s.pct, 0.6); assert.strictEqual(s.p.p5.rh.best, 0.5);
  assert.strictEqual(await page.textContent('#pBpm'), '43');
  assert.match(await page.textContent('#crPMsg'), /Passed at 50%\. Next: 60% \(43 BPM\)\./);
  // stopped early: doesn't count
  await take({ accuracy: 1, notes: { checked: 10, right: 10 }, pitchOn: true, stoppedEarly: true });
  assert.strictEqual((await st()).p.p5.rh.tries, 1);
  assert.match(await page.textContent('#rgCourse'), /stopped early/);
  // keys wrong: not yet; twice: easier steps offered; three times: the Learn card, noted in the profile
  await take({ accuracy: 0.9, notes: { checked: 10, right: 7 }, pitchOn: true });
  assert.match(await page.textContent('#crPMsg'), /Not yet: some keys weren’t right \(70%\)\./);
  await take({ accuracy: 0.7, notes: { checked: 10, right: 10 }, pitchOn: true });
  const offer = await page.textContent('#crPOffer');
  assert.ok(/Slower: 50%/.test(offer) && /The melody alone/.test(offer) && /Melody, notes first/.test(offer) && /Half the phrase/.test(offer), offer);
  await take({ accuracy: 0.7, notes: { checked: 10, right: 10 }, pitchOn: true });
  assert.match(await page.textContent('#crPOffer'), /Learn card: /);
  // (no "I played it cleanly": only a Read run counts) a pass at 60%, then 70%, where this step is done
  assert.strictEqual(await page.$('#crPSelf'), null);
  await take({ accuracy: 0.9, notes: { checked: 12, right: 12 }, pitchOn: true }); await answer(page, 'Yes');
  s = await st(); assert.strictEqual(s.p.p5.rh.best, 0.6); assert.strictEqual(s.s.pct, 0.7);
  await take({ accuracy: 0.9, notes: { checked: 12, right: 12 }, pitchOn: true }); await answer(page, 'Yes');
  assert.match(await page.textContent('#crPMsg'), /This step is done\./);
  assert.match(await page.textContent('#crPOffer'), /Next step: Left hand as written\..*Go on: Left hand.*Keep climbing: 80%/);
  // on to the left hand; an easy first pass (after the honest question) offers a jump or a skip
  await page.click('#crPOffer button:first-of-type');
  await page.waitForFunction(() => window.FermataCourse.stage() && window.FermataCourse.stage().rid === 'lh');
  await h.waitForSheet(page);
  assert.match(await page.textContent('#crPCheck'), /the key wherever the bass is a single note; octaves and chords for timing only/);
  await take({ accuracy: 0.97, notes: { checked: 8, right: 8 }, pitchOn: true });
  assert.match(await page.textContent('#rgCourse'), /The microphone can’t tell which keys you pressed here\. Be honest: Were the octaves and chords the right keys\?/);
  await answer(page, 'Yes');
  assert.match(await page.textContent('#crPOffer'), /That looked easy\..*Jump to 70%.*Skip ahead: Together/);
  await page.click('#crPOffer >> text=Skip ahead: Together');
  await page.waitForFunction(() => window.FermataCourse.stage() && window.FermataCourse.stage().rid === 'full');
  await h.waitForSheet(page);
  assert.strictEqual((await st()).p.p5.lh.skipped, true);
  // hands together: timing only, so after the timing passes you're asked; "Not quite" doesn't pass
  await take({ accuracy: 0.9 });
  assert.match(await page.textContent('#rgCourse'), /Be honest: Were the keys right in both hands\?/);
  await answer(page, 'Not quite');
  assert.match(await page.textContent('#crPMsg'), /Not yet: some keys weren’t right\./);
  await take({ accuracy: 0.9 }); await answer(page, 'Yes');
  assert.strictEqual((await st()).p.p5.full.best, 0.5);
  // back to the course: the steps ticked on the path
  await page.click('#crPBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  await page.waitForFunction(() => /✓ Right hand/.test(document.querySelector('#crPath .crphrase[data-id="p5"]').textContent));
  const row = await page.textContent('#crPath .crphrase[data-id="p5"]');
  assert.ok(/– Left hand/.test(row) && /Together 50%/.test(row), row);
  assert.strictEqual(await page.isVisible('#crPanel'), false);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('Easier steps: notes first in an even rhythm, half the phrase, and the as-written step asks about dynamics', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await openCourse(page);
  // notes first: the melody's keys, each played once, as eighth notes
  const nf = await page.evaluate(() => window.FermataCourse.notesFirst('melody', [5, 6, 7, 8]));
  const ex = await page.evaluate(() => window.FermataCourse.extract('melody', [5, 6, 7, 8]));
  const seq = await page.evaluate(([x, f]) => { const d = new DOMParser().parseFromString(x, 'application/xml'); return [...d.querySelectorAll('measure')].flatMap(m => eval(f)(x, +m.getAttribute('number'))).filter(n => !n.rest && !n.hidden && !n.tieStop).map(n => n.p); }, [ex, barNotes.toString()]);
  const nfs = await page.evaluate(([x, f]) => { const d = new DOMParser().parseFromString(x, 'application/xml'); return [...d.querySelectorAll('measure')].flatMap(m => eval(f)(x, +m.getAttribute('number'))).filter(n => !n.rest).map(n => n.p + ':' + n.type); }, [nf, barNotes.toString()]);
  assert.deepStrictEqual(nfs.map(x => x.split(':')[0]), seq);
  assert.ok(nfs.every(x => x.endsWith(':eighth')), nfs.join(' '));
  // a phrase keeps its bar numbers; ties into the phrase are let go
  assert.match(ex, /<measure number="5"/);
  const ex2 = await page.evaluate(() => window.FermataCourse.extract('full', [6, 7]));
  const b6 = await page.evaluate(([x, f]) => eval(f)(x, 6).filter(n => n.p === 'C5' && n.t === 0), [ex2, barNotes.toString()]);
  assert.strictEqual(b6[0].tieStop, false, 'bar 6 starts its own C5');
  // the 1st and 2nd endings, one after the other, labelled
  const ex3 = await page.evaluate(() => window.FermataCourse.extract('full', [17, 18, 19, 20, 21]));
  assert.ok(/1st ending/.test(ex3) && /2nd ending/.test(ex3) && !/<repeat /.test(ex3) && !/<ending /.test(ex3));
  // the easier steps, when you ask: half the phrase
  await page.click('#crPathGo');
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
  await page.click('#crPEasier');
  await page.click('#crPOffer >> text=Half the phrase');
  await page.waitForFunction(() => window.FermataCourse.stage().v && window.FermataCourse.stage().v.half === 1);
  await h.waitForSheet(page);
  assert.deepStrictEqual((await page.evaluate(() => window.FermataCourse.stage())).bars, [5, 6]);
  assert.match(await page.textContent('#crPTitle'), /easier step: half the phrase/);
  await page.evaluate(() => window.FermataCourse.take({ accuracy: 0.9, notes: { checked: 6, right: 6 }, pitchOn: true }));
  await answer(page, 'Yes');
  assert.match(await page.textContent('#crPOffer'), /Back to the full phrase/);
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.progress())).p5.rh.best, 0, 'an easier step doesn’t move the ladder');
  // the melody alone: one line, so no question about chords
  await page.click('#crPFull');
  await page.waitForFunction(() => !window.FermataCourse.stage().v);
  await h.waitForSheet(page);
  await page.click('#crPEasier');
  await page.click('#crPOffer >> text=The melody alone');
  await page.waitForFunction(() => window.FermataCourse.stage().v && window.FermataCourse.stage().v.rung === 'melody');
  await h.waitForSheet(page);
  assert.match(await page.textContent('#crPCheck'), /^The microphone checks each key and your timing\.$/);
  await page.evaluate(() => window.FermataCourse.take({ accuracy: 0.9, notes: { checked: 6, right: 6 }, pitchOn: true }));
  assert.strictEqual(await page.$('#rgCourse .crask'), null);
  assert.match(await page.textContent('#crPMsg'), /Passed the easier step\./);
  // the as-written step: timing only, keys and dynamics by you
  await page.click('#crPBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  await page.click('#crPath .crphrase[data-id="p5"] .crrung[data-rung="full"]');
  await page.waitForFunction(() => window.FermataCourse.stage() && window.FermataCourse.stage().rid === 'full');
  await h.waitForSheet(page);
  assert.match(await page.textContent('#crPCheck'), /timing; which keys and the dynamics: you say\. Dynamics, your call: p in bar 5/);
  await page.evaluate(() => window.FermataCourse.take({ accuracy: 0.85 }));
  await page.evaluate(() => [...document.querySelectorAll('#rgCourse .crask button')].find(b => b.textContent === 'Yes').click());
  assert.match(await page.textContent('#rgCourse'), /Dynamics, your call \(not scored\)/);
  await page.evaluate(() => [...document.querySelectorAll('#rgCourse .crask button')].find(b => b.textContent === 'Not yet').click());
  assert.match(await page.textContent('#rgCourse'), /Noted\. The Dynamics card and Hear it can help/);
  const prog = await page.evaluate(() => JSON.parse(localStorage.getItem('md-course-prog')));
  const last = prog.hist[prog.hist.length - 1];
  assert.strictEqual(last.dyn, 'no'); assert.strictEqual(last.pass, true);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('Review my take: Basic Pitch writes the take down, bars to listen to again are flagged, how sure it is', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await openCourse(page);
  await page.evaluate(() => window.FermataCourse.open('p5', 'rh', { v: { rung: 'melody' } }));
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
  // a made-up take of the melody (bars 5-8 at 50%): bar 6 played a minor 3rd too high, bar 7 left out
  const r = await page.evaluate(async () => {
    const P = window.FermataCourse.player(), fs = 24000, rate = P.rate, x = new Float32Array(Math.ceil((P.duration / rate + 1.5) * fs));
    const tone = (t, n) => { const f = 440 * Math.pow(2, (n - 69) / 12), i0 = Math.floor(t * fs); for (let i = 0; i < 0.6 * fs && i0 + i < x.length; i++) { const tt = i / fs, env = Math.min(1, tt / 0.005) * Math.exp(-tt * 3); let v = 0; for (let k = 1; k <= 4; k++) v += Math.sin(2 * Math.PI * f * k * tt) / (k * k); x[i0 + i] += 0.25 * env * v; } };
    const per = P.duration / 4;
    for (const n of P.notes) { const b = Math.floor((n.t + 1e-6) / per); if (b === 1) tone(n.t / rate, n.n + 3); else if (b !== 2) tone(n.t / rate, n.n); }
    return window.FermataCourse.reviewAudio(x);
  });
  const bar = l => r.rv.bars.find(b => b.label === l);
  assert.strictEqual(bar(5).flag, null); assert.strictEqual(bar(8).flag, null);
  assert.strictEqual(bar(6).flag, 'wrong'); assert.strictEqual(bar(7).flag, 'missing');
  const txt = await page.textContent('#rgReview');
  assert.match(txt, /Review my take: hints, not a grade/);
  assert.match(txt, /Fast ragtime chords aren’t transcribed perfectly/);
  assert.match(txt, /Bar 6: may have wrong notes .* how sure: (high|medium|low)/);
  assert.match(txt, /Bar 7: may have missing notes \(heard 0 of \d\)/);
  assert.match(txt, /How sure the review is overall: (high|medium|low)\./);
  assert.match(txt, /No flags in bars 5, 8\./);
  assert.strictEqual(await page.locator('#pages .crhint').count(), 2, 'dashed boxes on the two bars');
  // in Read, a flagged bar is read again (course phase 3), not looped with playback
  assert.strictEqual(await page.locator('#rgReview >> text=Loop bar 6').count(), 0);
  assert.strictEqual(await page.locator('#rgReview >> text=Read bar 6 again').count(), 1);
  // the model came from jsDelivr (the old address isn't served), and the take never left the computer
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('The microphone set-up: tips, a level meter, the note test, calibrating on the page', async () => {
  // Firefox's fake microphone (a steady tone), with no permission prompt
  const micBrowser = await firefox.launch({ headless: !process.env.HEADED, firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.autoplay.default': 0 } });
  const { context, page } = await h.openApp(micBrowser, server.url, { init: () => { try { delete Navigator.prototype.requestMIDIAccess; } catch (e) {} navigator.requestMIDIAccess = undefined; } });
  await openCourse(page);
  assert.match(await page.textContent('#crChecker'), /^Checking with: microphone \(this browser has no MIDI support\)$/);
  assert.strictEqual(await page.textContent('#crMicBtn'), 'Set up the microphone');
  assert.ok((await page.evaluate(() => window.FermataCourse.today()))[0].startsWith('Set up the microphone'));
  await page.click('#crMicBtn');
  assert.strictEqual(await page.isVisible('#crMicV'), true);
  assert.match(await page.textContent('#crMicV'), /right-hand end of the keyboard.*open the lid.*headphones are best/s);
  const meter = async (rms, pk) => { await page.evaluate(([a, b]) => window.FermataCourse.micMeter(a, b), [rms, pk]); return page.textContent('#crMeterTxt'); };
  assert.match(await meter(0.001, 0.01), /Play something/);
  assert.match(await meter(0.01, 0.04), /Quiet: move the computer closer/);
  assert.match(await meter(0.1, 0.4), /Good level/);
  assert.match(await meter(0.4, 0.99), /Too loud/);
  // the note test: C, E and G heard
  await page.evaluate(() => { window.FermataCourse.micHeard(60); window.FermataCourse.micHeard(64); });
  assert.match(await page.textContent('#crHeardMsg'), /Play C, then E, then G/);
  await page.evaluate(() => window.FermataCourse.micHeard(79));
  assert.match(await page.textContent('#crHeardMsg'), /✓ Fermata hears your piano clearly: it found C, E and G\./);
  assert.match(await page.textContent('#crHeard'), /Heard: C4 E4 G5/);
  assert.ok(JSON.parse(await page.evaluate(() => localStorage.getItem('md-course-mic'))).notes);
  // calibrating here: the same steps as Check me's, on this page (the test's microphone hears a steady tone, no keys)
  await page.click('#crCalGo');
  await page.waitForFunction(() => document.querySelectorAll('#crCalLights i').length >= 8);
  await page.waitForFunction(() => /heard 0 of the 8/.test(document.getElementById('crCalMsg').textContent), null, { timeout: 30000 });
  assert.strictEqual(await page.isVisible('#crCalGo'), true);
  // calibrated (as a real take would save it): set up
  await page.evaluate(() => localStorage.setItem('md-rgcal-clicks', '0.085'));
  await page.click('#crMicDone');
  assert.strictEqual(await page.isVisible('#crHome'), true);
  assert.match(await page.textContent('#crChecker'), /set up, calibrated \(85 ms\)/);
  assert.strictEqual(await page.textContent('#crMicBtn'), 'Microphone set-up');
  assert.ok(!(await page.evaluate(() => window.FermataCourse.today())).some(t => /Set up the microphone/.test(t)));
  assert.deepStrictEqual(page.errors, []);
  await context.close();
  await micBrowser.close();
});

test('The song: a section opens looped and scrolled to its bars, the phrases saved as its sections; ragtime cards', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCourse(page);
  // the D section (bars 76-92) in the song in the library (no longer a Course button: the Course reads it, in Read)
  await page.evaluate(() => window.FermataCourse.openSong({ loop: [76, 92] }));
  await h.waitForSheet(page);
  await page.waitForFunction(() => document.getElementById('loopA').value === '76' && document.getElementById('loopB').value === '92', null, { timeout: 20000 });
  await page.waitForFunction(() => document.getElementById('vBody').scrollTop > 500, null, { timeout: 10000 });
  // (a smooth scroll: wait until it stops)
  await page.waitForFunction(() => new Promise(r => { const a = document.getElementById('vBody').scrollTop; setTimeout(() => r(document.getElementById('vBody').scrollTop === a), 250); }), null, { timeout: 10000 });
  const view = await page.evaluate(() => { const b = document.getElementById('vBody').getBoundingClientRect(), c = [...document.querySelectorAll('#pages .loopbox, #pages .cursor, .cursor')].map(e => e.getBoundingClientRect()).find(r => r.height > 0); return c ? { top: c.top, bottom: c.bottom, bTop: b.top, bBottom: b.bottom } : null; });
  assert.ok(view && view.top >= view.bTop - 1 && view.top < view.bBottom, 'the loop’s first bar is on screen: ' + JSON.stringify(view));
  // the phrases and tricky bars are the song's sections (yours would be kept)
  const secs = await page.evaluate(() => window.FermataCourse.sections());
  assert.ok(secs.find(s => s.name === 'A 1 · bars 5–8' && s.a === 5 && s.b === 8 && s.course));
  assert.ok(secs.find(s => s.name === 'Tricky: bar 6 (bars 6–7)' && s.a === 6 && s.b === 7));
  assert.ok(!secs.find(s => s.name.startsWith('A again 1')), 'a phrase that repeats an earlier one isn’t listed twice');
  const n = secs.length;
  await page.click('#vBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  await page.click('#crSongOpen');
  await h.waitForSheet(page);
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.sections())).length, n, 'not added twice');
  await page.click('#vBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  await page.waitForFunction(() => document.querySelectorAll('#crList .critem').length > 10);
  // the checklist: dynamics judged by you; the ragtime cards
  const list = await page.evaluate(() => window.FermataCourse.checklist());
  assert.match(list.find(i => i.id === 'dynamics').detail, /Judged by you, not the microphone/);
  assert.deepStrictEqual(list.find(i => i.id === 'jumps').links[0], { learn: 'oompah' });
  assert.deepStrictEqual(list.find(i => i.id === 'tempo').links.slice(0, 2), [{ learn: 'tempo' }, { learn: 'ragslow' }]);
  await page.click('.critem[data-id="tempo"] .crlinks button:nth-child(2)');
  await page.waitForFunction(() => document.getElementById('srLearnScrim').classList.contains('open'));
  const card = await page.textContent('#srCardView');
  assert.match(card, /Ragtime: don’t rush/); assert.match(card, /It is never right to play Ragtime fast\./);
  await page.click('#srCardView >> text=Hear it rushed (♩ = 112)');
  await page.waitForTimeout(300);
  await page.click('#srLearnClose');
  const cards = await page.evaluate(() => window.FermataSight.cards.filter(c => c.group === 'Ragtime').map(c => c.id));
  assert.deepStrictEqual(cards, ['ragtempo', 'ragslow', 'ragsync', 'oompah', 'ragpedal']);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});
