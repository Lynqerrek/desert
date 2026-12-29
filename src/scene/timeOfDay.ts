import * as THREE from 'three';
import { CELESTIAL_BASIS, DEFAULT_TIME_HOUR } from './desertConfig';
import { TIME_OF_DAY_STOPS } from './timeOfDayData';

export { DEFAULT_TIME_HOUR };
export type { TimeOfDayKeyframeData, TimeOfDayPresetName, TimeOfDayStop } from './timeOfDayData';
export { TIME_OF_DAY_PRESETS, TIME_OF_DAY_STOPS } from './timeOfDayData';

const BASE_SUN_X = CELESTIAL_BASIS.e1.x;
const BASE_SUN_Y = CELESTIAL_BASIS.e1.y;
const BASE_SUN_Z = CELESTIAL_BASIS.e1.z;

const CELESTIAL_E1_X = CELESTIAL_BASIS.e1.x;
const CELESTIAL_E1_Y = CELESTIAL_BASIS.e1.y;
const CELESTIAL_E1_Z = CELESTIAL_BASIS.e1.z;

const CELESTIAL_E2_X = CELESTIAL_BASIS.e2.x;
const CELESTIAL_E2_Y = CELESTIAL_BASIS.e2.y;
const CELESTIAL_E2_Z = CELESTIAL_BASIS.e2.z;

export interface TimeOfDayState {
  hour: number;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  lightDir: THREE.Vector3;
  skyMix: number; // 0 = day/noon, 1 = full twilight/night mood helper
  nightAmount: number;
  moonAmount: number;
  duskWarmth: number;

  // Sky dome & atmosphere (linear HDR)
  zenithCol: THREE.Color;
  upperSkyCol: THREE.Color;
  midSkyCol: THREE.Color;
  warmHorizonCol: THREE.Color;
  antiHorizonCol: THREE.Color;
  venusCol: THREE.Color;
  solarHorizonCol: THREE.Color;
  earthShadowCol: THREE.Color;
  mieWideCol: THREE.Color;
  mieTightCol: THREE.Color;
  apronAntiCol: THREE.Color;
  apronSunCol: THREE.Color;
  sunDiscLowCol: THREE.Color;
  sunDiscHighCol: THREE.Color;
  coronaCol: THREE.Color;
  cloudCoolCol: THREE.Color;
  cloudWarmCol: THREE.Color;
  cloudEdgeCol: THREE.Color;
  cloudOpacity: number;
  fogGlazeCol: THREE.Color;
  fogDensityScale: number;

  // Terrain PBR lighting (linear HDR)
  directLightCol: THREE.Color;
  skyFillZenith: THREE.Color;
  skyFillHorizon: THREE.Color;
  sandBounceCol: THREE.Color;
  rimScatterCol: THREE.Color;
  glintCol: THREE.Color;

  // Particles
  coolDustCol: THREE.Color;
  warmDustCol: THREE.Color;
  shadowGrainCol: THREE.Color;
  litGrainCol: THREE.Color;
  grainGlintCol: THREE.Color;
  coolMoteCol: THREE.Color;
  warmMoteCol: THREE.Color;
  shadowSlideCol: THREE.Color;
  warmSlideCol: THREE.Color;
  slideGlintCol: THREE.Color;
  puffCol: THREE.Color;
  effectGrainCol: THREE.Color;

  // Character analytic shadow
  shadowTint: THREE.Color;
  shadowOpacity: number;

  // Three.js character lighting rig
  keyColor: THREE.Color;
  keyIntensity: number;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  rimColor: THREE.Color;
  rimIntensity: number;
  envIntensity: number;
  bgColor: THREE.Color;
  exposure: number;
}

const _tmpColorA = new THREE.Color();
const _tmpColorB = new THREE.Color();

