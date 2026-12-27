// The drawn 3D world: terrain tiles with levels of detail, trees and buildings close up, clouds and air. Presentation only.
import * as THREE from 'three';
import { fxOn } from './fx';
import { MAX_RISE, rise, type City, type WorldAssets } from './ground';
import { noiseVolume } from './noise';
import { Symbols } from './Symbols';
import { AIR_FRAG, AIR_VERT, BAKE_CLOUD_FRAG, BAKE_FRAG, BAKE_HEIGHT_FRAG, BAKE_VERT, CLOUD_FRAG, CLOUD_VERT, PROP_FRAG, PORT_MARGIN, PORT_SPREAD, PROP_SHADOW_FRAG, PROP_VERT, TERRAIN_FRAG, TERRAIN_VERT } from './shaders';

const DEG = Math.PI / 180;
const MAX_Z = 3, SPAN0 = 36, PX = 512, HEIGHT_PX = 64, GUTTER = 4; // tile layout of scripts/build_world.py
const GRID = 64; // mesh cells per tile side for crisp mountain silhouettes
const MAX_TEXEL_PX = 2.0, ROUGH_TEXEL_PX = 3.4; // split a tile when one of its texels covers more screen pixels than this; without 'Sharp terrain'
const MAX_LOD_FOCAL = 2200; // cap effective focal length for tile splitting while keeping 1440p/4K sharp
const MAX_CACHED = 128; // about 80 are in use at once; 1.4 MB each with mipmaps, up to 5 MB with trees and buildings
const MAX_INFLIGHT = 8;
const PROP_CELLS = 76; // tree and building raster per finest tile
const PLANT_MS = 3; // per frame, while placing trees and buildings
const PROP_SCALE = (SPAN0 / 2 ** MAX_Z / 60) * DEG; // keep crisp visual prop size independent of grid spacing
const PROPS_FROM = 1.62, PROPS_FULL = 1.34; // camera distances between which trees and buildings grow
const PORT_REACH = 0.03; // airports this close to a tree or building (190 km) can move it
const PORT_UNITS = [1.6e-4, 2.3e-4]; // globe radii per pixel of an airport model, at the automatic zoom and further out: new places are on land for both

