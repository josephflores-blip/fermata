// Single line: the play line keeps up with the notes being played at every Size, and the whole piece is shown.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// Seek to a fraction of the piece; return the play line and the lit right-hand notes as fractions of the line
const at = (page, f) => page.evaluate(async f => {
  const seek = document.getElementById('pSeek');
  seek.value = String(f * +seek.max); seek.dispatchEvent(new Event('input', { bubbles: true })); seek.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(r => setTimeout(r, 250));
  const svg = document.querySelector('#pages .pg > svg:not(.ink)'), sr = svg.getBoundingClientRect();
  const lit = [...document.querySelectorAll('#pages g.litR .vf-notehead, #pages g.litL .vf-notehead')]
    .map(n => { const r = n.getBoundingClientRect(); return (r.left + r.width / 2 - sr.left) / sr.width; });
  return { cur: parseFloat(document.querySelector('#pages .cursor').style.left) / 100, lit, width: sr.width };
}, f);
// Right edge of everything drawn, against the visible width (1 = fits exactly)
const drawnRight = page => page.evaluate(() => {
  const svg = document.querySelector('#pages .pg > svg:not(.ink)'), vb = svg.viewBox.baseVal;
  let mx = 0; svg.querySelectorAll('path,rect').forEach(n => { try { const b = n.getBBox(); mx = Math.max(mx, b.x + b.width); } catch (e) {} });
  return mx / (vb.x + vb.width);
});

for (const size of ['s', 'm', 'l']) {
  test(`Single line, Size ${size}: the play line stays on the notes being played, and no bar is cut off`, async () => {
    const { context, page } = await h.openApp(browser, server.url);
    await h.addAndOpen(page);
    await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
    if (size !== 'm') { await page.selectOption('#vSize', size); await h.waitForSheet(page); }
    await page.click('#vSingle');
    await page.waitForFunction(() => document.getElementById('pages').classList.contains('single'));
    await h.waitForSheet(page); await page.waitForTimeout(300);
    const right = await drawnRight(page);
    assert.ok(right <= 1.01 && right > 0.9, `music fits the line (right edge at ${right.toFixed(3)})`);
    for (const f of [0.2, 0.5, 0.9]) {
      const r = await at(page, f);
      assert.ok(r.lit.length, 'notes lit at ' + f);
      // The line may glide on toward the next note, but never trails behind the one being played
      const behind = (Math.max(...r.lit) - r.cur) * r.width;
      assert.ok(behind < 12, `play line not behind the sounding note at ${f} (${Math.round(behind)}px behind)`);
    }
    assert.deepEqual(page.errors, []);
    await context.close();
  });
}
