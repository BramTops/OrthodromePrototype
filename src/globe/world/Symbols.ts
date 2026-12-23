// Planes and airports as 3D models with a fixed size on screen (not to scale). Presentation only.
import * as THREE from 'three';
import { AIRPORT_PX, airportModels, planeModels } from './models';
import { PLOT_SHADOW_VERT, ROUTE_SHADOW_VERT, SHADOW_FRAG, SHADOW_VERT, SOFT_SHADOW_FRAG, SYMBOL_FRAG, SYMBOL_VERT } from './shaders';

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
  readonly airports: Batch[];
  private group = new THREE.Group();
  private uniforms: Record<string, THREE.IUniform>;
  private routeMat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene, shared: Record<string, THREE.IUniform>) {
    this.uniforms = { ...shared, uFocal: { value: 1 }, uShow: { value: 1 } };
    // Flagged transparent only to be drawn after the country borders and routes; depth still sorts the parts of each model
    const solid = new THREE.ShaderMaterial({ vertexShader: SYMBOL_VERT, fragmentShader: SYMBOL_FRAG, uniforms: this.uniforms, transparent: true });
    const dark = new THREE.ShaderMaterial({ vertexShader: SHADOW_VERT, fragmentShader: SHADOW_FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    this.planes = Object.fromEntries(Object.entries(planeModels()).map(([id, m]) =>
      [id, new Batch([{ shape: m.shape, mat: solid, order: 4 }, { shape: m.shadow, mat: dark, order: 3.5 }], m.px)]));
    const soft = (vertexShader: string) => new THREE.ShaderMaterial({ vertexShader, fragmentShader: SOFT_SHADOW_FRAG, uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const plotMat = soft(PLOT_SHADOW_VERT);
    this.routeMat = soft(ROUTE_SHADOW_VERT);
    this.airports = airportModels().map((shape, i) => {
      shape.computeBoundingBox();
      const { min, max } = shape.boundingBox!, shadow = new THREE.PlaneGeometry(max.x - min.x + 0.4, max.z - min.z + 0.4).rotateX(-Math.PI / 2);
      return new Batch([{ shape, mat: solid, order: 3 }, { shape: shadow, mat: plotMat, order: 1.8 }], AIRPORT_PX[i]);
    });
    for (const b of [...Object.values(this.planes), ...this.airports]) this.group.add(...b.meshes);
    scene.add(this.group);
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
    this.group.traverse(o => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
  }
}
