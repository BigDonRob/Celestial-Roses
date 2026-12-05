// Sanity check for the cycle presets, using only files in this project (no npm install needed).
//   node tests/closure-check.js
const fs = require('fs'), vm = require('vm'), path = require('path');
const root = path.join(__dirname, '..');
for (const f of ['vendor/astronomy.browser.min.js', 'js/catalog.js', 'js/positions.js', 'js/closure.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
}
const { catalog, closure } = globalThis.ORG;
const start = Date.UTC(2026, 11, 5), YEAR = 365.25;
const fmt = d => d < 400 ? d.toFixed(2) + ' d' : (d / YEAR).toFixed(1) + ' y';
const pairs = [['earth', 'venus'], ['venus', 'saturn'], ['jupiter', 'saturn'], ['mars', 'earth'], ['neptune', 'pluto'], ['io', 'ganymede']];
for (const [a, b] of pairs) {
  const A = catalog.body(a), B = catalog.body(b);
  console.log(`${A.name} - ${B.name}`);
  for (const c of closure.computeCycles('real', A, B, start, 6)) {
    console.log(`  cycle ${c.index + 1}: ${fmt(c.durationDays).padStart(9)}  ${A.name} ${c.revsA} : ${B.name} ${c.revsB}  ~${c.lobes} lobes  deviation ${c.errDeg.toFixed(2)} deg${c.approximate ? ' (approximate)' : ''}`);
  }
}
