// Test interpretera OpenSCAD (src/scad*.js) w Node.js, bez okna programu:  npm run test:scad
// scad-cases.json: kod oraz objętość i wymiary bryły policzone prawdziwym OpenSCAD
// (tolerance — dla skręcanych ścian, które oba programy inaczej dzielą na trójkąty).
import * as esbuild from 'esbuild';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';

const tmp = path.join(os.tmpdir(), `cappycad-scad-${Date.now()}.mjs`);
await esbuild.build({
  stdin: {
    contents: `export * from './src/scad-model.js'; export * from './src/scad.js';
      export { SCAD_SAMPLES } from './src/scad-samples.js'; export { ready } from './src/solid.js';`,
    resolveDir: process.cwd(),
    loader: 'js',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: tmp,
  loader: { '.json': 'json', '.wasm': 'binary' },
  logLevel: 'error',
});
let S;
try {
  S = await import(pathToFileURL(tmp).href);
} finally {
  fs.rmSync(tmp, { force: true });
}
await S.ready;
const pl = a => a;
const en = (_, b) => b;
const failures = [];
const check = (ok, what) => ok || failures.push(what);
const equal = (a, b, what) =>
  check(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)} zamiast ${JSON.stringify(b)}`);

function measure(geom) {
  const p = geom.getAttribute('position').array;
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  let volume = 0;
  for (let i = 0; i < p.length; i += 9) {
    for (let j = 0; j < 9; j++) {
      min[j % 3] = Math.min(min[j % 3], p[i + j]);
      max[j % 3] = Math.max(max[j % 3], p[i + j]);
    }
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(i, i + 9);
    volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return { volume, min, max };
}

// 1. Zgodność z OpenSCAD
const cases = JSON.parse(fs.readFileSync('test/scad-cases.json', 'utf8'));
for (const c of cases) {
  try {
    const m = measure(S.buildScad(c.code, {}, pl).geom);
    const tol = c.tolerance || 0;
    const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < (tol ? 0.05 : 0.002));
    check(
      Math.abs(m.volume - c.volume) <= Math.max(0.001, c.volume * (tol || 0.001)) &&
        near(m.min, c.min) &&
        near(m.max, c.max),
      `inny wynik niż w OpenSCAD: ${c.code} -> ${JSON.stringify(m)}`,
    );
  } catch (err) {
    failures.push(`${c.code} -> ${err.message}`);
  }
}

// 2. Przykłady z okna programu: budują się bez ostrzeżeń w obu językach
for (const s of S.SCAD_SAMPLES)
  for (const L of [pl, en]) {
    equal(S.buildScad(s.code(L), {}, L).messages, [], `przykład ${s.id}`);
    check(
      S.scadParams(s.code(L), L).every(p => p.label),
      `przykład ${s.id}: każdy parametr ma opis`,
    );
  }

// 3. Błędy: komunikat z numerem wiersza, bez zawieszenia programu
for (const [code, line] of [
  ['cube(1);\ncube(', 2],
  ['module a() { cube(1);', 1],
  ['a = 1;\nassert(a > 2, "za małe");', 2],
  ['module r() { r(); }\nr();', 1],
  ['function f(n) = f(n);\ncube(f(1));', 1],
  ['function f(n) = 1 + f(n);\ncube(f(1));', null],
  ['polyhedron([[0,0,0],[1,0,0],[0,1,0]], [[0,1,2]]);', 1],
  ['minkowski() { difference() { sphere(5, $fn = 80); cube(9); } sphere(6, $fn = 80); }', 1],
  ['', null],
])
  try {
    S.buildScad(code, {}, pl, 1000);
    failures.push(`powinien być błąd: ${code}`);
  } catch (err) {
    check(err instanceof S.ScadError, `nieopisany błąd „${err.message}”: ${code}`);
    if (line) equal(err.line, line, `wiersz błędu w: ${code}`);
  }
const warns = S.buildScad('include <BOSL2/std.scad>\nimport("a.stl"); foo(); cube(1);', {}, pl).messages;
equal(warns.filter(m => m.level === 'warn').length, 3, 'ostrzeżenia o nieobsługiwanych elementach');

// 4. Parametry (Customizer)
const src = `// Szerokość
width = 40; // [10:5:100]
/* [Otwory] */
n = 3; // [8]
d = 4.5; // 0.5
kind = "box"; // [box:Pudełko, cyl:Walec]
label = "Ala"; // 12
lid = true;
size = [10, 20]; // [1:50]
calc = width * 2;
/* [Hidden] */
secret = 1;
module m() { }
after = 3;
cube([width, size.x, kind == "cyl" ? n : 1]);`;
const prms = S.scadParams(src, pl);
equal(prms.map(p => p.name + ':' + p.kind), ['width:range', 'n:range', 'd:num', 'kind:select', 'label:text', 'lid:bool', 'size:vec'], 'rodzaje parametrów'); // prettier-ignore
equal([prms[0].label, prms[0].min, prms[0].step, prms[0].max, prms[1].group], ['Szerokość', 10, 5, 100, 'Otwory'], 'zakres i grupa'); // prettier-ignore
const values = { width: 55, kind: 'cyl', label: 'a"b\\c', size: [7, 8], lid: false, secret: 9 };
equal(measure(S.buildScad(src, values, pl).geom).max, [55, 7, 3], 'bryła z ustawionymi parametrami');
const out = S.applyScadValues(src, values, pl);
equal(S.scadParams(out, pl).map(p => p.def), [55, 3, 4.5, 'cyl', 'a"b\\c', false, [7, 8]], 'parametry wpisane do kodu'); // prettier-ignore
check(
  out.includes('secret = 1;') && out.includes('width = 55; // [10:5:100]'),
  'zapis zachowuje komentarze i ukryte zmienne',
);
equal(S.scadValue(prms[0], 500), 100, 'wartość spoza zakresu');

if (failures.length) console.log('TEST OpenSCAD NIEUDANY:\n  - ' + failures.join('\n  - '));
else console.log(`Test OpenSCAD: OK (${cases.length} modeli zgodnych z OpenSCAD)`);
process.exit(failures.length ? 1 : 0);
