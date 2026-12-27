import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { airportGeometry, planeModels } from '../globe/world/models';

/** Where a plane is on a connection: `at` (0 = airport a on the left, 1 = b), `loop` = how far along its holding loop, `gate` = how far along its stop (deboarding up to 0.5, then boarding up to 1). */
export interface PlaneSpot { id: number; type: string; dir: 0 | 1; at: number; loop?: number; gate?: number }
/** A plane near one airport. `side`: where the other airport lies, 1 = east. `far`: 0 = on the ground, 1 = where planes come into view. `hold`: it holds or will have to; `loop` is set once it does.
 *  `fix`: `far` of the holding pattern. */
export interface NearbyPlane { id: number; type: string; side: 1 | -1; arriving: boolean; far: number; fix: number; hold: boolean; loop?: number; gate?: number }

// In units of the 400 x 205 banner, y down
const W = 400, H = 205;
const LOOP = { r: 32, depth: 42 };
const PLANE = 27 * 1.2; // length of every plane type
const TILT = 0.23; // camera height in radians: almost on the ground
const HEADING = 1.25; // nose just short of sideways (PI / 2), to show the wings
const PULSES = 6, PULSE_RATE = 1.5; // rings per stop, and at most per second: no flicker at high game speeds

/** Light behind a plane at the gate, in the colour of a taken gate (--accent). `stops`: opacity from the centre outwards. */
function glowTexture(stops: [number, number][]) {
  const c = document.createElement('canvas'), ctx = c.getContext('2d')!;
  c.width = c.height = 128;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, alpha] of stops) g.addColorStop(at, `rgba(76, 201, 240, ${alpha})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let models: ReturnType<typeof planeModels> | undefined;
let renderer: THREE.WebGLRenderer | undefined; // one context for all banners, copied to their canvas

type Point = { x: number; y: number };
/** Where to draw a plane: at `on` (with the slope of its path), circling around `hold`, or standing at `park`. */
interface Placed { id: number; type: string; heading: 1 | -1; on: Point & { slope: number }; hold?: Point & { loop: number }; park?: Point; gate?: number }
interface Shown { mesh: THREE.Mesh; glow: THREE.Sprite; rings: THREE.Sprite[]; gate: number; pulse: number; hold: number; ground: number; heading: number; at: Point; park: Point }

function pointOn(path: SVGPathElement, share: number) {
  const s = share * path.getTotalLength(), { x, y } = path.getPointAtLength(s), p0 = path.getPointAtLength(s - 1), p1 = path.getPointAtLength(s + 1);
  return { x, y, slope: Math.atan((p1.y - p0.y) / (p1.x - p0.x)) };
}

/** Slope for a plane that comes in to land: a shallow glide that levels out at the runway, not nose first down the steep path. `left`: share of the descent still to go. */
const glideSlope = (slope: number, left: number) => slope * 0.5 * left;

/** Draws airports and the planes from `place`, which is read every frame. `glide`: seconds a plane takes to move between its path, the loop and the gate. `shine`: size and strength of the light at the gates. Returns how to stop. */
function animate(canvas: HTMLCanvasElement, airports: THREE.Mesh[], material: THREE.Material, glide: number, shine: number, place: () => Placed[]) {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(0, W, 0, -H, -500, 500), sun = new THREE.DirectionalLight(0xffefd6, 2.1);
  sun.position.set(-2, 3, 3);
  scene.add(sun, new THREE.HemisphereLight(0xe4f3ff, 0x8794ae, 1.65), ...airports);
  const light = glowTexture([[0, 1], [0.4, 0.65], [0.7, 0.2], [1, 0]]), ring = glowTexture([[0.55, 0], [0.82, 1], [1, 0]]);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  models ??= planeModels();
  const shown = new Map<number, Shown>(), ctx = canvas.getContext('2d')!;
  let raf = 0, last = performance.now(), drawn: string | undefined;
  const sprite = (map: THREE.Texture) => new THREE.Sprite(new THREE.SpriteMaterial({ map }));
  const drop = (s: Shown) => { scene.remove(s.mesh, s.glow, ...s.rings); for (const x of [s.glow, ...s.rings]) x.material.dispose(); };
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now(), dt = (now - last) / 1000, ease = 1 - Math.exp(-dt / glide);
    last = now;
    const list = place();
    for (const [id, s] of shown) if (!list.some(p => p.id === id)) { drop(s); shown.delete(id); }
    for (const p of list) {
      const model = models![p.type];
      if (!model) continue;
      const hold = p.hold ? 1 : 0, ground = p.park ? 1 : 0;
      let s = shown.get(p.id);
      if (!s) {
        shown.set(p.id, s = { mesh: new THREE.Mesh(model.shape, material), glow: sprite(light), rings: still ? [] : [sprite(ring), sprite(ring)], gate: 0, pulse: 0, hold, ground, heading: p.heading, at: p.hold ?? p.on, park: p.park ?? p.on });
        s.glow.scale.set(PLANE * 1.9 * shine, PLANE * 1.1 * shine, 1);
        scene.add(s.mesh, s.glow, ...s.rings);
      }
      // Glides between its path, the loop and the parking place, and turns around after landing
      s.hold += (hold - s.hold) * ease; s.ground += (ground - s.ground) * ease; s.heading += (p.heading - s.heading) * ease;
      if (p.hold) s.at = s.hold < 0.05 ? p.hold : { x: s.at.x + (p.hold.x - s.at.x) * ease, y: s.at.y + (p.hold.y - s.at.y) * ease };
      if (p.park) s.park = p.park;
      // The loop is level: seen from the ground it is a flat oval, entered in the direction of travel at the far side
      const t = (p.hold?.loop ?? 0) * Math.PI * 2, far = -LOOP.depth * Math.cos(t);
      const loopX = s.at.x + p.heading * LOOP.r * Math.sin(t), loopY = s.at.y + far * Math.sin(TILT);
      const x = p.on.x + (loopX - p.on.x) * s.hold + (s.park.x - p.on.x) * s.ground, down = p.on.y + (loopY - p.on.y) * s.hold + (s.park.y - p.on.y) * s.ground;
      const yaw = s.heading * HEADING, turn = Math.atan2(p.heading * LOOP.r * Math.cos(t), LOOP.depth * Math.sin(t)) - yaw;
      s.mesh.geometry = model.shape;
      const box = model.shape.boundingBox ?? (model.shape.computeBoundingBox(), model.shape.boundingBox!);
      s.mesh.scale.setScalar(PLANE / (box.max.z - box.min.z));
      s.mesh.position.set(x, -down, 200 + far * s.hold + down / 2 * s.ground); // the front row of parked planes covers the back row
      s.glow.position.set(x, -down, 140); // between the airport and the planes
      s.glow.material.opacity = s.ground * 0.7 * shine;
      // Rings spread out while people get off and close in while they board
      const gate = p.gate ?? 0;
      s.pulse += Math.min(Math.max(0, gate - s.gate) * PULSES, dt * PULSE_RATE);
      s.gate = gate;
      s.rings.forEach((r, i) => {
        const f = (s.pulse + i / 2) % 1, size = PLANE * shine * (0.8 + 1.8 * (gate < 0.5 ? f : 1 - f));
        r.position.copy(s.glow.position);
        r.scale.set(size, size * 0.55, 1);
        r.material.opacity = s.ground * 0.7 * shine * Math.sin(Math.PI * f);
      });
      s.mesh.rotation.set(TILT, yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * s.hold, -p.on.slope * (1 - s.hold) * (1 - s.ground), 'ZXY');
    }
    const state = [...shown.values()].map(({ mesh: m, ground, pulse, gate }) => [m.geometry.id, ground, pulse, gate < 0.5 ? 0 : 1, ...m.position, m.rotation.y, m.rotation.z].map(v => Number(v).toFixed(2))).join();
    if (state === drawn) return; // nothing moved, such as while paused
    drawn = state;
    renderer ??= new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(canvas.width, canvas.height, false);
    renderer.render(scene, camera);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(renderer.domElement, 0, 0);
  };
  frame();
  return () => {
    cancelAnimationFrame(raf);
    for (const m of airports) m.geometry.dispose();
    for (const s of shown.values()) drop(s);
    light.dispose();
    ring.dispose();
    material.dispose();
  };
}

/** Airport of the given width around x, y. */
function airportMesh(step: number, material: THREE.Material, x: number, y: number, width: number) {
  const mesh = new THREE.Mesh(airportGeometry(step), material);
  mesh.rotation.set(TILT, -0.2, 0);
  const { min, max } = new THREE.Box3().setFromObject(mesh, true), scale = width / (max.x - min.x);
  mesh.scale.setScalar(scale);
  mesh.position.set(x - scale * (min.x + max.x) / 2, -y, -150);
  mesh.updateMatrixWorld();
  return mesh;
}
const lambert = () => new THREE.MeshLambertMaterial({ vertexColors: true });

/** The latest `spots`, for a scene that outlives the render. */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useEffect(() => { ref.current = value; });
  return ref;
}

const ROUTE = { x: 60, y: 134, width: 112, park: { x: 80, y: 139 }, hold: 72, step: 20, top: 20 }; // parked: in front of the terminal, roughly right for every airport model; holding planes are stacked, `step` apart

/** Two airports with an arc between them and the planes in the air, holding or parked at an airport. `spots` is read every frame. */
export function RouteScene({ steps: [a, b], spots }: { steps: [number, number]; spots: () => PlaneSpot[] }) {
  const canvas = useRef<HTMLCanvasElement>(null), arc = useRef<SVGPathElement>(null), latest = useLatest(spots);
  useEffect(() => {
    const material = lambert();
    return animate(canvas.current!, [airportMesh(a, material, ROUTE.x, ROUTE.y, ROUTE.width), airportMesh(b, material, W - ROUTE.x, ROUTE.y, ROUTE.width)], material, 0.2, 1, () => {
      const holding = [0, 0]; // per direction
      return latest.current().map(({ id, type, dir, at, loop, gate }) => {
        const on = pointOn(arc.current!, at), left = 2 * (dir ? at : 1 - at);
        if (left < 1) on.slope = glideSlope(on.slope, left);
        return {
          id, type, gate, heading: dir ? -1 : 1, on,
          hold: loop === undefined ? undefined : { x: dir ? ROUTE.x : W - ROUTE.x, y: Math.max(ROUTE.top, ROUTE.hold - ROUTE.step * holding[dir]++), loop },
          park: at === 0 || at === 1 ? { x: at ? W - ROUTE.park.x : ROUTE.park.x, y: ROUTE.park.y } : undefined,
        };
      });
    });
  }, [a, b]);
  return (
    <div className="scene" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`}><path ref={arc} d="M96 130C126 92 154 54 200 54S274 92 304 130" /></svg>
      <canvas ref={canvas} width={860} height={440} />
    </div>
  );
}

