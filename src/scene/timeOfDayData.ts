/**
 * Pure JSON-serializable 24-hour lighting & atmosphere keyframes for Dusk Dunes.
 *
 * ZERO Three.js imports — safe for direct consumption by C# / s&box exporters and tools.
 *
 * Color Space Convention (CRITICAL for 1:1 s&box porting):
 * - All `[r, g, b]` arrays are **LINEAR HDR** radiance/reflectance values used by custom shaders.
 * - All `0xRRGGBB` integers (`puff`, `effectGrain`, `keyColor`, `hemiSky`, `hemiGround`,
 *   `rimColor`, `bg`) are **sRGB hex** colors passed to Three.js lights/materials/background.
 */

import { DEFAULT_TIME_HOUR } from './desertConfig';

export type LinearRGB = readonly [number, number, number];

export interface TimeOfDayKeyframeData {
  // Sky dome & atmosphere (linear HDR)
  readonly zenith: LinearRGB;
  readonly upperSky: LinearRGB;
  readonly midSky: LinearRGB;
  readonly warmHorizon: LinearRGB;
  readonly antiHorizon: LinearRGB;
  readonly venus: LinearRGB;
  readonly solarHorizon: LinearRGB;
  readonly earthShadow: LinearRGB;
  readonly mieWide: LinearRGB;
  readonly mieTight: LinearRGB;
  readonly apronAnti: LinearRGB;
  readonly apronSun: LinearRGB;
  readonly sunDiscLow: LinearRGB;
  readonly sunDiscHigh: LinearRGB;
  readonly corona: LinearRGB;
  readonly cloudCool: LinearRGB;
  readonly cloudWarm: LinearRGB;
  readonly cloudEdge: LinearRGB;
  readonly cloudOpacity: number;
  readonly fogGlaze: LinearRGB;
  readonly fogDensityScale: number;

  // Terrain PBR lighting (linear HDR)
  readonly directLight: LinearRGB;
  readonly skyFillZenith: LinearRGB;
  readonly skyFillHorizon: LinearRGB;
  readonly sandBounce: LinearRGB;
  readonly rimScatter: LinearRGB;
  readonly glint: LinearRGB;

  // Particles (linear HDR triples; puff & effectGrain are sRGB hex)
  readonly coolDust: LinearRGB;
  readonly warmDust: LinearRGB;
  readonly shadowGrain: LinearRGB;
  readonly litGrain: LinearRGB;
  readonly grainGlint: LinearRGB;
  readonly coolMote: LinearRGB;
  readonly warmMote: LinearRGB;
  readonly shadowSlide: LinearRGB;
  readonly warmSlide: LinearRGB;
  readonly slideGlint: LinearRGB;
  readonly puff: number;
  readonly effectGrain: number;

  // Character analytic shadow (linear RGB tint + alpha opacity)
  readonly shadowTint: LinearRGB;
  readonly shadowOpacity: number;

  // Three.js / engine scene lighting rig (sRGB hex integers + scalar intensities)
  readonly keyColor: number;
  readonly keyIntensity: number;
  readonly hemiSky: number;
  readonly hemiGround: number;
  readonly hemiIntensity: number;
  readonly rimColor: number;
  readonly rimIntensity: number;
  readonly envIntensity: number;
  readonly bg: number;
  readonly exposure: number;

  // Normalized atmosphere phase weights
  readonly nightAmount: number;
  readonly moonAmount: number;
  readonly duskWarmth: number;
}

export interface TimeOfDayStop {
  readonly hour: number;
  readonly name: TimeOfDayPresetName;
  readonly data: TimeOfDayKeyframeData;
}

export type TimeOfDayPresetName =
  | 'NIGHT'
  | 'BLUE_HOUR'
  | 'DAWN'
  | 'MORNING'
  | 'NOON'
  | 'AFTERNOON'
  | 'GOLDEN'
  | 'DUSK';

