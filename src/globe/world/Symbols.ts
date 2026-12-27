// Planes and airports as 3D models, sized in screen pixels (not to scale). Presentation only.
import * as THREE from 'three';
import { fxOn } from './fx';
import { AIRPORT_PX, airportModelParts, planeModels } from './models';
import { LIGHT_FRAG, LIGHT_VERT, PORT_SHADOW_VERT, SMOKE_FRAG, SMOKE_VERT, TRAIL_FRAG, TRAIL_VERT, ROUTE_SHADOW_VERT, SHADOW_FRAG, SHADOW_VERT, SOFT_SHADOW_FRAG, SYMBOL_FRAG, SYMBOL_VERT } from './shaders';

const STRIDE = 11; // position 3, forward 3, tint 3, tint strength, size in px

/** Many copies of one model. Refill with clear / add / flush. */
class Batch {
  readonly meshes: THREE.Mesh[];
  private data = new Float32Array(STRIDE * 16);
  private buf: THREE.InstancedInterleavedBuffer | null = null;
  private n = 0;

  constructor(private parts: { shape: THREE.BufferGeometry; mat: THREE.Material; order: number }[], private px: number) {
    this.meshes = parts.map(p => {
      const m = new THREE.Mesh(new THREE.InstancedBufferGeometry(), p.mat);
      m.frustumCulled = false; m.renderOrder = p.order; m.visible = false;
      return m;
    });
  }
  clear() { this.n = 0; }
  add(pos: THREE.Vector3, forward: THREE.Vector3, tint: THREE.Color, strength: number, scale = 1) {
    const o = this.n++ * STRIDE;
    if (o + STRIDE > this.data.length) {
      const d = new Float32Array(this.data.length * 2); d.set(this.data); this.data = d; this.buf = null;
    }
    this.data.set([pos.x, pos.y, pos.z, forward.x, forward.y, forward.z, tint.r, tint.g, tint.b, strength, this.px * scale], o);
  }
  flush() {
    if (!this.buf) { // first use, or the buffer grew
      const buf = this.buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
      buf.setUsage(THREE.DynamicDrawUsage);
      this.meshes.forEach((m, i) => {
        m.geometry.dispose();
        const g = m.geometry = new THREE.InstancedBufferGeometry(), s = this.parts[i].shape;
        g.index = s.index;
        for (const [k, a] of Object.entries(s.attributes)) g.setAttribute(k, a);
        g.setAttribute('foot', new THREE.InterleavedBufferAttribute(buf, 3, 0));
        g.setAttribute('forward', new THREE.InterleavedBufferAttribute(buf, 3, 3));
        g.setAttribute('tint', new THREE.InterleavedBufferAttribute(buf, 4, 6));
        g.setAttribute('px', new THREE.InterleavedBufferAttribute(buf, 1, 10));
      });
    }
    this.buf.clearUpdateRanges();
    this.buf.addUpdateRange(0, this.n * STRIDE);
    this.buf.needsUpdate = true;
    for (const m of this.meshes) { (m.geometry as THREE.InstancedBufferGeometry).instanceCount = this.n; m.visible = this.n > 0; }
  }
}

