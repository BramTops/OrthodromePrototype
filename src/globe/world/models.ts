// Low-poly planes and airports, built from basic shapes. About 1 unit wide, y up; planes point to +z, airports face south (+z).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const TAXIWAY = '#818889';
const WHITE = '#f4f5f2', METAL = '#c9d0d6', DARK = '#39434d', GLASS = '#2b4a66', TARMAC = '#4b5158', APRON = '#a3a7a6', ROOF = '#d9dcdb', PAINT = '#f7f7f0';
const EARTH = '#a5794f', PIT = '#76533a', GRAVEL = '#b9ab92', CONCRETE = '#bfc0ba', STEEL = '#b5583a', MACHINE = '#f2b01e';

/** Collects coloured parts. `status` parts take the airport's status colour; `spin` parts turn around the z axis at that centre. */
class Kit {
  private parts: THREE.BufferGeometry[] = [];
  /** `phase`: how far construction is: 0 = breaking ground, 1 = steel frames, 2 = almost finished, 3 = open. */
  constructor(readonly phase = 3) {}
  add(g: THREE.BufferGeometry, color: string, o: { status?: boolean; spin?: [number, number] } = {}) {
    const p = g.index ? g.toNonIndexed() : g, n = p.getAttribute('position').count, c = new THREE.Color(color);
    p.deleteAttribute('uv');
    p.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    p.setAttribute('part', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [o.spin?.[0] ?? 0, o.spin?.[1] ?? 0, o.status ? 1 : o.spin ? 2 : 0]).flat(), 3));
    this.parts.push(p);
    return this;
  }
  /** Box standing on height y. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: string, o = {}) {
    return this.add(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), color, o);
  }
  /** Round body along z through [z, radius, y] stations; the first and last close it. */
  body(stations: [number, number, number][], color: string, at: [number, number] = [0, 0], sides = 12) {
    const pos: number[] = [], idx: number[] = [], n = sides + 1;
    for (const [z, r, y] of stations) for (let i = 0; i < n; i++) {
      const a = (i / sides) * Math.PI * 2;
      pos.push(at[0] + Math.cos(a) * r, at[1] + y + Math.sin(a) * r, z);
    }
    for (let s = 0; s < stations.length - 1; s++) for (let i = 0; i < sides; i++) {
      const a = s * n + i, b = a + 1, c = a + n, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    return this.add(g, color);
  }
  /** Flat slab with an outline in x, z (wings, tailplanes), rising by `up` per unit of |x|. */
  slab(outline: [number, number][], y: number, thick: number, color: string, up = 0) {
    for (const side of [1, -1]) {
      const pts = outline.map(([x, z]) => new THREE.Vector2(x * side, z));
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(side > 0 ? pts : pts.reverse()), { depth: thick, bevelEnabled: false }).rotateX(Math.PI / 2).translate(0, y + thick / 2, 0);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + Math.abs(p.getX(i)) * up);
      this.add(g, color);
    }
    return this;
  }
  /** Upright fin with an outline in z, y. */
  fin(outline: [number, number][], x: number, thick: number, color: string) {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(-z, y))), { depth: thick, bevelEnabled: false });
    return this.add(g.rotateY(Math.PI / 2).translate(x - thick / 2, 0, 0), color);
  }
  propeller(x: number, y: number, z: number, r: number) {
    for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3])
      this.add(new THREE.BoxGeometry(r * 2, r * 0.17, 0.006).rotateZ(a).translate(x, y, z), DARK, { spin: [x, y] });
    return this.add(new THREE.ConeGeometry(r * 0.2, r * 0.4, 8).rotateX(Math.PI / 2).translate(x, y, z + r * 0.15), METAL);
  }
  build() { const g = mergeGeometries(this.parts); for (const p of this.parts) p.dispose(); return g; }
}

export interface PlaneModel { shape: THREE.BufferGeometry; shadow: THREE.BufferGeometry; px: number } // px: wingspan on screen