export const DUSK_DATA: TimeOfDayKeyframeData = {
  zenith: [0.007, 0.011, 0.036],
  upperSky: [0.024, 0.021, 0.068],
  midSky: [0.118, 0.058, 0.112],
  warmHorizon: [0.43, 0.148, 0.105],
  antiHorizon: [0.145, 0.098, 0.148],
  venus: [0.32, 0.155, 0.188],
  solarHorizon: [0.96, 0.35, 0.105],
  earthShadow: [0.048, 0.045, 0.082],
  mieWide: [1.0, 0.42, 0.14],
  mieTight: [1.58, 0.78, 0.29],
  apronAnti: [0.115, 0.078, 0.118],
  apronSun: [1.06, 0.47, 0.175],
  sunDiscLow: [1.68, 0.58, 0.18],
  sunDiscHigh: [2.9, 1.68, 0.8],
  corona: [1.22, 0.49, 0.18],
  cloudCool: [0.115, 0.072, 0.118],
  cloudWarm: [1.18, 0.46, 0.24],
  cloudEdge: [1.75, 0.85, 0.42],
  cloudOpacity: 0.36,
  fogGlaze: [0.42, 0.16, 0.06],
  fogDensityScale: 1.0,

  directLight: [2.65, 1.12, 0.44],
  skyFillZenith: [0.098, 0.098, 0.202],
  skyFillHorizon: [0.245, 0.142, 0.188],
  sandBounce: [0.145, 0.075, 0.06],
  rimScatter: [1.28, 0.49, 0.21],
  glint: [2.5, 1.4, 0.75],

  coolDust: [0.42, 0.29, 0.3],
  warmDust: [0.86, 0.54, 0.31],
  shadowGrain: [0.76, 0.56, 0.36],
  litGrain: [0.98, 0.8, 0.54],
  grainGlint: [1.0, 0.91, 0.74],
  coolMote: [0.78, 0.58, 0.42],
  warmMote: [0.97, 0.79, 0.56],
  shadowSlide: [0.74, 0.54, 0.36],
  warmSlide: [0.96, 0.76, 0.48],
  slideGlint: [1.0, 0.9, 0.72],
  puff: 0xe6b58b,
  effectGrain: 0xd1915f,

  shadowTint: [0.045, 0.032, 0.068],
  shadowOpacity: 0.56,

  keyColor: 0xff8440,
  keyIntensity: 2.35,
  hemiSky: 0x63619c,
  hemiGround: 0x7c482e,
  hemiIntensity: 0.82,
  rimColor: 0x9e5d6b,
  rimIntensity: 0.48,
  envIntensity: 0.24,
  bg: 0x1f1928,
  exposure: 1.05,
  nightAmount: 0.0,
  moonAmount: 0.0,
  duskWarmth: 1.0,
};

