// Presentation only: reads sim state, never changes it. Player actions go through callbacks.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { hasGate, holdShare, goal } from '../sim/rules';
import type { Sim } from '../sim/sim';
import type { PlaneOp } from '../sim/state';
import { groundDays, holdDays } from '../sim/systems/ops';
import type { Airport, Country } from '../sim/types';
import { arcColor, type ColorMode } from './colors';
import { TileLayer } from './tiles';
import { fxOn } from './world/fx';
import type { WorldAssets } from './world/ground';
import { airportModel } from './world/models';
import { World } from './world/World';

export type Selection = { kind: 'airport'; i: number; auto?: boolean /* selected by the game, not the player */ } | { kind: 'route'; id: number } | { kind: 'country'; cc: string } | { kind: 'journey'; path: number[] /* airports, in order */ } | null;

export interface GlobeCallbacks {
  onAirport(i: number): void;
  onRoute(id: number): void;
  onCountry(cc: string): void;
  onEmpty(): void;
  /** A connection was dragged from airport a to b. */
  onConnect(a: number, b: number): void;
  /** Steps of dragging a new connection, for the sounds. */
  onDrag(step: 'grab' | 'snap' | 'unsnap' | 'cancel'): void;
  /** Popup while dragging: `to` = the airport it snapped to, null = still free, `km` from the start. */
  quote(from: number, to: number | null, km: number): { html: string; ok: boolean };
}

/** Matches three.js SphereGeometry UVs, so equirectangular textures line up. */
export function toVec(lat: number, lon: number, r = 1): THREE.Vector3 {
  const phi = ((lon + 180) * Math.PI) / 180, theta = ((90 - lat) * Math.PI) / 180;
  return new THREE.Vector3(-Math.cos(phi) * Math.sin(theta) * r, Math.cos(theta) * r, Math.sin(phi) * Math.sin(theta) * r);
}
export function toLatLon(v: THREE.Vector3): { lat: number; lon: number } {
  const n = v.clone().normalize();
  const lat = 90 - (Math.acos(n.y) * 180) / Math.PI;
  let lon = (Math.atan2(n.z, -n.x) * 180) / Math.PI - 180;
  if (lon < -180) lon += 360;
  return { lat, lon };
}

const ARC_SEGMENTS = 64;
const LOOP_SEGMENTS = 32, LOOP_R = 0.0022, LOOP_LEN = 0.0045; // holding pattern in globe radii: 14 km turns, 29 km straights
const SNAP_PX = 34, UNSNAP_PX = 64; // a dragged connection snaps to an airport this close, and lets go again beyond the second distance
const PULSE_S = 1.4; // airports without connections or with a queue over its limit
const FLIGHT_MS = 1100;
const PLANE_FRAME_MS = 1000 / 30;
const FRAME_MARGIN = 48; // px kept free around framed points inside the free area
const MIN_DIST = 1.06; // manual zoom reaches about 320 km top to bottom looking straight down
const MOVE_KEYS: Record<string, [east: number, north: number]> = { KeyW: [0, 1], KeyA: [-1, 0], KeyS: [0, -1], KeyD: [1, 0] }; // by position, so also right on AZERTY
const MOVE_SPEED = 0.7, MOVE_MAX = 1.2; // radians per second: per globe radius of height, so the speed on screen is the same at every zoom level, and at most
const MOVE_EASE = 7; // higher = starts and stops faster
const FRAME_MIN_DIST = 1.18; // keep more context when automatically framing a selection
const MAX_TILT = 36 * Math.PI / 180, TILT_FROM = 2.1; // 3D world only: full tilt at FRAME_MIN_DIST and closer
const MODELS_FROM = 1.8, MODELS_FULL = 1.66; // 3D world only: camera distances between which 3D models replace the flat icons
// Reused scratch objects so per-frame and per-pointermove code does not allocate
const _c = new THREE.Color(), _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _s = new THREE.Spherical(), _m = new THREE.Matrix4(), _frustum = new THREE.Frustum(), _sphere = new THREE.Sphere();
const C_SEL = new THREE.Color('#ffd166'), C_UNLOCKED = new THREE.Color('#e8f8ff'), C_ALERT = new THREE.Color('#ff3355'),
  C_OVER = new THREE.Color('#ff9f43'), C_SOON = new THREE.Color('#2be3a8'), // briefly overflowing; announced
  C_WHITE = new THREE.Color('#ffffff');
// Map icons on a 24-unit grid, same shapes as the UI icons (ui/icons.tsx): control tower and top-down plane (nose up)
const TOWER_PATH = 'M6 2.5h12l-2 6.5h-8z M9.6 9h4.8v11h-4.8z M5.5 19.5h13v3h-13z';
const PLANE_PATH = 'M12 1.8c.9 0 1.5 1 1.5 2.2v5.3l8 4.6v2.1l-8-2.3v4.6l2.4 1.8v1.7L12 20.9l-3.9 1v-1.7l2.4-1.8v-4.6l-8 2.3V14l8-4.6V4c0-1.2.6-2.2 1.5-2.2z';
const RING_R = 0.0064, RING_IN = 0.645; // countdown circle on the ground: outer radius in globe radii (41 km), inner one as a share of it
const RING_COLORS = { soon: new THREE.Vector3(0.17, 0.89, 0.66), unconnected: new THREE.Vector3(1, 0.82, 0.25), over: new THREE.Vector3(1, 0.82, 0.25), drain: new THREE.Vector3(1, 0.1, 0.2) };
const STATUS_W = 4096, STATUS_H = 2048;
const OVERLAY_W = 2048, OVERLAY_H = 1024, ID_W = 2048, ID_H = 1024;
const BORDER_TOL_SQ = 0.00018 ** 2; // Douglas-Peucker tolerance (~1.1 km) for crisp close-up borders
const BORDER_COLS = 12, BORDER_ROWS = 6; // 72 spatial buckets so off-screen / far-side borders are tightly culled

/** Iterative Douglas-Peucker simplification on 3D globe points. */
function simplifyRing(pts: THREE.Vector3[], tolSq: number): THREE.Vector3[] {
  const n = pts.length;
  if (n <= 3) return pts;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: number[] = [0, n - 1];
  while (stack.length) {
    const b = stack.pop()!, a = stack.pop()!;
    const A = pts[a], B = pts[b];
    const abx = B.x - A.x, aby = B.y - A.y, abz = B.z - A.z;
    const abLenSq = abx * abx + aby * aby + abz * abz;
    let best = -1, bestD2 = tolSq;
    for (let i = a + 1; i < b; i++) {
      const P = pts[i];
      const apx = P.x - A.x, apy = P.y - A.y, apz = P.z - A.z;
      const t = abLenSq > 1e-12 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLenSq)) : 0;
      const dx = apx - t * abx, dy = apy - t * aby, dz = apz - t * abz;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > bestD2) { bestD2 = d2; best = i; }
    }
    if (best >= 0) { keep[best] = 1; stack.push(a, best, best, b); }
  }
  const out: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

/** A thought bubble at an airport, or where a plane is: it stays there, or moves along (`follow`) until the plane lands. */
export interface Bubble { id: number; text: string; at: { i: number } | { plane: number; follow: boolean } }
/** `pos` = where it belongs (null = plane not drawn yet), `fixed` = that no longer changes, `spot` = place of the text around it (null = no room yet, never changes once set), `moved` = frame its plane was last drawn in. */
interface BubbleView { at: Bubble['at']; el: HTMLDivElement; w: number; h: number; pos: THREE.Vector3 | null; fixed: boolean; moved: number; spot: { x: number; y: number } | null; checked: number }
const BUBBLE_CHECK_MS = 250; // looks for a free spot this often, until there is one
const BUBBLE_GAPS = [14, 32, 56, 88]; // px between the place and the text, nearest first
const BUBBLE_SIDES = [[0, -1], [-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1], [0, 1]];

interface AirportModelEntry { step: number; i: number; color: THREE.Color; strength: number }
interface BorderBucket { mesh: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>; sphere: THREE.Sphere }

/** Holding pattern on a route, before one of its airports. Its lines share the materials of the route. */
interface Loop { pts: THREE.Vector3[]; lines: Line2[]; busy: boolean }

interface Arc { id: number; a: number; b: number; pts: THREE.Vector3[]; loops: Loop[]; line: Line2; glow: Line2; edge: Line2 | null; shadow: THREE.Mesh | null; planes: number; trips: number }

export class Globe {
  private renderer: THREE.WebGLRenderer;
  private smaaTarget: THREE.WebGLRenderTarget | null = null;
  private smaaPass: SMAAPass | null = null;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private rig: THREE.PerspectiveCamera; // what the player and fly-to move, always looking straight down; the same object as `camera` for satellite images
  private controls: OrbitControls;
  private earth: THREE.Mesh;
  private overlayCtx: CanvasRenderingContext2D;
  private overlayTex: THREE.CanvasTexture;
  private status: { map: OffscreenCanvas; tex: THREE.Texture } | null = null; // own countries, for the 3D world
  private statusKey = '?';
  private borderBuckets: BorderBucket[] = [];
  private borderMat: THREE.LineBasicMaterial;
  private borderRuns: [number, number, number][][] = []; // per country: [bucketIdx, startVert, endVert][]
  private idMap: Uint8ClampedArray;
  private countryList: Country[];
  private airportModels: AirportModelEntry[] = [];
  private airportModelsDirty = true;
  private airportGeo = new THREE.BufferGeometry();
  private airportMat: THREE.ShaderMaterial;
  private planeGeo = new THREE.BufferGeometry();
  private planeMat: THREE.ShaderMaterial;
  private arcs = new Map<number, Arc>();
  private labelLayer: HTMLDivElement;
  private labels = new Map<number, HTMLDivElement>();
  private labelPos = new Map<number, string>(); // last written transform ('' = hidden), avoids per-frame DOM writes
  private bubbles = new Map<number, BubbleView>();
  private tooltip: HTMLDivElement;
  private airportVecs: THREE.Vector3[];
  private headings: THREE.Vector3[] = []; // which way each airport model faces
  private planeTypes = new Map<number, string>();
  private hidden = new Set<number>(); // airports not drawn and not pickable (out-of-reach countries after the start)
  private fly: { fromDir: THREE.Vector3; toDir: THREE.Vector3; fromDist: number; toDist: number; fx: number; fy: number; tx: number; ty: number; start: number } | null = null;
  private offX = 0; private offY = 0; // px shift of the globe centre to the middle of the area between the panels
  private framed = false; // first framing snaps instead of flying
  private tiles: TileLayer | null = null; // satellite images
  private world: World | null = null; // drawn 3D world
  private overlayKey = '';
  private airportKey = '';
  private labelSelKey = '';
  private lastPlanes = 0;
  private needsRender = true; // scene and camera changes bypass the plane animation cap
  private renderedClock = 0;
  private planeFrame = -1;
  private settleAt = 0;
  profile: { draws: number; renderMs: number } | null = null;
  private moved = false; // the controls also move the camera between frames (mouse wheel), which their update() then no longer reports
  private viewDirty = true; // camera or label set changed, so HTML overlays must be repositioned
  private pendingHover: PointerEvent | null = null;
  private pointer: PointerEvent | null = null; // last one over the globe
  private keys = new Set<string>(); // held movement keys
  private velocity = new THREE.Vector2(); // east, north; 1 = full speed
  private w = 1; private h = 1; // container size, cached so screen() never forces a layout
  private selectedRoutes = new Set<number>();
  private sim: Sim | null = null;
  private clock = 0; // game days incl. fraction, for plane animation
  private raf = 0;
  private down: { x: number; y: number } | null = null;
  /** New connection being dragged; `on` once the pointer really moved, `to` = airport it snapped to (-1 = none). */
  private drag: { from: number; to: number; x: number; y: number; on: boolean } | null = null;
  private dragLine: Line2;
  private snapRing: HTMLDivElement;
  private alertMat: THREE.ShaderMaterial;
  private alertGeo = new THREE.BufferGeometry();
  private rings = new Map<number, THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>>(); // countdown circles, made when first needed
  private alerts = 0; // airports without connections or with a queue over its limit

