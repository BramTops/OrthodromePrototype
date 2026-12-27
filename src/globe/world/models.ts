// Low-poly planes and airports, built from basic shapes. About 1 unit wide, y up; planes point to +z, airports face south (+z).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const TAXIWAY = '#818889';
const WHITE = '#f4f5f2', METAL = '#c9d0d6', DARK = '#39434d', GLASS = '#2b4a66', TARMAC = '#4b5158', APRON = '#a3a7a6', ROOF = '#d9dcdb', PAINT = '#f7f7f0';
const EARTH = '#a5794f', PIT = '#76533a', GRAVEL = '#b9ab92', CONCRETE = '#bfc0ba', STEEL = '#b5583a', MACHINE = '#f2b01e', GRASS = '#5f7f45';
const WARM = '#ffc56e', RED = '#ff3326', GREEN = '#3dff7a', COOL = '#dcecff';
const QUAD = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];

/** Collects coloured parts. `status` parts take the airport's status colour; `spin` parts turn around the z axis at that centre. */
class Kit {
  private parts: THREE.BufferGeometry[] = [];
  private glows: number[][] = [];
  private puffs: number[][] = [];
  /** `phase`: how far construction is: 0 = breaking ground, 1 = steel frames, 2 = almost finished, 3 = open. */
  constructor(readonly phase = 3) {}
  add(g: THREE.BufferGeometry, color: string, o: { status?: boolean; spin?: [number, number]; kind?: number } = {}) {
    const p = g.index ? g.toNonIndexed() : g, n = p.getAttribute('position').count, c = new THREE.Color(color);
    p.deleteAttribute('uv');
    p.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [c.r, c.g, c.b]).flat(), 3));
    p.setAttribute('part', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [o.spin?.[0] ?? 0, o.spin?.[1] ?? 0, o.kind ?? (o.status ? 1 : o.spin ? 2 : color === GLASS ? 3 : 0)]).flat(), 3));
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
  /** Glowing point, see LIGHT_VERT: `kind` 0 = steady, 1 = strobe, 2 = slow pulse, 3 = running. */
  light(x: number, y: number, z: number, color: string, size: number, kind = 0, phase = 0) {
    const c = new THREE.Color(color);
    this.glows.push([x, y, z, c.r, c.g, c.b, size, kind, phase]);
    return this;
  }
  /** Column of `n` puffs, see SMOKE_VERT. */
  smoke(x: number, y: number, z: number, color: string, n: number, size: number, speed: number) {
    const c = new THREE.Color(color).convertLinearToSRGB(); // SMOKE_FRAG writes display colours
    for (let i = 0; i < n; i++) this.puffs.push([x, y, z, c.r, c.g, c.b, i / n + x, size * (0.8 + 0.4 * ((i * 0.618) % 1)), speed]);
    return this;
  }
  private sprites(list: number[][], extra: string) {
    if (!list.length) return null;
    const g = new THREE.BufferGeometry(), put = (name: string, size: number, pick: (e: number[], c: number[]) => number[]) =>
      g.setAttribute(name, new THREE.Float32BufferAttribute(list.flatMap(e => QUAD.flatMap(c => pick(e, c))), size));
    put('position', 3, e => e.slice(0, 3)); put('color', 3, e => e.slice(3, 6)); put(extra, 3, e => e.slice(6)); put('corner', 2, (_, c) => c);
    return g;
  }
  lights() { return this.sprites(this.glows, 'glow'); }
  smokes() { return this.sprites(this.puffs, 'puff'); }
  build() { const g = mergeGeometries(this.parts); for (const p of this.parts) p.dispose(); return g; }
}

export interface PlaneModel { shape: THREE.BufferGeometry; shadow: THREE.BufferGeometry; lights: THREE.BufferGeometry; trail: THREE.BufferGeometry; px: number } // px: wingspan on screen

/** Ground shadow from the right half of the silhouette, nose to tail. */
function shadow(half: [number, number][]): THREE.BufferGeometry {
  const pts = [...half, ...half.slice().reverse().map(([x, z]) => [-x, z] as [number, number])].map(([x, z]) => new THREE.Vector2(x, z));
  return new THREE.ShapeGeometry(new THREE.Shape(pts)).rotateX(Math.PI / 2);
}