export const NIGHT_DATA: TimeOfDayKeyframeData = {
  zenith: [0.001, 0.0028, 0.018],
  upperSky: [0.0025, 0.007, 0.042],
  midSky: [0.008, 0.02, 0.078],
  warmHorizon: [0.026, 0.036, 0.115],
  antiHorizon: [0.012, 0.022, 0.072],
  venus: [0.018, 0.016, 0.058],
  solarHorizon: [0.038, 0.046, 0.135],
  earthShadow: [0.004, 0.008, 0.028],
  mieWide: [0.045, 0.072, 0.165],
  mieTight: [0.068, 0.105, 0.22],
  apronAnti: [0.009, 0.015, 0.046],
  apronSun: [0.022, 0.034, 0.095],
  sunDiscLow: [0.0, 0.0, 0.0],
  sunDiscHigh: [0.0, 0.0, 0.0],
  corona: [0.0, 0.0, 0.0],
  cloudCool: [0.007, 0.014, 0.038],
  cloudWarm: [0.052, 0.082, 0.165],
  cloudEdge: [0.14, 0.21, 0.36],
  cloudOpacity: 0.11,
  fogGlaze: [0.016, 0.03, 0.09],
  fogDensityScale: 0.76,

  directLight: [0.34, 0.48, 0.96],
  skyFillZenith: [0.009, 0.018, 0.068],
  skyFillHorizon: [0.014, 0.024, 0.064],
  sandBounce: [0.004, 0.006, 0.018],
  rimScatter: [0.22, 0.36, 0.82],
  glint: [1.35, 1.55, 2.15],

  coolDust: [0.042, 0.065, 0.135],
  warmDust: [0.125, 0.185, 0.32],
  shadowGrain: [0.09, 0.14, 0.26],
  litGrain: [0.32, 0.45, 0.68],
  grainGlint: [0.82, 0.91, 1.0],
  coolMote: [0.12, 0.18, 0.34],
  warmMote: [0.36, 0.49, 0.74],
  shadowSlide: [0.09, 0.13, 0.24],
  warmSlide: [0.28, 0.38, 0.58],
  slideGlint: [0.82, 0.92, 1.0],
  puff: 0x3f5888,
  effectGrain: 0x3a507c,

  shadowTint: [0.003, 0.006, 0.028],
  shadowOpacity: 0.72,

  keyColor: 0x9ec0ff,
  keyIntensity: 0.72,
  hemiSky: 0x162458,
  hemiGround: 0x0a0e1f,
  hemiIntensity: 0.28,
  rimColor: 0x5c84e0,
  rimIntensity: 0.48,
  envIntensity: 0.05,
  bg: 0x030616,
  exposure: 1.0,
  nightAmount: 1.0,
  moonAmount: 1.0,
  duskWarmth: 0.0,
};

export const BLUE_HOUR_DATA: TimeOfDayKeyframeData = {
  zenith: [0.042, 0.018, 0.145],
  upperSky: [0.095, 0.036, 0.245],
  midSky: [0.225, 0.078, 0.315],
  warmHorizon: [0.44, 0.165, 0.38],
  antiHorizon: [0.26, 0.125, 0.35],
  venus: [0.48, 0.19, 0.42],
  solarHorizon: [0.58, 0.22, 0.34],
  earthShadow: [0.105, 0.048, 0.195],
  mieWide: [0.52, 0.22, 0.44],
  mieTight: [0.72, 0.32, 0.48],
  apronAnti: [0.22, 0.115, 0.31],
  apronSun: [0.52, 0.22, 0.38],
  sunDiscLow: [0.85, 0.36, 0.42],
  sunDiscHigh: [1.3, 0.68, 0.62],
  corona: [0.62, 0.28, 0.46],
  cloudCool: [0.088, 0.048, 0.165],
  cloudWarm: [0.48, 0.22, 0.42],
  cloudEdge: [0.76, 0.42, 0.62],
  cloudOpacity: 0.26,
  fogGlaze: [0.32, 0.155, 0.32],
  fogDensityScale: 1.08,

  directLight: [0.56, 0.38, 0.86],
  skyFillZenith: [0.095, 0.068, 0.26],
  skyFillHorizon: [0.2, 0.115, 0.28],
  sandBounce: [0.085, 0.048, 0.105],
  rimScatter: [0.66, 0.28, 0.62],
  glint: [1.32, 0.96, 1.48],

  coolDust: [0.28, 0.18, 0.38],
  warmDust: [0.54, 0.3, 0.52],
  shadowGrain: [0.34, 0.24, 0.44],
  litGrain: [0.64, 0.46, 0.7],
  grainGlint: [0.96, 0.86, 1.0],
  coolMote: [0.4, 0.3, 0.56],
  warmMote: [0.72, 0.52, 0.78],
  shadowSlide: [0.32, 0.22, 0.42],
  warmSlide: [0.58, 0.4, 0.64],
  slideGlint: [0.94, 0.84, 1.0],
  puff: 0x9b7eb4,
  effectGrain: 0x8b6ca2,

  shadowTint: [0.032, 0.016, 0.098],
  shadowOpacity: 0.44,

  keyColor: 0xc29ef0,
  keyIntensity: 0.94,
  hemiSky: 0x7658b6,
  hemiGround: 0x482a54,
  hemiIntensity: 0.68,
  rimColor: 0xc074b4,
  rimIntensity: 0.5,
  envIntensity: 0.17,
  bg: 0x221036,
  exposure: 1.04,
  nightAmount: 0.48,
  moonAmount: 0.62,
  duskWarmth: 0.34,
};

