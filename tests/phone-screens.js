// Phone screenshots of the score viewer, to compare the mobile layout before and after a change.
// Not a test: npm test doesn't run it. From the tests folder:
//
//   node phone-screens.js before     (on the old code)
//   node phone-screens.js after      (on the new code)
//
// Each run opens the built-in sample piece at 390x844 (iPhone portrait) and 844x390 (landscape) and saves
// screens/<label>/<size>-<state>.png: panels closed, Practice open, Display open. Once both before/ and after/
// exist it also writes screens/compare.html and screens/compare-<size>.png, the two side by side.
// Firefox can't simulate the iPhone's notch or home bar, so safe-area spacing only shows on a real phone.
// To shoot "before" after the code has already changed, put the old Fermata.html in a folder of its own and
// set FERMATA_ROOT to that folder (for example: git show HEAD:Fermata.html > <folder>/Fermata.html).
const fs = require('node:fs');
const path = require('node:path');
const h = require('./helpers');

const SIZES = [{ name: 'portrait', width: 390, height: 844 }, { name: 'landscape', width: 844, height: 390 }];
const STATES = [['closed', 'Panels closed'], ['practice', 'Practice open'], ['display', 'Display open']];
const OUT = path.join(__dirname, 'screens');

async function shoot(browser, url, label) {
  const dir = path.join(OUT, label);
  fs.mkdirSync(dir, { recursive: true });
  for (const s of SIZES) {
    const context = await browser.newContext({ viewport: { width: s.width, height: s.height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.goto(url);
    await page.waitForFunction(() => !/Opening your library/.test(document.getElementById('lib').textContent), null, { timeout: 15000 });
    await page.click('#sampleBtn');
    await h.waitForSheet(page);
    await page.waitForFunction(() => !document.getElementById('pPlay').disabled, null, { timeout: 30000 });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    await page.waitForTimeout(800);
    const snap = name => page.screenshot({ path: path.join(dir, `${s.name}-${name}.png`) });
    await snap('closed');
    await page.click('#pMoreBtn'); await page.waitForTimeout(400);
    await snap('practice');
    await page.click('#pMoreBtn'); await page.waitForTimeout(300);
    await page.click('#vToolsBtn'); await page.waitForTimeout(400);
    await snap('display');
    await context.close();
    console.log(`${label}: ${s.name} saved`);
  }
}

async function compare(browser, url) {
  if (!fs.existsSync(path.join(OUT, 'before')) || !fs.existsSync(path.join(OUT, 'after'))) return;
  const col = (label, file, w) => `<figure><figcaption>${label}</figcaption><img src="${file}" width="${w}"></figure>`;
  const section = s => {
    const w = s.width > s.height ? 520 : 300;
    return `<section id="${s.name}"><h2>${s.name} ${s.width}×${s.height}</h2>` + STATES.map(([k, t]) =>
      `<h3>${t}</h3><div class="row">${col('Before', `before/${s.name}-${k}.png`, w)}${col('After', `after/${s.name}-${k}.png`, w)}</div>`).join('') + '</section>';
  };
  fs.writeFileSync(path.join(OUT, 'compare.html'), `<!doctype html><meta charset="utf-8"><title>Fermata phone layout: before and after</title>
<style>body{font:15px system-ui,sans-serif;margin:16px;background:#f2f3f7;color:#131a27}h2{margin:8px 0 4px}h3{margin:14px 0 6px;font-size:14px;color:#5a6375}
.row{display:flex;gap:16px;align-items:flex-start}figure{margin:0}figcaption{font-weight:600;margin-bottom:4px}img{display:block;height:auto;box-shadow:0 0 0 1px #c9ccd3;background:#fff}</style>
<h1 style="font-size:18px;margin:0 0 6px">Fermata phone layout: before and after</h1>${SIZES.map(section).join('')}`);
  const page = await browser.newPage({ viewport: { width: 1120, height: 800 } });
  await page.goto(url.replace(/Fermata\.html$/, 'tests/screens/compare.html'));
  await page.waitForFunction(() => [...document.images].every(i => i.complete));
  for (const s of SIZES) {
    // Position on the whole page (not the window), as the full-page clip needs
    const box = await page.evaluate(id => { const r = document.getElementById(id).getBoundingClientRect(); return { y: r.top + scrollY, height: r.height }; }, s.name);
    await page.screenshot({ path: path.join(OUT, `compare-${s.name}.png`), clip: { x: 0, y: box.y - 8, width: 1120, height: box.height + 16 }, fullPage: true });
  }
  await page.close();
  console.log('comparison: ' + path.join(OUT, 'compare.html'));
}

(async () => {
  const label = process.argv[2];
  if (!/^(before|after)$/.test(label || '')) { console.error('Usage: node phone-screens.js before|after'); process.exit(2); }
  const root = process.env.FERMATA_ROOT;
  const server = await h.startServer(root || undefined); const browser = await h.launch();
  try {
    await shoot(browser, server.url, label);
    if (!root) await compare(browser, server.url);   // compare.html is served from this repo
  }
  finally { await browser.close(); server.stop(); }
})().catch(e => { console.error(e); process.exit(1); });
