// The drawn 3D world: terrain tiles with levels of detail, trees and buildings close up, clouds and air. Presentation only.
import * as THREE from 'three';
import { MAX_RISE, rise, type City, type WorldAssets } from './ground';
import { noiseVolume } from './noise';
import { Symbols } from './Symbols';
import { AIR_FRAG, AIR_VERT, BAKE_CLOUD_FRAG, BAKE_FRAG, BAKE_HEIGHT_FRAG, BAKE_VERT, CLOUD_FRAG, CLOUD_VERT, PROP_FRAG, PROP_VERT, TERRAIN_FRAG, TERRAIN_VERT } from './shaders';

const DEG = Math.PI / 180;
const MAX_Z = 3, SPAN0 = 36, PX = 512, HEIGHT_PX = 32, GUTTER = 4; // tile layout of scripts/build_world.py
const GRID = 16; // mesh cells per tile side (per-pixel relief is pre-baked into the tile texture)
const MAX_TEXEL_PX = 2.0; // split a tile when one of its texels covers more screen pixels than this
const MAX_LOD_FOCAL = 1100; // cap effective focal length for tile splitting so 1440p/4K do not over-split distant horizon tiles
const MAX_CACHED = 180; // baked 512px RGBA8 + 32px height is ~1.35 MB with mipmaps (under half the raw atlas size)
const MAX_INFLIGHT = 8;
const PROP_CELLS = 40; // tree and building raster per finest tile
const PROP_SCALE = (SPAN0 / 2 ** MAX_Z / 60) * DEG; // keep crisp visual prop size independent of grid spacing
const PROPS_FROM = 1.62, PROPS_FULL = 1.34; // camera distances between which trees and buildings grow
const PROP_MAX_DIST = 0.75; // cull distant horizon prop tiles whose trees would be sub-pixel

type Uniforms = Record<string, THREE.IUniform>;
interface Node {
  z: number; row: number; col: number; parent: Node | null; kids: Node[] | null;
  centre: THREE.Vector3; reach: number; // bounding sphere on the globe surface
  exists: boolean; state: 'new' | 'loading' | 'ready' | 'failed'; used: number;
  rt: THREE.WebGLRenderTarget | null; heightRT: THREE.WebGLRenderTarget | null; mesh: THREE.Mesh | null; propMesh: THREE.Mesh | null;
}