/** Ground shadow from the right half of the silhouette, nose to tail. */
function shadow(half: [number, number][]): THREE.BufferGeometry {
  const pts = [...half, ...half.slice().reverse().map(([x, z]) => [-x, z] as [number, number])].map(([x, z]) => new THREE.Vector2(x, z));
  return new THREE.ShapeGeometry(new THREE.Shape(pts)).rotateX(Math.PI / 2);
}

function propliner(o: { len: number; r: number; accent: string; engines: number[]; tails: number; nose: number; body: string }): THREE.BufferGeometry {
  const { len, r, accent } = o, k = new Kit(), f = len * 0.46, b = -len * 0.54;
  k.body([[f, 0.004, -r * 0.25], [f - 0.02, r * 0.5, -r * 0.2], [f - 0.07, r * o.nose, -r * 0.08], [f - 0.15, r, 0], [0, r, 0], [b + len * 0.3, r * 0.86, r * 0.08], [b + 0.04, r * 0.3, r * 0.42], [b, 0.004, r * 0.5]], o.body);
  k.body([[f - 0.1, r * 0.72, r * 0.36], [b + len * 0.33, r * 0.7, r * 0.33], [b + len * 0.2, r * 0.3, r * 0.5]], WHITE); // painted top
  for (const s of [1, -1]) k.box(0.006, r * 0.3, len * 0.62, s * r * 0.99, r * 0.02, -0.02, accent); // window stripe
  k.box(r * 1.15, r * 0.34, 0.035, 0, r * 0.5, f - 0.1, GLASS); // cockpit
  k.slab([[0, 0.12], [0.2, 0.1], [0.485, 0.03], [0.5, 0], [0.485, -0.03], [0.2, -0.07], [0, -0.09]], -r * 0.55, 0.02, METAL, 0.09);
  k.slab([[0, b + 0.13], [0.17, b + 0.08], [0.18, b + 0.045], [0.16, b + 0.02], [0, b + 0.015]], r * 0.45, 0.012, METAL);
  for (const x of o.engines) for (const s of [1, -1]) {
    const y = -r * 0.5 + x * 0.09, z = 0.17 - x * 0.12;
    k.body([[z, 0.012, 0], [z - 0.005, 0.03, 0], [z - 0.09, 0.034, 0], [z - 0.2, 0.012, 0]], accent, [s * x, y], 10).propeller(s * x, y, z + 0.008, 0.075);
  }
  const fin: [number, number][] = [[b + 0.16, r * 0.5], [b + 0.07, r * 0.5 + 0.13], [b + 0.02, r * 0.5 + 0.135], [b, r * 0.5]];
  if (o.tails === 1) k.fin(fin, 0, 0.014, accent);
  else for (const x of [-0.165, 0, 0.165]) k.fin(fin.map(([z, y]) => [z, r * 0.5 + (y - r * 0.5) * 0.8 - (x ? 0.03 : 0)]), x, 0.013, accent);
  return k.build();
}

function jetliner(): THREE.BufferGeometry {
  const k = new Kit(), r = 0.05, accent = '#d8482f';
  k.body([[0.52, 0.004, -0.012], [0.5, 0.022, -0.01], [0.45, 0.042, -0.004], [0.38, r, 0], [-0.2, r, 0], [-0.38, 0.034, 0.012], [-0.52, 0.006, 0.028]], WHITE);
  k.body([[0.4, 0.044, -0.011], [-0.2, 0.044, -0.011], [-0.36, 0.026, 0.004]], METAL); // bare belly
  for (const s of [1, -1]) k.box(0.005, 0.016, 0.66, s * r * 0.98, 0.002, 0.06, accent);
  k.box(0.056, 0.016, 0.03, 0, 0.02, 0.435, GLASS);
  k.slab([[0, 0.17], [0.05, 0.14], [0.5, -0.2], [0.5, -0.245], [0.2, -0.1], [0, -0.09]], -0.026, 0.016, METAL, 0.1);
  k.slab([[0, -0.36], [0.18, -0.5], [0.18, -0.535], [0, -0.48]], 0.024, 0.01, METAL, 0.08);
  k.fin([[-0.33, 0.035], [-0.46, 0.2], [-0.53, 0.2], [-0.49, 0.03]], 0, 0.013, accent);
  for (const [x, z] of [[0.18, 0.1], [0.33, -0.01]]) for (const s of [1, -1]) {
    k.body([[z, 0.016, 0], [z - 0.01, 0.022, 0], [z - 0.08, 0.022, 0], [z - 0.12, 0.011, 0]], METAL, [s * x, -0.045 + x * 0.1], 10);
    k.add(new THREE.CircleGeometry(0.017, 10).translate(s * x, -0.045 + x * 0.1, z + 0.001), DARK);
    k.box(0.008, 0.025, 0.07, s * x, -0.04 + x * 0.1, z - 0.06, METAL);
  }
  return k.build();
}

