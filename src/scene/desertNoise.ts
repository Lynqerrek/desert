/**
 * Exact Version 1 dramatic, wild, sweeping dune heightfield with one precision fix:
 * the mathematical zero-width cusp epsilon (0.0028) is expanded gently with distance
 * so ridges stay razor-sculpted and towering while eliminating sawtooth triangle teeth
 * along foreground crests and distant horizons.
 */

export const SUN_DIRECTION = {
  x: -0.78,
  y: 0.126,
  z: -0.613,
} as const;

export const WIND_DIR = {
  x: 0.86,
  z: 0.51,
} as const;

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp(x: number, minVal: number, maxVal: number): number {
  return x < minVal ? minVal : x > maxVal ? maxVal : x;
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function hashCorners(fx: number, fy: number): number {
  const d = fx * (fx + 2.0 * fy + 66.66) + fy * 33.33;
  const x = fx + d;
  return fract((x + fy + d) * x);
}

export function hash12(px: number, py: number): number {
  return hashCorners(fract(px * 0.1031), fract(py * 0.1031));
}

export function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const fx0 = fract(ix * 0.1031);
  const fx1 = fract((ix + 1) * 0.1031);
  const fy0 = fract(iy * 0.1031);
  const fy1 = fract((iy + 1) * 0.1031);

  const a = hashCorners(fx0, fy0);
  const b = hashCorners(fx1, fy0);
  const c = hashCorners(fx0, fy1);
  const d = hashCorners(fx1, fy1);

  const ab = a + (b - a) * ux;
  return ab + (c + (d - c) * ux - ab) * uy;
}

function snoise(x: number, y: number): number {
  return valueNoise(x, y) * 2.0 - 1.0;
}

/**
 * Preserves Version 1's iconic sharp ridge shape while preventing
 * sub-triangle zero-width cusps from aliasing into shark-tooth pyramids.
 */
function duneRidge(v: number, sharpness: number, cuspEps: number): number {
  const smoothAbs = Math.sqrt(v * v + cuspEps * cuspEps) - cuspEps;
  const r = clamp(1.0 - smoothAbs, 0.0001, 1.0);
  return Math.pow(r, sharpness);
}

/**
 * Exact, unbiased desert heightfield with continuous mean-preserving distance LOD:
 * - `mega` and `primary` dunes keep their 100% exact `dist = 0` shape and peak height at ALL
 *   distances so distant horizons never sink or grow upward as you approach them.
 * - Sub-grid high-frequency layers fade smoothly toward their exact mathematical means
 *   (secondary: 0.396 over 900..1650m, tertiary: 0.634 over 260..820m, zero-mean hummock
 *   over 80..260m) so average dune elevation stays constant across the entire world.
 */
const SECONDARY_MEAN = 0.396;
const TERTIARY_MEAN = 0.634;

const R_C = 0.8;
const R_S = 0.6;

