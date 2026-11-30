// Dynamics in playback: sf/fp stress one note, hairpins without a closing mark, tenuto, and the Expression
// setting (Expressive / As written / Even). A simulated audio system records each note's loudness, which is
// turned back into the velocity Fermata played it at.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const fakeAudio = mode => {
  if (mode) try { localStorage.setItem('md-expr', mode); } catch (e) {}
  const t0 = performance.now(), now = () => (performance.now() - t0) / 1000;
  window.__notes = [];
  const param = () => { const p = { value: 0, setValueAtTime(v) { if (p.first === undefined) p.first = v; }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} }; return p; };
  const node = () => ({ connect(d) { this.dest = d; }, disconnect() {}, gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), threshold: param(), ratio: param(), knee: param(), attack: param(), release: param(), type: '', buffer: null });
  const source = osc => { const s = Object.assign(node(), { onended: null }); s.start = t => { if (!osc) window.__notes.push({ t: Math.max(t || 0, now()), s }); }; s.stop = () => {}; return s; };
  class FakeCtx {
    constructor() { this.state = 'running'; this.sampleRate = 48000; this.destination = {}; }
    get currentTime() { return now(); }
    resume() { return Promise.resolve(); } close() { return Promise.resolve(); }
    createGain() { return node(); } createDynamicsCompressor() { return node(); } createConvolver() { return node(); }
    createStereoPanner() { return node(); } createBiquadFilter() { return node(); }
    createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) }; }
    createBufferSource() { return source(false); } createOscillator() { return source(true); }
    decodeAudioData(ab, ok) { const b = { duration: 3.5 }; setTimeout(() => ok && ok(b), 0); return Promise.resolve(b); }
  }
  window.AudioContext = FakeCtx; window.webkitAudioContext = FakeCtx;
  // Velocity of each struck note, in playing order (release noises set no starting level, so they're left out)
  window.__vels = () => window.__notes
    .map(o => ({ t: o.t, amp: o.s.dest && o.s.dest.gain && o.s.dest.gain.first }))
    .filter(o => o.amp !== undefined)
    .map(o => 1 - Math.pow(-20 * Math.log10(o.amp) / 30, 1 / 1.5));
};
const withAudio = mode => '(' + fakeAudio + ')(' + JSON.stringify(mode || null) + ')';

// Notes in the fixture, in playing order (at each moment, lowest first)
const NAMES = [
  'L1', 'p1', 'p2', 'p3', 'p4',          // bar 1: p
  'L2', 'sfz', 'a2', 'a3', 'a4',         // bar 2: sfz on the first note only
  'L3', 'f1', 'f2', 'f3', 'f4',          // bar 3: f
  'L4', 'fp', 'b2', 'b3', 'b4',          // bar 4: fp, then piano
  'L5', 'c1', 'c2', 'c3', 'c4',          // bar 5: crescendo over beats 1-2, no closing dynamic
  'L6', 'chLo', 'chMid', 'chTop', 'ten', 'm2', 'm3'   // bar 6: mf, a chord, a tenuto note
];

async function play(mode) {
  const { context, page } = await h.openApp(browser, server.url, { init: withAudio(mode) });
  await h.addAndOpen(page, 'dynamics.musicxml', 'Dynamics');
  await page.click('#pPlay');
  await page.waitForFunction(n => window.__vels().length >= n, NAMES.length, { timeout: 30000 });
  const vs = await page.evaluate(() => window.__vels());
  const v = {}; NAMES.forEach((k, i) => { v[k] = vs[i]; });
  return { context, page, v };
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.012, `${msg}: ${a.toFixed(3)} vs ${b.toFixed(3)}`);

test('As written: sfz and fp stress one note; a hairpin with no closing mark holds its level; tenuto adds weight', async () => {
  const { context, page, v } = await play('written');
  const P = 49 / 127;
  near(v.p1, P, 'p');
  assert.ok(v.sfz > 0.85, 'sfz note is strong: ' + v.sfz);
  near(v.a2, P, 'after the sfz the music is back at p'); near(v.a4, P, 'still p');
  assert.ok(v.fp > 0.75, 'fp starts loud: ' + v.fp);
  near(v.b2, P, 'fp drops to piano'); near(v.b4, P, 'and stays there');
  assert.ok(v.c2 > v.c1, 'crescendo rises');
  assert.ok(v.c3 > P + 0.1 && Math.abs(v.c4 - v.c3) < 0.012, `after the hairpin the level holds (${v.c3}, ${v.c4})`);
  near(v.chLo, v.chTop, 'as written, a chord is even');
  near(v.ten, v.m2 + 0.05, 'tenuto adds a little');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Expressive (default): the melody sings over the chord and the left hand; first beats lean in', async () => {
  const { context, page, v } = await play(null);
  assert.ok(v.chTop > v.chMid + 0.04 && v.chTop > v.chLo + 0.04, `top of the chord stands out (${v.chLo}, ${v.chMid}, ${v.chTop})`);
  for (const b of ['1', '3']) assert.ok(v['L' + b] < v[b === '1' ? 'p1' : 'f1'] - 0.03, 'left hand sits under the right in bar ' + b);
  // first beat vs other beats, averaged over the steady bars so the slight unevenness can't decide it
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(avg([v.p1, v.f1]) > avg([v.p2, v.p3, v.f2, v.f3]), 'first beats are a little stronger');
  // still follows the dynamics: forte bar is louder than the piano bar
  assert.ok(avg([v.f1, v.f2, v.f3, v.f4]) > avg([v.p1, v.p2, v.p3, v.p4]) + 0.2);
  const shown = await page.evaluate(() => ({ hidden: document.getElementById('pExprWrap').hidden, value: document.getElementById('pExpr').value }));
  assert.deepEqual(shown, { hidden: false, value: 'expressive' });
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Even: the same markings in a much narrower range', async () => {
  const w = await play('written'); await w.context.close();
  const e = await play('even');
  const spread = v => v.sfz - v.p1;
  assert.ok(spread(e.v) < spread(w.v) * 0.4 && spread(e.v) > 0, `narrower: ${spread(e.v)} vs ${spread(w.v)}`);
  near(e.v.chLo, e.v.chTop, 'no voicing');
  await e.context.close();
});

test('Changing Expression is remembered', async () => {
  const { context, page } = await play(null);
  await page.selectOption('#pExpr', 'even');
  assert.equal(await page.evaluate(() => localStorage.getItem('md-expr')), 'even');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Playback-only marks stay off the sheet: bare-number tempos and hidden notes (beams still drawn)', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: withAudio(null) });
  await h.addAndOpen(page, 'hidden-notes.musicxml', 'Hidden');
  const r = await page.evaluate(() => {
    const svg = document.querySelector('#vBody .pg svg');
    return { texts: [...svg.querySelectorAll('text')].map(t => t.textContent.trim()), heads: svg.querySelectorAll('.vf-notehead').length, beams: svg.querySelectorAll('.vf-beam').length };
  });
  assert.ok(!r.texts.includes('63'), 'tempo number hidden: ' + JSON.stringify(r.texts));
  assert.equal(r.heads, 3, 'only the three printed notes are drawn');
  assert.ok(r.beams >= 1, 'the printed notes are still beamed together');
  // the hidden note still plays
  await page.click('#pPlay');
  await page.waitForFunction(() => window.__vels().length >= 4, null, { timeout: 15000 });
  assert.deepEqual(page.errors, []);
  await context.close();
});
