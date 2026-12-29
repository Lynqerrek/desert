/**
 * Complete procedural sky dome vertex & fragment shaders.
 * Composed cleanly from:
 * - `atmosphere.ts` (`evalDuskSky`)
 * - `common.ts` (`cHash`, `cNoise`, `cNoise3`)
 * - `clouds.ts` (`evalVolumetricClouds`, `sampleVolumetricDensity`, `computeCloudBaseThresh`)
 * - `nightSky.ts` (stars, satellite, airglow, zodiacal, Venus, Milky Way, ringed Moon)
 *
 * s&box Porting Note:
 * In s&box's Skybox `.shader`, output **linear HDR** `sky` directly and omit
 * `acesToneMap` / `linearToSrgb` (Source 2's HDR post-process performs both automatically).
 */

import { DUSK_ATMOSPHERE_GLSL } from './atmosphere';
import { VOLUMETRIC_CLOUDS_GLSL } from './clouds';
import { SKY_NOISE_GLSL } from './common';
import { NIGHT_SKY_GLSL } from './nightSky';

export const SKY_VERTEX_SHADER = /* glsl */ `
precision highp float;

out vec3 vWorldDir;

void main() {
  vWorldDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const SKY_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform float uTime;
uniform vec2 uWindDir;
uniform vec2 uWindOffset;
uniform float uWindSpeed;
uniform float uWindGust;
uniform vec3 uCloudCoolCol;
uniform vec3 uCloudWarmCol;
uniform vec3 uCloudEdgeCol;
uniform float uCloudOpacity;
uniform vec3 uSkySeed;
uniform vec4 uSkySeed2;
uniform vec2 uCloudSeed;
uniform float uCloudBias;
uniform vec4 uSkyMood;
in vec3 vWorldDir;
out vec4 fragColor;

${DUSK_ATMOSPHERE_GLSL}
${SKY_NOISE_GLSL}
${VOLUMETRIC_CLOUDS_GLSL}
${NIGHT_SKY_GLSL}

void main() {
  vec3 dir = normalize(vWorldDir);
  vec3 skyNoDisc = evalDuskSky(dir, false);
  vec3 sky = evalDuskSky(dir, true);

  if (dir.y > 0.005) {
    // 1. Desert night sky vault: Milky Way, Magellanic Clouds, stars, open clusters,
    //    airglow, zodiacal light, gegenschein, Venus & gliding satellite
    //    (all cleanly occluded behind the large ringed moon and passing volumetric clouds)
    vec3 venus = evalVenusStar(dir);
    if (uNightAmount > 0.005) {
      float moonWash = 1.0;
      if (uMoonDir.y > -0.04) {
        float moonAng = acos(clamp(dot(dir, uMoonDir), -1.0, 1.0));
        moonWash = mix(0.58, 1.0, smoothstep(0.14, 0.58, moonAng)) * mix(1.0, 0.78, smoothstep(0.0, 0.55, uMoonDir.y));
      }

      vec3 airglow = evalDesertAirglow(dir, uTime) * smoothstep(0.28, 0.92, uNightAmount);
      vec3 zodiacal = evalZodiacalAndGegenschein(dir);
      // Milky Way softly reveals itself after the first bright stars appear
      float mwReveal = smoothstep(0.32, 0.96, uNightAmount);
      vec3 milkyWay = evalDesertMilkyWay(dir, dir.y, uTime) * mwReveal * moonWash;
      vec3 stars = evalStarField(dir, dir.y, uTime, uNightAmount) * mix(0.76, 1.0, moonWash);
      vec3 satellite = evalDesertSatellite(dir, uTime) * smoothstep(0.35, 0.90, uNightAmount);

      sky += airglow + zodiacal + milkyWay + max(vec3(0.0), stars) + satellite + venus;
    } else if (dot(venus, venus) > 0.0) {
      sky += venus;
    }

    // 2. Large cratered Moon with rotating Jupiter/Saturn-inspired concentric ring system
    //    (drawn over the night vault so sphere & dense rings occlude stars while Cassini gap stays see-through!)
    evalRingedMoon(dir, sky, uTime);

    // 3. Raymarched 3D Volumetric Cumulus Clouds (slow, majestic, wind-driven, disc-blocking)
    float jitter = ditherHash(gl_FragCoord.xy + fract(uTime * 0.008));
    vec4 volClouds = evalVolumetricClouds(dir, skyNoDisc, jitter);

    // 4. Delicate crepuscular god rays beaming around low sun through live volumetric cloud gaps
    if (uSunDir.y > -0.09 && uSunDir.y < 0.42 && uNightAmount < 0.45) {
      float sDot = dot(dir, uSunDir);
      if (sDot > 0.42) {
        vec2 windDrift = uWindOffset * 0.0065 + uCloudSeed;
        vec3 midDir = normalize(mix(dir, uSunDir, 0.38));
        float mb = CLOUD_EARTH_R * max(midDir.y, 0.02);
        float mtMid = 0.5 * ((sqrt(mb * mb + CLOUD_BASE_D2) - mb) + (sqrt(mb * mb + CLOUD_TOP_D2) - mb));
        vec3 midPos = vec3(0.0, CLOUD_EARTH_R, 0.0) + midDir * mtMid;
        float baseThresh = computeCloudBaseThresh();
        float occl = sampleVolumetricDensity(midPos, windDrift, baseThresh, uTime, false);

        vec3 sRight = normalize(cross(vec3(0.0, 1.0, 0.0), uSunDir));
        vec3 sUp = cross(uSunDir, sRight);
        float ang = sDot < 0.9998 ? atan(dot(dir, sUp), dot(dir, sRight)) : 0.0;
        float rayPattern = 0.5 + 0.5 * sin(ang * 14.0 + 0.4) * cos(ang * 7.0 - 0.8);

        float shaft = smoothstep(0.42, 0.99, sDot);
        float sunVis = smoothstep(-0.09, 0.08, uSunDir.y) * (1.0 - smoothstep(0.24, 0.42, uSunDir.y));
        float beam = shaft * shaft * sunVis * (1.0 - clamp(occl * 2.1, 0.0, 0.92)) * (0.40 + 0.60 * rayPattern) * (1.0 - uNightAmount * 2.0);
        sky += uMieWideCol * beam * 0.14 * smoothstep(0.01, 0.14, dir.y);
      }
    }

    sky = mix(sky, volClouds.rgb, volClouds.a);
  }

  vec3 col = acesToneMap(sky * uExposure);
  col = linearToSrgb(col);
  float dither = (ditherHash(gl_FragCoord.xy + fract(uTime * 0.1)) - 0.5) / 255.0;
  col += vec3(dither);

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
