/**
 * Deterministic mathematical dune heightfield shared between CPU
 * (camera terrain following / collision) and GPU (GLSL vertex & fragment shaders).
 *
 * Uses Dave Hoskins' trig-free hash for driver-consistent precision across
 * huge world coordinates, combined with wind-direction asymmetric steepening
 * so dunes form authentic sweeping windward flanks and crisp leeward slip-faces.
 */

export const SUN_DIRECTION = {
  // Low grazing dusk sun just above the horizon (~7.2 degrees elevation)
  x: -0.78,
  y: 0.126,
  z: -0.613,
} as const;

export const WIND_DIR = {
  // Prevailing wind sweeping roughly diagonally across the sun angle
  // so every dune crest splits sharply into warm sunlit slope & cool shadowed slip-face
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

export function hash12(px: number, py: number): number {
  let x = fract(px * 0.1031);
  let y = fract(py * 0.1031);
  let z = fract(px * 0.1031);
  const d = x * (y + 33.33) + y * (z + 33.33) + z * (x + 33.33);
  x += d;
  y += d;
  z += d;
  return fract((x + y) * z);
}

export function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;

  // Quintic Hermite curve for C2-continuous normals (no faceted creases)
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);

  const a = hash12(ix, iy);
  const b = hash12(ix + 1, iy);
  const c = hash12(ix, iy + 1);
  const d = hash12(ix + 1, iy + 1);

  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function snoise(x: number, y: number): number {
  return valueNoise(x, y) * 2.0 - 1.0;
}

function duneRidge(v: number, sharpness: number): number {
  const a = Math.abs(v);
  const smoothAbs = Math.sqrt(a * a + 0.0028) - Math.sqrt(0.0028);
  const r = clamp(1.0 - smoothAbs, 0.0001, 1.0);
  return Math.pow(r, sharpness);
}

const R_C = 0.8;
const R_S = 0.6;

/**
 * Exact Version 1 wild, sharp, sculptural world-space desert elevation (meters).
 */
export function getDesertHeight(wx: number, wz: number): number {
  // Large-scale regional envelope so dune height waxes & wanes across kilometers
  const basinRaw = valueNoise(wx * 0.00105 + 11.4, wz * 0.00105 - 7.3);
  const basinMod = 0.62 + 0.72 * basinRaw;

  // Low-frequency domain warp curving straight ridges into sweeping S-arcs
  const warpX =
    snoise(wx * 0.0026 + 4.1, wz * 0.0026 + 9.2) * 58.0 +
    snoise(wx * 0.0068 - 3.7, wz * 0.0068 + 2.4) * 18.0;
  const warpZ =
    snoise(wx * 0.0026 - 8.3, wz * 0.0026 + 3.5) * 58.0 +
    snoise(wx * 0.0068 + 6.1, wz * 0.0068 - 5.2) * 18.0;

  const px = wx + warpX;
  const pz = wz + warpZ;

  // Rotate coordinates into wind-aligned frame
  const u = px * WIND_DIR.x + pz * WIND_DIR.z;
  const v = -px * WIND_DIR.z + pz * WIND_DIR.x;

  // Mega erg dune swells (wavelength ~520m)
  const megaRaw = snoise(px * 0.0021 + 2.2, pz * 0.0021 - 4.7);
  const megaHeight = duneRidge(megaRaw, 1.35) * 26.0 * basinMod;

  // Asymmetric wind-skewed primary dune ridges
  const primaryPhase = snoise(u * 0.0076 + 1.3, v * 0.0038 - 2.1);
  const skewShift = primaryPhase * 28.0;
  const pWarp = snoise(px * 0.0044, pz * 0.0044) * 2.2;
  const primaryWave = Math.sin((u + skewShift) * 0.044 + pWarp);
  const primarySkewed = Math.sin((u + skewShift) * 0.044 + pWarp - 0.42 * primaryWave);
  const primaryCrest = duneRidge(primarySkewed, 1.32);

  // Secondary cross-ridge / barchan horn ridges
  const su = px * R_C - pz * R_S;
  const sv = px * R_S + pz * R_C;
  const secondaryRaw = snoise(su * 0.0115 + 17.3, sv * 0.0078 - 11.1);
  const secondaryWave = Math.sin((u * 0.072 - v * 0.021) + secondaryRaw * 3.1);
  const secondarySkew = Math.sin((u * 0.072 - v * 0.021) + secondaryRaw * 3.1 - 0.34 * secondaryWave);
  const secondaryCrest = duneRidge(secondarySkew, 1.48);

  // Tertiary wind-carved scoops & sinuous shoulders
  const tertiary = duneRidge(snoise(su * 0.026 - 5.2, sv * 0.026 + 8.4), 1.55);

  // Fine gentle sand hummocks
  const hummock = snoise(wx * 0.055 + 3.1, wz * 0.055 - 1.7) * 0.42;

  const ridgeMod = 0.58 + 0.56 * valueNoise(wx * 0.0052 - 14.0, wz * 0.0052 + 6.5);
  const primaryH = primaryCrest * 13.5 * ridgeMod * basinMod;
  const secondaryH = secondaryCrest * 4.2 * (0.45 + 0.55 * basinRaw);
  const tertiaryH = tertiary * 1.95 * (0.5 + 0.5 * ridgeMod);

  return megaHeight + primaryH + secondaryH + tertiaryH + hummock;
}

