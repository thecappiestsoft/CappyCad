// Operacje logiczne na bryłach (suma, różnica, część wspólna) — silnik Manifold.
// Manifold zawsze zwraca szczelną, „manifold” siatkę: każda krawędź należy do dokładnie dwóch
// trójkątów, bez dziur i bez T-złączeń — dokładnie tego wymagają slicery drukarek 3D.
import * as THREE from 'three';
import ManifoldModule from 'manifold-3d/manifold.js';
import wasmBinary from 'manifold-3d/manifold.wasm';

let M = null;
// dane .wasm są wbudowane w program — locateFile zapobiega szukaniu pliku po adresie
export const ready = ManifoldModule({ wasmBinary, locateFile: () => 'manifold.wasm' })
  .then(m => {
    m.setup();
    M = m;
    return m;
  })
  .catch(err => {
    console.error('Manifold', err);
    return null;
  });
export const isReady = () => !!M;
// moduł Manifold dla interpretera OpenSCAD (scad-model.js); null przed załadowaniem
export const kernel = () => M;

// Pozycje (nieindeksowane trójkąty) -> wierzchołki scalone po położeniu, bez trójkątów zdegenerowanych
function indexed(pos, tol = 1e-5) {
  const map = new Map(),
    verts = [],
    tris = [];
  const q = v => Math.round(v / tol);
  const idx = (x, y, z) => {
    const k = q(x) + ',' + q(y) + ',' + q(z);
    let i = map.get(k);
    if (i === undefined) {
      i = verts.length / 3;
      verts.push(x, y, z);
      map.set(k, i);
    }
    return i;
  };
  for (let i = 0; i < pos.length; i += 9) {
    const a = idx(pos[i], pos[i + 1], pos[i + 2]),
      b = idx(pos[i + 3], pos[i + 4], pos[i + 5]),
      c = idx(pos[i + 6], pos[i + 7], pos[i + 8]);
    if (a === b || b === c || a === c) continue; // trójkąt o zerowej powierzchni (np. biegun kuli)
    tris.push(a, b, c);
  }
  return { verts: new Float32Array(verts), tris: new Uint32Array(tris) };
}

function positionsOf(g) {
  const p = g.index ? g.toNonIndexed().getAttribute('position') : g.getAttribute('position');
  return p.array;
}

export function toManifold(g) {
  if (!M) throw new Error('Manifold not ready');
  const { verts, tris } = indexed(positionsOf(g));
  const mesh = new M.Mesh({ numProp: 3, vertProperties: verts, triVerts: tris });
  mesh.merge();
  const m = new M.Manifold(mesh);
  const st = m.status();
  if (st !== 'NoError') {
    m.delete();
    throw new Error('Siatka nie jest zamknięta (' + st + ')');
  }
  return m;
}

export function fromManifold(m) {
  const mesh = m.getMesh();
  const vp = mesh.vertProperties,
    tv = mesh.triVerts,
    np = mesh.numProp;
  const out = new Float32Array(tv.length * 3);
  let n = 0;
  for (let i = 0; i < tv.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = tv[i + k] * np;
      out[n + k * 3] = vp[v];
      out[n + k * 3 + 1] = vp[v + 1];
      out[n + k * 3 + 2] = vp[v + 2];
    }
    // Dwa różne wierzchołki Manifold mogą mieć identyczne współrzędne po zapisie jako float32.
    // Slicer scala wierzchołki po położeniu, więc taki trójkąt byłby zdegenerowany — pomijamy go
    // (jego dwie pozostałe krawędzie znoszą się nawzajem, siatka zostaje szczelna).
    const eq = (a, b) =>
      out[n + a] === out[n + b] && out[n + a + 1] === out[n + b + 1] && out[n + a + 2] === out[n + b + 2];
    if (eq(0, 3) || eq(3, 6) || eq(0, 6)) continue;
    n += 9;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out.slice(0, n), 3));
  g.computeVertexNormals();
  return g;
}

