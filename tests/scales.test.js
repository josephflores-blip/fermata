// Scales & Chords: every key's scales and chords worked out from interval formulas (spelling, key signature,
// fingering), and the page with the circle of fifths that opens them in the viewer without adding to the library.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { firefox } = require('playwright');
const h = require('./helpers');

let server, browser, page;
before(async () => {
  server = await h.startServer();
  browser = await firefox.launch({ headless: !process.env.HEADED });
  ({ page } = await h.openApp(browser, server.url));
});
after(async () => { if (browser) await browser.close(); if (server) server.stop(); });

test('Every key and scale: right notes, one of each letter, the key signature, full bars, a finger on every note', async () => {
  const r = await page.evaluate(() => {
    const S = window.FermataScales, out = [];
    const STEPS = { major: [0, 2, 4, 5, 7, 9, 11], natural: [0, 2, 3, 5, 7, 8, 10], harmonic: [0, 2, 3, 5, 7, 8, 11], melodic: [0, 2, 3, 5, 7, 9, 11] };
    for (let key = 0; key < 12; key++) for (const [mode, type] of [['major', 'natural'], ['minor', 'natural'], ['minor', 'harmonic'], ['minor', 'melodic']])
      for (const octaves of [1, 2, 3, 4, 5, 6]) for (const hands of ['both', 'R', 'L']) {
        if (!S.fits({ key, mode, octaves, hands })) continue;
        const xml = S.xml({ key, mode, type, octaves, hands });
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        if (doc.querySelector('parsererror')) { out.push({ key, mode, type, error: 'parse' }); continue; }
        const fifths = +doc.querySelector('fifths').textContent;
        const staves = hands === 'both' ? ['1', '2'] : [null];
        const res = { key, mode, type, octaves, hands, fifths, problems: [] };
        for (const st of staves) {
          const notes = [...doc.querySelectorAll('note')].filter(n => !st || n.querySelector('staff').textContent === st);
          const L = 'CDEFGAB', NAT = [0, 2, 4, 5, 7, 9, 11];
          const ps = notes.map(n => { const l = L.indexOf(n.querySelector('step').textContent), a = +(n.querySelector('alter') || { textContent: 0 }).textContent, o = +n.querySelector('octave').textContent; return { l, a, o, midi: 12 * (o + 1) + NAT[l] + a, f: n.querySelector('fingering') && +n.querySelector('fingering').textContent }; });
          const top = 7 * octaves, up = ps.slice(0, top + 1), down = ps.slice(top);
          const steps = mode === 'major' ? STEPS.major : STEPS[type], dsteps = mode === 'minor' && type === 'melodic' ? STEPS.natural : steps;
          up.forEach((p, k) => { if (p.midi - up[0].midi !== steps[k % 7] + 12 * Math.floor(k / 7)) res.problems.push('up ' + k); });
          down.forEach((p, j) => { const k = top - j; if (p.midi - up[0].midi !== dsteps[k % 7] + 12 * Math.floor(k / 7)) res.problems.push('down ' + k); });
          up.slice(1).forEach((p, k) => { if (p.l !== (up[k].l + 1) % 7) res.problems.push('letters'); });
          ps.forEach(p => { if (!(p.f >= 1 && p.f <= 5)) res.problems.push('finger'); if (p.a === -2) res.problems.push('double flat'); if (p.midi < 21 || p.midi > 108) res.problems.push('off the keyboard'); if (p.a === 2) res.dsharp = true; });
          // Accidentals: none on notes that match the key signature in a fresh bar
          const sum = [...doc.querySelectorAll('measure')].map(m => [...m.querySelectorAll('note')].filter(n => !st || n.querySelector('staff').textContent === st).reduce((s, n) => s + (n.querySelector('chord') ? 0 : +n.querySelector('duration').textContent), 0));
          if (sum.some(x => x !== 240)) res.problems.push('bars ' + sum);
          res.start = res.start || [];
          res.start.push(up[0].o);
        }
        res.naturals = (xml.match(/<accidental>natural/g) || []).length;
        res.sharps = (xml.match(/<accidental>sharp/g) || []).length;
        res.name = S.key(key, mode).name;
        out.push(res);
      }
    return out;
  });
  const MAJ = [0, 1, 2, 3, 4, 5, 6, -5, -4, -3, -2, -1], MIN = [0, 1, 2, 3, 4, 5, -6, -5, -4, -3, -2, -1];
  for (const x of r) {
    assert.ok(!x.error, JSON.stringify(x));
    assert.deepEqual(x.problems, [], JSON.stringify(x));
    assert.equal(x.fifths, (x.mode === 'major' ? MAJ : MIN)[x.key], x.name + ' key signature');
    // The only double sharp: F𝄪, the raised 7th of G♯ minor
    if (x.dsharp) assert.ok(x.name === 'G♯ minor' && x.type !== 'natural', 'double sharp in ' + x.name + ' ' + x.type);
  }
  const am = t => r.find(x => x.key === 0 && x.mode === 'minor' && x.type === t && x.octaves === 2 && x.hands === 'R');
  assert.ok(am('harmonic').sharps >= 2, 'G♯ marked');
  assert.ok(am('melodic').naturals >= 1, 'coming down, G♮ marked after G♯ in the same bar');
  assert.equal(am('natural').sharps + am('natural').naturals, 0, 'A natural minor: no accidentals');
});