const propShadow = (len: number, r: number) => {
  const f = len * 0.46, b = -len * 0.54;
  return shadow([[0, f], [r, f - 0.12], [r, 0.12], [0.485, 0.03], [0.5, 0], [0.485, -0.03], [r, -0.08], [r * 0.6, b + 0.12], [0.17, b + 0.08], [0.17, b + 0.02], [0, b]]);
};

/** One model per aircraft type in balance.ts: 1950s twin, bigger twin, four-engined long-hauler with three tails, first jet. */
export const planeModels = (): Record<string, PlaneModel> => ({
  sparrow: { px: 40, shadow: propShadow(0.68, 0.062), shape: propliner({ len: 0.68, r: 0.062, accent: '#c8553d', engines: [0.17], tails: 1, nose: 0.85, body: METAL }) },
  heron: { px: 45, shadow: propShadow(0.82, 0.06), shape: propliner({ len: 0.82, r: 0.06, accent: '#2f7fb5', engines: [0.17], tails: 1, nose: 0.72, body: METAL }) },
  albatross: { px: 54, shadow: propShadow(0.96, 0.055), shape: propliner({ len: 0.96, r: 0.055, accent: '#d59a2b', engines: [0.15, 0.29], tails: 3, nose: 0.66, body: METAL }) },
  arrow: { px: 56, shadow: shadow([[0, 0.52], [0.05, 0.4], [0.05, 0.14], [0.5, -0.2], [0.5, -0.245], [0.2, -0.1], [0.05, -0.1], [0.03, -0.38], [0.18, -0.5], [0.18, -0.535], [0, -0.52]]), shape: jetliner() },
});

// Pavement and paint are flat, with small depth offsets so crossings stay legible.
function strip(k: Kit, x: number, z: number, length: number, width: number, angle: number, y: number, color: string) {
  k.add(new THREE.PlaneGeometry(length, width).rotateX(-Math.PI / 2).rotateY(angle).translate(x, y, z), color);
}

type Runway = [x: number, z: number, length: number, degrees?: number];
interface Layout { runways: Runway[]; area: [x: number, z: number, width: number, depth: number] }