export const DAWN_DATA: TimeOfDayKeyframeData = {
  zenith: [0.022, 0.062, 0.215],
  upperSky: [0.065, 0.135, 0.325],
  midSky: [0.24, 0.22, 0.34],
  warmHorizon: [0.84, 0.46, 0.34],
  antiHorizon: [0.26, 0.26, 0.42],
  venus: [0.62, 0.36, 0.44],
  solarHorizon: [1.35, 0.72, 0.36],
  earthShadow: [0.078, 0.102, 0.205],
  mieWide: [1.28, 0.76, 0.42],
  mieTight: [2.05, 1.32, 0.72],
  apronAnti: [0.22, 0.21, 0.33],
  apronSun: [1.34, 0.78, 0.42],
  sunDiscLow: [2.15, 1.08, 0.48],
  sunDiscHigh: [3.4, 2.48, 1.52],
  corona: [1.58, 0.94, 0.48],
  cloudCool: [0.24, 0.24, 0.36],
  cloudWarm: [1.48, 0.88, 0.62],
  cloudEdge: [2.15, 1.48, 1.02],
  cloudOpacity: 0.32,
  fogGlaze: [0.56, 0.32, 0.18],
  fogDensityScale: 1.0,

  directLight: [3.05, 1.88, 1.12],
  skyFillZenith: [0.16, 0.22, 0.44],
  skyFillHorizon: [0.32, 0.25, 0.34],
  sandBounce: [0.16, 0.1, 0.08],
  rimScatter: [1.52, 0.88, 0.48],
  glint: [2.95, 2.15, 1.4],

  coolDust: [0.54, 0.46, 0.52],
  warmDust: [0.98, 0.74, 0.54],
  shadowGrain: [0.76, 0.64, 0.54],
  litGrain: [1.0, 0.88, 0.72],
  grainGlint: [1.0, 0.96, 0.86],
  coolMote: [0.8, 0.72, 0.66],
  warmMote: [1.0, 0.88, 0.72],
  shadowSlide: [0.72, 0.62, 0.52],
  warmSlide: [0.98, 0.84, 0.66],
  slideGlint: [1.0, 0.95, 0.84],
  puff: 0xf1ceb3,
  effectGrain: 0xdfa982,

  shadowTint: [0.055, 0.062, 0.145],
  shadowOpacity: 0.56,

  keyColor: 0xffc092,
  keyIntensity: 2.48,
  hemiSky: 0x7e96d4,
  hemiGround: 0x805a48,
  hemiIntensity: 0.86,
  rimColor: 0xc292b0,
  rimIntensity: 0.46,
  envIntensity: 0.26,
  bg: 0x3b3d64,
  exposure: 1.0,
  nightAmount: 0.06,
  moonAmount: 1.0,
  duskWarmth: 0.82,
};

