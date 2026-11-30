// Grace notes, cadenza runs and rolled chords in playback, timed with a simulated audio system that records
// when each struck note starts (fixture at 60 bpm: one beat = 1 s, one bar = 4 s).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const fakeAudio = () => {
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
  // Start times of struck notes (release noises set no starting level), from the first note
  window.__starts = () => { const s = window.__notes.filter(o => o.s.dest && o.s.dest.gain && o.s.dest.gain.first !== undefined).map(o => o.t).sort((a, b) => a - b); return s.map(x => x - s[0]); };
};

test('Grace notes, a cadenza run, both hands rolling as one sweep, and hidden doubles', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: fakeAudio });
  await h.addAndOpen(page, 'ornaments.musicxml', 'Ornaments');
  await page.click('#pPlay');
  await page.waitForFunction(() => window.__starts().length >= 16, null, { timeout: 30000 });
  await page.waitForTimeout(500);
  const s = await page.evaluate(() => window.__starts());
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.02, `${msg}: ${a.toFixed(3)} vs ${b.toFixed(3)} (all: ${s.map(x => x.toFixed(2)).join(' ')})`);
  assert.equal(s.length, 16, 'every note struck once: ' + s.map(x => x.toFixed(2)).join(' '));
  // bar 1: a slashed grace note just before beat 2
  near(s[1], 1 - 0.055, 'grace note just before the beat'); near(s[2], 1, 'its note on the beat');
  // bar 2: the long note, then a six-note run given its own time before bar 3
  near(s[3], 4, 'long note');
  for (let k = 0; k < 6; k++) near(s[4 + k], 8 + k * 0.075, 'run note ' + (k + 1));
  // bar 3 (after the run): left and right hands roll as one sweep, bottom to top
  for (let k = 0; k < 5; k++) near(s[10 + k], 8.45 + k * 0.055, 'rolled note ' + (k + 1));
  // bar 4: a hidden note doubling a printed one is struck only once
  near(s[15], 12.45, 'bar 4');
  assert.deepEqual(page.errors, []);
  await context.close();
});