  constructor(private container: HTMLElement, private airports: Airport[], countries: Country[], private cb: GlobeCallbacks,
    private assets: WorldAssets | null, from: THREE.Vector3 | null, antialias = false) {
    this.countryList = countries;
    // Keep the globe at one pixel per CSS pixel so fill-rate stays fast; MSAA is configured per WebGL context. HTML labels stay native resolution.
    this.renderer = new THREE.WebGLRenderer({ antialias, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 200);
    this.camera.position.copy(from ?? toVec(30, 10, 3.2));
    this.framed = !!from;
    this.rig = assets ? this.camera.clone() : this.camera;
    this.scene.add(this.camera);
    this.controls = new OrbitControls(this.rig, this.renderer.domElement);
    Object.assign(this.controls, { enablePan: false, enableDamping: true, dampingFactor: 0.08, minDistance: MIN_DIST, maxDistance: 9 });
    this.controls.addEventListener('start', () => (this.fly = null));
    this.controls.addEventListener('change', () => (this.moved = true));

    // Lighting follows the camera so the side you look at is always lit
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(-1, 1, 1.5);
    this.camera.add(sun);

    const sphere = new THREE.SphereGeometry(1, assets ? 64 : 128, assets ? 32 : 64);
    if (assets) {
      // The 3D world is drawn first. Then its depth is replaced by this invisible smooth sphere, so mountains never hide
      // borders, routes or airports, while the far side of the globe still does.
      this.earth = new THREE.Mesh(sphere, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }));
      this.earth.renderOrder = 0.9;
      this.earth.onBeforeRender = r => r.clearDepth();
    } else {
      const tex = new THREE.TextureLoader().load('/data/earth.jpg', () => (this.needsRender = true));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      this.earth = new THREE.Mesh(sphere, new THREE.MeshPhongMaterial({ map: tex, shininess: 12, specular: new THREE.Color(0x223344) }));
    }
    this.scene.add(this.earth);
    const redraw = () => (this.needsRender = this.viewDirty = true);

    // Keep fills on the texture, but draw borders at one screen pixel at every zoom.
    const oc = document.createElement('canvas');
    oc.width = OVERLAY_W; oc.height = OVERLAY_H;
    this.overlayCtx = oc.getContext('2d')!;
    this.overlayTex = new THREE.CanvasTexture(oc);
    this.overlayTex.colorSpace = THREE.SRGBColorSpace;
    this.overlayTex.anisotropy = 1;
    if (assets) {
      const map = new OffscreenCanvas(STATUS_W, STATUS_H), tex = new THREE.CanvasTexture(map);
      tex.format = THREE.RGFormat; // red: status, green: ownership only (including mipmaps)
      tex.wrapS = THREE.RepeatWrapping;
      this.status = { map, tex };
      this.world = new World(this.renderer, this.scene, assets, this.overlayTex, tex, redraw); // colours the terrain itself with the overlay
    } else {
      this.tiles = new TileLayer(this.scene, redraw);
      const overlay = new THREE.Mesh(new THREE.SphereGeometry(1.0015, 128, 64),
        new THREE.MeshBasicMaterial({ map: this.overlayTex, transparent: true, depthWrite: false }));
      overlay.renderOrder = 1;
      this.scene.add(overlay);
    }

