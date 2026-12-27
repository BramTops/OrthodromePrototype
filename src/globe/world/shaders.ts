// All colours of the 3D world are decided here. Shaders write display colours directly (own tone curve, no three.js output step).
import { MAX_RISE } from './ground';

const f = (x: number) => x.toFixed(6);
export const PORT_MARGIN = 0.0012; // free strip around airport models, in globe radii: about 8 km, half of it covered by the width of a tree or building
export const PORT_SPREAD = 1.7; // objects up to this many times the size of the airport make room for the ones that had to move

/** Shared by symbols and baking passes. */
const COMMON = /* glsl */`
precision highp float;
uniform float uTime; uniform vec3 uSun; uniform float uClouds; uniform vec3 uEye;
vec3 display(vec3 c) { // gentle filmic shoulder, then fast gamma (~2.0)
  c *= 1.18; c = c * (1.0 + c * 0.18) / (1.0 + c * 0.54);
  return sqrt(clamp(c, 0.0, 1.0));
}
// The world is darker and greyer than the planes, airports and routes on it, so those stand out
vec3 backdrop(vec3 c) { return display(mix(vec3(dot(c, vec3(0.21, 0.72, 0.07))), c, 0.88) * 0.52); }
`;

/** Fullscreen quad vertex shader for one-time GPU baking passes. */
export const BAKE_VERT = /* glsl */`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** One-time 2D equirectangular cloud map bake: RG = (lit colour greyscale, alpha) so per-frame clouds use 1 texture fetch. */
export const BAKE_CLOUD_FRAG = /* glsl */`
precision highp float; precision highp sampler3D;
uniform sampler3D uNoise; uniform vec2 uRes;
out vec4 outCloud;
float cloudAt(vec3 p) {
  vec3 q = p * vec3(0.8, 1.15, 0.8);
  q += (vec3(texture(uNoise, q * 0.7).r, texture(uNoise, q * 0.7 + 0.37).r, texture(uNoise, q * 0.7 + 0.71).r) - 0.5) * 0.35;
  float a = texture(uNoise, q).r * 0.46 + texture(uNoise, q * 2.9 + 0.3).r * 0.27 + texture(uNoise, q * 8.3).r * 0.17 + texture(uNoise, q * 23.0).r * 0.10;
  return smoothstep(0.53, 0.72, a);
}
vec3 display(vec3 c) {
  c *= 1.18; c = c * (1.0 + c * 0.18) / (1.0 + c * 0.54);
  return sqrt(clamp(c, 0.0, 1.0));
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float lon = (uv.x - 0.5) * 6.28318530718, lat = (uv.y - 0.5) * 3.14159265359;
  float ph = lon + 3.14159265359, cl = cos(lat);
  vec3 n = vec3(-cos(ph) * cl, sin(lat), sin(ph) * cl);
  vec3 east = vec3(sin(ph), 0.0, cos(ph)), north = cross(n, east);
  if (north.y < 0.0) north = -north;
  vec3 sunDir = normalize(-0.62 * east + 0.5 * north + 0.62 * n);
  float a = cloudAt(n);
  float lit = cloudAt(normalize(n + sunDir * 0.02));
  vec3 col = mix(vec3(1.0, 0.978130, 0.935197), vec3(0.456111, 0.562626, 0.736219), clamp(lit * 0.9 - (1.0 - a) * 0.4, 0.0, 1.0)) * 0.95;
  vec3 disp = display(mix(vec3(dot(col, vec3(0.21, 0.72, 0.07))), col, 0.88) * 0.52);
  outCloud = vec4(disp, a);
}
`;

/** One-time 32x32 height map extract from the raw tile atlas for vertex displacement. */
export const BAKE_HEIGHT_FRAG = /* glsl */`
precision highp float;
uniform sampler2D uMap; uniform float uSize;
out vec4 outHeight;
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / (uSize - 1.0);
  vec2 hp = (vec2(2.0, 0.0) + (4.0 + clamp(uv * 512.0, 2.0, 510.0)) / 520.0) / 3.0;
  vec2 d = vec2(2.0 / 1560.0);
  float hv = 0.25 * (texture(uMap, hp + vec2(-d.x, -d.y)).r + texture(uMap, hp + vec2(d.x, -d.y)).r
                   + texture(uMap, hp + vec2(-d.x,  d.y)).r + texture(uMap, hp + vec2(d.x,  d.y)).r);
  outHeight = vec4(hv, 0.0, 0.0, 1.0);
}
`;

/** One-time per-tile GPU bake: turns the 9-plane raw WebP + 3D noise + NW relief lighting + backdrop curve into one display-ready RGBA8 texture (RGB = final sRGB, A = 0 land, 0.5 shore, 1 open water). */
export const BAKE_FRAG = /* glsl */`
precision highp float; precision highp sampler3D;
uniform sampler3D uNoise; uniform sampler2D uMap; uniform vec4 uTile; uniform float uSize; uniform float uIntro; // 1 = title scene, which keeps its own look
out vec4 outAlbedo;
vec3 srgb(float r, float g, float b) { return pow(vec3(r, g, b), vec3(2.2)); }
vec3 display(vec3 c) {
  c *= 1.18; c = c * (1.0 + c * 0.18) / (1.0 + c * 0.54);
  return sqrt(clamp(c, 0.0, 1.0));
}
vec3 backdrop(vec3 c) { return display(mix(vec3(dot(c, vec3(0.21, 0.72, 0.07))), c, 0.88) * 0.52); }
float plane(vec2 uv, float x, float y) { return texture(uMap, (vec2(x, y) + (4.0 + uv * 512.0) / 520.0) / 3.0).r; }
float slope(float e) { e = e * 2.0 - 1.0; return 0.12 * e / sqrt(max(1.0 - e * e, 0.03)); }
vec3 hash3(vec2 id) { // the same on both sides of a tile edge
  uvec2 q = uvec2(ivec2(id)) * uvec2(1597334673u, 3812015801u); uint h = (q.x ^ q.y) * 1597334673u;
  return vec3(uvec3(h, h * 3812015801u, (h ^ (h >> 15)) * 2798796415u) >> 8) / 16777216.0;
}
void main() {
  bool play = uIntro < 0.5;
  // Edge-to-edge texel centres so adjacent tiles sample identical world coordinates along shared seams.
  vec2 uv = (gl_FragCoord.xy - 0.5) / (uSize - 1.0);
  float lat = uTile.x - uv.y * uTile.z, lon = uTile.y + uv.x * uTile.z;
  float ph = lon + 3.14159265359, cl = cos(lat);
  vec3 n = vec3(-cos(ph) * cl, sin(lat), sin(ph) * cl);
  vec3 east = vec3(sin(ph), 0.0, cos(ph)), north = cross(n, east);
  if (north.y < 0.0) north = -north;

  vec4 fine = texture(uNoise, n * 61.0), mid = texture(uNoise, n * 13.0), wide = texture(uNoise, n * 2.1);
  float grain = fine.r - 0.5, patchy = mid.r - 0.5;

  float hv = plane(uv, 2.0, 0.0), sx = slope(plane(uv, 0.0, 0.0)), sy = slope(plane(uv, 1.0, 0.0));
  float km = hv > 0.3 ? pow((hv - 0.3) / 0.7, 2.0) * 8.5 : 0.0;
  float water = plane(uv, 0.0, 1.0), trees = plane(uv, 1.0, 1.0), urban = plane(uv, 2.0, 1.0);
  float dry = plane(uv, 0.0, 2.0), crops = plane(uv, 1.0, 2.0), ice = plane(uv, 2.0, 2.0);
  float steep = length(vec2(sx, sy));
  float s2 = n.y * n.y;
  float temp = 29.0 - 45.0 * s2 - 5.5 * km + patchy * 5.0;
  float warm = smoothstep(8.0, 22.0, temp), cold = (1.0 - smoothstep(-7.0, 2.0, temp));

  // Open ground from lush to desert
  vec3 grass = mix(srgb(0.36, 0.48, 0.25), srgb(0.37, 0.51, 0.22), warm);
  vec3 steppe = mix(srgb(0.62, 0.60, 0.36), srgb(0.74, 0.64, 0.38), warm);
  vec3 sand = mix(srgb(0.70, 0.62, 0.50), srgb(0.90, 0.74, 0.49), warm);
  sand = mix(sand, srgb(0.80, 0.50, 0.31), warm * smoothstep(0.40, 0.75, wide.r + patchy * 0.45 + grain * 0.15) * 0.8);
  float d = clamp(dry + patchy * 0.18 + grain * 0.08, 0.0, 1.0);
  vec3 col = mix(mix(grass, steppe, smoothstep(0.08, 0.48, d)), sand, smoothstep(0.52, 0.88, d));
  col = mix(col, srgb(0.53, 0.52, 0.39), cold * (1.0 - smoothstep(0.7, 1.0, d) * 0.6)); // tundra
  if (play) { // damp lowland, plains, dusty hills: summers are dry around latitude 40, not further south
    float south = smoothstep(3.0, 11.0, temp) * (1.0 - smoothstep(15.0, 23.0, temp));
    float e = clamp(dry * mix(0.65, 1.1, south) + 0.16 * south + patchy * mix(0.27, 0.36, south) + grain * 0.10 + (wide.r - 0.5) * 0.22 - 0.05 * (1.0 - smoothstep(0.0, 0.25, km)), 0.0, 1.0);
    vec3 land = mix(srgb(0.315, 0.465, 0.29), srgb(0.44, 0.515, 0.28), smoothstep(0.04, 0.24, e));
    land = mix(land, srgb(0.60, 0.565, 0.345), smoothstep(0.24, 0.50, e));
    land = mix(land, srgb(0.69, 0.585, 0.41), smoothstep(0.48, 0.70, e));
    land = mix(land, sand, smoothstep(0.55, 0.88, d));
    land = mix(land, srgb(0.50, 0.49, 0.37), cold * (1.0 - smoothstep(0.7, 1.0, d) * 0.6));
    col = land * (1.0 + (fine.b - 0.5) * mix(0.13, 0.02, smoothstep(0.48, 0.86, dry)));
  }
  // Farmland: patchwork of fields (faded on coarse tiles so it never aliases into a grid)
  float field = mix(0.42, texture(uNoise, n * 97.0).b, (1.0 - smoothstep(0.12, 0.35, uTile.z)));
  // Parcels share boundaries in world space. Only the finest tiles resolve hedges.
  float hedge = 0.0;
  vec3 plots = mix(mix(srgb(0.325, 0.447, 0.267), srgb(0.47, 0.533, 0.263), field), srgb(0.58, 0.54, 0.33), 0.30 + dry * 0.4);
  if (play && uTile.w > 0.0 && crops > 0.06) {
    // Districts each turn and size their fields their own way; warped so no line runs straight for long
    vec2 at = vec2(lon * cl, lat) * 6371.0 + (mid.rg - 0.5) * vec2(16.0, 9.0);
    vec2 area = at / 74.0; area.x += 0.5 * mod(floor(area.y), 2.0);
    vec3 da = hash3(floor(area));
    float turn = (da.x - 0.5) * 1.5, c = cos(turn), s = sin(turn);
    vec2 cell = mat2(c, s, -s, c) * at / mix(vec2(7.0, 5.0), vec2(14.0, 10.0), da.y * da.y);
    cell.x += hash3(vec2(floor(cell.y), da.z * 999.0)).x;
    vec2 id = floor(cell), rim = 0.5 - abs(fract(cell) - 0.5);
    vec3 r = hash3(id + floor(da.xy * 997.0));
    if (r.z > 0.55) { r = hash3(id * 2.0 + floor(vec2(fract(cell.x) * 2.0, 7.0)) + floor(da.yz * 991.0)); rim.x = min(rim.x, abs(fract(cell.x) - 0.5)); } // two strips
    float ripe = r.x + (dry - 0.25) * 0.5 + 0.10 * warm;
    plots = r.y < 0.5 ? srgb(0.325, 0.447, 0.267) : srgb(0.47, 0.533, 0.263);
    plots = mix(plots, srgb(0.615, 0.59, 0.34), smoothstep(0.64, 0.72, ripe));
    plots = mix(plots, srgb(0.54, 0.455, 0.32), smoothstep(0.88, 0.92, ripe));
    plots *= 0.94 + 0.12 * r.z;
    hedge = (1.0 - smoothstep(0.03, 0.13, min(rim.x, rim.y))) * step(0.66, hash3(id + 31.0).y) * (1.0 - smoothstep(0.3, 0.7, dry));
  } else if (uTile.w > 0.0 && crops > 0.06) {
    vec2 parcel = vec2(lon * (1664.0 / 3.14159265), lat * 680.0) + mid.rg * 2.8 + wide.gb * 9.0;
    parcel.y += sin(lon * 103.0) * 0.64;
    parcel.x += floor(parcel.y) * 0.37;
    vec2 id = floor(parcel), edge = abs(fract(parcel) - 0.5);
    vec2 plot = texture(uNoise, vec3((id + 0.5) / 64.0, 0.37)).rb;
    float crop = mix(plot.x, plot.y, 0.50);
    field = mix(field, crop, 0.82);
    hedge = smoothstep(0.37, 0.50, max(edge.x, edge.y)) * smoothstep(0.16, 0.68, plot.x) * (1.0 - smoothstep(0.3, 0.7, dry));
  }
  vec3 farm = mix(srgb(0.36, 0.48, 0.23), srgb(0.53, 0.57, 0.31), smoothstep(0.15, 0.55, field));
  farm = mix(farm, srgb(0.69, 0.63, 0.38), smoothstep(0.60, 0.92, field) * (0.65 + dry));
  if (play) farm = mix(plots, col, 0.25);
  col = mix(col, farm * (1.0 - (play ? 0.20 : 0.25) * hedge), smoothstep(0.25, 0.75, crops + grain * 0.35) * 0.85);
  if (play) {
    // Broad growing regions remain visible after individual fields mip away.
    float harvest = smoothstep(0.31, 0.54, 1.0 - s2 + 0.10 * dry + 0.23 * (wide.r - 0.5) + 0.09 * patchy);
    vec3 meadow = mix(srgb(0.245, 0.515, 0.385), srgb(0.69, 0.60, 0.32), harvest);
    col = mix(col, meadow, (0.26 + 0.22 * crops) * (1.0 - smoothstep(0.22, 0.55, dry)) * (1.0 - cold));
  }
  // Forest, with canopy texture
  vec3 wood = mix(srgb(0.21, 0.36, 0.17), srgb(0.12, 0.36, 0.15), warm);
  wood = mix(wood, srgb(0.19, 0.32, 0.23), cold);
  float canopy = smoothstep(0.30, 0.62, trees + grain * 0.45 + patchy * 0.12);
  if (play) {
    wood = mix(mix(srgb(0.215, 0.37, 0.225), srgb(0.14, 0.35, 0.17), warm), srgb(0.19, 0.31, 0.24), cold);
    float scrub = smoothstep(0.12, 0.42, trees + grain * 0.30 + patchy * 0.16);
    col = mix(col, mix(srgb(0.29, 0.41, 0.235), srgb(0.42, 0.44, 0.26), smoothstep(0.2, 0.5, dry + 0.1 * warm)), scrub * 0.40);
  }
  col = mix(col, wood * (play ? 0.86 + 0.36 * fine.g : 0.72 + 0.65 * fine.g), canopy * 0.94);
  // Rock on steep or high ground, then snow
  float rock = smoothstep(0.16, 0.42, steep + grain * 0.14) * smoothstep(0.7, 2.4, km + warm) * (1.0 - canopy * 0.6);
  rock = max(rock, (1.0 - smoothstep(-10.0, -5.0, temp)) * smoothstep(0.8, 2.2, km) * 0.8);
  col = mix(col, mix(srgb(0.50, 0.47, 0.43), srgb(0.62, 0.50, 0.38), smoothstep(0.4, 0.9, dry)) * (0.85 + 0.4 * fine.r), rock);
  if (play) { // slate cliffs, warmer scree below them
    vec3 stone = mix(srgb(0.53, 0.50, 0.45), srgb(0.39, 0.415, 0.435), smoothstep(0.22, 0.46, steep + patchy * 0.15));
    stone = mix(stone, srgb(0.62, 0.50, 0.38), smoothstep(0.35, 0.8, dry + 0.15 * warm) * 0.8);
    col = mix(col, stone * (0.86 + 0.3 * fine.r), rock);
  }
  float aspect = play ? clamp(sy * 3.5, -0.85, 0.85) + patchy * 2.0 : 0.0; // north faces keep their snow
  float snow = (1.0 - smoothstep(-10.5, -6.5, aspect + temp + steep * 4.0 + grain * 5.0 - 1.0 + (1.0 - smoothstep(0.24, 0.44, s2)) * (4.5 + 4.0 * dry))) * smoothstep(0.5, 1.5, km);
  if (play) snow *= 1.0 - 0.48 * smoothstep(0.30, 0.62, steep + grain * 0.14);
  snow = max(snow, smoothstep(0.35, 0.6, ice + grain * 0.3));
  col = mix(col, srgb(0.95, 0.97, 1.0), snow);
  // Cities: a pale street pattern
  float town = smoothstep(0.32, 0.6, urban + grain * 0.2) * (1.0 - snow);
  if (play) {
    col = mix(col, srgb(0.467, 0.467, 0.384), smoothstep(0.10, 0.42, urban + grain * 0.12) * (1.0 - snow) * 0.62);
    col = mix(col, mix(srgb(0.57, 0.525, 0.48), srgb(0.455, 0.486, 0.502), smoothstep(0.55, 0.75, fine.b)), town * 0.8);
  } else col = mix(col, mix(srgb(0.55, 0.53, 0.52), srgb(0.80, 0.76, 0.71), smoothstep(0.35, 0.65, texture(uNoise, n * 150.0).g)), town * 0.85);
  if (uTile.w > 0.0 && town > 0.0) {
    vec2 block = vec2(lon + 3.14159265, 1.57079633 - lat) * uTile.w;
    block.x += 21.0 * sin(lat * 22.0);
    vec2 street = abs(mod(block, vec2(5.0, 4.0)) - 0.5);
    col *= 1.0 - town * 0.30 * (1.0 - smoothstep(0.16, 0.44, min(street.x, street.y)));
  }

  // Coast: share of water and of sea around; at most 3.5 texels away, the tile gutter is 4
  float around = 0.0, coast = 0.0, open = 1.0;
  if (hv < 0.42) for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.399963; vec2 q = uv + vec2(cos(a), sin(a)) * 3.5 * sqrt((float(i) + 0.5) / 16.0) / 512.0;
    around += plane(q, 0.0, 1.0) / 16.0; coast += step(plane(q, 2.0, 0.0), 0.295) / 16.0;
  }
  if (hv <= 0.31) open = max(clamp(around * 2.0 - 1.0, 0.0, 1.0), (1.0 - smoothstep(0.30, 0.45, around))); // no surf in rivers and narrow inlets
  // Beaches on low, gentle sea coasts, in stretches; pale in the tropics, grey pebbles in the cold
  float beach = smoothstep(0.10, 0.30, around + grain * 0.15) * smoothstep(0.0, 0.12, coast) * (1.0 - smoothstep(0.36, 0.42, hv)) * (1.0 - smoothstep(0.10, 0.30, steep))
              * smoothstep(0.36, 0.52, mid.r * 0.6 + wide.r * 0.4) * (1.0 - snow) * (1.0 - town);
  vec3 shoreSand = mix(mix(srgb(0.60, 0.57, 0.50), srgb(0.84, 0.76, 0.58), smoothstep(2.0, 12.0, temp)), srgb(0.95, 0.89, 0.74), warm);
  if (play) {
    shoreSand = mix(mix(srgb(0.55, 0.53, 0.48), srgb(0.81, 0.737, 0.57), smoothstep(0.0, 9.0, temp)), srgb(0.92, 0.86, 0.71), warm);
    col = mix(col, srgb(0.47, 0.47, 0.45), smoothstep(0.06, 0.25, around) * smoothstep(0.0, 0.12, coast) * smoothstep(0.10, 0.24, steep) * (1.0 - snow) * 0.75); // cliffs
    col *= 1.0 - 0.22 * smoothstep(0.08, 0.40, water) * step(0.31, hv) * (1.0 - snow); // damp banks of rivers and lakes
  }
  col = mix(col, shoreSand * (0.9 + 0.2 * fine.g) * mix(1.0, 0.72, smoothstep(0.38, 0.50, around)), beach * 0.9); // darker where wet

  // Bake NW upper-left relief lighting directly since OrbitControls keeps North up
  vec3 sunDir = normalize(-0.62 * east + 0.5 * north + 0.62 * n);
  vec3 nn = normalize(n - (east * sx + north * sy) * (play ? mix(4.6, 3.4, snow) : 4.6) - (fine.rgr - 0.5) * (0.16 * (rock + canopy * 0.8)));
  float sun = max(0.0, dot(nn, sunDir)), sky = 0.5 + 0.5 * dot(nn, n);
  vec3 light = vec3(1.0, 0.893291, 0.717607) * (sun * 1.8) + vec3(0.279948, 0.428157, 0.755091) * (0.40 * sky);
  if (play) light = mix(light, vec3(0.88, 0.92, 0.99), 0.32 * max(rock, snow));
  col *= light;

  // Water: 4-tap blurred depth avoids needing mipmaps on the temporary 1560 px raw atlas
  vec2 hp = (vec2(2.0, 0.0) + (4.0 + clamp(uv * 512.0, 2.0, 510.0)) / 520.0) / 3.0;
  vec2 hd = vec2(1.5 / 1560.0);
  float hs = 0.25 * (texture(uMap, hp + vec2(-hd.x, -hd.y)).r + texture(uMap, hp + vec2(hd.x, -hd.y)).r
                   + texture(uMap, hp + vec2(-hd.x,  hd.y)).r + texture(uMap, hp + vec2(hd.x,  hd.y)).r);
  float depth = hs < 0.3 ? pow((0.3 - hs) / 0.3, 2.0) * 8.0 : 0.0;
  float edge = max(fwidth(water), 0.02), w = water + grain * 0.10;
  float wet = smoothstep(0.5 - edge, 0.5 + edge, w);
  if (wet > 0.0) {
    vec3 shelf = mix(srgb(0.13, 0.42, 0.52), srgb(0.13, 0.62, 0.66), warm);
    vec3 sea = mix(shelf, srgb(0.07, 0.30, 0.47), smoothstep(0.02, 0.42, depth + patchy * 0.14 + grain * 0.10));
    sea = mix(sea, srgb(0.035, 0.165, 0.33), smoothstep(0.12, 3.6, depth));
    if (hv > 0.31) sea = play ? srgb(0.145, 0.32, 0.42) : srgb(0.12, 0.36, 0.50); // lakes and rivers
    sea = mix(sea, mix(shelf, srgb(0.42, 0.78, 0.74), warm * 0.6), (1.0 - open) * (0.35 + 0.35 * warm)); // clear shallows along the beach
    sea *= 0.88 + 0.22 * wide.r;
    sea = mix(sea, srgb(0.88, 0.93, 0.97), smoothstep(0.86, 0.95, abs(n.y) + patchy * 0.10) * step(hv, 0.31)); // polar sea ice
    float foam = (1.0 - smoothstep(0.55, 0.80, w)) * (1.0 - smoothstep(0.0, 0.30, depth)) * step(hv, 0.31);
    vec3 wcol = sea * (0.55 + 0.75 * max(0.0, dot(n, sunDir)));
    wcol = mix(wcol, srgb(0.80, 0.92, 0.92), foam * 0.38);
    col = mix(col, wcol, wet);
  }

  outAlbedo = vec4(backdrop(col), wet * (0.5 + 0.5 * open));
}
`;

export const TERRAIN_VERT = /* glsl */`
precision highp float;
uniform sampler2D uHeight; uniform vec4 uTile; uniform vec4 uRect; uniform vec3 uEye;
in vec3 grid; // u, v (down), skirt
out vec2 vUv; out vec2 vLL; out float vHaze; out vec3 vN; out vec3 vPos;
void main() {
  float lat = uTile.x - grid.y * uTile.z, lon = uTile.y + grid.x * uTile.z;
  vec2 ruv = uRect.xy + grid.xy * uRect.z;
  vUv = (0.5 + ruv * 511.0) / 512.0;
  float ph = lon + 3.14159265359, c = cos(lat);
  vec3 n = vec3(-cos(ph) * c, sin(lat), sin(ph) * c);
  float v = textureLod(uHeight, (0.5 + ruv * 63.0) / 64.0, 0.0).r;
  float h = max(0.0, (v - 0.3) / 0.7); h = h * h * ${f(MAX_RISE)};
  vec3 pos = n * (1.0 + h - grid.z * 0.004);
  vec3 view = normalize(uEye - pos);
  float rim = 1.0 - max(0.0, dot(n, view));
  float r2 = rim * rim;
  vHaze = clamp(0.66 * r2 * r2 + 0.05 * rim, 0.0, 0.85);
  vLL = vec2(lon / 6.28318530718 + 0.5, lat / 3.14159265359 + 0.5);
  vN = n; vPos = pos;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}`;

export const TERRAIN_FRAG = /* glsl */`
precision highp float; precision highp sampler3D;
uniform sampler2D uAlbedo; uniform sampler2D uOverlay; uniform sampler2D uCloudMap; uniform sampler3D uNoise;
uniform float uTime; uniform float uClouds; uniform vec3 uSun; uniform vec3 uEye;
uniform sampler2D uStatus; uniform float uLocked; uniform float uGround; uniform float uWaves; uniform float uIntro;
in vec2 vUv; in vec2 vLL; in float vHaze; in vec3 vN; in vec3 vPos;
out vec4 fragColor;
void main() {
  vec4 alb = texture(uAlbedo, vUv);
  float dry = 1.0 - min(1.0, alb.a * 2.0), status = mix(1.0, texture(uStatus, vLL).r, uLocked), own = smoothstep(0.45, 0.85, status);
  // Locked land: muted relief with fine surface texture suppressed. Own land: a bit richer
  vec3 col = own < 0.99 && dry > 0.01 ? mix(texture(uAlbedo, vUv, 1.65).rgb, alb.rgb, own) : alb.rgb;
  float grey = dot(col, vec3(0.3, 0.59, 0.11));
  vec3 dim = mix(vec3(grey) * vec3(0.88, 0.98, 1.12), col, 0.43) * mix(0.70, 0.83, smoothstep(0.08, 0.3, status));
  vec3 rich = max(vec3(0.0), mix(vec3(grey), col, 1.0 + 0.08 * uLocked)) * mix(vec3(1.0), mix(vec3(1.0, 1.055, 1.035), vec3(1.0, 1.09, 1.06), uIntro), uLocked);
  // The sea is lit around own countries only
  float home = dry < 0.99 && uLocked > 0.0 ? smoothstep(0.02, 0.40, textureLod(uStatus, vLL, 6.0).g) : 1.0;
  col = mix(col * mix(0.72, 1.06, home), mix(dim, rich, own), dry);
  if (own > 0.01 && dry > 0.01 && uGround > 0.0) {
    float close = own * dry * (1.0 - smoothstep(0.16, 0.62, distance(uEye, vPos)));
    // Keep broad dunes smooth instead of stamping the grass grain across bare sand.
    close *= 1.0 - (1.0 - uIntro) * 0.84 * smoothstep(0.015, 0.075, alb.r - alb.g);
    if (close > 0.01) {
      // Small bumps lit from the side, in two turned scales so the repeats of the noise do not show; rounded crowns where it is dark green
      vec3 n = normalize(vN), a = mat3(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60) * n * 173.0, b = n.zxy * 397.0;
      vec4 a0 = texture(uNoise, a), b0 = texture(uNoise, b);
      float wood = smoothstep(0.02, 0.10, alb.g - max(alb.r, alb.b)) * (1.0 - smoothstep(0.26, 0.42, alb.g));
      float stone = (1.0 - uIntro) * (1.0 - smoothstep(0.04, 0.10, max(alb.r, max(alb.g, alb.b)) - min(alb.r, min(alb.g, alb.b)))); // rock, snow and towns are grey
      float bump = (a0.r - texture(uNoise, a + uSun.yzx * 0.05).r) * 0.9 + (b0.r - texture(uNoise, b + uSun.zxy * 0.06).r) * 0.6;
      col *= 1.0 + close * (mix(0.44, 1.0, uIntro) * bump + (b0.g - 0.42) * mix(mix(0.035, 0.24, wood), mix(0.05, 0.45, wood), uIntro) + (a0.b - 0.5) * 0.09 * (1.0 - wood) + (b0.g - 0.42) * 0.11 * stone);
    }
  }
  if (uLocked > 0.0 && own * dry > 0.01) col += vec3(0.08, 0.20, 0.26) * own * dry * (1.0 - smoothstep(0.50, 0.95, textureLod(uStatus, vLL, 1.6).r)); // glow along the inside of own borders
  float shade = 1.0;
  if (uClouds > 0.01) {
    vec2 suv = vec2(vLL.x + uTime * 0.00012 - 0.004, clamp(vLL.y + 0.004, 0.0, 1.0));
    shade = 1.0 - 0.34 * uClouds * texture(uCloudMap, suv).a;
    col *= shade;
  }
  float wet = min(1.0, alb.a * 2.0), shore = 2.0 - max(1.0, alb.a * 2.0);
  if (wet > 0.01) {
    vec3 n = normalize(vN), view = normalize(uEye - vPos);
    float t = uTime * 0.012;
    vec3 swell = vec3(0.5), warp = vec3(0.0), rip = vec3(0.0);
    if (uWaves > 0.0) {
      swell = texture(uNoise, n.yzx * 71.0 + n * 23.0 + t).rgr; warp = texture(uNoise, n * 7.3 + t * 0.05).rgr - 0.5;
      rip = swell + texture(uNoise, n * 37.0 - t * 0.6).grg - 1.0;
    }
    // Long crests. Turned and bent so the repeats of the noise never line up into a grid
    vec3 at = mat3(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60) * (n * vec3(170.0, 430.0, 170.0) + warp * 2.5) - t * 4.0;
    float near = uWaves * (1.0 - smoothstep(0.2, 0.65, distance(uEye, vPos))), chop = near > 0.01 || shore * uWaves > 0.01 ? texture(uNoise, at).r : 0.0, live = wet * (1.0 - smoothstep(0.82, 0.90, abs(n.y))) * (0.25 + 0.75 * home); // sea ice lies still
    vec3 wn = normalize(n + (rip - n * dot(rip, n)) * 0.035);
    float fres = pow(1.0 - max(0.0, dot(wn, view)), 5.0);
    float glint = pow(max(0.0, dot(wn, normalize(uSun + view))), 60.0);
    // Add animated Fresnel + sun glint in linear space before the backdrop shoulder so water matches baked land
    vec3 spec = (vec3(0.268, 0.531, 0.893) * fres * 0.35 + vec3(0.350, 0.646, 0.832) * glint * 0.16 * shade) * wet * (0.3 + 0.7 * home);
    vec3 y = col * col;
    vec3 x = y * (1.0 + 0.54 * y) / (1.0 + 0.18 * y) + spec * (0.52 * 1.18);
    col = sqrt(clamp(x * (1.0 + x * 0.18) / (1.0 + x * 0.54), 0.0, 1.0));
    // Waves lit from the side, whitecaps on the highest ones, and surf rolling towards the coast. Faded out with distance, where only the repeats of the noise would show
    float caps = 0.0;
    if (near > 0.01) {
      float wind = smoothstep(0.30, 0.70, texture(uNoise, n.zxy * 4.7 - t * 0.08).r + warp.x * 0.4); // calm and rough areas
      col *= 1.0 + live * near * mix(0.7, 2.0, wind) * (chop - texture(uNoise, at + uSun * 0.035).r);
      caps = smoothstep(0.66, 0.88, chop) * smoothstep(0.48, 0.75, swell.r) * wind * near * 0.55;
    }
    float surf = smoothstep(0.45, 0.95, sin(6.2832 * (shore * 2.0 - uTime * 0.16 + swell.r))) * smoothstep(0.05, 0.6, shore) * smoothstep(0.2, 0.5, chop) * 0.85;
    float reach = 0.55 + 0.35 * sin(uTime * 0.9 + warp.x * 40.0 + swell.r * 6.0); // wash running up and down the beach
    float wash = smoothstep(reach, reach + 0.15, shore) * (0.35 + 0.4 * chop) * (1.0 - smoothstep(0.3, 1.3, length(uEye) - 1.0)); // not a white outline from far away
    col = mix(col, vec3(0.60, 0.69, 0.71) * shade, live * max(caps, max(surf, wash)));
  }
  vec4 tint = texture(uOverlay, vLL); // country status: owned, in reach, selected, out of reach
  col = mix(col, tint.rgb * 0.72, tint.a * 0.75 * (1.0 - wet));
  fragColor = vec4(mix(col, vec3(0.41, 0.58, 0.78), vHaze), 1.0);
}`;

/** Merged per-tile trees and buildings: lighting and colours are baked once in World.plant() so the vertex shader is trivial. */
/** Trees and buildings. Those on an airport model move outwards, those around it make room. Same steps as World.away(). */
export const PROP_VERT = /* glsl */`
precision highp float; precision highp sampler2D;
uniform sampler2D uPorts; uniform float uFocal; uniform float uSize; uniform sampler2D uStatus; uniform float uLocked;
attribute vec3 foot; attribute vec3 offset; attribute vec3 color; attribute float rnd; attribute vec4 win; // columns and floors along a wall, kind (1 = windows, 2 = red light, 3 = tree), random
attribute vec2 port; attribute vec2 lift; // up to two airports nearby (-1 = none); height difference of the new place, and how far away it is
vec3 away(vec3 p, float i) {
  if (i < 0.0) return p;
  vec4 a = texelFetch(uPorts, ivec2(int(i), 0), 0), f = texelFetch(uPorts, ivec2(int(i), 1), 0), b = texelFetch(uPorts, ivec2(int(i), 2), 0);
  vec3 up = normalize(a.xyz), z = f.xyz, x = cross(up, z), d = p - a.xyz;
  float unit = a.w * uSize * -(viewMatrix * vec4(a.xyz, 1.0)).z / uFocal;
  vec2 q = vec2(dot(d, x), dot(d, z)) - b.xy * unit, h = q / (b.zw * unit + ${f(PORT_MARGIN)});
  h *= h;
  float n = max(0.001, sqrt(sqrt(dot(h, h))));
  if (n >= ${f(PORT_SPREAD)}) return p;
  q *= sqrt(1.0 + n * n * ${f(1 - 1 / PORT_SPREAD ** 2)}) * (1.0 + 0.2 * rnd * (1.0 - n / ${f(PORT_SPREAD)})) / n - 1.0;
  return p + x * q.x + z * q.y;
}
uniform float uPropRange; uniform float uGrow; uniform vec3 uEye; uniform float uWind; uniform float uTime; uniform float uIntro;
varying vec3 vCol; varying float vHaze; varying vec4 vWin;
void main() {
  vec3 eye = uEye - foot;
  float dist2 = dot(eye, eye);
  float range = 0.05 + uPropRange * sqrt(max(0.35, dot(eye, foot) * inversesqrt(dist2)));
  float fade = (1.0 - uIntro) * smoothstep(0.49 * range * range, range * range, dist2);
  float g = smoothstep(0.0, 0.5, uGrow - fade - rnd * 0.5);
  if (g <= 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 at = away(away(foot, port.y), port.x);
  vec3 d = normalize(at);
  g *= smoothstep(0.55, 0.8, mix(1.0, textureLod(uStatus, vec2(fract(atan(d.z, -d.x) / 6.28318530718), asin(d.y) / 3.14159265359 + 0.5), 0.0).r, uLocked)); // only in own countries
  vCol = color; vWin = win;
  if (port.x >= 0.0) at = d * (length(foot) + lift.x * min(1.0, distance(at, foot) / lift.y));
  vec3 pos = at + offset * g;
#ifndef PROP_SHADOW
  if (win.z == 3.0) {
    vWin.z = 0.0;
    if (uWind > 0.0 && uIntro < 0.5) {
      vec3 breeze = normalize(vec3(d.z, 1e-4, -d.x)); // to the east everywhere
      float gust = sin(dot(d, vec3(0.48, 0.18, -0.86)) * 460.0 - uTime * 1.7);
      float sway = (0.042 + 0.029 * gust) * sin(uTime * 2.8 + rnd * 2.3 + gust);
      pos += (breeze - d * dot(d, breeze)) * (dot(offset, d) * g * sway);
    }
  }
#endif
  vec3 view = normalize(uEye - pos);
  float rim = 1.0 - max(0.0, dot(d, view));
  float r2 = rim * rim;
  vHaze = clamp(0.66 * r2 * r2 + 0.05 * rim, 0.0, 0.85);
  gl_Position = g <= 0.01 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(pos, 1.0);
}`;
export const PROP_FRAG = /* glsl */`
precision mediump float;
varying vec3 vCol; varying float vHaze; varying vec4 vWin;
uniform highp float uTime; uniform float uLights;
void main() {
  vec3 c = vCol;
  if (vWin.z > 1.5) c = mix(c, vec3(1.0, 0.22, 0.14), uLights * (0.35 + 0.65 * smoothstep(0.2, 0.9, sin(uTime * 2.6 + vWin.w))));
  else if (vWin.z > 0.5) {
    vec2 f = fract(vWin.xy), w = fwidth(vWin.xy), id = floor(vWin.xy);
    float pane = step(0.22, f.x) * step(f.x, 0.78) * step(0.25, f.y) * step(f.y, 0.80), sharp = 1.0 - smoothstep(0.35, 0.9, max(w.x, w.y));
    float lit = step(0.62, fract(sin(dot(id, vec2(12.99, 78.23)) + vWin.w) * 437.58)) * uLights;
    c = mix(c, mix(c * vec3(0.63, 0.76, 0.90), vec3(0.99, 0.79, 0.50), lit), mix(0.18, pane, sharp)); // too small to tell apart: their average
  }
  gl_FragColor = vec4(mix(c, vec3(0.41, 0.58, 0.78), vHaze), 1.0);
}
`;
export const PROP_SHADOW_FRAG = /* glsl */`
precision mediump float;
varying float vHaze;
void main() { gl_FragColor = vec4(0.01, 0.03, 0.05, 0.29 * (1.0 - vHaze)); }
`;

export const CLOUD_VERT = /* glsl */`
precision highp float;
uniform vec3 uEye; uniform float uClouds;
varying vec2 vUv; varying float vFade; varying float vHaze;
void main() {
  vec3 n = normalize(position);
  float rim = max(0.0, dot(n, normalize(uEye - position)));
  float ir = 1.0 - rim, ir2 = ir * ir;
  vHaze = clamp(0.66 * ir2 * ir2 + 0.05 * ir, 0.0, 0.85);
  vFade = uClouds * 0.86 * smoothstep(0.0, 0.25, rim);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;
export const CLOUD_FRAG = /* glsl */`
precision mediump float;
uniform sampler2D uCloudMap; uniform float uTime;
varying vec2 vUv; varying float vFade; varying float vHaze;
void main() {
  vec4 c = texture2D(uCloudMap, vec2(vUv.x + uTime * 0.00012, vUv.y));
  float a = c.a * vFade;
  if (a < 0.004) discard;
  gl_FragColor = vec4(mix(c.rgb, vec3(0.41, 0.58, 0.78), vHaze), a);
}`;

/** Glow of the air beyond the edge of the globe, from how close each view ray passes to the ground. */
export const AIR_VERT = 'varying vec3 vP; void main() { vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }';
export const AIR_FRAG = /* glsl */`
precision mediump float; uniform vec3 uEye; uniform vec3 uSun; varying vec3 vP;
void main() {
  vec3 r = normalize(vP - uEye); float t = -dot(uEye, r); vec3 c = uEye + r * max(t, 0.0);
  float h = length(c) - 1.0;
  if (h > 0.22) discard;
  float hm = max(h, 0.0);
  float a = exp(-hm * 42.0) * 0.85 + exp(-hm * 13.0) * 0.22;
  a *= 0.55 + 0.6 * max(0.0, dot(normalize(c), uSun) + 0.35);
  gl_FragColor = vec4(mix(vec3(0.22, 0.48, 0.95), vec3(0.70, 0.88, 1.0), exp(-hm * 60.0)) * a, 1.0);
}`;

/** Planes and airports: `px` wide on screen at any distance. part: spin centre x, y and kind (see below). */
const SYMBOL_BASE = /* glsl */`
attribute vec3 foot; attribute vec3 forward; attribute vec4 tint; attribute float px;
uniform float uFocal; uniform float uShow;
float sizeAt(vec3 p) { return px * uShow * -(viewMatrix * vec4(p, 1.0)).z / uFocal; }
`;
/** part.z: 1 = status colour, 2 = propeller, 3 = glass, 4 = pavement, 5 = windsock. AIRPORT is defined for airports, which stand on y = 0. */
const PLACE = /* glsl */`
  vec3 up = normalize(foot);
  if (dot(up, uEye) < 0.94) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 z = normalize(forward), y = normalize(up - z * dot(up, z)), x = cross(y, z);
`;
export const SYMBOL_VERT = COMMON + SYMBOL_BASE + /* glsl */`
attribute vec3 color; attribute vec3 part; uniform float uWind;
varying vec3 vCol; varying vec3 vNor; varying vec3 vAt; varying vec3 vView; varying float vKind;
void main() {${PLACE}
  vec3 p = position;
  if (part.z == 2.0) { float a = uTime * 23.0, c = cos(a), s = sin(a); vec2 d = p.xy - part.xy; p.xy = part.xy + vec2(c * d.x - s * d.y, s * d.x + c * d.y); }
#ifdef AIRPORT
  if (part.z == 5.0) {
    float along = p.x - part.x;
    p.y -= along * 0.21;
    if (uWind > 0.0) {
      float phase = uTime * 4.0 + foot.x * 450.0 - along * 23.0;
      p.z += along * 0.29 * sin(phase);
      p.y += along * 0.15 * sin(phase * 1.7);
    }
  }
#endif
  vNor = x * normal.x + y * normal.y + z * normal.z;
  vCol = part.z == 1.0 ? tint.rgb : mix(color, tint.rgb, tint.a);
  vAt = position; vKind = part.z;
  vec3 at = foot + (x * p.x + y * p.y + z * p.z) * sizeAt(foot);
#ifdef AIRPORT
  // Extend the toe of low-lying embankments just below sea level, even at maximum zoom.
  if (part.z == 4.0 && position.y < -0.02 && length(foot) < 1.0008) at = normalize(at) * 0.99998;
#endif
  vView = uEye - at;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;
export const SYMBOL_FRAG = COMMON + /* glsl */`
varying vec3 vCol; varying vec3 vNor; varying vec3 vAt; varying vec3 vView; varying float vKind;
uniform float uLights;
void main() {
  vec3 n = normalize(vNor), v = normalize(vView), sky = vec3(0.42, 0.62, 0.86);
  float rim = pow(1.0 - max(0.0, dot(n, v)), 4.0), spec = pow(max(0.0, dot(n, normalize(uSun + v))), 40.0);
  vec3 light = vec3(1.0, 0.914084, 0.755091) * (max(0.0, dot(n, uSun)) * 1.15) + vec3(0.485150, 0.612066, 0.832177) * 0.62;
#ifdef AIRPORT
  if (vKind < 3.5) light *= mix(0.46, 1.0, smoothstep(0.008, 0.057, vAt.y)); // darker near the ground
#endif
  vec3 c = vCol * light;
  if (vKind > 2.5 && vKind < 3.5) {
    c = mix(c, sky, 0.12 + 0.6 * rim) + spec * 0.8;
    vec2 q = vec2((vAt.x + vAt.z) * 62.0, vAt.y * 48.0), w = fwidth(q), id = floor(q);
    float lit = step(0.5, fract(sin(dot(id, vec2(12.99, 78.23))) * 437.58)), pane = step(0.16, fract(q.x));
    c += vec3(0.95, 0.62, 0.26) * uLights * 0.55 * mix(0.38, lit * pane, 1.0 - smoothstep(0.35, 0.9, w.x)); // too small to tell apart: their average
  } else if (vKind < 3.5) c += spec * 0.22 + sky * rim * 0.14;
  gl_FragColor = vec4(display(c), 1.0);
}`;
/** Shadow of an airport model on its own ground: the model again, flattened along the sun. Only faces towards the sun are drawn, so a building darkens the ground once. */
export const PORT_SHADOW_VERT = COMMON + SYMBOL_BASE + /* glsl */`
attribute vec3 part;
void main() {${PLACE}
  if (part.z >= 4.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 sun = vec3(dot(uSun, x), max(0.45, dot(uSun, y)), dot(uSun, z)), p = position - sun * (position.y / sun.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(foot + (x * p.x + y * 0.0125 + z * p.z) * sizeAt(foot), 1.0);
}`;
/** Glowing points. glow: size, kind (0 = steady, 1 = strobe, 2 = slow pulse, 3 = running towards the runway), phase. */
export const LIGHT_VERT = COMMON + SYMBOL_BASE + /* glsl */`
attribute vec2 corner; attribute vec3 color; attribute vec3 glow;
varying vec2 vAt; varying vec3 vCol;
void main() {${PLACE}
#ifdef AIRPORT
  float own = fract(foot.x * 917.0); // not all in step
#else
  float own = fract(float(gl_InstanceID) * 0.618);
#endif
  float t = fract(uTime * (glow.y == 1.0 ? 0.8 : glow.y == 2.0 ? 0.5 : 1.1) + glow.z + own);
  float on = glow.y == 0.0 ? 1.0 : glow.y == 1.0 ? step(t, 0.07) + step(0.14, t) * step(t, 0.21) : glow.y == 2.0 ? 0.25 + 0.75 * (1.0 - smoothstep(0.1, 0.5, abs(t - 0.5))) : (1.0 - smoothstep(0.0, 0.35, t));
  if (on < 0.02) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
#ifdef AIRPORT
  if (position.y < 0.02) on *= mix(0.20, 0.58, smoothstep(60.0, 190.0, px * uShow));
#endif
  vAt = corner; vCol = color * on;
  float s = sizeAt(foot);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), top = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 at = foot + (x * position.x + y * position.y + z * position.z) * s;
  at += normalize(uEye - at) * s * 0.03 + (right * corner.x + top * corner.y) * glow.x * s;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;
export const LIGHT_FRAG = /* glsl */`
precision mediump float; varying vec2 vAt; varying vec3 vCol;
void main() { float r = dot(vAt, vAt); if (r > 1.0) discard; gl_FragColor = vec4((vCol * 0.55 + 0.45 * vCol.g) * exp(-r * 26.0) + vCol * exp(-r * 5.0) * (1.0 - r) * 0.55, 1.0); }`;
/** Puffs that rise, drift and fade; position = where they start, puff: phase, size, speed. */
export const SMOKE_VERT = COMMON + SYMBOL_BASE + /* glsl */`
attribute vec2 corner; attribute vec3 color; attribute vec3 puff;
varying vec2 vAt; varying vec4 vCol; varying float vSeed;
void main() {${PLACE}
  float t = fract(uTime * puff.z + puff.x + foot.x * 917.0), s = sizeAt(foot), turn = puff.x * 40.0;
  vec3 p = position + vec3(0.23 * t * t + 0.03 * sin(turn + t * 5.0), 0.32 * t * (1.4 - 0.4 * t) * (0.7 + puff.y * 3.0), 0.03 * cos(turn * 1.7 + t * 4.0));
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), top = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 at = foot + (x * p.x + y * p.y + z * p.z + (right * corner.x + top * corner.y) * puff.y * (0.29 + 0.91 * t)) * s;
  at += normalize(uEye - at) * s * 0.06;
  vAt = corner; vSeed = puff.x * 7.0 + t * 0.35; vCol = vec4(color, smoothstep(0.0, 0.08, t) * (1.0 - t));
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}`;
export const SMOKE_FRAG = /* glsl */`
precision highp float; precision highp sampler3D; uniform sampler3D uNoise;
varying vec2 vAt; varying vec4 vCol; varying float vSeed;
void main() {
  float n = texture(uNoise, vec3(vAt * 0.16, vSeed)).r, r = length(vAt) + (n - 0.5) * 0.9;
  float a = (1.0 - smoothstep(0.25, 1.0, r)) * vCol.a * 0.62 * step(length(vAt), 1.0);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vCol.rgb * (0.80 + 0.30 * dot(vAt, vec2(-0.7, 0.6)) + 0.35 * (n - 0.5)), a);
}`;
/** Condensation behind planes: position = along the trail; fade: 0 at the plane to 1 at its end. */
export const TRAIL_VERT = COMMON + SYMBOL_BASE + /* glsl */`
attribute vec2 fade; varying vec2 vFade;
void main() {${PLACE}
  vFade = fade;
  gl_Position = projectionMatrix * viewMatrix * vec4(foot + (x * position.x + y * position.y + z * position.z) * sizeAt(foot), 1.0);
}`;
export const TRAIL_FRAG = 'precision mediump float; varying vec2 vFade; void main() { gl_FragColor = vec4(0.92, 0.97, 1.0, 0.55 * (1.0 - vFade.x) * (1.0 - vFade.x) * (1.0 - vFade.y * vFade.y)); }';
/** Plane shadow on the ground below, pushed away from the sun. */
export const SHADOW_VERT = COMMON + SYMBOL_BASE + /* glsl */`
void main() {
  vec3 up = normalize(foot);
  if (dot(up, uEye) < 0.94) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec3 z = normalize(forward - up * dot(forward, up)), x = cross(up, z);
  float h = length(foot) - 1.0, s = sizeAt(foot);
  vec3 g = normalize(up - (uSun - up * dot(uSun, up)) * (h + s * 0.12)) * 1.0007;
  gl_Position = projectionMatrix * viewMatrix * vec4(g + (x * position.x + z * position.z) * s * 0.92, 1.0);
}`;
export const SHADOW_FRAG = 'void main() { gl_FragColor = vec4(0.01, 0.03, 0.06, 0.34); }';

/** Ribbon on the ground below a route, displaced like the plane shadows; wider and softer where the route is higher. */
export const ROUTE_SHADOW_VERT = COMMON + /* glsl */`
attribute vec3 next; attribute float side; uniform float uFocal; varying vec2 vEdge;
vec3 ground(vec3 p) { vec3 up = normalize(p); return normalize(up - (uSun - up * dot(uSun, up)) * (length(p) - 1.0)) * 1.0007; }
void main() {
  vec3 g = ground(position), across = normalize(cross(g, ground(next) - g));
  float px = 3.0 + min(5.0, (length(position) - 1.0) * 60.0);
  vEdge = vec2(side, 0.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(g + across * side * px * -(viewMatrix * vec4(g, 1.0)).z / uFocal, 1.0);
}`;
export const SOFT_SHADOW_FRAG = /* glsl */`
precision mediump float; varying vec2 vEdge;
void main() {
  vec2 a = 1.0 - smoothstep(0.12, 1.0, abs(vEdge));
  gl_FragColor = vec4(0.01, 0.03, 0.06, 0.235 * a.x * a.y);
}`;
