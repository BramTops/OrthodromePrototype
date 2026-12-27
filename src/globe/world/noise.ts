import * as THREE from 'three';

/** Tiling 3D noise: r = soft billows (4 octaves), g = rounded cells, b = a random value per cell. Generated once, so no image is needed for surface detail. */
export function noiseVolume(): THREE.Data3DTexture {
  const N = 64, data = new Uint8Array(N ** 3 * 4);
  let s = 7;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return (s >>> 8) / 16777216; };
  const soft = new Float32Array(N ** 3);
  let amp = 0.5;
  for (const G of [4, 8, 16, 32]) {
    const g = Float32Array.from({ length: G ** 3 }, rand), k = G / N;
    // Per axis: the two lattice cells and the smoothed weight for each voxel
    const lo = new Uint8Array(N), hi = new Uint8Array(N), w = new Float32Array(N);
    for (let i = 0; i < N; i++) { const f = i * k, a = Math.floor(f), t = f - a; lo[i] = a; hi[i] = (a + 1) % G; w[i] = t * t * (3 - 2 * t); }
    for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
      const at = (Z: number, Y: number) => { const b = (Z * G + Y) * G; return g[b + lo[x]] + (g[b + hi[x]] - g[b + lo[x]]) * w[x]; };
      const a = at(lo[z], lo[y]), b = at(lo[z], hi[y]), c = at(hi[z], lo[y]), d = at(hi[z], hi[y]);
      const p = a + (b - a) * w[y], q = c + (d - c) * w[y];
      soft[o] += amp * (p + (q - p) * w[z]);
    }
    amp /= 2;
  }
  const C = 8, cell = N / C, pts = Float32Array.from({ length: C ** 3 * 3 }, rand);
  for (let z = 0, o = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, o++) {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    let best = 9, id = 0;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const p = ((((cz + k + C) % C) * C + ((cy + j + C) % C)) * C + ((cx + i + C) % C)) * 3;
      const dx = cx + i + pts[p] - x / cell, dy = cy + j + pts[p + 1] - y / cell, dz = cz + k + pts[p + 2] - z / cell;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < best) { best = d2; id = p; }
    }
    data[o * 4] = Math.min(255, Math.max(0, (0.5 + (soft[o] / 0.9375 - 0.5) * 1.5) * 255));
    data[o * 4 + 1] = Math.max(0, 1 - Math.sqrt(best)) * 255;
    data[o * 4 + 2] = pts[id] * 255; // any stable random number of that cell
    data[o * 4 + 3] = 255;
  }
  const t = new THREE.Data3DTexture(data, N, N, N);
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapNearestFilter; t.magFilter = THREE.LinearFilter; // half the texels of a trilinear filter, looks the same here
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