/** Red and green wingtips, white strobes, red beacon on top and a landing light in the nose. */
function planeLights(tipY: number, tipZ: number, nose: number, tail: number, top: number) {
  return new Kit().light(0.5, tipY, tipZ, GREEN, 0.075).light(-0.5, tipY, tipZ, RED, 0.075).light(0.5, tipY, tipZ - 0.03, COOL, 0.15, 1).light(-0.5, tipY, tipZ - 0.03, COOL, 0.15, 1)
    .light(0, top + 0.02, 0, RED, 0.13, 2).light(0, 0.03, tail, COOL, 0.07).light(0, -0.02, nose, '#fff2cf', 0.10).lights()!;
}
/** Thin wedges behind the engines at `xs` (both sides). */
function trail(xs: number[], y: number, z: number, len: number, width: number) {
  const pos: number[] = [], fade: number[] = [], add = (x: number, t: number, side: number) => { pos.push(x + side * width * (0.35 + t), y, z - t * len); fade.push(t, side); };
  for (const x of xs.flatMap(v => [v, -v])) for (let i = 0; i < 4; i++) for (const [t, side] of [[0, -1], [0, 1], [1, 1], [0, -1], [1, 1], [1, -1]]) add(x, (i + t) / 4, side);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('fade', new THREE.Float32BufferAttribute(fade, 2));
  return g;
}

