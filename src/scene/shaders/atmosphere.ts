/**
 * Analytic sky & atmosphere shader block (`evalDuskSky`).
 *
 * Shared by:
 * - Sky dome (`SKY_FRAGMENT_SHADER`, `includeSunDisc = true`)
 * - Terrain aerial perspective fog & IBL sky reflection (`TERRAIN_FRAGMENT_SHADER`, `includeSunDisc = false`)
 *
 * All color uniforms are **LINEAR HDR** RGB values from `timeOfDayData.ts`.
 * `d` MUST be a unit-length direction vector in Three.js Y-up coordinates
 * (in s&box, convert `SboxToThreeDir(vDir)` before evaluating).
 *
 * Direct 1:1 Slang port lives in `/sbox/DesertAtmosphere.slang`.
 */

import { SKY_CONFIG } from '../desertConfig';
import { TONE_MAP_AND_DITHER_GLSL } from './common';

const A = SKY_CONFIG.atmosphere;

export const DUSK_ATMOSPHERE_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform float uNightAmount;
uniform float uMoonAmount;
uniform float uExposure;
uniform vec3 uZenithCol;
uniform vec3 uUpperSkyCol;
uniform vec3 uMidSkyCol;
uniform vec3 uWarmHorizonCol;
uniform vec3 uAntiHorizonCol;
uniform vec3 uVenusCol;
uniform vec3 uSolarHorizonCol;
uniform vec3 uEarthShadowCol;
uniform vec3 uMieWideCol;
uniform vec3 uMieTightCol;
uniform vec3 uApronAntiCol;
uniform vec3 uApronSunCol;
uniform vec3 uSunDiscLowCol;
uniform vec3 uSunDiscHighCol;
uniform vec3 uCoronaCol;

${TONE_MAP_AND_DITHER_GLSL}

// Caller must pass a unit-length direction vector.
vec3 evalDuskSky(vec3 d, bool includeSunDisc) {
  float elev = clamp(d.y, -0.18, 1.0);
  float h = clamp(elev, 0.0, 1.0);

  vec3 sunDir = uSunDir;
  float sunDot = dot(d, sunDir);
  float sunSide = smoothstep(-0.45, 0.92, sunDot);
  float antiSun = 1.0 - smoothstep(-0.88, 0.35, sunDot);

  vec3 sky = mix(uMidSkyCol, uUpperSkyCol, smoothstep(0.08, 0.42, h));
  sky = mix(sky, uZenithCol, smoothstep(0.32, 0.92, h));

  // Roll off horizon solar smudge only when sun is high (midday); 1.0 at dusk/blue hour/dawn
  float lowSunFactor = 1.0 - smoothstep(0.20, 0.70, uSunDir.y) * 0.58;

  vec3 horizonBand = mix(uAntiHorizonCol, uWarmHorizonCol, smoothstep(0.0, 0.72, sunSide));
  horizonBand = mix(horizonBand, uSolarHorizonCol, pow(max(sunSide, 0.0001), 2.1) * 0.80 * lowSunFactor);

  float vOff = (h - ${A.venusCenter.toFixed(3)}) * (1.0 / ${A.venusWidth.toFixed(3)});
  float venusBand = exp(-(vOff * vOff)) * antiSun;
  horizonBand += uVenusCol * venusBand * ${A.venusWeight.toFixed(2)};

  float earthShadow = (1.0 - smoothstep(0.0, ${A.earthShadowTop.toFixed(3)}, h)) * antiSun;
  horizonBand = mix(horizonBand, uEarthShadowCol, earthShadow * ${A.earthShadowWeight.toFixed(2)});

  float horizonMix = exp(-h * ${A.horizonExp.toFixed(1)});
  sky = mix(sky, horizonBand, horizonMix);

  float sdPos = max(sunDot, 0.0);
  float sd2 = sdPos * sdPos;
  float sd4 = sd2 * sd2;
  float sd8 = sd4 * sd4;
  float sd16 = sd8 * sd8;
  float mieWide = sd4 * exp(-h * ${A.mieWideExp.toFixed(1)}) * (0.55 + 0.45 * lowSunFactor);
  float mieTight = (sd16 * sd4 * sd2) * exp(-h * ${A.mieTightExp.toFixed(1)});
  sky += uMieWideCol * mieWide * ${A.mieWideWeight.toFixed(2)};
  sky += uMieTightCol * mieTight * ${A.mieTightWeight.toFixed(2)};

  float dustApron = exp(-h * ${A.dustApronExp.toFixed(1)});
  vec3 apronCol = mix(uApronAntiCol, uApronSunCol, pow(max(sunSide, 0.0001), 1.55));
  sky = mix(sky, apronCol, dustApron * ${A.dustApronWeight.toFixed(2)});

  if (includeSunDisc) {
    float sunHorizFade = smoothstep(-0.08, 0.03, uSunDir.y);
    if (sunHorizFade > 0.005) {
      float sunAngle = acos(clamp(sunDot, -1.0, 1.0));
      float discRadius = ${SKY_CONFIG.sunDiscRadiusRad.toFixed(3)};
      float disc = 1.0 - smoothstep(discRadius * 0.72, discRadius * 1.12, sunAngle);
      float innerRatio = sunAngle * (1.0 / discRadius);
      float innerLimb = clamp(1.0 - innerRatio * innerRatio, 0.0001, 1.0);
      float hazeAtten = smoothstep(-0.02, 0.16, d.y);
      vec3 sunCol = mix(uSunDiscLowCol, uSunDiscHighCol, pow(innerLimb, 0.6));
      sky += sunCol * disc * (0.45 + 0.55 * hazeAtten) * sunHorizFade;

      float corona = exp(-sunAngle * ${A.coronaExp.toFixed(1)}) * (0.55 + 0.45 * hazeAtten);
      sky += uCoronaCol * corona * ${A.coronaWeight.toFixed(2)} * sunHorizFade;
    }

    // Atmospheric lunar scatter glow (actual high-detail ringed moon renders in SKY_FRAGMENT_SHADER)
    if (uMoonDir.y > -0.04) {
      float moonDot = dot(d, uMoonDir);
      float moonAngle = acos(clamp(moonDot, -1.0, 1.0));
      float mHorizFade = smoothstep(-0.025, 0.06, d.y) * smoothstep(-0.035, 0.04, uMoonDir.y);
      float moonRed = 1.0 - smoothstep(0.0, 0.16, uMoonDir.y);
      vec3 haloTint = mix(vec3(0.24, 0.35, 0.62), vec3(0.56, 0.38, 0.28), moonRed * 0.65);
      float moonHalo = exp(-moonAngle * 6.5) * mHorizFade;
      sky += haloTint * moonHalo * (0.48 - 0.12 * moonRed);

      // Subtle cool silver lunar horizon scatter glow behind low moon
      float lowMoonGlow = exp(-h * 6.8) * pow(max(moonDot, 0.0), 3.0) * smoothstep(-0.02, 0.06, uMoonDir.y) * (1.0 - smoothstep(0.18, 0.5, uMoonDir.y));
      sky += mix(vec3(0.09, 0.14, 0.26), vec3(0.20, 0.14, 0.12), moonRed * 0.5) * lowMoonGlow * 0.48;
    }
  }

  if (d.y < 0.0) {
    sky = mix(sky, horizonBand * 0.42, smoothstep(0.0, 0.18, -d.y));
  }

  return sky;
}
`;