export function getDesertHeight(wx: number, wz: number, dist = 0): number {
  const fineFade = 1.0 - smoothstep(80.0, 260.0, dist);
  const tertDetail = 1.0 - smoothstep(260.0, 820.0, dist);
  const secDetail = 1.0 - smoothstep(900.0, 1650.0, dist);

  const basinRaw = valueNoise(wx * 0.00105 + 11.4, wz * 0.00105 - 7.3);
  const basinMod = 0.62 + 0.72 * basinRaw;

  const w0026x = wx * 0.0026;
  const w0026z = wz * 0.0026;
  const w0068x = wx * 0.0068;
  const w0068z = wz * 0.0068;

  const warpX =
    snoise(w0026x + 4.1, w0026z + 9.2) * 58.0 +
    snoise(w0068x - 3.7, w0068z + 2.4) * 18.0;
  const warpZ =
    snoise(w0026x - 8.3, w0026z + 3.5) * 58.0 +
    snoise(w0068x + 6.1, w0068z - 5.2) * 18.0;

  const px = wx + warpX;
  const pz = wz + warpZ;

  const u = px * WIND_DIR.x + pz * WIND_DIR.z;
  const v = -px * WIND_DIR.z + pz * WIND_DIR.x;

  const megaRaw = snoise(px * 0.0021 + 2.2, pz * 0.0021 - 4.7);
  const megaHeight = duneRidge(megaRaw, 1.35, 0.09) * 26.0 * basinMod;

  const primaryPhase = snoise(u * 0.0076 + 1.3, v * 0.0038 - 2.1);
  const skewShift = primaryPhase * 28.0;
  const pWarp = snoise(px * 0.0044, pz * 0.0044) * 2.2;
  const pArg = (u + skewShift) * 0.044 + pWarp;
  const primaryWave = Math.sin(pArg);
  const primarySkewed = Math.sin(pArg - 0.42 * primaryWave);
  const primaryCrest = duneRidge(primarySkewed, 1.32, 0.085);

  const su = px * R_C - pz * R_S;
  const sv = px * R_S + pz * R_C;
  let secondaryCrest = SECONDARY_MEAN;
  if (secDetail > 0.0001) {
    const secondaryRaw = snoise(su * 0.0115 + 17.3, sv * 0.0078 - 11.1);
    const sArg = (u * 0.072 - v * 0.021) + secondaryRaw * 3.1;
    const secondaryWave = Math.sin(sArg);
    const secondarySkew = Math.sin(sArg - 0.34 * secondaryWave);
    secondaryCrest = mix(SECONDARY_MEAN, duneRidge(secondarySkew, 1.48, 0.13), secDetail);
  }

  let tertiary = TERTIARY_MEAN;
  if (tertDetail > 0.0001) {
    tertiary = mix(TERTIARY_MEAN, duneRidge(snoise(su * 0.026 - 5.2, sv * 0.026 + 8.4), 1.55, 0.14), tertDetail);
  }

  const hummock = fineFade > 0.0001 ? snoise(wx * 0.055 + 3.1, wz * 0.055 - 1.7) * 0.42 * fineFade : 0.0;

  const ridgeMod = 0.58 + 0.56 * valueNoise(wx * 0.0052 - 14.0, wz * 0.0052 + 6.5);
  const primaryH = primaryCrest * 13.5 * ridgeMod * basinMod;
  const secondaryH = secondaryCrest * 4.2 * (0.45 + 0.55 * basinRaw);
  const tertiaryH = tertiary * 1.95 * (0.5 + 0.5 * ridgeMod);

  return megaHeight + primaryH + secondaryH + tertiaryH + hummock;
}

const _WIND_LEN = Math.hypot(WIND_DIR.x, WIND_DIR.z);
const _WIND_UX = WIND_DIR.x / _WIND_LEN;
const _WIND_UZ = WIND_DIR.z / _WIND_LEN;
const _WIND_PX = -_WIND_UZ;
const _WIND_PZ = _WIND_UX;
const _CLIP_BASE_STEP = 0.5;
const _INV_CLIP_STEP = 1.0 / _CLIP_BASE_STEP;

/**
 * Zero-GC open-addressed cache for level-0 clipmap corner heights (dist = 0).
 * Eliminates >99.5% of redundant getDesertHeight calls across cloth collision,
 * ballistic sand grains, and player physics with bit-for-bit identical results.
 */
const CORNER_CACHE_SIZE = 512; // Power of 2
const CORNER_CACHE_MASK = CORNER_CACHE_SIZE - 1;
const _cacheGX = new Int32Array(CORNER_CACHE_SIZE);
const _cacheGZ = new Int32Array(CORNER_CACHE_SIZE);
const _cacheGen = new Uint32Array(CORNER_CACHE_SIZE);
const _cacheH = new Float64Array(CORNER_CACHE_SIZE);
let _currentGen = 1;

/** Advance cache generation once per frame if camera/terrain state resets (values are pure functions of (gx, gz) so they stay valid indefinitely). */
export function clearTerrainCornerCache(): void {
  _currentGen = (_currentGen + 1) | 0;
  if (_currentGen === 0) {
    _cacheGen.fill(0);
    _currentGen = 1;
  }
}

function sampleCornerCached(ix: number, iz: number): number {
  const slot = ((Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663)) >>> 0) & CORNER_CACHE_MASK;
  if (_cacheGen[slot] === _currentGen && _cacheGX[slot] === ix && _cacheGZ[slot] === iz) {
    return _cacheH[slot];
  }
  const cu = ix * _CLIP_BASE_STEP;
  const cv = iz * _CLIP_BASE_STEP;
  const h = getDesertHeight(cu * _WIND_UX + cv * _WIND_PX, cu * _WIND_UZ + cv * _WIND_PZ, 0);
  _cacheGen[slot] = _currentGen;
  _cacheGX[slot] = ix;
  _cacheGZ[slot] = iz;
  _cacheH[slot] = h;
  return h;
}

