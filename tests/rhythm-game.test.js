// Rhythm game: the listening (when each note starts, which note it is) and the scoring, run in the page on made-up
// piano sound (piano-synth.js), then the game itself in the viewer with Firefox's fake microphone.
// The listening tests print what they measured: how many notes were found, false notes, timing error.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { firefox } = require('playwright');
const h = require('./helpers');

const SYNTH = fs.readFileSync(path.join(__dirname, 'piano-synth.js'), 'utf8');
let server, browser, page;

before(async () => {
  server = await h.startServer();
  browser = await firefox.launch({
    headless: !process.env.HEADED,
    // A fake microphone, with no permission prompt
    firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.autoplay.default': 0 }
  });
  ({ page } = await h.openApp(browser, server.url));
  await page.addScriptTag({ content: SYNTH });
});
after(async () => { if (browser) await browser.close(); if (server) server.stop(); });

const table = rows => rows.map(r => Object.entries(r).map(([k, v]) => k === 'name' ? String(v).padEnd(24) : k + ' ' + v).join('  ')).join('\n');

test('Note starts: made-up piano sound, timing error and false notes', async () => {
  const r = await page.evaluate(() => {
    const { synth, rng } = window.PianoSynth, F = window.FermataRhythm;
    const sc = [];
    { const R = rng(11), ns = []; let t = 0.5; for (let i = 0; i < 40; i++) { ns.push({ t, midi: 33 + Math.floor(R() * 62), vel: 0.15 + 0.85 * R(), d: 0.35 }); t += 0.45 + R() * 0.3; } sc.push({ name: 'single notes (48 kHz)', ns, dur: t + 1, sr: 48000 }); }
    { const R = rng(12), ns = [], on = []; let t = 0.5; for (let i = 0; i < 24; i++) { const root = 40 + Math.floor(R() * 30); for (let j = 0; j < 3 + Math.floor(R() * 2); j++) ns.push({ t: t + R() * 0.012, midi: root + [0, 4, 7, 12][j], vel: 0.4 + 0.5 * R(), d: 0.5 }); on.push(t); t += 0.6 + R() * 0.3; } sc.push({ name: 'chords', ns, on, dur: t + 1 }); }
    { const R = rng(13), ns = []; let t = 0.5, m = 64; for (let i = 0; i < 48; i++) { m = Math.max(55, Math.min(80, m + Math.round((R() - 0.5) * 5))); ns.push({ t, midi: m, vel: 0.45 + 0.3 * R(), off: t + 0.165 }); t += 0.125; } sc.push({ name: 'legato 16ths at 120', ns, dur: t + 1 }); }
    { const ns = []; let t = 0.5; for (let i = 0; i < 36; i++) { ns.push({ t, midi: 60, vel: 0.5 + 0.1 * Math.sin(i), off: t + 0.15 }); t += 1 / 6; } sc.push({ name: 'same note, 6 a second', ns, dur: t + 1 }); }
    { const R = rng(15), ns = [], on = []; let t = 0.5; for (let i = 0; i < 12; i++) { [48, 55, 64, 67].forEach(m => ns.push({ t, midi: m, vel: 1, d: 0.8, pedal: true })); on.push(t); const t2 = t + 0.15 + R() * 0.15; ns.push({ t: t2, midi: 72 + Math.floor(R() * 7), vel: 0.12, d: 0.3 }); on.push(t2); t += 1.1; } sc.push({ name: 'soft note after loud chord', ns, on, dur: t + 1 }); }
    { const ns = []; let t = 0.5; for (let b = 0; b < 6; b++) { [48, 55, 60, 64, 67, 72, 67, 64].forEach((m, k) => ns.push({ t: t + k * 0.18, midi: m + (b % 2 ? 2 : 0), vel: 0.5, d: 2, pedal: true })); t += 8 * 0.18; } sc.push({ name: 'pedalled arpeggios', ns, dur: t + 2 }); }
    { const R = rng(17), ns = [], clicks = [], quiet = []; for (let k = 0; k < 28; k++) { clicks.push({ t: 0.5 + k * 0.75 + 0.085, accent: k % 4 === 0 }); if (k < 4) quiet.push(0.5 + k * 0.75); }
      let t = 3.5; for (let i = 0; i < 28; i++) { ns.push({ t: t + (R() < 0.5 ? 0 : 0.375) + (R() - 0.5) * 0.03, midi: 55 + Math.floor(R() * 20), vel: 0.3 + 0.5 * R(), d: 0.3 }); t += 0.6; }
      ns.sort((a, b) => a.t - b.t);
      sc.push({ name: 'loud clicks from speaker', ns, dur: 21, clicks, gate: { clicks: clicks.map((c, k) => 0.5 + k * 0.75), quiet } }); }
    const rows = [], all = []; let H = 0, N = 0, FA = 0, D = 0;
    for (const s of sc) {
      const sr = s.sr || 24000;
      const y = synth(sr, s.dur, s.ns, { seed: 3, echo: true, detune: 8, clicks: s.clicks, clickLevel: 1.5, softClicks: true });
      let det = F.detectOnsets(y, sr, s.clicks ? { ignoreFreqs: F.clickHz, ignoreWidth: 300 } : {});
      if (s.gate) det = F.clickGate(det, s.gate.clicks, s.gate.quiet).onsets;
      let truth = s.on;
      if (!truth) { truth = []; [...new Set(s.ns.map(n => n.t))].sort((a, b) => a - b).forEach(t => { if (!truth.length || t - truth[truth.length - 1] >= 0.04) truth.push(t); }); }
      const used = new Set(), errs = [];
      for (const t of truth) { let b = -1, bd = 1e9; det.forEach((d, j) => { if (!used.has(j) && Math.abs(d.t - t) < bd) { bd = Math.abs(d.t - t); b = j; } }); if (b >= 0 && bd <= 0.05) { used.add(b); errs.push((det[b].t - t) * 1000); } }
      const ab = errs.map(Math.abs).sort((a, b) => a - b), fa = det.length - used.size;
      rows.push({ name: s.name, found: errs.length + '/' + truth.length, false: fa, 'mean ms': (errs.reduce((a, b) => a + b, 0) / errs.length).toFixed(1), 'p95 ms': ab[Math.floor(0.95 * (ab.length - 1))].toFixed(1), 'worst ms': ab[ab.length - 1].toFixed(1) });
      H += errs.length; N += truth.length; FA += fa; D += det.length; all.push(...errs);
    }
    const mean = all.reduce((a, b) => a + b, 0) / all.length, ab = all.map(Math.abs).sort((a, b) => a - b);
    const sd = Math.sqrt(all.reduce((a, b) => a + (b - mean) ** 2, 0) / all.length);
    return { rows, hit: H / N, falseRate: FA / D, mean, sd, p95: ab[Math.floor(0.95 * (ab.length - 1))], worst: ab[ab.length - 1], n: N };
  });
  console.log('\nRhythm game, note starts on made-up piano sound:\n' + table(r.rows) +
    `\nAll ${r.n} notes: found ${(r.hit * 100).toFixed(1)}%, false notes ${(r.falseRate * 100).toFixed(1)}%, timing error mean ${r.mean.toFixed(1)} ms (sd ${r.sd.toFixed(1)}), 95% within ${r.p95.toFixed(1)} ms, worst ${r.worst.toFixed(1)} ms\n`);
  assert.ok(r.hit >= 0.98, 'found ' + r.hit);
  assert.ok(r.falseRate <= 0.03, 'false notes ' + r.falseRate);
  assert.ok(r.p95 <= 8, '95th percentile ' + r.p95 + ' ms');
  assert.ok(r.worst <= 25, 'worst ' + r.worst + ' ms');
  assert.ok(Math.abs(r.mean) <= 5, 'bias ' + r.mean + ' ms');
});

