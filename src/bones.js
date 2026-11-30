// Kości (szkielet) — bardzo uproszczona wersja „armature” z Blendera.
//
// Każda kość ma staw (h), koniec (t), rodzica (p, −1 = brak), zasięg (r) i obrót (rot, stopnie X/Y/Z wokół stawu).
// Położenia są zapisane jako ułamki wymiarów obiektu w pozie spoczynkowej (x, y: −0,5…0,5 względem środka,
// z: 0…1 od podstawy), zasięg — jako ułamek największego wymiaru. Dzięki temu kości skalują się z obiektem.
//
// Wierzchołki bliżej kości niż zasięg obracają się razem z nią w pełni, dalej (do 2× zasięgu) wpływ płynnie
// zanika, a poza zasięgiem wszystkich kości bryła zostaje na miejscu. Dzieci dziedziczą obrót rodzica.
import * as THREE from 'three';
import { sliceGeometry } from './deform.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const deg = THREE.MathUtils.degToRad;

// czy poza różni się od spoczynkowej (wtedy bryła jest przeliczana)
export const bonesPosed = bones =>
  Array.isArray(bones) && bones.some(b => (b.rot || []).some(a => Math.abs(a || 0) > 0.01));

// kość w milimetrach (układ obiektu: środek podstawy w 0) dla wymiarów spoczynkowych size [x, y, z]
export function boneMM(b, size) {
  const m = Math.max(size[0], size[1], size[2]);
  return {
    h: V3(b.h[0] * size[0], b.h[1] * size[1], b.h[2] * size[2]),
    t: V3(b.t[0] * size[0], b.t[1] * size[1], b.t[2] * size[2]),
    r: Math.max(0.05, b.r * m),
  };
}

// Macierze pozy: obrót wokół stawu, dzieci dziedziczą macierz rodzica
export function poseMatrices(bones, size) {
  const M = [];
  bones.forEach((b, i) => {
    const { h } = boneMM(b, size);
    const r = b.rot || [0, 0, 0];
    const R = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(deg(r[0]), deg(r[1]), deg(r[2]), 'XYZ'));
    const local = new THREE.Matrix4()
      .makeTranslation(h.x, h.y, h.z)
      .multiply(R)
      .multiply(new THREE.Matrix4().makeTranslation(-h.x, -h.y, -h.z));
    M[i] = b.p >= 0 && M[b.p] ? M[b.p].clone().multiply(local) : local;
  });
  return M;
}

function distToSegment(p, a, ab, abLen2) {
  const t = Math.min(1, Math.max(0, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y + (p.z - a.z) * ab.z) / abLen2));
  const dx = p.x - (a.x + ab.x * t),
    dy = p.y - (a.y + ab.y * t),
    dz = p.z - (a.z + ab.z * t);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
// pełny wpływ do r, potem płynny spadek do zera na 2r (jak „envelope” w Blenderze)
function falloff(d, r) {
  if (d <= r) return 1;
  const x = Math.min(1, (d - r) / r);
  return 1 - x * x * (3 - 2 * x);
}

// Wagi wierzchołków (pozycje nieindeksowane, mm). Wierzchołek należy najmocniej do najbliższej kości —
// u dalszych sąsiadów waga maleje, żeby staw zginał się czysto, a nie „rozmazywał”.
function computeWeights(pos, bones, size) {
  const nb = bones.length,
    n = pos.length / 3;
  const segs = bones.map(b => {
    const { h, t, r } = boneMM(b, size);
    const ab = t.clone().sub(h);
    return { h, ab, len2: Math.max(1e-9, ab.lengthSq()), r };
  });
  const W = new Float32Array(n * nb);
  const p = V3(),
    ds = new Float64Array(nb);
  for (let i = 0; i < n; i++) {
    p.fromArray(pos, i * 3);
    let dmin = Infinity;
    for (let k = 0; k < nb; k++) {
      ds[k] = distToSegment(p, segs[k].h, segs[k].ab, segs[k].len2);
      if (ds[k] < dmin) dmin = ds[k];
    }
    for (let k = 0; k < nb; k++) {
      let w = falloff(ds[k], segs[k].r);
      if (w > 0 && ds[k] > dmin + 1e-6) w *= falloff(ds[k] - dmin, segs[k].r * 0.5);
      W[i * nb + k] = w;
    }
  }
  return W;
}

// Zagęszczenie siatki (cięcie płaszczyznami w trzech osiach, bez szczelin), żeby proste bryły —
// np. sześcian z 12 trójkątami — miały gdzie się zgiąć
function densify(g, size, maxTris = 90000) {
  const range = (a, b, n) => Array.from({ length: n - 1 }, (_, i) => a + ((b - a) * (i + 1)) / n);
  const m = Math.max(size[0], size[1], size[2]);
  let k = 28;
  for (;;) {
    let out = g;
    const step = m / k;
    for (const ax of [0, 1, 2]) {
      const lo = ax === 2 ? 0 : -size[ax] / 2,
        hi = ax === 2 ? size[2] : size[ax] / 2;
      const n = Math.max(1, Math.round((hi - lo) / step));
      if (n > 1) out = sliceGeometry(out, ax, range(lo, hi, n));
    }
    if (out.getAttribute('position').count / 3 <= maxTris || k <= 6) return out;
    k = Math.floor(k * 0.7);
  }
}