function runway(k: Kit, [x, z, len, deg = 0]: Runway, layer: number, [ax, az]: Layout['area']) {
  const angle = THREE.MathUtils.degToRad(deg), c = Math.cos(angle), s = Math.sin(angle);
  const put = (along: number, across: number, length: number, width: number, y: number, color: string) =>
    strip(k, x + along * c + across * s, z - along * s + across * c, length, width, angle, y, color);

  if (k.phase < 2) { // graded strip, later paved from one end
    put(0, 0, len, 0.06, 0.001, k.phase ? GRAVEL : EARTH);
    if (k.phase) put(-len * 0.22, 0, len * 0.56, 0.048, 0.003 + layer * 0.002, TARMAC);
    else for (const t of [-0.36, -0.12, 0.12, 0.36]) put(t * len, 0, len * 0.12, 0.034, 0.003 + layer * 0.002, PIT);
    return;
  }

  // Parallel taxiway on the terminal side, with exits at both ends and a spur to the apron.
  const offset = (ax - x) * s + (az - z) * c, taxi = Math.sign(offset) * 0.065;
  const exit = len / 2 - 0.055, spur = THREE.MathUtils.clamp((ax - x) * c - (az - z) * s, -exit, exit);
  put(0, taxi, exit * 2 + 0.02, 0.02, 0, TAXIWAY);
  for (const t of [-exit, exit, 0]) put(t, taxi / 2, 0.02, Math.abs(taxi), 0, TAXIWAY);
  put(spur, (offset + taxi) / 2, 0.024, Math.abs(offset - taxi), 0, TAXIWAY);
  if (k.phase > 2) put(0, taxi, exit * 2, 0.003, 0.001, '#eab95f');

  const y = 0.003 + layer * 0.002;
  put(0, 0, len, 0.048, y, TARMAC);
  if (k.phase < 3) return; // paint comes last
  for (let i = -4; i <= 4; i++) put(i * len * 0.09, 0, len * 0.047, 0.0045, y + 0.001, PAINT);
  for (const side of [-1, 1]) {
    put(0, side * 0.021, len, 0.002, y + 0.001, PAINT);
    for (const stripe of [-3, -1, 1, 3]) put(side * (len / 2 - 0.024), stripe * 0.0045, 0.026, 0.005, y + 0.001, PAINT);
  }
}
/** Steel skeleton: posts, and a ring of beams per floor. */
function frame(k: Kit, x: number, z: number, w: number, d: number, h: number, floors: number, color = STEEL) {
  const t = 0.007, nx = Math.max(1, Math.round(w / 0.07)), nz = Math.max(1, Math.round(d / 0.07));
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++)
    if (i % nx === 0 || j % nz === 0) k.box(t, h, t, x + (i / nx - 0.5) * w, 0, z + (j / nz - 0.5) * d, color);
  for (let f = 1; f <= floors; f++) for (const s of [-0.5, 0.5]) {
    k.box(w + t, t, t, x, (h * f) / floors - t, z + s * d, color);
    k.box(t, t, d + t, x + s * w, (h * f) / floors - t, z, color);
  }
}
function crane(k: Kit, x: number, z: number, h: number, jib: number) { // the jib points along x, negative = to the left
  const s = Math.sign(jib);
  k.box(0.045, 0.012, 0.045, x, 0, z, CONCRETE).box(0.013, h, 0.013, x, 0, z, MACHINE).box(0.022, 0.022, 0.022, x, h - 0.012, z, WHITE);
  k.box(Math.abs(jib), 0.01, 0.01, x + jib / 2, h + 0.01, z, MACHINE).box(0.08, 0.01, 0.01, x - s * 0.04, h + 0.01, z, MACHINE);
  k.box(0.026, 0.026, 0.02, x - s * 0.07, h - 0.01, z, DARK).box(0.01, 0.035, 0.01, x, h + 0.02, z, MACHINE);
  k.box(0.003, h * 0.4, 0.003, x + jib * 0.75, h * 0.6, z, DARK).box(0.03, 0.012, 0.012, x + jib * 0.75, h * 0.6 - 0.012, z, STEEL);
}
function digger(k: Kit, x: number, z: number, side: number) { // `side`: the arm reaches to the right (1) or left (-1)
  for (const s of [-1, 1]) k.box(0.056, 0.014, 0.013, x, 0, z + s * 0.017, DARK);
  k.box(0.046, 0.022, 0.036, x, 0.014, z, MACHINE).box(0.02, 0.02, 0.018, x + side * 0.01, 0.036, z + 0.007, GLASS);
  k.add(new THREE.BoxGeometry(0.056, 0.009, 0.009).rotateZ(side * 0.7).translate(x + side * 0.042, 0.05, z - 0.008), MACHINE);
  k.add(new THREE.BoxGeometry(0.05, 0.008, 0.008).rotateZ(side * -1.1).translate(x + side * 0.073, 0.046, z - 0.008), MACHINE);
  k.box(0.02, 0.016, 0.02, x + side * 0.084, 0.012, z - 0.008, DARK);
}
const heap = (k: Kit, x: number, z: number, r: number, color = EARTH) => k.add(new THREE.ConeGeometry(r, r * 0.75, 7).translate(x, r * 0.375, z), color);
/** Machines, heaps and huts around the buildings of a construction site. */
function siteworks(k: Kit, [x, z, w, d]: Layout['area']) {
  const l = x - w / 2, r = x + w / 2, front = z + d / 2;
  const hut = (hx: number, color: string) => k.box(0.06, 0.024, 0.026, hx, 0, front - 0.025, color).box(0.062, 0.004, 0.028, hx, 0.024, front - 0.025, WHITE);
  if (k.phase === 0) {
    digger(k, x - w * 0.12, front - 0.075, -1); digger(k, x + w * 0.24, front - 0.06, 1);
    heap(k, l + w * 0.2, front - 0.065, 0.045); heap(k, l + w * 0.28, front - 0.04, 0.03); heap(k, r - 0.045, front - 0.06, 0.038);
    hut(x + w * 0.05, '#4f86a8');
  } else if (k.phase === 1) {
    crane(k, x + w * 0.2, z + d * 0.12, 0.27, -0.27);
    digger(k, l + w * 0.3, front - 0.045, 1); heap(k, l + 0.05, front - 0.05, 0.035, GRAVEL);
    hut(x + w * 0.05, '#4f86a8'); hut(x + w * 0.38, '#c8553d');
    for (let i = 0; i < 3; i++) k.box(0.07, 0.006, 0.008, x - w * 0.05, 0, front - 0.02 - i * 0.014, STEEL); // stacked beams
  } else {
    crane(k, x + w * 0.2, z + d * 0.12, 0.24, -0.2);
    hut(x + w * 0.38, '#4f86a8');
    for (let i = 0; i < 5; i++) k.box(0.022, 0.011, 0.006, l + 0.03 + i * 0.045, 0, front - 0.012, i % 2 ? WHITE : '#ed634c'); // barriers
  }
}
function tower(k: Kit, x: number, z: number, h: number) {
  if (k.phase === 0) { strip(k, x, z, 0.08, 0.08, 0, 0.004, PIT); return; }
  if (k.phase === 1) { k.add(new THREE.CylinderGeometry(0.02, 0.028, h * 0.7, 10).translate(x, h * 0.35, z), CONCRETE); frame(k, x, z, 0.07, 0.07, h * 0.85, 3, METAL); return; }
  if (k.phase === 2) frame(k, x, z, 0.07, 0.07, h * 0.95, 3, METAL); // scaffolding
  k.add(new THREE.CylinderGeometry(0.02, 0.028, h, 10).translate(x, h / 2, z), WHITE);
  k.add(new THREE.CylinderGeometry(0.052, 0.034, 0.045, 10).translate(x, h + 0.022, z), GLASS);
  k.add(new THREE.CylinderGeometry(0.045, 0.055, 0.014, 10).translate(x, h + 0.052, z), WHITE, { status: true });
  k.box(0.006, 0.05, 0.006, x, h + 0.055, z, DARK);
  k.box(0.012, 0.012, 0.012, x, h + 0.105, z, '#ed634c');
}
function hangar(k: Kit, x: number, z: number, w: number, d: number) { // half-round roof
  if (k.phase === 0) { strip(k, x, z, w, d, 0, 0.004, PIT); return; }
  if (k.phase === 1) { // bare ribs
    for (let i = 0; i < 4; i++) k.add(new THREE.TorusGeometry(w / 2 - 0.004, 0.004, 4, 10, Math.PI).translate(x, 0, z + (i / 3 - 0.5) * d), STEEL);
    k.box(0.007, 0.007, d, x, w / 2 - 0.007, z, STEEL);
    return;
  }
  k.add(new THREE.CylinderGeometry(w / 2, w / 2, d, 12, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x, 0, z), '#8fa3b0');
  k.box(w * 0.66, w * 0.3, 0.006, x, 0, z + d / 2, DARK);
}
function terminal(k: Kit, x: number, z: number, w: number, d: number, h: number) {
  if (k.phase === 0) { strip(k, x, z, w, d, 0, 0.004, PIT); return; }
  if (k.phase === 1) { k.box(w + 0.02, 0.006, d + 0.02, x, 0, z, CONCRETE); frame(k, x, z, w, d, h, 2); return; }
  if (k.phase === 2) { // walls up, half of the roof and the windows still missing
    k.box(w, h * 0.9, d, x, 0, z, CONCRETE).box(w * 0.5, h * 0.52, d + 0.004, x - w * 0.25, h * 0.24, z, GLASS);
    k.box(w * 0.55, 0.012, d + 0.025, x - w * 0.235, h, z, ROOF);
    frame(k, x, z, w, d, h + 0.006, 1);
    return;
  }
  k.box(w, h, d, x, 0, z, WHITE);
  k.box(w + 0.004, h * 0.52, d + 0.004, x, h * 0.24, z, GLASS);
  k.box(w + 0.02, 0.012, d + 0.025, x, h, z, ROOF);
}