function propliner(o: { len: number; r: number; accent: string; engines: number[]; tails: number; nose: number; body: string }): THREE.BufferGeometry {
  const { len, r, accent } = o, k = new Kit(), f = len * 0.46, b = -len * 0.54;
  k.body([[f, 0.004, -r * 0.25], [f - 0.02, r * 0.5, -r * 0.2], [f - 0.07, r * o.nose, -r * 0.08], [f - 0.15, r, 0], [0, r, 0], [b + len * 0.3, r * 0.86, r * 0.08], [b + 0.04, r * 0.3, r * 0.42], [b, 0.004, r * 0.5]], o.body);
  k.body([[f - 0.1, r * 0.72, r * 0.36], [b + len * 0.33, r * 0.7, r * 0.33], [b + len * 0.2, r * 0.3, r * 0.5]], WHITE); // painted top
  for (const s of [1, -1]) k.box(0.006, r * 0.3, len * 0.62, s * r * 0.99, r * 0.02, -0.02, accent); // window stripe
  for (const s of [1, -1]) k.box(0.005, r * 0.2, len * 0.5, s * r * 0.96, r * 0.28, -0.03, GLASS);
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

/** `engines`: [x, z] on the right wing, `big`: size of the engines. */
function jetliner({ r = 0.05, accent = '#d8482f', engines = [[0.18, 0.1], [0.33, -0.01]], big = 1 } = {}): THREE.BufferGeometry {
  const k = new Kit();
  k.body([[0.52, 0.004, -0.012], [0.5, 0.022, -0.01], [0.45, 0.042, -0.004], [0.38, r, 0], [-0.2, r, 0], [-0.38, r * 0.68, 0.012], [-0.52, 0.006, 0.028]], WHITE);
  k.body([[0.4, r * 0.88, -0.011], [-0.2, r * 0.88, -0.011], [-0.36, r * 0.52, 0.004]], METAL); // bare belly
  for (const s of [1, -1]) k.box(0.005, 0.016, 0.66, s * r * 0.98, 0.002, 0.06, accent);
  for (const s of [1, -1]) k.box(0.005, 0.01, 0.56, s * r * 0.94, 0.02, 0.06, GLASS);
  k.box(0.056, 0.016, 0.03, 0, 0.02, 0.435, GLASS);
  k.slab([[0, 0.17], [0.05, 0.14], [0.5, -0.2], [0.5, -0.245], [0.2, -0.1], [0, -0.09]], -0.026, 0.016, METAL, 0.1);
  k.slab([[0, -0.36], [0.18, -0.5], [0.18, -0.535], [0, -0.48]], 0.024, 0.01, METAL, 0.08);
  k.fin([[-0.33, 0.035], [-0.46, 0.2], [-0.53, 0.2], [-0.49, 0.03]], 0, 0.013, accent);
  for (const [x, z] of engines) for (const s of [1, -1]) {
    k.body([[z, 0.016 * big, 0], [z - 0.01, 0.022 * big, 0], [z - 0.08, 0.022 * big, 0], [z - 0.12, 0.011 * big, 0]], METAL, [s * x, -0.045 + x * 0.1], 10);
    k.add(new THREE.CircleGeometry(0.017 * big, 10).translate(s * x, -0.045 + x * 0.1, z + 0.001), DARK);
    k.box(0.008, 0.025, 0.07, s * x, -0.04 + x * 0.1, z - 0.06, METAL);
  }
  return k.build();
}

const propShadow = (len: number, r: number) => {
  const f = len * 0.46, b = -len * 0.54;
  return shadow([[0, f], [r, f - 0.12], [r, 0.12], [0.485, 0.03], [0.5, 0], [0.485, -0.03], [r, -0.08], [r * 0.6, b + 0.12], [0.17, b + 0.08], [0.17, b + 0.02], [0, b]]);
};

/** Swept wings; `r` = half width of the body. */
const jetShadow = (r: number) => shadow([[0, 0.52], [r, 0.4], [r, 0.14], [0.5, -0.2], [0.5, -0.245], [0.2, -0.1], [r, -0.1], [0.03, -0.38], [0.18, -0.5], [0.18, -0.535], [0, -0.52]]);

/** One model per aircraft type in balance.ts: 1950s twins, four-engined long-haulers (one with three tails), turboprops with a white body, jets. */
export const planeModels = (): Record<string, PlaneModel> => ({
  sparrow: { px: 40, shadow: propShadow(0.68, 0.062), lights: planeLights(0.012, 0, 0.32, -0.36, 0.06), trail: trail([0.17], -0.02, -0.06, 1.1, 0.022), shape: propliner({ len: 0.68, r: 0.062, accent: '#c8553d', engines: [0.17], tails: 1, nose: 0.85, body: METAL }) },
  heron: { px: 45, shadow: propShadow(0.82, 0.06), lights: planeLights(0.012, 0, 0.38, -0.44, 0.06), trail: trail([0.17], -0.02, -0.06, 1.4, 0.023), shape: propliner({ len: 0.82, r: 0.06, accent: '#2f7fb5', engines: [0.17], tails: 1, nose: 0.72, body: METAL }) },
  pelican: { px: 48, shadow: propShadow(0.8, 0.066), lights: planeLights(0.012, 0, 0.37, -0.43, 0.066), trail: trail([0.17], -0.02, -0.06, 1.6, 0.024), shape: propliner({ len: 0.8, r: 0.066, accent: '#2f9e8f', engines: [0.17], tails: 1, nose: 0.8, body: METAL }) },
  albatross: { px: 54, shadow: propShadow(0.96, 0.055), lights: planeLights(0.016, 0, 0.44, -0.51, 0.055), trail: trail([0.15, 0.29], -0.015, -0.06, 1.8, 0.021), shape: propliner({ len: 0.96, r: 0.055, accent: '#d59a2b', engines: [0.15, 0.29], tails: 3, nose: 0.66, body: METAL }) },
  kestrel: { px: 52, shadow: propShadow(0.86, 0.062), lights: planeLights(0.016, 0, 0.4, -0.46, 0.062), trail: trail([0.15, 0.29], -0.015, -0.06, 2.0, 0.021), shape: propliner({ len: 0.86, r: 0.062, accent: '#7a4fb0', engines: [0.15, 0.29], tails: 1, nose: 0.78, body: WHITE }) },
  condor: { px: 58, shadow: propShadow(1.06, 0.056), lights: planeLights(0.016, 0, 0.49, -0.57, 0.056), trail: trail([0.15, 0.29], -0.015, -0.06, 2.1, 0.022), shape: propliner({ len: 1.06, r: 0.056, accent: '#b8323f', engines: [0.15, 0.29], tails: 1, nose: 0.7, body: METAL }) },
  swift: { px: 57, shadow: propShadow(1, 0.06), lights: planeLights(0.016, 0, 0.46, -0.54, 0.06), trail: trail([0.15, 0.29], -0.015, -0.06, 2.4, 0.023), shape: propliner({ len: 1, r: 0.06, accent: '#1f6fd0', engines: [0.15, 0.29], tails: 1, nose: 0.75, body: WHITE }) },
  arrow: { px: 56, lights: planeLights(0.024, -0.22, 0.52, -0.52, 0.05), trail: trail([0.18, 0.33], -0.02, -0.08, 3.0, 0.026), shadow: jetShadow(0.05), shape: jetliner() },
  dart: { px: 55, lights: planeLights(0.024, -0.22, 0.52, -0.52, 0.056), trail: trail([0.19], -0.02, -0.08, 3.0, 0.026), shadow: jetShadow(0.056), shape: jetliner({ r: 0.056, accent: '#1f9fc4', engines: [[0.19, 0.11]], big: 1.35 }) },
  titan: { px: 70, lights: planeLights(0.024, -0.22, 0.52, -0.52, 0.07), trail: trail([0.2], -0.02, -0.08, 3.0, 0.026), shadow: jetShadow(0.07), shape: jetliner({ r: 0.07, accent: '#27408f', engines: [[0.2, 0.13]], big: 1.8 }) },
});

// Pavement and paint are flat, with small depth offsets so crossings stay legible.
function strip(k: Kit, x: number, z: number, length: number, width: number, angle: number, y: number, color: string) {
  // A sloped bank below the grass and apron closes the gap to the water at coastal airports.
  if (y < 0 || color === TAXIWAY && width > 0.1) {
    const bank = new THREE.BoxGeometry(length, 0.04, width), p = bank.attributes.position;
    const index = bank.index!.array;
    bank.setIndex([...index.slice(0, 12), ...index.slice(24)]); // sides only
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) {
      p.setX(i, p.getX(i) + Math.sign(p.getX(i)) * 0.007);
      p.setZ(i, p.getZ(i) + Math.sign(p.getZ(i)) * 0.007);
    }
    bank.computeVertexNormals();
    k.add(bank.rotateY(angle).translate(x, y - 0.02, z), '#777b59', { kind: 4 });
  }
  k.add(new THREE.PlaneGeometry(length, width).rotateX(-Math.PI / 2).rotateY(angle).translate(x, y, z), color, { kind: 4 });
}

