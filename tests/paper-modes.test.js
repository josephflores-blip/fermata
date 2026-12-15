// Item 6: paper modes for the score: White (default), Warm, Night. Readability is checked as contrast ratios.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

// WCAG contrast ratio between two computed CSS colours
const contrast = (a, b) => {
  const lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(Number).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05);
};
const look = page => page.evaluate(() => {
  const svg = document.querySelector('#vBody .pg svg'), cs = e => e && getComputedStyle(e);
  const restHead = svg.querySelector('g.vf-stavenote:not(.litR):not(.litL) .vf-notehead path');
  const staffLine = svg.querySelector('g.staffline path');
  const litHead = svg.querySelector('g.litR .vf-notehead path');
  const handR = svg.querySelector('g.hR:not(.litR):not(.litL) .vf-notehead path');
  const handL = svg.querySelector('g.hL:not(.litR):not(.litL) .vf-notehead path');
  const barnum = svg.querySelector('text.barnum'), title = [...svg.querySelectorAll('text')].find(t => t.textContent === 'Test Minuet');
  const ks = svg.querySelector('.ksmark');
  return { bg: cs(svg).backgroundColor, head: cs(restHead).fill, line: cs(staffLine).stroke, lit: litHead && cs(litHead).fill,
    handR: cs(handR).fill, handL: cs(handL).fill, barnum: barnum && cs(barnum).fill, title: cs(title).fill, ks: ks && cs(ks).fill,
    body: cs(document.getElementById('vBody')).backgroundColor };
});
const setPaper = async (page, v) => {
  await page.selectOption('#vPaper', v);
  await page.waitForFunction(m => { const c = document.getElementById('viewer').classList; return m === 'white' ? !c.contains('paper-warm') && !c.contains('paper-night') : c.contains('paper-' + m); }, v);
};
// Every visible ink element in the score (fills and strokes) against the paper colour: the lowest ratio found.
const worstInk = page => page.evaluate(() => {
  const lum = c => { const m = c.match(/[\d.]+/g); if (!m) return null; const v = m.slice(0, 3).map(Number).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [a, b].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const svg = document.querySelector('#vBody .pg svg'), bg = lum(getComputedStyle(svg).backgroundColor);
  let worst = 99, what = '';
  svg.querySelectorAll('path,rect,text,polygon,ellipse,circle').forEach(e => {
    const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return;
    const r = e.getBoundingClientRect(); if (!r.width && !r.height) return;
    for (const [prop, ok] of [['fill', true], ['stroke', parseFloat(cs.strokeWidth) > 0]]) {
      const v = cs[prop]; if (!ok || !v || v === 'none' || /rgba\(.*, 0\)/.test(v)) continue;
      const L = lum(v); if (L == null) continue;
      const k = ratio(L, bg); if (k < worst) { worst = k; what = e.tagName + ' ' + prop + ' ' + v + ' ' + (e.getAttribute('class') || '') + ' ' + (e.textContent || '').slice(0, 10); }
    }
  });
  return { worst: +worst.toFixed(2), what };
});
// Text of the pressed toggle buttons and the tempo readout against their own backgrounds
const uiText = page => page.evaluate(() => {
  const lum = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(Number).map(x => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const bgOf = el => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (!/rgba\(.*, 0\)|transparent/.test(b)) return b; } return 'rgb(255,255,255)'; };
  return ['#vHands', '.bpmval'].map(sel => { const el = document.querySelector(sel); return { sel, ratio: +ratio(getComputedStyle(el).color, bgOf(el)).toFixed(2) }; });
});