test('Fingering: the standard right- and left-hand fingerings, one and two octaves', async () => {
  const r = await page.evaluate(() => {
    const S = window.FermataScales, out = {};
    for (const mode of ['major', 'minor']) for (let i = 0; i < 12; i++) {
      const k = S.key(i, mode), st = mode === 'major' ? S.steps.major : S.steps.natural;
      const m = []; for (let s = 0; s <= 14; s++) m.push(S.note(k, st, s, 4).midi);
      out[k.name] = [S.fingers(m.slice(0, 8), 'R', 7).join(''), S.fingers(m.slice(0, 8), 'L', 7).join(''), S.fingers(m, 'R', 14).join(''), S.fingers(m, 'L', 14).join('')];
    }
    return out;
  });
  const want = {
    'C major': ['12312345', '54321321'], 'G major': ['12312345', '54321321'], 'D major': ['12312345', '54321321'], 'A major': ['12312345', '54321321'],
    'E major': ['12312345', '54321321'], 'B major': ['12312345', '43214321'], 'F♯ major': ['23412312', '43213214'], 'D♭ major': ['23123412', '32143213'],
    'A♭ major': ['34123123', '32143213'], 'E♭ major': ['31234123', '32143213'], 'B♭ major': ['41231234', '32143213'], 'F major': ['12341234', '54321321'],
    'A minor': ['12312345', '54321321'], 'E minor': ['12312345', '54321321'], 'B minor': ['12312345', '43214321'], 'F♯ minor': ['34123123', '43213214'],
    'C♯ minor': ['34123123', '32143213'], 'E♭ minor': ['31234123', '21432132'], 'F minor': ['12341234', '54321321'], 'D minor': ['12312345', '54321321']
  };
  for (const [k, [rh, lh]] of Object.entries(want)) assert.deepEqual(r[k].slice(0, 2), [rh, lh], k);
  assert.equal(r['C major'][2], '123123412312345'); assert.equal(r['C major'][3], '543213214321321');
  assert.equal(r['B♭ major'][2], '412312341231234');
  // Thumbs never on a black key
  const blackThumb = await page.evaluate(() => {
    const S = window.FermataScales, bad = [];
    for (const mode of ['major', 'minor']) for (let i = 0; i < 12; i++) for (const t of mode === 'major' ? ['major'] : ['natural', 'harmonic', 'melodic']) {
      const k = S.key(i, mode), m = []; for (let s = 0; s <= 14; s++) m.push(S.note(k, S.steps[t], s, 4).midi);
      for (const hnd of ['R', 'L']) S.fingers(m, hnd, 14).forEach((f, j) => { if (f === 1 && [1, 3, 6, 8, 10].includes(m[j] % 12)) bad.push(k.name + ' ' + t + ' ' + hnd); });
    }
    return bad;
  });
  assert.deepEqual(blackThumb, []);
});