type Uniforms = Record<string, THREE.IUniform>;
interface Node {
  z: number; row: number; col: number; parent: Node | null; kids: Node[] | null;
  centre: THREE.Vector3; reach: number; // bounding sphere on the globe surface
  exists: boolean; state: 'new' | 'loading' | 'ready' | 'failed'; used: number;
  rt: THREE.WebGLRenderTarget | null; heightRT: THREE.WebGLRenderTarget | null; mesh: THREE.Mesh | null; propMesh: THREE.Mesh | null; // its trees and buildings, with their shadows as child
  planting: boolean; bare: boolean; // its trees and buildings are being placed; it has none
  leaf: boolean; // no finer tiles exist (open sea)
  homes: Float32Array | null; ports: string; // where the trees and buildings stood without airports; the airports they made room for
}
/** Airport model as an obstacle for trees and buildings. `x`, `z`: its axes; the rest in widths of the model. */
export interface Port { i: number; at: THREE.Vector3; x: THREE.Vector3; z: THREE.Vector3; px: number; cx: number; cz: number; hx: number; hz: number }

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
  private planter: Promise<void> = Promise.resolve();
  private gone = false;
  private grid = terrainGrid();
  private propMat: THREE.ShaderMaterial;
  private propShadowMat: THREE.ShaderMaterial;
  private ownTiles = new Set<string>(); // finest tiles with own land; elsewhere trees and buildings are not drawn
  private ports: Port[] = [];
  private portTex: THREE.DataTexture | null = null;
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

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private assets: WorldAssets, overlay: THREE.Texture, status: THREE.Texture, private onChange: () => void) {
    this.noiseTex = noiseVolume();
    this.bakeQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.bakeQuad.frustumCulled = false;
    this.bakeScene.add(this.bakeQuad);
    this.cloudRT = this.bakeClouds();
    this.shared = {
      uTime: { value: 0 }, uSun: { value: new THREE.Vector3(0, 0, 1) }, uEye: { value: new THREE.Vector3() },
      uClouds: { value: 1 }, uOverlay: { value: overlay }, uCloudMap: { value: this.cloudRT.texture }, uNoise: { value: this.noiseTex },
      uWind: { value: 1 }, uWaves: { value: 1 }, uIntro: { value: 0 }, uStatus: { value: status }, uLocked: { value: 1 }, uGround: { value: 1 }, uLights: { value: 1 },
    };
    this.bakeMat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, depthTest: false, depthWrite: false,
      uniforms: { uNoise: { value: this.noiseTex }, uMap: { value: null }, uTile: { value: new THREE.Vector4() }, uSize: { value: PX }, uIntro: { value: 0 } },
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
    const { uEye, uTime, uStatus, uLocked, uLights, uIntro } = this.shared;
    const uniforms = { uEye, uTime, uIntro, uWind: this.shared.uWind, uStatus, uLocked, uLights, uGrow: this.grow, uPropRange: { value: 1 }, uPorts: { value: null }, uFocal: { value: 1 }, uSize: { value: 0 } };
    this.propMat = new THREE.ShaderMaterial({ vertexShader: PROP_VERT, fragmentShader: PROP_FRAG, uniforms });
    // Blended, but drawn with the opaque things: after the terrain, before the countdown circles, trees and buildings
    this.propShadowMat = new THREE.ShaderMaterial({ vertexShader: PROP_VERT, fragmentShader: PROP_SHADOW_FRAG, defines: { PROP_SHADOW: 1 }, uniforms, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrcAlpha: THREE.OneFactor, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40 });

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
    this.applyFx();
    // Compiles what only shows close up in the background, otherwise the first zoom in hitches
    const warm = new THREE.Scene();
    const add = (mats: THREE.Material[], ...attributes: string[]) => { // three.js compiles another variant for other attributes
      const g = new THREE.BufferGeometry();
      for (const k of attributes) g.setAttribute(k, new THREE.Float32BufferAttribute([0, 0, 0], 3));
      for (const m of mats) warm.add(new THREE.Mesh(g, m));
    };
    add([this.propMat, this.propShadowMat], 'foot');
    add(this.symbols.materials.solid, 'position', 'normal');
    add(this.symbols.materials.sprites, 'position');
    void renderer.compileAsync(warm, this.bakeCam, scene);
  }

  /** Reads the switches in fx.ts. */
  applyFx() {
    const locked = +fxOn('locked'), replant = locked !== this.shared.uLocked.value;
    this.shared.uLocked.value = locked; this.shared.uGround.value = +fxOn('ground'); this.shared.uLights.value = +fxOn('lights');
    this.propShadowMat.visible = fxOn('shadows');
    this.shared.uWind.value = +fxOn('wind'); this.shared.uWaves.value = +fxOn('waves');
    for (const n of this.live) if (n.propMesh) this.showProps(n.propMesh);
    this.symbols.applyFx();
    if (replant) this.replant();
  }

  // Trees precede buildings in both index buffers, so toggling either needs no new mesh or upload.
  private showProps(mesh: THREE.Mesh) {
    for (const g of [mesh.geometry, (mesh.children[0] as THREE.Mesh).geometry]) {
      const start = fxOn('trees') ? 0 : g.userData.trees;
      g.setDrawRange(start, (fxOn('buildings') ? g.index!.count : g.userData.trees) - start);
    }
  }

  /** Rasterise at tile resolution. The stroke covers narrow islands and both sides of tile edges. */
  setStatus(draw: (ctx: OffscreenCanvasRenderingContext2D, w: number, h: number) => void) {
    const w = 360 / (SPAN0 / 2 ** MAX_Z), h = w / 2, ctx = new OffscreenCanvas(w, h).getContext('2d')!;
    ctx.lineJoin = 'round';
    draw(ctx, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    this.ownTiles.clear();
    for (let i = 0; i < w * h; i++) if (px[i * 4 + 3]) this.ownTiles.add(`${Math.floor(i / w)}/${i % w}`);
    this.replant();
  }

  /** Selects the visible tiles for this camera. `dist` is the distance of the untilted camera to the globe centre. */
  update(cam: THREE.PerspectiveCamera, heightPx: number, dist: number, intro: number) {
    // The title scene keeps its original landscape. Coarser tiles stay visible until they are baked again.
    if ((this.shared.uIntro.value > 0.5) !== (intro > 0.5)) {
      for (const n of [...this.live]) if (n.z === MAX_Z) this.drop(n); else if (n.state !== 'loading') n.state = 'new'; // one still loading bakes for the new scene
    }
    this.shared.uIntro.value = intro;
    this.stamp++;
    cam.updateMatrixWorld();
    (this.shared.uEye.value as THREE.Vector3).copy(cam.position);
    cam.matrixWorld.extractBasis(_x, _y, _z);
    (this.shared.uSun.value as THREE.Vector3).set(0, 0, 0).addScaledVector(_x, -0.62).addScaledVector(_y, 0.5).addScaledVector(_z, 0.62).normalize();
    // Clouds dress up the far view and clear away when the map is used close up
    this.shared.uClouds.value = fxOn('clouds') ? THREE.MathUtils.smoothstep(dist, 1.35, 2.3) : 0;
    this.clouds.visible = this.shared.uClouds.value > 0;
    this.air.visible = dist > 1.24;
    this.grow.value = 1 - THREE.MathUtils.smoothstep(dist, PROPS_FULL, PROPS_FROM);

    _f.setFromProjectionMatrix(_m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const D = cam.position.length(), focal = Math.min(MAX_LOD_FOCAL, heightPx / 2 / Math.tan((cam.fov * DEG) / 2));
    const horizon = Math.acos(Math.min(1, 1 / D)) + Math.acos(1 / (1 + MAX_RISE)); // mountains show from beyond the horizon
    const texelPx = fxOn('fine') ? MAX_TEXEL_PX : ROUGH_TEXEL_PX;
    const next: Node[] = [], need = new Set<Node>();
    // Match the projected texel threshold of the last split, allowing for the parent tile's radius.
    this.propMat.uniforms.uPropRange.value = (SPAN0 * DEG / 2 ** (MAX_Z - 1) / PX) * focal / texelPx;
    const visit = (n: Node) => {
      if (n.centre.angleTo(cam.position) > horizon + 2 * Math.asin(Math.min(1, n.reach / 2))) return;
      _s.center.copy(n.centre); _s.radius = n.reach + MAX_RISE;
      if (!_f.intersectsSphere(_s)) return;
      const distToCentre = n.centre.distanceTo(cam.position);
      const near = Math.max(0.02, distToCentre - n.reach * 0.75);
      // Account for grazing foreshortening near the tilted horizon so distant tiles stay at coarser LOD
      const viewCos = Math.max(0.35, _z.copy(cam.position).sub(n.centre).dot(n.centre) / Math.max(0.001, distToCentre));
      const texel = (SPAN0 / 2 ** n.z / PX) * DEG * Math.sqrt(viewCos);
      if (!n.leaf && (texel / near) * focal > texelPx) {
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
    for (const n of next) this.show(n);
    this.queue = [...need].filter(n => n.state === 'new')
      .sort((a, b) => a.z - b.z || a.centre.distanceToSquared(cam.position) - b.centre.distanceToSquared(cam.position));
    this.pump();
    this.evict();
  }

  /** Seconds, for drifting clouds and moving water. Only seen when a frame is drawn anyway. */
  setTime(t: number) { this.shared.uTime.value = t; }

  /** Size of the airport models, see Symbols.setView. */
  setPortSize(focal: number, size: number) { this.propMat.uniforms.uFocal.value = focal; this.propMat.uniforms.uSize.value = size; }

  /** Trees and buildings make room for these airports. `count`: airports in the whole run. */
  setPorts(list: { i: number; step: number }[], at: THREE.Vector3[], headings: THREE.Vector3[], count: number) {
    this.ports = list.map(({ i, step }) => {
      const { px, box } = this.symbols.footprint(step), up = at[i].clone().normalize(), z = headings[i];
      return { i, at: at[i], z, x: up.cross(z), px, cx: (box.min.x + box.max.x) / 2, cz: (box.min.z + box.max.z) / 2, hx: (box.max.x - box.min.x) / 2, hz: (box.max.z - box.min.z) / 2 };
    });
    if (!this.portTex) {
      this.portTex = new THREE.DataTexture(new Float32Array(count * 12), count, 3, THREE.RGBAFormat, THREE.FloatType);
      this.propMat.uniforms.uPorts.value = this.portTex;
    }
    const data = this.portTex.image.data as Float32Array;
    for (const p of this.ports) [[p.at.x, p.at.y, p.at.z, p.px], [p.z.x, p.z.y, p.z.z, 0], [p.cx, p.cz, p.hx, p.hz]].forEach((v, row) => data.set(v, (row * count + p.i) * 4));
    this.portTex.needsUpdate = true;
    for (const n of this.live) this.makeRoom(n);
  }

  get pending() { return this.inflight + this.queue.length; }

  dispose() {
    this.gone = true;
    this.queue = [];
    this.symbols.dispose();
    for (const n of [...this.live]) this.drop(n);
    for (const m of this.extras) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    for (const d of [this.grid, this.propMat, this.propShadowMat, this.bakeQuad.geometry, this.bakeMat, this.bakeHeightMat, this.noiseTex, this.cloudRT, this.portTex]) d?.dispose();
  }

  /** Whether any finer tile exists below this one; a level in between can be missing. */
  private finer(z: number, row: number, col: number): boolean {
    return z < MAX_Z && [0, 1, 2, 3].some(k => {
      const r = row * 2 + (k >> 1), c = col * 2 + (k & 1);
      return this.assets.tiles[z + 1].has(r * (10 << (z + 1)) + c) || this.finer(z + 1, r, c);
    });
  }

  private node(z: number, row: number, col: number, parent: Node | null): Node {
    const s = SPAN0 / 2 ** z, lat = 90 - (row + 0.5) * s, lon = -180 + (col + 0.5) * s, centre = point(lat, lon);
    // The widest corner is the one nearest the equator
    const reach = Math.max(centre.distanceTo(point(lat - s / 2, lon - s / 2)), centre.distanceTo(point(lat + s / 2, lon - s / 2)));
    return { z, row, col, parent, kids: null, leaf: !this.finer(z, row, col), centre, reach, exists: this.assets.tiles[z].has(row * (10 << z) + col), state: 'new', used: 0, rt: null, heightRT: null, mesh: null, propMesh: null, planting: false, bare: false, homes: null, ports: '' };
  }

  /** Draws a tile with its own baked textures, or with the matching part of the nearest loaded ancestor. */
  private show(n: Node) {
    let src: Node | null = n;
    while (src && !src.rt) src = src.parent;
    if (!src?.rt || !src.heightRT) return;
    src.used = this.stamp;
    if (!n.mesh) {
      const s = (SPAN0 / 2 ** n.z) * DEG;
      n.mesh = new THREE.Mesh(this.grid, new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: TERRAIN_VERT, fragmentShader: TERRAIN_FRAG,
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
    if (this.grow.value > 0 && n.propMesh) n.propMesh.visible = this.planted(n);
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
    const W = 2048, H = 1024;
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
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true,
    });
    rt.texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    const heightRT = new THREE.WebGLRenderTarget(HEIGHT_PX, HEIGHT_PX, {
      depthBuffer: false, stencilBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
    });
    const s = (SPAN0 / 2 ** n.z) * DEG;
    const prevTarget = this.renderer.getRenderTarget();
    const prevAutoClear = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.bakeMat.uniforms.uMap.value = raw;
    this.bakeMat.uniforms.uIntro.value = +(this.shared.uIntro.value > 0.5);
    (this.bakeMat.uniforms.uTile.value as THREE.Vector4).set(Math.PI / 2 - n.row * s, -Math.PI + n.col * s, s, n.z === MAX_Z && this.shared.uIntro.value <= 0.5 ? PROP_CELLS / s : 0);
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
    if (n.rt) { n.rt.dispose(); n.heightRT?.dispose(); } else this.live.push(n);
    n.rt = baked.rt;
    n.heightRT = baked.heightRT;
    raw.dispose();
    n.state = 'ready';
    const plan = n.z === MAX_Z && this.planted(n) ? this.readPlan(bmp) : null;
    bmp.close();
    if (plan) { // one tile at a time; shows its ground meanwhile
      this.onChange();
      n.planting = true;
      const rt = n.rt;
      await (this.planter = this.planter.then(() => { if (!this.gone && n.rt === rt) return this.plant(n, plan); }));
    }
  }

  /** Whether this finest tile gets trees and buildings: only with own land, or everywhere when locked countries are not dimmed. */
  private planted(n: Node) { return !this.shared.uLocked.value || this.ownTiles.has(`${n.row}/${n.col}`); }
  /** Loads tiles again that need trees and buildings now. */
  private replant() { for (const n of [...this.live]) if (n.z === MAX_Z && !n.propMesh && !n.planting && !n.bare && this.planted(n)) this.drop(n); }

  /** Height, water, trees and urban per cell, next to each other. */
  private readPlan(bmp: ImageBitmap) {
    const C = PROP_CELLS, step = PX + 2 * GUTTER;
    [[2, 0], [0, 1], [1, 1], [2, 1]].forEach(([x, y], i) => // height, water, trees, urban
      this.reader.drawImage(bmp, x * step + GUTTER, y * step + GUTTER, PX, PX, i * C, 0, C, C));
    return this.reader.getImageData(0, 0, C * 4, C).data;
  }

  /** Trees and buildings merged into one static pre-lit mesh per finest tile (avoids tiny instanced draw overhead). Spread over frames, so it does not cause hitches. */
  private async plant(n: Node, px: Uint8ClampedArray) {
    const C = PROP_CELLS, span = SPAN0 / 2 ** n.z, rt = n.rt;
    const at = (i: number, r: number, c: number) => px[(r * C * 4 + i * C + c) * 4] / 255;
    let seed = (n.row * 977 + n.col) | 0;
    const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return (seed >>> 8) / 16777216; };
    const near = this.cities.get(`${n.row}/${n.col}`) ?? [];
    const footArr: number[] = [], offArr: number[] = [], colArr: number[] = [], rndArr: number[] = [], winArr: number[] = [], trees: number[] = [], houses: number[] = [], treeShade: number[] = [], houseShade: number[] = [];
    const cell = PROP_SCALE, intro = this.shared.uIntro.value > 0.5;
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
    const emitVert = (fx: number, fy: number, fz: number, ox: number, oy: number, oz: number, r: number, g: number, b: number, v: number, u = 0, w = 0, kind = 0) => {
      footArr.push(fx, fy, fz); offArr.push(ox, oy, oz); colArr.push(r, g, b); rndArr.push(v); winArr.push(u, w, kind, v * 255);
      return vertCount++;
    };
    // NW upper-left sun in local tangent basis (east, south, up): (-0.62, -0.5, 0.62) normalized
    const sunE = -0.615, sunS = -0.496, sunU = 0.615;

    let since = performance.now();
    for (let r = 0; r < C; r++) {
      if (performance.now() - since > PLANT_MS) {
        await new Promise(requestAnimationFrame);
        if (this.gone || n.rt !== rt) return; // dropped meanwhile
        since = performance.now();
      }
      const cosLat = Math.cos((90 - n.row * span - ((r + 0.5) / C) * span) * DEG);
      for (let c = 0; c < C; c++) {
        const a = rand(), b = rand(), v = rand(), keep = rand();
        if (keep > cosLat * 1.25 || at(1, r, c) > 0.3) continue;
        const urban = at(3, r, c), forest = at(2, r, c);
        if (urban < 0.4 && forest < 0.35 + v * 0.35) continue;
        const idx = urban >= 0.4 ? houses : trees, shadeIdx = urban >= 0.4 ? houseShade : treeShade;
        const town = urban >= 0.4 && !intro, pitch = span / C;
        const lat = 90 - (n.row * C + r + (town ? 0.45 + a * 0.1 : a)) * pitch;
        const lon = -180 + (n.col * C + c + (town ? 0.45 + b * 0.1 : b)) * pitch;
        // Same curved streets as the terrain bake, in global cell coordinates.
        const bend = lat * DEG * 22;
        if (town && ((n.row * C + r) % 4 === 0 || Math.floor(n.col * C + c + 0.5 + 21 * Math.sin(bend)) % 5 === 0)) continue;
        const p = point(lat, lon, 1 + rise(at(0, r, c)) - 0.00008);
        const len = p.length(), ux = p.x / len, uy = p.y / len, uz = p.z / len;
        const el = Math.hypot(uz, -ux) || 1, ex = uz / el, ez = -ux / el;
        const sx = -ez * uy, sy = ez * ux - ex * uz, sz = ex * uy; // cross(e, up)
        const ang = town ? -Math.atan(21 * pitch * DEG * 22 * Math.cos(bend) * cosLat) : urban >= 0.4 ? b * 0.6 : a * 6.28, ca = Math.cos(ang), sa = Math.sin(ang);
        const axX = ex * ca + sx * sa, axY = sy * sa, axZ = ez * ca + sz * sa;
        const azX = sx * ca - ex * sa, azY = sy * ca, azZ = sz * ca - ez * sa;

        /** Shadow on flat ground: the outline of the points and of where the sun throws them. Points: right, back, height in the axes of the object. */
        const shade = (pts: [number, number, number][]) => {
          const flat = pts.map(([lx, lz, ly]) => [lx * ca - lz * sa + ly * 0.62, lx * sa + lz * ca + ly * 0.5]); // east, south
          const hull = outline(flat).map(([e, so]) => emitVert(p.x, p.y, p.z, ex * e + sx * so + ux * cell * 0.03, sy * so + uy * cell * 0.03, ez * e + sz * so + uz * cell * 0.03, 0, 0, 0, v));
          for (let k = 2; k < hull.length; k++) shadeIdx.push(hull[0], hull[k - 1], hull[k]);
        };
        /** Flat-shaded face; `win` = columns and floors of windows. */
        const face = (corners: [number, number, number][], [nx, nz, ny]: [number, number, number], [cr, cg, cb]: number[], win?: [number, number], kind = win ? 1 : 0) => {
          const ne = nx * ca - nz * sa, ns = nx * sa + nz * ca;
          const sun = Math.max(0, ne * sunE + ns * sunS + ny * sunU) * 1.6, sky = 0.35 + 0.35 * Math.max(0, ny), i0 = vertCount;
          const lr = sun + 0.28 * sky, lg = 0.893 * sun + 0.428 * sky, lb = 0.718 * sun + 0.755 * sky;
          corners.forEach(([lx, lz, ly], k) => {
            const ao = intro ? (ly > 0 ? 1 : 0.55) : ny === 0 && (k === 0 || k === 3) && corners.length === 4 ? (ly === 0 ? 0.34 : 0.62) : 1;
            backdrop(cr * lr * ao, cg * lg * ao, cb * lb * ao, rgb);
            emitVert(p.x, p.y, p.z, axX * lx + azX * lz + ux * ly, axY * lx + azY * lz + uy * ly, axZ * lx + azZ * lz + uz * ly, rgb[0], rgb[1], rgb[2], v,
              win && k > 1 ? win[0] : 0, win && (k === 1 || k === 2) ? win[1] : 0, kind);
          });
          for (let k = 2; k < corners.length; k++) idx.push(i0, i0 + k - 1, i0 + k);
        };
        /** Walls around x, z from height y0 to y1. */
        const walls = (x: number, z: number, hw: number, hd: number, y0: number, y1: number, color: number[], win?: [number, number], kind?: number) => {
          for (const [nx, nz] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
            const tx = -nz, tz = nx, e = nx ? hd : hw, d = nx ? hw : hd; // along the wall
            const at = (k: number, y: number): [number, number, number] => [x + nx * d + tx * e * k, z + nz * d + tz * e * k, y];
            face([at(-1, y0), at(-1, y1), at(1, y1), at(1, y0)], [nx, nz, 0], color, win, kind);
          }
        };
        const block = (x: number, z: number, hw: number, hd: number, y0: number, y1: number, color: number[], win?: [number, number], roof = color, kind?: number) => {
          walls(x, z, hw, hd, y0, y1, color, win, kind);
          face([[x - hw, z - hd, y1], [x - hw, z + hd, y1], [x + hw, z + hd, y1], [x + hw, z - hd, y1]], [0, 0, 1], roof, undefined, kind);
        };

        if (urban >= 0.4) {
          let tall = intro ? 0.35 + v * 0.5 : 0.30 + v * 0.46;
          for (const q of near) {
            const km = Math.hypot(q.lat - lat, (q.lon - lon) * cosLat) * 111;
            tall += Math.max(0, Math.log10(q.pop / 100)) * (intro ? 1.5 : 1.65) * Math.exp(-((km / (intro ? 14 : 11)) ** 2)) * (0.5 + v);
          }
          const w = cell * (intro ? 0.38 + 0.25 * a : 0.34 + 0.18 * a), h = cell * tall * 0.75, hw = w / 2, t = ((v * 7) % 1) * 0.8;
          const wall = [0.7176, 0.6463, 0.5467].map((c, k) => c + ((v > 0.6 ? [0.325, 0.401, 0.516] : [0.612, 0.350, 0.218])[k] - c) * t);
          const floors = Math.max(2, Math.round(h / cell * 6));
          if (town && tall < 0.75 && b < 0.32) {
            const roof = b < 0.15 ? [0.26, 0.32, 0.34] : [0.63, 0.45, 0.29];
            block(0, 0, hw, hw * 0.7, 0, h * 0.8, wall, [3, 2], roof);
            shade([[-hw, -hw * 0.7, 0], [hw, -hw * 0.7, h * 0.8], [hw, hw * 0.7, h * 0.8], [-hw, hw * 0.7, 0]]);
          } else if (tall < 0.75) { // houses: two gabled roofs next to each other
            for (const [x, size] of [[-0.55, 1], [0.6, 0.72 + 0.3 * b]]) {
              const hx = hw * 0.48 * size, hz = hw * 0.8 * size, e = h * 0.5 * size, top = h * size, x0 = x * hw, roof = v > 0.35 ? [0.46, 0.17, 0.10] : [0.24, 0.23, 0.25];
              walls(x0, 0, hx, hz, 0, e, wall, [2, 2]);
              for (const k of [1, -1]) {
                face([[x0 + k * hx * 1.12, -k * hz * 1.08, e], [x0, -k * hz * 1.08, top], [x0, k * hz * 1.08, top], [x0 + k * hx * 1.12, k * hz * 1.08, e]], [k * 0.7, 0, 0.7], roof);
                face([[x0 - k * hx, k * hz, e], [x0, k * hz, top], [x0 + k * hx, k * hz, e]].reverse() as [number, number, number][], [0, k, 0], wall);
              }
              shade([[x0 - hx, -hz, 0], [x0 + hx, -hz, 0], [x0 + hx, hz, 0], [x0 - hx, hz, 0], [x0, -hz, top], [x0, hz, top]]);
            }
          } else {
            const step = tall > 1.3 ? 0.62 + 0.15 * b : 1, roof = wall.map(c => c * 0.8 + 0.06); // towers get narrower towards the top
            block(0, 0, hw, hw, 0, h * step, wall, [4, Math.round(floors * step)], roof);
            if (step < 1) {
              block(0, 0, hw * 0.66, hw * 0.66, h * step, h, wall, [3, Math.max(1, Math.round(floors * (1 - step)))], roof);
              block(0, 0, hw * 0.07, hw * 0.07, h, h + cell * 0.32, [0.4, 0.4, 0.42]);
              block(0, 0, hw * 0.13, hw * 0.13, h + cell * 0.3, h + cell * 0.36, [0.6, 0.1, 0.06], undefined, undefined, 2);
            } else block(hw * 0.3, -hw * 0.2, hw * 0.35, hw * 0.3, h, h + cell * 0.05, [0.5, 0.5, 0.5]); // machine room
            const top = step < 1 ? hw * 0.66 : hw;
            shade([...[-1, 1].flatMap(i => [-1, 1].map((j): [number, number, number] => [i * hw, j * hw, 0])), ...[-1, 1].flatMap(i => [-1, 1].map((j): [number, number, number] => [i * hw, j * hw, h * step])),
              ...[-1, 1].flatMap(i => [-1, 1].map((j): [number, number, number] => [i * top, j * top, h]))]);
          }
        } else {
          const lat2 = uy * uy, warm = smooth(0.42, 0.12, lat2), cold = smooth(0.62, 0.78, lat2), grove = intro ? 0 : Math.sin(ux * 640 + uz * 370) * Math.sin(uy * 870 - ux * 210);
          const mul = intro ? 0.75 + 0.6 * v : 0.90 + 0.32 * v + 0.28 * grove;
          const conifer = keep * 7 % 1 < 0.22 + 0.32 * grove + cold + Math.max(0, at(0, r, c) - 0.48) * 4 - warm * 0.2; // north and in the mountains
          const edge = intro ? 1 : 0.48 + 0.52 * smooth(0.35, 0.82, forest + grove * 0.14);
          const w = cell * (0.62 + 0.4 * a) * Math.sqrt(edge), h = cell * (0.75 + 0.6 * b) * edge * (conifer ? 1 : 0.8);
          const gR = (0.0518 + (0.0154 - 0.0518) * warm), gG = (0.1482 + (0.1560 - 0.1482) * warm), gB = (0.0259 + (0.0202 - 0.0259) * warm);
          let bR = (gR + (0.0290 - gR) * cold) * mul, bG = (gG + (0.0992 - gG) * cold) * mul, bB = (gB + (0.0474 - gB) * cold) * mul;
          if (!conifer) { bR *= 1.1 + 0.4 * a; bG *= 1.2; } // leaves are lighter and more yellow than needles
          const S = intro ? 6 : 5, base = intro ? 0.55 : 0.34;
          /** Ring of points; `ny` = how far the side looks up. */
          const ring = (y: number, rad: number, ny: number, k0 = 0) => {
            const i0 = vertCount, ao = base + (1 - base) * y, side = Math.sqrt(1 - ny * ny), sky = 0.35 + 0.35 * Math.max(0, ny);
            for (let k = 0; k < S; k++) {
              const theta = ((k + k0) / S) * Math.PI * 2, dx = Math.cos(theta), dz = Math.sin(theta);
              const sun = Math.max(0, (dx * ca - dz * sa) * side * sunE + (dx * sa + dz * ca) * side * sunS + ny * sunU) * 1.6;
              backdrop(bR * (sun + 0.28 * sky) * ao, bG * (sun * 0.893 + 0.428 * sky) * ao, bB * (sun * 0.718 + 0.755 * sky) * ao, rgb);
              emitVert(p.x, p.y, p.z, (axX * dx + azX * dz) * rad + ux * h * y, (axY * dx + azY * dz) * rad + uy * h * y, (axZ * dx + azZ * dz) * rad + uz * h * y, rgb[0], rgb[1], rgb[2], v, 0, 0, 3);
            }
            return i0;
          };
          const tip = (y: number) => {
            const ao = base + (1 - base) * y, sun = sunU * 1.6;
            backdrop(bR * (sun + 0.196) * ao, bG * (sun * 0.893 + 0.300) * ao, bB * (sun * 0.718 + 0.529) * ao, rgb);
            return emitVert(p.x, p.y, p.z, ux * h * y, uy * h * y, uz * h * y, rgb[0], rgb[1], rgb[2], v, 0, 0, 3);
          };
          const cap = (i0: number, top: number) => { for (let k = 0; k < S; k++) idx.push(i0 + ((k + 1) % S), i0 + k, top); };
          if (edge < 0.67) cap(ring(0.06, w * 0.56, 0.4), tip(0.63));
          else if (conifer) for (const [y0, y1, rFrac] of [[0, 0.7, 0.5], [0.38, 1.0, 0.36]] as const) cap(ring(y0, w * rFrac, 0.6), tip(y1)); // two stacked cones
          else { // round crown
            const rings = intro ? [ring(0.05, w * 0.3, -0.3), ring(0.42, w * 0.5, 0.25), ring(0.8, w * 0.34, 0.75)] : [ring(0.16, w * 0.46, 0), ring(0.72, w * 0.4, 0.6)];
            for (let j = 0; j < rings.length - 1; j++) for (let k = 0; k < S; k++) {
              const k1 = (k + 1) % S, [lo, hi] = [rings[j], rings[j + 1]];
              idx.push(lo + k1, lo + k, hi + k, lo + k1, hi + k, hi + k1);
            }
            cap(rings[rings.length - 1], tip(1));
          }
          const around = (rad: number, y: number) => Array.from({ length: S }, (_, k): [number, number, number] => [Math.cos(k / S * 6.283) * rad, Math.sin(k / S * 6.283) * rad, y]);
          shade(edge < 0.67 ? around(w * 0.55, 0) : conifer ? [...around(w * 0.46, 0), [0, 0, h]] : [...around(w * 0.38, 0), ...around(w * 0.42, h * 0.6)]);
        }
      }
    }
    n.planting = false;
    n.bare = !trees.length && !houses.length;
    if (n.bare) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('foot', new THREE.Float32BufferAttribute(footArr, 3));
    g.setAttribute('offset', new THREE.Float32BufferAttribute(offArr, 3));
    g.setAttribute('color', new THREE.Uint8BufferAttribute(colArr, 3, true));
    g.setAttribute('rnd', new THREE.Float32BufferAttribute(rndArr, 1));
    g.setAttribute('win', new THREE.Uint8BufferAttribute(winArr, 4));
    g.setAttribute('port', new THREE.Float32BufferAttribute(new Float32Array(vertCount * 2).fill(-1), 2));
    g.setAttribute('lift', new THREE.Float32BufferAttribute(new Float32Array(vertCount * 2).fill(1), 2));
    g.userData.trees = trees.length;
    g.setIndex(trees.concat(houses));
    const m = new THREE.Mesh(g, this.propMat);
    m.frustumCulled = false; m.visible = false; m.renderOrder = 0.2;
    this.scene.add(m);
    n.propMesh = m;
    const sg = new THREE.BufferGeometry(); // the same points, so airports push the shadows along
    for (const k of ['foot', 'offset', 'rnd', 'port', 'lift']) sg.setAttribute(k, g.getAttribute(k));
    sg.userData.trees = treeShade.length;
    sg.setIndex(treeShade.concat(houseShade));
    const sm = new THREE.Mesh(sg, this.propShadowMat);
    sm.frustumCulled = false; sm.renderOrder = 0.18;
    m.add(sm);
    this.showProps(m);
    n.homes = new Float32Array(footArr); n.ports = '';
    this.makeRoom(n);
  }

  /** Where an object at `p` goes to stay clear of an airport model; `unit` = globe radii per pixel. Same steps as away() in PROP_VERT. */
  private away(p: THREE.Vector3, a: Port, unit: number, rnd: number) {
    const w = a.px * unit;
    _x.copy(p).sub(a.at);
    const qx = _x.dot(a.x) - a.cx * w, qz = _x.dot(a.z) - a.cz * w;
    const n = Math.max(0.001, ((qx / (a.hx * w + PORT_MARGIN)) ** 4 + (qz / (a.hz * w + PORT_MARGIN)) ** 4) ** 0.25);
    if (n >= PORT_SPREAD) return p;
    const k = Math.sqrt(1 + n * n * (1 - 1 / PORT_SPREAD ** 2)) * (1 + 0.2 * rnd * (1 - n / PORT_SPREAD)) / n - 1;
    return p.addScaledVector(a.x, qx * k).addScaledVector(a.z, qz * k);
  }

  /** Links the trees and buildings of a tile to the airports nearby. The shader moves them; those that would end up in water go round the airport to land. */
  private makeRoom(n: Node) {
    if (!n.propMesh || !n.homes) return;
    const ports = this.ports.filter(p => p.at.distanceTo(n.centre) < n.reach + PORT_REACH), key = ports.map(p => `${p.i}:${p.px}`).join();
    if (key === n.ports) return;
    n.ports = key;
    const g = n.propMesh.geometry, homes = n.homes, count = homes.length / 3, rnd = g.getAttribute('rnd').array;
    const [feet, port, lift] = ['foot', 'port', 'lift'].map(k => { const a = g.getAttribute(k) as THREE.BufferAttribute; a.needsUpdate = true; return a.array as Float32Array; });
    feet.set(homes); port.fill(-1);
    const home = new THREE.Vector3(), foot = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3();
    const ground = (v: THREE.Vector3) => { up.copy(v).normalize(); return [Math.asin(up.y) / DEG, Math.atan2(up.z, -up.x) / DEG - 180] as const; }; // reverse of point()
    for (let v = 0, end = 0; ports.length && v < count; v = end) {
      for (end = v + 1; end < count && homes[end * 3] === homes[v * 3] && homes[end * 3 + 1] === homes[v * 3 + 1] && homes[end * 3 + 2] === homes[v * 3 + 2];) end++;
      home.fromArray(homes, v * 3);
      let a: Port | null = null, b: Port | null = null, da = PORT_REACH, db = PORT_REACH; // the two nearest
      for (const q of ports) {
        const d = q.at.distanceTo(home);
        if (d < da) { b = a; db = da; a = q; da = d; } else if (d < db) { b = q; db = d; }
      }
      if (!a) continue;
      const near = a, next = b;
      const settle = (unit: number) => { p.copy(foot); if (next) this.away(p, next, unit, rnd[v]); return this.away(p, near, unit, rnd[v]); };
      foot.copy(home);
      if (PORT_UNITS.every(u => settle(u).distanceToSquared(foot) < 1e-12)) { // most stay where they are
        for (let k = v; k < end; k++) { port.set([near.i, next ? next.i : -1], k * 2); lift.set([0, 1e-6], k * 2); }
        continue;
      }
      const dry = () => PORT_UNITS.filter(u => { settle(u); return p.distanceToSquared(foot) < 1e-12 || this.assets.waterAt(...ground(p)) < 0.5; }).length;
      let best = -1, turn = 0;
      up.copy(near.at).normalize();
      const axis = up.clone();
      // Own direction first, then further and further round the airport, on a random side
      for (let k = 0; k <= 16 && best < PORT_UNITS.length; k++) {
        const angle = (k / 16) * Math.PI * ((k + Math.floor(rnd[v] * 97)) % 2 ? 1 : -1);
        foot.copy(home).sub(near.at).applyAxisAngle(axis, angle).add(near.at);
        const score = dry();
        if (score > best) { best = score; turn = angle; }
      }
      foot.copy(home).sub(near.at).applyAxisAngle(axis, turn).add(near.at);
      const stand = this.assets.riseAt(...ground(foot));
      foot.setLength(home.length() + stand - this.assets.riseAt(...ground(home)));
      settle(PORT_UNITS[0]);
      const far = p.distanceTo(foot), rise = far > 1e-6 ? this.assets.riseAt(...ground(p)) - stand : 0;
      for (let k = v; k < end; k++) { foot.toArray(feet, k * 3); port.set([near.i, next ? next.i : -1], k * 2); lift.set([rise, Math.max(far, 1e-6)], k * 2); }
    }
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
    n.state = 'new'; n.planting = n.bare = false;
    if (n.propMesh) { this.scene.remove(n.propMesh); n.propMesh.geometry.dispose(); (n.propMesh.children[0] as THREE.Mesh).geometry.dispose(); n.propMesh = n.homes = null; }
    if (n.mesh) { this.scene.remove(n.mesh); (n.mesh.material as THREE.Material).dispose(); n.mesh = null; }
  }
}

let slot: Promise<unknown> = Promise.resolve();
const uploadSlot = () => (slot = slot.then(() => new Promise(r => requestAnimationFrame(r))));

/** Convex outline around points. */
function outline(pts: number[][]): number[][] {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: number[][]) => {
    const out: number[][] = [];
    for (const q of list) {
      for (let k = out.length; k > 1; k = out.length) {
        const [a, b] = [out[k - 2], out[k - 1]];
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(pts), ...half(pts.slice().reverse())];
}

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