test('Paper: White by default; Warm and Night keep everything readable; no redraw', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  assert.equal(await page.locator('#vPaper').isVisible(), true);
  assert.equal(await page.inputValue('#vPaper'), 'white');
  // turn on the other aids so their colours are checked on every paper
  await page.click('#vHands'); await page.click('#vKeySig');
  await page.evaluate(() => { document.querySelector('#vBody .pg svg').__marker = 1; });

  let w = await look(page);
  assert.ok(/255, 255, 255/.test(w.bg), 'white page: ' + w.bg);

  for (const paper of ['warm', 'night']) {
    await setPaper(page, paper);
    const l = await look(page);
    if (paper === 'warm') {
      const [r, g, b] = l.bg.match(/\d+/g).map(Number);
      assert.ok(r > 235 && r > b + 10, 'warm cream page: ' + l.bg);
    } else {
      assert.ok(contrast(l.bg, 'rgb(0,0,0)') < 1.6, 'dark page: ' + l.bg);
      assert.ok(contrast(l.body, 'rgb(0,0,0)') < 2, 'dark surroundings: ' + l.body);
    }
    const c = k => contrast(l[k], l.bg);
    assert.ok(c('head') >= 7, `${paper}: notes ${c('head').toFixed(1)}:1`);
    assert.ok(c('line') >= 4.5, `${paper}: staff lines ${c('line').toFixed(1)}:1`);
    assert.ok(c('title') >= 7, `${paper}: title ${c('title').toFixed(1)}:1`);
    assert.ok(c('handR') >= 3 && c('handL') >= 3, `${paper}: hand colours ${c('handR').toFixed(1)} / ${c('handL').toFixed(1)}`);
    assert.ok(c('barnum') >= 4.5, `${paper}: bar numbers ${c('barnum').toFixed(1)}:1`);
    assert.ok(c('ks') >= 4.5, `${paper}: key reminders ${c('ks').toFixed(1)}:1`);
    assert.ok(l.lit && l.lit !== l.handR, `${paper}: playing note distinct from resting right-hand colour`);
    if (paper === 'night') assert.ok(c('lit') > c('handR') + 2, `night: playing note stands out more than resting notes (${c('lit').toFixed(1)} vs ${c('handR').toFixed(1)})`);
  }
  assert.equal(await page.evaluate(() => document.querySelector('#vBody .pg svg').__marker), 1, 'switching paper does not redraw');

  // Printing always uses plain white paper with black notes
  await page.emulateMedia({ media: 'print' });
  const p = await look(page);
  assert.ok(/255, 255, 255/.test(p.bg) && contrast(p.head, 'rgb(0,0,0)') < 1.1, 'print is black on white: ' + JSON.stringify(p));
  await page.emulateMedia({ media: 'screen' });

  await setPaper(page, 'white');
  w = await look(page);
  assert.ok(/255, 255, 255/.test(w.bg));
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Paper choice is remembered and also applies to sheets drawn as images (MIDI, PDF, photos)', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await page.click('#addBtn');
  await page.setInputFiles('#file', path.join(h.FIXTURES, 'scale.mid'));
  await page.waitForFunction(() => /of music/.test(document.getElementById('midiDrop').textContent), null, { timeout: 60000 });
  await page.fill('#fTitle', 'Scale');
  await page.click('#formSave');
  await page.waitForFunction(() => !document.getElementById('formScrim').classList.contains('open'), null, { timeout: 60000 });
  await page.locator('.score', { hasText: 'Scale' }).first().click();
  await h.waitForSheet(page);
  await setPaper(page, 'night');
  const f = await page.evaluate(() => getComputedStyle(document.querySelector('#vBody .pg img')).filter);
  assert.match(f, /invert/, 'image page is inverted for night: ' + f);

  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent));
  await page.locator('.score', { hasText: 'Scale' }).first().click();
  await h.waitForSheet(page);
  assert.equal(await page.inputValue('#vPaper'), 'night');
  await context.close();
});

test('Paper modes recolour every mark (ties, slurs, hairpins, text), leave the app controls readable, and cover single-line view', async () => {
  for (const scheme of ['light', 'dark']) {
    const { context, page } = await h.openApp(browser, server.url);
    await page.emulateMedia({ colorScheme: scheme });
    await h.addAndOpen(page, 'slurs-ties.musicxml', 'Slurs Test');
    await page.click('#vHands');   // a pressed toggle
    for (const paper of ['white', 'warm', 'night']) {
      await setPaper(page, paper);
      const ink = await worstInk(page);
      assert.ok(ink.worst >= 3, `${scheme} theme, ${paper}: every mark readable (worst ${ink.worst}:1 — ${ink.what})`);
      for (const u of await uiText(page)) assert.ok(u.ratio >= 4.5, `${scheme} theme, ${paper}: ${u.sel} text ${u.ratio}:1`);
    }
    // Single-line view: the scrolling strip itself must be dark on night paper
    await setPaper(page, 'night');
    await page.click('#vSingle');
    await page.waitForFunction(() => document.querySelector('#pages.single .pg svg'), null, { timeout: 30000 });
    const strip = await page.evaluate(() => [getComputedStyle(document.getElementById('pages')).backgroundColor, getComputedStyle(document.querySelector('#pages .pg')).backgroundColor]);
    strip.forEach(c => { const [r, g, b] = c.match(/\d+/g).map(Number); assert.ok(r + g + b < 120, 'single-line strip is dark: ' + strip); });
    assert.ok((await worstInk(page)).worst >= 3, 'single-line marks readable');
    assert.deepEqual(page.errors, []);
    await context.close();
  }
});

test('Warm and Night: nothing paints over the music (the pencil layer stays see-through)', async () => {
  const { context, page } = await h.openApp(browser, server.url);
  await h.addAndOpen(page);
  for (const mode of ['warm', 'night']) {
    await setPaper(page, mode);
    const r = await page.evaluate(() => {
      const head = document.querySelector('#vBody .pg svg:not(.ink) .vf-notehead');
      const b = head.getBoundingClientRect(), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      const ink = document.querySelector('#vBody .pg > svg.ink');
      return { ink: ink && getComputedStyle(ink).backgroundColor, onTop: !!(at && at.closest('svg.ink')) };
    });
    assert.ok(r.ink === null || /rgba\(0, 0, 0, 0\)|transparent/.test(r.ink), mode + ': pencil layer has no paper colour (' + r.ink + ')');
    assert.ok(!r.onTop || /rgba\(0, 0, 0, 0\)/.test(r.ink), mode + ': notes visible');
  }
  assert.deepEqual(page.errors, []);
  await context.close();
});