/** Each family grows from one to four runways. Preserve the terminal site as new strips open. */
const LAYOUTS: Layout[][] = [
  [ // Staggered parallels on either side of the terminal, like LAX.
    { runways: [[0, 0.19, 0.94]], area: [-0.06, -0.07, 0.62, 0.26] },
    { runways: [[0, 0.27, 0.94], [-0.06, -0.26, 0.8]], area: [-0.04, 0, 0.67, 0.32] },
    { runways: [[0, 0.27, 0.94], [-0.06, -0.26, 0.8], [0.07, 0.39, 0.84]], area: [0, 0, 0.72, 0.33] },
    { runways: [[0, 0.27, 0.94], [-0.06, -0.26, 0.8], [0.07, 0.39, 0.84], [-0.1, -0.38, 0.72]], area: [0, 0, 0.76, 0.34] },
  ],
  [ // Intersecting pairs with the terminal in one quadrant, like SFO.
    { runways: [[0, -0.18, 0.92]], area: [-0.1, 0.08, 0.62, 0.26] },
    { runways: [[0, -0.2, 0.96], [0.23, -0.04, 0.83, 90]], area: [-0.14, 0.1, 0.53, 0.36] },
    { runways: [[0, -0.2, 0.96], [0.23, -0.04, 0.83, 90], [0.05, -0.32, 0.86]], area: [-0.15, 0.11, 0.56, 0.39] },
    { runways: [[0, -0.2, 0.96], [0.23, -0.04, 0.83, 90], [0.05, -0.32, 0.86], [0.35, -0.08, 0.76, 90]], area: [-0.16, 0.11, 0.58, 0.4] },
  ],
  [ // Mixed headings inspired by Schiphol, with a diagonal crosswind runway.
    { runways: [[0, 0.2, 0.93, 12]], area: [-0.09, -0.08, 0.62, 0.24] },
    { runways: [[0, 0.29, 0.93, 12], [-0.12, -0.29, 0.79, -15]], area: [-0.09, 0.03, 0.58, 0.28] },
    { runways: [[0, 0.31, 0.93, 12], [-0.12, -0.31, 0.79, -15], [0.32, -0.06, 0.8, 90]], area: [-0.1, 0.025, 0.61, 0.31] },
    { runways: [[0, 0.31, 0.93, 12], [-0.12, -0.31, 0.79, -15], [0.32, -0.06, 0.8, 90], [0.45, 0.04, 0.69, 90]], area: [-0.1, 0.025, 0.61, 0.31] },
  ],
];
const VARIANTS = LAYOUTS.length;
/** Index for airportGeometry and AIRPORT_PX; `variety` = any number that belongs to the airport, `phase` = 0..2 while under construction. */
export const airportModel = (gates: number, variety: number, phase?: number) => phase === undefined
  ? (Math.min(gates, MAX_GATES) - 1) * VARIANTS + (variety % VARIANTS)
  : OPEN_MODELS + ((Math.min(gates, SITE_GATES) - 1) * VARIANTS + (variety % VARIANTS)) * PHASES + phase;

