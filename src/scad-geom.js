// Operacje geometryczne dla interpretera OpenSCAD (scad.js) — na silniku Manifold.
// Element: { dim: 2, obj: CrossSection } albo { dim: 3, obj: Manifold }; null = pusto.
// Liczby boków i położenie wierzchołków są takie jak w OpenSCAD, żeby wymiary wydruków się zgadzały.
import { sind, cosd } from './scad.js';

const MINKOWSKI_MAX = 400000; // ok. 10 s obliczeń

// M — moduł Manifold, glyphs(znak, rozmiar, segmenty) -> { polys, advance } | null (znak spoza czcionki)
export function createScadGeometry(M, glyphs) {
  const { Manifold, CrossSection, Mesh } = M;
  const owned = new Set(); // obiekty w pamięci WASM — zwalniane razem w dispose()
  const own = o => {
    owned.add(o);
    return o;
  };
  const d3 = m => {
    own(m);
    return m.isEmpty() ? null : { dim: 3, obj: m };
  };
  const d2 = c => {
    own(c);
    return c.isEmpty() ? null : { dim: 2, obj: c };
  };
  const wrap = (dim, o) => (dim === 3 ? d3(o) : d2(o));
  const kind = dim => (dim === 3 ? Manifold : CrossSection);

  // wielokąt kołowy wg OpenSCAD: pierwszy wierzchołek na osi X
  const ring = (r, n) => Array.from({ length: n }, (_, i) => [r * cosd((360 * i) / n), r * sind((360 * i) / n)]);

  function mesh(verts, tris) {
    const ms = new Mesh({
      numProp: 3,
      vertProperties: new Float32Array(verts.flat()),
      triVerts: new Uint32Array(tris.flat()),
    });
    ms.merge();
    let m;
    try {
      m = own(new Manifold(ms));
    } catch {
      return null; // powierzchnia nie jest zamknięta
    }
    return m.status() === 'NoError' && !m.isEmpty() ? m : null;
  }
  // bryła z pierścieni [promień, z] o n bokach; promień 0 = jeden punkt (czubek stożka)
  function loft(rings, n) {
    const verts = [],
      tris = [],
      idx = [];
    for (const [r, z] of rings) {
      const base = verts.length;
      if (r === 0) {
        verts.push([0, 0, z]);
        idx.push(() => base);
      } else {
        for (const [x, y] of ring(r, n)) verts.push([x, y, z]);
        idx.push(i => base + (i % n));
      }
    }
    for (let k = 0; k + 1 < rings.length; k++)
      for (let i = 0; i < n; i++) {
        const a = idx[k](i),
          b = idx[k](i + 1),
          c = idx[k + 1](i + 1),
          d = idx[k + 1](i);
        if (a !== b) tris.push([a, b, c]);
        if (c !== d) tris.push([a, c, d]);
      }
    const cap = (k, up) => {
      if (rings[k][0] === 0) return;
      for (let i = 1; i + 1 < n; i++)
        tris.push(up ? [idx[k](0), idx[k](i), idx[k](i + 1)] : [idx[k](0), idx[k](i + 1), idx[k](i)]);
    };
    cap(0, false);
    cap(rings.length - 1, true);
    const m = mesh(verts, tris);
    return m && { dim: 3, obj: m };
  }

  const same = items => {
    const list = items.filter(Boolean);
    return list.length ? list.filter(i => i.dim === list[0].dim) : [];
  };
  function union(items, warn) {
    const list = same(items);
    if (warn && list.length < items.filter(Boolean).length) warn();
    if (list.length < 2) return list[0] || null;
    return wrap(list[0].dim, kind(list[0].dim).union(list.map(i => i.obj)));
  }
  const bounds = it => {
    const b = it.dim === 3 ? it.obj.boundingBox() : it.obj.bounds();
    return it.dim === 3 ? b : { min: [...b.min, 0], max: [...b.max, 0] };
  };

  // macierz 3×4 (wiersze) -> element po przekształceniu
  function transform(it, m) {
    const det = (a, b, c) =>
      a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    if (it.dim === 3) {
      if (Math.abs(det(m[0], m[1], m[2])) < 1e-12) return null;
      const t = [];
      for (let c = 0; c < 4; c++) t.push(m[0][c], m[1][c], m[2][c], c === 3 ? 1 : 0);
      return d3(it.obj.transform(t));
    }
    if (Math.abs(m[0][0] * m[1][1] - m[0][1] * m[1][0]) < 1e-12) return null;
    return d2(it.obj.transform([m[0][0], m[1][0], 0, m[0][1], m[1][1], 0, m[0][3], m[1][3], 1]));
  }
  const scaling = v => [
    [v[0], 0, 0, 0],
    [0, v[1], 0, 0],
    [0, 0, v[2], 0],
  ];
  const axisRotation = (a, v) => {
    const l = Math.hypot(...v);
    if (!l) return axisRotation(0, [0, 0, 1]);
    const [x, y, z] = v.map(q => q / l),
      c = cosd(a),
      s = sind(a),
      t = 1 - c;
    return [
      [t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0],
      [t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0],
      [t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0],
    ];
  };

  // trójkąty ściany wielościanu (także niewypukłej), w kolejności wierzchołków ściany
  function faceTris(pts, face) {
    const f = face.filter((v, i) => v !== face[(i + 1) % face.length]);
    if (f.length < 3) return [];
    if (f.length === 3) return [f];
    const n = [0, 0, 0];
    f.forEach((v, i) => {
      const a = pts[v],
        b = pts[f[(i + 1) % f.length]];
      n[0] += (a[1] - b[1]) * (a[2] + b[2]);
      n[1] += (a[2] - b[2]) * (a[0] + b[0]);
      n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    });
    const k = [0, 1, 2].reduce((m, i) => (Math.abs(n[i]) > Math.abs(n[m]) ? i : m), 0);
    let [u, v] = [(k + 1) % 3, (k + 2) % 3];
    if (n[k] < 0) [u, v] = [v, u]; // rzut w lewo skręcony
    try {
      const t = M.triangulate([f.map(i => [pts[i][u], pts[i][v]])]);
      if (t.length === f.length - 2) return t.map(q => [...q].map(i => f[i]));
    } catch {
      /* ściana zdegenerowana — prosty wachlarz */
    }
    return f.slice(1, -1).map((_, i) => [f[0], f[i + 1], f[i + 2]]);
  }

  // wyciągnięcie ze skręceniem lub nierówną skalą: ściany dzielone krótszą przekątną, jak w OpenSCAD
  function twisted(cs, h, n, twist, scale, center, maxEdge) {
    // długie krawędzie dzielimy, bo skręcona ściana nie jest płaska
    const polys = cs.toPolygons().map(p =>
        p.flatMap((a, i) => {
          const b = p[(i + 1) % p.length];
          const k = Math.min(200, Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxEdge)));
          return Array.from({ length: k }, (_, q) => [a[0] + ((b[0] - a[0]) * q) / k, a[1] + ((b[1] - a[1]) * q) / k]);
        }),
      ),
      flat = polys.flat(),
      N = flat.length;
    const verts = [],
      tris = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n,
        c = cosd(-twist * t),
        s = sind(-twist * t),
        sx = 1 + (scale[0] - 1) * t,
        sy = 1 + (scale[1] - 1) * t,
        z = h * t - (center ? h / 2 : 0);
      for (const [x, y] of flat) verts.push([c * x * sx - s * y * sy, s * x * sx + c * y * sy, z]);
    }
    const dist = (i, j) => Math.hypot(...verts[i].map((v, q) => v - verts[j][q]));
    for (let k = 0; k < n; k++) {
      let base = k * N;
      for (const p of polys) {
        for (let i = 0; i < p.length; i++) {
          const a = base + i,
            b = base + ((i + 1) % p.length);
          if (dist(a, b + N) <= dist(b, a + N)) tris.push([a, b, b + N], [a, b + N, a + N]);
          else tris.push([a, b, a + N], [b, b + N, a + N]);
        }
        base += p.length;
      }
    }
    for (const t of M.triangulate(polys)) {
      const [a, b, c] = t;
      tris.push([a, c, b], [a + n * N, b + n * N, c + n * N]);
    }
    return mesh(verts, tris);
  }

  const isConvex = it => {
    const h = own(it.obj.hull());
    const size = o => (it.dim === 3 ? o.volume() : o.area());
    return Math.abs(size(h) - size(it.obj)) <= 1e-6 * size(h);
  };
  // suma Minkowskiego 2D: suma otoczek wypukłych (część wypukła A ⊕ część wypukła B)
  const convexParts2 = it => {
    if (isConvex(it)) return it.obj.toPolygons();
    const polys = it.obj.toPolygons(),
      flat = polys.flat();
    return M.triangulate(polys).map(t => [...t].map(i => flat[i]));
  };

  return {
    dispose() {
      for (const o of owned)
        try {
          o.delete();
        } catch {
          /* już zwolniony */
        }
      owned.clear();
    },
    keep: o => owned.delete(o),
    fragments(r, fn, fs, fa) {
      if (!(r > 1e-9)) return 3;
      if (fn > 0) return Math.min(2000, Math.max(3, Math.floor(fn)));
      const n = Math.min(360 / Math.max(0.01, fa), (r * 2 * Math.PI) / Math.max(0.01, fs));
      return Math.min(2000, Math.ceil(Math.max(n, 5)));
    },
    cube(s, center) {
      if (s.some(v => !(v > 0))) return null;
      return d3(Manifold.cube(s, center));
    },
    sphere(r, n) {
      const k = Math.floor((n + 1) / 2);
      // pierścienie od dołu; jak w OpenSCAD kula nie ma biegunów, tylko płaskie denka
      return loft(
        Array.from({ length: k }, (_, i) => {
          const phi = (180 * (k - 1 - i + 0.5)) / k;
          return [r * sind(phi), r * cosd(phi)];
        }),
        n,
      );
    },
    cylinder(h, r1, r2, n, center) {
      const z = center ? -h / 2 : 0;
      return loft(
        [
          [r1, z],
          [r2, z + h],
        ],
        n,
      );
    },
    polyhedron(pts, faces) {
      const tris = faces.flatMap(f => faceTris(pts, f));
      let vol = 0;
      for (const t of tris) {
        const [a, b, c] = t.map(i => pts[i]);
        vol +=
          a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
      }
      // OpenSCAD: ściany zgodnie z ruchem wskazówek zegara, Manifold: przeciwnie
      const m = mesh(pts, vol < 0 ? tris.map(([a, b, c]) => [a, c, b]) : tris);
      return m && { dim: 3, obj: m };
    },
    square(s, center) {
      if (s.some(v => !(v > 0))) return null;
      return d2(CrossSection.square(s, center));
    },
    circle: (r, n) => d2(new CrossSection([ring(r, n)], 'Positive')),
    polygon(paths) {
      const list = paths.filter(q => q.length >= 3);
      return list.length ? d2(new CrossSection(list, 'EvenOdd')) : null;
    },
    text(str, { size, halign, valign, spacing, segments }) {
      // rozmiar w OpenSCAD to przybliżona wysokość wielkich liter: 72/100 rozmiaru czcionki
      const em = size / 0.72;
      const parts = [];
      let x = 0,
        missing = '';
      for (const ch of str) {
        const g = glyphs(ch, em, segments);
        if (!g) {
          if (!missing.includes(ch)) missing += ch;
          continue;
        }
        if (g.polys.length) {
          const c = own(new CrossSection(g.polys, 'EvenOdd'));
          parts.push({ dim: 2, obj: own(c.translate([x, 0])) });
        }
        x += g.advance * spacing;
      }
      let it = union(parts);
      if (it) {
        const b = bounds(it);
        const dx = halign === 'center' ? -x / 2 : halign === 'right' ? -x : 0;
        const dy =
          valign === 'center'
            ? -(b.min[1] + b.max[1]) / 2
            : valign === 'top'
              ? -b.max[1]
              : valign === 'bottom'
                ? -b.min[1]
                : 0;
        if (dx || dy) it = d2(it.obj.translate([dx, dy]));
      }
      return { item: it, missing };
    },
    translation: t => [
      [1, 0, 0, t[0]],
      [0, 1, 0, t[1]],
      [0, 0, 1, t[2]],
    ],
    rotation(a) {
      const [sx, sy, sz] = a.map(sind),
        [cx, cy, cz] = a.map(cosd);
      return [
        [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, 0],
        [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, 0],
        [-sy, cy * sx, cy * cx, 0],
      ];
    },
    axisRotation,
    scaling,
    mirroring(v) {
      const l = Math.hypot(...v) || 1;
      const n = v.map(q => q / l);
      return [0, 1, 2].map(i => [...[0, 1, 2].map(j => (i === j ? 1 : 0) - 2 * n[i] * n[j]), 0]);
    },
    transform,
    resize(it, size, auto) {
      const b = bounds(it);
      const cur = [0, 1, 2].map(i => b.max[i] - b.min[i]);
      const f = cur.map((c, i) => (size[i] > 0 && c > 0 ? size[i] / c : 0));
      const ref = Math.max(...f) || 1;
      return transform(it, scaling(f.map((k, i) => k || (auto[i] ? ref : 1))));
    },
    union,
    difference(a, rest) {
      const list = rest.filter(i => i.dim === a.dim);
      return list.length ? wrap(a.dim, kind(a.dim).difference([a.obj, ...list.map(i => i.obj)])) : a;
    },
    intersection(items) {
      if (!items.length || items.some(i => !i)) return null;
      const list = same(items);
      if (list.length === 1) return list[0];
      return wrap(list[0].dim, kind(list[0].dim).intersection(list.map(i => i.obj)));
    },
    hull(items) {
      const list = same(items);
      if (!list.length) return null;
      return wrap(list[0].dim, kind(list[0].dim).hull(list.map(i => i.obj)));
    },
    minkowski(items) {
      const list = same(items);
      if (!list.length) return null;
      return list.slice(1).reduce((a, b) => {
        if (!a) return b;
        // bryły niewypukłe: koszt rośnie z iloczynem liczby trójkątów, a tego obliczenia nie da się przerwać
        if (a.dim === 3 && a.obj.numTri() * b.obj.numTri() > MINKOWSKI_MAX && !(isConvex(a) && isConvex(b)))
          throw new RangeError('minkowski');
        if (a.dim === 3) return d3(a.obj.minkowskiSum(b.obj));
        const pa = convexParts2(a),
          pb = convexParts2(b);
        const sums = [];
        for (const p of pa)
          for (const q of pb)
            sums.push(own(CrossSection.hull([[p.flatMap(u => q.map(v => [u[0] + v[0], u[1] + v[1]]))]])));
        return d2(CrossSection.union(sums));
      }, list[0]);
    },
    linearExtrude(it, { h, v, center, twist, slices, scale, frag, autoSlices }) {
      const b = it.obj.bounds();
      const r = Math.max(Math.hypot(...b.min), Math.hypot(...b.max));
      const uneven = scale[0] !== scale[1];
      let n = slices > 0 ? Math.floor(slices) : twist ? autoSlices(r, h, twist) : uneven ? 10 : 1;
      n = Math.min(n, 2000);
      const plain = !twist && !uneven;
      const m =
        (!plain &&
          scale[0] > 0 &&
          scale[1] > 0 &&
          twisted(it.obj, h, n, twist, scale, center, (2 * Math.PI * r) / frag(r))) ||
        it.obj.extrude(h, n - 1, -twist, scale, center);
      if (!v || v[2] === 0 || (v[0] === 0 && v[1] === 0)) return d3(m);
      // wyciąganie wzdłuż wektora v: pochylenie bryły, długość h wzdłuż v
      const l = Math.hypot(...v);
      return transform(d3(m), [
        [1, 0, v[0] / l, 0],
        [0, 1, v[1] / l, 0],
        [0, 0, v[2] / l, 0],
      ]);
    },
    // false = kształt leży po obu stronach osi
    rotateExtrude(it, angle, start, frag) {
      const b = it.obj.bounds();
      const eps = 1e-6;
      if (b.min[0] < -eps && b.max[0] > eps) return false;
      if (!angle) return null;
      let c = it.obj,
        from = start;
      if (b.min[0] < -eps) {
        c = own(c.mirror([1, 0])); // lewa strona osi = ten sam profil obrócony o 180°
        from += 180;
      }
      const full = Math.abs(angle) >= 360;
      const a = full ? 360 : Math.abs(angle);
      const n = frag(Math.max(Math.abs(b.min[0]), Math.abs(b.max[0])));
      let m = own(c.revolve(Math.max(3, Math.ceil((n * a) / 360)), a));
      if (!full && angle < 0) from += angle;
      if (from) m = own(m.rotate([0, 0, from]));
      return m.isEmpty() ? null : { dim: 3, obj: m };
    },
    offset(it, d, mode, n) {
      if (!d) return it;
      if (mode === 'round') return d2(it.obj.offset(d, 'Round', 2, Math.max(4, n)));
      return d2(it.obj.offset(d, mode === 'chamfer' ? 'Square' : 'Miter', mode === 'chamfer' ? 2 : 1e6, 0));
    },
    projection: (it, cut) => d2(cut ? it.obj.slice(0) : it.obj.project()),
  };
}
