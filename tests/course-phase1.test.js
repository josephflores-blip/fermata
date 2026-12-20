// Course phase 1: the song (The Entertainer, from the Mutopia Project's public-domain score) inside the app, what it
// uses worked out from the score, an honest level and time, the self-check and profile, quick checks, Key rush,
// Today's practice, and checking by MIDI keyboard first (exact keys, chords, velocity) with the microphone otherwise.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// A MIDI keyboard the browser already allows (as Chrome remembers), so Fermata connects without a click
const fakeMidi = () => {
  const input = { state: 'connected', name: 'Test Piano', onmidimessage: null };
  navigator.requestMIDIAccess = async () => ({ inputs: new Map([['kbd', input]]), onstatechange: null });
  const q = navigator.permissions.query.bind(navigator.permissions);
  navigator.permissions.query = d => d && d.name === 'midi' ? Promise.resolve({ state: 'granted' }) : q(d);
  window.__send = data => input.onmidimessage && input.onmidimessage({ data });
};
async function openCourse(page) {
  await page.click('#crBtn');
  await page.waitForFunction(() => document.querySelectorAll('#crList .critem').length > 10, null, { timeout: 30000 });
}

test('The song: inside the app as built from the source, credited, and worked out from the score', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await openCourse(page);
  // the same score the build made from Mutopia's file (and checked note for note against Mutopia's MIDI)
  const xml = await page.evaluate(() => window.FermataCourse.xml());
  assert.strictEqual(xml, fs.readFileSync(path.join(h.ROOT, 'songs/entertainer/entertainer.musicxml'), 'utf8'));
  const credit = await page.textContent('#crCredit');
  assert.match(credit, /Mutopia Project \(Mutopia-2008\/12\/21-263\), public domain, from the 1902 John Stark & Son edition/);
  const an = await page.evaluate(() => window.FermataCourse.analysis());
  assert.deepStrictEqual(an.keys.map(k => [k.name, k.from, k.to]), [['C major', 1, 54], ['F major', 55, 71], ['C major', 72, 92]]);
  assert.strictEqual(an.smallest, '16th');
  assert.strictEqual(an.repeats.written, 92);
  assert.strictEqual(an.repeats.sections, 4);
  assert.strictEqual(an.repeats.played, 152, 'intro, AA, BB, A, CC, the link, DD');
  assert.strictEqual(an.tempo, 72);
  assert.ok(an.ottava, '8va in the B section');
  assert.ok(an.dynamics.marks.p && an.dynamics.marks.f, 'p and f');
  assert.ok(an.sync.count > 50 && an.sync.bars.length > 30, 'lots of syncopation: ' + an.sync.count);
  assert.ok(an.jumps.L.max >= 12 && an.jumps.L.big > 40, 'a stride left hand');
  assert.ok(an.unique < 92, 'it repeats: ' + an.unique + ' different bars');
  // the checklist links each item to a Learn card or the unit that trains it (course phase 3)
  const list = await page.evaluate(() => window.FermataCourse.checklist());
  for (const id of ['keys', 'sixteenths', 'sync', 'ties', 'range', 'jumps', 'accidentals', 'repeats', 'dynamics', 'tempo'])
    assert.ok(list.find(i => i.id === id), 'checklist has ' + id);
  assert.ok(list.every(i => i.links.length), 'every item links somewhere');
  assert.deepStrictEqual(list.find(i => i.id === 'sync').links, [{ learn: 'syncopation' }, { unit: 2 }]);
  // a Learn card opens from the checklist, over the Course page
  await page.click('.critem[data-id="sync"] .crlinks button:first-child');
  await page.waitForFunction(() => document.getElementById('srLearnScrim').classList.contains('open'));
  assert.match(await page.textContent('#srCardView'), /yncopation/);
  await page.click('#srLearnClose');
  // the honest level, and times that change with the minutes a day
  assert.match(await page.textContent('#crLevel'), /About Grade 5–6/);
  const t20 = await page.textContent('#crLevel .crtime tbody');
  await page.selectOption('#crMins', '10');
  const t10 = await page.textContent('#crLevel .crtime tbody');
  assert.notStrictEqual(t10, t20);
  assert.match(await page.textContent('#crLevel .crnote'), /At 10 minutes a day/);
  // marking an item known is your choice, and can be undone
  await page.click('.critem[data-id="repeats"] .crknow');
  assert.ok(await page.$('.critem.yes[data-id="repeats"]'));
  await page.click('.critem[data-id="repeats"] .crknow');
  assert.ok(await page.$('.critem.no[data-id="repeats"]'));
  // no keyboard: the microphone, with a way to connect one
  assert.match(await page.textContent('#crChecker'), /Checking with: microphone/);
  assert.ok(await page.isVisible('#crConnect'));
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('MIDI first: found by itself, exact keys in Key rush, chords checked, velocity read; the self-check saves the profile', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: fakeMidi });
  await openCourse(page);
  await page.waitForFunction(() => /MIDI keyboard \(Test Piano\)/.test(document.getElementById('crChecker').textContent));
  assert.strictEqual(await page.isVisible('#crConnect'), false);
  // velocity, releases and the pedal reach the course
  await page.evaluate(() => { window.__send([0x90, 60, 37]); });
  const lm = await page.evaluate(() => window.FermataCourse.lastMidi()); assert.deepStrictEqual([lm.type, lm.note, lm.vel], ['on', 60, 37]);
  await page.evaluate(() => { window.__send([0x80, 60, 0]); window.__send([0xb0, 64, 127]); });
  assert.strictEqual((await page.evaluate(() => window.FermataCourse.lastMidi())).down, true);
  await page.evaluate(() => window.__send([0xb0, 64, 0]));
  // the self-check: notes, with a 20-note quick check on the keyboard
  await page.click('#crSelfGo');
  await page.waitForSelector('#crSelf:not([hidden])');
  assert.match(await page.textContent('#crQTitle'), /Reading notes/);
  for (const v of ['treble', 'bass', 'ledger']) await page.check(`#crQBody input[data-g="notes"][value="${v}"]`);
  await page.click('#crQBody [data-act="fast-notes"]');
  await page.waitForFunction(() => window.FermataCourse.rushTarget() != null);
  for (let i = 0; i < 20; i++) {
    const want = await page.evaluate(() => window.FermataCourse.rushTarget());
    if (i === 0) await page.evaluate(w => { window.__send([0x90, w + 1, 80]); window.__send([0x80, w + 1, 0]); }, want);   // one wrong key
    await page.evaluate(w => { window.__send([0x90, w, 80]); window.__send([0x80, w, 0]); }, want);
    if (i < 19) await page.waitForFunction(p => window.FermataCourse.rushTarget() !== p || document.querySelector('#crDStat').textContent.includes(' right first time · '), want);
  }
  await page.waitForSelector('#crDDone:not([hidden])');
  assert.match(await page.textContent('#crDStat'), /20 notes: 19 right first time \(95%\).*Passed/);
  await page.click('#crDDone');
  assert.match(await page.textContent('#crQBody'), /Checked ✓/);
  // chords: three known, then the quick check played on the keyboard (any inversion)
  await page.click('#crQNext');
  for (const c of ['C', 'F', 'G']) await page.click(`#crQBody .crchip[data-v="${c}"]`);
  await page.click('#crQBody [data-act="fast-chords"]');
  for (let i = 0; i < 6; i++) {
    await page.waitForFunction(() => window.FermataCourse.chordTarget() != null);
    const pcs = await page.evaluate(() => window.FermataCourse.chordTarget());
    const notes = pcs.map(p => 60 + p);
    await page.evaluate(ns => { for (const n of ns) window.__send([0x90, n, 70]); }, notes);
    await page.waitForFunction(k => { const t = window.FermataCourse.chordTarget(); return t == null || document.querySelector('#crDStat').textContent.startsWith((k + 2) + ' of 6') || !document.querySelector('#crDDone').hidden; }, i);
    await page.evaluate(ns => { for (const n of ns) window.__send([0x80, n, 0]); }, notes);
  }
  await page.waitForSelector('#crDDone:not([hidden])');
  assert.match(await page.textContent('#crDStat'), /6 of 6 right first time\. Passed/);
  await page.click('#crDDone');
  // scales; hands together skipped as known; the rest
  await page.click('#crQNext');
  for (const k of ['C', 'F', 'G']) await page.click(`#crQBody .crchip[data-v="${k}"]`);
  await page.click('#crQNext');
  await page.check('#crQBody input[data-g="hands"][value="broken"]');
  await page.click('#crQBody [data-act="skip-hands"]');
  assert.match(await page.textContent('#crQBody'), /Skipped: you know it/);
  await page.click('#crQNext');
  await page.check('#crQBody input[data-g="rhythm"][value="eqe"]');
  await page.check('#crQBody input[data-g="rhythm"][value="ties"]');
  await page.click('#crQNext');
  await page.check('#crQBody input[data-g="stride"][value="none"]');
  await page.click('#crQNext');
  await page.check('#crQBody input[data-g="span"][value="9"]');
  await page.click('#crQNext');
  assert.match(await page.textContent('#crQTitle'), /Key speed/);
  await page.click('#crQNext');   // Save my profile
  await page.waitForSelector('#crHome:not([hidden])');
  const prof = await page.evaluate(() => JSON.parse(localStorage.getItem('md-course-profile')));
  assert.deepStrictEqual(prof.notes, { treble: true, bass: true, ledger: true });
  assert.deepStrictEqual(prof.fast, { notes: 'checked', chords: 'checked', hands: 'skipped' });
  assert.deepStrictEqual(prof.chords.known, ['C', 'F', 'G']);
  assert.deepStrictEqual(prof.scales.keys, ['C', 'G', 'F']);
  assert.strictEqual(prof.hands, 'broken'); assert.strictEqual(prof.stride, 'none'); assert.strictEqual(prof.span, 9);
  // the profile shows, and the checklist uses it
  assert.match(await page.textContent('#crProfile'), /✓ checked/);
  const list = await page.evaluate(() => window.FermataCourse.checklist());
  assert.strictEqual(list.find(i => i.id === 'range').status, 'yes', 'notes checked on the keyboard');
  assert.strictEqual(list.find(i => i.id === 'keys').status, 'yes', 'C and F scales');
  assert.strictEqual(list.find(i => i.id === 'sync').status, 'part', 'from the self-check');
  // a timed Key rush keeps the key speed and its history
  await page.click('#crUnits [data-unit="1"] [data-go="rush"]');
  await page.waitForFunction(() => window.FermataCourse.rushTarget() != null);
  for (let i = 0; i < 5; i++) {
    const want = await page.evaluate(() => window.FermataCourse.rushTarget());
    await page.evaluate(w => { window.__send([0x90, w, 80]); window.__send([0x80, w, 0]); }, want);
    await page.waitForTimeout(60);
  }
  await page.click('#crDStop');
  await page.waitForSelector('#crDDone:not([hidden])');
  const prof2 = await page.evaluate(() => JSON.parse(localStorage.getItem('md-course-profile')));
  assert.strictEqual(prof2.keySpeed.n, 5); assert.strictEqual(prof2.keySpeed.via, 'midi');
  await page.click('#crDDone');
  assert.match(await page.textContent('#crUnits [data-unit="1"]'), /last 2: /);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('Today and the song: added to the library with its credit, back to the course, a section read whole', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await openCourse(page);
  // (course phase 3: no listening first; the song's taste is offered, yours to take)
  const today = await page.evaluate(() => window.FermataCourse.today());
  assert.ok(today.some(t => /self-check/.test(t)) && today.some(t => /Key rush/.test(t)) && today.some(t => /Optional: a taste of the song, bars 5–8, right hand, in Read/.test(t)), today.join(' | '));
  assert.ok(!today.some(t => /Listen/.test(t)), today.join(' | '));
  // the song goes into the library, with its credit
  await page.click('#crSongOpen');
  await h.waitForSheet(page);
  const it = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('music-desk'); q.onsuccess = () => { const g = q.result.transaction('scores').objectStore('scores').getAll(); g.onsuccess = () => r(g.result.map(x => ({ title: x.title, composer: x.composer, songId: x.songId, notes: x.notes }))); }; }));
  assert.strictEqual(it.length, 1);
  assert.strictEqual(it[0].songId, 'entertainer'); assert.strictEqual(it[0].composer, 'Scott Joplin');
  assert.match(it[0].notes, /Mutopia Project/);
  assert.strictEqual(await page.textContent('#pBpm'), '72');
  // Back: the Course page again; the song now opens instead of being added
  await page.click('#vBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  await page.waitForFunction(() => document.querySelectorAll('#crList .critem').length > 10);
  assert.strictEqual(await page.textContent('#crSongOpen'), 'Open the song');
  // a step of Today: the taste opens in Read; back, it's ticked
  await page.click('#crToday .crgo >> text=Optional: a taste of the song, bars 5–8, right hand, in Read');
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
  await page.click('#crPBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  assert.ok(await page.$('#crToday li.done'));
  // the song isn't added twice; a section is read whole, in Read (the A section, bars 5-21)
  await page.click('#crSongOpen');
  await h.waitForSheet(page);
  await page.click('#vBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  await page.click('#crUnits [data-unit="6"] [data-go="open"]');
  await page.waitForFunction(() => !document.getElementById('crPathBox').hidden);
  await page.click('#crPath [data-whole="w5"]');
  await page.waitForSelector('#crPanel:not([hidden])', { timeout: 30000 });
  await h.waitForSheet(page);
  const st = await page.evaluate(() => window.FermataCourse.stage());
  assert.strictEqual(st.pid, 'w5'); assert.strictEqual(st.rid, 'full'); assert.deepStrictEqual([st.bars[0], st.bars[st.bars.length - 1]], [5, 21]);
  assert.strictEqual(await page.isVisible('#pbar .pin'), false, 'no play button in Read');
  await page.click('#crPBack');
  await page.waitForFunction(() => document.getElementById('crScrim').classList.contains('open'));
  const n = await page.evaluate(() => new Promise(r => { const q = indexedDB.open('music-desk'); q.onsuccess = () => { const g = q.result.transaction('scores').objectStore('scores').count(); g.onsuccess = () => r(g.result); }; }));
  assert.strictEqual(n, 1);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});

test('Without a keyboard: the microphone is the checker, and it finds single notes', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: () => { try { delete Navigator.prototype.requestMIDIAccess; } catch (e) {} navigator.requestMIDIAccess = undefined; } });
  await openCourse(page);
  assert.match(await page.textContent('#crChecker'), /Checking with: microphone \(this browser has no MIDI support\)/);
  assert.strictEqual(await page.isVisible('#crConnect'), false);
  assert.deepStrictEqual(await page.evaluate(() => window.FermataCourse.micTest(440)), [69]);
  assert.deepStrictEqual(await page.evaluate(() => window.FermataCourse.micTest(261.63)), [60]);
  assert.deepStrictEqual(await page.evaluate(() => window.FermataCourse.micTest(98)), [43]);
  assert.deepStrictEqual(page.errors, []);
  await context.close();
});