type Runway = [x: number, z: number, length: number, degrees?: number];
/** Look of the buildings of a family: roof colour, and how the gates are laid out. */
const STYLES: { roof: string; plan: 'piers' | 'star' | 'islands' }[] = [
  { roof: ROOF, plan: 'piers' }, { roof: '#6fa39b', plan: 'star' }, { roof: '#c8775a', plan: 'piers' },
  { roof: '#5f83a8', plan: 'islands' }, { roof: '#d8b878', plan: 'star' }, { roof: '#dfe6ea', plan: 'islands' },
];
interface Layout { runways: Runway[]; area: [x: number, z: number, width: number, depth: number] }

function runway(k: Kit, [x, z, len, deg = 0]: Runway, layer: number, [ax, az]: Layout['area']) {
  const angle = THREE.MathUtils.degToRad(deg), c = Math.cos(angle), s = Math.sin(angle);
  const put = (along: number, across: number, length: number, width: number, y: number, color: string) =>
    strip(k, x + along * c + across * s, z - along * s + across * c, length, width, angle, y, color);

  put(0, 0, len + 0.05, 0.12, -0.002, k.phase ? GRASS : EARTH); // mown field around it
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
  for (let i = -4; i <= 4; i++) put(i * len * 0.09, 0, len * 0.052, 0.006, y + 0.001, PAINT);
  for (const side of [-1, 1]) {
    put(0, side * 0.021, len, 0.003, y + 0.001, PAINT);
    for (const stripe of [-3, -1, 1, 3]) put(side * (len / 2 - 0.024), stripe * 0.0045, 0.026, 0.005, y + 0.001, PAINT);
  }
  const lamp = (along: number, across: number, color: string, size: number, kind = 0, phase = 0) => k.light(x + along * c + across * s, 0.012, z - along * s + across * c, color, size, kind, phase);
  const pairs = Math.round(len / 0.104);
  for (let i = 1; i < pairs; i++) for (const side of [-1, 1]) lamp((i / pairs - 0.5) * len, side * 0.026, WARM, 0.026);
  for (const across of [-0.018, -0.006, 0.006, 0.018]) { lamp(-len / 2, across, GREEN, 0.026); lamp(len / 2, across, RED, 0.026); }
  for (let i = 0; i < 5; i++) lamp(-len / 2 - 0.025 - i * 0.026, 0, COOL, 0.05, 3, i * 0.12); // approach lights, running inwards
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
  k.light(x, h + 0.06, z, RED, 0.11, 2).light(x + jib, h + 0.02, z, RED, 0.08, 2, 0.5);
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
    k.smoke(x - w * 0.24, 0.02, front - 0.08, '#c9a27a', 12, 0.15, 0.13).smoke(x + w * 0.34, 0.02, front - 0.06, '#c9a27a', 12, 0.14, 0.15).smoke(x + w * 0.22, 0.05, front - 0.06, '#6b6660', 8, 0.08, 0.26); // dust and exhaust
    k.light(x - w * 0.12, 0.05, front - 0.075, '#ffae2b', 0.08, 2).light(x + w * 0.24, 0.05, front - 0.06, '#ffae2b', 0.08, 2, 0.4);
  } else if (k.phase === 1) {
    crane(k, x + w * 0.2, z + d * 0.12, 0.27, -0.27);
    digger(k, l + w * 0.3, front - 0.045, 1); heap(k, l + 0.05, front - 0.05, 0.035, GRAVEL);
    hut(x + w * 0.05, '#4f86a8'); hut(x + w * 0.38, '#c8553d');
    k.smoke(x - w * 0.3, 0.05, z - d * 0.1, '#8d8a86', 14, 0.14, 0.12).smoke(l + w * 0.3, 0.05, front - 0.045, '#5f5b57', 8, 0.08, 0.24).smoke(l + 0.05, 0.02, front - 0.05, '#d2c4a8', 9, 0.12, 0.17);
    k.light(x + w * 0.08, 0.05, z - d * 0.12, '#bfe0ff', 0.09, 1).light(x - w * 0.12, 0.06, z - d * 0.2, '#bfe0ff', 0.08, 1, 0.43); // welding
    for (let i = 0; i < 3; i++) k.box(0.07, 0.006, 0.008, x - w * 0.05, 0, front - 0.02 - i * 0.014, STEEL); // stacked beams
  } else {
    crane(k, x + w * 0.2, z + d * 0.12, 0.24, -0.2);
    hut(x + w * 0.38, '#4f86a8');
    k.smoke(x + w * 0.1, 0.07, z - d * 0.1, '#c9c6c0', 9, 0.10, 0.14);
    k.light(x + w * 0.12, 0.08, z - d * 0.05, '#bfe0ff', 0.10, 1, 0.2);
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
  k.light(x, h + 0.115, z, RED, 0.10, 2).light(x, h + 0.03, z, WARM, 0.08);
}
function hangar(k: Kit, x: number, z: number, w: number, d: number) { // half-round roof
  if (k.phase === 0) { strip(k, x, z, w, d, 0, 0.004, PIT); return; }
  if (k.phase === 1) { // bare ribs
    for (let i = 0; i < 4; i++) k.add(new THREE.TorusGeometry(w / 2 - 0.004, 0.004, 4, 10, Math.PI).translate(x, 0, z + (i / 3 - 0.5) * d), STEEL);
    k.box(0.007, 0.007, d, x, w / 2 - 0.007, z, STEEL);
    return;
  }
  k.add(new THREE.CylinderGeometry(w / 2, w / 2, d, 12, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x, 0, z), '#8fa3b0');
  k.box(w * 0.66, w * 0.3, 0.006, x, 0, z + d / 2, DARK).box(w * 0.3, w * 0.24, 0.007, x - w * 0.1, 0, z + d / 2 + 0.001, '#e2b25c'); // one door open, lit inside
  k.light(x, w * 0.36, z + d / 2 + 0.01, WARM, 0.07);
}
function terminal(k: Kit, x: number, z: number, w: number, d: number, h: number, roof = ROOF) {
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
  k.box(w + 0.02, 0.012, d + 0.025, x, h, z, roof);
  if (w > 0.12) k.box(w * 0.18, 0.012, d * 0.3, x - w * 0.28, h + 0.012, z, '#aeb4b5').box(w * 0.1, 0.009, d * 0.4, x + w * 0.3, h + 0.012, z, '#aeb4b5'); // air conditioning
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
  [ // Close pairs on both sides, like Atlanta.
    { runways: [[0, 0.21, 0.96]], area: [0, -0.06, 0.66, 0.27] },
    { runways: [[0, 0.28, 0.96], [0.03, -0.28, 0.9]], area: [0, 0, 0.7, 0.34] },
    { runways: [[0, 0.28, 0.96], [0.03, -0.28, 0.9], [-0.06, 0.4, 0.84]], area: [0, 0, 0.74, 0.34] },
    { runways: [[0, 0.28, 0.96], [0.03, -0.28, 0.9], [-0.06, 0.4, 0.84], [0.06, -0.4, 0.84]], area: [0, 0, 0.78, 0.34] },
  ],
  [ // Open V, like Munich turned towards each other.
    { runways: [[0, 0.21, 0.93, -9]], area: [0.05, -0.08, 0.6, 0.25] },
    { runways: [[0, 0.3, 0.93, -9], [0, -0.3, 0.88, 9]], area: [0.06, 0, 0.6, 0.31] },
    { runways: [[0, 0.3, 0.93, -9], [0, -0.3, 0.88, 9], [-0.4, 0, 0.5, 90]], area: [0.06, 0, 0.62, 0.31] },
    { runways: [[0, 0.3, 0.93, -9], [0, -0.3, 0.88, 9], [-0.4, 0, 0.5, 90], [0.48, 0, 0.62, 90]], area: [0.06, 0, 0.64, 0.31] },
  ],
  [ // Pinwheel around the terminal, like Denver.
    { runways: [[0.04, 0.22, 0.88]], area: [-0.04, -0.06, 0.62, 0.27] },
    { runways: [[0.06, 0.27, 0.8], [-0.42, 0.06, 0.74, 90]], area: [0.02, -0.02, 0.64, 0.34] },
    { runways: [[0.06, 0.27, 0.8], [-0.42, 0.06, 0.74, 90], [-0.04, -0.28, 0.84]], area: [0.01, 0, 0.64, 0.32] },
    { runways: [[0.06, 0.27, 0.8], [-0.42, 0.06, 0.74, 90], [-0.04, -0.28, 0.84], [0.45, -0.1, 0.68, 90]], area: [0.01, 0, 0.64, 0.32] },
  ],
];
const VARIANTS = LAYOUTS.length;
/** Index for airportGeometry and AIRPORT_PX; `variety` = any number that belongs to the airport, `phase` = 0..2 while under construction. */
export const airportModel = (gates: number, variety: number, phase?: number) => phase === undefined
  ? (Math.min(gates, MAX_GATES) - 1) * VARIANTS + (variety % VARIANTS)
  : OPEN_MODELS + ((Math.min(gates, SITE_GATES) - 1) * VARIANTS + (variety % VARIANTS)) * PHASES + phase;

