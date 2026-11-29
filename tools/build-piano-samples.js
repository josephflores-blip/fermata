#!/usr/bin/env node
// Builds Fermata's piano sample files (samples/piano-*.json) from the original Salamander Grand Piano V3
// recordings (48 kHz / 24-bit FLAC, CC BY 3.0, https://github.com/sfzinstruments/SalamanderGrandPiano).
//
//   node tools/build-piano-samples.js <folder with the FLAC files> [path to ffmpeg]
//
// The folder needs, for each of the 30 sampled notes (A0, C1, D#1 … C8), the files <note>v4.flac,
// <note>v10.flac and <note>v15.flac, plus the release noises rel1, rel10, rel19 … rel82, rel88.
//
// What it makes:
//   piano-mf.json   medium touch (Salamander layer 10): loaded first, so playback can start
//   piano-p.json    soft touch (layer 4)
//   piano-f.json    hard touch (layer 15)
//   piano-rel.json  key-release noises (dampers landing back on the strings)
// Each note is mixed to mono, resampled to 44.1 kHz, trimmed to just before the hammer strikes, kept long
// enough for its natural ring (longer in the bass), faded out at the end and encoded as MP3.
// Every layer is brought to the same level, so loudness is still set by the player and the layers only
// change the tone (soft notes are rounder, hard ones brighter).
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const SRC = process.argv[2];
const FFMPEG = process.argv[3] || 'ffmpeg';
if (!SRC) { console.error('usage: node tools/build-piano-samples.js <flac folder> [ffmpeg]'); process.exit(1); }
const OUT = path.join(__dirname, '..', 'samples');
const SR = 44100;

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const KEYS = []; for (let n = 21; n <= 108; n += 3) KEYS.push(n);   // A0, C1, D#1 … C8 (every minor third)
const noteName = n => NAMES[n % 12] + (Math.floor(n / 12) - 1);
const LAYERS = { p: 4, mf: 10, f: 15 };
const RELEASE_KEYS = [1, 10, 19, 28, 37, 46, 55, 64, 73, 82, 88].map(k => k + 20);   // Salamander's relN is key N
const RELEASE_DB = -37;   // the release noises' level next to the notes, from Salamander's own SFZ

// How long each note is kept: long enough to hear the bass ring under the pedal, while the whole piano
// still fits comfortably in an iPhone's memory once decoded. Treble notes die away on their own sooner.
function keepSeconds(n) {
  const pts = [[21, 10], [48, 8], [72, 5.5], [96, 3.5], [108, 3]];
  for (let i = 1; i < pts.length; i++) {
    const [a, la] = pts[i - 1], [b, lb] = pts[i];
    if (n <= b) return la + (lb - la) * (n - a) / (b - a);
  }
  return 3;
}

function decode(file) {
  const buf = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-ac', '1', '-af', 'aresample=' + SR + ':resampler=soxr', '-f', 'f32le', '-'],
    { maxBuffer: 1 << 30 });
  return new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
}
const peak = x => { let m = 0; for (let i = 0; i < x.length; i++) { const a = Math.abs(x[i]); if (a > m) m = a; } return m; };

// Start 2 ms before the sound first reaches 2% of its peak, so every note speaks at once when played
function trimStart(x) {
  const th = peak(x) * 0.02; let i = 0;
  while (i < x.length && Math.abs(x[i]) < th) i++;
  return x.subarray(Math.max(0, i - Math.round(0.002 * SR)));
}
function shape(x, seconds) {
  const len = Math.min(x.length, Math.round(seconds * SR)), y = new Float32Array(x.subarray(0, len));
  const fade = Math.min(len, Math.round(0.6 * SR));   // ease out so a cut-off note never clicks
  for (let i = 0; i < fade; i++) y[len - fade + i] *= Math.cos((i / fade) * Math.PI / 2) ** 2;
  return y;
}
function encode(x, gain, kbps) {
  const pcm = new Float32Array(x.length); for (let i = 0; i < x.length; i++) pcm[i] = x[i] * gain;
  const mp3 = execFileSync(FFMPEG, ['-v', 'error', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-',
    '-c:a', 'libmp3lame', '-b:a', kbps + 'k', '-q:a', '0', '-map_metadata', '-1', '-id3v2_version', '0', '-write_xing', '1', '-f', 'mp3', '-'],
    { input: Buffer.from(pcm.buffer), maxBuffer: 1 << 28 });
  return mp3.toString('base64');
}
const median = a => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };
const db = g => (20 * Math.log10(g)).toFixed(1) + ' dB';
const TARGET = Math.pow(10, -3 / 20);   // layers meet at a typical note peak of -3 dBFS
const SOURCE = 'Salamander Grand Piano V3 by Alexander Holm, CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/)';

fs.mkdirSync(OUT, { recursive: true });
const layerGain = {};
for (const [layer, v] of Object.entries(LAYERS)) {
  const notes = KEYS.map(n => ({ n, x: trimStart(decode(path.join(SRC, noteName(n) + 'v' + v + '.flac'))) }));
  // One gain for the whole layer keeps the piano's own balance from bass to treble
  const g = TARGET / median(notes.map(o => peak(o.x)));
  const most = Math.max(...notes.map(o => peak(o.x) * g));
  const gain = most > 0.98 ? g * 0.98 / most : g;
  layerGain[layer] = gain;
  const samples = {};
  for (const o of notes) samples[o.n] = encode(shape(o.x, keepSeconds(o.n)), gain, 112);
  const file = path.join(OUT, 'piano-' + layer + '.json');
  fs.writeFileSync(file, JSON.stringify({ source: SOURCE, layer, salamanderLayer: v, samples }));
  console.log(file, (fs.statSync(file).size / 1e6).toFixed(2) + ' MB', 'gain ' + db(gain));
}

// Release noises: stored loud (for quality) with the gain that puts them back at Salamander's level
// next to the medium layer.
{
  const samples = {}, gains = [];
  const rels = RELEASE_KEYS.map(n => ({ n, x: trimStart(decode(path.join(SRC, 'rel' + (n - 20) + '.flac'))) }));
  const g = 0.9 / Math.max(...rels.map(o => peak(o.x)));
  for (const o of rels) samples[o.n] = encode(shape(o.x, 1.2), g, 96);
  const play = layerGain.mf / g * Math.pow(10, RELEASE_DB / 20);
  const file = path.join(OUT, 'piano-rel.json');
  fs.writeFileSync(file, JSON.stringify({ source: SOURCE, layer: 'rel', gain: +play.toFixed(6), samples }));
  console.log(file, (fs.statSync(file).size / 1e6).toFixed(2) + ' MB', 'playback gain ' + db(play));
}
