// Low-resolution ground data read on the CPU, plus the shared scale of the 3D world.

export const RELIEF = 9; // mountains are drawn this many times too high, otherwise they vanish at map scale
const EARTH_M = 6_371_000, MAX_M = 8500;
export const MAX_RISE = (MAX_M / EARTH_M) * RELIEF;
/** Decodes the baked height plane (0..1, land from 0.3 up; see scripts/build_world.py) to globe radii above the sphere. */
export const rise = (v: number) => (v > 0.3 ? ((v - 0.3) / 0.7) ** 2 * MAX_RISE : 0);

export interface City { lon: number; lat: number; pop: number } // pop in thousands
export interface WorldAssets {
  tiles: Set<number>[]; // per level: row * columns + column of the tiles that exist
  cities: City[];
  /** Height of the terrain above the unit sphere, in globe radii. */
  riseAt(lat: number, lon: number): number;
  /** Share of water around a place, 0..1. */
  waterAt(lat: number, lon: number): number;
}

const load = async (file: string) => {
  const r = await fetch(`/data/world/${file}`);
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return r;
};

export async function loadWorld(): Promise<WorldAssets> {
  const [tiles, cities, blob] = await Promise.all([
    load('tiles.json').then(r => r.json() as Promise<number[][]>),
    load('cities.json').then(r => r.json() as Promise<[number, number, number][]>),
    load('ground.png').then(r => r.blob()),
  ]);
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' }), W = bmp.width, H = bmp.height;
  const ctx = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const px = ctx.getImageData(0, 0, W, H).data, height = new Float32Array(W * H), water = new Float32Array(W * H);
  for (let i = 0; i < height.length; i++) { height[i] = rise(px[i * 4] / 255); water[i] = px[i * 4 + 2] / 255; }
  const sample = (data: Float32Array, lat: number, lon: number) => {
    const x = ((lon + 180) / 360) * W - 0.5, y = Math.min(H - 1.001, Math.max(0, ((90 - lat) / 180) * H - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    const at = (i: number, j: number) => data[j * W + ((i % W) + W) % W];
    return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
  };
  return {
    tiles: tiles.map(t => new Set(t)),
    cities: cities.map(([lon, lat, pop]) => ({ lon, lat, pop })),
    riseAt: (lat, lon) => sample(height, lat, lon),
    waterAt: (lat, lon) => sample(water, lat, lon),
  };
}
