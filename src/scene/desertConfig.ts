/**
 * Single Source of Truth for Dusk Dunes constants & s&box (Source 2) coordinate conversion.
 *
 * ZERO Three.js imports — safe to import from build scripts, JSON exporters, or code generators.
 * Every visual constant here matches the original Dusk Dunes rendering 1:1.
 *
 * Coordinate Convention:
 * - Three.js (web): Right-handed Y-up, 1 unit = 1 meter.  Forward = -Z, Right = +X, Up = +Y.
 * - s&box (Source 2): Right-handed Z-up, 1 unit = 1 inch. Forward = +X, Left  = +Y, Up = +Z.
 *
 * Proper rotation (det = +1, NO handedness flip, NO triangle winding inversion):
 *   threeToSboxDir(x, y, z) = (sx: -z, sy: -x, sz: y)
 *   sboxToThreeDir(sx, sy, sz) = (x: -sy, y: sz, z: -sx)
 *   Position scale: inches = meters * 39.37007874
 */

export const COORDINATE_SYSTEM = {
  web: {
    handedness: 'right-handed',
    upAxis: '+Y',
    forwardAxis: '-Z',
    rightAxis: '+X',
    unitsPerMeter: 1.0,
  },
  sbox: {
    handedness: 'right-handed',
    upAxis: '+Z',
    forwardAxis: '+X',
    leftAxis: '+Y',
    unitsPerMeter: 39.37007874,
  },
  metersToInches: 39.37007874,
  inchesToMeters: 0.0254,
  threeToSboxMatrixNote: 'sx = -z, sy = -x, sz = y (det = +1)',
  sboxToThreeMatrixNote: 'x = -sy, y = sz, z = -sx (det = +1)',
} as const;