export class Symbols {
  readonly planes: Record<string, Batch>;
  readonly airports: Batch[] = []; // per airport model, only those used so far
  private footprints: { px: number; box: THREE.Box3 }[] = [];
  private mats: Record<'solid' | 'port' | 'dark' | 'portShadow' | 'light' | 'portLight' | 'smoke' | 'trail', THREE.ShaderMaterial>;
  private group = new THREE.Group();
  private uniforms: Record<string, THREE.IUniform>;
  private routeMat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene, shared: Record<string, THREE.IUniform>) {
    this.uniforms = { ...shared, uFocal: { value: 1 }, uShow: { value: 1 } };
    const mat = (vertexShader: string, fragmentShader: string, o: THREE.ShaderMaterialParameters = {}) =>
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, transparent: true, depthWrite: false, ...o });
    this.mats = {
      // Flagged transparent only to be drawn after the country borders and routes; depth still sorts the parts of each model
      solid: mat(SYMBOL_VERT, SYMBOL_FRAG, { depthWrite: true }),
      port: mat(SYMBOL_VERT, SYMBOL_FRAG, { depthWrite: true, defines: { AIRPORT: 1 } }),
      dark: mat(SHADOW_VERT, SHADOW_FRAG, { side: THREE.DoubleSide }),
      portShadow: mat(PORT_SHADOW_VERT, SHADOW_FRAG),
      light: mat(LIGHT_VERT, LIGHT_FRAG, { blending: THREE.AdditiveBlending }),
      portLight: mat(LIGHT_VERT, LIGHT_FRAG, { blending: THREE.AdditiveBlending, defines: { AIRPORT: 1 } }),
      smoke: mat(SMOKE_VERT, SMOKE_FRAG),
      trail: mat(TRAIL_VERT, TRAIL_FRAG, { side: THREE.DoubleSide }),
    };
    const { solid, dark, light, trail } = this.mats;
    this.planes = Object.fromEntries(Object.entries(planeModels()).map(([id, m]) =>
      [id, new Batch([{ shape: m.shape, mat: solid, order: 4 }, { shape: m.shadow, mat: dark, order: 3.5 }, { shape: m.trail, mat: trail, order: 3.9 }, { shape: m.lights, mat: light, order: 4.2 }], m.px)]));
    this.routeMat = new THREE.ShaderMaterial({ vertexShader: ROUTE_SHADOW_VERT, fragmentShader: SOFT_SHADOW_FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    for (const b of Object.values(this.planes)) this.group.add(...b.meshes);
    scene.add(this.group);
  }

  /** Airport model `step`, built when first needed. */
  airport(step: number): Batch {
    if (!this.airports[step]) {
      const { shape, lights, smoke } = airportModelParts(step), { port, portShadow, portLight, smoke: puffs } = this.mats;
      shape.computeBoundingBox();
      this.footprints[step] = { px: AIRPORT_PX[step], box: shape.boundingBox! };
      const batch = this.airports[step] = new Batch([{ shape, mat: port, order: 3 }, { shape, mat: portShadow, order: 3.1 },
        ...(lights ? [{ shape: lights, mat: portLight, order: 3.2 }] : []), ...(smoke ? [{ shape: smoke, mat: puffs, order: 3.4 }] : [])], AIRPORT_PX[step]);
      this.group.add(...batch.meshes);
    }
    return this.airports[step];
  }
  /** By the attributes of their geometry: with and without normals. */
  get materials() {
    const { solid, port, dark, portShadow, ...sprites } = this.mats;
    return { solid: [solid, port, dark, portShadow], sprites: [...Object.values(sprites), this.routeMat] };
  }
  footprint(step: number) { this.airport(step); return this.footprints[step]; }

  /** Reads the switches in fx.ts. Shadows of planes and routes always stay: they show where these are. */
  applyFx() {
    this.mats.portShadow.visible = fxOn('shadows'); this.mats.light.visible = this.mats.portLight.visible = fxOn('lights');
    this.mats.smoke.visible = fxOn('smoke'); this.mats.trail.visible = fxOn('trails');
  }

  /** `focal`: pixels per unit at distance 1. `show`: 0 = hidden (far away, flat icons take over) to 1 = full size. */
  setView(focal: number, show: number) {
    this.uniforms.uFocal.value = focal;
    this.uniforms.uShow.value = show;
    this.group.visible = show > 0;
  }

  /** Shadow on the ground below a route. The caller adds it to the scene and disposes its geometry. */
  routeShadow(pts: THREE.Vector3[]): THREE.Mesh {
    const pos: number[] = [], next: number[] = [], side: number[] = [], idx: number[] = [];
    pts.forEach((p, i) => {
      const q = pts[i + 1] ?? p.clone().multiplyScalar(2).sub(pts[i - 1]);
      for (const s of [-1, 1]) { pos.push(p.x, p.y, p.z); next.push(q.x, q.y, q.z); side.push(s); }
      if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k, k - 1, k + 1); }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('next', new THREE.Float32BufferAttribute(next, 3));
    g.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.routeMat);
    m.frustumCulled = false; m.renderOrder = 1.8;
    return m;
  }

  dispose() {
    this.routeMat.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
    this.group.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }
}