export const MORNING_DATA: TimeOfDayKeyframeData = {
  zenith: [0.028, 0.14, 0.56],
  upperSky: [0.075, 0.255, 0.72],
  midSky: [0.21, 0.42, 0.78],
  warmHorizon: [0.64, 0.59, 0.54],
  antiHorizon: [0.4, 0.54, 0.74],
  venus: [0.52, 0.52, 0.62],
  solarHorizon: [0.96, 0.78, 0.54],
  earthShadow: [0.3, 0.4, 0.58],
  mieWide: [0.7, 0.62, 0.46],
  mieTight: [1.32, 1.16, 0.86],
  apronAnti: [0.46, 0.53, 0.64],
  apronSun: [0.88, 0.74, 0.54],
  sunDiscLow: [2.25, 1.84, 1.24],
  sunDiscHigh: [3.45, 3.05, 2.38],
  corona: [1.14, 0.98, 0.74],
  cloudCool: [0.48, 0.59, 0.76],
  cloudWarm: [1.06, 0.96, 0.84],
  cloudEdge: [1.48, 1.38, 1.18],
  cloudOpacity: 0.24,
  fogGlaze: [0.34, 0.27, 0.18],
  fogDensityScale: 0.78,

  directLight: [2.62, 2.15, 1.56],
  skyFillZenith: [0.14, 0.27, 0.56],
  skyFillHorizon: [0.26, 0.28, 0.36],
  sandBounce: [0.15, 0.105, 0.068],
  rimScatter: [1.02, 0.82, 0.52],
  glint: [2.6, 2.3, 1.86],

  coolDust: [0.6, 0.56, 0.5],
  warmDust: [0.9, 0.82, 0.68],
  shadowGrain: [0.72, 0.62, 0.48],
  litGrain: [0.94, 0.86, 0.72],
  grainGlint: [1.0, 0.97, 0.9],
  coolMote: [0.76, 0.7, 0.62],
  warmMote: [0.94, 0.88, 0.74],
  shadowSlide: [0.7, 0.6, 0.46],
  warmSlide: [0.9, 0.82, 0.66],
  slideGlint: [1.0, 0.96, 0.88],
  puff: 0xe6cda8,
  effectGrain: 0xd0a67e,

  shadowTint: [0.036, 0.058, 0.152],
  shadowOpacity: 0.58,

  keyColor: 0xffdfba,
  keyIntensity: 2.32,
  hemiSky: 0x7aa8e4,
  hemiGround: 0x90643d,
  hemiIntensity: 0.8,
  rimColor: 0xb4ccf0,
  rimIntensity: 0.34,
  envIntensity: 0.26,
  bg: 0x678cb8,
  exposure: 0.8,
  nightAmount: 0.0,
  moonAmount: 0.0,
  duskWarmth: 0.18,
};

export const NOON_DATA: TimeOfDayKeyframeData = {
  zenith: [0.02, 0.118, 0.52],
  upperSky: [0.055, 0.228, 0.68],
  midSky: [0.165, 0.375, 0.74],
  warmHorizon: [0.54, 0.55, 0.58],
  antiHorizon: [0.43, 0.53, 0.66],
  venus: [0.48, 0.54, 0.64],
  solarHorizon: [0.7, 0.66, 0.58],
  earthShadow: [0.36, 0.45, 0.58],
  mieWide: [0.36, 0.34, 0.3],
  mieTight: [0.88, 0.85, 0.74],
  apronAnti: [0.46, 0.52, 0.6],
  apronSun: [0.64, 0.61, 0.54],
  sunDiscLow: [2.4, 2.25, 1.88],
  sunDiscHigh: [3.65, 3.45, 2.98],
  corona: [0.88, 0.84, 0.74],
  cloudCool: [0.48, 0.58, 0.74],
  cloudWarm: [0.94, 0.92, 0.88],
  cloudEdge: [1.26, 1.24, 1.18],
  cloudOpacity: 0.18,
  fogGlaze: [0.19, 0.165, 0.125],
  fogDensityScale: 0.66,

  directLight: [2.15, 1.82, 1.38],
  skyFillZenith: [0.1, 0.21, 0.46],
  skyFillHorizon: [0.19, 0.22, 0.3],
  sandBounce: [0.11, 0.075, 0.048],
  rimScatter: [0.68, 0.56, 0.4],
  glint: [2.5, 2.3, 1.98],

  coolDust: [0.62, 0.58, 0.52],
  warmDust: [0.88, 0.82, 0.7],
  shadowGrain: [0.72, 0.62, 0.5],
  litGrain: [0.92, 0.85, 0.72],
  grainGlint: [0.98, 0.96, 0.9],
  coolMote: [0.72, 0.67, 0.58],
  warmMote: [0.9, 0.85, 0.74],
  shadowSlide: [0.7, 0.6, 0.48],
  warmSlide: [0.88, 0.81, 0.68],
  slideGlint: [0.98, 0.95, 0.88],
  puff: 0xe0c8a4,
  effectGrain: 0xcc9e74,

  shadowTint: [0.025, 0.042, 0.12],
  shadowOpacity: 0.62,

  keyColor: 0xffeacc,
  keyIntensity: 2.25,
  hemiSky: 0x76a8e8,
  hemiGround: 0x8e6238,
  hemiIntensity: 0.74,
  rimColor: 0xb6ccf0,
  rimIntensity: 0.3,
  envIntensity: 0.22,
  bg: 0x5c84b2,
  exposure: 0.62,
  nightAmount: 0.0,
  moonAmount: 0.0,
  duskWarmth: 0.0,
};

