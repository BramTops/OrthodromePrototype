// High-resolution ground imagery: NASA GIBS WMTS tiles drawn as small curved patches just above the base earth sphere.
// Presentation only. The base sphere always stays underneath, so a missing tile is never a hole.
import * as THREE from 'three';
import { toLatLon, toVec } from './Globe';

const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg4326/best'; // sends Access-Control-Allow-Origin: *
// GIBS EPSG:4326 grid: the top level has 288 degree tiles (not 360), each level halves it. Origin is lon -180, lat +90.
const TILE0_DEG = 288, TILE_PX = 512;
const MIN_Z = 4, MAX_Z = 7; // below MIN_Z the 3840 px base texture is as sharp as the tiles; 7 is the deepest Blue Marble level (500 m)
const MAX_INFLIGHT = 6;
const MAX_CACHED = 128; // arbitrary memory bound: a 512 px tile with mipmaps is ~1.4 MB of GPU memory
const TILE_R = 1.0005; // above the base sphere (1), below the country overlay (1.0015)
const DEG = Math.PI / 180;

interface Tile { key: string; z: number; row: number; col: number; state: 'new' | 'loading' | 'ready' | 'failed'; used: number; mesh: THREE.Mesh | null }

const _d = new THREE.Vector3(), _c = new THREE.Vector3(), _r = new THREE.Vector3();
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];

const tileUrl = (z: number, row: number, col: number) =>
  `${GIBS}/BlueMarble_NextGeneration/default/500m/${z}/${row}/${col}.jpeg`;

export class TileLayer {
  private cache = new Map<string, Tile>(); // insertion order is irrelevant, eviction uses Tile.used
  private shown = new Set<Tile>();
  private queue: Tile[] = [];
  private inflight = 0;
  private stamp = 0;

  constructor(private scene: THREE.Scene, private onChange: () => void) {}

  pauseRequests() { this.queue = []; }

  /** Picks the tile level matching the screen pixel density, requests visible tiles and shows the best loaded ones. */
  update(cam: THREE.PerspectiveCamera, heightPx: number, maxZ = MAX_Z): void {
    this.stamp++;
    const D = cam.position.length();
    _d.copy(cam.position).divideScalar(D);
    const degPerPx = ((D - 1) * 2 * Math.tan((cam.fov * DEG) / 2) / heightPx) / DEG;
    const z = Math.min(maxZ, Math.ceil(Math.log2(TILE0_DEG / TILE_PX / degPerPx)));
    if (z < MIN_Z) { this.pauseRequests(); this.show(new Set()); this.evict(); return; }

    // Angular radius around the view direction that contains everything visible (frustum corners or the horizon)
    cam.updateMatrixWorld();
    const horizon = Math.acos(1 / D);
    let rho = 0;
    for (const [x, y] of CORNERS) {
      _r.set(x, y, 0.5).unproject(cam).sub(cam.position).normalize();
      const b = _r.dot(cam.position), disc = b * b - (D * D - 1);
      let ang = horizon;
      if (disc >= 0) ang = _c.copy(cam.position).addScaledVector(_r, -b - Math.sqrt(disc)).angleTo(_d);
      rho = Math.max(rho, ang);
    }
    rho = Math.min(rho, horizon);

    const S = TILE0_DEG / 2 ** z, nCols = Math.round(360 / S), nRows = Math.round(180 / S);
    const { lat, lon } = toLatLon(_d), rhoDeg = rho / DEG;
    const r0 = Math.max(0, Math.floor((90 - lat - rhoDeg) / S)), r1 = Math.min(nRows - 1, Math.floor((90 - lat + rhoDeg) / S));
    const cosLat = Math.cos(lat * DEG), sinRho = Math.sin(rho);
    const dLon = cosLat > sinRho ? Math.asin(sinRho / cosLat) / DEG : 180;
    const c0 = dLon >= 180 ? 0 : Math.floor((lon - dLon + 180) / S), c1 = dLon >= 180 ? nCols - 1 : Math.floor((lon + dLon + 180) / S);
    const slack = S * 0.75 * DEG; // tile centre to corner, so edge tiles are not culled

    const wanted: { t: Tile; ang: number }[] = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const col = ((c % nCols) + nCols) % nCols;
      const ang = _c.copy(toVec(90 - (r + 0.5) * S, -180 + (col + 0.5) * S)).angleTo(_d);
      if (ang <= rho + slack) wanted.push({ t: this.get(z, r, col), ang });
    }

