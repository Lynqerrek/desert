/**
 * Night sky vault & ringed Moon shader block.
 *
 * Includes:
 * - Seam-free 6-face cubemap starfield (with INTENTIONAL Y-shaped dark rifts along cube edges)
 * - Procedural Pleiades-like open star clusters
 * - High-altitude gliding satellite
 * - Soft desert night airglow
 * - Zodiacal light cone & Gegenschein counterglow
 * - Venus (Evening / Morning Star)
 * - Magellanic Clouds & world-space procedural Milky Way
 * - Large cratered Moon with rotating concentric Saturn/Jupiter-style rings
 *
 * ORBIT_N, MOON_RADIUS, and ring radii are injected directly from desertConfig.ts.
 */

import { CELESTIAL_BASIS, SKY_CONFIG } from '../desertConfig';

const ORBIT_N = CELESTIAL_BASIS.orbitNormal;

export const NIGHT_SKY_GLSL = /* glsl */ `
// Seam-free, distortion-free 6-face cubemap projection for pinpoint stars & Milky Way dust
vec2 cubeStarCoord(vec3 d, out float faceId) {
  vec3 a = abs(d);
  if (a.x >= a.y && a.x >= a.z) {
    faceId = d.x > 0.0 ? 0.0 : 1.0;
    return (d.x > 0.0 ? vec2(-d.z, d.y) : vec2(d.z, d.y)) / a.x;
  } else if (a.y >= a.z) {
    faceId = d.y > 0.0 ? 2.0 : 3.0;
    return (d.y > 0.0 ? vec2(d.x, -d.z) : vec2(d.x, d.z)) / a.y;
  } else {
    faceId = d.z > 0.0 ? 4.0 : 5.0;
    return (d.z > 0.0 ? vec2(d.x, d.y) : vec2(-d.x, d.y)) / a.z;
  }
}

// Single-cell star layer mathematically guaranteed never to clip at cell borders (jitter + radius < 0.44 < 0.5)
vec3 evalCubeStarLayer(
  vec2 uv,
  float faceId,
  float scale,
  float threshold,
  float radius,
  float intensity,
  float time,
  float scintAmt,
  float nightAmt,
  float emergeStart,
  float emergeEnd,
  float elevBias
) {
  vec2 g = uv * scale;
  vec2 id = floor(g);
  vec2 f = fract(g) - 0.5;
  vec2 seed = id + vec2(faceId * 37.3 + 11.7, faceId * 19.1 + 43.9);
  float h = cHash(seed);
  if (h <= threshold) return vec3(0.0);

  float magNorm = smoothstep(threshold, 0.9985, h);
  float magPow = magNorm * magNorm;

  // Individual per-star emergence so stars pop into view one by one as dusk deepens
  float appearSeed = cHash(seed + vec2(83.1, 17.9));
  float appearAt = min(mix(emergeStart, emergeEnd, clamp(appearSeed * 0.72 + (1.0 - magNorm) * 0.28, 0.0, 1.0)) + elevBias, 0.925);
  float appearFade = smoothstep(appearAt, appearAt + 0.065, nightAmt);
  if (appearFade <= 0.002) return vec3(0.0);

  vec2 jitter = (vec2(cHash(seed + vec2(3.1, 9.7)), cHash(seed + vec2(23.7, 5.3))) - 0.5) * 0.42;
  float d = length(f - jitter);

  // Desert atmospheric scintillation: crisp steady points at zenith, subtle shimmer near horizon
  float twPhase = time * (1.15 + fract(h * 53.0) * 2.6) + h * 110.0;
  float twinkle = 1.0 - scintAmt * (0.5 - 0.5 * sin(twPhase)) * (0.35 + 0.65 * fract(h * 19.0));

  // Realistic blackbody stellar temperatures: blue-white, pure ivory, gold, warm amber-orange
  float temp = cHash(seed + vec2(51.7, 12.3));
  vec3 hue = mix(vec3(0.68, 0.84, 1.24), vec3(1.00, 0.99, 1.03), smoothstep(0.08, 0.45, temp));
  hue = mix(hue, vec3(1.16, 0.94, 0.66), smoothstep(0.55, 0.88, temp));
  hue = mix(hue, vec3(1.24, 0.72, 0.48), smoothstep(0.88, 1.0, temp));

  // Smooth screen-space anti-aliasing keeps tiny stars crisp and round without pixel cutoffs
  float safeR = min(radius, 0.18);
  float aa = max(fwidth(d) * 1.15, safeR * 0.22);
  float core = smoothstep(min(safeR + aa, 0.28), safeR * 0.08, d);
  float lum = core * (0.28 + 0.72 * magPow);
  return hue * lum * twinkle * intensity * appearFade;
}

// 3x3 neighbor-sampled hero star layer so soft optical halos smoothly cross cell borders with ZERO square cutoffs
vec3 evalCubeStarLayerHalo(
  vec2 uv,
  float faceId,
  float scale,
  float threshold,
  float radius,
  float intensity,
  float time,
  float scintAmt,
  float nightAmt,
  float emergeStart,
  float emergeEnd,
  float elevBias
) {
  vec2 g = uv * scale;
  vec2 baseId = floor(g);
  vec2 baseF = fract(g) - 0.5;
  vec3 acc = vec3(0.0);

  for (int oy = -1; oy <= 1; oy++) {
    for (int ox = -1; ox <= 1; ox++) {
      vec2 off = vec2(float(ox), float(oy));
      vec2 id = baseId + off;
      vec2 seed = id + vec2(faceId * 37.3 + 11.7, faceId * 19.1 + 43.9);
      float h = cHash(seed);
      if (h <= threshold) continue;

      float magNorm = smoothstep(threshold, 0.9985, h);
      float magPow = magNorm * magNorm;

      // Brightest hero stars pierce twilight first, each with its own arrival timing
      float appearSeed = cHash(seed + vec2(83.1, 17.9));
      float appearAt = min(mix(emergeStart, emergeEnd, clamp(appearSeed * 0.64 + (1.0 - magNorm) * 0.36, 0.0, 1.0)) + elevBias, 0.925);
      float appearFade = smoothstep(appearAt, appearAt + 0.06, nightAmt);
      if (appearFade <= 0.002) continue;

      vec2 jitter = (vec2(cHash(seed + vec2(3.1, 9.7)), cHash(seed + vec2(23.7, 5.3))) - 0.5) * 0.66;
      float d = length((baseF - off) - jitter);
      if (d > 1.15) continue;

      float twPhase = time * (1.15 + fract(h * 53.0) * 2.6) + h * 110.0;
      float twinkle = 1.0 - scintAmt * (0.5 - 0.5 * sin(twPhase)) * (0.35 + 0.65 * fract(h * 19.0));

      float temp = cHash(seed + vec2(51.7, 12.3));
      vec3 hue = mix(vec3(0.68, 0.84, 1.24), vec3(1.00, 0.99, 1.03), smoothstep(0.08, 0.45, temp));
      hue = mix(hue, vec3(1.16, 0.94, 0.66), smoothstep(0.55, 0.88, temp));
      hue = mix(hue, vec3(1.24, 0.72, 0.48), smoothstep(0.88, 1.0, temp));

      float aa = max(fwidth(d) * 1.15, radius * 0.22);
      float core = smoothstep(radius + aa, radius * 0.08, d) * (0.30 + 0.70 * magPow);
      float halo = 0.0;
      if (h > 0.990) {
        halo = exp(-d * 6.8) * smoothstep(1.15, 0.35, d) * smoothstep(0.990, 0.9995, h) * 0.44;
      }
      acc += hue * (core + halo) * twinkle * intensity * appearFade;
    }
  }
  return acc;
}

vec3 evalStarField(vec3 dir, float worldY, float time, float nightAmt) {
  float elevMask = smoothstep(0.015, 0.16, worldY);
  if (elevMask <= 0.004 || nightAmt <= 0.005) return vec3(0.0);

  // Scintillation intensifies through thicker desert air close to the horizon
  float scintAmt = mix(0.68, 0.22, smoothstep(0.04, 0.55, worldY));
  // High-zenith stars pierce the darkening twilight slightly earlier than low-horizon stars
  float elevBias = mix(0.11, -0.02, smoothstep(0.06, 0.58, worldY));

  float faceId = 0.0;
  vec2 uv = cubeStarCoord(dir, faceId);
  // INTENTIONAL VISUAL FEATURE (requested by user — do NOT remove or "fix"):
  // Widened, sharpened fade along the 6 cube-face boundaries creates dramatic
  // Y-shaped dark rifts where three faces meet at the corners of the night sky,
  // while also preventing star halos from clipping across face seams.
  float cubeEdge = smoothstep(0.985, 0.87, max(abs(uv.x), abs(uv.y)));
  float faceEdgeFade = cubeEdge * cubeEdge;

  // 4 completely independent procedural hash layers generated in world space (zero skybox rotation!)
  float s1 = floor(fract(uSkySeed.x * 0.371) * 197.0) * 1.73;
  float s2 = floor(fract(uSkySeed.y * 0.523) * 211.0) * 2.19;
  float s3 = floor(fract(uSkySeed.z * 0.619) * 229.0) * 1.91;
  float s4 = floor(fract((uSkySeed.x + uSkySeed2.w) * 0.419) * 251.0) * 1.63;
  vec2 uv1 = vec2(fract(uSkySeed2.x * 1.13), fract(uSkySeed2.y * 1.37)) * 2.0 - 1.0;
  vec2 uv2 = vec2(fract(uSkySeed2.z * 1.71), fract(uSkySeed2.w * 1.29)) * 2.0 - 1.0;
  vec2 uv3 = vec2(fract((uSkySeed.x + uSkySeed2.w) * 0.43), fract((uSkySeed.y + uSkySeed2.x) * 0.39)) * 2.0 - 1.0;
  vec2 uv4 = vec2(fract((uSkySeed.z + uSkySeed2.y) * 0.57), fract((uSkySeed.x + uSkySeed2.z) * 0.61)) * 2.0 - 1.0;

  // Per-visit star-field richness & scale variety
  float heroScale = mix(19.0, 29.0, fract(uSkySeed2.x * 0.71));
  float midScale  = mix(48.0, 68.0, fract(uSkySeed2.y * 0.83));
  float faintThresh = mix(0.916, 0.946, fract(uSkySeed2.z * 0.59));

  vec3 acc = vec3(0.0);
  // Hero magnitude 0–1 stars emerge first, individually scattered through dusk
  acc += evalCubeStarLayerHalo(uv + uv1, faceId + s1, heroScale, 0.970, 0.145, 2.05, time, scintAmt * 0.85, nightAmt, 0.03, 0.38, elevBias) * faceEdgeFade;
  // Medium crisp desert stars appear progressively through blue hour
  acc += evalCubeStarLayer(uv + uv2, faceId + s2, midScale, 0.954, 0.165, 1.18, time, scintAmt, nightAmt, 0.22, 0.66, elevBias) * faceEdgeFade;
  // Dense faint dark-sky background stars trickle in after blue hour
  acc += evalCubeStarLayer(uv + uv3, faceId + s3, 118.0, faintThresh, 0.175, 0.68, time, scintAmt * 0.7, nightAmt, 0.44, 0.88, elevBias) * faceEdgeFade;
  // Ultra-fine sparkling distant star field emerges last under full desert darkness
  acc += evalCubeStarLayer(uv + uv4, faceId + s4, 184.0, 0.930, 0.175, 0.46, time, scintAmt * 0.5, nightAmt, 0.58, 0.93, elevBias) * faceEdgeFade;

  // 4 procedural Pleiades-like tight open star clusters scattered freshly across the sky every night
  for (int c = 0; c < 4; c++) {
    float cf = float(c);
    float cAz = fract(uSkySeed2.x * (2.17 + cf * 3.11) + uSkySeed.z * (0.07 + cf * 0.03)) * 6.283185;
    float cEl = 0.20 + fract(uSkySeed2.y * (1.73 + cf * 2.57) + uSkySeed.x * (0.05 + cf * 0.04)) * 0.62;
    vec3 cDir = vec3(cos(cAz) * cos(cEl), sin(cEl), sin(cAz) * cos(cEl));
    float dC = length(dir - cDir);
    if (dC < 0.078) {
      vec3 cRight = normalize(cross(abs(cDir.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), cDir));
      vec3 cUp = cross(cDir, cRight);
      vec2 clUV = vec2(dot(dir - cDir, cRight), dot(dir - cDir, cUp)) / 0.058;
      float clEnv = exp(-dot(clUV, clUV) * 2.1);
      vec3 clStars = evalCubeStarLayerHalo(clUV * 0.45, 73.0 + cf * 29.0 + s1 * 0.3, 18.0, 0.72, 0.16, 1.38, time, scintAmt * 0.6, nightAmt, 0.36, 0.84, elevBias);
      float clGlowFade = smoothstep(0.45, 0.90, nightAmt);
      acc += (clStars * vec3(0.84, 0.94, 1.24) + vec3(0.025, 0.038, 0.068) * clEnv * clGlowFade) * smoothstep(0.078, 0.02, dC);
    }
  }

  // Slight warm extinction tint on very low horizon stars
  float lowExt = 1.0 - smoothstep(0.02, 0.22, worldY);
  acc *= mix(vec3(1.0), vec3(1.18, 0.92, 0.74), lowExt * 0.45);
  return acc * elevMask;
}

// Quiet high-altitude satellite gliding smoothly across the desert night vault
vec3 evalDesertSatellite(vec3 dir, float time) {
  float period = 68.0;
  float tShift = time + uSkySeed.z * 0.11;
  float cycle = floor(tShift / period);
  float phase = fract(tShift / period);
  if (phase > 0.72 || dir.y < 0.22) return vec3(0.0);

  float seed = cHash(vec2(cycle * 3.17 + uSkySeed.x * 0.13, 27.4 + uSkySeed.y * 0.19));
  float az = seed * 6.283185;
  vec3 p0 = normalize(vec3(cos(az) * 0.76, 0.65, sin(az) * 0.76));
  vec3 tang = normalize(vec3(-sin(az), 0.12 * (seed - 0.5), cos(az)));
  float u = phase / 0.72;
  vec3 satDir = normalize(p0 + tang * ((u - 0.5) * 1.15));

  float d = length(dir - satDir);
  if (d > 0.012) return vec3(0.0);
  float spec = smoothstep(0.0024, 0.0, d) + exp(-d * 420.0) * 0.35;
  float fade = sin(u * 3.14159265) * smoothstep(0.22, 0.38, satDir.y);
  // Subtle solar-panel glint peaking near mid-pass
  float glint = 0.72 + 0.55 * exp(-((u - 0.46) * (u - 0.46)) * 45.0);
  return vec3(1.06, 0.98, 0.86) * spec * fade * glint * 0.85;
}

// Subtle real-world desert night airglow: ultra-soft horizontal sage-green & warm-peach
// atmospheric chemiluminescence waves hovering quietly above the dunes (NOT northern lights)
vec3 evalDesertAirglow(vec3 dir, float time) {
  float elevEnv = exp(-((dir.y - 0.18) * (dir.y - 0.18)) * 22.0) * smoothstep(0.025, 0.12, dir.y);
  if (elevEnv <= 0.004) return vec3(0.0);

  vec2 seedOff = uSkySeed.xy * 0.037;
  vec2 aUV = dir.xz / (dir.y + 0.42) + seedOff;
  float waveA = cNoise(aUV * 1.35 + vec2(time * 0.012, -time * 0.008));
  float waveB = cNoise(vec2(aUV.x * 2.1 - aUV.y * 0.9, aUV.y * 3.6) + vec2(3.7, time * 0.009));
  float band = 0.45 + 0.55 * sin(dir.y * 28.0 + waveA * 3.4 - time * 0.026 + uSkySeed.z);
  float pattern = band * (0.45 + 0.55 * waveB);

  vec3 sageGreen = vec3(0.024, 0.048, 0.033);
  vec3 warmPeach = vec3(0.048, 0.030, 0.020);
  float moodBlend = clamp(uSkyMood.x, 0.0, 1.0);
  vec3 airCol = mix(warmPeach, sageGreen, smoothstep(0.11, 0.27, dir.y) * mix(0.45, 1.0, moodBlend));
  float moodGain = mix(0.55, 1.25, moodBlend);
  return airCol * elevEnv * (0.55 + 0.45 * pattern) * moodGain;
}

// Zodiacal light ("False Dusk" / "False Dawn" cone) & Gegenschein counterglow
vec3 evalZodiacalAndGegenschein(vec3 dir) {
  if (dir.y < 0.02) return vec3(0.0);
  vec3 outCol = vec3(0.0);

  // Tilted ecliptic plane vector anchored naturally to the sun's horizon azimuth
  vec3 sunXZ = vec3(uSunDir.x, 0.0, uSunDir.z);
  float sunXZLen = length(sunXZ);
  if (sunXZLen > 0.001) {
    vec3 sHoriz = sunXZ / sunXZLen;
    vec3 sSide = normalize(cross(vec3(0.0, 1.0, 0.0), sHoriz));
    // Zodiacal cone lean varies subtly per session like changing desert seasons
    float lean = 0.30 + 0.22 * uSkyMood.z;
    vec3 eclipticAxis = normalize(sSide * 0.92 + vec3(0.0, -lean, 0.0));
    float eclLat = dot(dir, eclipticAxis);

    // Tall pearly-champagne cone rising above the twilight/night solar horizon
    float zActive = smoothstep(-0.62, -0.14, uSunDir.y) * (1.0 - smoothstep(-0.04, 0.08, uSunDir.y));
    if (zActive > 0.004) {
      float fwd = dot(dir, sHoriz);
      if (fwd > 0.15) {
        float coneWidth = mix(0.16, 0.055, clamp(dir.y * 1.4, 0.0, 1.0));
        float latShape = exp(-(eclLat * eclLat) / max(coneWidth * coneWidth, 0.0005));
        float altShape = smoothstep(0.02, 0.12, dir.y) * exp(-dir.y * 2.55);
        float fwdShape = smoothstep(0.25, 0.96, fwd);
        outCol += vec3(0.095, 0.088, 0.072) * latShape * altShape * fwdShape * zActive * 1.15;
      }
    }

    // Subtle Gegenschein counterglow opposite the sun when midnight is deepest
    float gActive = smoothstep(0.55, 0.96, uNightAmount);
    if (gActive > 0.004) {
      vec3 antiDir = normalize(vec3(-uSunDir.x, max(-uSunDir.y, 0.25), -uSunDir.z));
      float gAng = max(dot(dir, antiDir), 0.0);
      float g2 = gAng * gAng;
      float g8 = (g2 * g2) * (g2 * g2);
      float geg = g8 * exp(-(eclLat * eclLat) * 9.0) * smoothstep(0.10, 0.34, dir.y);
      // Softly suppress right behind bright moon disc
      float moonDist = length(dir - uMoonDir);
      outCol += vec3(0.058, 0.062, 0.078) * geg * gActive * smoothstep(0.08, 0.36, moonDist);
    }
  }

  return outCol;
}

// Venus — the brilliant pearly-gold Evening / Morning Star gleaming above the desert dunes
vec3 evalVenusStar(vec3 dir) {
  float vis = smoothstep(-0.34, -0.10, uSunDir.y) * (1.0 - smoothstep(-0.02, 0.09, uSunDir.y));
  if (vis <= 0.004 || dir.y < 0.04) return vec3(0.0);

  vec3 sunXZ = vec3(uSunDir.x, 0.0, uSunDir.z);
  float len = length(sunXZ);
  if (len <= 0.001) return vec3(0.0);
  vec3 sH = sunXZ / len;
  vec3 sSide = cross(vec3(0.0, 1.0, 0.0), sH);

  // Poised gracefully above the twilight sun azimuth, shifted left/right per visit
  float venusElev = clamp(0.24 + uSunDir.y * 0.42 + abs(uSkyMood.y) * 0.08, 0.11, 0.34);
  vec3 venusDir = normalize(sH * 0.94 + sSide * (0.24 * uSkyMood.y) + vec3(0.0, venusElev, 0.0));
  float d = length(dir - venusDir);
  if (d > 0.04) return vec3(0.0);

  float disc = smoothstep(0.0038, 0.0005, d);
  float halo = exp(-d * 115.0) * 0.42;
  return vec3(1.55, 1.40, 1.12) * (disc * 2.1 + halo) * vis;
}

// Seam-free 3D noise helpers for authentic desert night-sky Milky Way structure
float mwFbm(vec3 p) {
  float v = 0.0;
  float a = 0.52;
  v += a * cNoise3(p);
  p = p * 2.08 + vec3(7.3, -4.1, 11.7);
  a *= 0.49;
  v += a * cNoise3(p);
  p = p * 2.11 + vec3(-9.4, 13.2, -5.8);
  a *= 0.48;
  v += a * cNoise3(p);
  p = p * 2.14 + vec3(5.6, -8.7, 3.9);
  a *= 0.46;
  v += a * cNoise3(p);
  return v;
}

float mwRidged(vec3 p) {
  float v = 0.0;
  float a = 0.58;
  float n1 = 1.0 - abs(cNoise3(p) * 2.0 - 1.0);
  v += a * (n1 * n1);
  p = p * 2.24 + vec3(-5.1, 9.3, -12.4);
  a *= 0.50;
  float n2 = 1.0 - abs(cNoise3(p) * 2.0 - 1.0);
  v += a * (n2 * n2);
  p = p * 2.31 + vec3(11.8, -6.2, 4.5);
  a *= 0.46;
  float n3 = 1.0 - abs(cNoise3(p) * 2.0 - 1.0);
  v += a * (n3 * n3);
  return v;
}

// Large & Small Magellanic Clouds — placed procedurally at fresh sky locations every visit
vec3 evalMagellanicClouds(vec3 skyDir, float worldY, vec3 g) {
  float horiz = smoothstep(0.05, 0.22, worldY);
  if (horiz <= 0.004) return vec3(0.0);

  float a1 = fract(uSkySeed2.z * 0.73 + uSkySeed.x * 0.017) * 6.283185;
  float e1 = 0.34 + fract(uSkySeed2.w * 0.61) * 0.44;
  vec3 lmcDir = vec3(cos(a1) * cos(e1), sin(e1), sin(a1) * cos(e1));

  float a2 = a1 + 0.30 + fract(uSkySeed2.x * 0.89) * 0.28;
  float e2 = clamp(e1 - 0.10 + (fract(uSkySeed2.y * 0.53) - 0.5) * 0.20, 0.24, 0.76);
  vec3 smcDir = vec3(cos(a2) * cos(e2), sin(e2), sin(a2) * cos(e2));

  vec3 col = vec3(0.0);
  float dL = length(skyDir - lmcDir);
  if (dL < 0.16) {
    float n = mwFbm(skyDir * 26.0 + vec3(4.1, -2.3, 6.7) + uSkySeed * 0.11);
    float body = exp(-dL * dL * 190.0) * (0.48 + 0.72 * n);
    float barAxis = abs(dot(skyDir - lmcDir, normalize(vec3(cos(a1 + 1.1), 0.35, sin(a1 + 1.1)))));
    float bar = exp(-pow(max(barAxis, 0.0001), 1.6) * 240.0) * exp(-dL * dL * 380.0);
    col += mix(vec3(0.068, 0.082, 0.118), vec3(0.165, 0.155, 0.168), clamp(bar + n * 0.3, 0.0, 1.0)) * (body + bar * 0.48);
  }

  float dS = length(skyDir - smcDir);
  if (dS < 0.11) {
    float n = cNoise3(skyDir * 32.0 + vec3(-3.4, 5.1, 1.9) - uSkySeed * 0.09);
    float body = exp(-dS * dS * 340.0) * (0.50 + 0.60 * n);
    col += vec3(0.085, 0.095, 0.125) * body * 0.75;
  }

  // Keep distinct from the main Milky Way band
  float offPlane = smoothstep(0.16, 0.36, abs(g.z));
  return col * horiz * offPlane;
}

// Museum-grade Atacama / Wadi Rum Milky Way:
// genuinely generated procedurally in world space (fresh galactic pole, core position,
// star-cloud peaks, rift forks, width & nebula knots — zero rigid skybox rotation).
vec3 evalDesertMilkyWay(vec3 dir, float worldY, float time) {
  float horizFade = smoothstep(0.02, 0.20, worldY);
  if (horizFade <= 0.004) return vec3(0.0);

  // Procedurally construct a fresh orthonormal galactic arch basis in world space
  float pAz = fract(uSkySeed.x * 0.193 + uSkySeed2.z * 0.27) * 6.283185;
  float pEl = 0.28 + fract(uSkySeed.y * 0.157 + uSkySeed2.w * 0.19) * 0.42;
  vec3 gZ = vec3(cos(pAz) * cos(pEl), sin(pEl), sin(pAz) * cos(pEl));
  vec3 gRef = abs(gZ.y) < 0.92 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 gX = normalize(cross(gRef, gZ));
  vec3 gY = cross(gZ, gX);

  vec3 g = vec3(dot(dir, gX), dot(dir, gY), dot(dir, gZ));

  vec3 magellanic = evalMagellanicClouds(dir, worldY, g);

  float widthVar = mix(0.84, 1.18, fract(uSkySeed2.z * 0.41));
  float lat2 = g.z * g.z;
  float outerEnv = exp(-lat2 * (8.4 / widthVar));
  if (outerEnv <= 0.004) return magellanic;

  // Independently randomized core & star-cloud peak angles along the galactic equator
  float coreAng = (fract(uSkySeed2.x * 0.91) - 0.5) * 1.45;
  float cDot = max(g.x * cos(coreAng) + g.y * sin(coreAng), 0.0);
  float c2 = cDot * cDot;
  float coreProx = c2 * c2;
  float wideCore = c2 * 0.86 + 0.14;

  float sAng = coreAng + 0.62 + fract(uSkySeed2.y * 0.77) * 0.48;
  float nAng = coreAng - 0.58 - fract(uSkySeed2.z * 0.67) * 0.52;
  float cyAng = coreAng + 1.55 + (fract(uSkySeed2.w * 0.83) - 0.5) * 0.65;
  float sDot = max(g.x * cos(sAng) + g.y * sin(sAng), 0.0);
  float nDot = max(g.x * cos(nAng) + g.y * sin(nAng), 0.0);
  float cyDot = max(g.x * cos(cyAng) + g.y * sin(cyAng), 0.0);
  float starCloudPeaks = (sDot * sDot * sDot * sDot) * 0.58
                       + (nDot * nDot * nDot * nDot) * 0.44
                       + (cyDot * cyDot * cyDot) * 0.30;

  // Domain-warped 3D star-cloud billows uniquely sculpted per visit
  vec3 mwSeed = fract(uSkySeed * 0.043 + uSkySeed2.xyz * 0.31) * 24.0;
  vec3 p = g * mix(2.75, 3.55, fract(uSkySeed2.w * 0.37)) + vec3(1.7, -2.4, 0.9) + mwSeed;
  vec3 warp = vec3(
    cNoise3(p * 0.86 + vec3(0.0, 2.1, -1.3)),
    cNoise3(p * 0.86 + vec3(11.3, -3.7, 5.1)),
    cNoise3(p * 0.86 + vec3(-7.4, 8.9, 14.2))
  ) - 0.5;

  float clouds = mwFbm(p + warp * 0.96);
  float fineClouds = mwFbm(p * 2.55 - warp * 0.62 + vec3(7.1, 3.8, -5.2));
  float microTex = cNoise3(p * 6.4 + warp * 0.8);
  float starBillows = smoothstep(0.22, 0.80, clouds * 0.60 + fineClouds * 0.38 + microTex * 0.16);

  float invBulge = 1.0 / ((1.0 + coreProx * 0.78 + starCloudPeaks * 0.25) * widthVar);
  float spineLat2 = lat2 * invBulge;
  float outerGlow = outerEnv * (0.34 + 0.66 * clouds);
  float midBand = exp(-spineLat2 * 26.0) * (0.28 + 0.84 * starBillows);
  float innerSpine = exp(-spineLat2 * 76.0) * (0.28 + 0.98 * starBillows) * (0.48 + 0.78 * wideCore + 0.48 * starCloudPeaks);
  float coreBulge = exp(-lat2 * 16.5) * (coreProx + starCloudPeaks * 0.32) * (0.36 + 0.80 * clouds);

  // Forked dark Great Rift + Pipe/Dark Horse molecular dust silhouettes unique every visit
  float rf = mix(4.6, 7.2, fract(uSkySeed2.x * 0.47));
  float riftWave = 0.025 * sin(g.x * rf + g.y * 2.8 + mwSeed.x) + (cNoise3(p * 1.48 + warp * 0.78) - 0.5) * 0.098;
  float rMain = g.z - riftWave;
  float rFork = g.z + 0.052 - 0.020 * cos(g.x * (rf + 1.4) - g.y * 3.3 + mwSeed.y) - (warp.y * 0.072);
  float rSouth = g.z - 0.068 + 0.018 * sin(g.x * (rf + 0.6) + g.y * 4.1 + mwSeed.z) + (warp.x * 0.06);
  float riftLane = exp(-rMain * rMain * 235.0)
                 + exp(-rFork * rFork * 380.0) * 0.56
                 + exp(-rSouth * rSouth * 420.0) * 0.30 * (0.4 + 0.6 * wideCore);

  float dustMacro = mwFbm(p * 1.96 + warp * 1.22 + vec3(-4.2, 8.1, 2.3));
  float dustTendril = mwRidged(p * 3.85 + warp * 0.95 + vec3(9.4, -3.7, 6.2));
  float dustMask = clamp(riftLane * smoothstep(0.20, 0.90, dustMacro * 0.52 + dustTendril * 0.54), 0.0, 1.0);

  float corePockets = smoothstep(0.52, 0.94, dustTendril) * exp(-lat2 * 44.0) * (0.28 + 0.42 * wideCore);
  float totalDust = clamp(dustMask * 0.72 + corePockets * 0.34, 0.0, 0.78);
  float transmittance = 1.0 - totalDust;

  // Wadi Rum / Atacama palette shifted between luminous sapphire-silver and honey-amber per night
  float warmShift = clamp(uSkyMood.w, 0.0, 1.0);
  vec3 outerCol = mix(vec3(0.022, 0.056, 0.145), vec3(0.032, 0.044, 0.112), warmShift);
  vec3 armCol   = mix(vec3(0.135, 0.175, 0.275), vec3(0.168, 0.152, 0.218), warmShift);
  vec3 sandCol  = mix(vec3(0.295, 0.255, 0.235), vec3(0.415, 0.275, 0.185), warmShift);
  vec3 coreCol  = mix(vec3(0.625, 0.495, 0.370), vec3(0.795, 0.495, 0.265), warmShift);
  vec3 hotCore  = mix(vec3(0.880, 0.840, 0.755), vec3(0.980, 0.795, 0.585), warmShift);
  vec3 coralH   = vec3(0.540, 0.205, 0.235);
  vec3 refBlue  = vec3(0.185, 0.315, 0.560);

  vec3 mw = outerCol * outerGlow * 0.95;
  mw += mix(armCol, sandCol, 0.30 + 0.60 * wideCore) * midBand * 0.60;
  mw += mix(sandCol, coreCol, smoothstep(0.18, 0.88, coreProx * 0.85 + fineClouds * 0.45 + starCloudPeaks * 0.30)) * innerSpine * 0.72;
  mw += coreCol * coreBulge * 0.50;

  float brightKnot = smoothstep(0.50, 0.86, fineClouds * 0.85 + microTex * 0.25) * innerSpine * (coreProx + starCloudPeaks * 0.45);
  mw += hotCore * brightKnot * 0.64;

  float emissionSpot = smoothstep(0.72, 0.94, dustTendril * 0.58 + fineClouds * 0.58)
                     * exp(-lat2 * 135.0) * (0.28 + 0.72 * coreProx + 0.42 * sDot);
  mw += coralH * emissionSpot * 0.54;

  float refSpot = smoothstep(0.74, 0.95, clouds * 0.62 + (1.0 - dustTendril) * 0.52)
                * exp(-lat2 * 98.0) * (0.22 + 0.65 * cyDot + 0.38 * nDot);
  mw += refBlue * refSpot * 0.48;

  mw *= mix(0.28, 1.0, transmittance);

  float riftEdge = smoothstep(0.10, 0.45, totalDust) * (1.0 - smoothstep(0.50, 0.92, totalDust));
  vec3 edgeTint = mix(vec3(0.036, 0.044, 0.068), vec3(0.072, 0.048, 0.030), wideCore);
  mw += edgeTint * riftEdge * exp(-lat2 * 44.0) * 1.15;

  // Seam-free cube-projected unresolved Milky Way micro-star dust with independent per-visit hash
  float mwFace = 0.0;
  vec2 mwCubeUV = cubeStarCoord(g, mwFace);
  float dSeed = floor(fract(uSkySeed.z * 0.37 + uSkySeed2.w * 0.53) * 179.0) * 1.37;
  vec3 dustStars = evalCubeStarLayer(mwCubeUV + mwSeed.xy * 0.11, mwFace + 31.0 + dSeed, 148.0, 0.855, 0.175, 0.92, time, 0.22, uNightAmount, 0.46, 0.90, 0.0);
  dustStars += evalCubeStarLayer(mwCubeUV - mwSeed.yz * 0.13, mwFace + 67.0 + dSeed * 1.4, 236.0, 0.835, 0.175, 0.66, time, 0.16, uNightAmount, 0.56, 0.94, 0.0);

  vec3 dustHue = mix(vec3(0.78, 0.86, 1.12), vec3(1.18, 0.95, 0.68), smoothstep(0.16, 0.86, wideCore * 0.85 + starCloudPeaks * 0.35));
  float dustBandMask = exp(-spineLat2 * 38.0) * (0.40 + 0.72 * starBillows) * transmittance;
  mw += dustStars * dustHue * dustBandMask * 0.95;

  float lowWarm = (1.0 - smoothstep(0.05, 0.34, worldY)) * 0.32;
  mw *= mix(vec3(1.0), vec3(1.16, 0.96, 0.78), lowWarm);

  return mw * horizFade + magellanic;
}

// High-detail procedural lunar surface: basaltic maria, layered impact craters,
// subtle ejecta rays, regolith grain, directional phase relief & horizon reddening.
float lunarCraterHeight(vec3 p) {
  float h = 0.0;
  // Two cellular-grid-free overlapping spherical crater waves
  vec3 q1 = p * 5.2 + uSkySeed.xyz * 0.07;
  vec3 id1 = floor(q1);
  vec3 f1 = fract(q1) - 0.5;
  float r1 = length(f1 - (vec3(cHash3(id1 + 1.1), cHash3(id1 + 2.3), cHash3(id1 + 3.7)) - 0.5) * 0.38);
  float cMask1 = step(0.42, cHash3(id1 + 9.4));
  float bowl1 = smoothstep(0.32, 0.06, r1);
  float rim1 = exp(-((r1 - 0.31) * (r1 - 0.31)) * 220.0);
  h += (rim1 * 0.14 - bowl1 * 0.22) * cMask1;

  vec3 q2 = p * 11.4 - uSkySeed.yzx * 0.09;
  vec3 id2 = floor(q2);
  vec3 f2 = fract(q2) - 0.5;
  float r2 = length(f2 - (vec3(cHash3(id2 + 4.2), cHash3(id2 + 7.1), cHash3(id2 + 2.9)) - 0.5) * 0.36);
  float cMask2 = step(0.36, cHash3(id2 + 5.7));
  float bowl2 = smoothstep(0.30, 0.05, r2);
  float rim2 = exp(-((r2 - 0.29) * (r2 - 0.29)) * 260.0);
  h += (rim2 * 0.10 - bowl2 * 0.15) * cMask2;
  return h;
}

vec4 evalRingBandColor(
  float r,
  vec3 rPos,
  vec3 rAxisX,
  vec3 rAxisY,
  vec3 rN,
  vec3 moonLightDir,
  float moonRed,
  float moonLumMask,
  float time
) {
  const float R_INNER = ${SKY_CONFIG.ringInnerRadiusRatio.toFixed(2)};
  const float R_OUTER = ${SKY_CONFIG.ringOuterRadiusRatio.toFixed(2)};
  if (r < R_INNER || r > R_OUTER) return vec4(0.0);

  // Soft outer/inner fades
  float edgeEnv = smoothstep(R_INNER, R_INNER + 0.08, r) * (1.0 - smoothstep(R_OUTER - 0.09, R_OUTER, r));

  // Differential Keplerian orbital rotation around the moon (inner bands orbit faster than outer bands!)
  float rAz = atan(dot(rPos, rAxisY), dot(rPos, rAxisX));
  float keplerSpeed = 0.62 / max(r * sqrt(r), 1.0); // inner ~0.36 rad/s, outer ~0.12 rad/s
  float rotAz = rAz - time * keplerSpeed * 2.2;
  float streakA = 0.72 + 0.28 * sin(rotAz * 3.0 + r * 9.5);
  float streakB = 0.78 + 0.22 * sin(rotAz * 7.0 - r * 14.0 + uSkySeed.x * 0.1);
  // Subtle rotating icy spoke wisps across the B-ring
  float spokeAz = rAz - time * 0.34;
  float spokes = 0.84 + 0.16 * pow(max(0.5 + 0.5 * sin(spokeAz * 5.0 + sin(r * 4.5)), 0.0001), 3.0);

  // Fine concentric Jupiter/Saturn-like multi-band ringlet density structure (integer az freq = ZERO seam!)
  float bandNoise = cNoise(vec2(r * 26.0, 2.7 + uSkySeed2.w * 4.0));
  float microRing = 0.5 + 0.5 * sin(r * 92.0 + bandNoise * 3.8 + rotAz * 1.0);
  float medRing   = 0.5 + 0.5 * sin(r * 34.0 - bandNoise * 2.2);

  // Orbiting bright shepherd-clump arc along the razor-thin outer F-ring
  float fAz = rAz - time * 0.28;
  float fClump = 0.55 + 0.90 * pow(max(0.5 + 0.5 * sin(fAz * 2.0 + 0.8), 0.0001), 6.0);

  // Ring architecture: C gossamer veil -> bright dense B-ring -> Cassini Division -> A-ring -> Encke gap -> thin F-ring
  float cRing = smoothstep(1.44, 1.56, r) * (1.0 - smoothstep(1.68, 1.78, r)) * 0.24 * streakA;
  float bRing = smoothstep(1.70, 1.82, r) * (1.0 - smoothstep(2.30, 2.38, r)) * (0.64 + 0.26 * medRing + 0.16 * microRing) * streakA * spokes;
  float cassini = 1.0 - smoothstep(2.33, 2.38, r) * (1.0 - smoothstep(2.47, 2.52, r)) * 0.94;
  float aRing = smoothstep(2.47, 2.55, r) * (1.0 - smoothstep(2.86, 2.94, r)) * (0.42 + 0.18 * medRing + 0.14 * microRing) * streakB;
  float encke = 1.0 - exp(-((r - 2.76) * (r - 2.76)) * 1800.0) * 0.85;
  float fRing = exp(-((r - 3.01) * (r - 3.01)) * 2200.0) * 0.52 * fClump;

  float opacity = clamp(((cRing + bRing + aRing) * cassini * encke + fRing) * edgeEnv, 0.0, 0.92);
  if (opacity <= 0.005) return vec4(0.0);

  // True geometric planet shadow cast onto the far side of the ring
  float alongL = dot(rPos, moonLightDir);
  float shadow = 1.0;
  if (alongL < 0.0) {
    vec3 perp = rPos - moonLightDir * alongL;
    float pDist = length(perp);
    shadow = mix(0.09, 1.0, smoothstep(0.92, 1.08, pDist));
  }

  // Authentic icy-champagne, cream-silver & dusty taupe ring coloration with subtle rotating glint
  vec3 tintC = vec3(0.56, 0.50, 0.44);
  vec3 tintB = mix(vec3(0.96, 0.89, 0.78), vec3(1.18, 1.10, 0.96), medRing * 0.55 + microRing * 0.25 + (streakA - 0.72) * 0.7);
  vec3 tintA = mix(vec3(0.76, 0.80, 0.88), vec3(0.98, 0.96, 0.92), medRing * 0.45 + (streakB - 0.78) * 0.8);
  vec3 ringCol = tintC * cRing + tintB * bRing + tintA * aRing + vec3(1.08, 1.00, 0.92) * fRing;
  ringCol /= max(cRing + bRing + aRing + fRing, 0.001);

  // Redden gently near the desert horizon to match the rising/setting moon
  ringCol = mix(ringCol, ringCol * vec3(1.18, 0.84, 0.60), moonRed * 0.68);
  float lit = (0.72 + 0.28 * abs(dot(rN, moonLightDir))) * shadow * moonLumMask;
  return vec4(ringCol * lit * 0.98, opacity);
}

// Huge, photorealistic desert Moon with rotating concentric Jupiter/Saturn-style rings,
// proper front/back depth sorting, planet shadow on the rings, and cratered 3D relief.
float evalRingedMoon(vec3 dir, inout vec3 sky, float time) {
  if (uMoonDir.y <= -0.09) return 1.0;

  const float MOON_RADIUS = ${SKY_CONFIG.moonRadiusRad.toFixed(3)}; // ~2.8x larger dramatic desert moon
  float mHorizFade = smoothstep(-0.04, 0.06, dir.y) * smoothstep(-0.07, 0.05, uMoonDir.y);
  if (mHorizFade <= 0.003) return 1.0;

  float dC = 1.0 / sin(MOON_RADIUS);
  vec3 C = uMoonDir * dC;
  float b = dot(dir, C);
  if (b <= 0.0) return 1.0;

  // Exact branchless orbital frame locked perpendicular to the moon's 360° great circle
  // (max |uMoonDir . ORBIT_N| < 2e-16 across all 24 hours — ZERO snap-flips ever!)
  const vec3 ORBIT_N = vec3(${ORBIT_N.x.toFixed(6)}, ${ORBIT_N.y.toFixed(6)}, ${ORBIT_N.z.toFixed(6)});
  vec3 mRight = ORBIT_N;
  vec3 mUp = normalize(cross(uMoonDir, mRight));

  // Ring plane gently rolls & breathes smoothly over time while ringlets orbit inside it
  float ringRoll = -0.34 + (uSkyMood.z * 0.16) + time * 0.048;
  float ringTilt = 0.42 + fract(uSkySeed2.x * 0.37) * 0.14 + sin(time * 0.17) * 0.045;
  vec3 rAxisX0 = normalize(mRight * cos(ringRoll) + mUp * sin(ringRoll));
  vec3 rAxisY0 = normalize(-mRight * sin(ringRoll) + mUp * cos(ringRoll));
  vec3 rN = normalize(rAxisY0 * cos(ringTilt) - uMoonDir * sin(ringTilt));
  vec3 rAxisY = normalize(cross(rN, rAxisX0));

  // Ray-sphere intersection (moon radius = 1.0 in local units)
  float sphDisc = b * b - (dC * dC - 1.0);
  bool hitSphere = sphDisc >= 0.0;
  float tSphere = hitSphere ? (b - sqrt(max(sphDisc, 0.0))) : 1e9;

  // Ray-plane intersection for concentric planetary ring
  float rDenom = dot(dir, rN);
  float tRing = abs(rDenom) > 0.0002 ? (dot(C, rN) / rDenom) : -1.0;
  bool hitRing = false;
  vec3 rPos = vec3(0.0);
  float rDist = 0.0;
  if (tRing > 0.0) {
    rPos = dir * tRing - C;
    rDist = length(rPos);
    hitRing = (rDist >= 1.44 && rDist <= 3.12);
  }

  if (!hitSphere && !hitRing) return 1.0;

  float moonRed = 1.0 - smoothstep(0.0, 0.18, uMoonDir.y);
  float skyLum = dot(sky, vec3(0.2126, 0.7152, 0.0722));
  float veil = smoothstep(0.07, 0.42, skyLum);

  // Subtle off-axis solar illumination gives craters and maria crisp 3D relief
  vec3 lightDir = normalize(mRight * 0.42 + mUp * 0.24 - uMoonDir * 0.87);

  vec4 ringSample = hitRing
    ? evalRingBandColor(rDist, rPos, rAxisX0, rAxisY, rN, lightDir, moonRed, 1.0, time)
    : vec4(0.0);
  float starPass = 1.0;

  // 1. Back half of planetary ring (drawn BEHIND the lunar sphere)
  if (hitRing && tRing >= tSphere && ringSample.a > 0.004) {
    vec3 rCol = mix(ringSample.rgb, ringSample.rgb * 0.8 + sky * 0.45, veil);
    float rAlpha = ringSample.a * mHorizFade * mix(1.0, 0.62, veil);
    sky = mix(sky, rCol, rAlpha);
    starPass *= (1.0 - rAlpha);
  }

  // 2. High-detail cratered lunar sphere
  if (hitSphere) {
    vec3 hitP = dir * tSphere - C;
    vec3 nWorld = normalize(hitP);
    vec3 nLocal = vec3(dot(nWorld, mRight), dot(nWorld, mUp), dot(nWorld, -uMoonDir));

    // Gently rotated local texture seed so craters & maria feel freshly unique each visit
    vec3 mSeed = vec3(uSkySeed.x * 0.04, uSkySeed.y * 0.04, uSkySeed.z * 0.04);
    float mariaFbm = mwFbm(nLocal * 2.15 + mSeed);
    float mariaFine = cNoise3(nLocal * 6.8 - mSeed * 0.7);
    float highlands = smoothstep(0.32, 0.68, mariaFbm * 0.78 + mariaFine * 0.30);

    // Subtle Tycho-like bright ejecta rays radiating from a crater on the southern limb
    vec3 rayCenter = normalize(vec3(0.18, -0.58, 0.79));
    float rayAng = acos(clamp(dot(nLocal, rayCenter), -1.0, 1.0));
    vec2 rayDelta = nLocal.xy - rayCenter.xy;
    float rayAz = dot(rayDelta, rayDelta) > 0.000001 ? atan(rayDelta.y, rayDelta.x) : 0.0;
    float rayPattern = pow(max(0.5 + 0.5 * sin(rayAz * 19.0 + cNoise3(nLocal * 9.0) * 2.5), 0.0001), 4.0);
    float ejecta = exp(-rayAng * 4.5) * rayPattern * 0.16;

    // Multi-scale impact crater relief & finite-difference micro-bump
    float cH = lunarCraterHeight(nLocal);
    float cHX = lunarCraterHeight(normalize(nLocal + vec3(0.015, 0.0, 0.0)));
    float cHY = lunarCraterHeight(normalize(nLocal + vec3(0.0, 0.015, 0.0)));
    vec3 nPerturb = normalize(nWorld + mRight * ((cH - cHX) * 3.4) + mUp * ((cH - cHY) * 3.4));

    // Regolith albedo: dark basaltic maria vs pale dusty silver highlands
    vec3 mareCol = vec3(0.42, 0.43, 0.48);
    vec3 highCol = vec3(0.96, 0.94, 0.92);
    vec3 regolith = mix(mareCol, highCol, highlands) + vec3(ejecta);
    regolith *= clamp(0.88 + cNoise3(nLocal * 28.0) * 0.16 + cH * 0.38, 0.62, 1.18);

    // Diffuse Lommel-Seeliger-like lunar shading + subtle cool earthshine along shadowed rim
    float ndl = max(dot(nPerturb, lightDir), 0.0);
    float lommel = smoothstep(0.0, 0.85, ndl) * 0.86 + 0.14;
    float limb = clamp(nLocal.z, 0.0, 1.0);
    float limbShade = 0.72 + 0.28 * sqrt(limb);

    vec3 moonHigh = vec3(1.18, 1.24, 1.38);
    vec3 moonLow  = vec3(1.42, 0.95, 0.64);
    vec3 moonTint = mix(moonHigh, moonLow, moonRed * 0.74);

    // Subtle soft edge anti-aliasing around the sphere silhouette
    float rimAA = smoothstep(0.0, 0.045, limb);
    vec3 earthshine = vec3(0.055, 0.082, 0.135) * (1.0 - smoothstep(0.0, 0.35, ndl)) * (1.0 - moonRed * 0.6);
    vec3 moonBase = regolith * moonTint * lommel * limbShade + earthshine;

    // Gentle atmospheric veil when rising/setting inside bright twilight sky
    vec3 moonCol = mix(moonBase, moonBase * 0.85 + sky * 0.46, veil * 0.9);
    float mAlpha = rimAA * mHorizFade;
    sky = mix(sky, moonCol, mAlpha);
    starPass *= (1.0 - mAlpha);
  }

  // 3. Front half of planetary ring (sweeping cleanly IN FRONT of the lunar sphere!)
  if (hitRing && tRing < tSphere && ringSample.a > 0.004) {
    vec3 rCol = mix(ringSample.rgb, ringSample.rgb * 0.8 + sky * 0.45, veil);
    float rAlpha = ringSample.a * mHorizFade * mix(1.0, 0.62, veil);
    sky = mix(sky, rCol, rAlpha);
    starPass *= (1.0 - rAlpha);
  }

  return starPass;
}

`;