export const AFTERNOON_DATA: TimeOfDayKeyframeData = {
  zenith: [0.03, 0.125, 0.48],
  upperSky: [0.08, 0.235, 0.64],
  midSky: [0.235, 0.39, 0.7],
  warmHorizon: [0.7, 0.55, 0.39],
  antiHorizon: [0.36, 0.45, 0.64],
  venus: [0.54, 0.46, 0.54],
  solarHorizon: [1.12, 0.74, 0.39],
  earthShadow: [0.25, 0.31, 0.46],
  mieWide: [0.88, 0.64, 0.35],
  mieTight: [1.56, 1.18, 0.68],
  apronAnti: [0.39, 0.41, 0.52],
  apronSun: [1.06, 0.72, 0.38],
  sunDiscLow: [2.15, 1.48, 0.8],
  sunDiscHigh: [3.4, 2.75, 1.85],
  corona: [1.22, 0.9, 0.54],
  cloudCool: [0.42, 0.5, 0.66],
  cloudWarm: [1.2, 0.92, 0.66],
  cloudEdge: [1.72, 1.38, 0.98],
  cloudOpacity: 0.24,
  fogGlaze: [0.4, 0.27, 0.15],
  fogDensityScale: 0.8,

  directLight: [2.72, 2.02, 1.28],
  skyFillZenith: [0.14, 0.25, 0.52],
  skyFillHorizon: [0.28, 0.26, 0.34],
  sandBounce: [0.17, 0.115, 0.075],
  rimScatter: [1.18, 0.8, 0.44],
  glint: [2.72, 2.24, 1.56],

  coolDust: [0.6, 0.5, 0.46],
  warmDust: [0.92, 0.76, 0.56],
  shadowGrain: [0.74, 0.6, 0.44],
  litGrain: [0.94, 0.85, 0.68],
  grainGlint: [1.0, 0.95, 0.84],
  coolMote: [0.78, 0.69, 0.58],
  warmMote: [0.94, 0.85, 0.68],
  shadowSlide: [0.72, 0.58, 0.42],
  warmSlide: [0.92, 0.8, 0.6],
  slideGlint: [1.0, 0.94, 0.82],
  puff: 0xe8c8a2,
  effectGrain: 0xd09e70,

  shadowTint: [0.04, 0.052, 0.132],
  shadowOpacity: 0.58,

  keyColor: 0xffd092,
  keyIntensity: 2.38,
  hemiSky: 0x749cda,
  hemiGround: 0x90623e,
  hemiIntensity: 0.82,
  rimColor: 0xbcb2de,
  rimIntensity: 0.38,
  envIntensity: 0.26,
  bg: 0x566f98,
  exposure: 0.82,
  nightAmount: 0.0,
  moonAmount: 0.0,
  duskWarmth: 0.42,
};