export function getDesertNormal(wx: number, wz: number): [number, number, number] {
  const eps = 0.5;
  const hL = getDesertHeight(wx - eps, wz);
  const hR = getDesertHeight(wx + eps, wz);
  const hD = getDesertHeight(wx, wz - eps);
  const hU = getDesertHeight(wx, wz + eps);
  const nx = hL - hR;
  const ny = 2.0 * eps;
  const nz = hD - hU;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1.0;
  return [nx / len, ny / len, nz / len];
}

export const DESERT_NOISE_GLSL = /* glsl */ `
const vec2 WIND_DIR = vec2(0.86, 0.51);
const vec2 WIND_PERP = vec2(-0.51, 0.86);

float dHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float dValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float a = dHash12(i);
  float b = dHash12(i + vec2(1.0, 0.0));
  float c = dHash12(i + vec2(0.0, 1.0));
  float d = dHash12(i + vec2(1.0, 1.0));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float dSnoise(vec2 p) {
  return dValueNoise(p) * 2.0 - 1.0;
}

float dRidge(float v, float sharpness) {
  float a = abs(v);
  float smoothAbs = sqrt(a * a + 0.0028) - sqrt(0.0028);
  float r = clamp(1.0 - smoothAbs, 0.0001, 1.0);
  return pow(r, sharpness);
}

float sampleDesertHeight(vec2 w) {
  float basinRaw = dValueNoise(w * 0.00105 + vec2(11.4, -7.3));
  float basinMod = 0.62 + 0.72 * basinRaw;

  float warpX =
    dSnoise(w * 0.0026 + vec2(4.1, 9.2)) * 58.0 +
    dSnoise(w * 0.0068 + vec2(-3.7, 2.4)) * 18.0;
  float warpZ =
    dSnoise(w * 0.0026 + vec2(-8.3, 3.5)) * 58.0 +
    dSnoise(w * 0.0068 + vec2(6.1, -5.2)) * 18.0;

  vec2 p = w + vec2(warpX, warpZ);

  float u = dot(p, WIND_DIR);
  float v = dot(p, WIND_PERP);

  float megaRaw = dSnoise(p * 0.0021 + vec2(2.2, -4.7));
  float megaHeight = dRidge(megaRaw, 1.35) * 26.0 * basinMod;

  float primaryPhase = dSnoise(vec2(u * 0.0076 + 1.3, v * 0.0038 - 2.1));
  float skewShift = primaryPhase * 28.0;
  float pWarp = dSnoise(p * 0.0044) * 2.2;
  float primaryWave = sin((u + skewShift) * 0.044 + pWarp);
  float primarySkewed = sin((u + skewShift) * 0.044 + pWarp - 0.42 * primaryWave);
  float primaryCrest = dRidge(primarySkewed, 1.32);

  vec2 s = vec2(p.x * 0.8 - p.y * 0.6, p.x * 0.6 + p.y * 0.8);
  float secondaryRaw = dSnoise(vec2(s.x * 0.0115 + 17.3, s.y * 0.0078 - 11.1));
  float sArg = (u * 0.072 - v * 0.021) + secondaryRaw * 3.1;
  float secondaryWave = sin(sArg);
  float secondarySkew = sin(sArg - 0.34 * secondaryWave);
  float secondaryCrest = dRidge(secondarySkew, 1.48);

  float tertiary = dRidge(dSnoise(s * 0.026 + vec2(-5.2, 8.4)), 1.55);
  float hummock = dSnoise(w * 0.055 + vec2(3.1, -1.7)) * 0.42;

  float ridgeMod = 0.58 + 0.56 * dValueNoise(w * 0.0052 + vec2(-14.0, 6.5));
  float primaryH = primaryCrest * 13.5 * ridgeMod * basinMod;
  float secondaryH = secondaryCrest * 4.2 * (0.45 + 0.55 * basinRaw);
  float tertiaryH = tertiary * 1.95 * (0.5 + 0.5 * ridgeMod);

  return megaHeight + primaryH + secondaryH + tertiaryH + hummock;
}
`;