export interface Vec3Tuple {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export function threeToSboxDir(v: Vec3Tuple): Vec3Tuple {
  return { x: -v.z, y: -v.x, z: v.y };
}

export function sboxToThreeDir(v: Vec3Tuple): Vec3Tuple {
  return { x: -v.y, y: v.z, z: -v.x };
}

export function metersToInches(meters: number): number {
  return meters * COORDINATE_SYSTEM.metersToInches;
}

/** Iconic Dusk Dunes reference sun direction (normalized inside celestial basis builder). */
export const SUN_DIRECTION = {
  x: -0.78,
  y: 0.126,
  z: -0.613,
} as const;

/** Prevailing dune-forming wind vector (XZ plane, Three.js Y-up meters). */
export const WIND_DIR = {
  x: 0.86,
  z: 0.51,
} as const;

const _windLen = Math.hypot(WIND_DIR.x, WIND_DIR.z);
export const WIND_DIR_NORM = {
  x: WIND_DIR.x / _windLen,
  z: WIND_DIR.z / _windLen,
} as const;

export const WIND_PERP_NORM = {
  x: -WIND_DIR_NORM.z,
  z: WIND_DIR_NORM.x,
} as const;

/** Default starting clock hour (18:45 — iconic Dusk Dunes look). */
export const DEFAULT_TIME_HOUR = 18.75;

/** Orbital tilt off vertical (radians, ~20.6°) so midday sun & midnight moon peak near ~68° elevation. */
export const CELESTIAL_ORBIT_TILT = 0.36;

// Derive orthonormal 3D celestial great-circle basis anchored at SUN_DIRECTION at 18:45.
// sunDir(hour)  = E1 * cos(theta) + E2 * sin(theta), theta = ((18.75 - hour) / 24) * 2*PI
// moonDir(hour) = -sunDir(hour)
// ORBIT_N       = normalize(cross(E1, E2))  (constant across all 24 hours; zero pole flips!)
const _baseSunLen = Math.hypot(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z);
const _e1x = SUN_DIRECTION.x / _baseSunLen;
const _e1y = SUN_DIRECTION.y / _baseSunLen;
const _e1z = SUN_DIRECTION.z / _baseSunLen;

const _hLen = Math.hypot(-_e1z, _e1x);
const _perpHX = -_e1z / _hLen;
const _perpHZ = _e1x / _hLen;

const _rawUpX = _e1y * _perpHZ;
const _rawUpY = _e1z * _perpHX - _e1x * _perpHZ;
const _rawUpZ = -_e1y * _perpHX;
const _upSign = _rawUpY < 0 ? -1 : 1;
const _upLen = Math.hypot(_rawUpX, _rawUpY, _rawUpZ);
const _upX = (_rawUpX * _upSign) / _upLen;
const _upY = (_rawUpY * _upSign) / _upLen;
const _upZ = (_rawUpZ * _upSign) / _upLen;

const _ct = Math.cos(CELESTIAL_ORBIT_TILT);
const _st = Math.sin(CELESTIAL_ORBIT_TILT);
const _e2RawX = _upX * _ct + _perpHX * _st;
const _e2RawY = _upY * _ct;
const _e2RawZ = _upZ * _ct + _perpHZ * _st;
const _e2Len = Math.hypot(_e2RawX, _e2RawY, _e2RawZ);
const _e2x = _e2RawX / _e2Len;
const _e2y = _e2RawY / _e2Len;
const _e2z = _e2RawZ / _e2Len;

// Matches GLSL ORBIT_N = normalize(cross(E2, E1)) = vec3(-0.543402, 0.349467, 0.763274)
const _nx = _e2y * _e1z - _e2z * _e1y;
const _ny = _e2z * _e1x - _e2x * _e1z;
const _nz = _e2x * _e1y - _e2y * _e1x;
const _nLen = Math.hypot(_nx, _ny, _nz);

export const CELESTIAL_BASIS = {
  e1: { x: _e1x, y: _e1y, z: _e1z },
  e2: { x: _e2x, y: _e2y, z: _e2z },
  orbitNormal: { x: _nx / _nLen, y: _ny / _nLen, z: _nz / _nLen },
  orbitTiltRad: CELESTIAL_ORBIT_TILT,
  defaultHour: DEFAULT_TIME_HOUR,
} as const;

export const TERRAIN_CONFIG = {
  /** Exact mathematical means used by mean-preserving distance LOD. */
  secondaryMean: 0.396,
  tertiaryMean: 0.634,

  /** 7-level wind-aligned GPU geometry clipmap (Hoppe-Losasso). */
  clipLevels: 7,
  clipBaseStepMeters: 0.5,
  clipHalfN: 80,
  clipHoleHalf: 39,

  /** LOD fade ranges in horizontal meters from camera. */
  fineFadeRange: [80.0, 260.0] as const,
  tertiaryDetailRange: [260.0, 820.0] as const,
  secondaryDetailRange: [900.0, 1650.0] as const,

  /** Dune amplitude weights (meters). */
  megaHeight: 26.0,
  primaryHeight: 13.5,
  secondaryHeight: 4.2,
  tertiaryHeight: 1.95,
  hummockHeight: 0.42,

  /** Regional mineral albedo palette (linear RGB). */
  albedoLinear: {
    honeyQuartz: [0.47, 0.30, 0.185] as const,
    roseTerracotta: [0.43, 0.225, 0.145] as const,
    boneOchre: [0.51, 0.36, 0.235] as const,
    troughFerric: [0.28, 0.165, 0.115] as const,
  },

  /** Dielectric quartz sand BRDF constants. */
  f0: 0.042,
  roughnessMin: 0.46,
  roughnessMax: 0.97,
  roughnessTrough: 0.88,
  roughnessCrest: 0.60,

  /** Exponential height-modulated aerial perspective fog. */
  fog: {
    lowDustHeightDecay: 0.032,
    lowDustFactor: 0.35,
    baseDensity: 0.00142,
    lowDustDensityAdd: 0.00055,
    exponent: 1.32,
    edgeMeltStartMeters: 1380.0,
    edgeMeltEndMeters: 2180.0,
    sunGlazeStrength: 0.25,
  },
} as const;

export const SKY_CONFIG = {
  domeRadiusMeters: 4200,
  sunDiscRadiusRad: 0.029,
  moonRadiusRad: 0.068,
  ringInnerRadiusRatio: 1.44,
  ringOuterRadiusRatio: 3.12,
  cloudShell: {
    earthRadius: 45.0,
    baseRadius: 46.85,
    topRadius: 49.35,
    marchSteps: 16,
    maxMarchDist: 8.6,
    baseThreshLowOpacity: 0.548,
    baseThreshHighOpacity: 0.490,
  },
  atmosphere: {
    horizonExp: 5.6,
    venusCenter: 0.075,
    venusWidth: 0.072,
    venusWeight: 0.48,
    earthShadowTop: 0.055,
    earthShadowWeight: 0.65,
    mieWideExp: 3.3,
    mieWideWeight: 0.58,
    mieTightExp: 6.4,
    mieTightWeight: 0.72,
    dustApronExp: 17.5,
    dustApronWeight: 0.62,
    coronaExp: 14.0,
    coronaWeight: 0.46,
  },
  /** Default randomization ranges for per-visit sky weather. */
  cloudBaseBiasRange: [-0.044, 0.046] as const,
  cloudBreathAmp: 0.014,
  cloudBreathFreq: 0.022,
} as const;

export const CAMERA_CONFIG = {
  fovDeg: 54,
  nearMeters: 0.18,
  farMeters: 4600,
  thirdPerson: {
    distance: 3.95,
    minDistance: 1.4,
    maxDistance: 14.5,
    pitch: 0.2,
    minPitch: -0.34,
    maxPitch: 0.98,
    lookHeightOffset: 0.94,
    shoulderOffset: 0.18,
  },
  firstPerson: {
    eyeHeight: 1.56,
    minPitch: -1.24,
    maxPitch: 1.38,
  },
  aerial: {
    defaultAltitude: 7.2,
    minAltitude: 1.5,
    maxAltitude: 62.0,
    defaultPitch: -0.055,
    minPitch: -0.78,
    maxPitch: 0.92,
  },
} as const;

export const MOVEMENT_CONFIG = {
  walkSpeedMps: 2.45,
  runSpeedMps: 5.85,
  jumpVelocityMps: 6.2,
  gravityMps2: 16.5,
  jumpBufferSec: 0.16,
  aerialBaseSpeedMps: 16.0,
  aerialSprintMultiplier: 2.6,
} as const;

export const PARTICLE_CONFIG = {
  windDriftSheets: { count: 1100, spanMeters: 168 },
  airSandGrains: { count: 6400, spanMeters: 32 },
  floatingDustMotes: { count: 2400, spanMeters: 34 },
  sandSlideCascades: { count: 3200, spanMeters: 42 },
} as const;

export const TRACK_CONFIG = {
  worldSpanMeters: 16.0,
  resolution: 1024,
  reliefMeters: 0.14,
  chunkSize: 32,
  chunkGrid: 32,
} as const;

export const TEXTURE_CHANNEL_LAYOUT = {
  primaryRippleMap: {
    size: 1024,
    colorSpace: 'linear (NoColorSpace)',
    R: 'tangent-space normal X (packed 0..1 -> -1..1)',
    G: 'tangent-space normal Z (packed 0..1 -> -1..1)',
    B: 'height (0..1)',
    A: 'crest micro-mask (0..1)',
  },
  secondaryRippleMap: {
    size: 1024,
    colorSpace: 'linear (NoColorSpace)',
    R: 'tangent-space normal X (packed 0..1 -> -1..1)',
    G: 'tangent-space normal Z (packed 0..1 -> -1..1)',
    B: 'height (0..1)',
    A: 'trough mineral streak mask (0..1)',
  },
  grainDetailMap: {
    size: 1024,
    colorSpace: 'linear (NoColorSpace)',
    R: 'tangent-space normal X (packed 0..1 -> -1..1)',
    G: 'tangent-space normal Z (packed 0..1 -> -1..1)',
    B: 'grain height (0..1)',
    A: 'quartz sparkle facet weight (0..1)',
  },
  sandColorMap: {
    size: 1024,
    colorSpace: 'sRGB',
    RGB: 'micro grain mineral albedo modulation',
    A: '255',
  },
  trackMap: {
    size: 1024,
    colorSpace: 'linear (NoColorSpace), flipY=false',
    R: 'signed sand height (128 = neutral flat, <128 = cavity, >128 = berm)',
    G: 'disturbance / ripple erasure mask (0..255)',
    B: 'compaction & cavity AO weight (0..255)',
    A: 'fresh sheared ridge sharpness (0..255)',
  },
  trackMask: {
    size: 32,
    colorSpace: 'linear (R8, NearestFilter)',
    R: 'conservative 1-chunk dilated occupancy mask for GPU early-out',
  },
} as const;