export const GOLDEN_DATA: TimeOfDayKeyframeData = {
  zenith: [0.022, 0.072, 0.34],
  upperSky: [0.075, 0.172, 0.48],
  midSky: [0.32, 0.255, 0.335],
  warmHorizon: [0.92, 0.46, 0.22],
  antiHorizon: [0.28, 0.28, 0.48],
  venus: [0.58, 0.33, 0.4],
  solarHorizon: [1.56, 0.74, 0.22],
  earthShadow: [0.15, 0.16, 0.3],
  mieWide: [1.46, 0.8, 0.28],
  mieTight: [2.42, 1.48, 0.62],
  apronAnti: [0.28, 0.25, 0.38],
  apronSun: [1.52, 0.78, 0.28],
  sunDiscLow: [2.35, 1.12, 0.36],
  sunDiscHigh: [3.65, 2.55, 1.32],
  corona: [1.68, 0.94, 0.36],
  cloudCool: [0.28, 0.26, 0.4],
  cloudWarm: [1.65, 0.92, 0.44],
  cloudEdge: [2.35, 1.52, 0.82],
  cloudOpacity: 0.34,
  fogGlaze: [0.64, 0.32, 0.11],
  fogDensityScale: 0.94,

  directLight: [3.28, 1.78, 0.74],
  skyFillZenith: [0.14, 0.2, 0.44],
  skyFillHorizon: [0.32, 0.22, 0.3],
  sandBounce: [0.2, 0.12, 0.07],
  rimScatter: [1.72, 0.88, 0.34],
  glint: [3.18, 2.18, 1.18],

  coolDust: [0.6, 0.46, 0.44],
  warmDust: [1.0, 0.72, 0.42],
  shadowGrain: [0.8, 0.62, 0.44],
  litGrain: [1.0, 0.86, 0.62],
  grainGlint: [1.0, 0.93, 0.78],
  coolMote: [0.82, 0.68, 0.54],
  warmMote: [1.0, 0.84, 0.6],
  shadowSlide: [0.76, 0.6, 0.42],
  warmSlide: [0.98, 0.8, 0.54],
  slideGlint: [1.0, 0.92, 0.74],
  puff: 0xf2c595,
  effectGrain: 0xdca06a,

  shadowTint: [0.045, 0.042, 0.115],
  shadowOpacity: 0.58,

  keyColor: 0xffa855,
  keyIntensity: 2.65,
  hemiSky: 0x6f84c8,
  hemiGround: 0x945c38,
  hemiIntensity: 0.86,
  rimColor: 0xc2869a,
  rimIntensity: 0.46,
  envIntensity: 0.28,
  bg: 0x3b385c,
  exposure: 0.96,
  nightAmount: 0.0,
  moonAmount: 0.0,
  duskWarmth: 0.76,
};

export const TIME_OF_DAY_PRESETS: Record<TimeOfDayPresetName, TimeOfDayKeyframeData> = {
  NIGHT: NIGHT_DATA,
  BLUE_HOUR: BLUE_HOUR_DATA,
  DAWN: DAWN_DATA,
  MORNING: MORNING_DATA,
  NOON: NOON_DATA,
  AFTERNOON: AFTERNOON_DATA,
  GOLDEN: GOLDEN_DATA,
  DUSK: DUSK_DATA,
};

/** Keyframes wrap cleanly from 00:00 -> 24:00 (24.0 === 0.0). */
export const TIME_OF_DAY_STOPS: readonly TimeOfDayStop[] = [
  { hour: 0.0, name: 'NIGHT', data: NIGHT_DATA },
  { hour: 4.8, name: 'NIGHT', data: NIGHT_DATA },
  { hour: 6.0, name: 'BLUE_HOUR', data: BLUE_HOUR_DATA },
  { hour: 7.0, name: 'DAWN', data: DAWN_DATA },
  { hour: 9.2, name: 'MORNING', data: MORNING_DATA },
  { hour: 13.0, name: 'NOON', data: NOON_DATA },
  { hour: 15.6, name: 'AFTERNOON', data: AFTERNOON_DATA },
  { hour: 17.5, name: 'GOLDEN', data: GOLDEN_DATA },
  { hour: DEFAULT_TIME_HOUR, name: 'DUSK', data: DUSK_DATA },
  { hour: 19.75, name: 'BLUE_HOUR', data: BLUE_HOUR_DATA },
  { hour: 21.0, name: 'NIGHT', data: NIGHT_DATA },
  { hour: 24.0, name: 'NIGHT', data: NIGHT_DATA },
];