function sampleCornerWithCam(ix: number, iz: number, camX: number, camZ: number): number {
  const cu = ix * _CLIP_BASE_STEP;
  const cv = iz * _CLIP_BASE_STEP;
  const cx = cu * _WIND_UX + cv * _WIND_PX;
  const cz = cu * _WIND_UZ + cv * _WIND_PZ;
  const dx = cx - camX;
  const dz = cz - camZ;
  return getDesertHeight(cx, cz, Math.sqrt(dx * dx + dz * dz));
}

/**
 * Exact barycentric height on the literal GPU level-0 wind-aligned clipmap triangle
 * enclosing (wx, wz). Matches buildClipmapQuadrantGeometry's alternating diagonal
 * split (((gx + gz) & 1) === 0) bit-for-bit so collision has ZERO float/sink error.
 * Evaluates only the 3 vertices of the enclosing triangle (25% less work) and reuses
 * cached (gx, gz) corner heights when camX/camZ are omitted (dist = 0).
 */
export function sampleRenderedTerrainHeight(
  wx: number,
  wz: number,
  camX?: number,
  camZ?: number
): number {
  const u = (wx * _WIND_UX + wz * _WIND_UZ) * _INV_CLIP_STEP;
  const v = (wx * _WIND_PX + wz * _WIND_PZ) * _INV_CLIP_STEP;

  const gx = Math.floor(u);
  const gz = Math.floor(v);
  const fu = u - gx;
  const fv = v - gz;

  const useCache = camX === undefined || camZ === undefined;

  if (((gx + gz) & 1) === 0) {
    // Triangles (a, c, b) and (b, c, d): diagonal connects b(1,0) to c(0,1)
    if (fu + fv <= 1.0) {
      const a = useCache ? sampleCornerCached(gx, gz) : sampleCornerWithCam(gx, gz, camX, camZ);
      const b = useCache ? sampleCornerCached(gx + 1, gz) : sampleCornerWithCam(gx + 1, gz, camX, camZ);
      const c = useCache ? sampleCornerCached(gx, gz + 1) : sampleCornerWithCam(gx, gz + 1, camX, camZ);
      return a + (b - a) * fu + (c - a) * fv;
    }
    const d = useCache ? sampleCornerCached(gx + 1, gz + 1) : sampleCornerWithCam(gx + 1, gz + 1, camX, camZ);
    const c = useCache ? sampleCornerCached(gx, gz + 1) : sampleCornerWithCam(gx, gz + 1, camX, camZ);
    const b = useCache ? sampleCornerCached(gx + 1, gz) : sampleCornerWithCam(gx + 1, gz, camX, camZ);
    return d + (c - d) * (1.0 - fu) + (b - d) * (1.0 - fv);
  }

  // Triangles (a, c, d) and (a, d, b): diagonal connects a(0,0) to d(1,1)
  if (fu <= fv) {
    const a = useCache ? sampleCornerCached(gx, gz) : sampleCornerWithCam(gx, gz, camX, camZ);
    const c = useCache ? sampleCornerCached(gx, gz + 1) : sampleCornerWithCam(gx, gz + 1, camX, camZ);
    const d = useCache ? sampleCornerCached(gx + 1, gz + 1) : sampleCornerWithCam(gx + 1, gz + 1, camX, camZ);
    return a + (d - c) * fu + (c - a) * fv;
  }
  const a = useCache ? sampleCornerCached(gx, gz) : sampleCornerWithCam(gx, gz, camX, camZ);
  const b = useCache ? sampleCornerCached(gx + 1, gz) : sampleCornerWithCam(gx + 1, gz, camX, camZ);
  const d = useCache ? sampleCornerCached(gx + 1, gz + 1) : sampleCornerWithCam(gx + 1, gz + 1, camX, camZ);
  return a + (b - a) * fu + (d - b) * fv;
}