    const bucketVerts: number[][] = Array.from({ length: BORDER_COLS * BORDER_ROWS }, () => []);
    this.borderMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false });
    for (const country of countries) {
      const runs: [number, number, number][] = [];
      for (const ring of country.rings) {
        const raw = ring.map(([lon, lat]) => toVec(lat, lon, this.radiusAt(lat, lon, 1.0015)));
        const pts = simplifyRing(raw, BORDER_TOL_SQ);
        for (let k = 1; k < pts.length; k++) {
          const p0 = pts[k - 1], p1 = pts[k];
          const mx = (p0.x + p1.x) * 0.5, my = (p0.y + p1.y) * 0.5, mz = (p0.z + p1.z) * 0.5;
          const len = Math.hypot(mx, my, mz) || 1;
          const lat = 90 - (Math.acos(Math.max(-1, Math.min(1, my / len))) * 180) / Math.PI;
          let lon = (Math.atan2(mz, -mx) * 180) / Math.PI - 180;
          if (lon < -180) lon += 360;
          const row = Math.min(BORDER_ROWS - 1, Math.max(0, Math.floor((90 - lat) / (180 / BORDER_ROWS))));
          const col = Math.min(BORDER_COLS - 1, Math.max(0, Math.floor(((lon + 180) % 360) / (360 / BORDER_COLS))));
          const b = row * BORDER_COLS + col;
          const arr = bucketVerts[b];
          const start = arr.length / 3;
          arr.push(p0.x, p0.y, p0.z, p1.x, p1.y, p1.z);
          const last = runs[runs.length - 1];
          if (last && last[0] === b && last[2] === start) last[2] = start + 2;
          else runs.push([b, start, start + 2]);
        }
      }
      this.borderRuns.push(runs);
    }
    for (const verts of bucketVerts) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      geometry.setAttribute('color', new THREE.BufferAttribute(new Uint8Array((verts.length / 3) * 4), 4, true));
      geometry.computeBoundingSphere();
      const mesh = new THREE.LineSegments(geometry, this.borderMat);
      mesh.renderOrder = 1.5;
      mesh.frustumCulled = false; // culled together with horizon test in loop()
      mesh.visible = verts.length > 0;
      this.scene.add(mesh);
      this.borderBuckets.push({ mesh, sphere: geometry.boundingSphere! });
    }

    // Hidden id map for country picking: each country filled with its index as colour
    const ic = document.createElement('canvas');
    ic.width = ID_W; ic.height = ID_H;
    const ictx = ic.getContext('2d', { willReadFrequently: true })!;
    ictx.imageSmoothingEnabled = false;
    countries.forEach((c, idx) => {
      ictx.fillStyle = `rgb(${(idx + 1) & 255},${(idx + 1) >> 8},0)`;
      this.tracePath(ictx, c, ID_W, ID_H);
      ictx.fill('evenodd');
    });
    this.idMap = ictx.getImageData(0, 0, ID_W, ID_H).data;

    // Atmosphere rim glow
    const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.08, 64, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      vertexShader: 'varying vec3 vN; void main(){ vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec3 vN; void main(){ float i = pow(max(0.0, 0.62 - dot(vN, vec3(0,0,1.0))), 2.5); gl_FragColor = vec4(0.35,0.65,1.0,1.0) * i * 1.6; }',
    }));
    if (!assets) this.scene.add(atmosphere);

    // Stars
    const sp = new Float32Array(1500 * 3);
    for (let i = 0; i < 1500; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(60 + Math.random() * 40);
      sp.set([v.x, v.y, v.z], i * 3);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(sp, 3));
    this.scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.2, sizeAttenuation: false, transparent: true, opacity: 0.8 })));

    // Airports as round points with per-point size and colour
    this.airportVecs = airports.map(a => toVec(a.lat, a.lon, this.radiusAt(a.lat, a.lon, 1.003)));
    const ap = new Float32Array(airports.length * 3);
    this.airportVecs.forEach((v, i) => ap.set([v.x, v.y, v.z], i * 3));
    // Facing roughly south, towards the leaning camera, each turned a little differently
    if (assets) this.headings = this.airportVecs.map((v, i) => {
      const up = v.clone().normalize(), south = new THREE.Vector3(0, -1, 0).addScaledVector(up, up.y).normalize();
      return south.applyAxisAngle(up, (((i * 0.618) % 1) - 0.5) * 1.1);
    });
    this.airportGeo.setAttribute('position', new THREE.BufferAttribute(ap, 3));
    this.airportGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(airports.length * 3), 3));
    this.airportGeo.setAttribute('size', new THREE.BufferAttribute(new Float32Array(airports.length), 1));
    this.airportGeo.setAttribute('angle', new THREE.BufferAttribute(new Float32Array(airports.length), 1));
    this.airportMat = this.pointMaterial(TOWER_PATH, 3, 30);
    const apts = new THREE.Points(this.airportGeo, this.airportMat);
    apts.renderOrder = 3;
    this.scene.add(apts);

    // Pulsing halo below airports without connections or with a queue over its limit: yellow (on = 1), or red once it costs reputation (on = 2). No depth test: the ground would cut off half of it when the camera leans
    this.alertGeo.setAttribute('position', this.airportGeo.getAttribute('position'));
    this.alertGeo.setAttribute('on', new THREE.BufferAttribute(new Float32Array(airports.length), 1));
    this.alertMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, uniforms: { px: { value: 50 }, t: { value: 0 } },
      vertexShader: `attribute float on; uniform float px; varying vec3 c; void main(){ gl_PointSize = px;
        c = on > 1.5 ? vec3(1.0, 0.1, 0.2) : vec3(1.0, 0.82, 0.25);
        gl_Position = on > 0.5 && dot(position, cameraPosition) > 1.0 ? projectionMatrix * modelViewMatrix * vec4(position, 1.0) : vec4(2.0, 2.0, 2.0, 1.0); }`,
      fragmentShader: `uniform float t; varying vec3 c; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0;
        float glow = (1.0 - smoothstep(0.15, 0.75, r)) * (0.5 + 0.4 * cos(t * 6.2832));
        float ring = (1.0 - smoothstep(0.0, 0.1, abs(r - 0.25 - 0.65 * t))) * (1.0 - t);
        float a = max(glow, ring); if (a < 0.01) discard; gl_FragColor = vec4(c, a); }`,
    });
    const halos = new THREE.Points(this.alertGeo, this.alertMat);
    halos.renderOrder = 2.8;
    halos.frustumCulled = false;
    this.scene.add(halos);

    this.dragLine = new Line2(new LineGeometry(), new LineMaterial({ linewidth: 4, transparent: true, depthWrite: false }));
    this.dragLine.renderOrder = 2.9;
    this.dragLine.frustumCulled = false;
    this.dragLine.visible = false;
    this.scene.add(this.dragLine);

    const maxPlanes = 4000;
    this.planeGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxPlanes * 3), 3));
    this.planeGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(maxPlanes * 3).fill(1), 3));
    this.planeGeo.setAttribute('size', new THREE.BufferAttribute(new Float32Array(maxPlanes).fill(0.02), 1));
    this.planeGeo.setAttribute('angle', new THREE.BufferAttribute(new Float32Array(maxPlanes), 1));
    this.planeGeo.setDrawRange(0, 0);
    this.planeMat = this.pointMaterial(PLANE_PATH, 11, 26);
    const planes = new THREE.Points(this.planeGeo, this.planeMat);
    planes.renderOrder = 4;
    planes.frustumCulled = false;
    this.scene.add(planes);

    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'globe-labels';
    container.appendChild(this.labelLayer);
    this.tooltip = document.createElement('div');
    this.tooltip.className = 'globe-tooltip';
    this.snapRing = document.createElement('div');
    this.snapRing.className = 'globe-snap';
    container.append(this.snapRing, this.tooltip);

    const el = this.renderer.domElement;
    // Capture phase: runs before the camera controls see the event, so dragging from an own airport does not turn the globe
    el.addEventListener('pointerdown', e => {
      this.down = { x: e.clientX, y: e.clientY };
      if (e.button !== 0 || !e.isPrimary) return;
      const from = this.pickAirport(e.offsetX, e.offsetY);
      if (!this.sim?.unlocked.has(from)) return;
      this.drag = { from, to: -1, x: e.offsetX, y: e.offsetY, on: false };
      this.controls.enableRotate = false;
    }, true);
    el.addEventListener('pointercancel', () => { this.down = null; this.endDrag(); });
    el.addEventListener('pointerup', e => {
      const d = this.drag;
      if (d?.on) {
        d.x = e.offsetX; d.y = e.offsetY;
        this.dragUpdate();
      }
      this.endDrag();
      if (d?.on) {
        this.down = null;
        if (d.to >= 0) this.cb.onConnect(d.from, d.to);
        else this.cb.onDrag('cancel');
        return;
      }
      if (this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5) this.click(e);
      this.down = null;
    });
    el.addEventListener('pointermove', e => (this.pendingHover = this.pointer = e)); // picked once per frame in loop()
    el.addEventListener('pointerleave', () => { this.pendingHover = this.pointer = null; if (!this.drag) this.tooltip.style.display = 'none'; });
    window.addEventListener('resize', this.resize);
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp);
    window.addEventListener('blur', this.releaseKeys);
    this.resize();
    this.loop();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp);
    window.removeEventListener('blur', this.releaseKeys);
    this.tiles?.dispose();
    this.world?.dispose();
    for (const b of this.borderBuckets) b.mesh.geometry.dispose();
    this.borderMat.dispose();
    this.smaaPass?.dispose();
    this.smaaTarget?.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss(); // switching the map style or MSAA makes a new context; browsers allow only a few at once
    this.container.innerHTML = '';
  }

  /** Where the camera is, to continue there with another map style. */
  get viewpoint(): THREE.Vector3 { return this.rig.position.clone(); }

  /** Radius for things lying on the ground: draped over the 3D terrain, or a fixed height above the smooth satellite globe. */
  private radiusAt(lat: number, lon: number, flat: number) { return this.assets ? 1.0004 + this.assets.riseAt(lat, lon) : flat; }

  private tilt(dist: number) { return this.world ? MAX_TILT * (1 - THREE.MathUtils.smoothstep(dist, FRAME_MIN_DIST, TILT_FROM)) : 0; }

  /** Leans the drawn camera back around the ground point the rig looks at, keeping its distance to that point. */
  private lean() {
    if (this.camera === this.rig) return;
    const dist = this.rig.position.length(), a = this.tilt(dist) * (1 - this.introBlend);
    _v.set(1, 0, 0).applyQuaternion(this.rig.quaternion);
    _q.setFromAxisAngle(_v, a);
    this.camera.quaternion.copy(this.rig.quaternion).premultiply(_q);
    _v.copy(this.rig.position).divideScalar(dist);
    this.camera.position.copy(_v).multiplyScalar(dist - 1).applyQuaternion(_q).add(_v);
  }

  /** Icon texture: red = fill, green = dark outline (so icons read on any ground). */
  private iconTexture(path: string) {
    const n = 64, c = document.createElement('canvas');
    c.width = c.height = n;
    const ctx = c.getContext('2d')!, p = new Path2D(path);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, n, n);
    ctx.setTransform(n / 28, 0, 0, n / 28, (2 * n) / 28, (2 * n) / 28); // 24-grid plus 2 units margin for the outline
    ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = ctx.fillStyle = '#0f0';
    ctx.stroke(p); ctx.fill(p);
    ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = '#f00'; ctx.fill(p);
    const tex = new THREE.CanvasTexture(c);
    tex.flipY = false; // gl_PointCoord runs top-down, like the canvas
    return tex;
  }

  /** Countdown circle painted on the ground around airport i, following the terrain and filling clockwise from the north. Drawn with the
   *  opaque things, between the ground and the trees and buildings (0.2), so those cover it; no depth test, otherwise slopes would cut parts off. */
  private makeRing(i: number) {
    const g = new THREE.RingGeometry(RING_IN * 0.95, 1, 96, 4), pos = g.getAttribute('position');
    const up = this.airportVecs[i].clone().normalize(), east = new THREE.Vector3(0, 1, 0).cross(up).normalize(), north = up.clone().cross(east);
    g.setAttribute('at', pos.clone());
    for (let k = 0; k < pos.count; k++) {
      const v = up.clone().addScaledVector(east, pos.getX(k) * RING_R).addScaledVector(north, pos.getY(k) * RING_R), { lat, lon } = toLatLon(v);
      v.setLength(this.radiusAt(lat, lon, 1.003));
      pos.setXYZ(k, v.x, v.y, v.z);
    }
    g.computeBoundingSphere();
    const ring = new THREE.Mesh(g, new THREE.ShaderMaterial({
      blending: THREE.CustomBlending, blendSrcAlpha: THREE.OneFactor, depthWrite: false, depthTest: false,
      uniforms: { share: { value: 0 }, c: { value: null } },
      vertexShader: 'attribute vec3 at; varying vec2 p; void main(){ p = at.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float share; uniform vec3 c; varying vec2 p;
        void main(){ float r = length(p), w = fwidth(r) * 1.5;
          float a = smoothstep(${RING_IN}, ${RING_IN} + w, r) * (1.0 - smoothstep(1.0 - w, 1.0, r)); if (a < 0.01) discard;
          float turn = fract(atan(p.x, p.y) / 6.2832);
          float full = share >= 1.0 ? 1.0 : clamp(0.5 - (turn - share) * 6.2832 * r / w, 0.0, 1.0);
          gl_FragColor = vec4(mix(vec3(0.03, 0.05, 0.09), c, full), a * mix(0.5, 0.85, full)); }`,
    }));
    ring.renderOrder = 0.19;
    this.scene.add(ring);
    return ring;
  }

  /** Point sprites showing an icon, tinted per point; `angle` turns it clockwise on screen (radians, 0 = nose up). */
  private pointMaterial(path: string, minPx: number, maxPx: number) {
    return new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { scale: { value: 1 }, show: { value: 1 }, map: { value: this.iconTexture(path) } },
      vertexShader: `attribute float size; attribute vec3 color; attribute float angle; varying vec3 vC; varying float vA; uniform float scale; uniform float show;
        void main(){ vC = color; vA = angle; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size <= 0.0 ? 0.0 : clamp(size * scale / -mv.z, ${minPx.toFixed(1)}, ${maxPx.toFixed(1)}) * show; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec3 vC; varying float vA;
        void main(){ vec2 c = gl_PointCoord - 0.5; float s = sin(vA), k = cos(vA);
          vec4 t = texture2D(map, vec2(k * c.x + s * c.y, -s * c.x + k * c.y) + 0.5);
          float a = max(t.r, t.g); if (a < 0.03) discard;
          gl_FragColor = vec4(mix(vec3(0.02, 0.04, 0.08), vC, t.r / a), a); }`,
    });
  }

  private introCamera() {
    const dx = this.w * 0.65;
    const chord = Math.hypot(dx, this.h);
    const focal = this.h / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    const originalRadius = Math.min(chord * 1.6, this.h * 3.3);
    const distance = 1 + 2 * (Math.hypot(1, focal / originalRadius) - 1);
    const radius = focal / Math.sqrt(distance ** 2 - 1);

    // Keep the same Earth coverage as the lower orbit while looking farther down.
    // Sample horizontal strips to account for the more curved horizon at this altitude.
    const coverage = (r: number, offset: number) => {
      const cx = this.w * 0.395 + this.h * offset, cy = this.h / 2 + dx * offset;
      let area = 0;
      for (let i = 0; i < 64; i++) {
        const y = this.h * (i + 0.5) / 64 - cy;
        const half = Math.sqrt(Math.max(0, r * r - y * y));
        area += Math.max(0, Math.min(this.w, cx + half) - Math.max(0, cx - half));
      }
      return area;
    };
    const target = coverage(originalRadius, Math.sqrt((originalRadius / chord) ** 2 - 0.25));
    let low = 0, high = radius / chord;
    for (let i = 0; i < 16; i++) {
      const mid = (low + high) / 2;
      if (coverage(radius, mid) > target) low = mid;
      else high = mid;
    }
    const offset = (low + high) / 2;
    return { distance, x: this.h * offset - this.w * 0.105, y: dx * offset };
  }

  private resize = () => {
    const w = this.w = this.container.clientWidth, h = this.h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.smaaTarget?.setSize(w, h);
    this.smaaPass?.setSize(w, h);
    this.camera.aspect = w / h;
    const ins = this.insets();
    this.offX = (ins.left - ins.right) / 2; this.offY = (ins.top - ins.bottom) / 2;
    if (this.intro) {
      const { distance, x, y } = this.introCamera();
      this.fly = null;
      this.rig.position.setLength(distance);
      this.offX = x;
      this.offY = y;
    }
    this.applyOffset();
    const scale = (h * 0.5) / Math.tan((this.camera.fov * Math.PI) / 360);
    this.airportMat.uniforms.scale.value = scale;
    this.planeMat.uniforms.scale.value = scale;
    for (const a of this.arcs.values()) {
      (a.line.material as LineMaterial).resolution.set(w, h);
      (a.glow.material as LineMaterial).resolution.set(w, h);
    }
    this.needsRender = this.viewDirty = true;
  };

  private tracePath(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, c: Country, w: number, h: number) {
    ctx.beginPath();
    for (const ring of c.rings) {
      ring.forEach(([lon, lat], k) => {
        const x = ((lon + 180) / 360) * w, y = ((90 - lat) / 180) * h;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
  }

  /** Paints which countries are the player's (white), in reach (dark grey) or locked (black). Everything is white before the start. */
  private drawStatus(status: Map<string, string>, started: boolean) {
    const { map, tex } = this.status!, ctx = map.getContext('2d')!;
    ctx.fillStyle = started ? '#000' : '#fff';
    ctx.fillRect(0, 0, STATUS_W, STATUS_H);
    if (started) {
      const paint = (s: string, color: string, edge: number) => {
        ctx.fillStyle = ctx.strokeStyle = color; ctx.lineWidth = edge; ctx.lineJoin = 'round';
        for (const c of this.countryList) if (status.get(c.cc) === s) { this.tracePath(ctx, c, STATUS_W, STATUS_H); ctx.fill('evenodd'); if (edge) ctx.stroke(); }
      };
      paint('owned', '#fff', 5); // over the coast, which is finer in the terrain than in the country shapes; neighbours cover the rest
      paint('available', '#580000', 0);
      paint('locked', '#000', 0);
    }
    tex.needsUpdate = true;
    this.world!.setStatus((mask, w, h) => {
      if (!started) mask.fillRect(0, 0, w, h);
      else for (const c of this.countryList) if (status.get(c.cc) === 'owned') {
        this.tracePath(mask, c, w, h);
        mask.fill('evenodd'); mask.stroke();
      }
    });
    this.viewDirty = true;
  }

  /** The switches in world/fx.ts changed. */
  applyFx() { this.world?.applyFx(); this.overlayKey = ''; this.needsRender = this.viewDirty = true; }

  // ---------- state sync ----------

  setSmaa(on: boolean) {
    if (on) {
      if (!this.smaaPass) {
        // Single-sampled RGBA8 target (SMAA replaces MSAA; disable depth/stencil resolves to avoid slow ANGLE/D3D11 depth blits).
        this.smaaTarget = new THREE.WebGLRenderTarget(this.w, this.h, {
          stencilBuffer: false,
          resolveDepthBuffer: false,
          resolveStencilBuffer: false,
          storeMultisampledDepthBuffer: false,
          storeMultisampledStencilBuffer: false,
        });
        const pass = new SMAAPass();
        pass.renderToScreen = true;
        // SMAA edges (0/1) and 8-bit area weights fit in RGBA8, halving intermediate bandwidth vs Three.js's HalfFloatType default.
        const internals = pass as unknown as { _edgesRT?: THREE.WebGLRenderTarget; _weightsRT?: THREE.WebGLRenderTarget };
        if (internals._edgesRT) internals._edgesRT.texture.type = THREE.UnsignedByteType;
        if (internals._weightsRT) internals._weightsRT.texture.type = THREE.UnsignedByteType;
        pass.setSize(this.w, this.h);
        this.smaaPass = pass;
        // SMAAPass decodes its lookup PNGs asynchronously; redraw once they are ready when the globe is idle.
        setTimeout(() => { this.needsRender = true; }, 50);
      }
    } else if (this.smaaPass || this.smaaTarget) {
      this.smaaPass?.dispose();
      this.smaaTarget?.dispose();
      this.smaaPass = null;
      this.smaaTarget = null;
    }
    this.needsRender = true;
  }

  setClock(days: number) { this.clock = days; }

  update(sim: Sim, sel: Selection, mode: ColorMode) {
    this.sim = sim;
    const selCountry = sel?.kind === 'country' ? sel.cc : '';
    this.selectedRoutes = new Set(sel?.kind === 'route' ? [sel.id] : sel?.kind === 'journey' ? sim.routesOn(sel.path).flatMap(r => r?.id ?? []) : []);
    const selEnds = new Set(sel?.kind === 'airport' ? [sel.i] : sel?.kind === 'journey' ? sel.path : sim.routes.flatMap(r => (this.selectedRoutes.has(r.id) ? [r.a, r.b] : [])));

    const upcoming = new Set(sim.upcoming.map(u => u.i));
    // Country statuses only change when airports/countries are unlocked or range changes
    const stateKey = `${sim.started}|${[...sim.unlocked].join(',')}|${[...sim.ownedCountries].join(',')}|${sim.reach()}|${[...sim.state.runways].join(';')}|${[...upcoming].join(',')}`;
    const over = new Map<number, 'unconnected' | 'over' | 'drain'>([...sim.unconnected().map(i => [i, 'unconnected'] as const), ...sim.overflowing()]);
    this.alerts = over.size;
    const counting = new Map<number, keyof typeof RING_COLORS>([...[...upcoming].map(i => [i, 'soon'] as const), ...over]);
    for (const [i, ring] of this.rings) if (ring.visible !== counting.has(i)) { ring.visible = counting.has(i); this.needsRender = true; }
    for (const [i, kind] of counting) {
      let ring = this.rings.get(i);
      if (!ring) this.rings.set(i, ring = this.makeRing(i));
      const u = ring.material.uniforms, share = sim.countdown(i, kind), color = RING_COLORS[kind];
      if (u.share.value !== share || u.c.value !== color) { u.share.value = share; u.c.value = color; this.needsRender = true; }
    }
    this.planeTypes = new Map(sim.planes.map(p => [p.id, p.type]));
    const akey = `${stateKey}|${[...upcoming].map(i => sim.buildPhase(i)).join()}|${[...sim.state.gates].join(';')}|${[...selEnds]}|${sim.started ? '' : selCountry}|${[...over].join(';')}`;
    const okey = `${stateKey}|${selCountry}`;
    const status = akey !== this.airportKey || okey !== this.overlayKey
      ? new Map(this.countryList.map(c => [c.cc, sim.started ? sim.countryStatus(c.cc) : 'locked'])) : null;
    // Before the start, the selected country's start airports are shown as if unlocked
    const preview = new Set(!sim.started && selCountry ? sim.startAirports(selCountry) : []);
    if (status) this.needsRender = true;

    // Countries overlay, only redrawn when something changed
    if (status && okey !== this.overlayKey) {
      this.overlayKey = okey;
      const skey = sim.started ? [...status.values()].join() : '';
      if (this.world && this.statusKey !== skey) { this.statusKey = skey; this.drawStatus(status, sim.started); }
      const dims = this.world && fxOn('locked'); // then the terrain shader shows what is locked
      const ctx = this.overlayCtx;
      ctx.clearRect(0, 0, OVERLAY_W, OVERLAY_H);
      const colorAttrs = this.borderBuckets.map(b => b.mesh.geometry.getAttribute('color') as THREE.BufferAttribute);
      const tint = new THREE.Color();
      for (const [index, c] of this.countryList.entries()) {
        const s = status.get(c.cc)!;
        this.tracePath(ctx, c, OVERLAY_W, OVERLAY_H);
        ctx.fillStyle = c.cc === selCountry ? 'rgba(255,209,102,0.28)'
          : !sim.started ? 'rgba(0,0,0,0)'
          : s === 'owned' ? (dims ? 'rgba(0,0,0,0)' : 'rgba(76,201,240,0.16)') : s === 'available' ? (dims ? 'rgba(255,209,102,0.05)' : 'rgba(255,209,102,0.10)') : dims ? 'rgba(0,0,0,0)' : 'rgba(0,8,20,0.32)';
        ctx.fill('evenodd');
        const selected = c.cc === selCountry;
        tint.setHex(selected ? 0xffd166 : s === 'owned' ? 0x8cdcff : 0xe6edf5);
        const alpha = selected ? 0.85 : s === 'owned' ? 0.65 : 0.24;
        for (const [b, start, end] of this.borderRuns[index]) {
          const attr = colorAttrs[b];
          for (let v = start; v < end; v++) attr.setXYZW(v, tint.r, tint.g, tint.b, alpha);
        }
      }
      for (const attr of colorAttrs) attr.needsUpdate = true;
      this.overlayTex.needsUpdate = true;
    }

    // Airports
    if (status && akey !== this.airportKey) {
      this.airportKey = akey;
      this.hidden.clear();
      const col = this.airportGeo.getAttribute('color') as THREE.BufferAttribute;
      const size = this.airportGeo.getAttribute('size') as THREE.BufferAttribute;
      const on = this.alertGeo.getAttribute('on') as THREE.BufferAttribute;
      const models = this.world?.symbols.airports;
      if (models) { this.airportModels = []; this.airportModelsDirty = true; }
      this.airports.forEach((a, i) => {
        let c: THREE.Color, s: number;
        if (selEnds.has(i)) { c = C_SEL; s = 0.045; }
        else if (over.has(i)) { c = over.get(i) === 'drain' ? C_ALERT : C_OVER; s = 0.045; }
        else if (sim.unlocked.has(i) || preview.has(i)) { c = C_UNLOCKED; s = a.large ? 0.04 : 0.032; }
        else if (upcoming.has(i)) { c = C_SOON; s = 0.03; }
        else { c = C_UNLOCKED; s = 0; this.hidden.add(i); } // owner: invisible until announced
        const icon = models ? _c.copy(c).convertLinearToSRGB() : c; // the icon shader skips this step, too dark on the 3D world
        col.setXYZ(i, icon.r, icon.g, icon.b);
        size.setX(i, s);
        on.setX(i, over.has(i) ? (over.get(i) === 'drain' ? 2 : 1) : 0);
        const open = sim.unlocked.has(i) || preview.has(i);
        if (models && s) this.airportModels.push({
          step: airportModel(sim.gates(i).total, i, sim.buildPhase(i)), i,
          color: c, strength: c === C_ALERT ? 0.35 : open ? 0 : 0.18,
        });
      });
      this.world?.setPorts(this.airportModels, this.airportVecs, this.headings, this.airports.length);
      col.needsUpdate = true; size.needsUpdate = true; on.needsUpdate = true;
    }

    // Route arcs
    const alive = new Set<number>();
    for (const r of sim.routes) {
      alive.add(r.id);
      let arc = this.arcs.get(r.id);
      if (!arc) { arc = this.makeArc(r.id, r.a, r.b, r.dist); this.needsRender = true; }
      const st = sim.routeStats.get(r.id);
      const cap2 = (st?.capacity ?? 0) * 2;
      const value = !st ? 0 : mode === 'saturation' ? (cap2 ? st.carried / cap2 : 0)
        : mode === 'profit' ? st.revenue - st.cost : cap2 ? st.desired / cap2 : 0;
      const selected = this.selectedRoutes.has(r.id);
      const lm = arc.line.material as LineMaterial, gm = arc.glow.material as LineMaterial;
      const color = arcColor(mode, value);
      const width = selected ? 4.5 : 1.6 + Math.min(3, cap2 / 300);
      const trips = st?.roundTrips ?? 0;
      if (gm.color.equals(color) && lm.linewidth === width && arc.glow.visible === selected
        && arc.planes === r.planes.length && arc.trips === trips) continue;
      this.needsRender = true;
      arc.planes = r.planes.length;
      arc.trips = trips;
      lm.color.copy(color);
      if (selected) lm.color.lerp(C_WHITE, 0.35);
      lm.linewidth = width;
      if (arc.edge) { const em = arc.edge.material as LineMaterial; em.linewidth = width + 2.5; }
      gm.color.copy(color);
      arc.glow.visible = selected;
    }
    for (const [id, arc] of this.arcs) if (!alive.has(id)) {
      this.needsRender = true;
      this.scene.remove(arc.line, arc.glow);
      if (arc.edge) this.scene.remove(arc.edge); // shares the geometry of the line
      if (arc.shadow) { this.scene.remove(arc.shadow); arc.shadow.geometry.dispose(); }
      arc.line.geometry.dispose(); arc.glow.geometry.dispose();
      for (const l of [arc.line, arc.glow, arc.edge]) (l?.material as LineMaterial | undefined)?.dispose(); // the loops share these
      for (const l of arc.loops) { this.scene.remove(...l.lines); l.lines[0].geometry.dispose(); }
      this.arcs.delete(id);
    }

    // Labels for unlocked airports
    let labelsChanged = false;
    for (const i of [...sim.unlocked, ...upcoming]) if (!this.labels.has(i)) {
      const d = document.createElement('div');
      d.className = 'globe-label';
      this.labelLayer.appendChild(d);
      this.labels.set(i, d);
      this.viewDirty = labelsChanged = true;
    }
    for (const [i, d] of this.labels) {
      const text = this.airports[i].iata + (upcoming.has(i) ? ` · ${sim.dateText(sim.upcoming.find(u => u.i === i)!.day)}` : '');
      if (d.textContent !== text) { d.textContent = text; d.classList.toggle('soon', upcoming.has(i)); }
    }
    const labelSelKey = [...selEnds].join();
    if (labelsChanged || labelSelKey !== this.labelSelKey) {
      this.labelSelKey = labelSelKey;
      for (const [i, d] of this.labels) d.classList.toggle('sel', selEnds.has(i));
    }
  }

  private arcPoints(a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3[] {
    const ra = a.length(), rb = b.length();
    const A = a.clone().normalize(), Bv = b.clone().normalize();
    const w = A.angleTo(Bv), h = 0.004 + 0.22 * (w / Math.PI);
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= ARC_SEGMENTS; k++) {
      const t = k / ARC_SEGMENTS;
      const p = w < 1e-6 ? A.clone()
        : A.clone().multiplyScalar(Math.sin((1 - t) * w)).add(Bv.clone().multiplyScalar(Math.sin(t * w))).divideScalar(Math.sin(w));
      pts.push(p.normalize().multiplyScalar(ra + (rb - ra) * t + h * Math.sin(Math.PI * t)));
    }
    return pts;
  }

  /** Racetrack that starts and ends on the route, at the holding point before its end (dir 0) or start (dir 1), away from the airport. */
  private loopPoints(pts: THREE.Vector3[], km: number, dir: 0 | 1): THREE.Vector3[] {
    const way = dir ? [...pts].reverse() : pts, f = (1 - holdShare(km)) * ARC_SEGMENTS, i = Math.min(ARC_SEGMENTS - 1, Math.floor(f));
    const fix = way[i].clone().lerp(way[i + 1], f - i), up = fix.clone().normalize();
    const ahead = way[i + 1].clone().sub(way[i]).projectOnPlane(up).normalize(), right = ahead.clone().cross(up);
    const scale = Math.min(1, km / 150), r = LOOP_R * scale, len = LOOP_LEN * scale, turn = Math.PI * r, all = 2 * (turn + len);
    return Array.from({ length: LOOP_SEGMENTS + 1 }, (_, k) => {
      let s = (k / LOOP_SEGMENTS) * all, x: number, y: number; // x to the right, y ahead
      if (s < turn) { x = r - r * Math.cos(s / r); y = r * Math.sin(s / r); }
      else if ((s -= turn) < len) { x = 2 * r; y = -s; }
      else if ((s -= len) < turn) { x = r + r * Math.cos(s / r); y = -len - r * Math.sin(s / r); }
      else { x = 0; y = s - turn - len; }
      return fix.clone().addScaledVector(right, x).addScaledVector(ahead, y);
    });
  }

  private makeArc(id: number, a: number, b: number, km: number): Arc {
    const pts = this.arcPoints(this.airportVecs[a], this.airportVecs[b]);
    const flat = pts.flatMap(p => [p.x, p.y, p.z]);
    const res = new THREE.Vector2(this.container.clientWidth, this.container.clientHeight);
    const mk = (width: number, opacity: number, additive: boolean) => {
      const g = new LineGeometry(); g.setPositions(flat);
      const m = new LineMaterial({ color: 0xffffff, linewidth: width, transparent: true, opacity, depthWrite: false, resolution: res });
      if (additive) m.blending = THREE.AdditiveBlending;
      const l = new Line2(g, m); l.renderOrder = additive ? 2 : 2.5;
      this.scene.add(l);
      return l;
    };
    const line = mk(2, 0.95, false);
    let edge: Line2 | null = null, shadow: THREE.Mesh | null = null;
    if (this.world) { // dark edge and ground shadow lift routes off the drawn world
      const m = (line.material as LineMaterial).clone();
      m.color.set('#06121f'); m.linewidth = 4.5;
      edge = new Line2(line.geometry, m); edge.renderOrder = 2.4;
      shadow = this.world.symbols.routeShadow(pts);
      this.scene.add(edge, shadow);
    }
    const loops = ([0, 1] as const).map((dir): Loop => {
      const loop = this.loopPoints(pts, km, dir), g = new LineGeometry().setPositions(loop.flatMap(p => [p.x, p.y, p.z]));
      const lines = [line, ...(edge ? [edge] : [])].map(l => {
        const m = new Line2(g, l.material);
        m.renderOrder = l.renderOrder; m.visible = false;
        this.scene.add(m);
        return m;
      });
      return { pts: loop, lines, busy: false };
    });
    const arc: Arc = { id, a, b, pts, loops, planes: 0, trips: 0, line, glow: mk(16, this.world ? 0.14 : 0.35, true), edge, shadow };
    this.arcs.set(id, arc);
    return arc;
  }

  // ---------- camera ----------

  private applyOffset() {
    this.camera.setViewOffset(this.w, this.h, -this.offX, -this.offY, this.w, this.h);
  }

  /** Free screen area between the HTML panels, read from the DOM so it follows window size and the open card. */
  private insets() {
    const c = this.container.getBoundingClientRect();
    let left = 0, right = 0, bottom = 0;
    document.querySelectorAll('.panel.left').forEach(e => (left = Math.max(left, e.getBoundingClientRect().right - c.left)));
    const start = document.querySelector('.start')?.getBoundingClientRect();
    if (start) {
      if (start.width > c.width / 2) bottom = c.bottom - start.top;
      else left = start.right - c.left;
    }
    document.querySelectorAll('.panel.right').forEach(e => (right = Math.max(right, c.right - e.getBoundingClientRect().left)));
    document.querySelectorAll('.bottombar').forEach(e => (bottom = Math.max(bottom, c.bottom - e.getBoundingClientRect().top)));
    return { left, right, top: 0, bottom }; // the map button at the top is small enough to ignore
  }

  private flyTo(dir: THREE.Vector3, dist: number, ox: number, oy: number, instant: boolean) {
    this.fly = { fromDir: this.rig.position.clone().normalize(), toDir: dir.clone().normalize(), fromDist: this.rig.position.length(), toDist: dist,
      fx: this.offX, fy: this.offY, tx: ox, ty: oy, start: performance.now() };
    if (instant) { this.rig.position.copy(dir).setLength(dist); this.offX = ox; this.offY = oy; this.applyOffset(); this.fly = null; this.needsRender = this.viewDirty = true; }
  }

  /**
   * Camera that fits all points into the area between the panels. The camera keeps looking at the globe centre; the centre is
   * shifted to the middle of the free area with a view offset, and the distance is solved so every point projects inside it.
   */
  private frame(pts: THREE.Vector3[]) {
    if (!pts.length) return;
    const ins = this.insets();
    const hw = Math.max(60, (this.w - ins.left - ins.right) / 2 - FRAME_MARGIN), hh = Math.max(60, (this.h - ins.top - ins.bottom) / 2 - FRAME_MARGIN);
    const dir = new THREE.Vector3();
    for (const p of pts) dir.add(p);
    if (dir.lengthSq() < 1e-6) dir.copy(pts[0]);
    dir.normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(dir);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(dir, right);
    const f = (this.h / 2) / Math.tan((this.camera.fov * Math.PI) / 360); // px per unit at depth 1
    let dist = FRAME_MIN_DIST;
    for (const p of pts) dist = Math.max(dist, p.dot(dir) + Math.max((Math.abs(p.dot(right)) * f) / hw, (Math.abs(p.dot(up)) * f) / hh));
    // A leaning camera sees the points in perspective: step back until they all fit
    const outside = () => {
      const a = this.tilt(dist), c = Math.cos(a), s = Math.sin(a);
      return pts.some(p => {
        const y = p.dot(up), z = p.dot(dir) - 1, depth = dist - 1 - (z * c - y * s);
        return depth <= 0 || Math.abs(p.dot(right)) * f > hw * depth || Math.abs(y * c + z * s) * f > hh * depth;
      });
    };
    if (this.world) while (dist < this.controls.maxDistance && outside()) dist *= 1.01;
    dist = Math.min(this.controls.maxDistance, dist);
    const instant = !this.framed;
    this.framed = true;
    this.flyTo(dir, dist, (ins.left - ins.right) / 2, (ins.top - ins.bottom) / 2, instant);
  }

  /** Frames the selection, or all open and announced airports when nothing is selected. Call after the DOM (cards) has updated. */
  frameSelection(sel: Selection, intro = false) {
    const sim = this.sim; if (!sim) return;
    this.intro = intro;
    this.borderMat.visible = !intro;
    this.controls.autoRotate = intro && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.controls.autoRotateSpeed = 0.18;
    if (!this.framed && intro) this.introBlend = 1;
    if (!sim.started && !sel) {
      const { left, bottom } = this.insets();
      const opening = this.introCamera();
      this.flyTo(intro ? toVec(25, 30, 1) : this.rig.position.clone().normalize(),
        intro ? opening.distance : Math.max(3.2, 1.5 * this.h / Math.max(1, Math.min(this.w - left, this.h - bottom))),
        intro ? opening.x : left / 2, intro ? opening.y : -bottom / 2, !this.framed);
      this.framed = true;
      return;
    }
    const arcPts = (id: number) => this.arcs.get(id)?.pts.filter((_, k) => k % 8 === 0) ?? []; // arc apex included
    let pts: THREE.Vector3[] = [];
    if (sel?.kind === 'route') pts = arcPts(sel.id);
    else if (sel?.kind === 'journey') pts = [...sel.path.map(i => this.airportVecs[i]), ...sim.routesOn(sel.path).flatMap(r => (r ? arcPts(r.id) : []))];
    else if (sel?.kind === 'airport') {
      pts = [this.airportVecs[sel.i]];
      for (const r of sim.routes) if (r.a === sel.i || r.b === sel.i) pts.push(...arcPts(r.id));
    } else if (sel?.kind === 'country') {
      pts = sim.started ? this.airports.flatMap((a, i) => (a.cc === sel.cc ? [this.airportVecs[i]] : []))
        : sim.startAirports(sel.cc).map(i => this.airportVecs[i]);
      const ring = this.countryList.find(x => x.cc === sel.cc)?.rings[0];
      if (!pts.length && ring) pts = [toVec(ring[0][1], ring[0][0])];
    } else pts = [...sim.unlocked, ...sim.upcoming.map(u => u.i)].map(i => this.airportVecs[i]);
    this.frame(pts);
  }

  // ---------- thought bubbles ----------

  setBubbles(list: Bubble[]) {
    const ids = new Set(list.map(b => b.id));
    for (const [id, v] of this.bubbles) if (!ids.has(id)) {
      this.bubbles.delete(id);
      v.el.classList.add('gone');
      setTimeout(() => v.el.remove(), 250);
    }
    for (const b of list) if (!this.bubbles.has(b.id)) {
      const el = document.createElement('div'), p = document.createElement('p');
      el.className = 'bubble';
      p.className = 'cloud';
      p.textContent = b.text;
      el.append(document.createElement('i'), document.createElement('i'), p);
      this.labelLayer.appendChild(el);
      const lines = document.createRange();
      lines.selectNodeContents(p);
      p.style.width = `${Math.ceil(lines.getBoundingClientRect().width) + 37}px`; // wrapped text leaves room at the right: as wide as its longest line, plus the padding
      const pos = 'i' in b.at ? this.airportVecs[b.at.i] : null;
      this.bubbles.set(b.id, { at: b.at, el, w: p.offsetWidth, h: p.offsetHeight, pos, fixed: !!pos, moved: 0, spot: null, checked: 0 });
      this.needsRender = true; // finds the plane, also when nothing moves
    }
  }

  private placeBubbles(now: number) {
    for (const v of this.bubbles.values()) {
      const s = v.pos && this.facing(v.pos) && this.rig.position.length() <= 5.5 ? this.screen(v.pos) : null;
      const inView = !!s && s.x >= 0 && s.y >= 0 && s.x <= this.w && s.y <= this.h;
      if (inView) {
        v.el.style.transform = `translate(${s.x}px, ${s.y}px)`;
        if (!v.spot && now - v.checked >= BUBBLE_CHECK_MS) {
          v.checked = now;
          v.spot = this.bubbleSpot(v, s.x, s.y);
          if (v.spot) {
            const { x, y } = v.spot, [far, near, text] = [v.el.children[0], v.el.children[1], v.el.children[2]] as HTMLElement[];
            const ex = Math.max(x + 12, Math.min(x + v.w - 12, 0)), ey = Math.max(y, Math.min(y + v.h, 0)); // point of the text nearest to the place
            text.style.translate = `${x}px ${y}px`;
            far.style.translate = `${ex * 0.45}px ${ey * 0.45}px`;
            near.style.translate = `${ex * 0.75}px ${ey * 0.75}px`;
          }
        }
      }
      v.el.classList.toggle('on', inView && !!v.spot);
    }
  }

  /** Top left corner for a bubble, relative to its place at x, y: never over an airport, a label, a panel or another bubble, and over as little
   *  of the connections as possible. Null when there is no room. */
  private bubbleSpot(v: BubbleView, x: number, y: number): { x: number; y: number } | null {
    const taken: [l: number, t: number, r: number, b: number][] = [], near = this.nearness(this.rig.position.length()), reach = this.reach();
    this.airports.forEach((_, i) => {
      if (this.hidden.has(i) || !this.facing(this.airportVecs[i])) return;
      const s = this.screen(this.airportVecs[i]), r = this.pickRadius(i, near, reach), label = this.labels.get(i);
      taken.push([s.x - r, s.y - r, s.x + r, s.y + r]);
      if (label) { const l = s.x + this.labelShift(); taken.push([l, s.y - 10, l + 10 * label.textContent!.length, s.y + 10]); }
    });
    const c = this.container.getBoundingClientRect();
    document.querySelectorAll('.mapmenu, .panel, .bottombar, .notice, .thought, .modal').forEach(e => {
      const r = e.getBoundingClientRect();
      taken.push([r.left - c.left, r.top - c.top, r.right - c.left, r.bottom - c.top]);
    });
    for (const o of this.bubbles.values()) if (o !== v && o.spot && o.pos) {
      const s = this.screen(o.pos);
      taken.push([s.x + o.spot.x, s.y + o.spot.y, s.x + o.spot.x + o.w, s.y + o.spot.y + o.h]);
    }
    const lines: { x: number; y: number }[] = [];
    for (const arc of this.arcs.values()) for (let k = 0; k < arc.pts.length; k += 2) if (this.facing(arc.pts[k])) {
      const s = this.screen(arc.pts[k]);
      if (Math.abs(s.x - x) < 320 && Math.abs(s.y - y) < 320) lines.push(s);
    }
    let best: { x: number; y: number } | null = null, least = Infinity;
    const rate = (px: number, py: number, start: number) => {
      const l = x + px, t = y + py, r = l + v.w, b = t + v.h;
      if (l < 6 || t < 6 || r > this.w - 6 || b > this.h - 6 || taken.some(o => l < o[2] + 4 && r > o[0] - 4 && t < o[3] + 4 && b > o[1] - 4)) return;
      const cost = start + lines.filter(p => p.x > l && p.x < r && p.y > t && p.y < b).length;
      if (cost < least) { least = cost; best = { x: px, y: py }; }
    };
    BUBBLE_GAPS.forEach((gap, g) => BUBBLE_SIDES.forEach(([sx, sy], k) =>
      rate(sx * (gap + v.w / 2) - v.w / 2, sy * (gap + v.h / 2) - v.h / 2, g * 1.5 + k * 0.1)));
    return best;
  }

  // ---------- picking ----------

  private screen(v: THREE.Vector3) {
    const p = _v.copy(v).project(this.camera);
    return { x: (p.x + 1) / 2 * this.w, y: (1 - p.y) / 2 * this.h };
  }
  /** 0 = flat icons, 1 = 3D models. */
  private nearness(dist: number) { return this.world ? 1 - THREE.MathUtils.smoothstep(dist, MODELS_FULL, MODELS_FROM) : 0; }
  /**
   * Size of the airport models relative to AIRPORT_PX, which holds at FRAME_MIN_DIST. An exponent of 1 would follow the zoom exactly.
   * Closer they grow a little slower, so neighbours move apart; further away they shrink much slower, to stay readable.
   */
  private modelScale(dist: number) { return this.world ? ((FRAME_MIN_DIST - 1) / (dist - 1)) ** (dist < FRAME_MIN_DIST ? 0.85 : 0.55) : 1; }
  /** How much further click and snap distances reach around airports whose models have grown. */
  private reach() { return Math.max(1, this.modelScale(this.rig.position.length())); }
  private facing(v: THREE.Vector3) { return v.dot(this.camera.position) > 1.0; }

  /** How close to airport i (px) a click selects it. */
  private pickRadius(i: number, near: number, reach: number) {
    const st = this.sim;
    return (9 * near + (st?.unlocked.has(i) ? 14 : st?.ownedCountries.has(this.airports[i].cc) ? 10 : 7)) * reach;
  }
  /** Distance (px) of the labels to the right of their airport. */
  private labelShift() { const dist = this.rig.position.length(); return 8 + 33 * this.nearness(dist) * Math.max(1, this.modelScale(dist)); }

  private pickAirport(x: number, y: number): number {
    let best = -1, bd = Infinity;
    const near = this.nearness(this.rig.position.length()), reach = this.reach();
    this.airports.forEach((_, i) => {
      if (this.hidden.has(i) || !this.facing(this.airportVecs[i])) return;
      const s = this.screen(this.airportVecs[i]);
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < this.pickRadius(i, near, reach) && d < bd) { bd = d; best = i; }
    });
    return best;
  }
  private pickRoute(x: number, y: number): number | null {
    let best: number | null = null, bd = 7;
    for (const arc of this.arcs.values()) {
      let q = this.screen(arc.pts[0]);
      for (let k = 0; k < arc.pts.length - 1; k++) {
        const p = q;
        q = this.screen(arc.pts[k + 1]);
        if (!this.facing(arc.pts[k])) continue;
        const dx = q.x - p.x, dy = q.y - p.y, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / l2));
        const d = Math.hypot(x - (p.x + t * dx), y - (p.y + t * dy));
        if (d < bd) { bd = d; best = arc.id; }
      }
    }
    return best;
  }
  private pointerRay(x: number, y: number) {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / this.w) * 2 - 1, -(y / this.h) * 2 + 1), this.camera);
    return ray;
  }
  private pickCountry(x: number, y: number): string | null {
    const hit = this.pointerRay(x, y).intersectObject(this.earth)[0];
    if (!hit) return null;
    const { lat, lon } = toLatLon(hit.point);
    const px = Math.min(ID_W - 1, Math.floor(((lon + 180) / 360) * ID_W)), py = Math.min(ID_H - 1, Math.floor(((90 - lat) / 180) * ID_H));
    const o = (py * ID_W + px) * 4, idx = this.idMap[o] + (this.idMap[o + 1] << 8) - 1;
    return idx >= 0 ? this.countryList[idx]?.cc ?? null : null;
  }

  private local(e: PointerEvent) {
    return { x: e.offsetX, y: e.offsetY };
  }
  private click(e: PointerEvent) {
    const { x, y } = this.local(e);
    const ap = this.pickAirport(x, y);
    if (ap >= 0) return this.cb.onAirport(ap);
    const rt = this.pickRoute(x, y);
    if (rt !== null) return this.cb.onRoute(rt);
    const cc = this.pickCountry(x, y);
    if (cc) return this.cb.onCountry(cc);
    this.cb.onEmpty();
  }
  /** Moves the dragged connection to the pointer, or to the airport it snaps to, and updates its popup. */
  private dragUpdate() {
    const d = this.drag!, sim = this.sim!, reach = this.reach(), was = d.to;
    const away = (i: number) => { const s = this.screen(this.airportVecs[i]); return Math.hypot(s.x - d.x, s.y - d.y); };
    if (d.to >= 0 && (!this.facing(this.airportVecs[d.to]) || away(d.to) > UNSNAP_PX * reach)) d.to = -1;
    let best = -1, bd = SNAP_PX * reach;
    this.airports.forEach((_, i) => {
      if (i === d.from || !sim.connectable(i) || !this.facing(this.airportVecs[i])) return;
      const px = away(i);
      if (px < bd) { bd = px; best = i; }
    });
    // Another airport takes over only when it is clearly the closer one, so the end does not flicker between neighbours
    if (best >= 0 && (d.to < 0 || bd < away(d.to) / 2)) d.to = best;
    if (d.to !== was) this.cb.onDrag(d.to < 0 ? 'unsnap' : 'snap');

    const from = this.airportVecs[d.from];
    let end = this.airportVecs[d.to];
    if (!end) {
      const { ray } = this.pointerRay(d.x, d.y);
      // Off the globe: the point on its edge nearest to the pointer
      end = ray.intersectSphere(new THREE.Sphere(new THREE.Vector3(), 1), new THREE.Vector3()) ?? ray.closestPointToPoint(new THREE.Vector3(), new THREE.Vector3());
      end.setLength(from.length());
    }
    const { html, ok } = this.cb.quote(d.from, d.to < 0 ? null : d.to, from.angleTo(end) * 6371);
    this.dragLine.geometry.dispose();
    this.dragLine.geometry = new LineGeometry().setPositions(this.arcPoints(from, end).flatMap(p => [p.x, p.y, p.z]));
    this.dragLine.material.resolution.set(this.w, this.h);
    this.dragLine.material.color.set(!ok ? '#ff5470' : d.to < 0 ? '#ffffff' : '#2be3a8');
    this.dragLine.visible = this.needsRender = true;

    const s = d.to < 0 ? d : this.screen(end), no = ok ? '' : ' no';
    this.snapRing.className = 'globe-snap' + no;
    this.snapRing.style.display = d.to < 0 ? 'none' : 'block';
    this.snapRing.style.transform = `translate(${s.x}px, ${s.y}px) scale(${reach})`;
    this.tooltip.className = 'globe-tooltip drag' + no;
    this.tooltip.innerHTML = html;
    this.tooltip.style.display = 'block';
    const tw = this.tooltip.offsetWidth, x = s.x + 38 + tw > this.w ? s.x - 30 - tw : s.x + 30, y = Math.min(s.y + 24, this.h - this.tooltip.offsetHeight - 80); // stay above the bottom bar
    this.tooltip.style.transform = `translate(${x}px, ${y}px)`;
    this.renderer.domElement.style.cursor = 'crosshair';
  }
  private endDrag() {
    if (!this.drag) return;
    this.drag = null;
    this.controls.enableRotate = true;
    this.dragLine.visible = false;
    this.needsRender = true;
    this.snapRing.style.display = this.tooltip.style.display = 'none';
    this.tooltip.className = 'globe-tooltip';
    this.renderer.domElement.style.cursor = 'grab';
  }
  private hover(e: PointerEvent) {
    if (this.drag && this.down) {
      this.drag.x = e.offsetX; this.drag.y = e.offsetY;
      if (!this.drag.on && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) >= 5) { this.drag.on = true; this.fly = null; this.cb.onDrag('grab'); }
    }
    if (this.down) return;
    const { x, y } = this.local(e);
    const ap = this.pickAirport(x, y);
    let html = '';
    if (ap >= 0) {
      const a = this.airports[ap];
      html = `<b>${a.iata}</b> ${a.shortName || a.name}<br><span>${a.name}</span>${this.sim?.unlocked.has(ap) ? '<br><span>Drag to another airport to connect</span>' : ''}`;
    } else {
      const rt = this.pickRoute(x, y);
      const r = rt !== null ? this.sim?.routes.find(q => q.id === rt) : undefined;
      if (r) html = `<b>${this.airports[r.a].iata} – ${this.airports[r.b].iata}</b> ${Math.round(r.dist).toLocaleString('en-US')} km`;
    }
    this.renderer.domElement.style.cursor = html ? 'pointer' : 'grab';
    this.tooltip.style.display = html ? 'block' : 'none';
    if (html) { this.tooltip.innerHTML = html; this.tooltip.style.transform = `translate(${x + 14}px, ${y + 14}px)`; }
  }

  // ---------- keyboard ----------

  private keyDown = (e: KeyboardEvent) => {
    if (!(e.code in MOVE_KEYS) || e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).matches?.('input, select, textarea')) return;
    this.keys.add(e.code);
  };
  private keyUp = (e: KeyboardEvent) => { this.keys.delete(e.code); };
  private releaseKeys = () => this.keys.clear(); // the key-up goes to another window

  /** Moves the camera with the held keys, or lets it slow down after them. Returns whether it moved. */
  private steer(dt: number, dist: number): boolean {
    let east = 0, north = 0;
    if (!this.container.inert) for (const k of this.keys) { east += MOVE_KEYS[k][0]; north += MOVE_KEYS[k][1]; }
    const v = this.velocity, len = Math.hypot(east, north) || 1; // not faster diagonally
    if (east || north) this.fly = null;
    else if (this.fly) v.set(0, 0);
    v.set(THREE.MathUtils.damp(v.x, east / len, MOVE_EASE, dt), THREE.MathUtils.damp(v.y, north / len, MOVE_EASE, dt));
    if (!east && !north && v.length() < 0.005) v.set(0, 0);
    if (!v.x && !v.y) return false;
    const speed = MOVE_SPEED * (dist - 1);
    _s.setFromVector3(this.rig.position);
    _s.theta += v.x * Math.min(MOVE_MAX, speed / Math.max(0.01, Math.sin(_s.phi))) * dt; // meridians are closer together near the poles
    _s.phi -= v.y * Math.min(MOVE_MAX, speed) * dt;
    this.rig.position.setFromSpherical(_s.makeSafe());
    this.pendingHover ??= this.pointer; // the map moves under a still pointer
    return true;
  }

  // ---------- frame ----------

  /** Whether a plane is in its holding pattern `ahead` days after the last sim step, and how far along that or its leg (0..1); null = on the ground. */
  private whereIs(sim: Sim, op: PlaneOp, km: number, ahead: number): { hold: boolean; along: number } | null {
    const fix = holdShare(km) * op.dur;
    let hold = op.mode === 'hold', left = op.left - ahead;
    if (!hold && op.mode !== 'fly') return null;
    // Passes the holding point before the next sim step: expect what the sim will decide there
    if (hold ? left <= 0 : !op.cleared && left < fix) {
      const over = hold ? left : left - fix;
      hold = !hasGate(sim.world, sim.state, goal(op), op);
      left = over + (hold ? holdDays(sim.state) : fix);
    }
    if (left <= 0) return null; // landed
    return { hold, along: Math.min(1, Math.max(0, 1 - left / (hold ? holdDays(sim.state) : op.dur))) };
  }

  /** Where a plane is now on its connection, 0 (airport a) to 1 (airport b), as drawn on the globe. A holding plane is at its holding point, `loop` (0..1) along its round. `gate` = how far along its stop: first half deboarding, second half boarding. */
  planeAt(op: PlaneOp, km: number): { at: number; loop?: number; gate?: number } {
    const ahead = Math.max(0, this.clock - this.sim!.day), at = this.whereIs(this.sim!, op, km, ahead);
    const along = at ? (at.hold ? 1 - holdShare(km) : at.along) : op.mode === 'deboard' || op.mode === 'board' ? 0 : 1;
    return { at: op.dir ? 1 - along : along, loop: at?.hold ? at.along : undefined,
      gate: at ? undefined : Math.min(1, (op.mode === 'board' ? 1 : op.mode === 'deboard' ? 0.5 : 0) + (ahead - op.left) / groundDays(this.sim!.state)) };
  }

  private intro = false;
  private introBlend = 0;
  private previousFrame = performance.now();

  private loop = (now = performance.now()) => {
    this.raf = requestAnimationFrame(this.loop);
    const flying = !!this.fly;
    if (this.fly) {
      const f = this.fly;
      const t = Math.min(1, Math.max(0, (now - f.start) / FLIGHT_MS));
      const e = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
      _q.setFromUnitVectors(f.fromDir, f.toDir);
      const dir = _v.copy(f.fromDir).applyQuaternion(_q2.identity().slerp(_q, e));
      // Arc out a little mid-flight for long hops
      const lift = Math.sin(Math.PI * e) * Math.min(1.2, f.fromDir.angleTo(f.toDir) * 0.6);
      this.rig.position.copy(dir.multiplyScalar(f.fromDist + (f.toDist - f.fromDist) * e + lift));
      this.offX = f.fx + (f.tx - f.fx) * e; this.offY = f.fy + (f.ty - f.fy) * e;
      this.applyOffset();
      this.needsRender = this.viewDirty = true;
      if (t >= 1) this.fly = null;
    }
    const dist = this.rig.position.length();
    this.controls.rotateSpeed = Math.min(1, (dist - 1) * 0.5);
    this.controls.zoomSpeed = 0.8;
    const dt = Math.min(0.1, (now - this.previousFrame) / 1000);
    this.previousFrame = now;
    const steering = this.steer(dt, dist);
    this.controls.update(dt);
    const target = this.intro ? 1 : 0;
    if (this.introBlend !== target) {
      this.introBlend = THREE.MathUtils.damp(this.introBlend, target, 8, dt);
      if (Math.abs(this.introBlend - target) < 0.001) this.introBlend = target;
      this.needsRender = this.viewDirty = true;
    }
    if (this.moved || flying || steering) {
      this.moved = false;
      this.needsRender = this.viewDirty = true;
      if (!this.intro && !this.settleAt) this.tiles?.pauseRequests();
      // Keys can be held for long: satellite images then also load on the way
      if (!steering || !this.settleAt) this.settleAt = this.intro ? 0 : now + 120;
      else if (now >= this.settleAt) this.settleAt = 0;
    } else if (this.settleAt && now >= this.settleAt) {
      this.settleAt = 0;
      this.needsRender = this.viewDirty = true;
    }
    if (this.viewDirty) { this.lean(); this.camera.rotateZ(-THREE.MathUtils.degToRad(16) * this.introBlend); this.camera.updateMatrixWorld(); }
    if (this.pendingHover) { this.hover(this.pendingHover); this.pendingHover = null; }
    if (this.drag?.on) this.dragUpdate(); // every frame: the camera, cash and prices can change under a still pointer

    const frame = Math.floor(now / PLANE_FRAME_MS);
    const animated = this.alerts > 0 || !!this.sim?.state.planeOps.size && this.clock !== this.renderedClock;
    if (!this.needsRender && (!animated || frame === this.planeFrame)) { this.placeBubbles(now); return; } // panels can make room while the globe stands still
    this.planeFrame = frame;
    this.renderedClock = this.clock;
    this.needsRender = false;
    const start = this.profile ? performance.now() : 0;

    // Planes: where the sim's ops system has them; flights are extrapolated between sim steps for smooth motion
    const sim = this.sim;
    if (sim) {
      const pos = this.planeGeo.getAttribute('position') as THREE.BufferAttribute;
      const col = this.planeGeo.getAttribute('color') as THREE.BufferAttribute;
      const ang = this.planeGeo.getAttribute('angle') as THREE.BufferAttribute;
      const ahead = Math.max(0, this.clock - sim.day);
      const models = this.world?.symbols.planes;
      if (models) for (const m of Object.values(models)) m.clear();
      let n = 0;
      for (const r of sim.routes) {
        const arc = this.arcs.get(r.id);
        if (!arc || !r.planes.length) continue;
        const sel = this.selectedRoutes.has(r.id);
        for (const l of arc.loops) l.busy = false;
        r.planes.forEach(pid => {
          const op = sim.state.planeOps.get(pid);
          const at = op && this.whereIs(sim, op, r.dist, ahead);
          if (n >= pos.count || !op || !at) return; // only flying planes are shown
          const back = !at.hold && op.dir === 1, loop = arc.loops[op.dir], pts = at.hold ? loop.pts : arc.pts;
          if (at.hold) loop.busy = true;
          const f = (back ? 1 - at.along : at.along) * (pts.length - 1), i0 = Math.min(pts.length - 2, Math.floor(f));
          const p = _v.copy(pts[i0]).lerp(pts[i0 + 1], f - i0);
          pos.setXYZ(n, p.x, p.y, p.z);
          for (const v of this.bubbles.values()) if (!v.fixed && 'plane' in v.at && v.at.plane === pid) {
            if (!at.hold) v.pos = p.clone();
            else v.pos ??= loop.pts[0].clone().lerp(loop.pts[LOOP_SEGMENTS / 2], 0.5); // does not circle along
            v.fixed = at.hold || !v.at.follow;
            v.moved = now;
          }
          // Heading on screen along the direction of travel
          const s0 = this.screen(pts[i0]), x0 = s0.x, y0 = s0.y, s1 = this.screen(pts[i0 + 1]);
          const sign = back ? -1 : 1;
          if (models) {
            _v.set(pos.getX(n), pos.getY(n), pos.getZ(n)); // screen() used the scratch vector
            _w.copy(pts[i0 + 1]).sub(pts[i0]).multiplyScalar(sign);
            models[this.planeTypes.get(pid)!]?.add(_v, _w, sel ? C_SEL : C_WHITE, sel ? 0.45 : 0);
          }
          ang.setX(n, Math.atan2(sign * (s1.x - x0), -sign * (s1.y - y0)));
          if (sel) col.setXYZ(n, 1, 0.82, 0.4); else col.setXYZ(n, 1, 1, 1);
          n++;
        });
        for (const l of arc.loops) for (const m of l.lines) m.visible = l.busy;
      }
      if (models && (n > 0 || this.lastPlanes > 0)) for (const m of Object.values(models)) m.flush();
      this.planeGeo.setDrawRange(0, n);
      if (n > 0) {
        pos.clearUpdateRanges(); pos.addUpdateRange(0, n * 3); pos.needsUpdate = true;
        col.clearUpdateRanges(); col.addUpdateRange(0, n * 3); col.needsUpdate = true;
        ang.clearUpdateRanges(); ang.addUpdateRange(0, n); ang.needsUpdate = true;
      }
      this.lastPlanes = n;
      for (const v of this.bubbles.values()) if (v.pos && v.moved !== now) v.fixed = true; // landed
    }

    if (this.viewDirty && this.world) this.world.update(this.camera, this.h, dist, this.introBlend);
    this.world?.setTime(now / 1000);
    const near = this.nearness(dist), size = this.modelScale(dist), grown = Math.max(1, size);
    // Planes shrink along with the airports but do not grow, so they do not cover the routes and airports
    this.world?.symbols.setView(this.airportMat.uniforms.scale.value, near * Math.min(1, size));
    this.world?.setPortSize(this.airportMat.uniforms.scale.value, near * size);
    this.alertMat.uniforms.px.value = 54 + 94 * near * grown;
    this.alertMat.uniforms.t.value = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : (now / 1000 / PULSE_S) % 1;
    this.airportMat.uniforms.show.value = this.planeMat.uniforms.show.value = 1 - near;
    if (this.viewDirty || this.airportModelsDirty) {
      _frustum.setFromProjectionMatrix(_m.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
      if (this.viewDirty) {
        const camLen = this.camera.position.length();
        for (const b of this.borderBuckets) {
          b.mesh.visible = b.mesh.geometry.attributes.position.count > 0
            && b.sphere.center.dot(this.camera.position) + b.sphere.radius * camLen > 1.0
            && _frustum.intersectsSphere(b.sphere);
        }
      }
      if (this.world && near > 0) {
        const models = this.world.symbols.airports;
        models.forEach(m => m.clear());
        _sphere.radius = 0.025;
        for (const e of this.airportModels) {
          const v = this.airportVecs[e.i];
          _sphere.center.copy(v);
          if (v.dot(this.camera.position) > 0.94 && _frustum.intersectsSphere(_sphere)) {
            this.world.symbols.airport(e.step).add(v, this.headings[e.i], e.color, e.strength, grown);
          }
        }
        models.forEach(m => m.flush());
        this.airportModelsDirty = false;
      }
    }
    if (this.viewDirty && !this.settleAt) this.tiles?.update(this.camera, this.h * this.renderer.getPixelRatio());

    // HTML overlays follow their airports; only touched when the view changed, and only changed values are written
    if (this.viewDirty) for (const [i, d] of this.labels) {
      const v = this.airportVecs[i];
      let t = '';
      if (this.facing(v) && dist <= 5.5) { const s = this.screen(v); t = `translate(${s.x + this.labelShift()}px, ${s.y - 8}px)`; }
      if (this.labelPos.get(i) === t) continue;
      this.labelPos.set(i, t);
      d.style.display = t ? 'block' : 'none';
      if (t) d.style.transform = t;
    }
    this.placeBubbles(now);
    this.viewDirty = false;
    if (this.smaaPass && this.smaaTarget) {
      this.renderer.setRenderTarget(this.smaaTarget);
      this.renderer.render(this.scene, this.camera);
      this.smaaPass.render(this.renderer, null!, this.smaaTarget, 0, false);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    if (this.profile) {
      this.profile.draws++;
      this.profile.renderMs += performance.now() - start;
    }
  };
}
