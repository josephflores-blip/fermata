// Phase D polish: the pedal's string halo, library thumbnails cropped to the music (and old ones remade),
// words under the header icons on a phone, the empty library's buttons, messages above the play bar, and
// the music engine loading in the background once the library shows scores.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const h = require('./helpers');

let server, browser;
before(async () => { server = await h.startServer(); browser = await h.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const phone = async (init) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await h.cacheCdn(context);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.errors = []; page.on('pageerror', e => page.errors.push(String(e)));
  await page.goto(server.url);
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  return { context, page };
};
const addScore = async (page, fx, title) => {
  await page.click('#addBtn');
  await page.setInputFiles('#file', path.join(h.FIXTURES, fx));
  await page.waitForFunction(() => !/Reading file/.test(document.getElementById('dropHelp').textContent));
  await page.fill('#fTitle', title);
  await page.click('#formSave');
  await page.waitForFunction(() => !document.getElementById('formScrim').classList.contains('open'), null, { timeout: 60000 });
};
// The stored record for a score, straight from the browser's database
const record = (page, title) => page.evaluate(title => new Promise((res, rej) => {
  const r = indexedDB.open('music-desk', 1);
  r.onsuccess = () => { const q = r.result.transaction('scores').objectStore('scores').getAll();
    q.onsuccess = () => { const it = q.result.find(x => x.title === title); r.result.close();
      if (!it) return res(null);
      const img = new Image(), u = URL.createObjectURL(it.thumb);
      img.onload = () => { res({ thumbV: it.thumbV, w: img.naturalWidth, h: img.naturalHeight, size: it.thumb.size }); URL.revokeObjectURL(u); };
      img.onerror = () => res({ thumbV: it.thumbV, w: 0, h: 0 }); img.src = u; }; q.onerror = rej; };
  r.onerror = rej;
}), title);

test('A phone header: a word under each icon, all on one row, also 360 wide; the empty library\'s buttons don\'t touch', async () => {
  const { context, page } = await phone();
  const lay = () => page.evaluate(() => {
    const r = id => document.getElementById(id).getBoundingClientRect();
    // (Firefox reports the rule, attr(data-short), rather than the word it draws)
    const after = id => { const el = document.getElementById(id), c = getComputedStyle(el, '::after').content;
      return c === 'none' || c === 'normal' ? '' : el.dataset.short; };
    const words = [after('scBtn'), after('rhBtn'), ...[...document.querySelectorAll('.top .addshort')].filter(e => e.offsetParent).map(e => e.textContent)];
    return { words, sc: r('scBtn'), rh: r('rhBtn'), add: r('addBtn'), brand: document.querySelector('.top .brand').getBoundingClientRect(), w: innerWidth, scrollW: document.documentElement.scrollWidth };
  });
  for (const w of [390, 360]) {
    await page.setViewportSize({ width: w, height: 780 }); await page.waitForTimeout(200);
    const L = await lay();
    assert.deepEqual(L.words, ['Scales', 'Sight-read', 'Add'], w + ': the words show');
    assert.ok(Math.abs(L.sc.top - L.rh.top) < 2 && Math.abs(L.rh.top - L.add.top) < 2, w + ': one row');
    assert.ok(L.brand.right <= L.sc.left && L.add.right <= L.w && L.scrollW <= L.w, w + ': nothing overlaps or spills: ' + JSON.stringify(L));
    assert.ok(L.sc.height >= 44 && L.rh.height >= 44, w + ': still 44 px to tap');
  }
  // The buttons' own text and spoken names are unchanged
  assert.equal((await page.textContent('#rhBtn')).trim(), 'Sight-read');
  assert.equal(await page.getAttribute('#scBtn', 'aria-label'), 'Scales and chords');
  const gap = await page.evaluate(() => { const a = document.querySelector('.empty .btn.primary').getBoundingClientRect(), b = document.getElementById('sampleBtn').getBoundingClientRect();
    return Math.max(b.top - a.bottom, b.left - a.right); });
  assert.ok(gap >= 8, 'a gap between Add your first score and Try a sample piece: ' + gap);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Thumbnails: the music cropped to the card, no title from the file; an older thumbnail is remade once the score is opened', { timeout: 150000 }, async () => {
  const { context, page } = await phone();
  // Before any score: the music engine isn't loaded. Once the library shows one, it loads by itself.
  assert.equal(await page.evaluate(() => !!window.opensheetmusicdisplay), false);
  await addScore(page, 'one-staff.musicxml', 'Little Waltz');
  const rec = await record(page, 'Little Waltz');
  assert.equal(rec.thumbV, 2, 'marked as the new kind');
  assert.deepEqual([rec.w, rec.h], [420, 554], 'the card\'s shape');
  // An older score: the whole first page and no mark. Opening it makes a new thumbnail.
  await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 420; c.height = 594; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 420, 594);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
    const db = await new Promise((res, rej) => { const r = indexedDB.open('music-desk', 1); r.onsuccess = () => res(r.result); r.onerror = rej; });
    const all = await new Promise(res => { const q = db.transaction('scores').objectStore('scores').getAll(); q.onsuccess = () => res(q.result); });
    const it = all.find(x => x.title === 'Little Waltz'); delete it.thumbV; it.thumb = blob;
    await new Promise((res, rej) => { const q = db.transaction('scores', 'readwrite').objectStore('scores').put(it); q.onsuccess = res; q.onerror = rej; });
    db.close();
  });
  await page.reload();
  await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
  assert.equal((await record(page, 'Little Waltz')).thumbV, undefined);
  await page.locator('.score', { hasText: 'Little Waltz' }).click();
  await h.waitForSheet(page);
  await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
  // A message while the play bar shows sits above it, never over the controls
  const t = await page.evaluate(() => { window.FermataPlay.toast('“Little Waltz” added');
    const a = document.getElementById('toast').getBoundingClientRect(), tops = ['pbar', 'kbd'].map(id => document.getElementById(id)).filter(e => !e.hidden && e.offsetParent).map(e => e.getBoundingClientRect().top);
    return { bottom: a.bottom, top: Math.min(...tops) }; });
  assert.ok(t.bottom <= t.top, 'the message is above the play bar: ' + JSON.stringify(t));
  let again = null;
  for (let i = 0; i < 40 && !(again && again.thumbV === 2); i++) { await page.waitForTimeout(250); again = await record(page, 'Little Waltz'); }
  assert.equal(again.thumbV, 2, 'remade after opening');
  assert.deepEqual([again.w, again.h], [420, 554]);
  assert.equal(await page.evaluate(() => !!window.opensheetmusicdisplay), true);
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('The sustain pedal: a halo builds on the first pedalled note, follows the pedal, and stays off without pedal', async () => {
  const { context, page } = await phone(() => { localStorage.setItem('md-sr-placed', '1'); localStorage.setItem('md-sr-level', '136'); });
  await page.click('#rhBtn');
  await page.waitForFunction(() => { const s = window.FermataSight && window.FermataSight.state(); return s && s.layout && s.layout.length && document.querySelector('#pages .pg svg'); }, null, { timeout: 60000 });
  if (await page.isVisible('#srLearnScrim.open')) await page.click('#srLearnClose');
  const seed = await page.evaluate(() => { for (let s = 1; s < 500; s++) if (window.FermataSight.piece({ level: 136, seed: s }).ped) return s; return 1; });
  await page.click('.sropts summary');
  await page.fill('#rhSeed', String(seed)); await page.locator('#rhSeed').dispatchEvent('change');
  await page.waitForFunction(s => window.FermataSight.state().seed === s && window.FermataSight.state().piece.ped, seed);
  assert.equal((await page.evaluate(() => window.FermataSight.pedalHalo())).built, false, 'nothing built before a pedal is used');
  await page.evaluate(() => document.getElementById('srHearNoPed').click());
  await page.waitForTimeout(1500);
  assert.equal((await page.evaluate(() => window.FermataSight.pedalHalo())).built, false, 'without pedal: never built');
  await page.evaluate(() => document.getElementById('srHearIt').click());
  await page.waitForTimeout(2500);
  const on = await page.evaluate(() => window.FermataSight.pedalHalo());
  assert.ok(on.built && on.until > on.now, 'with pedal: open until the pedal lifts ' + JSON.stringify(on));
  await page.evaluate(() => document.getElementById('srHearNoPed').click());
  await page.waitForTimeout(500);
  assert.equal((await page.evaluate(() => window.FermataSight.pedalHalo())).until, 0, 'stopping closes it');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Dialogs: focus moves in, Tab stays inside, focus comes back; Flash beat is quieter with Reduce Motion; 6 octaves suggest turning the phone', async () => {
  const { context, page } = await phone();
  await page.focus('#scBtn'); await page.keyboard.press('Enter');
  await page.waitForSelector('#scScrim.open');
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.getElementById('scScrim').contains(document.activeElement)), true, 'focus is in the dialog');
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.getElementById('scScrim').contains(document.activeElement)), true, 'Tab stays inside');
  await page.click('#scClose'); await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'scBtn', 'back on the button that opened it');
  // 6 octaves on an upright phone: the scale opens with a hint to turn it
  await page.click('#scBtn'); await page.waitForSelector('#scScrim.open');
  await page.selectOption('#scWhat', 'scale');
  const six = await page.evaluate(() => !document.querySelector('#scOct option[value="6"]').disabled);
  await page.selectOption('#scOct', six ? '6' : '5');
  await page.click('#scOpen'); await h.waitForSheet(page);
  await page.waitForFunction(() => /sideways/.test(document.getElementById('toast').textContent), null, { timeout: 10000 });
  assert.equal(await page.isVisible('#toast'), true);
  // Reduce Motion: the beat is an outline that fades, not the whole panel flashing
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const names = await page.evaluate(() => { const d = document.createElement('div'); d.className = 'rhpanel flash'; document.body.appendChild(d);
    const a = getComputedStyle(d).animationName; d.classList.add('down'); const b = getComputedStyle(d).animationName; d.remove(); return [a, b]; });
  assert.deepEqual(names, ['rhflashquiet', 'rhflashquietdown']);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await page.evaluate(() => { const d = document.createElement('div'); d.className = 'rhpanel flash'; document.body.appendChild(d); const a = getComputedStyle(d).animationName; d.remove(); return a; }), 'rhflash');
  assert.deepEqual(page.errors, []);
  await context.close();
});

