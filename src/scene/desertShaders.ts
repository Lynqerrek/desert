/**
 * Barrel re-export for Dusk Dunes GLSL ES 3.00 shaders.
 *
 * The monolithic 2,713-line shader file has been decomposed into focused,
 * s&box-documented modules under `./shaders/`:
 * - `./shaders/common.ts`          — Tone mapping, dither, sky noise & GLSL->Slang notes
 * - `./shaders/atmosphere.ts`      — Analytic sky gradient, horizon bands, Mie, sun/moon glow
 * - `./shaders/clouds.ts`          — Raymarched curved-Earth volumetric cumulus clouds
 * - `./shaders/nightSky.ts`        — Cubemap stars, Milky Way, airglow, zodiacal, ringed Moon
 * - `./shaders/skyShader.ts`       — Composed sky dome vertex & fragment shaders
 * - `./shaders/terrainShader.ts`   — 7-level clipmap terrain vertex & PBR fragment shaders
 * - `./shaders/particleShaders.ts` — Wind drift, sand grains, dust motes, sand-slide cascades
 */

export { SKY_VERTEX_SHADER, SKY_FRAGMENT_SHADER } from './shaders/skyShader';
export { TERRAIN_VERTEX_SHADER, TERRAIN_FRAGMENT_SHADER } from './shaders/terrainShader';
export {
  WIND_DRIFT_VERTEX_SHADER,
  WIND_DRIFT_FRAGMENT_SHADER,
  SAND_GRAIN_VERTEX_SHADER,
  SAND_GRAIN_FRAGMENT_SHADER,
  DUST_MOTE_VERTEX_SHADER,
  DUST_MOTE_FRAGMENT_SHADER,
  SAND_SLIDE_VERTEX_SHADER,
  SAND_SLIDE_FRAGMENT_SHADER,
} from './shaders/particleShaders';
