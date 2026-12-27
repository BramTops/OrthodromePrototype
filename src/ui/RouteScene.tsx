import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { airportGeometry, planeModels } from '../globe/world/models';
import { addLights, renderStill } from './AirportPreview';

/** Where a plane is: `at` on the connection (0 = airport a on the left, 1 = b), `loop` = how far along its holding loop. */
export interface PlaneSpot { id: number; type: string; dir: 0 | 1; at: number; loop?: number }

// In units of the 400 x 205 banner, y down. Everything mirrors for airport b.
const W = 400, H = 205, AIRPORT = { x: 60, y: 146, width: 112 }, PARKED = { x: 80, y: 151 }; // parked: in front of the terminal, roughly right for every airport model
const LOOP = { r: 32, depth: 42, y: 82, step: 20, top: 20 }; // holding planes are stacked, `step` apart
const PLANE = 27 * 1.2; // length of every plane type
const TILT = 0.23; // camera height in radians: almost on the ground
const HEADING = 1.25; // nose just short of sideways (PI / 2), to show the wings
const ARC = 'M96 142C130 92 152 34 200 34S270 92 304 142';

/** Soft spot of light behind a plane at the gate, in the colour of a taken gate (--accent). */
function glowTexture() {
  const c = document.createElement('canvas'), ctx = c.getContext('2d')!;
  c.width = c.height = 64;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, alpha] of [[0, 1], [0.4, 0.65], [0.7, 0.2], [1, 0]]) g.addColorStop(at, `rgba(76, 201, 240, ${alpha})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let models: ReturnType<typeof planeModels> | undefined;

interface Shown { mesh: THREE.Mesh; glow: THREE.Sprite; hold: number; ground: number; side: number; y: number; loop: number }

/** Two airports with an arc between them and the planes in the air, holding or parked at an airport. `spots` is read every frame. */
export function RouteScene({ steps: [a, b], spots }: { steps: [number, number]; spots: () => PlaneSpot[] }) {
  const canvas = useRef<HTMLCanvasElement>(null), arc = useRef<SVGPathElement>(null), latest = useRef(spots);
  useEffect(() => { latest.current = spots; });
  useEffect(() => {
    const scene = new THREE.Scene(), light = glowTexture(), material = new THREE.MeshLambertMaterial({ vertexColors: true });
    const camera = new THREE.OrthographicCamera(0, W, 0, -H, -500, 500);
    addLights(scene, -2, 3, 3);
    const airports = [a, b].map((step, i) => {
      const mesh = new THREE.Mesh(airportGeometry(step), material);
      mesh.rotation.set(TILT, -0.2, 0);
      const { min, max } = new THREE.Box3().setFromObject(mesh, true), scale = AIRPORT.width / (max.x - min.x);
      mesh.scale.setScalar(scale);
      mesh.position.set((i ? W - AIRPORT.x : AIRPORT.x) - scale * (min.x + max.x) / 2, -AIRPORT.y, -100);
      scene.add(mesh);
      return mesh;
    });
    models ??= planeModels();
    const shown = new Map<number, Shown>(), path = arc.current!, len = path.getTotalLength();
    let raf = 0, last = performance.now(), drawn = '';
    const frame = () => {
      raf = requestAnimationFrame(frame);
      const now = performance.now(), ease = 1 - Math.exp((last - now) / 200);
      last = now;
      const holding = [0, 0], list = latest.current(); // holding per direction
      for (const [id, s] of shown) if (!list.some(p => p.id === id)) { scene.remove(s.mesh, s.glow); s.glow.material.dispose(); shown.delete(id); }
      for (const p of list) {
        const model = models![p.type];
        if (!model) continue;
        const hold = p.loop === undefined ? 0 : 1, ground = p.at === 0 || p.at === 1 ? 1 : 0, side = p.dir ? -1 : 1;
        const y = hold ? Math.max(LOOP.top, LOOP.y - LOOP.step * holding[p.dir]++) : LOOP.y;
        let s = shown.get(p.id);
        if (!s) {
          shown.set(p.id, s = { mesh: new THREE.Mesh(model.shape, material), glow: new THREE.Sprite(new THREE.SpriteMaterial({ map: light })), hold, ground, side, y, loop: 0 });
          s.glow.scale.set(PLANE * 1.9, PLANE * 1.1, 1);
          scene.add(s.mesh, s.glow);
        }
        // Glides between the arc, the loop and the parking place, and turns around after landing
        s.hold += (hold - s.hold) * ease; s.ground += (ground - s.ground) * ease; s.side += (side - s.side) * ease;
        if (hold) s.y += (y - s.y) * ease;
        s.loop = p.loop ?? 0;
        const on = path.getPointAtLength(p.at * len), p0 = path.getPointAtLength(p.at * len - 1), p1 = path.getPointAtLength(p.at * len + 1);
        // The loop is level: seen from the ground it is a flat oval, entered in the direction of travel at the far side
        const t = s.loop * Math.PI * 2, far = -LOOP.depth * Math.cos(t);
        const loopX = (p.dir ? AIRPORT.x : W - AIRPORT.x) + side * LOOP.r * Math.sin(t), loopY = s.y + far * Math.sin(TILT);
        const parkX = p.at < 0.5 ? PARKED.x : W - PARKED.x;
        const x = on.x + (loopX - on.x) * s.hold + (parkX - on.x) * s.ground, down = on.y + (loopY - on.y) * s.hold + (PARKED.y - on.y) * s.ground;
        const yaw = s.side * HEADING, turn = Math.atan2(side * LOOP.r * Math.cos(t), LOOP.depth * Math.sin(t)) - yaw;
        s.mesh.geometry = model.shape;
        const box = model.shape.boundingBox ?? (model.shape.computeBoundingBox(), model.shape.boundingBox!);
        s.mesh.scale.setScalar(PLANE / (box.max.z - box.min.z));
        s.mesh.position.set(x, -down, 100 + far * s.hold);
        s.glow.position.set(x, -down, 40); // between the airport and the plane
        s.glow.material.opacity = s.ground;
        s.mesh.rotation.set(TILT, yaw + Math.atan2(Math.sin(turn), Math.cos(turn)) * s.hold,
          -Math.atan2(p1.y - p0.y, p1.x - p0.x) * (1 - s.hold) * (1 - s.ground), 'ZXY');
      }
      const state = [...shown.values()].map(({ mesh: m, ground }) => [m.geometry.id, ground, ...m.position, m.rotation.y, m.rotation.z].map(v => Number(v).toFixed(2))).join();
      if (state === drawn) return; // nothing moved, such as while paused
      drawn = state;
      renderStill(canvas.current!, scene, camera);
    };
    renderStill(canvas.current!, scene, camera); // also without planes
    frame();
    return () => {
      cancelAnimationFrame(raf);
      for (const m of airports) m.geometry.dispose();
      for (const s of shown.values()) s.glow.material.dispose();
      light.dispose();
      material.dispose();
    };
  }, [a, b]);
  return (
    <div className="route-hero" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`}><path ref={arc} d={ARC} /></svg>
      <canvas ref={canvas} width={860} height={440} />
    </div>
  );
}