test('Chords in each key: I ii iii IV V vi vii° in major, i ii° III iv V VI vii° in minor, with names', async () => {
  const r = await page.evaluate(() => {
    const S = window.FermataScales, out = {};
    for (const mode of ['major', 'minor']) for (let i = 0; i < 12; i++) { const k = S.key(i, mode); out[k.name] = S.triads(k, 4).map(c => c.roman + ':' + c.name); }
    const xml = S.xml({ key: 2, mode: 'major', what: 'chords' });
    return { out, words: (xml.match(/<words>[^<]+/g) || []).length, lyrics: (xml.match(/<lyric/g) || []).length, chordNotes: (xml.match(/<chord\/>/g) || []).length };
  });
  for (const [k, v] of Object.entries(r.out)) assert.deepEqual(v.map(x => x.split(':')[0]), k.endsWith('major') ? ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°', 'I'] : ['i', 'ii°', 'III', 'iv', 'V', 'VI', 'vii°', 'i'], k);
  assert.deepEqual(r.out['D major'].map(x => x.split(':')[1]), ['D', 'Em', 'F♯m', 'G', 'A', 'Bm', 'C♯dim', 'D']);
  assert.deepEqual(r.out['E♭ major'].map(x => x.split(':')[1]), ['E♭', 'Fm', 'Gm', 'A♭', 'B♭', 'Cm', 'Ddim', 'E♭']);
  assert.deepEqual(r.out['A minor'].map(x => x.split(':')[1]), ['Am', 'Bdim', 'C', 'Dm', 'E', 'F', 'G♯dim', 'Am']);
  assert.equal(r.words, 8); assert.equal(r.lyrics, 8); assert.equal(r.chordNotes, 32, 'block chords in both hands');
});

test('Scales & Chords page: circle of fifths, a scale and chords open in the viewer, Back returns, nothing added', async () => {
  await page.click('#scBtn');
  await page.waitForSelector('#scScrim.open');
  assert.equal(await page.locator('.sckey').count(), 24);
  assert.match(await page.textContent('#scSel'), /^C major · no sharps or flats · relative minor: A minor/);
  await page.click('.sckey[data-i="2"][data-m="major"]');
  assert.equal(await page.textContent('#scSel'), 'D major · 2 sharps: F♯ C♯ · relative minor: B minor');
  assert.equal(await page.isVisible('#scTypeWrap'), false, 'no minor choice for a major key');
  assert.equal(await page.$eval('#scOct option[value="6"]', o => o.disabled), true, '6 octaves of D with both hands would run off the piano');
  await page.click('.sckey[data-i="0"][data-m="major"]');
  assert.equal(await page.$eval('#scOct option[value="6"]', o => o.disabled), false, '6 octaves of C fit');
  await page.click('.sckey[data-i="2"][data-m="major"]');
  await page.selectOption('#scOct', '2');
  assert.equal(await page.textContent('#scOpen'), 'Open D major scale');
  await page.click('#scOpen');
  await h.waitForSheet(page);
  assert.equal(await page.textContent('#vTitle'), 'D major scale');
  assert.equal(await page.textContent('#vBy'), '2 octaves · both hands');
  assert.equal(await page.isVisible('#vEdit'), false);
  assert.ok(await page.evaluate(() => !document.getElementById('vFinger').hidden), 'the fingering toggle is offered');
  // Back: the chooser again, as it was
  await page.click('#vBack');
  await page.waitForSelector('#scScrim.open');
  assert.match(await page.textContent('#scSel'), /^D major/);
  // A minor, harmonic; then its chords
  await page.click('.sckey[data-i="0"][data-m="minor"]');
  assert.equal(await page.isVisible('#scTypeWrap'), true);
  await page.selectOption('#scType', 'harmonic');
  assert.equal(await page.textContent('#scOpen'), 'Open A harmonic minor scale');
  await page.selectOption('#scWhat', 'chords');
  assert.equal(await page.isVisible('#scOctWrap'), false);
  await page.click('#scOpen');
  await h.waitForSheet(page);
  assert.equal(await page.textContent('#vTitle'), 'A minor chords');
  const text = await page.evaluate(() => document.getElementById('pages').textContent);
  assert.match(text, /vii°/); assert.match(text, /G♯dim/);
  await page.click('#vBack');
  await page.waitForSelector('#scScrim.open');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.getElementById('scScrim').classList.contains('open'));
  assert.equal(await page.locator('.score').count(), 0, 'nothing added to the library');
  assert.deepEqual(page.errors, []);
});