    // Requests: coarse ancestors first (they are the fallback while finer tiles load), then nearest to the view centre
    const need = new Map<string, { t: Tile; ang: number }>();
    for (const w of wanted) for (let t: Tile | null = w.t; t; t = t.z > MIN_Z ? this.get(t.z - 1, t.row >> 1, t.col >> 1) : null) {
      t.used = this.stamp;
      if (!need.has(t.key)) need.set(t.key, { t, ang: w.ang });
    }
    // Keep room for requests still completing from the previous view.
    if (need.size > MAX_CACHED - MAX_INFLIGHT) return this.update(cam, heightPx, z - 1);
    this.queue = [...need.values()].filter(n => n.t.state === 'new').sort((a, b) => a.t.z - b.t.z || a.ang - b.ang).map(n => n.t);

    // Show the deepest loaded tile per wanted tile
    const show = new Set<Tile>();
    for (const { t: w } of wanted) {
      let t = w;
      while (t.state !== 'ready' && t.z > MIN_Z) t = this.get(t.z - 1, t.row >> 1, t.col >> 1);
      if (t.state === 'ready') show.add(t);
    }
    this.show(show);
    this.evict();
    this.pump();
  }

  dispose() { this.pauseRequests(); for (const t of [...this.cache.values()]) this.drop(t); }

  private get(z: number, row: number, col: number): Tile {
    const key = `${z}/${row}/${col}`;
    let t = this.cache.get(key);
    if (!t) this.cache.set(key, t = { key, z, row, col, state: 'new', used: this.stamp, mesh: null });
    return t;
  }

  private show(next: Set<Tile>) {
    for (const t of this.shown) if (!next.has(t) && t.mesh) t.mesh.visible = false;
    for (const t of next) { t.used = this.stamp; if (t.mesh) t.mesh.visible = true; }
    this.shown = next;
  }

  private pump() {
    while (this.inflight < MAX_INFLIGHT && this.queue.length) {
      const t = this.queue.shift()!;
      if (t.state !== 'new') continue;
      t.state = 'loading'; this.inflight++;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        this.inflight--;
        if (this.cache.get(t.key) === t) { t.mesh = this.build(t, img); t.state = 'ready'; this.onChange(); } // else evicted while loading
        this.pump();
      };
      img.onerror = () => { this.inflight--; t.state = 'failed'; this.pump(); };
      img.src = tileUrl(t.z, t.row, t.col);
    }
  }

  private build(t: Tile, img: HTMLImageElement): THREE.Mesh {
    const S = TILE0_DEG / 2 ** t.z, lon0 = -180 + t.col * S, lat0 = 90 - t.row * S, n = Math.max(2, Math.ceil(S / 3));
    const pos = new Float32Array((n + 1) ** 2 * 3), nor = new Float32Array(pos.length), uv = new Float32Array((n + 1) ** 2 * 2), idx: number[] = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
      const k = i * (n + 1) + j, v = toVec(lat0 - (S * i) / n, lon0 + (S * j) / n, TILE_R);
      pos.set([v.x, v.y, v.z], k * 3);
      v.normalize(); nor.set([v.x, v.y, v.z], k * 3);
      uv.set([j / n, 1 - i / n], k * 2);
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = i * (n + 1) + j + 1, b = i * (n + 1) + j, c = (i + 1) * (n + 1) + j, d = (i + 1) * (n + 1) + j + 1;
      idx.push(a, b, d, b, c, d); // same winding as THREE.SphereGeometry
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const tex = new THREE.Texture(img);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.needsUpdate = true;
    // Same lit material as the base earth, so brightness matches. Never writes depth: finer tiles simply draw over coarser ones.
    const mat = new THREE.MeshPhongMaterial({ map: tex, shininess: 12, specular: new THREE.Color(0x223344), depthWrite: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 0.1 + t.z * 0.01; // after the base earth, before the country overlay (1) and arcs (2+)
    mesh.visible = false;
    this.scene.add(mesh);
    return mesh;
  }

  private evict() {
    if (this.cache.size <= MAX_CACHED) return;
    const old = [...this.cache.values()].filter(t => t.used < this.stamp && t.state !== 'loading').sort((a, b) => a.used - b.used);
    for (const t of old) { if (this.cache.size <= MAX_CACHED) break; this.drop(t); }
  }

  private drop(t: Tile) {
    this.cache.delete(t.key);
    this.shown.delete(t);
    if (!t.mesh) return;
    this.scene.remove(t.mesh);
    t.mesh.geometry.dispose();
    const m = t.mesh.material as THREE.MeshPhongMaterial;
    m.map?.dispose(); m.dispose();
  }
}