const _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _s = new THREE.Sphere(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const point = (lat: number, lon: number, r = 1) => { // same mapping as toVec in Globe.ts, in degrees
  const p = (lon + 180) * DEG, c = Math.cos(lat * DEG);
  return new THREE.Vector3(-Math.cos(p) * c * r, Math.sin(lat * DEG) * r, Math.sin(p) * c * r);
};

export class World {
  readonly symbols: Symbols;
  private shared: Uniforms;
  private grow = { value: 0 };
  private roots: Node[] = [];
  private live: Node[] = []; // nodes holding a baked render target
  private shown = new Set<Node>();
  private queue: Node[] = [];
  private inflight = 0;
  private stamp = 0;
  private gone = false;
  private grid = terrainGrid();
  private propMat: THREE.ShaderMaterial;
  private bakeScene = new THREE.Scene();
  private bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private bakeQuad: THREE.Mesh;
  private bakeMat: THREE.ShaderMaterial;
  private bakeHeightMat: THREE.ShaderMaterial;
  private noiseTex: THREE.Data3DTexture;
  private cloudRT: THREE.WebGLRenderTarget;
  private cities = new Map<string, City[]>(); // per finest tile, including cities just across its edge
  private air: THREE.Mesh;
  private clouds: THREE.Mesh;
  private reader = new OffscreenCanvas(PROP_CELLS * 4, PROP_CELLS).getContext('2d', { willReadFrequently: true })!;
  private extras: THREE.Mesh[] = [];

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private assets: WorldAssets, overlay: THREE.Texture, private onChange: () => void) {
    this.noiseTex = noiseVolume();
    this.bakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.bakeQuad.frustumCulled = false;
    this.bakeScene.add(this.bakeQuad);
    this.cloudRT = this.bakeClouds();
    this.shared = {
      uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 0, 1) }, uEye: { value: new THREE.Vector3() },
      uClouds: { value: 1 }, uOverlay: { value: overlay }, uCloudMap: { value: this.cloudRT.texture },
    };
    this.bakeMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, depthTest: false, depthWrite: false,
      uniforms: { uNoise: { value: this.noiseTex }, uMap: { value: null }, uTile: { value: new THREE.Vector4() }, uSize: { value: PX } },
    });
    this.bakeHeightMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_HEIGHT_FRAG, depthTest: false, depthWrite: false,
      uniforms: { uMap: { value: null }, uSize: { value: HEIGHT_PX } },
    });
    this.bakeQuad.material = this.bakeMat;

    for (let r = 0; r < 5; r++) for (let c = 0; c < 10; c++) this.roots.push(this.node(0, r, c, null));
    const span = SPAN0 / 2 ** MAX_Z;
    for (const c of assets.cities) {
      const keys = new Set([-1, 1].flatMap(i => [-1, 1].map(j => `${Math.floor((90 - c.lat + i * 0.4) / span)}/${Math.floor((c.lon + 180 + j * 0.4) / span)}`)));
      for (const k of keys) this.cities.set(k, [...(this.cities.get(k) ?? []), c]);
    }
    this.propMat = new THREE.ShaderMaterial({ vertexShader: PROP_VERT, fragmentShader: PROP_FRAG, uniforms: { uEye: this.shared.uEye, uGrow: this.grow } });

    this.air = new THREE.Mesh(new THREE.SphereGeometry(1.45, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
      uniforms: this.shared, vertexShader: AIR_VERT, fragmentShader: AIR_FRAG,
    }));
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(1.017, 64, 32), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: this.shared, vertexShader: CLOUD_VERT, fragmentShader: CLOUD_FRAG,
    }));
    this.clouds.renderOrder = 0.5;
    this.extras = [this.air, this.clouds];
    scene.add(...this.extras);
    this.symbols = new Symbols(scene, this.shared);
  }

  /** Selects the visible tiles for this camera. `dist` is the distance of the untilted camera to the globe centre. */
  update(cam: THREE.PerspectiveCamera, heightPx: number, dist: number) {
    this.stamp++;
    cam.updateMatrixWorld();
    (this.shared.uEye.value as THREE.Vector3).copy(cam.position);
    cam.matrixWorld.extractBasis(_x, _y, _z);
    (this.shared.uSun.value as THREE.Vector3).set(0, 0, 0).addScaledVector(_x, -0.62).addScaledVector(_y, 0.5).addScaledVector(_z, 0.62).normalize();
    // Clouds dress up the far view and clear away when the map is used close up
    this.shared.uClouds.value = THREE.MathUtils.smoothstep(dist, 1.35, 2.3);
    this.clouds.visible = this.shared.uClouds.value > 0;
    this.air.visible = dist > 1.24;
    this.grow.value = 1 - THREE.MathUtils.smoothstep(dist, PROPS_FULL, PROPS_FROM);

    _f.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const D = cam.position.length(), focal = Math.min(MAX_LOD_FOCAL, heightPx / 2 / Math.tan((cam.fov * DEG) / 2));
    const horizon = Math.acos(Math.min(1, 1 / D)) + Math.acos(1 / (1 + MAX_RISE)); // mountains show from beyond the horizon
    const next: Node[] = [], need = new Set<Node>();
    const visit = (n: Node) => {
      if (n.centre.angleTo(cam.position) > horizon + 2 * Math.asin(Math.min(1, n.reach / 2))) return;
      _s.center.copy(n.centre); _s.radius = n.reach + MAX_RISE;
      if (!_f.intersectsSphere(_s)) return;
      const distToCentre = n.centre.distanceTo(cam.position);
      const near = Math.max(0.02, distToCentre - n.reach * 0.75);
      // Account for grazing foreshortening near the tilted horizon so distant tiles stay at coarser LOD
      const viewCos = Math.max(0.35, _z.copy(cam.position).sub(n.centre).dot(n.centre) / Math.max(0.001, distToCentre));
      const texel = (SPAN0 / 2 ** n.z / PX) * DEG * Math.sqrt(viewCos);
      if (n.z < MAX_Z && (texel / near) * focal > MAX_TEXEL_PX) {
        n.kids ??= [0, 1, 2, 3].map(k => this.node(n.z + 1, n.row * 2 + (k >> 1), n.col * 2 + (k & 1), n));
        n.kids.forEach(visit);
        return;
      }
      next.push(n);
      for (let a: Node | null = n; a; a = a.parent) if (a.exists) { a.used = this.stamp; need.add(a); }
    };
    this.roots.forEach(visit);

    for (const n of this.shown) { if (n.mesh) n.mesh.visible = false; if (n.propMesh) n.propMesh.visible = false; }
    this.shown.clear();
    for (const n of next) this.show(n, cam.position);
    this.queue = [...need].filter(n => n.state === 'new')
      .sort((a, b) => a.z - b.z || a.centre.distanceToSquared(cam.position) - b.centre.distanceToSquared(cam.position));
    this.pump();
    this.evict();
  }

  /** Seconds, for drifting clouds and moving water. Only seen when a frame is drawn anyway. */
  setTime(t: number) { this.shared.uTime.value = t; }

  get pending() { return this.inflight + this.queue.length; }

  dispose() {
    this.gone = true;
    this.queue = [];
    this.symbols.dispose();
    for (const n of [...this.live]) this.drop(n);
    for (const m of this.extras) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    for (const d of [this.grid, this.propMat, this.bakeQuad.geometry, this.bakeMat, this.bakeHeightMat, this.noiseTex, this.cloudRT]) d.dispose();
  }

  private node(z: number, row: number, col: number, parent: Node | null): Node {
    const s = SPAN0 / 2 ** z, lat = 90 - (row + 0.5) * s, lon = -180 + (col + 0.5) * s, centre = point(lat, lon);
    // The widest corner is the one nearest the equator
    const reach = Math.max(centre.distanceTo(point(lat - s / 2, lon - s / 2)), centre.distanceTo(point(lat + s / 2, lon - s / 2)));
    return { z, row, col, parent, kids: null, centre, reach, exists: this.assets.tiles[z].has(row * (10 << z) + col), state: 'new', used: 0, rt: null, heightRT: null, mesh: null, propMesh: null };
  }

  /** Draws a tile with its own baked textures, or with the matching part of the nearest loaded ancestor. */
  private show(n: Node, eye: THREE.Vector3) {
    let src: Node | null = n;
    while (src && src.state !== 'ready') src = src.parent;
    if (!src?.rt || !src.heightRT) return;
    src.used = this.stamp;
    if (!n.mesh) {
      const s = (SPAN0 / 2 ** n.z) * DEG;
      n.mesh = new THREE.Mesh(this.grid, new THREE.ShaderMaterial({
        vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG,
        uniforms: { ...this.shared, uAlbedo: { value: null }, uHeight: { value: null }, uRect: { value: new THREE.Vector4() }, uTile: { value: new THREE.Vector4(Math.PI / 2 - n.row * s, -Math.PI + n.col * s, s, 0) } },
      }));
      n.mesh.frustumCulled = false; // culled in update()
      this.scene.add(n.mesh);
    }
    const u = (n.mesh.material as THREE.ShaderMaterial).uniforms, k = 2 ** (n.z - src.z);
    u.uAlbedo.value = src.rt.texture;
    u.uHeight.value = src.heightRT.texture;
    (u.uRect.value as THREE.Vector4).set((n.col - src.col * k) / k, (n.row - src.row * k) / k, 1 / k, 0);
    n.mesh.visible = true;
    if (this.grow.value > 0 && n.propMesh && n.centre.distanceTo(eye) < PROP_MAX_DIST + n.reach) {
      n.propMesh.visible = true;
    }
    this.shown.add(n);
  }

  private pump() {
    while (this.inflight < MAX_INFLIGHT && this.queue.length) {
      const n = this.queue.shift()!;
      if (n.state !== 'new') continue;
      n.state = 'loading'; this.inflight++;
      void this.load(n).catch(() => { n.state = 'failed'; }).finally(() => {
        this.inflight--;
        if (!this.gone) { this.onChange(); this.pump(); }
      });
    }
  }

  /** Bakes the global 2D cloud layer once on startup so per-frame clouds/shadows avoid 3D noise sampling. */
  private bakeClouds(): THREE.WebGLRenderTarget {
    const W = 1024, H = 512;
    const rt = new THREE.WebGLRenderTarget(W, H, {
      depthBuffer: false, stencilBuffer: false,
      wrapS: THREE.RepeatWrapping, wrapT: THREE.ClampToEdgeWrapping,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    });
    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_CLOUD_FRAG, depthTest: false, depthWrite: false,
      uniforms: { uNoise: { value: this.noiseTex }, uRes: { value: new THREE.Vector2(W, H) } },
    });
    this.bakeQuad.material = mat;
    const prevTarget = this.renderer.getRenderTarget(), prevAutoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.bakeScene, this.bakeCam);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.autoClear = prevAutoClear;
    mat.dispose();
    return rt;
  }

  /** Bakes the 9-plane raw tile into one pre-lit 512px RGBA8 texture + a tiny 32px height texture for vertex displacement. */
  private bake(n: Node, raw: THREE.Texture): { rt: THREE.WebGLRenderTarget; heightRT: THREE.WebGLRenderTarget } {
    const rt = new THREE.WebGLRenderTarget(PX, PX, {
      depthBuffer: false, stencilBuffer: false,
      minFilter: THREE.LinearMipmapNearestFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    });
    const heightRT = new THREE.WebGLRenderTarget(HEIGHT_PX, HEIGHT_PX, {
      depthBuffer: false, stencilBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    });
    const s = (SPAN0 / 2 ** n.z) * DEG;
    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.bakeMat.uniforms.uMap.value = raw;
    (this.bakeMat.uniforms.uTile.value as THREE.Vector4).set(Math.PI / 2 - n.row * s, -Math.PI + n.col * s, s, 0);
    this.bakeQuad.material = this.bakeMat;
    this.renderer.setRenderTarget(rt);
    this.renderer.render(this.bakeScene, this.bakeCam);
    this.bakeHeightMat.uniforms.uMap.value = raw;
    this.bakeQuad.material = this.bakeHeightMat;
    this.renderer.setRenderTarget(heightRT);
    this.renderer.render(this.bakeScene, this.bakeCam);
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.autoClear = prevAutoClear;
    this.bakeMat.uniforms.uMap.value = null;
    this.bakeHeightMat.uniforms.uMap.value = null;
    return { rt, heightRT };
  }

  private async load(n: Node) {
    const r = await fetch(`/data/world/${n.z}/${n.row}_${n.col}.webp`);
    if (!r.ok) throw new Error(String(r.status));
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    await uploadSlot(); // one tile per frame, so loading does not cause hitches
    if (this.gone) { bmp.close(); return; }
    const raw = new THREE.Texture(bmp as unknown as HTMLImageElement);
    raw.format = THREE.RedFormat;
    raw.flipY = false;
    raw.minFilter = THREE.LinearFilter;
    raw.magFilter = THREE.LinearFilter;
    raw.generateMipmaps = false;
    raw.unpackAlignment = 1;
    raw.needsUpdate = true;
    const baked = this.bake(n, raw);
    n.rt = baked.rt;
    n.heightRT = baked.heightRT;
    raw.dispose();
    n.state = 'ready';
    this.live.push(n);
    if (n.z === MAX_Z) this.plant(n, bmp);
    bmp.close();
  }

  /** Trees and buildings merged into one static pre-lit mesh per finest tile (avoids tiny instanced draw overhead). */
  private plant(n: Node, bmp: ImageBitmap) {
    const C = PROP_CELLS, step = PX + 2 * GUTTER, span = SPAN0 / 2 ** n.z;
    [[2, 0], [0, 1], [1, 1], [2, 1]].forEach(([x, y], i) => // height, water, trees, urban
      this.reader.drawImage(bmp, x * step + GUTTER, y * step + GUTTER, PX, PX, i * C, 0, C, C));
    const px = this.reader.getImageData(0, 0, C * 4, C).data, at = (i: number, r: number, c: number) => px[(r * C * 4 + i * C + c) * 4] / 255;
    let seed = (n.row * 977 + n.col) | 0;
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 8) / 16777216; };
    const near = this.cities.get(`${n.row}/${n.col}`) ?? [];
    const footArr: number[] = [], offArr: number[] = [], colArr: number[] = [], rndArr: number[] = [], idx: number[] = [];
    const cell = PROP_SCALE;
    const smooth = (e0: number, e1: number, x: number) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const backdrop = (r: number, g: number, b: number, out: [number, number, number]) => {
      const l = r * 0.21 + g * 0.72 + b * 0.07;
      for (let k = 0; k < 3; k++) {
        let c = (l + ((k === 0 ? r : k === 1 ? g : b) - l) * 0.88) * (0.52 * 1.18);
        c = (c * (1 + c * 0.18)) / (1 + c * 0.54);
        out[k] = Math.round(Math.sqrt(Math.max(0, Math.min(1, c))) * 255);
      }
    };
    const rgb: [number, number, number] = [0, 0, 0];
    let vertCount = 0;
    const emitVert = (fx: number, fy: number, fz: number, ox: number, oy: number, oz: number, r: number, g: number, b: number, v: number) => {
      footArr.push(fx, fy, fz); offArr.push(ox, oy, oz); colArr.push(r, g, b); rndArr.push(v);
      return vertCount++;
    };
    // NW upper-left sun in local tangent basis (east, south, up): (-0.62, -0.5, 0.62) normalized
    const sunE = -0.615, sunS = -0.496, sunU = 0.615;

    for (let r = 0; r < C; r++) {
      const cosLat = Math.cos((90 - n.row * span - ((r + 0.5) / C) * span) * DEG);
      for (let c = 0; c < C; c++) {
        const a = rand(), b = rand(), v = rand(), keep = rand();
        if (keep > cosLat * 1.25 || at(1, r, c) > 0.3) continue;
        const lat = 90 - (n.row + (r + a) / C) * span, lon = -180 + (n.col + (c + b) / C) * span;
        const urban = at(3, r, c), forest = at(2, r, c);
        if (urban < 0.4 && forest < 0.35 + v * 0.35) continue;
        const p = point(lat, lon, 1 + rise(at(0, r, c)) - 0.00008);
        const len = p.length(), ux = p.x / len, uy = p.y / len, uz = p.z / len;
        const el = Math.hypot(uz, -ux) || 1, ex = uz / el, ez = -ux / el;
        const sx = -ez * uy, sy = ez * ux - ex * uz, sz = ex * uy; // cross(e, up)
        const ang = urban >= 0.4 ? b * 0.6 : a * 6.28, ca = Math.cos(ang), sa = Math.sin(ang);
        const axX = ex * ca + sx * sa, axY = sy * sa, axZ = ez * ca + sz * sa;
        const azX = sx * ca - ex * sa, azY = sy * ca, azZ = sz * ca - ez * sa;

        if (urban >= 0.4) {
          let tall = 0.35 + v * 0.5;
          for (const q of near) {
            const km = Math.hypot(q.lat - lat, (q.lon - lon) * cosLat) * 111;
            tall += Math.max(0, Math.log10(q.pop / 100)) * 1.5 * Math.exp(-((km / 14) ** 2)) * (0.5 + v);
          }
          const w = cell * (0.45 + 0.28 * a), h = cell * tall * 0.85;
          const t = ((v * 7) % 1) * 0.8;
          const bR = 0.7176 + ((v > 0.6 ? 0.325 : 0.612) - 0.7176) * t;
          const bG = 0.6463 + ((v > 0.6 ? 0.401 : 0.350) - 0.6463) * t;
          const bB = 0.5467 + ((v > 0.6 ? 0.516 : 0.218) - 0.5467) * t;
          // 5 flat-shaded faces (roof + 4 walls)
          const hw = 0.5 * w;
          const faces: [number, number, number, [number, number, number][]][] = [
            [0, 0, 1, [[-hw, -hw, h], [-hw, hw, h], [hw, hw, h], [hw, -hw, h]]],
            [0, -1, 0, [[-hw, -hw, 0], [-hw, -hw, h], [hw, -hw, h], [hw, -hw, 0]]],
            [1, 0, 0, [[hw, -hw, 0], [hw, -hw, h], [hw, hw, h], [hw, hw, 0]]],
            [0, 1, 0, [[hw, hw, 0], [hw, hw, h], [-hw, hw, h], [-hw, hw, 0]]],
            [-1, 0, 0, [[-hw, hw, 0], [-hw, hw, h], [-hw, -hw, h], [-hw, -hw, 0]]],
          ];
          for (const [nx, nz, ny, corners] of faces) {
            const ne = nx * ca - nz * sa, ns = nx * sa + nz * ca;
            const sun = Math.max(0, ne * sunE + ns * sunS + ny * sunU) * 1.6;
            const sky = 0.35 + 0.35 * Math.max(0, ny);
            const lr = 1.0 * sun + 0.28 * sky, lg = 0.893 * sun + 0.428 * sky, lb = 0.718 * sun + 0.755 * sky;
            const i0 = vertCount;
            for (const [lx, lz, ly] of corners) {
              const ao = 0.55 + 0.45 * (ly > 0 ? 1 : 0);
              backdrop(bR * lr * ao, bG * lg * ao, bB * lb * ao, rgb);
              emitVert(p.x, p.y, p.z, axX * lx + azX * lz + ux * ly, axY * lx + azY * lz + uy * ly, axZ * lx + azZ * lz + uz * ly, rgb[0], rgb[1], rgb[2], v);
            }
            idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
          }
        } else {
          const w = cell * (0.72 + 0.45 * a), h = cell * (0.85 + 0.65 * b);
          const lat2 = uy * uy, warm = smooth(0.42, 0.12, lat2), cold = smooth(0.62, 0.78, lat2), mul = 0.75 + 0.6 * v;
          const gR = (0.0518 + (0.0154 - 0.0518) * warm), gG = (0.1482 + (0.1560 - 0.1482) * warm), gB = (0.0259 + (0.0202 - 0.0259) * warm);
          const bR = (gR + (0.0290 - gR) * cold) * mul, bG = (gG + (0.0992 - gG) * cold) * mul, bB = (gB + (0.0474 - gB) * cold) * mul;
          const r0 = 0.5 * w;
          const topLight = sunU * 1.6;
          backdrop(bR * (topLight + 0.196), bG * (topLight * 0.893 + 0.300), bB * (topLight * 0.718 + 0.529), rgb);
          const tip = emitVert(p.x, p.y, p.z, ux * h, uy * h, uz * h, rgb[0], rgb[1], rgb[2], v);
          const ring0 = vertCount;
          for (let k = 0; k < 4; k++) {
            const dx = k === 0 ? 1 : k === 2 ? -1 : 0, dz = k === 1 ? 1 : k === 3 ? -1 : 0;
            const ne = (dx * ca - dz * sa) * 0.8, ns = (dx * sa + dz * ca) * 0.8;
            const sun = Math.max(0, ne * sunE + ns * sunS + 0.6 * sunU) * 1.6;
            const sky = 0.56;
            const ao = 0.55;
            backdrop(bR * (sun + 0.28 * sky) * ao, bG * (sun * 0.893 + 0.428 * sky) * ao, bB * (sun * 0.718 + 0.755 * sky) * ao, rgb);
            emitVert(p.x, p.y, p.z, (axX * dx + azX * dz) * r0, (axY * dx + azY * dz) * r0, (axZ * dx + azZ * dz) * r0, rgb[0], rgb[1], rgb[2], v);
          }
          for (let k = 0; k < 4; k++) idx.push(ring0 + ((k + 1) & 3), ring0 + k, tip);
        }
      }
    }
    if (!idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('foot', new THREE.Float32BufferAttribute(footArr, 3));
    g.setAttribute('offset', new THREE.Float32BufferAttribute(offArr, 3));
    g.setAttribute('color', new THREE.Uint8BufferAttribute(colArr, 3, true));
    g.setAttribute('rnd', new THREE.Float32BufferAttribute(rndArr, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.propMat);
    m.frustumCulled = false; m.visible = false; m.renderOrder = 0.2;
    this.scene.add(m);
    n.propMesh = m;
  }

  private evict() {
    if (this.live.length <= MAX_CACHED) return;
    for (const n of this.live.filter(n => n.used < this.stamp).sort((a, b) => a.used - b.used)) {
      if (this.live.length <= MAX_CACHED) break;
      this.drop(n);
    }
  }

  private drop(n: Node) {
    this.live.splice(this.live.indexOf(n), 1);
    n.rt?.dispose(); n.rt = null;
    n.heightRT?.dispose(); n.heightRT = null;
    n.state = 'new';
    if (n.propMesh) { this.scene.remove(n.propMesh); n.propMesh.geometry.dispose(); n.propMesh = null; }
    if (n.mesh) { this.scene.remove(n.mesh); (n.mesh.material as THREE.Material).dispose(); n.mesh = null; }
  }
}

let slot: Promise<unknown> = Promise.resolve();
const uploadSlot = () => (slot = slot.then(() => new Promise(r => requestAnimationFrame(r))));

/** Unit tile (u, v, skirt). The skirt hangs down around the edge and hides cracks between levels of detail. */
function terrainGrid(): THREE.BufferGeometry {
  const n = GRID + 3, v: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const clamp = (k: number) => Math.min(GRID, Math.max(0, k - 1)) / GRID;
    v.push(clamp(j), clamp(i), i === 0 || j === 0 || i === n - 1 || j === n - 1 ? 1 : 0);
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < n - 1; j++) {
    const a = i * n + j, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('grid', new THREE.Float32BufferAttribute(v, 3));
  g.setIndex(idx);
  return g;
}
