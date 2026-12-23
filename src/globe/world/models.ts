// Low-poly planes and airports, built from basic shapes. About 1 unit wide, y up; planes point to +z, airports face south (+z).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const WHITE = '#f4f5f2', METAL = '#c9d0d6', DARK = '#39434d', GLASS = '#2b4a66', TARMAC = '#4b5158', APRON = '#a3a7a6', GRASS = '#7d9a56', ROOF = '#d9dcdb', PAINT = '#f7f7f0';

/** Collects coloured parts. `status` parts take the airport's status colour; `spin` parts turn around the z axis at that centre. */
class Kit {
  private parts: THREE.BufferGeometry[] = [];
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
  body(stations: [number, number, number][], color: string, at: [number, number] = [0, 0], sides = 8) {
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
    k.body([[z, 0.012, 0], [z - 0.005, 0.03, 0], [z - 0.09, 0.034, 0], [z - 0.2, 0.012, 0]], accent, [s * x, y], 6).propeller(s * x, y, z + 0.008, 0.075);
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
    k.body([[z, 0.016, 0], [z - 0.01, 0.022, 0], [z - 0.08, 0.022, 0], [z - 0.12, 0.011, 0]], METAL, [s * x, -0.045 + x * 0.1], 6);
    k.add(new THREE.CircleGeometry(0.017, 6).translate(s * x, -0.045 + x * 0.1, z + 0.001), DARK);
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

/** Shared by all airports: a raised plot whose rim shows the status colour. */
function plot(w: number, d: number, ground: string) {
  const outline = (e: number) => { // rounded rectangle
    const s = new THREE.Shape(), x = w / 2 + e, y = d / 2 + e, r = 0.07 + e;
    s.moveTo(-x + r, -y).lineTo(x - r, -y).quadraticCurveTo(x, -y, x, -y + r).lineTo(x, y - r).quadraticCurveTo(x, y, x - r, y)
      .lineTo(-x + r, y).quadraticCurveTo(-x, y, -x, y - r).lineTo(-x, -y + r).quadraticCurveTo(-x, -y, -x + r, -y);
    return s;
  };
  const slab = (e: number, h: number) => new THREE.ExtrudeGeometry(outline(e), { depth: h, bevelEnabled: false, curveSegments: 2 }).rotateX(-Math.PI / 2);
  return new Kit().add(slab(0.035, 0.03), WHITE, { status: true }).add(slab(0, 0.036), ground);
}
const TOP = 0.036; // ground level on the plot

function runway(k: Kit, w: number, z: number) {
  k.box(w, 0.005, 0.085, 0, TOP, z, TARMAC);
  for (let i = -1; i <= 1; i++) k.box(w * 0.18, 0.002, 0.01, i * w * 0.28, TOP + 0.005, z, PAINT);
  for (const s of [1, -1]) k.box(0.032, 0.002, 0.06, s * (w / 2 - 0.032), TOP + 0.005, z, PAINT);
}
function tower(k: Kit, x: number, z: number, h: number) {
  k.add(new THREE.CylinderGeometry(0.02, 0.028, h, 6).translate(x, TOP + h / 2, z), WHITE);
  k.add(new THREE.CylinderGeometry(0.052, 0.034, 0.045, 6).translate(x, TOP + h + 0.022, z), GLASS);
  k.add(new THREE.CylinderGeometry(0.045, 0.055, 0.014, 6).translate(x, TOP + h + 0.052, z), WHITE, { status: true });
  k.box(0.006, 0.05, 0.006, x, TOP + h + 0.055, z, DARK);
}
function hangar(k: Kit, x: number, z: number, w: number, d: number) { // half-round roof
  k.add(new THREE.CylinderGeometry(w / 2, w / 2, d, 6, 1, false, -Math.PI / 2, Math.PI).rotateX(-Math.PI / 2).translate(x, TOP, z), '#8fa3b0');
  k.box(w * 0.66, w * 0.3, 0.006, x, TOP, z + d / 2, DARK);
}
function terminal(k: Kit, x: number, z: number, w: number, d: number, h: number) {
  k.box(w, h, d, x, TOP, z, WHITE);
  k.box(w * 0.97, h * 0.5, 0.006, x, TOP + h * 0.2, z + d / 2, GLASS);
  k.box(w + 0.02, 0.012, d + 0.025, x, TOP + h, z, ROOF);
}

/** Steps by travellers per day, so each capacity upgrade moves an airport one model up (medium: 0-1-2, large: 1-2-3). */
const STEPS = [1000, 2000, 6000];
export const airportStep = (capacity: number) => STEPS.filter(c => capacity >= c).length;
export const AIRPORT_PX = [50, 58, 66, 76]; // width on screen

export function airportModels(): THREE.BufferGeometry[] {
  // 0: airfield
  const a = plot(0.92, 0.5, GRASS);
  runway(a, 0.8, 0.12);
  a.box(0.3, 0.003, 0.14, -0.06, TOP, 0.01, APRON);
  hangar(a, -0.27, -0.13, 0.17, 0.15); terminal(a, 0.02, -0.13, 0.22, 0.09, 0.055); tower(a, 0.24, -0.13, 0.1);
  // 1: regional airport
  const b = plot(0.94, 0.58, GRASS);
  runway(b, 0.88, 0.19);
  b.box(0.76, 0.003, 0.17, 0, TOP, 0.04, APRON);
  terminal(b, 0.02, -0.13, 0.4, 0.11, 0.075); terminal(b, 0.02, -0.14, 0.16, 0.12, 0.12);
  tower(b, 0.33, -0.14, 0.19);
  hangar(b, -0.32, -0.14, 0.16, 0.16);
  // 2: international airport
  const c = plot(0.96, 0.68, '#8b9d6c');
  runway(c, 0.92, 0.26);
  c.box(0.88, 0.003, 0.3, 0, TOP, 0.03, APRON).box(0.86, 0.004, 0.03, 0, TOP, 0.17, TARMAC);
  terminal(c, 0, -0.2, 0.6, 0.12, 0.1); terminal(c, 0, -0.22, 0.24, 0.13, 0.15);
  for (const x of [-0.2, 0.2]) terminal(c, x, -0.05, 0.07, 0.22, 0.06);
  tower(c, 0.4, -0.18, 0.27);
  hangar(c, -0.4, -0.22, 0.13, 0.16); hangar(c, -0.4, -0.04, 0.13, 0.12);
  // 3: hub with two runways
  const d = plot(1, 0.84, '#93a077');
  runway(d, 0.96, 0.34); runway(d, 0.96, 0.21);
  d.box(0.94, 0.003, 0.4, 0, TOP, -0.05, APRON).box(0.9, 0.004, 0.03, 0, TOP, 0.13, TARMAC);
  terminal(d, 0, -0.3, 0.72, 0.13, 0.13);
  d.add(new THREE.CylinderGeometry(0.15, 0.15, 0.5, 8, 1, false, -Math.PI / 2, Math.PI).rotateZ(Math.PI / 2).scale(1, 0.62, 0.7).translate(0, TOP + 0.13, -0.3), ROOF); // vaulted hall
  for (const x of [-0.28, 0, 0.28]) {
    terminal(d, x, -0.12, 0.06, 0.26, 0.07);
    d.add(new THREE.CylinderGeometry(0.075, 0.075, 0.075, 8).translate(x, TOP + 0.037, 0.02), WHITE)
      .add(new THREE.CylinderGeometry(0.077, 0.077, 0.03, 8).translate(x, TOP + 0.042, 0.02), GLASS)
      .add(new THREE.CylinderGeometry(0.083, 0.083, 0.012, 8).translate(x, TOP + 0.08, 0.02), ROOF);
  }
  tower(d, 0.43, -0.2, 0.36);
  hangar(d, -0.43, -0.32, 0.12, 0.16); hangar(d, -0.43, -0.13, 0.12, 0.14);
  return [a, b, c, d].map(k => k.build());
}
