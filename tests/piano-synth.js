// Made-up piano sound for testing the rhythm game's listening (loaded into the page as window.PianoSynth).
// Not a real piano, but it has what makes real ones hard to listen to: overtones that run a little sharp, a
// bright hammer noise at the start, high overtones fading first, ringing on under the pedal, a weak lowest
// overtone in the bass (a phone microphone hardly hears it), room echo, background noise and mains hum,
// notes a little out of tune, and metronome clicks from a nearby speaker.
(function () {
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  // notes: [{t (s), midi, vel 0..1, d (held, s) or off (release time), pedal}]
  // opts: seed, echo, noise, detune (± cents, random per note), clicks [{t, accent}], clickLevel, softClicks
  function synth(sr, dur, notes, opts) {
    opts = opts || {};
    const R = rng(opts.seed || 1), n = Math.ceil(dur * sr), y = new Float32Array(n);
    for (const nt of notes) {
      const cents = (opts.detune || 0) * (2 * R() - 1);
      const f0 = 440 * Math.pow(2, (nt.midi - 69 + cents / 100) / 12), v = nt.vel == null ? 0.7 : nt.vel;
      const B = Math.min(0.004, 0.00025 * Math.pow(2, (nt.midi - 48) / 14));
      const ring = 1.6 * Math.pow(2, -(nt.midi - 60) / 30);   // low notes ring longer
      const off = nt.off == null ? nt.t + (nt.d || 0.5) : nt.off, damp = nt.pedal ? ring : 0.07;
      const i0 = Math.max(0, Math.floor(nt.t * sr)), i1 = Math.min(n, Math.floor((off + damp * 5) * sr));
      const nh = Math.max(1, Math.min(18, Math.floor(sr / 2.3 / f0)));
      for (let k = 1; k <= nh; k++) {
        const fk = k * f0 * Math.sqrt(1 + B * k * k); if (fk > sr / 2.2) break;
        let a = v * Math.pow(k, -1.05) * (1 + 0.3 * (R() - 0.5));
        if (k === 1 && nt.midi < 50) a *= 0.35;
        if (k === 2 && nt.midi < 50) a *= 0.7;
        const tau = ring / (1 + 0.35 * k), ph = R() * 2 * Math.PI, w = 2 * Math.PI * fk / sr;
        // A turning phasor and a decay factor per sample (much faster than sin and exp for every sample)
        const cw = Math.cos(w), sw = Math.sin(w), dk = Math.exp(-1 / (tau * sr)), dkOff = dk * Math.exp(-1 / (damp * sr));
        const iOff = Math.floor(off * sr), att = Math.max(1, Math.floor(0.002 * sr));
        let zr = Math.cos(ph), zi = Math.sin(ph), e = a;
        for (let i = i0; i < i1; i++) {
          const j = i - i0;
          y[i] += (j < att ? e * (0.5 - 0.5 * Math.cos(Math.PI * j / att)) : e) * zi;
          const nr = zr * cw - zi * sw; zi = zr * sw + zi * cw; zr = nr;
          e *= i >= iOff ? dkOff : dk;
          if (e < 1e-6) break;
        }
      }
      let lp = 0; const hn = Math.floor(0.025 * sr);   // the hammer: a short burst of bright noise
      for (let i = 0; i < hn && i0 + i < n; i++) { const t = i / sr; const z = R() * 2 - 1; lp += 0.6 * (z - lp); y[i0 + i] += 0.25 * v * (z - lp) * Math.exp(-t / 0.006); }
    }
    if (opts.echo) {   // a small room: a few short feedback delays
      const ds = [0.0297, 0.0371, 0.0411, 0.0437].map(d => Math.floor(d * sr)), z = new Float32Array(n);
      for (const d of ds) for (let i = d; i < n; i++) z[i] += 0.35 * (y[i - d] + 0.5 * z[i - d]) * 0.25;
      for (let i = 0; i < n; i++) y[i] += z[i];
    }
    for (const c of (opts.clicks || [])) {   // clicks shaped like the app's: 2 ms attack, or the take's 4 ms rounded one
      const f = c.accent ? 1760 : 1175, a = (opts.clickLevel || 0.3) * (c.accent ? 1 : 0.6), i0 = Math.floor(c.t * sr), att = opts.softClicks ? 0.004 : 0.002;
      for (let i = 0; i < Math.floor(0.05 * sr) && i0 + i < n; i++) {
        const t = i / sr;
        const e = t < att ? (opts.softClicks ? 0.5 - 0.5 * Math.cos(Math.PI * t / att) : 0.0001 * Math.pow(1e4, t / att)) : Math.exp(Math.log(0.0001) * (t - att) / (0.05 - att));
        y[i0 + i] += a * e * Math.sin(2 * Math.PI * f * t);
      }
    }
    const hp = Math.exp(-2 * Math.PI * 90 / sr); let px = 0, py = 0;   // the microphone: lows rolled off
    for (let i = 0; i < n; i++) { const x = y[i]; const o = hp * (py + x - px); px = x; py = o; y[i] = o; }
    const nl = opts.noise == null ? 0.002 : opts.noise;
    for (let i = 0; i < n; i++) y[i] += nl * (R() + R() + R() - 1.5) + nl * 0.5 * Math.sin(2 * Math.PI * 50 * i / sr);
    return y;
  }
  const api = { synth, rng };
  if (typeof window !== 'undefined') window.PianoSynth = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