// pamięć podręczna: zagęszczona bryła spoczynkowa i wagi (przesuwanie suwaka obrotu liczy tylko pozę)
const restCache = new Map(),
  weightCache = new Map();
const remember = (map, key, value, limit = 6) => {
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value);
  return value;
};

// g: bryła w pozie spoczynkowej (mm, środek podstawy w 0), size: wymiary spoczynkowe, restKey: identyfikator bryły
export function applyBones(g, size, bones, restKey = '') {
  const sizeKey = restKey + '|' + size.map(v => v.toFixed(3)).join(',');
  let rest = restCache.get(sizeKey);
  if (!rest)
    rest = remember(
      restCache,
      sizeKey,
      densify(g.index ? g.toNonIndexed() : g, size)
        .getAttribute('position')
        .array.slice(),
    );
  const wKey = sizeKey + '|' + JSON.stringify(bones.map(b => [b.h, b.t, b.r]));
  const W = weightCache.get(wKey) || remember(weightCache, wKey, computeWeights(rest, bones, size));
  const M = poseMatrices(bones, size);
  const nb = bones.length,
    n = rest.length / 3;
  const out = new Float32Array(rest.length);
  const p = V3(),
    q = V3(),
    acc = V3();
  for (let i = 0; i < n; i++) {
    p.fromArray(rest, i * 3);
    acc.set(0, 0, 0);
    let sum = 0;
    for (let k = 0; k < nb; k++) {
      const w = W[i * nb + k];
      if (w <= 0) continue;
      acc.addScaledVector(q.copy(p).applyMatrix4(M[k]), w);
      sum += w;
    }
    if (sum >= 1) acc.multiplyScalar(1 / sum);
    else acc.addScaledVector(p, 1 - sum); // na granicy zasięgu: płynne przejście do bryły nieruchomej
    acc.toArray(out, i * 3);
  }
  const res = new THREE.BufferGeometry();
  res.setAttribute('position', new THREE.BufferAttribute(out, 3));
  res.computeVertexNormals();
  return res;
}

// Pierwsza kość: wzdłuż najdłuższego wymiaru, od końca do połowy; zasięg obejmuje przekrój bryły
export function firstBone(size) {
  const ax = size[2] >= size[0] && size[2] >= size[1] ? 2 : size[0] >= size[1] ? 0 : 1;
  const h = [0, 0, 0],
    t = [0, 0, 0];
  if (ax === 2) t[2] = 0.5;
  else {
    h[ax] = -0.5;
    t[ax] = 0;
    h[2] = t[2] = 0.5;
  }
  const m = Math.max(...size);
  const cross = Math.max(...size.filter((_, i) => i !== ax));
  return { name: 'Kość 1', h, t, r: Math.min(1, (cross * 0.6) / m), p: -1, rot: [0, 0, 0] };
}
// Kolejna kość: dziecko przedłużające rodzica o jego długość (w granicach bryły)
export function childBone(parent, index, size) {
  const a = boneMM(parent, size);
  const dir = a.t.clone().sub(a.h);
  const end = a.t.clone().addScaledVector(dir, dir.length() > 1e-6 ? 1 : 0);
  const toFrac = v => [v.x / size[0], v.y / size[1], v.z / size[2]];
  const t = toFrac(end).map((v, i) => (i === 2 ? Math.min(1, Math.max(0, v)) : Math.min(0.5, Math.max(-0.5, v))));
  return { name: 'Kość ' + (index + 1), h: [...parent.t], t, r: parent.r, p: -1, rot: [0, 0, 0] };
}
// usuwa kość razem z jej dziećmi, przenumerowuje rodziców
export function removeBone(bones, idx) {
  const kill = new Set([idx]);
  for (let ch = true; ch; ) {
    ch = false;
    bones.forEach((b, i) => {
      if (!kill.has(i) && kill.has(b.p)) {
        kill.add(i);
        ch = true;
      }
    });
  }
  const re = {};
  let n = 0;
  bones.forEach((b, i) => {
    if (!kill.has(i)) re[i] = n++;
  });
  return bones.filter((b, i) => !kill.has(i)).map(b => ({ ...b, p: b.p >= 0 ? (re[b.p] ?? -1) : -1 }));
}
// odbicie lustrzane kości razem z bryłą (oś lokalna ai)
export function mirrorBones(bones, ai) {
  return bones.map(b => {
    const f = v => v.map((c, i) => (i !== ai ? c : ai === 2 ? 1 - c : -c));
    // obrót odbity w płaszczyźnie prostopadłej do osi ai: składowe wokół pozostałych osi zmieniają znak
    const rot = (b.rot || [0, 0, 0]).map((a, i) => (i === ai ? a : -a));
    return { ...b, h: f(b.h), t: f(b.t), rot };
  });
}