test('Clicks the microphone hears are set aside; with headphones nothing is dropped', async () => {
  const r = await page.evaluate(() => {
    const { synth } = window.PianoSynth, F = window.FermataRhythm, sr = 24000;
    const clickAt = []; for (let k = 0; k < 26; k++) clickAt.push(0.5 + k * 0.75);
    const heard = clickAt.map((t, k) => ({ t: t + 0.085, accent: k % 4 === 0 }));
    const sparse = [5.75, 9.5, 9.875, 12.5, 16.25].map((t, i) => ({ t, midi: [64, 67, 60, 60, 72][i], vel: 0.25, d: 0.5 }));
    const out = {};
    for (const [name, ns, clicks, soft] of [['clicks only', [], heard, true], ['few notes, loud clicks', sparse, heard, true], ['few notes, headphones', sparse, [], true], ['the usual sharp click', sparse, heard, false]]) {
      const y = synth(sr, 20, ns, { seed: 4, echo: true, noise: 0.0005, clicks, clickLevel: 1.5, softClicks: soft });
      const det = F.detectOnsets(y, sr, { ignoreFreqs: F.clickHz, ignoreWidth: 300 });
      const g = F.clickGate(det, clickAt, clickAt.slice(0, 4));
      const found = ns.filter(n => g.onsets.some(o => Math.abs(o.t - n.t) < 0.05)).length;
      out[name] = { heard: g.heard, delay: g.delay, found, notes: ns.length, falseNotes: g.onsets.length - found, before: det.length };
    }
    return out;
  });
  console.log('Clicks heard by the microphone:\n' + Object.entries(r).map(([k, v]) => '  ' + k.padEnd(24) + JSON.stringify(v)).join('\n'));
  assert.equal(r['clicks only'].heard, true);
  assert.ok(Math.abs(r['clicks only'].delay - 0.085) < 0.01, 'click delay found');
  assert.equal(r['clicks only'].falseNotes, 0, 'no clicks taken for notes');
  assert.equal(r['few notes, loud clicks'].found, 5);
  assert.equal(r['few notes, loud clicks'].falseNotes, 0);
  assert.equal(r['few notes, headphones'].heard, false);
  assert.equal(r['few notes, headphones'].found, 5);
  assert.equal(r['few notes, headphones'].falseNotes, 0);
});