// Wykonuje operację na kopiach Manifold i zawsze zwalnia pamięć WASM
function run(geoms, fn) {
  const ms = [];
  try {
    for (const g of geoms) ms.push(toManifold(g));
    const r = fn(ms);
    const g = fromManifold(r);
    if (!ms.includes(r)) r.delete();
    return g;
  } finally {
    ms.forEach(m => m.delete());
  }
}

// Zgrzewa wierzchołki bliższe niż tol (we wszystkich geometriach naraz). Stykające się części (np. po
// podziale) mają wspólne powierzchnie, których wierzchołki po zapisie jako float32 różnią się o ułamki
// mikrometra — bez zgrzania ich suma miałaby mikroskopijne szczeliny i nieszczelne krawędzie.
function weld(geoms, tol) {
  const cells = new Map();
  const key = (i, j, k) => i + ',' + j + ',' + k;
  return geoms.map(g => {
    const src = positionsOf(g);
    const out = new Float32Array(src.length);
    for (let n = 0; n < src.length; n += 3) {
      const x = src[n],
        y = src[n + 1],
        z = src[n + 2];
      const ci = Math.floor(x / tol),
        cj = Math.floor(y / tol),
        ck = Math.floor(z / tol);
      let rep = null;
      for (let a = -1; a <= 1 && !rep; a++)
        for (let b = -1; b <= 1 && !rep; b++)
          for (let c = -1; c <= 1 && !rep; c++) {
            const list = cells.get(key(ci + a, cj + b, ck + c));
            if (list)
              for (const p of list)
                if (Math.abs(p[0] - x) <= tol && Math.abs(p[1] - y) <= tol && Math.abs(p[2] - z) <= tol) {
                  rep = p;
                  break;
                }
          }
      if (!rep) {
        rep = [x, y, z];
        const k = key(ci, cj, ck);
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(rep);
      }
      out[n] = rep[0];
      out[n + 1] = rep[1];
      out[n + 2] = rep[2];
    }
    const w = new THREE.BufferGeometry();
    w.setAttribute('position', new THREE.BufferAttribute(out, 3));
    return w;
  });
}
// Suma (grupowanie): ze zgrzaniem wierzchołków, a gdy to zawiedzie — bez niego
export function union(list) {
  const op = ms => (ms.length === 1 ? ms[0] : M.Manifold.union(ms));
  if (list.length > 1)
    try {
      return run(weld(list, 1e-4), op);
    } catch {
      /* zgrzanie uszkodziło którąś bryłę — liczymy na oryginalnych */
    }
  return run(list, op);
}
// Suma do eksportu: najpierw zgrzanie wierzchołków, potem suma i uproszczenie mikroskopijnych ścianek
export const unionExport = (list, tol = 1e-3) =>
  run(list.length > 1 ? weld(list, tol) : list, ms => {
    const u = ms.length === 1 ? ms[0] : M.Manifold.union(ms);
    const r = u.simplify(tol);
    if (!ms.includes(u)) u.delete();
    return r;
  });
export function subtract(a, list) {
  return run([a, ...list], ([base, ...cut]) => {
    if (!cut.length) return base;
    const tool = cut.length === 1 ? cut[0] : M.Manifold.union(cut);
    const r = base.subtract(tool);
    if (cut.length > 1) tool.delete();
    return r;
  });
}
export const intersect = (a, b) => run([a, b], ([x, y]) => x.intersect(y));

// Czyści pojedynczą bryłę (np. przed eksportem). Zwraca null, gdy siatki nie da się domknąć.
export function clean(g) {
  try {
    return run([g], ([m]) => m);
  } catch {
    return null;
  }
}

// Rozdziela bryłę na osobne, niestykające się części (np. po przecięciu). Zwraca listę geometrii.
export function decompose(g) {
  const m = toManifold(g);
  try {
    const parts = m.decompose();
    const out = [];
    for (const p of parts) {
      if (p.volume() > 1e-6) out.push(fromManifold(p));
      p.delete();
    }
    return out;
  } finally {
    m.delete();
  }
}
