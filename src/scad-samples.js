// Przykładowe modele OpenSCAD do okna „Model OpenSCAD”. Opisy parametrów w dwóch językach: L(pl, en).
export const SCAD_SAMPLES = [
  {
    id: 'box',
    name: ['Pudełko z pokrywką', 'Box with a lid'],
    code: L => `/* [${L('Wymiary', 'Size')}] */
// ${L('Szerokość w środku (mm)', 'Inner width (mm)')}
width = 50; // [10:1:150]
// ${L('Głębokość w środku (mm)', 'Inner depth (mm)')}
depth = 35; // [10:1:150]
// ${L('Wysokość w środku (mm)', 'Inner height (mm)')}
height = 20; // [5:1:100]

/* [${L('Ścianki', 'Walls')}] */
// ${L('Grubość ścianki (mm)', 'Wall thickness (mm)')}
wall = 2; // [1:0.2:5]
// ${L('Zaokrąglenie narożników (mm)', 'Corner radius (mm)')}
radius = 4; // [1:0.5:10]

/* [${L('Pokrywka', 'Lid')}] */
// ${L('Dodaj pokrywkę', 'Add a lid')}
lid = true;
// ${L('Luz pokrywki (mm)', 'Lid clearance (mm)')}
gap = 0.2; // [0:0.05:0.6]

/* [Hidden] */
$fn = 48;

module rounded(w, d, h, r) {
  linear_extrude(h) offset(r = r) square([w - 2 * r, d - 2 * r], center = true);
}

difference() {
  rounded(width + 2 * wall, depth + 2 * wall, height + wall, radius + wall);
  translate([0, 0, wall]) rounded(width, depth, height + 1, radius);
}

if (lid) translate([width + 2 * wall + 8, 0, 0]) {
  rounded(width + 2 * wall, depth + 2 * wall, wall, radius + wall);
  rounded(width - 2 * gap, depth - 2 * gap, wall + 3, radius);
}
`,
  },
  {
    id: 'tag',
    name: ['Brelok z imieniem', 'Name tag'],
    code: L => `// ${L('Napis', 'Text')}
label = "Cappy"; // 16
// ${L('Wielkość liter (mm)', 'Letter size (mm)')}
size = 10; // [6:0.5:25]
// ${L('Grubość płytki (mm)', 'Plate thickness (mm)')}
base = 2; // [1:0.2:5]
// ${L('Wysokość liter (mm)', 'Letter height (mm)')}
raised = 1.2; // [0.4:0.2:4]
// ${L('Margines (mm)', 'Margin (mm)')}
margin = 4; // [2:0.5:10]
// ${L('Średnica otworu (mm)', 'Hole diameter (mm)')}
hole = 4; // [2:0.5:8]

/* [Hidden] */
$fn = 40;
module word() { text(label, size = size, valign = "center"); }

difference() {
  linear_extrude(base) hull() {
    offset(r = margin) word();
    translate([-hole - margin, 0]) circle(d = hole + 2 * margin);
  }
  translate([-hole - margin, 0, -1]) cylinder(d = hole, h = base + 2);
}
translate([0, 0, base - 0.01]) linear_extrude(raised) word();
`,
  },
  {
    id: 'gear',
    name: ['Koło zębate', 'Gear'],
    code: L => `// ${L('Liczba zębów', 'Number of teeth')}
teeth = 18; // [8:1:60]
// ${L('Średnica (mm)', 'Diameter (mm)')}
diameter = 40; // [15:1:150]
// ${L('Grubość (mm)', 'Thickness (mm)')}
thickness = 6; // [2:0.5:30]
// ${L('Otwór na oś', 'Axle hole')}
axle = "round"; // [round:${L('okrągły', 'round')}, hex:${L('sześciokątny', 'hexagonal')}, none:${L('brak', 'none')}]
// ${L('Średnica otworu (mm)', 'Hole diameter (mm)')}
bore = 6; // [2:0.1:20]
// ${L('Skręcenie zębów (°)', 'Tooth twist (°)')}
helix = 0; // [-45:5:45]

r = diameter / 2;
tooth = PI * r / teeth;

linear_extrude(thickness, twist = helix, slices = abs(helix) > 0 ? 20 : 1) difference() {
  union() {
    circle(r - tooth * 0.6, $fn = teeth * 4);
    for (i = [0 : teeth - 1]) rotate(i * 360 / teeth) polygon([
      [r - tooth, -tooth * 0.62], [r + tooth * 0.6, -tooth * 0.24],
      [r + tooth * 0.6, tooth * 0.24], [r - tooth, tooth * 0.62]
    ]);
  }
  if (axle == "round") circle(d = bore, $fn = 48);
  if (axle == "hex") circle(d = bore, $fn = 6);
}
`,
  },
  {
    id: 'vase',
    name: ['Skręcony wazon', 'Twisted vase'],
    code: L => `// ${L('Wysokość (mm)', 'Height (mm)')}
height = 80; // [20:5:200]
// ${L('Promień (mm)', 'Radius (mm)')}
radius = 25; // [10:1:60]
// ${L('Liczba fal', 'Number of waves')}
waves = 8; // [3:1:20]
// ${L('Głębokość fal (mm)', 'Wave depth (mm)')}
depth = 3; // [0:0.5:8]
// ${L('Skręcenie (°)', 'Twist (°)')}
twist = 90; // [-360:15:360]
// ${L('Rozszerzenie ku górze', 'Widening towards the top')}
flare = 1.3; // [0.5:0.05:2]
// ${L('Grubość ścianki (mm)', 'Wall thickness (mm)')}
wall = 2; // [0.8:0.2:5]

function wave(a, r) = (r + depth * sin(a * waves)) * [cos(a), sin(a)];
module outline(r) { polygon([for (a = [0 : 3 : 357]) wave(a, r)]); }
module body(r) { linear_extrude(height, twist = twist, scale = flare, slices = 40) outline(r); }

difference() {
  body(radius);
  difference() {
    body(radius - wall);
    translate([0, 0, -1]) cylinder(r = radius * 3, h = wall + 1);
  }
}
`,
  },
];