test('Which note: right notes stay right, wrong notes are caught, unclear ones are left unmarked', async () => {
  const r = await page.evaluate(() => {
    const { synth, rng } = window.PianoSynth, F = window.FermataRhythm, sr = 24000;
    const cases = [['single notes C2–C7', 0.6, false, 36, 96, 1], ['low notes A0–C3', 0.5, false, 21, 48, 1], ['high notes', 0.2, false, 84, 104, 0], ['8ths at 120, pedal down', 0.25, true, 48, 84, 0],
      ['legato 16ths at 120', 0.125, false, 55, 80, 0], ['16ths, pedal down', 0.125, true, 55, 80, 0], ['bass, pedal down', 0.3, true, 33, 55, 0], ['same note, pedal down', 0.2, true, 60, 60, 0], ['same note, legato', 0.17, false, 67, 67, 0]];
    const rows = []; const T = { right: 0, rightOk: 0, wrong: 0, wrongCaught: 0, falseWrong: 0, unclear: 0, n: 0 };
    for (const [name, gap, pedal, lo, hi, rand] of cases) {
      const R = rng(5), ns = []; let t = 0.4, m = (lo + hi) >> 1;
      for (let i = 0; i < 60; i++) {
        if (rand) m = lo + Math.floor(R() * (hi - lo + 1)); else m = Math.max(lo, Math.min(hi, m + Math.round((R() - 0.5) * 7)));
        let play = m, wrong = false;
        if (R() < 0.2) { const d = [1, -1, 2, -2, 12, -12, 5, -7][Math.floor(R() * 8)]; if (play + d >= 21 && play + d <= 108) { play += d; wrong = true; } }
        ns.push({ t, midi: play, want: m, wrong, vel: 0.35 + 0.3 * R(), off: pedal ? t + 3 : t + Math.min(gap, 0.4) + 0.03, pedal }); t += gap;
      }
      const y = synth(sr, t + 1, ns, { seed: 9, echo: true, detune: 8 });
      const det = F.detectOnsets(y, sr);
      const s = { right: 0, rightOk: 0, wrong: 0, wrongCaught: 0, falseWrong: 0, unclear: 0, n: 0 };
      for (const n of ns) {
        const j = det.findIndex(o => Math.abs(o.t - n.t) < 0.04); if (j < 0) continue;
        s.n++;
        const ev = F.noteEvidence(y, sr, det[j].t, j ? det[j - 1].t : null, j + 1 < det.length ? det[j + 1].t : null);
        const c = F.checkNote(ev, n.want, 0, false);
        if (!c.checked) { s.unclear++; continue; }
        if (n.wrong) { s.wrong++; if (!c.ok) s.wrongCaught++; } else { s.right++; if (c.ok) s.rightOk++; else s.falseWrong++; }
      }
      Object.keys(T).forEach(k => T[k] += s[k]);
      rows.push({ name, 'right kept': s.rightOk + '/' + s.right, 'wrong caught': s.wrongCaught + '/' + s.wrong, 'called wrong but right': s.falseWrong, unclear: s.unclear });
    }
    // Octave: with "any octave counts", an octave up is fine; otherwise it's wrong
    const y = synth(sr, 2, [{ t: 0.3, midi: 72, vel: 0.6, d: 0.6 }], { seed: 2 });
    const ev = F.noteEvidence(y, sr, F.detectOnsets(y, sr)[0].t, null, null);
    const oct = { anyOctave: F.checkNote(ev, 60, 0, true).ok, exact: F.checkNote(ev, 60, 0, false).ok, within1: F.checkNote(ev, 71, 1, false).ok };
    return { rows, T, oct };
  });
  const T = r.T;
  console.log('Rhythm game, which note (20% of notes deliberately wrong by 1, 2, 5, 7 or 12 semitones):\n' + table(r.rows) +
    `\nAll: right notes kept ${T.rightOk}/${T.right}, wrong notes caught ${T.wrongCaught}/${T.wrong}, right notes called wrong ${T.falseWrong}, unclear ${T.unclear}/${T.n}\n`);
  assert.ok(T.rightOk / T.right >= 0.98, 'right notes kept');
  assert.ok(T.falseWrong / T.right <= 0.01, 'right notes called wrong');
  assert.ok(T.wrongCaught / T.wrong >= 0.85, 'wrong notes caught');
  assert.ok(T.unclear / T.n <= 0.08, 'unclear');
  assert.deepEqual(r.oct, { anyOctave: true, exact: false, within1: true });
});