test('Pinch the music to resize it; turned sideways, Sight-read puts its panel beside the music and a score opens at its first line', async () => {
  const { context, page } = await phone();
  await addScore(page, 'two-hands.musicxml', 'Minuet in G');
  await page.locator('.score', { hasText: 'Minuet in G' }).click();
  await h.waitForSheet(page);
  // Two fingers on the music, spread apart then lifted (synthetic touches: the handler reads clientX/Y)
  const pinch = (from, to) => page.evaluate(([from, to]) => {
    const b = document.getElementById('vBody'), r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + 150;
    const pts = d => [{ clientX: cx - d / 2, clientY: cy }, { clientX: cx + d / 2, clientY: cy }];
    const fire = (type, touches) => { const e = new Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, 'touches', { value: touches }); b.dispatchEvent(e); return e.defaultPrevented; };
    fire('touchstart', pts(from));
    const held = fire('touchmove', pts(to));
    const preview = document.getElementById('pages').style.transform;
    fire('touchend', []);
    return { held, preview, after: document.getElementById('pages').style.transform };
  }, [from, to]);
  assert.equal(await page.inputValue('#vSize'), 'm');
  const p1 = await pinch(100, 140);
  assert.ok(p1.held && /scale\(1\.4/.test(p1.preview) && p1.after === '', 'the music scales while pinching, then is redrawn: ' + JSON.stringify(p1));
  assert.equal(await page.inputValue('#vSize'), 'l', 'spread: larger');
  assert.equal(await page.evaluate(() => localStorage.getItem('md-size')), 'l');
  await h.waitForSheet(page);
  await pinch(140, 60);
  assert.equal(await page.inputValue('#vSize'), 's', 'a big pinch: two steps smaller');
  await h.waitForSheet(page);
  // Sideways: a score opens at its first line of music, not its title
  await page.click('#vBack');
  await page.setViewportSize({ width: 844, height: 390 }); await page.waitForTimeout(300);
  await page.locator('.score', { hasText: 'Minuet in G' }).click();
  await h.waitForSheet(page);
  await page.waitForFunction(() => document.getElementById('vBody').scrollTop > 20, null, { timeout: 10000 });
  const first = await page.evaluate(() => { const b = document.getElementById('vBody').getBoundingClientRect(), m = document.querySelector('#vBody .pg svg .vf-measure').getBoundingClientRect(); return { top: m.top - b.top, h: b.height }; });
  assert.ok(first.top >= 0 && first.top < 40, 'the first bar is at the top of the view: ' + JSON.stringify(first));
  await page.click('#vBack');
  // Sideways Sight-read: the panel is to the right of the music, and the whole piece is in view
  await page.click('#rhBtn');
  await page.waitForFunction(() => { const s = window.FermataSight && window.FermataSight.state(); return s && s.layout && s.layout.length && document.querySelector('#pages .pg svg'); }, null, { timeout: 60000 });
  if (await page.isVisible('#srLearnScrim.open')) await page.click('#srLearnClose');
  await page.waitForTimeout(800);
  const lay = await page.evaluate(() => { const r = id => document.getElementById(id).getBoundingClientRect(); const b = r('vBody'), p = r('pbar');
    const ms = [...document.querySelectorAll('#pages .pg svg .vf-measure')], svg = { bottom: Math.max(...ms.map(m => m.getBoundingClientRect().bottom)) };
    return { bodyRight: b.right, panelLeft: p.left, panelTop: p.top, bodyTop: b.top, svgBottom: svg.bottom, bodyBottom: b.bottom, start: document.getElementById('srStart').getBoundingClientRect().left >= p.left }; });
  assert.ok(lay.panelLeft >= lay.bodyRight - 1 && Math.abs(lay.panelTop - lay.bodyTop) < 2 && lay.start, 'panel beside the music: ' + JSON.stringify(lay));
  assert.ok(lay.svgBottom <= lay.bodyBottom + 2, 'the whole piece fits: ' + JSON.stringify(lay));
  assert.deepEqual(page.errors, []);
  await context.close();
});