function smoothT(t: number): number {
  return t * t * (3 - 2 * t);
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRGB(
  out: THREE.Color,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): void {
  out.setRGB(
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t
  );
}

function lerpHex(out: THREE.Color, aHex: number, bHex: number, t: number): void {
  _tmpColorA.setHex(aHex);
  _tmpColorB.setHex(bHex);
  out.copy(_tmpColorA).lerp(_tmpColorB, t);
}

export function createTimeOfDayState(): TimeOfDayState {
  const s: TimeOfDayState = {
    hour: DEFAULT_TIME_HOUR,
    sunDir: new THREE.Vector3(BASE_SUN_X, BASE_SUN_Y, BASE_SUN_Z),
    moonDir: new THREE.Vector3(-BASE_SUN_X, -BASE_SUN_Y, -BASE_SUN_Z),
    lightDir: new THREE.Vector3(BASE_SUN_X, BASE_SUN_Y, BASE_SUN_Z),
    skyMix: 1.0,
    nightAmount: 0.0,
    moonAmount: 0.0,
    duskWarmth: 1.0,

    zenithCol: new THREE.Color(),
    upperSkyCol: new THREE.Color(),
    midSkyCol: new THREE.Color(),
    warmHorizonCol: new THREE.Color(),
    antiHorizonCol: new THREE.Color(),
    venusCol: new THREE.Color(),
    solarHorizonCol: new THREE.Color(),
    earthShadowCol: new THREE.Color(),
    mieWideCol: new THREE.Color(),
    mieTightCol: new THREE.Color(),
    apronAntiCol: new THREE.Color(),
    apronSunCol: new THREE.Color(),
    sunDiscLowCol: new THREE.Color(),
    sunDiscHighCol: new THREE.Color(),
    coronaCol: new THREE.Color(),
    cloudCoolCol: new THREE.Color(),
    cloudWarmCol: new THREE.Color(),
    cloudEdgeCol: new THREE.Color(),
    cloudOpacity: 0.36,
    fogGlazeCol: new THREE.Color(),
    fogDensityScale: 1.0,

    directLightCol: new THREE.Color(),
    skyFillZenith: new THREE.Color(),
    skyFillHorizon: new THREE.Color(),
    sandBounceCol: new THREE.Color(),
    rimScatterCol: new THREE.Color(),
    glintCol: new THREE.Color(),

    coolDustCol: new THREE.Color(),
    warmDustCol: new THREE.Color(),
    shadowGrainCol: new THREE.Color(),
    litGrainCol: new THREE.Color(),
    grainGlintCol: new THREE.Color(),
    coolMoteCol: new THREE.Color(),
    warmMoteCol: new THREE.Color(),
    shadowSlideCol: new THREE.Color(),
    warmSlideCol: new THREE.Color(),
    slideGlintCol: new THREE.Color(),
    puffCol: new THREE.Color(),
    effectGrainCol: new THREE.Color(),

    shadowTint: new THREE.Color(),
    shadowOpacity: 0.56,

    keyColor: new THREE.Color(),
    keyIntensity: 2.35,
    hemiSkyColor: new THREE.Color(),
    hemiGroundColor: new THREE.Color(),
    hemiIntensity: 0.82,
    rimColor: new THREE.Color(),
    rimIntensity: 0.48,
    envIntensity: 0.24,
    bgColor: new THREE.Color(),
    exposure: 1.05,
  };
  evaluateTimeOfDay(DEFAULT_TIME_HOUR, s);
  return s;
}

/**
 * Evaluates exact solar arc, moon arc, sky atmosphere, PBR terrain colors, particles,
 * and character lighting rig into `out` with zero heap allocations.
 */
export function evaluateTimeOfDay(rawHour: number, out: TimeOfDayState): void {
  const hour = ((rawHour % 24) + 24) % 24;
  out.hour = hour;

  // Pure rigid 360° rotation around the tilted celestial great circle passing through exact Dusk SUN_DIRECTION at 18:45
  if (Math.abs(hour - DEFAULT_TIME_HOUR) < 0.0005) {
    out.sunDir.set(BASE_SUN_X, BASE_SUN_Y, BASE_SUN_Z);
    out.moonDir.set(-BASE_SUN_X, -BASE_SUN_Y, -BASE_SUN_Z);
  } else {
    const theta = ((DEFAULT_TIME_HOUR - hour) / 24) * Math.PI * 2;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const sx = CELESTIAL_E1_X * cosT + CELESTIAL_E2_X * sinT;
    const sy = CELESTIAL_E1_Y * cosT + CELESTIAL_E2_Y * sinT;
    const sz = CELESTIAL_E1_Z * cosT + CELESTIAL_E2_Z * sinT;
    const sLen = Math.hypot(sx, sy, sz);
    const nx = sx / sLen;
    const ny = sy / sLen;
    const nz = sz / sLen;
    out.sunDir.set(nx, ny, nz);
    // Full moon orbits on the exact opposite point of the same 360° great circle
    out.moonDir.set(-nx, -ny, -nz);
  }

  // Interpolate curated visual stops
  let idxA = 0;
  let idxB = TIME_OF_DAY_STOPS.length - 1;
  for (let i = 0; i < TIME_OF_DAY_STOPS.length - 1; i++) {
    if (hour >= TIME_OF_DAY_STOPS[i].hour && hour <= TIME_OF_DAY_STOPS[i + 1].hour) {
      idxA = i;
      idxB = i + 1;
      break;
    }
  }
  const stopA = TIME_OF_DAY_STOPS[idxA];
  const stopB = TIME_OF_DAY_STOPS[idxB];
  const span = Math.max(0.0001, stopB.hour - stopA.hour);
  const t = smoothT(Math.max(0, Math.min(1, (hour - stopA.hour) / span)));
  const a = stopA.data;
  const b = stopB.data;

  out.nightAmount = lerpScalar(a.nightAmount, b.nightAmount, t);
  out.moonAmount = lerpScalar(a.moonAmount, b.moonAmount, t);
  out.duskWarmth = lerpScalar(a.duskWarmth, b.duskWarmth, t);
  out.skyMix = Math.min(1, out.nightAmount + out.duskWarmth * 0.65);

  // Active light direction: exact sunDir during day/dusk/dawn, seamlessly arching overhead to moonDir at night
  const mixW = out.nightAmount;
  const sx = out.sunDir.x;
  const sy = Math.max(0.07, out.sunDir.y);
  const sz = out.sunDir.z;
  const sLen = Math.hypot(sx, sy, sz);
  const mx = out.moonDir.x;
  const my = Math.max(0.24, out.moonDir.y);
  const mz = out.moonDir.z;
  const mLen = Math.hypot(mx, my, mz);
  const arch = Math.sin(mixW * Math.PI) * 0.68;
  out.lightDir
    .set(
      lerpScalar(sx / sLen, mx / mLen, mixW),
      lerpScalar(sy / sLen, my / mLen, mixW) + arch,
      lerpScalar(sz / sLen, mz / mLen, mixW)
    )
    .normalize();

  lerpRGB(out.zenithCol, a.zenith, b.zenith, t);
  lerpRGB(out.upperSkyCol, a.upperSky, b.upperSky, t);
  lerpRGB(out.midSkyCol, a.midSky, b.midSky, t);
  lerpRGB(out.warmHorizonCol, a.warmHorizon, b.warmHorizon, t);
  lerpRGB(out.antiHorizonCol, a.antiHorizon, b.antiHorizon, t);
  lerpRGB(out.venusCol, a.venus, b.venus, t);
  lerpRGB(out.solarHorizonCol, a.solarHorizon, b.solarHorizon, t);
  lerpRGB(out.earthShadowCol, a.earthShadow, b.earthShadow, t);
  lerpRGB(out.mieWideCol, a.mieWide, b.mieWide, t);
  lerpRGB(out.mieTightCol, a.mieTight, b.mieTight, t);
  lerpRGB(out.apronAntiCol, a.apronAnti, b.apronAnti, t);
  lerpRGB(out.apronSunCol, a.apronSun, b.apronSun, t);
  lerpRGB(out.sunDiscLowCol, a.sunDiscLow, b.sunDiscLow, t);
  lerpRGB(out.sunDiscHighCol, a.sunDiscHigh, b.sunDiscHigh, t);
  lerpRGB(out.coronaCol, a.corona, b.corona, t);
  lerpRGB(out.cloudCoolCol, a.cloudCool, b.cloudCool, t);
  lerpRGB(out.cloudWarmCol, a.cloudWarm, b.cloudWarm, t);
  lerpRGB(out.cloudEdgeCol, a.cloudEdge, b.cloudEdge, t);
  out.cloudOpacity = lerpScalar(a.cloudOpacity, b.cloudOpacity, t);
  lerpRGB(out.fogGlazeCol, a.fogGlaze, b.fogGlaze, t);
  out.fogDensityScale = lerpScalar(a.fogDensityScale, b.fogDensityScale, t);

  lerpRGB(out.directLightCol, a.directLight, b.directLight, t);
  lerpRGB(out.skyFillZenith, a.skyFillZenith, b.skyFillZenith, t);
  lerpRGB(out.skyFillHorizon, a.skyFillHorizon, b.skyFillHorizon, t);
  lerpRGB(out.sandBounceCol, a.sandBounce, b.sandBounce, t);
  lerpRGB(out.rimScatterCol, a.rimScatter, b.rimScatter, t);
  lerpRGB(out.glintCol, a.glint, b.glint, t);

  lerpRGB(out.coolDustCol, a.coolDust, b.coolDust, t);
  lerpRGB(out.warmDustCol, a.warmDust, b.warmDust, t);
  lerpRGB(out.shadowGrainCol, a.shadowGrain, b.shadowGrain, t);
  lerpRGB(out.litGrainCol, a.litGrain, b.litGrain, t);
  lerpRGB(out.grainGlintCol, a.grainGlint, b.grainGlint, t);
  lerpRGB(out.coolMoteCol, a.coolMote, b.coolMote, t);
  lerpRGB(out.warmMoteCol, a.warmMote, b.warmMote, t);
  lerpRGB(out.shadowSlideCol, a.shadowSlide, b.shadowSlide, t);
  lerpRGB(out.warmSlideCol, a.warmSlide, b.warmSlide, t);
  lerpRGB(out.slideGlintCol, a.slideGlint, b.slideGlint, t);
  lerpHex(out.puffCol, a.puff, b.puff, t);
  lerpHex(out.effectGrainCol, a.effectGrain, b.effectGrain, t);

  lerpRGB(out.shadowTint, a.shadowTint, b.shadowTint, t);
  out.shadowOpacity = lerpScalar(a.shadowOpacity, b.shadowOpacity, t);

  lerpHex(out.keyColor, a.keyColor, b.keyColor, t);
  out.keyIntensity = lerpScalar(a.keyIntensity, b.keyIntensity, t);
  lerpHex(out.hemiSkyColor, a.hemiSky, b.hemiSky, t);
  lerpHex(out.hemiGroundColor, a.hemiGround, b.hemiGround, t);
  out.hemiIntensity = lerpScalar(a.hemiIntensity, b.hemiIntensity, t);
  lerpHex(out.rimColor, a.rimColor, b.rimColor, t);
  out.rimIntensity = lerpScalar(a.rimIntensity, b.rimIntensity, t);
  out.envIntensity = lerpScalar(a.envIntensity, b.envIntensity, t);
  lerpHex(out.bgColor, a.bg, b.bg, t);
  out.exposure = lerpScalar(a.exposure, b.exposure, t);
}

export function formatHourLabel(rawHour: number): string {
  const hNorm = ((rawHour % 24) + 24) % 24;
  const totalMins = Math.round(hNorm * 60) % 1440;
  const hh = Math.floor(totalMins / 60);
  const mm = totalMins % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function getTimePeriodLabel(rawHour: number): string {
  const h = ((rawHour % 24) + 24) % 24;
  if (h < 5.5 || h >= 21.0) return 'Night';
  if (h < 6.5) return 'First Light';
  if (h < 8.0) return 'Dawn';
  if (h < 11.2) return 'Morning';
  if (h < 14.8) return 'Midday';
  if (h < 16.8) return 'Afternoon';
  if (h < 18.2) return 'Golden Hour';
  if (h < 19.35) return 'Dusk';
  return 'Blue Hour';
}