test('Calibration: the median delay of 8 played notes; too few or too uneven asks to try again', async () => {
  const r = await page.evaluate(() => {
    const { synth, rng } = window.PianoSynth, F = window.FermataRhythm, sr = 24000;
    const clicks = []; for (let k = 0; k < 12; k++) clicks.push(0.8 + k * 0.6);
    const run = (lat, jitter, count, speaker) => {
      const R = rng(21), ns = clicks.slice(4, 4 + count).map(c => ({ t: c + lat + (R() * 2 - 1) * jitter, midi: 62, vel: 0.5, d: 0.3 }));
      const y = synth(sr, 9, ns, { seed: 6, echo: true, clicks: speaker ? clicks.map((t, k) => ({ t: t + 0.06, accent: k % 4 === 0 })) : [], clickLevel: 1, softClicks: true });
      let on = F.detectOnsets(y, sr, speaker ? { ignoreFreqs: F.clickHz, ignoreWidth: 300 } : {});
      if (speaker) on = F.clickGate(on, clicks, clicks.slice(0, 4)).onsets;
      return F.calibrate(clicks.slice(4), on);
    };
    return { headphones: run(0.09, 0.006, 8, false), speaker: run(0.14, 0.006, 8, true), few: run(0.09, 0.006, 3, false), uneven: run(0.09, 0.08, 8, false) };
  });
  console.log('Calibration: ' + JSON.stringify(r));
  assert.equal(r.headphones.ok, true); assert.ok(Math.abs(r.headphones.median - 0.09) < 0.008, 'headphones median ' + r.headphones.median);
  assert.equal(r.speaker.ok, true); assert.ok(Math.abs(r.speaker.median - 0.14) < 0.008, 'speaker median ' + r.speaker.median);
  assert.equal(r.few.ok, false); assert.equal(r.few.why, 'few');
  assert.equal(r.uneven.ok, false); assert.equal(r.uneven.why, 'spread');
});