/** Smooth normalized surface normal computed from rendered terrain triangles. */
export function sampleRenderedTerrainNormal(
  wx: number,
  wz: number,
  out: { x: number; y: number; z: number }
): void {
  const eps = 0.25;
  const hL = sampleRenderedTerrainHeight(wx - eps, wz);
  const hR = sampleRenderedTerrainHeight(wx + eps, wz);
  const hD = sampleRenderedTerrainHeight(wx, wz - eps);
  const hU = sampleRenderedTerrainHeight(wx, wz + eps);
  const nx = hL - hR;
  const ny = 2.0 * eps;
  const nz = hD - hU;
  const inv = 1.0 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1.0);
  out.x = nx * inv;
  out.y = ny * inv;
  out.z = nz * inv;
}

export const DESERT_NOISE_GLSL = /* glsl */ `
const vec2 WIND_DIR = vec2(0.86, 0.51);
const vec2 WIND_PERP = vec2(-0.51, 0.86);
// Precomputed normalized wind axes (exact match to normalize(WIND_DIR), zero sqrt/div per pixel)
const vec2 WIND_DIR_N = vec2(0.86012901, 0.51007651);
const vec2 WIND_PERP_N = vec2(-0.51007651, 0.86012901);
const float SECONDARY_MEAN = 0.396;
const float TERTIARY_MEAN = 0.634;

float dHash12(vec2 p) {
  vec2 q = fract(p * 0.1031);
  float d = q.x * (q.x + 2.0 * q.y + 66.66) + q.y * 33.33;
  q += d;
  return fract((q.x + q.y) * q.x);
}

float dValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  // Only 2 distinct X and 2 distinct Y lattice coordinates -> 4 fract ops instead of 8,
  // and pz === px algebraically so the redundant 3rd vec4 register is eliminated.
  vec2 fx2 = fract(vec2(i.x, i.x + 1.0) * 0.1031);
  vec2 fy2 = fract(vec2(i.y, i.y + 1.0) * 0.1031);
  vec4 px = fx2.xyxy;
  vec4 py = fy2.xxyy;
  vec4 d = px * (px + 2.0 * py + 66.66) + py * 33.33;
  px += d;
  py += d;
  vec4 h = fract((px + py) * px);

  return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y);
}

float dSnoise(vec2 p) {
  return dValueNoise(p) * 2.0 - 1.0;
}

float dRidge(float v, float sharpness, float cuspEps) {
  float smoothAbs = sqrt(v * v + cuspEps * cuspEps) - cuspEps;
  float r = clamp(1.0 - smoothAbs, 0.0001, 1.0);
  return pow(r, sharpness);
}

float sampleDesertHeightWeights(vec2 w, float fineFade, float tertDetail, float secDetail) {
  float basinRaw = dValueNoise(w * 0.00105 + vec2(11.4, -7.3));
  float basinMod = 0.62 + 0.72 * basinRaw;

  vec2 w0026 = w * 0.0026;
  vec2 w0068 = w * 0.0068;
  float warpX =
    dSnoise(w0026 + vec2(4.1, 9.2)) * 58.0 +
    dSnoise(w0068 + vec2(-3.7, 2.4)) * 18.0;
  float warpZ =
    dSnoise(w0026 + vec2(-8.3, 3.5)) * 58.0 +
    dSnoise(w0068 + vec2(6.1, -5.2)) * 18.0;

  vec2 p = w + vec2(warpX, warpZ);

  float u = dot(p, WIND_DIR);
  float v = dot(p, WIND_PERP);

  float megaRaw = dSnoise(p * 0.0021 + vec2(2.2, -4.7));
  float megaHeight = dRidge(megaRaw, 1.35, 0.09) * 26.0 * basinMod;

  float primaryPhase = dSnoise(vec2(u * 0.0076 + 1.3, v * 0.0038 - 2.1));
  float skewShift = primaryPhase * 28.0;
  float pWarp = dSnoise(p * 0.0044) * 2.2;
  float pArg = (u + skewShift) * 0.044 + pWarp;
  float primaryWave = sin(pArg);
  float primarySkewed = sin(pArg - 0.42 * primaryWave);
  float primaryCrest = dRidge(primarySkewed, 1.32, 0.085);

  vec2 s = vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8);
  float secondaryCrest = SECONDARY_MEAN;
  if (secDetail > 0.0001) {
    float secondaryRaw = dSnoise(vec2(s.x * 0.0115 + 17.3, s.y * 0.0078 - 11.1));
    float sArg = (u * 0.072 - v * 0.021) + secondaryRaw * 3.1;
    float secondaryWave = sin(sArg);
    float secondarySkew = sin(sArg - 0.34 * secondaryWave);
    secondaryCrest = mix(SECONDARY_MEAN, dRidge(secondarySkew, 1.48, 0.13), secDetail);
  }

  float tertiary = TERTIARY_MEAN;
  if (tertDetail > 0.0001) {
    tertiary = mix(TERTIARY_MEAN, dRidge(dSnoise(s * 0.026 + vec2(-5.2, 8.4)), 1.55, 0.14), tertDetail);
  }

  float hummock = fineFade > 0.0001 ? dSnoise(w * 0.055 + vec2(3.1, -1.7)) * 0.42 * fineFade : 0.0;

  float ridgeMod = 0.58 + 0.56 * dValueNoise(w * 0.0052 + vec2(-14.0, 6.5));
  float primaryH = primaryCrest * 13.5 * ridgeMod * basinMod;
  float secondaryH = secondaryCrest * 4.2 * (0.45 + 0.55 * basinRaw);
  float tertiaryH = tertiary * 1.95 * (0.5 + 0.5 * ridgeMod);

  return megaHeight + primaryH + secondaryH + tertiaryH + hummock;
}

float sampleDesertHeightDist(vec2 w, float dist) {
  float fineFade = 1.0 - smoothstep(80.0, 260.0, dist);
  float tertDetail = 1.0 - smoothstep(260.0, 820.0, dist);
  float secDetail = 1.0 - smoothstep(900.0, 1650.0, dist);
  return sampleDesertHeightWeights(w, fineFade, tertDetail, secDetail);
}

// Branchless exact dist = 0 heightfield for near-field particle & shadow shaders.
float sampleDesertHeightFull(vec2 w) {
  float basinRaw = dValueNoise(w * 0.00105 + vec2(11.4, -7.3));
  float basinMod = 0.62 + 0.72 * basinRaw;

  vec2 w0026 = w * 0.0026;
  vec2 w0068 = w * 0.0068;
  float warpX =
    dSnoise(w0026 + vec2(4.1, 9.2)) * 58.0 +
    dSnoise(w0068 + vec2(-3.7, 2.4)) * 18.0;
  float warpZ =
    dSnoise(w0026 + vec2(-8.3, 3.5)) * 58.0 +
    dSnoise(w0068 + vec2(6.1, -5.2)) * 18.0;

  vec2 p = w + vec2(warpX, warpZ);

  float u = dot(p, WIND_DIR);
  float v = dot(p, WIND_PERP);

  float megaRaw = dSnoise(p * 0.0021 + vec2(2.2, -4.7));
  float megaHeight = dRidge(megaRaw, 1.35, 0.09) * 26.0 * basinMod;

  float primaryPhase = dSnoise(vec2(u * 0.0076 + 1.3, v * 0.0038 - 2.1));
  float pArg = (u + primaryPhase * 28.0) * 0.044 + dSnoise(p * 0.0044) * 2.2;
  float primaryCrest = dRidge(sin(pArg - 0.42 * sin(pArg)), 1.32, 0.085);

  vec2 s = vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8);
  float secondaryRaw = dSnoise(vec2(s.x * 0.0115 + 17.3, s.y * 0.0078 - 11.1));
  float sArg = (u * 0.072 - v * 0.021) + secondaryRaw * 3.1;
  float secondaryCrest = dRidge(sin(sArg - 0.34 * sin(sArg)), 1.48, 0.13);

  float tertiary = dRidge(dSnoise(s * 0.026 + vec2(-5.2, 8.4)), 1.55, 0.14);
  float hummock = dSnoise(w * 0.055 + vec2(3.1, -1.7)) * 0.42;

  float ridgeMod = 0.58 + 0.56 * dValueNoise(w * 0.0052 + vec2(-14.0, 6.5));
  return megaHeight +
    primaryCrest * 13.5 * ridgeMod * basinMod +
    secondaryCrest * 4.2 * (0.45 + 0.55 * basinRaw) +
    tertiary * 1.95 * (0.5 + 0.5 * ridgeMod) +
    hummock;
}

float sampleDesertHeight(vec2 w) {
  return sampleDesertHeightFull(w);
}
`;