// Fixed hall, tower, maintenance, fuel, freight, expansion and satellite sites in runway coordinates.
type Site = [number, number];
const SITES: [Site, Site, Site, Site, Site, Site, Site][] = [
  [[0, -0.07], [0.39, 0.06], [-0.40, -0.09], [0.44, -0.13], [-0.44, 0.12], [-0.275, -0.105], [-0.295, 0.125]],
  [[-0.15, 0.04], [0.075, -0.05], [-0.43, 0.14], [-0.42, -0.05], [0.48, 0.25], [-0.18, 0.35], [0.48, 0.075]],
  [[-0.09, -0.055], [-0.44, 0.10], [0.155, -0.075], [-0.39, -0.15], [0.14, 0.15], [-0.285, 0.225], [-0.46, -0.03]],
  [[0, -0.065], [-0.43, -0.07], [0.40, 0.048], [-0.32, 0.13], [0.43, -0.115], [-0.46, 0.10], [0.285, -0.13]],
  [[0.05, -0.055], [0.33, -0.13], [-0.25, 0.02], [0.35, 0.105], [-0.24, -0.14], [0.16, 0.46], [-0.14, 0.445]],
  [[0, -0.06], [0.295, 0.075], [-0.26, -0.12], [-0.30, 0.11], [0.30, -0.12], [-0.14, 0.42], [0.14, 0.42]],
];

