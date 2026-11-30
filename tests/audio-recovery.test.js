// Piano sound robustness: a sound card running at a very high rate, and the browser stopping the sound by
// itself mid-piece (iPhone/iPad under load). Uses a simulated audio system whose state the test controls.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// deviceRate: the rate a context gets when no rate is asked for. canResume: whether resume() works.
const fakeAudio = ({ deviceRate, canResume }) => {
  const t0 = performance.now(); let frozenAt = null, frozenFor = 0;
  const real = () => (performance.now() - t0) / 1000;
  window.__ctxs = []; window.__resumes = 0;
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect() {}, disconnect() {}, gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), threshold: param(), ratio: param(), knee: param(), attack: param(), release: param(), type: '', buffer: null });
  const source = () => { const s = Object.assign(node(), { onended: null }); s.start = () => {}; s.stop = () => {}; return s; };
  class FakeCtx {
    constructor(opts) {
      this.sampleRate = (opts && opts.sampleRate) || deviceRate; this.destination = {}; this._state = 'running'; this.onstatechange = null;
      window.__ctxs.push(this);
    }
    get state() { return this._state; }
    // The audio clock stops while the sound is stopped, like a real one
    get currentTime() { return (frozenAt !== null ? frozenAt : real()) - frozenFor; }
    _set(s) {
      if (s !== 'running' && frozenAt === null) frozenAt = real();
      if (s === 'running' && frozenAt !== null) { frozenFor += real() - frozenAt; frozenAt = null; }
      this._state = s; if (this.onstatechange) this.onstatechange();
    }
    resume() { window.__resumes++; if (this._state === 'running') return Promise.resolve(); if (!canResume) return new Promise(() => {}); setTimeout(() => this._set('running'), 20); return Promise.resolve(); }
    close() { this._state = 'closed'; return Promise.resolve(); }
    createGain() { return node(); } createDynamicsCompressor() { return node(); } createConvolver() { return node(); }
    createStereoPanner() { return node(); } createBiquadFilter() { return node(); }
    createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) }; }
    createBufferSource() { return source(); } createOscillator() { return source(); }
    decodeAudioData(ab, ok) { const b = { duration: 3.5 }; setTimeout(() => ok && ok(b), 0); return Promise.resolve(b); }
  }
  window.AudioContext = FakeCtx; window.webkitAudioContext = FakeCtx;
  window.__interrupt = () => window.__ctxs.filter(c => c._state !== 'closed').forEach(c => c._set('interrupted'));
};

// Init script text: the fake with its options filled in
const withAudio = opts => '(' + fakeAudio + ')(' + JSON.stringify(opts) + ')';
const playing = page => page.waitForFunction(() => document.getElementById('pPlay').getAttribute('aria-label') === 'Pause', null, { timeout: 30000 });
const seekPos = page => page.evaluate(() => +document.getElementById('pSeek').value);

test('A sound card at 384 kHz: the piano runs at 48 kHz instead', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: withAudio({ deviceRate: 384000, canResume: true }) });
  await h.addAndOpen(page, 'two-hands.musicxml', 'Rate Test');
  await page.click('#pPlay'); await playing(page);
  const r = await page.evaluate(() => window.__ctxs.map(c => ({ rate: c.sampleRate, state: c.state })));
  assert.deepEqual(r, [{ rate: 384000, state: 'closed' }, { rate: 48000, state: 'running' }]);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('A normal sound card keeps its own rate', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: withAudio({ deviceRate: 44100, canResume: true }) });
  await h.addAndOpen(page, 'two-hands.musicxml', 'Rate Test');
  await page.click('#pPlay'); await playing(page);
  const r = await page.evaluate(() => window.__ctxs.map(c => c.sampleRate));
  assert.deepEqual(r, [44100]);
  await context.close();
});

test('If the browser stops the sound mid-piece, it comes straight back and the piece carries on', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: withAudio({ deviceRate: 48000, canResume: true }) });
  await h.addAndOpen(page, 'long-repeat.musicxml', 'Interrupt Test');
  await page.click('#pPlay'); await playing(page);
  await page.waitForTimeout(800);
  await page.evaluate(() => window.__interrupt());
  await page.waitForTimeout(300);
  const s = await page.evaluate(() => ({ state: window.__ctxs[0].state, resumes: window.__resumes, label: document.getElementById('pPlay').getAttribute('aria-label') }));
  assert.equal(s.state, 'running', JSON.stringify(s));
  assert.equal(s.label, 'Pause', 'still playing: ' + JSON.stringify(s));
  const a = await seekPos(page); await page.waitForTimeout(600); const b = await seekPos(page);
  assert.ok(b > a + 0.3, `playback moves on after the interruption (${a} -> ${b})`);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('If the sound can\'t be woken, playback pauses and says so instead of running silently', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: withAudio({ deviceRate: 48000, canResume: false }) });
  await h.addAndOpen(page, 'long-repeat.musicxml', 'Interrupt Test');
  await page.click('#pPlay'); await playing(page);
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__interrupt());
  await page.waitForFunction(() => document.getElementById('pPlay').getAttribute('aria-label') === 'Play', null, { timeout: 5000 });
  const t = await page.textContent('#toast');
  assert.match(t, /sound was interrupted/i);
  assert.deepEqual(page.errors, []);
  await context.close();
});