/** Hall at the back with piers towards the front: half a pier per gate, so every extra gate shows. */
function buildings(k: Kit, [x, z, w, d]: Layout['area'], gates: number) {
  const back = z - d / 2, h = 0.045 + gates * 0.006;
  strip(k, x, z, w, d, 0, 0.002, [EARTH, GRAVEL, APRON, APRON][k.phase]);
  if (gates === 1) { // airfield
    hangar(k, x - w * 0.33, back + 0.1, 0.17, 0.15); terminal(k, x + w * 0.04, back + 0.08, 0.22, 0.09, 0.055); tower(k, x + w * 0.33, back + 0.08, 0.1);
    return;
  }
  const hall = Math.min(w - 0.23, 0.3 + gates * 0.045), depth = Math.min(0.14, d * 0.3), front = back + 0.05 + depth;
  const piers = Math.min(4, Math.ceil(gates / 2)), room = z + d / 2 - 0.03 - front;
  terminal(k, x, back + 0.05 + depth / 2, hall, depth, h);
  if (gates > 6) k.add(new THREE.CylinderGeometry(0.15, 0.15, hall * 0.7, 16, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).scale(1, 0.36, depth / 0.3).translate(x, h, back + 0.05 + depth / 2), ROOF); // vaulted hall
  else terminal(k, x, back + 0.05 + depth / 2, hall * 0.4, depth + 0.012, h * 1.5);
  for (let i = 0; i < piers; i++) {
    const half = i === piers - 1 && gates % 2 === 1, len = Math.min(0.32, room) * (half ? 0.5 : 0.95);
    const px = x + (piers > 1 ? (i / (piers - 1) - 0.5) * (hall - 0.08) : 0), end = front + len;
    terminal(k, px, front + len / 2, 0.055, len, 0.055);
    if (gates > 4 && !half) k.add(new THREE.CylinderGeometry(0.046, 0.046, 0.07, 12).translate(px, 0.035, end - 0.04), WHITE) // round head
      .add(new THREE.CylinderGeometry(0.048, 0.048, 0.028, 12).translate(px, 0.04, end - 0.04), GLASS)
      .add(new THREE.CylinderGeometry(0.051, 0.051, 0.012, 12).translate(px, 0.074, end - 0.04), ROOF);
  }
  tower(k, x + w / 2 - 0.045, back + 0.08, 0.1 + gates * 0.019);
  if (w > 0.55) for (let i = 0; i < Math.min(2, gates - 1, Math.floor(d / 0.16)); i++) hangar(k, x - w / 2 + 0.05, back + 0.09 + i * 0.17, 0.1, 0.14);
}