function buildings(k: Kit, [, z, w, d]: Layout['area'], gates: number, family: number) {
  const { roof, plan } = STYLES[family];
  const [[x, mid], [tx, tz], [hx, hz], [fx, fz], [cx, cz], [ex, ez], [sx, sz]] = SITES[family];
  const h = 0.045 + gates * 0.006, depth = Math.min(0.14, d * 0.3), front = mid + depth / 2;
  const hall = gates === 1 ? 0.22 : Math.min(w - 0.32, 0.24 + gates * 0.032), room = z + d / 2 - 0.03 - front;
  const pavement = [EARTH, GRAVEL, APRON, APRON][k.phase];
  const pad = (px: number, pz: number, width: number, length: number) =>
    strip(k, px, pz, width, length, 0, 0.002, pavement);
  pad(x, mid, hall + 0.04, depth + 0.035);
  if (plan === 'star' && gates > 1) {
    k.add(new THREE.CircleGeometry(Math.min(0.128, room), 18).rotateX(-Math.PI / 2).translate(x, 0.001, front + room * 0.22), pavement, { kind: 4 });
  } else {
    strip(k, x, front + room / 2, gates === 1 ? 0.13 : hall - 0.015, room + 0.035, 0, 0.001, pavement);
  }
  tower(k, tx, tz, 0.11 + gates * 0.017);
  pad(hx, hz + 0.016, 0.115, 0.126);
  if (family === 0 || family === 3 || family === 4) {
    strip(k, (hx + x) / 2, hz + 0.05, Math.abs(x - hx), 0.018, 0, 0.0005, k.phase ? TAXIWAY : EARTH);
  }
  hangar(k, hx, hz, 0.10, 0.09);
  if (k.phase === 3) {
    const mast = hx - 0.045, yard = hz + 0.071;
    k.box(0.005, 0.084, 0.005, mast, 0, yard, DARK);
    for (let i = 0; i < 3; i++) {
      const sock = new THREE.CylinderGeometry(0.012 - i * 0.002, 0.014 - i * 0.002, 0.023, 6, 1, true);
      k.add(sock.rotateZ(-Math.PI / 2).translate(mast + (i + 0.5) * 0.023, 0.084, yard), i === 1 ? WHITE : '#ff561c', { kind: 5, spin: [mast, yard] });
    }
    if (gates >= 2) {
      pad(fx, fz, 0.085, 0.078);
      tanks(k, fx, fz - 0.017);
    }
    if (gates >= 3) {
      pad(cx, cz, 0.13, 0.10);
      k.box(0.108, 0.036, 0.064, cx, 0, cz, METAL).box(0.115, 0.009, 0.07, cx, 0.036, cz, plan === 'piers' ? '#b54b37' : DARK);
      for (const dx of [-0.032, 0, 0.032]) k.box(0.024, 0.024, 0.004, cx + dx, 0.002, cz + 0.032, DARK);
    }
    if (gates >= 5) {
      pad(ex, ez, 0.11, 0.11);
      hangar(k, ex, ez, 0.09, 0.08);
      if (gates >= 7) {
        pad(sx, sz, 0.104, 0.085);
        terminal(k, sx, sz, 0.082, 0.052, 0.051, roof);
      }
    }
  }
  if (gates === 1) {
    terminal(k, x, mid, hall, 0.09, 0.055, roof);
    if (k.phase === 3) stand(k, x, mid + 0.085, 0);
    return;
  }
  if (plan === 'star' && k.phase === 3) { // round hall with an arm per gate
    const rad = Math.min(0.068, depth * 0.62);
    terminal(k, x, mid, hall, depth * 0.6, h * 0.9, roof);
    k.add(new THREE.CylinderGeometry(rad, rad, h * 1.35, 14).translate(x, h * 0.675, mid), WHITE).add(new THREE.CylinderGeometry(rad * 1.02, rad * 1.02, h * 0.6, 14).translate(x, h * 0.85, mid), GLASS)
      .add(new THREE.SphereGeometry(rad * 1.08, 14, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.42, 1).translate(x, h * 1.35, mid), roof);
    for (let i = 0; i < gates; i++) {
      const angle = ((i + 0.5) / gates - 0.5) * 2.5, c = Math.cos(angle), s = Math.sin(angle), len = Math.min(0.14, (w / 2 - 0.075) / Math.max(0.4, Math.abs(s)) - rad * 0.8, (room + depth * 0.5 - rad * 0.8) / Math.max(0.4, c)) * 0.95, at = rad * 0.8 + len / 2;
      for (const [bw, bh, y, color] of [[0.036, 0.042, 0, WHITE], [0.039, 0.02, 0.012, GLASS], [0.046, 0.009, 0.042, roof]] as const)
        k.add(new THREE.BoxGeometry(bw, bh, len).rotateY(angle).translate(x + s * at, y + bh / 2, mid + c * at), color);
      k.light(x + s * (at + len / 2), 0.055, mid + c * (at + len / 2), WARM, 0.055);
    }
  } else {
    terminal(k, x, mid, hall, depth, h, roof);
    if (gates > 6) k.add(new THREE.CylinderGeometry(0.15, 0.15, hall * 0.7, 16, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).rotateY(Math.PI / 2).scale(1, 0.36, depth / 0.3).translate(x, h, mid), roof); // vaulted hall
    else terminal(k, x, mid, hall * 0.4, depth + 0.012, h * 1.5, roof);
    const piers = Math.min(4, Math.ceil(gates / 2));
    for (let i = 0; i < piers; i++) {
      const half = i === piers - 1 && gates % 2 === 1;
      if (plan === 'islands' && k.phase === 3) { // separate buildings, two by two, reached through a bridge
        const cols = piers > 1 ? 2 : 1, rows = Math.ceil(piers / cols), full = Math.min(0.24, (w - 0.27) / cols - 0.04), len = half ? full * 0.5 : full;
        const px = x + (cols > 1 ? ((i % 2) - 0.5) * (full + 0.045) : 0), pz = front + room * (((i >> 1) + 0.75) / (rows + 0.25));
        terminal(k, px, pz, len, 0.042, 0.05, roof);
        k.box(0.012, 0.012, pz - front, px, 0.03, (front + pz) / 2, GLASS);
        for (const s of [-1, 1]) { stand(k, px + s * len * 0.28, pz + 0.03, 0); k.light(px + s * len * 0.45, 0.06, pz + 0.025, WARM, 0.055); }
        continue;
      }
      const len = Math.min(0.32, room) * (half ? 0.5 : 0.95), px = x + (piers > 1 ? (i / (piers - 1) - 0.5) * (hall - 0.08) : 0), end = front + len;
      terminal(k, px, front + len / 2, 0.048, len, 0.055, roof);
      if (k.phase === 3) for (const s of [-1, 1]) { stand(k, px + s * 0.034, front + len * 0.5, s); k.light(px + s * 0.032, 0.06, front + len * 0.75, WARM, 0.055); }
      if (gates > 4 && !half && hall > 0.38) k.add(new THREE.CylinderGeometry(0.046, 0.046, 0.07, 12).translate(px, 0.035, end - 0.04), WHITE) // round head
        .add(new THREE.CylinderGeometry(0.048, 0.048, 0.028, 12).translate(px, 0.04, end - 0.04), GLASS)
        .add(new THREE.CylinderGeometry(0.051, 0.051, 0.012, 12).translate(px, 0.074, end - 0.04), roof);
    }
  }
}
/** Empty place for a plane: bridge, yellow line and a few vehicles. `side`: which way it lies, 0 = to the front. Planes on the ground are not shown on purpose. */
function stand(k: Kit, x: number, z: number, side: number) {
  if (side) k.box(0.03, 0.01, 0.009, x + side * 0.012, 0.022, z, METAL).box(0.008, 0.022, 0.008, x + side * 0.026, 0, z, DARK);
  else k.box(0.009, 0.01, 0.03, x, 0.022, z + 0.008, METAL).box(0.008, 0.022, 0.008, x, 0, z + 0.022, DARK);
  if (side) strip(k, x + side * 0.05, z + 0.012, 0.045, 0.003, 0, 0.004, '#eab95f'); else strip(k, x + 0.012, z + 0.045, 0.045, 0.003, Math.PI / 2, 0.004, '#eab95f');
  k.box(0.014, 0.009, 0.008, x + (side || 1) * 0.036, 0.002, z - 0.016, MACHINE).box(0.012, 0.008, 0.007, x + (side || 1) * 0.02, 0.002, z + 0.03, '#d8553d');
}
function tanks(k: Kit, x: number, z: number) {
  for (const [dx, dz] of [[-0.018, 0], [0.018, 0.004], [0, 0.034]]) k.add(new THREE.CylinderGeometry(0.014, 0.014, 0.024, 10).translate(x + dx, 0.012, z + dz), WHITE);
}

