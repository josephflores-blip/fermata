// MIDI keyboard play-along: "Wait for me" waits on each chord until it's played, counts wrong notes,
// and listens only for the hands switched on. A simulated MIDI keyboard sends the notes.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const fakeMidi = () => {
  const input = { state: 'connected', onmidimessage: null };
  navigator.requestMIDIAccess = async () => ({ inputs: new Map([['kbd', input]]), onstatechange: null });
  window.__key = n => input.onmidimessage && input.onmidimessage({ data: [0x90, n, 90] });
};
// Right-hand pitches of the fixture, in order (it's a single melody line)
function rightHand() {
  const xml = fs.readFileSync(path.join(h.FIXTURES, 'two-hands.musicxml'), 'utf8');
  const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, out = [];
  for (const m of xml.matchAll(/<note>([\s\S]*?)<\/note>/g)) {
    const n = m[1]; if (!/<staff>1<\/staff>/.test(n) || /<rest/.test(n) || /<chord/.test(n)) continue;
    const step = /<step>(\w)<\/step>/.exec(n)[1], oct = +/<octave>(\d)<\/octave>/.exec(n)[1], alt = +((/<alter>(-?\d)<\/alter>/.exec(n) || [0, 0])[1]);
    out.push((oct + 1) * 12 + STEP[step] + alt);
  }
  return out;
}

test('Wait for me: moves on only when the right notes are played, and counts wrong ones', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: fakeMidi });
  await h.addAndOpen(page, 'two-hands.musicxml', 'Along');
  await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
  assert.equal(await page.isVisible('#pMidi'), true, 'offered where the browser supports MIDI');
  assert.equal(await page.isVisible('#pWait'), false);
  await page.click('#pMidi');
  await page.waitForFunction(() => !document.getElementById('pWait').hidden);
  await page.click('#pLH');                 // practise the right hand alone
  await page.click('#pWait');
  assert.equal(await page.isVisible('#waitRow'), true);
  const msg = () => page.textContent('#waitMsg');
  assert.match(await msg(), /Play the next note/);

  const rh = rightHand();
  const pos = () => page.evaluate(() => +document.getElementById('pSeek').value);
  const p0 = await pos();
  await page.evaluate(() => window.__key(30));          // a wrong note
  assert.match(await msg(), /1 wrong/);
  assert.equal(await pos(), p0, "a wrong note doesn't move on");
  for (let k = 0; k < 6; k++) await page.evaluate(n => window.__key(n), rh[k]);
  assert.ok(await pos() > p0, 'cursor moved on through the music');
  assert.match(await msg(), /5 of 6 right first time · 1 wrong/);
  // Pressing Play stops waiting
  await page.click('#pPlay');
  assert.equal(await page.isVisible('#waitRow'), false);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('No MIDI support: the MIDI keyboard button is not offered', async () => {
  const { context, page } = await h.openApp(browser, server.url, { init: () => { try { delete Navigator.prototype.requestMIDIAccess; } catch (e) {} navigator.requestMIDIAccess = undefined; } });
  await h.addAndOpen(page, 'two-hands.musicxml', 'NoMidi');
  assert.equal(await page.isVisible('#pMidi'), false);
  await context.close();
});