// Paths of planes to and from the east, starting on the runway
const LANDING = 'M190 132C240 126 300 90 440 66', TAKEOFF = 'M210 132C260 130 330 116 440 100';
const PORT = { x: [125, 48], hold: 60, step: 18, levels: 3 }; // holding planes: `levels` high on their side, then a second stack closer to the middle

/** Places for planes at an airport in the middle, best one first: a row in front of the terminal, or two staggered rows. */
function stands(gates: number): Point[] {
  const rows = gates > 3 ? 2 : 1;
  return Array.from({ length: gates }, (_, i) => ({ x: W / 2 + (i - (gates - 1) / 2) * 35 / rows, y: ROUTE.y + (rows > 1 && i % 2 ? -4 : 6) }))
    .sort((p, q) => Math.abs(p.x - W / 2) - Math.abs(q.x - W / 2));
}

/** One airport with the planes that come in, hold, stand at a gate or leave. `nearby` is read every frame. */
export function AirportScene({ step, gates, nearby }: { step: number; gates: number; nearby: () => NearbyPlane[] }) {
  const canvas = useRef<HTMLCanvasElement>(null), latest = useLatest(nearby);
  useEffect(() => {
    const material = lambert(), places = stands(gates);
    const paths = [LANDING, TAKEOFF].map(d => { const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); return p; });
    const taken = new Map<number, number>(); // stand of each plane on the ground
    return animate(canvas.current!, [airportMesh(step, material, W / 2, ROUTE.y, ROUTE.width)], material, 0.35, gates > 3 ? 0.65 : 1, () => {
      const list = latest.current(), holding = { '1': 0, '-1': 0 };
      for (const id of taken.keys()) if (!list.some(p => p.id === id && !p.far)) taken.delete(id);
      return list.map(({ id, type, side, arriving, far, fix, hold, loop, gate }) => {
        const on = pointOn(paths[arriving ? 0 : 1], far);
        if (arriving) on.slope = glideSlope(on.slope, far);
        if (side < 0) { on.x = W - on.x; on.slope *= -1; }
        if (!far && !taken.has(id)) {
          const used = new Set(taken.values()), free = places.findIndex((_, i) => !used.has(i));
          taken.set(id, Math.max(0, free));
        }
        const n = hold ? holding[side]++ : 0, stack = Math.min(1, Math.floor(n / PORT.levels));
        return {
          id, type, gate, on, heading: arriving ? -side as 1 | -1 : side,
          // Flies in level until it reaches the loop
          hold: hold ? { x: W / 2 + side * PORT.x[stack] + (loop === undefined ? side * 130 * Math.max(0, far - fix) / (1 - fix) : 0), y: PORT.hold - PORT.step * (n % PORT.levels), loop: loop ?? 0 } : undefined,
          park: far ? undefined : places[taken.get(id)!],
        };
      });
    });
  }, [step, gates]);
  return <div className="scene" aria-hidden="true"><canvas ref={canvas} width={860} height={440} /></div>;
}