test('Scoring a take: matching, missed and extra notes, rushing and dragging, chords, weakest bars', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataRhythm;
    const ex = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((t, i) => ({ t, t1: t, n: [60 + i], mono: true, bar: Math.floor(i / 2) }));
    const at = d => ex.map(e => ({ t: e.t + d }));
    const out = {};
    const s1 = F.scoreTake(ex, at(0.01), { window: 0.1 }); out.perfect = [s1.accuracy, s1.misses, s1.extras.length, s1.tendency];
    const s2 = F.scoreTake(ex, at(0.13), { window: 0.1, calib: 0.12 }); out.calibrated = [s2.accuracy, Math.round(s2.meanOff * 1000)];
    out.late = F.scoreTake(ex, at(0.04), { window: 0.1 }).tendency;
    out.early = F.scoreTake(ex, at(-0.04), { window: 0.1 }).tendency;
    const on = ex.filter((e, i) => i !== 3).map(e => ({ t: e.t })); on.push({ t: 2.25 }); on.sort((a, b) => a.t - b.t);
    const s3 = F.scoreTake(ex, on, { window: 0.1 }); out.missAndExtra = [s3.misses, s3.events[3].hit, s3.extras.length];
    const s4 = F.scoreTake(ex, at(0.12), { window: 0.1 }); out.outsideWindow = [s4.hits, s4.extras.length];
    // Two notes 0.1 s apart and one start between them: it counts once
    const s5 = F.scoreTake([{ t: 1, n: [60], mono: true }, { t: 1.1, n: [62], mono: true }], [{ t: 1.05 }], { window: 0.1 }); out.oneStartOnce = s5.hits;
    // A chord is timing only; a rolled chord's later notes and a grace note aren't extra notes
    const s6 = F.scoreTake([{ t: 1, t1: 1, n: [60, 64, 67], mono: false }, { t: 2, t1: 2.15, n: [48, 55, 64], mono: false }, { t: 3, t1: 3, n: [72], mono: true }],
      [{ t: 1.0 }, { t: 2.0 }, { t: 2.08 }, { t: 2.15 }, { t: 2.92 }, { t: 3.0 }], { window: 0.1, allow: [2.92] });
    out.chords = [s6.hits, s6.extras.length, s6.events[0].pitch.why, s6.notes.rhythmOnly];
    // Pitch checks come from the check function; a wrong note halves its bar's score
    const s7 = F.scoreTake(ex, at(0), { window: 0.1, check: i => ({ checked: true, ok: i !== 2, played: 61 }) });
    out.pitch = [s7.notes.checked, s7.notes.right, s7.notes.wrong, s7.bars[1].score];
    out.weakest = F.weakest([{ bar: 0, score: 1 }, { bar: 1, score: 1 }, { bar: 2, score: 0.3 }, { bar: 3, score: 0.5 }, { bar: 4, score: 1 }, { bar: 5, score: 1 }]);
    out.weakestLone = F.weakest([{ bar: 0, score: 1 }, { bar: 1, score: 0.4 }, { bar: 2, score: 0.9 }]);
    out.allGood = F.weakest([{ bar: 0, score: 1 }, { bar: 1, score: 0.97 }]);
    return out;
  });
  assert.deepEqual(r.perfect, [1, 0, 0, 'steady']);
  assert.deepEqual(r.calibrated, [1, 10]);
  assert.equal(r.late, 'dragging'); assert.equal(r.early, 'rushing');
  assert.deepEqual(r.missAndExtra, [1, false, 1]);
  assert.deepEqual(r.outsideWindow, [0, 7]);   // the last one is past the take's end
  assert.equal(r.oneStartOnce, 1);
  assert.deepEqual(r.chords, [3, 0, 'chord', 2]);
  assert.deepEqual(r.pitch, [8, 7, 1, 0.75]);
  assert.deepEqual(r.weakest, { a: 2, b: 3 });
  assert.deepEqual(r.weakestLone, { a: 1, b: 2 });
  assert.equal(r.allGood, null);
});

test('Exercises: full 4/4 bars at every level, rhythm and same-note kinds', async () => {
  const r = await page.evaluate(() => {
    const F = window.FermataRhythm, out = [];
    for (const kind of ['rhythm', 'repeat']) for (let level = 0; level < 4; level++) for (let seed = 1; seed <= 6; seed++) {
      const xml = F.exerciseXml({ kind, level, seed, bars: 8, midi: 67 });
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (doc.querySelector('parsererror')) { out.push({ kind, level, seed, error: 'parse' }); continue; }
      const ms = [...doc.querySelectorAll('measure')];
      const sums = ms.map(m => [...m.querySelectorAll('note')].reduce((s, n) => s + (+n.querySelector('duration').textContent), 0));
      const types = new Set([...doc.querySelectorAll('note type')].map(t => t.textContent));
      const tieStarts = doc.querySelectorAll('tie[type="start"]').length, tieStops = doc.querySelectorAll('tie[type="stop"]').length;
      const steps = new Set([...doc.querySelectorAll('pitch')].map(p => p.textContent));
      out.push({ kind, level, seed, bars: ms.length, sums: [...new Set(sums)], types: [...types], ties: tieStarts === tieStops, triplets: doc.querySelectorAll('time-modification').length, pitches: steps.size });
    }
    return out;
  });
  for (const x of r) {
    assert.ok(!x.error, JSON.stringify(x));
    assert.equal(x.bars, 8); assert.deepEqual(x.sums, [48], 'every bar is 4 beats: ' + JSON.stringify(x));
    assert.ok(x.ties, 'ties start and stop'); assert.equal(x.pitches, 1, 'one note throughout');
  }
  const pick = (kind, level) => r.filter(x => x.kind === kind && x.level === level);
  assert.ok(pick('rhythm', 0).every(x => x.types.every(t => ['quarter', 'half', 'whole'].includes(t))), 'Easy: beats and longer');
  assert.ok(pick('rhythm', 3).some(x => x.triplets > 0) && pick('rhythm', 3).some(x => x.types.includes('16th')), 'Expert: triplets and 16ths');
  assert.deepEqual(pick('repeat', 1)[0].types.sort(), ['eighth', 'whole']);
});