const PX = [58, 67, 76, 85, 88, 90, 92, 94]; // width on screen per number of gates at the automatic zoom (see modelScale in Globe.ts); airports there are at least 75 km (about 85 px) apart
const MAX_GATES = PX.length;
const PHASES = 3, SITE_GATES = 2, OPEN_MODELS = MAX_GATES * VARIANTS; // new airports have at most 2 gates (gatesStart)
/** The open airports, followed by the construction sites. */
export const AIRPORT_PX = [...PX.flatMap(px => LAYOUTS.map(() => px)), ...PX.slice(0, SITE_GATES).flatMap(px => Array<number>(VARIANTS * PHASES).fill(px))];

/** One runway per gate up to 4; from there on only the buildings grow. */
export function airportGeometry(step: number) {
  const site = step - OPEN_MODELS, k = new Kit(site < 0 ? 3 : site % PHASES);
  if (site >= 0) step = Math.floor(site / PHASES); // built on the layout it will open with
  const family = LAYOUTS[step % VARIANTS], gates = Math.floor(step / VARIANTS) + 1;
  const layout = family[Math.min(gates, family.length) - 1];
  layout.runways.forEach((r, i) => runway(k, r, i, layout.area));
  buildings(k, layout.area, gates);
  if (site >= 0) siteworks(k, layout.area);
  return k.build();
}