const PX = [60, 68, 77, 86, 90, 93, 95, 97]; // width on screen per number of gates at the automatic zoom (see modelScale in Globe.ts); airports there are at least 75 km (about 85 px) apart, so the largest neighbours can touch
const MAX_GATES = PX.length;
const PHASES = 3, SITE_GATES = 2, OPEN_MODELS = MAX_GATES * VARIANTS; // new airports have at most 2 gates (gatesStart)
/** The open airports, followed by the construction sites. */
export const AIRPORT_PX = [...PX.flatMap(px => LAYOUTS.map(() => px)), ...PX.slice(0, SITE_GATES).flatMap(px => Array<number>(VARIANTS * PHASES).fill(px))];

/** One runway per gate up to 4; from there on only the buildings grow. */
export function airportModelParts(step: number) {
  const site = step - OPEN_MODELS, k = new Kit(site < 0 ? 3 : site % PHASES);
  if (site >= 0) step = Math.floor(site / PHASES); // built on the layout it will open with
  const family = LAYOUTS[step % VARIANTS], gates = Math.floor(step / VARIANTS) + 1;
  const layout = family[Math.min(gates, family.length) - 1];
  layout.runways.forEach((r, i) => runway(k, r, i, layout.area));
  buildings(k, layout.area, gates, step % VARIANTS);
  if (site >= 0) siteworks(k, layout.area);
  return { shape: k.build(), lights: k.lights(), smoke: k.smokes() };
}
export const airportGeometry = (step: number) => airportModelParts(step).shape;