test('Rhythm game in the viewer: calibrating, a take on a same-note exercise, the results', async () => {
  const errors = page.errors;
  await h.addAndOpen(page, 'two-hands.musicxml', 'Rhythm Test');
  if (!(await page.isVisible('#pRhythm'))) await page.click('#pMoreBtn');
  await page.click('#pRhythm');
  await page.waitForSelector('#rgSetup', { state: 'visible' });
  // Calibrating with the fake microphone (a steady tone, no notes): it asks to try again
  await page.selectOption('#rgBeat', 'visual');
  assert.match(await page.textContent('#rgGo'), /Calibrate, then start/);
  await page.click('#rgCalBtn');
  await page.click('#rgCalGo');
  await page.waitForFunction(() => /heard 0 of the 8/.test(document.getElementById('rgCalMsg').textContent), null, { timeout: 30000 });
  assert.equal(await page.isVisible('#rgCalGo'), true);
  // Calibrated: a take on an exercise, stopped after a couple of beats
  await page.evaluate(() => localStorage.setItem('md-rgcal-visual', '0.080'));
  await page.click('#rgCalBack');
  await page.selectOption('#rgWhat', 'repeat');
  await page.selectOption('#rgLevel', '1');
  assert.equal(await page.isVisible('#rgNoteWrap'), true);
  assert.match(await page.textContent('#rgGo'), /^Start$/);
  await page.click('#rgGo');
  await page.waitForFunction(() => document.getElementById('vTitle').textContent === 'Same-note exercise' && document.getElementById('vBy').textContent === 'Medium level', null, { timeout: 30000 });
  assert.equal(await page.isVisible('#vEdit'), false, 'an exercise is not in the library, so no Edit');
  await page.waitForFunction(() => /Listening · bar 1 of 8/.test(document.getElementById('rgMsg').textContent), null, { timeout: 30000 });
  assert.equal(await page.getAttribute('#pRhythm', 'aria-pressed'), 'true');
  await page.waitForTimeout(1500);
  await page.click('#rgStop');
  await page.waitForSelector('#rgRes', { state: 'visible', timeout: 30000 });
  assert.equal(await page.locator('#rgStats .rgstat').count(), 3);
  assert.match(await page.textContent('#rgResSub'), /Medium · 75% speed \(75 BPM\)/);
  assert.match(await page.textContent('#rgMissed'), /Missed \d+ note/);
  assert.ok(await page.locator('#rgStrip svg').count() === 1);
  assert.ok(await page.locator('.rgbox').count() >= 1, 'bars coloured on the music');
  assert.equal(await page.isVisible('#rgRow'), false);
  // Practise the weakest bars: Loop goes on around them
  assert.equal(await page.isVisible('#rgWeak'), true);
  await page.click('#rgWeak');
  assert.equal(await page.getAttribute('#pLoop', 'aria-pressed'), 'true');
  assert.equal(await page.isVisible('#loopRow'), true);
  assert.equal(await page.isVisible('#recRow'), true, 'the take is in the Record row');
  // Leaving the exercise: nothing was added to the library
  await page.click('#vBack');
  await page.waitForFunction(() => !document.getElementById('viewer').classList.contains('open'));
  assert.equal(await page.locator('.score').count(), 1);
  assert.deepEqual(errors, []);
});
