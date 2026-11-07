// Item 8: iPhone stutter fixes. Uses a simulated audio system (fake AudioContext whose clock is real
// time) that records every note's start/stop, so playback can be measured without sound hardware.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const fakeAudio = () => {
  const t0 = performance.now(), now = () => (performance.now() - t0) / 1000;
  const sources = (window.__sources = []);
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ connect() {}, disconnect() {}, gain: param(), frequency: param(), Q: param(), pan: param(), playbackRate: param(), threshold: param(), ratio: param(), knee: param(), attack: param(), release: param(), type: '', buffer: null });
  const source = () => {
    const s = Object.assign(node(), { onended: null, _start: null, _stop: Infinity, _timer: 0 });
    s.start = t => { s._start = Math.max(t || 0, now()); sources.push(s); };
    s.stop = t => { s._stop = Math.min(s._stop, Math.max(t || 0, now())); clearTimeout(s._timer); s._timer = setTimeout(() => s.onended && s.onended(), Math.max(0, (s._stop - now()) * 1000)); };
    return s;
  };
  class FakeCtx {
    constructor() { this.state = 'running'; this.sampleRate = 44100; this.destination = {}; }
    get currentTime() { return now(); }
    resume() { return Promise.resolve(); }
    createGain() { return node(); } createDynamicsCompressor() { return node(); } createConvolver() { return node(); }
    createStereoPanner() { return node(); } createBiquadFilter() { return node(); }
    createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) }; }
    createBufferSource() { return source(); } createOscillator() { const o = source(); o._osc = true; const st = o.start; o.start = t => { window.__clicks++; st(t); }; return o; }
    decodeAudioData(ab, ok) { const b = { duration: 3.5 }; setTimeout(() => ok && ok(b), 0); return Promise.resolve(b); }
  }
  window.AudioContext = FakeCtx; window.webkitAudioContext = FakeCtx;
  // How many notes are sounding at once (sampled every 20 ms)
  window.__maxSounding = 0;
  // (a note being cut is given 80 ms to fade, so a stop due within 90 ms counts as already gone; clicks are
  // oscillators and are counted separately)
  window.__clicks = 0;
  setInterval(() => { const t = now(); let k = 0; for (const s of sources) if (!s._osc && s._start <= t && t < s._stop - 0.09) k++; if (k > window.__maxSounding) window.__maxSounding = k; }, 20);
  // Time spent in each animation-frame callback (the playback drawing loop)
  window.__frames = [];
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = cb => raf(ts => { const a = performance.now(); cb(ts); window.__frames.push(performance.now() - a); });
};

test('No more than 64 notes sound at once, even with the pedal held through a fast run', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: fakeAudio });
  await h.addAndOpen(page, 'pedal-run.musicxml', 'Pedal Run');
  await page.click('#pPlay');
  await page.waitForFunction(() => document.getElementById('pPlay').getAttribute('aria-label') === 'Pause', null, { timeout: 30000 });
  await page.waitForTimeout(6500);   // the 88-note run takes 5.5 s at 120 bpm
  const r = await page.evaluate(() => ({ max: window.__maxSounding, started: window.__sources.length }));
  assert.ok(r.started >= 80, 'the run played: ' + JSON.stringify(r));
  assert.ok(r.max <= 64, 'at most 64 notes at once: ' + JSON.stringify(r));
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('With the metronome on, clicks still play and don\'t eat into the note limit', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: fakeAudio });
  await h.addAndOpen(page, 'pedal-run.musicxml', 'Pedal Run');
  await page.click('#pMetro');
  await page.click('#pPlay');
  await page.waitForFunction(() => document.getElementById('pPlay').getAttribute('aria-label') === 'Pause', null, { timeout: 30000 });
  await page.waitForTimeout(6500);
  const r = await page.evaluate(() => ({ max: window.__maxSounding, clicks: window.__clicks, started: window.__sources.filter(s => !s._osc).length }));
  assert.ok(r.clicks >= 10, 'metronome clicked through the run: ' + JSON.stringify(r));
  assert.ok(r.started >= 80 && r.max <= 64, JSON.stringify(r));
  await context.close();
});

test('Drawing a frame late in a long piece costs about the same as early on', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: fakeAudio });
  await h.addAndOpen(page, 'long-repeat.musicxml', 'Long Repeat');
  const measure = async at => {
    await page.evaluate(t => { const s = document.getElementById('pSeek'); s.value = String(t); s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); }, at);
    await page.evaluate(() => { window.__frames.length = 0; });
    await page.click('#pPlay');
    await page.waitForTimeout(2500);
    await page.click('#pPlay');   // pause
    const f = await page.evaluate(() => window.__frames.slice(5));   // skip warm-up frames
    f.sort((a, b) => a - b);
    return f[Math.floor(f.length / 2)];   // median ms per frame
  };
  const dur = await page.evaluate(() => +document.getElementById('pSeek').max);
  assert.ok(dur > 1500, 'long piece: ' + dur + ' s');
  const early = await measure(2);
  const late = await measure(dur - 30);
  console.log(`median frame: early ${early.toFixed(2)} ms, late ${late.toFixed(2)} ms`);
  assert.ok(late < early * 2 + 0.5, `late frames ${late.toFixed(2)} ms vs early ${early.toFixed(2)} ms`);
  assert.deepEqual(page.errors, []);
  await context.close();
});
