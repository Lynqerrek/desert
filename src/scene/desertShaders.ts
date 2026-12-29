import { DESERT_NOISE_GLSL } from './desertNoise';

const DUSK_ATMOSPHERE_GLSL = /* glsl */ `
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

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 linearToSrgb(vec3 col) {
  vec3 c = max(col, vec3(0.0));
  return mix(
    c * 12.92,
    1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), c)
  );
}

float ditherHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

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

  float vOff = (h - 0.075) * (1.0 / 0.072);
  float venusBand = exp(-(vOff * vOff)) * antiSun;
  horizonBand += uVenusCol * venusBand * 0.48;

  float earthShadow = (1.0 - smoothstep(0.0, 0.055, h)) * antiSun;
  horizonBand = mix(horizonBand, uEarthShadowCol, earthShadow * 0.65);

  float horizonMix = exp(-h * 5.6);
  sky = mix(sky, horizonBand, horizonMix);

  float sdPos = max(sunDot, 0.0);
  float sd2 = sdPos * sdPos;
  float sd4 = sd2 * sd2;
  float sd8 = sd4 * sd4;
  float sd16 = sd8 * sd8;
  float mieWide = sd4 * exp(-h * 3.3) * (0.55 + 0.45 * lowSunFactor);
  float mieTight = (sd16 * sd4 * sd2) * exp(-h * 6.4);
  sky += uMieWideCol * mieWide * 0.58;
  sky += uMieTightCol * mieTight * 0.72;

  float dustApron = exp(-h * 17.5);
  vec3 apronCol = mix(uApronAntiCol, uApronSunCol, pow(max(sunSide, 0.0001), 1.55));
  sky = mix(sky, apronCol, dustApron * 0.62);

  if (includeSunDisc) {
    float sunHorizFade = smoothstep(-0.08, 0.03, uSunDir.y);
    if (sunHorizFade > 0.005) {
      float sunAngle = acos(clamp(sunDot, -1.0, 1.0));
      float discRadius = 0.029;
      float disc = 1.0 - smoothstep(discRadius * 0.72, discRadius * 1.12, sunAngle);
      float innerRatio = sunAngle * (1.0 / discRadius);
      float innerLimb = clamp(1.0 - innerRatio * innerRatio, 0.0001, 1.0);
      float hazeAtten = smoothstep(-0.02, 0.16, d.y);
      vec3 sunCol = mix(uSunDiscLowCol, uSunDiscHighCol, pow(innerLimb, 0.6));
      sky += sunCol * disc * (0.45 + 0.55 * hazeAtten) * sunHorizFade;

      float corona = exp(-sunAngle * 14.0) * (0.55 + 0.45 * hazeAtten);
      sky += uCoronaCol * corona * 0.46 * sunHorizFade;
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

float cHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float cNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x),
    mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float cFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  // Precomputed mat2(0.80, 0.60, -0.60, 0.80) * 2.07
  const mat2 rotStep = mat2(1.656, 1.242, -1.242, 1.656);
  for (int i = 0; i < 5; i++) {
    v += a * cNoise(p);
    p = rotStep * p + vec2(13.1, 7.7);
    a *= 0.48;
  }
  return v;
}

float cHash3(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

float cNoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);

  float n000 = cHash3(i);
  float n100 = cHash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = cHash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = cHash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = cHash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = cHash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = cHash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = cHash3(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);

  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

float cloudShapeFbm(vec3 p) {
  float v = 0.0;
  v += 0.56 * cNoise3(p);
  p = p * 2.07 + vec3(11.3, 5.7, -8.9);
  v += 0.29 * cNoise3(p);
  p = p * 2.13 + vec3(-6.4, 9.1, 13.7);
  v += 0.15 * cNoise3(p);
  return v;
}

float henyeyGreenstein(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.0001);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
}

// Curved-Earth atmospheric cloud shell constants (dimensionless units)
const float CLOUD_EARTH_R = 45.0;
const float CLOUD_BASE_R = 46.85;
const float CLOUD_TOP_R = 49.35;
const float CLOUD_THICK = CLOUD_TOP_R - CLOUD_BASE_R;
const float CLOUD_BASE_D2 = CLOUD_BASE_R * CLOUD_BASE_R - CLOUD_EARTH_R * CLOUD_EARTH_R;
const float CLOUD_TOP_D2 = CLOUD_TOP_R * CLOUD_TOP_R - CLOUD_EARTH_R * CLOUD_EARTH_R;

float sampleVolumetricDensity(vec3 pos, vec2 windDrift, float baseThresh, float time, bool withDetail) {
  float r = length(pos);
  float h = (r - CLOUD_BASE_R) / CLOUD_THICK;
  if (h <= 0.0 || h >= 1.0) return 0.0;

  // Rounded cumulus vertical profile: flatter sunlit bases, billowing cauliflower tops
  float botFade = smoothstep(0.0, 0.16, h);
  float topFade = smoothstep(1.0, 0.28, h);
  float heightEnv = botFade * topFade;

  // Gentle, steady wind shear along prevailing wind direction (no jittery gust wobble)
  float shearMag = 0.24 + clamp(uWindSpeed, 0.0, 3.0) * 0.045;
  vec2 shearXZ = uWindDir * (shearMag * h);

  // Imperceptibly slow thermal evolution so clouds billow and reshape gracefully over minutes
  float evolveY = time * 0.0038;
  vec3 sampleP = vec3(
    pos.x * 0.25 + windDrift.x + shearXZ.x,
    pos.y * 0.38 + evolveY,
    pos.z * 0.25 + windDrift.y + shearXZ.y
  );

  // Slow-drifting regional weather map keeps open sky bays beside cohesive cloud banks
  float macro = cNoise3(vec3(pos.xz * 0.056 + windDrift * 0.32, 2.3 + time * 0.0022));
  float localThresh = baseThresh + (0.52 - macro) * 0.15;

  float base = cloudShapeFbm(sampleP);
  float shape = clamp((base - localThresh) / 0.19, 0.0, 1.0);
  shape *= heightEnv;
  if (shape <= 0.003) return 0.0;

  if (withDetail) {
    // Calm slow cauliflower edge detail (zero flickering)
    vec3 detailP = sampleP * 2.95 + vec3(
      windDrift.x * 0.65,
      4.7 + time * 0.0055,
      windDrift.y * 0.65
    );
    float erode = cNoise3(detailP);
    float erodeWeight = mix(0.30, 0.15, h) * (1.0 - shape * 0.56);
    shape = max(0.0, shape - erode * erodeWeight);
  }

  return shape * (0.80 + 0.50 * h);
}

vec4 evalVolumetricClouds(vec3 dir, vec3 skyHazeNoDisc, float jitter) {
  float b = CLOUD_EARTH_R * dir.y;
  float tStart = sqrt(b * b + CLOUD_BASE_D2) - b;
  float tEnd = sqrt(b * b + CLOUD_TOP_D2) - b;
  float marchDist = min(tEnd - tStart, 8.6);
  if (marchDist <= 0.05) return vec4(0.0);

  // Balanced desert cloud thresholds: randomized weather per visit + gentle breathing
  float baseThresh = mix(0.548, 0.490, smoothstep(0.14, 0.38, uCloudOpacity)) + uCloudBias;
  baseThresh += 0.052 * uNightAmount;

  // Serene, realistic wind drift coupled to integrated wind velocity + per-visit cloud seed
  vec2 windDrift = uWindOffset * 0.0065 + uCloudSeed;

  // Keep twilight cloud tops catching warm alpenglow even as the sun dips slightly below the horizon
  vec3 sunLitDir = normalize(vec3(uSunDir.x, max(uSunDir.y, 0.06), uSunDir.z));
  vec3 activeLightDir = normalize(mix(sunLitDir, uMoonDir, smoothstep(0.32, 0.88, uNightAmount)));

  float cosTheta = dot(dir, activeLightDir);
  float hgFwd = henyeyGreenstein(cosTheta, 0.66);
  float hgBack = henyeyGreenstein(cosTheta, -0.22);
  float phase = clamp(mix(hgBack, hgFwd, 0.70) * 1.38 + 0.46, 0.40, 1.95);
  float ct = max(cosTheta, 0.0);
  float ct2 = ct * ct;
  float silverLining = (ct2 * ct2 * ct2) * (1.0 - 0.58 * uNightAmount);

  // Balanced multi-bounce sky ambient (blended instead of over-summed so midday bellies stay natural)
  vec3 skyTopHint = uUpperSkyCol * 0.80 + uMidSkyCol * 0.32;
  vec3 ambientTop = mix(uCloudCoolCol, skyTopHint, 0.42);
  vec3 ambientBot = uCloudCoolCol * 0.68 + mix(uWarmHorizonCol, uEarthShadowCol, uNightAmount * 0.78) * 0.14;

  const int STEPS = 16;
  float dt = marchDist / float(STEPS);
  float t = tStart + dt * jitter;

  vec3 accumCol = vec3(0.0);
  float trans = 1.0;

  // Strong optical extinction inside cumulus cores so thick clouds genuinely block the sun & moon discs
  float densityScale = mix(1.38, 1.98, smoothstep(0.14, 0.38, uCloudOpacity));
  densityScale *= mix(1.0, 0.72, uNightAmount * 0.55);

  for (int i = 0; i < STEPS; i++) {
    vec3 pos = vec3(0.0, CLOUD_EARTH_R, 0.0) + dir * t;
    float dens = sampleVolumetricDensity(pos, windDrift, baseThresh, uTime, true);

    if (dens > 0.004) {
      float h = clamp((length(pos) - CLOUD_BASE_R) / CLOUD_THICK, 0.0, 1.0);

      // 3-tap directional light march for authentic self-shadowing & bright rim glow
      float lightTau = 0.0;
      lightTau += sampleVolumetricDensity(pos + activeLightDir * 0.34, windDrift, baseThresh, uTime, false) * 0.36;
      lightTau += sampleVolumetricDensity(pos + activeLightDir * 0.88, windDrift, baseThresh, uTime, false) * 0.54;
      lightTau += sampleVolumetricDensity(pos + activeLightDir * 1.72, windDrift, baseThresh, uTime, false) * 0.84;

      float lightTrans = exp(-lightTau * 2.15);
      // Beer-Powder term boosts sunlit billowing edges while keeping dense sun-blocking bellies dark
      float powder = 1.0 - exp(-lightTau * 3.1 + 0.12);
      float directLit = lightTrans * mix(0.76, 0.56 + 0.90 * powder, 0.68) * phase;

      vec3 directCol = mix(uCloudWarmCol, uCloudEdgeCol, clamp(silverLining * 0.82 + h * 0.25, 0.0, 1.0));
      directCol *= mix(1.0, 0.72, uNightAmount * 0.65);

      float bounceAO = mix(0.42, 1.0, h) * (0.60 + 0.40 * exp(-dens * 1.65));
      vec3 ambient = mix(ambientBot, ambientTop, smoothstep(0.05, 0.86, h)) * bounceAO;

      // Rim glow attenuates strongly inside thick cores (dens) so the sun only silvers thin edges
      float rimGlow = exp(-dens * 3.8) * silverLining * lightTrans * 0.82;
      vec3 sampleCol = ambient + directCol * directLit * 0.88 + uCloudEdgeCol * rimGlow;

      float stepExt = dens * densityScale * dt * 2.15;
      float stepTrans = exp(-stepExt);
      float alpha = 1.0 - stepTrans;

      accumCol += trans * sampleCol * alpha;
      trans *= stepTrans;
      if (trans < 0.015) break;
    }
    t += dt;
  }

  float rawAlpha = clamp(1.0 - trans, 0.0, 1.0);
  if (rawAlpha <= 0.002) return vec4(0.0);

  // Aerial perspective blends scattered cloud COLOR toward disc-free atmosphere haze ONLY —
  // never leaking the background sun disc through opaque cloud transmittance!
  float horizonFade = smoothstep(0.008, 0.095, dir.y);
  float distFade = exp(-max(0.0, tStart - 2.2) * 0.068);
  vec3 cloudRgb = accumCol / max(rawAlpha, 0.0001);
  cloudRgb = mix(skyHazeNoDisc, cloudRgb, 0.36 + 0.64 * distFade);

  // Full optical occlusion so thick clouds cleanly block the sun, moon, Milky Way & stars
  float finalAlpha = clamp(rawAlpha * horizonFade, 0.0, 1.0);
  return vec4(cloudRgb, finalAlpha);
}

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
  const float R_INNER = 1.44;
  const float R_OUTER = 3.12;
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

  const float MOON_RADIUS = 0.068; // ~2.8x larger dramatic desert moon
  float mHorizFade = smoothstep(-0.04, 0.06, dir.y) * smoothstep(-0.07, 0.05, uMoonDir.y);
  if (mHorizFade <= 0.003) return 1.0;

  float dC = 1.0 / sin(MOON_RADIUS);
  vec3 C = uMoonDir * dC;
  float b = dot(dir, C);
  if (b <= 0.0) return 1.0;

  // Exact branchless orbital frame locked perpendicular to the moon's 360° great circle
  // (max |uMoonDir . ORBIT_N| < 2e-16 across all 24 hours — ZERO snap-flips ever!)
  const vec3 ORBIT_N = vec3(-0.543402, 0.349467, 0.763274);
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
        float baseThresh = mix(0.548, 0.490, smoothstep(0.14, 0.38, uCloudOpacity)) + uCloudBias;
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

/**
 * Wind-aligned unified continuous infinite desert mesh vertex shader.
 * Aligning the grid's rows closely with the prevailing dune direction prevents
 * diagonal sawtooth triangle teeth across sweeping crests.
 */
export const TERRAIN_VERTEX_SHADER = /* glsl */ `
precision highp float;

// position.x and position.z store exact integer clipmap grid indices in [-HALF_N, +HALF_N].
uniform vec2 uTerrainOffset;   // World XZ snapped to integer multiples of 2 * uCellStep
uniform vec2 uSnapUV;          // Same snap expressed in wind-aligned (u, v) coordinates
uniform vec2 uCamXZ;           // Continuous camera XZ for seamless ring-independent LOD
uniform vec2 uCamUV;           // Continuous camera (u, v) for zero-snap Hoppe-Losasso geomorphing
uniform float uCellStep;       // World spacing of this clipmap level (0.5, 1, 2, 4, 8, 16, 32 m)
uniform float uHasParent;      // 1.0 for levels 0..5, 0.0 for outermost level 6

out vec3 vWorldPos;
out float vCamDist;
out float vCamXZDist;

${DESERT_NOISE_GLSL}

void main() {
  vec2 wDir = WIND_DIR_N;
  vec2 wPerp = WIND_PERP_N;

  // Convert integer grid index (ix, iz) into wind-aligned local meters, then world XZ.
  vec2 idx = position.xz;
  vec2 alignedLocal = idx * uCellStep;
  vec2 worldXZ = alignedLocal.x * wDir + alignedLocal.y * wPerp + uTerrainOffset;

  // Continuous horizontal distance shared identically by every clipmap level so
  // ring boundaries NEVER create height jumps, seams, or popping.
  vec2 worldUV = alignedLocal + uSnapUV;
  vec2 relUV = abs(worldUV - uCamUV);
  float hDist = length(relUV);

  // True continuous Hoppe-Losasso geomorphing keyed to camera-relative world distance
  // (NOT snapped grid index!) so vertices NEVER jump when snapU shifts by 2*cellStep:
  // - Always 0.0 everywhere touching child cutout (max dCheb <= 42 < 44)
  // - Always 1.0 at every outer border vertex (min dCheb >= 79)
  // - Silky-smooth 35-cell C2 quintic transition in between.
  float dCheb = max(relUV.x, relUV.y) / uCellStep;
  float mt = clamp((dCheb - 44.0) / 35.0, 0.0, 1.0);
  float morph = uHasParent * mt * mt * mt * (mt * (mt * 6.0 - 15.0) + 10.0);

  float h = 0.0;
  vec2 parity = mod(abs(idx), 2.0);
  float oddX = step(0.5, parity.x);
  float oddZ = step(0.5, parity.y);
  bool isOdd = oddX > 0.5 || oddZ > 0.5;

  if (!(morph > 0.9999 && isOdd)) {
    h = sampleDesertHeightDist(worldXZ, hDist);
  }

  if (morph > 0.0001 && isOdd) {
    float hCoarse = 0.0;
    if (oddX > 0.5 && oddZ < 0.5) {
      // Odd X, even Z -> midpoint along parent horizontal edge (wDir)
      vec2 w0 = worldXZ - wDir * uCellStep;
      vec2 w1 = worldXZ + wDir * uCellStep;
      float h0 = sampleDesertHeightDist(w0, length(w0 - uCamXZ));
      float h1 = sampleDesertHeightDist(w1, length(w1 - uCamXZ));
      hCoarse = 0.5 * (h0 + h1);
    } else if (oddX < 0.5 && oddZ > 0.5) {
      // Even X, odd Z -> midpoint along parent vertical edge (wPerp)
      vec2 w0 = worldXZ - wPerp * uCellStep;
      vec2 w1 = worldXZ + wPerp * uCellStep;
      float h0 = sampleDesertHeightDist(w0, length(w0 - uCamXZ));
      float h1 = sampleDesertHeightDist(w1, length(w1 - uCamXZ));
      hCoarse = 0.5 * (h0 + h1);
    } else {
      // Odd X, odd Z -> midpoint along exact enclosing parent quad diagonal
      vec2 pIdx = floor((uSnapUV / (2.0 * uCellStep)) + (idx - 1.0) * 0.5 + 0.5);
      float pParity = mod(abs(pIdx.x + pIdx.y), 2.0);
      if (pParity < 0.5) {
        // Diagonal (ix+1, iz-1) -- (ix-1, iz+1)
        vec2 w0 = worldXZ + (wDir - wPerp) * uCellStep;
        vec2 w1 = worldXZ + (-wDir + wPerp) * uCellStep;
        float h0 = sampleDesertHeightDist(w0, length(w0 - uCamXZ));
        float h1 = sampleDesertHeightDist(w1, length(w1 - uCamXZ));
        hCoarse = 0.5 * (h0 + h1);
      } else {
        // Diagonal (ix-1, iz-1) -- (ix+1, iz+1)
        vec2 w0 = worldXZ + (-wDir - wPerp) * uCellStep;
        vec2 w1 = worldXZ + (wDir + wPerp) * uCellStep;
        float h0 = sampleDesertHeightDist(w0, length(w0 - uCamXZ));
        float h1 = sampleDesertHeightDist(w1, length(w1 - uCamXZ));
        hCoarse = 0.5 * (h0 + h1);
      }
    }
    h = morph > 0.9999 ? hCoarse : mix(h, hCoarse, morph);
  }

  vec3 worldPos = vec3(worldXZ.x, h, worldXZ.y);
  vWorldPos = worldPos;
  vCamDist = length(worldPos - cameraPosition);
  vCamXZDist = hDist;

  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

/**
 * Full-PBR + Stacked Parallax Depth infinite desert fragment shader (GLSL ES 3.00).
 *
 * Keeps the exact beloved Version 1 dune silhouette, colors, and sand texture style,
 * upgraded with:
 * 1. Multi-layer Parallax Offset Mapping across 3 stacked sand strata:
 *    - Deep base stratum: secondary coarse sand waves (deepest parallax shift)
 *    - Mid stacked ripple sheet: sharp asymmetric wind ripples (mid parallax shift + self-shadowing)
 *    - Top silica grain & micro-dust film: crisp quartz grains & glints floating atop crests
 * 2. Physically Based Sand BRDF:
 *    - Per-texel Roughness map (smoother wind-packed crests vs rougher porous troughs)
 *    - Dielectric F0=0.04 Cook-Torrance GGX specular + dusk sky Fresnel sheen
 *    - Energy-conserving Oren-Nayar powdery diffuse reflectance
 *    - Micro-ripple self-shadowing from the low grazing dusk sun
 * 3. Distance-matched cusp epsilon in `evalMacroNormal` matching the vertex shader identically.
 */
export const TERRAIN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uPrimaryRippleMap;
uniform sampler2D uSecondaryRippleMap;
uniform sampler2D uGrainDetailMap;
uniform sampler2D uSandColorMap;
#ifdef ENABLE_TRACKS
uniform sampler2D uTrackMap;
uniform sampler2D uTrackMask;
uniform vec2 uTrackCenter;
uniform float uTrackSpan;
uniform float uTrackTexel;
uniform float uTrackRelief;
#endif
uniform vec3 uLightDir;
uniform vec3 uDirectLightCol;
uniform vec3 uSkyFillZenith;
uniform vec3 uSkyFillHorizon;
uniform vec3 uSandBounceCol;
uniform vec3 uRimScatterCol;
uniform vec3 uGlintCol;
uniform vec3 uFogGlazeCol;
uniform float uFogDensityScale;
uniform float uTime;
#ifdef ENABLE_CUTOUT
uniform vec4 uCutoutRect; // (minU, minV, maxU, maxV) of child clipmap level in wind-aligned meters
#endif

in vec3 vWorldPos;
in float vCamDist;
in float vCamXZDist;
out vec4 fragColor;

${DESERT_NOISE_GLSL}
${DUSK_ATMOSPHERE_GLSL}

const float PI = 3.14159265359;

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

mat2 rot2(float a) {
  float c = cos(a);
  float s = sin(a);
  return mat2(c, -s, s, c);
}

void triangleGrid(vec2 uv, out float w1, out float w2, out float w3, out vec2 id1, out vec2 id2, out vec2 id3) {
  vec2 skewed = vec2(uv.x - 0.577350269 * uv.y, 1.154700538 * uv.y) * 1.15;
  vec2 base = floor(skewed);
  vec2 f = fract(skewed);

  float barX = 1.0 - f.x - f.y;
  if (barX >= 0.0) {
    id1 = base;
    id2 = base + vec2(1.0, 0.0);
    id3 = base + vec2(0.0, 1.0);
    w1 = barX;
    w2 = f.x;
    w3 = f.y;
  } else {
    id1 = base + vec2(1.0, 1.0);
    id2 = base + vec2(1.0, 0.0);
    id3 = base + vec2(0.0, 1.0);
    w1 = -barX;
    w2 = 1.0 - f.y;
    w3 = 1.0 - f.x;
  }

  vec3 wb = pow(max(vec3(w1, w2, w3), vec3(0.0)), vec3(3.2));
  float invSum = 1.0 / max(wb.x + wb.y + wb.z, 0.0001);
  w1 = wb.x * invSum;
  w2 = wb.y * invSum;
  w3 = wb.z * invSum;
}

struct StochasticBasis {
  float w1, w2, w3; // Pre-normalized over active corners (w > 0.015)
  vec2 off1, off2, off3;
  mat2 sr1, sr2, sr3;
  mat2 ir1, ir2, ir3;
};

StochasticBasis buildStochasticBasis(vec2 uv, float maxAngleRad, float scaleJitter) {
  StochasticBasis b;
  float w1, w2, w3;
  vec2 id1, id2, id3;
  triangleGrid(uv, w1, w2, w3, id1, id2, id3);

  float a1 = 0.0, a2 = 0.0, a3 = 0.0;
  float wSum = 0.0;
  if (w1 > 0.015) {
    vec2 h1 = hash22(id1 + vec2(1.7, 9.2));
    a1 = (h1.x - 0.5) * 2.0 * maxAngleRad;
    float sc1 = 1.0 + (h1.y - 0.5) * scaleJitter;
    mat2 r1 = rot2(a1);
    b.sr1 = r1 * sc1;
    b.ir1 = transpose(r1) * sc1;
    b.off1 = h1 * 17.31;
    wSum += w1;
  } else {
    w1 = 0.0;
  }
  if (w2 > 0.015) {
    vec2 h2 = hash22(id2 + vec2(1.7, 9.2));
    a2 = (h2.x - 0.5) * 2.0 * maxAngleRad;
    float sc2 = 1.0 + (h2.y - 0.5) * scaleJitter;
    mat2 r2 = rot2(a2);
    b.sr2 = r2 * sc2;
    b.ir2 = transpose(r2) * sc2;
    b.off2 = h2 * 17.31;
    wSum += w2;
  } else {
    w2 = 0.0;
  }
  if (w3 > 0.015) {
    vec2 h3 = hash22(id3 + vec2(1.7, 9.2));
    a3 = (h3.x - 0.5) * 2.0 * maxAngleRad;
    float sc3 = 1.0 + (h3.y - 0.5) * scaleJitter;
    mat2 r3 = rot2(a3);
    b.sr3 = r3 * sc3;
    b.ir3 = transpose(r3) * sc3;
    b.off3 = h3 * 17.31;
    wSum += w3;
  } else {
    w3 = 0.0;
  }

  float invW = 1.0 / max(wSum, 0.0001);
  b.w1 = w1 * invW;
  b.w2 = w2 * invW;
  b.w3 = w3 * invW;
  return b;
}

float sampleStochasticHeightPrexform(
  sampler2D tex,
  StochasticBasis b,
  vec2 uv1,
  vec2 uv2,
  vec2 uv3,
  float lod
) {
  float sum = 0.0;
  if (b.w1 > 0.0) sum += textureLod(tex, uv1, lod).b * b.w1;
  if (b.w2 > 0.0) sum += textureLod(tex, uv2, lod).b * b.w2;
  if (b.w3 > 0.0) sum += textureLod(tex, uv3, lod).b * b.w3;
  return sum;
}

vec4 sampleStochasticNormalPrexform(
  sampler2D tex,
  StochasticBasis b,
  vec2 uv1,
  vec2 uv2,
  vec2 uv3,
  vec2 dx,
  vec2 dy
) {
  vec2 nSum = vec2(0.0);
  float hSum = 0.0;
  float aSum = 0.0;
  float normSq = 0.0;

  if (b.w1 > 0.0) {
    vec4 t1 = textureGrad(tex, uv1, b.sr1 * dx, b.sr1 * dy);
    nSum += (b.ir1 * (t1.rg * 2.0 - 1.0)) * b.w1;
    hSum += t1.b * b.w1;
    aSum += t1.a * b.w1;
    normSq += b.w1 * b.w1;
  }
  if (b.w2 > 0.0) {
    vec4 t2 = textureGrad(tex, uv2, b.sr2 * dx, b.sr2 * dy);
    nSum += (b.ir2 * (t2.rg * 2.0 - 1.0)) * b.w2;
    hSum += t2.b * b.w2;
    aSum += t2.a * b.w2;
    normSq += b.w2 * b.w2;
  }
  if (b.w3 > 0.0) {
    vec4 t3 = textureGrad(tex, uv3, b.sr3 * dx, b.sr3 * dy);
    nSum += (b.ir3 * (t3.rg * 2.0 - 1.0)) * b.w3;
    hSum += t3.b * b.w3;
    aSum += t3.a * b.w3;
    normSq += b.w3 * b.w3;
  }

  float rawVar = 1.0 / sqrt(max(normSq, 0.333));
  float varBoost = mix(1.0, rawVar, 0.55);
  return vec4(nSum * varBoost, hSum, aSum);
}

vec4 sampleStochasticNormalMap(
  sampler2D tex,
  vec2 uv,
  vec2 dx,
  vec2 dy,
  float maxAngleRad,
  float scaleJitter
) {
  StochasticBasis b = buildStochasticBasis(uv, maxAngleRad, scaleJitter);
  vec2 uv1 = b.w1 > 0.0 ? b.sr1 * uv + b.off1 : vec2(0.0);
  vec2 uv2 = b.w2 > 0.0 ? b.sr2 * uv + b.off2 : vec2(0.0);
  vec2 uv3 = b.w3 > 0.0 ? b.sr3 * uv + b.off3 : vec2(0.0);
  return sampleStochasticNormalPrexform(tex, b, uv1, uv2, uv3, dx, dy);
}

vec3 sampleStochasticColorMap(sampler2D tex, vec2 uv, vec2 dx, vec2 dy) {
  float w1, w2, w3;
  vec2 id1, id2, id3;
  triangleGrid(uv, w1, w2, w3, id1, id2, id3);

  vec3 colSum = vec3(0.0);
  float wSum = 0.0;
  if (w1 > 0.015) {
    vec2 h1 = hash22(id1 + vec2(4.3, 2.9));
    mat2 sr1 = rot2(h1.x * 6.2831853) * (0.85 + h1.y * 0.32);
    colSum += textureGrad(tex, sr1 * uv + h1 * 11.7, sr1 * dx, sr1 * dy).rgb * w1;
    wSum += w1;
  }
  if (w2 > 0.015) {
    vec2 h2 = hash22(id2 + vec2(4.3, 2.9));
    mat2 sr2 = rot2(h2.x * 6.2831853) * (0.85 + h2.y * 0.32);
    colSum += textureGrad(tex, sr2 * uv + h2 * 11.7, sr2 * dx, sr2 * dy).rgb * w2;
    wSum += w2;
  }
  if (w3 > 0.015) {
    vec2 h3 = hash22(id3 + vec2(4.3, 2.9));
    mat2 sr3 = rot2(h3.x * 6.2831853) * (0.85 + h3.y * 0.32);
    colSum += textureGrad(tex, sr3 * uv + h3 * 11.7, sr3 * dx, sr3 * dy).rgb * w3;
    wSum += w3;
  }

  return colSum / max(wSum, 0.0001);
}

// Centered 3-tap equilateral stencil: exact zero-phase-shift macro normal AND centered height hC
// for reuse in macroShadow (25% fewer procedural heightfield evaluations per pixel).
vec3 evalMacroNormalAndCenter(
  vec2 w,
  float filterDist,
  float pixelFootprint,
  float fineFade,
  float tertDetail,
  float secDetail,
  out float outCenterH
) {
  float baseEps = clamp(0.18 + filterDist * 0.0018, 0.18, 1.8);
  float r = clamp(max(baseEps, pixelFootprint * 0.55), 0.38, 3.6);
  float h0 = sampleDesertHeightWeights(w + vec2(0.8660254, -0.5) * r, fineFade, tertDetail, secDetail);
  float h1 = sampleDesertHeightWeights(w + vec2(-0.8660254, -0.5) * r, fineFade, tertDetail, secDetail);
  float h2 = sampleDesertHeightWeights(w + vec2(0.0, 1.0) * r, fineFade, tertDetail, secDetail);
  outCenterH = (h0 + h1 + h2) * 0.3333333;
  return normalize(vec3((h1 - h0) * 1.7320508, 3.0 * r, h0 + h1 - 2.0 * h2));
}

// Fast cached-basis multi-step Parallax Occlusion Mapping (POM) with secant refinement.
// Pre-transforms UVs and step deltas ONCE so every loop iteration executes pure vector adds.
vec2 raymarchRipplePOMCached(
  sampler2D tex,
  StochasticBasis b,
  vec2 baseUV,
  inout vec2 uv1,
  inout vec2 uv2,
  inout vec2 uv3,
  float lod,
  vec3 Vts,
  float heightScale
) {
  float NdotV = clamp(abs(Vts.z), 0.18, 1.0);
  float layersF = mix(10.0, 5.0, NdotV);
  float layerDepth = 1.0 / layersF;
  vec2 totalDelta = -(Vts.xy / NdotV) * heightScale;
  float maxLen = heightScale * 3.0;
  float dLen = length(totalDelta);
  if (dLen > maxLen) {
    totalDelta *= maxLen / dLen;
  }
  vec2 deltaUV = totalDelta * layerDepth;

  vec2 d1 = b.w1 > 0.0 ? b.sr1 * deltaUV : vec2(0.0);
  vec2 d2 = b.w2 > 0.0 ? b.sr2 * deltaUV : vec2(0.0);
  vec2 d3 = b.w3 > 0.0 ? b.sr3 * deltaUV : vec2(0.0);

  vec2 curUV = baseUV;
  float curLayerDepth = 0.0;
  float curTexDepth = 1.0 - sampleStochasticHeightPrexform(tex, b, uv1, uv2, uv3, lod);

  float prevTexDepth = curTexDepth;
  vec2 prevUV = curUV;

  for (int i = 0; i < 10; i++) {
    if (float(i) >= layersF || curLayerDepth >= curTexDepth) break;
    prevUV = curUV;
    prevTexDepth = curTexDepth;
    curUV += deltaUV;
    uv1 += d1;
    uv2 += d2;
    uv3 += d3;
    curLayerDepth += layerDepth;
    curTexDepth = 1.0 - sampleStochasticHeightPrexform(tex, b, uv1, uv2, uv3, lod);
  }

  float afterDepth = curTexDepth - curLayerDepth;
  float beforeDepth = prevTexDepth - (curLayerDepth - layerDepth);
  float denom = afterDepth - beforeDepth;
  float weight = abs(denom) > 0.0001 ? clamp(afterDepth / denom, 0.0, 1.0) : 0.0;
  uv1 -= d1 * weight;
  uv2 -= d2 * weight;
  uv3 -= d3 * weight;
  return mix(curUV, prevUV, weight);
}

// Energy-conserving Oren-Nayar diffuse BRDF for powdery quartz sand
float orenNayarDiffuse(vec3 N, vec3 L, vec3 V, float roughness) {
  float s2 = roughness * roughness;
  float A = 1.0 - 0.5 * (s2 / (s2 + 0.33));
  float B = 0.45 * (s2 / (s2 + 0.09));

  float NdotL = clamp(dot(N, L), 0.0, 1.0);
  float NdotV = clamp(dot(N, V), 0.0, 1.0);

  vec3 lProj = L - N * NdotL;
  vec3 vProj = V - N * NdotV;
  float lLen = length(lProj);
  float vLen = length(vProj);

  float cosPhi = 0.0;
  if (lLen > 0.001 && vLen > 0.001) {
    cosPhi = max(0.0, dot(lProj / lLen, vProj / vLen));
  }

  float cosA = min(NdotL, NdotV);
  float cosB = max(NdotL, NdotV);
  float sinA = sqrt(max(0.0, 1.0 - cosA * cosA));
  float sinB = sqrt(max(0.0, 1.0 - cosB * cosB));
  return NdotL * (A + B * cosPhi * (sinA * sinB) / max(cosB, 0.0001));
}

// True PBR Cook-Torrance GGX specular lobe (dielectric F0 = 0.04 for quartz sand)
float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * denom * denom, 0.0001);
}

float geometrySmithGGX(float NdotV, float NdotL, float roughness) {
  float r = roughness + 1.0;
  float k = (r * r) / 8.0;
  float gV = NdotV / max(NdotV * (1.0 - k) + k, 0.0001);
  float gL = NdotL / max(NdotL * (1.0 - k) + k, 0.0001);
  return gV * gL;
}

vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  float x = clamp(1.0 - cosTheta, 0.0, 1.0);
  float x2 = x * x;
  return F0 + (1.0 - F0) * (x2 * x2 * x);
}

void main() {
  vec2 worldXZ = vWorldPos.xz;
  float dist = vCamDist;
  vec2 wDir = WIND_DIR_N;
  vec2 wPerp = WIND_PERP_N;

  // Precompute linear UV derivatives strictly in uniform control flow (GLSL ES 3.00 compliance)
  vec2 windBase = vec2(dot(worldXZ, wDir), dot(worldXZ, wPerp));
  vec2 dWindX = dFdx(windBase);
  vec2 dWindY = dFdy(windBase);
  vec2 dWorldX = dFdx(worldXZ);
  vec2 dWorldY = dFdy(worldXZ);

#ifdef ENABLE_CUTOUT
  // Exact clipmap cutout runs BEFORE procedural flowOffset noise so discarded pixels cost ~0 ALU.
  if (windBase.x > uCutoutRect.x && windBase.x < uCutoutRect.z &&
      windBase.y > uCutoutRect.y && windBase.y < uCutoutRect.w) {
    discard;
  }
#endif

  vec3 viewDir = (vWorldPos - cameraPosition) / max(dist, 0.0001);
  vec3 V = -viewDir;
  vec3 L = uLightDir;

  // Early-out fog computation: skip all heavy shading for fully horizon-fogged pixels (< 0.8% weight)
  float lowDust = exp(-max(vWorldPos.y, 0.0) * 0.032) * 0.35;
  float fogDensity = (0.00142 + lowDust * 0.00055) * uFogDensityScale;
  float fogFactor = 1.0 - exp(-pow(max(dist * fogDensity, 0.0001), 1.32));
  float edgeMelt = smoothstep(1380.0, 2180.0, dist);
  fogFactor = clamp(max(fogFactor, edgeMelt), 0.0, 1.0);

  vec3 fogCol = evalDuskSky(viewDir, false);
  float vDotL = max(dot(viewDir, L), 0.0);
  float sunGlaze = (vDotL * vDotL * vDotL) * smoothstep(60.0, 800.0, dist);
  fogCol += uFogGlazeCol * sunGlaze * 0.25;

  if (fogFactor > 0.992) {
    vec3 col = acesToneMap(fogCol * uExposure);
    col = linearToSrgb(col);
    float dither = (ditherHash(gl_FragCoord.xy + fract(uTime * 0.05)) - 0.5) / 255.0;
    fragColor = vec4(clamp(col + vec3(dither), 0.0, 1.0), 1.0);
    return;
  }

  // Precompute heightfield distance LOD weights ONCE per pixel (reused across all 6 taps)
  float fineFade = 1.0 - smoothstep(80.0, 260.0, vCamXZDist);
  float tertDetail = 1.0 - smoothstep(260.0, 820.0, vCamXZDist);
  float secDetail = 1.0 - smoothstep(900.0, 1650.0, vCamXZDist);

  // 1. Centered 3-tap equilateral macro normal sharing exact center height hCenter with macroShadow
  float pixelFootprint = max(length(dWorldX), length(dWorldY));
  float hCenter = 0.0;
  vec3 macroN = evalMacroNormalAndCenter(worldXZ, vCamXZDist, pixelFootprint, fineFade, tertDetail, secDetail, hCenter);
  float slopeMag = length(macroN.xz);

  // Build exact orthonormal wind-aligned surface tangent frame (T, B, macroN)
  vec3 wDir3 = vec3(wDir.x, 0.0, wDir.y);
  vec3 T = normalize(wDir3 - macroN * dot(macroN, wDir3));
  vec3 B = normalize(cross(T, macroN));

  // Project view and sun vectors into true surface tangent space
  vec3 Vts = vec3(dot(V, T), dot(V, B), dot(V, macroN));
  vec3 Lts = vec3(dot(L, T), dot(L, B), dot(L, macroN));

  // Leeward avalanche slip-face mask
  float leewardFactor = dot(normalize(macroN.xz + vec2(0.0001)), wDir);
  float slipFaceMask = smoothstep(0.18, 0.44, slopeMag) * smoothstep(0.15, 0.72, leewardFactor);

  float primaryRippleFade = (1.0 - smoothstep(32.0, 210.0, dist)) * (1.0 - slipFaceMask * 0.90);
  float secondaryRippleFade = (1.0 - smoothstep(65.0, 380.0, dist)) * (1.0 - slipFaceMask * 0.72);
  float grainFade = 1.0 - smoothstep(7.0, 52.0, dist);
  float macroColorFade = 1.0 - smoothstep(90.0, 620.0, dist);
  // Attenuate POM smoothly at extreme grazing curve angles so ridges never pinch into dark seams
  float grazingPomGuard = smoothstep(0.08, 0.34, abs(Vts.z));
  float pomFade = (1.0 - smoothstep(14.0, 68.0, dist)) * grazingPomGuard;

  // Only compute flowOffset & ripplePatch when at least one ripple stratum is visible
  vec2 warpedWindUV = windBase;
  float ripplePatch = 0.0;
  if (primaryRippleFade > 0.005 || secondaryRippleFade > 0.005) {
    vec2 flowOffset = vec2(
      dSnoise(worldXZ * 0.018 + vec2(7.2, -3.9)) * 0.42 +
        dSnoise(worldXZ * 0.045 - vec2(4.1, 6.8)) * 0.14,
      dSnoise(worldXZ * 0.014 - vec2(2.7, 5.4)) * 0.30
    );
    warpedWindUV = windBase + flowOffset;
    ripplePatch = smoothstep(0.22, 0.78, dValueNoise(worldXZ * 0.019 + vec2(12.3, -8.7)));
  }

  // Persistent 2D GPU sand displacement trail rendered with full 3D parallax relief,
  // Scharr physical-slope normals, and slope-matched dusk berm self-shadowing.
  float trackH = 0.0;
  float trackCompact = 0.0;
  float trackAO = 0.0;
  float trackSharp = 0.0;
  float trackCrease = 0.0;
  vec2 trackGradTB = vec2(0.0);
  float trackShadow = 1.0;
#ifdef ENABLE_TRACKS
  vec2 trackRel = worldXZ - uTrackCenter;
  float trackBoxDist = max(abs(trackRel.x), abs(trackRel.y));
  float trackWindowMask = (1.0 - smoothstep(6.2, 7.85, trackBoxDist)) * (1.0 - smoothstep(26.0, 48.0, dist));
  if (trackWindowMask > 0.002) {
    float invTrackSpan = 1.0 / uTrackSpan;
    // Hardware RepeatWrapping wraps coordinates natively in silicon -> zero fract() calls needed!
    vec2 baseTrackUV = worldXZ * invTrackSpan;

    // 1-tap conservative dilated occupancy mask (32x32 R8 = 1KB L1-cached).
    // Skips ALL POM raymarching, Scharr normals, and shadow marching on >90% of untouched desert pixels!
    float maskHit = textureLod(uTrackMask, baseTrackUV, 0.0).r;
    if (maskHit > 0.01) {
      float neutral = 128.0 / 255.0;
      float hDecodeScale = 255.0 / 127.0;
      vec2 trackUV = baseTrackUV;
      float hitRawH = (textureLod(uTrackMap, baseTrackUV, 0.0).r - neutral) * hDecodeScale;

      // True slope-aligned envelope Parallax Occlusion Mapping (starts at raised berm crest plane +0.62
      // and marches down to deepest cavity floor -1.0 so BOTH berms AND sunken pits pop genuinely in 3D!)
      float pGuard = smoothstep(0.11, 0.36, abs(Vts.z)) * (1.0 - smoothstep(14.0, 34.0, dist));
      if (pGuard > 0.01) {
        vec2 vTrackXZ = wDir * Vts.x + wPerp * Vts.y;
        float safeNdotV = max(abs(Vts.z), 0.24);
        vec2 rayPerUnitH = (vTrackXZ / safeNdotV) * ((uTrackRelief * pGuard) * invTrackSpan);
        // Clamp extreme oblique stretch so grazing ridges stay crisp and never smear
        float rLen = length(rayPerUnitH);
        float maxRay = 0.21 * invTrackSpan;
        if (rLen > maxRay) {
          rayPerUnitH *= maxRay / rLen;
        }

        // Only pay for multi-step raymarch where track displacement or nearby mask allows features
        const float hTop = 0.62;
        const float hBot = -1.0;
        const float hSpan = hTop - hBot;
        float layersF = mix(14.0, 6.0, clamp(dist / 22.0, 0.0, 1.0));
        layersF = mix(layersF, max(5.0, layersF * 0.62), smoothstep(0.35, 0.92, abs(Vts.z)));
        float dH = hSpan / layersF;
        vec2 dUV = -rayPerUnitH * dH;

        vec2 curUV = baseTrackUV + rayPerUnitH * hTop;
        float curLayerH = hTop;
        float curMapH = (textureLod(uTrackMap, curUV, 0.0).r - neutral) * hDecodeScale;

        vec2 prevUV = curUV;
        float prevLayerH = curLayerH;
        float prevMapH = curMapH;

        for (int i = 0; i < 14; i++) {
          if (float(i) >= layersF || curMapH >= curLayerH) break;
          prevUV = curUV;
          prevLayerH = curLayerH;
          prevMapH = curMapH;
          curUV += dUV;
          curLayerH -= dH;
          curMapH = (textureLod(uTrackMap, curUV, 0.0).r - neutral) * hDecodeScale;
        }

        // Secant linear intersection refinement -> silky smooth concave walls with zero layer slicing lines
        float afterDiff = curMapH - curLayerH;
        float beforeDiff = prevMapH - prevLayerH;
        float denom = afterDiff - beforeDiff;
        float wSecant = abs(denom) > 0.0001 ? clamp(afterDiff / denom, 0.0, 1.0) : 0.0;
        trackUV = mix(curUV, prevUV, wSecant);
        hitRawH = mix(curMapH, prevMapH, wSecant);
      }

      vec4 tCenter = textureLod(uTrackMap, trackUV, 0.0);
      float rawCenterR = tCenter.r;
      float rawCenterH = (rawCenterR - neutral) * hDecodeScale;
      trackH = rawCenterH * trackWindowMask;
      trackCompact = tCenter.g * trackWindowMask;
      trackAO = tCenter.b * trackWindowMask;
      trackSharp = tCenter.a * trackWindowMask;

      // Exact physical Scharr 3x3 gradient filter (zero-sum kernel cancels neutral, hDecodeScale factored out!)
      float tStep = uTrackTexel * 1.38;
      float hTL = textureLod(uTrackMap, trackUV + vec2(-tStep, -tStep), 0.0).r;
      float hTC = textureLod(uTrackMap, trackUV + vec2(0.0, -tStep), 0.0).r;
      float hTR = textureLod(uTrackMap, trackUV + vec2(tStep, -tStep), 0.0).r;
      float hML = textureLod(uTrackMap, trackUV + vec2(-tStep, 0.0), 0.0).r;
      float hMR = textureLod(uTrackMap, trackUV + vec2(tStep, 0.0), 0.0).r;
      float hBL = textureLod(uTrackMap, trackUV + vec2(-tStep, tStep), 0.0).r;
      float hBC = textureLod(uTrackMap, trackUV + vec2(0.0, tStep), 0.0).r;
      float hBR = textureLod(uTrackMap, trackUV + vec2(tStep, tStep), 0.0).r;

      float dHdx = (3.0 * (hTL - hTR) + 10.0 * (hML - hMR) + 3.0 * (hBL - hBR)) * (hDecodeScale / 32.0);
      float dHdz = (3.0 * (hTL - hBL) + 10.0 * (hTC - hBC) + 3.0 * (hTR - hBR)) * (hDecodeScale / 32.0);
      float worldStep = tStep * uTrackSpan;
      float slopeScale = (uTrackRelief / max(worldStep, 0.0001)) * 1.02 * trackWindowMask;
      vec2 tGradXZ = vec2(dHdx, dHdz) * slopeScale;
      // Soft-limit extreme wall slopes so shadowed inner footprint bowls never flash into neon sun glare
      float tLen = length(tGradXZ);
      float tSoft = tLen / (1.0 + tLen / 1.55);
      if (tLen > 0.0001) {
        tGradXZ *= tSoft / tLen;
      }

      // Subtle discrete sand-grain slump break along sheared inner walls so close-ups feel gritty & real
      if (trackSharp > 0.02 || trackCompact > 0.05) {
        vec2 gPos = worldXZ * 26.0;
        vec2 slump = vec2(
          dSnoise(gPos + vec2(1.9, 4.7)),
          dSnoise(gPos - vec2(6.3, 2.1))
        );
        tGradXZ += slump * (trackSharp * 0.14 + trackCompact * 0.045) * grainFade * trackWindowMask;
      }
      trackGradTB = vec2(dot(tGradXZ, wDir), dot(tGradXZ, wPerp));

      // Laplacian concavity crease -> accentuates crisp inner break-edges & sharp berm crests
      float laplacian = (hTC + hBC + hML + hMR - 4.0 * rawCenterR) * hDecodeScale;
      trackCrease = clamp(laplacian * 1.55, -0.45, 0.85) * trackWindowMask;

      // 6-step slope-matched sun-direction soft horizon self-shadowing across deep bowls
      if ((trackCompact > 0.015 || trackAO > 0.015 || rawCenterH < 0.08) && Lts.z > 0.025) {
        vec2 lTrackXZ = wDir * Lts.x + wPerp * Lts.y;
        float safeL = max(Lts.z, 0.17);
        vec2 sunPerUnitH = (lTrackXZ / safeL) * (uTrackRelief * invTrackSpan);
        float sLen = length(sunPerUnitH);
        float maxSunRay = (0.31 / 0.42) * invTrackSpan;
        if (sLen > maxSunRay) {
          sunPerUnitH *= maxSunRay / sLen;
        }
        float sMax = 0.0;
        float baseH = mix(rawCenterH, hitRawH, 0.35);
        // Non-linear progressive offsets capture both soft close inner walls & long berm shadows
        const float steps[6] = float[6](0.025, 0.06, 0.115, 0.19, 0.29, 0.42);
        for (int s = 0; s < 6; s++) {
          float dhRay = steps[s];
          float sh = (textureLod(uTrackMap, trackUV + sunPerUnitH * dhRay, 0.0).r - neutral) * hDecodeScale;
          float blocker = sh - (baseH + dhRay);
          float penumbra = 0.045 + dhRay * 0.22;
          float occ = smoothstep(0.0, penumbra, blocker) * (1.0 - float(s) * 0.08);
          sMax = max(sMax, occ);
        }
        float sunFade = smoothstep(0.025, 0.2, Lts.z);
        trackShadow = 1.0 - clamp(sMax, 0.0, 1.0) * 0.72 * trackWindowMask * sunFade;
      }

      // Smoothly erase untouched wind ripples strictly inside stamped footprint beds & fresh berms
      float rippleErase = 1.0 - clamp(trackCompact * 0.94, 0.0, 0.96);
      primaryRippleFade *= rippleErase;
      secondaryRippleFade *= mix(1.0, rippleErase, 0.80);
    }
  }
#endif

  // 2. TRUE TANGENT-SPACE PARALLAX OCCLUSION MAPPING with cached stochastic bases
  vec2 nAccumTB = vec2(0.0);
  float rippleHeight = 0.5;
  float secondaryHeight = 0.5;
  float mineralMask = 0.0;
  float sparkleFacet = 0.0;
  float crestMicroMask = 0.0;
  float microSelfShadow = 1.0;
  vec2 pomDeltaWindMeters = vec2(0.0);

  // --- Layer 1 (Deepest stratum): Coarser secondary sand waves ---
  vec2 secUV = warpedWindUV * 0.072;
  if (secondaryRippleFade > 0.005) {
    vec2 secDX = dWindX * 0.072;
    vec2 secDY = dWindY * 0.072;
    StochasticBasis secBasis = buildStochasticBasis(secUV, 0.34, 0.28);
    vec2 suv1 = secBasis.w1 > 0.0 ? secBasis.sr1 * secUV + secBasis.off1 : vec2(0.0);
    vec2 suv2 = secBasis.w2 > 0.0 ? secBasis.sr2 * secUV + secBasis.off2 : vec2(0.0);
    vec2 suv3 = secBasis.w3 > 0.0 ? secBasis.sr3 * secUV + secBasis.off3 : vec2(0.0);
    if (pomFade > 0.01) {
      float secLod = clamp(0.5 * log2(max(max(dot(secDX, secDX), dot(secDY, secDY)) * 1048576.0, 1.0)), 0.0, 9.0);
      raymarchRipplePOMCached(uSecondaryRippleMap, secBasis, secUV, suv1, suv2, suv3, secLod, Vts, 0.0068 * pomFade);
    }
    vec4 sr = sampleStochasticNormalPrexform(uSecondaryRippleMap, secBasis, suv1, suv2, suv3, secDX, secDY);
    nAccumTB += sr.rg * (0.36 + 0.18 * (1.0 - ripplePatch)) * secondaryRippleFade;
    mineralMask += sr.a * 0.58 * secondaryRippleFade;
    secondaryHeight = sr.b;
    rippleHeight = mix(rippleHeight, sr.b, 0.35 * secondaryRippleFade);
  }

  // --- Layer 2 (Middle stacked ripple sheet): Sharp primary wind ripples with true POM + horizon self-shadow ---
  vec2 priUV = warpedWindUV * 0.145;
  float priCrestHeight = 0.5;
  if (primaryRippleFade > 0.005) {
    vec2 priDX = dWindX * 0.145;
    vec2 priDY = dWindY * 0.145;
    StochasticBasis priBasis = buildStochasticBasis(priUV, 0.24, 0.24);
    vec2 puv1 = priBasis.w1 > 0.0 ? priBasis.sr1 * priUV + priBasis.off1 : vec2(0.0);
    vec2 puv2 = priBasis.w2 > 0.0 ? priBasis.sr2 * priUV + priBasis.off2 : vec2(0.0);
    vec2 puv3 = priBasis.w3 > 0.0 ? priBasis.sr3 * priUV + priBasis.off3 : vec2(0.0);
    float priLod = 0.0;
    if (pomFade > 0.01) {
      priLod = clamp(0.5 * log2(max(max(dot(priDX, priDX), dot(priDY, priDY)) * 1048576.0, 1.0)), 0.0, 9.0);
      vec2 priHitUV = raymarchRipplePOMCached(uPrimaryRippleMap, priBasis, priUV, puv1, puv2, puv3, priLod, Vts, 0.0046 * pomFade);
      pomDeltaWindMeters = (priHitUV - priUV) / 0.145;
    }
    vec4 pr = sampleStochasticNormalPrexform(uPrimaryRippleMap, priBasis, puv1, puv2, puv3, priDX, priDY);
    priCrestHeight = pr.b;

    // 4-step tangent-space relief self-shadowing reusing pre-transformed UVs + pre-normalized weights
    float sunSlopeFade = smoothstep(0.05, 0.30, Lts.z);
    if (pomFade > 0.02 && sunSlopeFade > 0.01) {
      vec2 sunStepUV = (Lts.xy / max(Lts.z, 0.24)) * 0.0046 * 0.28;
      float sunLen = length(sunStepUV);
      if (sunLen > 0.0042) {
        sunStepUV *= 0.0042 / sunLen;
      }
      vec2 sduv1 = priBasis.w1 > 0.0 ? priBasis.sr1 * sunStepUV : vec2(0.0);
      vec2 sduv2 = priBasis.w2 > 0.0 ? priBasis.sr2 * sunStepUV : vec2(0.0);
      vec2 sduv3 = priBasis.w3 > 0.0 ? priBasis.sr3 * sunStepUV : vec2(0.0);
      float maxOcc = 0.0;
      float baseH = pr.b;
      for (int s = 1; s <= 4; s++) {
        puv1 += sduv1;
        puv2 += sduv2;
        puv3 += sduv3;
        float sh = sampleStochasticHeightPrexform(uPrimaryRippleMap, priBasis, puv1, puv2, puv3, priLod);
        float occ = (sh - baseH - float(s) * 0.06) * 2.5;
        maxOcc = max(maxOcc, occ);
      }
      float layerCast = clamp((0.55 - secondaryHeight) * 0.75 + 0.35, 0.0, 1.0);
      microSelfShadow = 1.0 - clamp(maxOcc, 0.0, 1.0) * (0.36 + 0.14 * layerCast) * primaryRippleFade * pomFade * sunSlopeFade;
    }

    float layerStackWeight = mix(0.72, 1.14, smoothstep(0.28, 0.82, pr.b));
    nAccumTB += pr.rg * (0.72 + 0.24 * ripplePatch) * primaryRippleFade * layerStackWeight;
    crestMicroMask = pr.a * primaryRippleFade;
    rippleHeight = mix(rippleHeight, pr.b, 0.74 * primaryRippleFade);
  }

  // Exact world XZ offset matching the POM hit so grain & color NEVER slide relative to ripples
  vec2 pomDeltaWorldXZ = pomDeltaWindMeters.x * wDir + pomDeltaWindMeters.y * wPerp;

  // --- Layer 3 (Top stacked silica film): Ultra-fine crisp quartz grains locked to POM hit ---
  float grainHeight = 0.5;
  if (grainFade > 0.005) {
    vec4 gr = sampleStochasticNormalMap(
      uGrainDetailMap,
      (worldXZ + pomDeltaWorldXZ) * 0.68,
      dWorldX * 0.68,
      dWorldY * 0.68,
      3.14159,
      0.32
    );
    vec2 grTB = vec2(dot(gr.rg, wDir), dot(gr.rg, wPerp));
    float topBoost = 0.85 + 0.42 * crestMicroMask;
    nAccumTB += grTB * 0.36 * grainFade * topBoost;
    grainHeight = gr.b;
    sparkleFacet = gr.a * grainFade;
  }

  // Soft-limit combined stacked tangent tilt so overlapping layers never flip N backward on curves
  vec2 rawPerturb = nAccumTB * 0.68 + trackGradTB;
  float pLen = length(rawPerturb);
  float softLen = pLen / (1.0 + pLen / 1.15);
  vec2 clampedPerturb = pLen > 0.0001 ? rawPerturb * (softLen / pLen) : vec2(0.0);
  // True tangent-space normal composition onto (T, B, macroN)
  vec3 microTS = normalize(vec3(clampedPerturb.x, clampedPerturb.y, 1.0));
  vec3 N = normalize(T * microTS.x + B * microTS.y + macroN * microTS.z);
  // Prevent micro-normal from dipping beneath geometric silhouette horizon on curved ridges
  float nBack = dot(N, V);
  if (nBack < 0.0) {
    N = normalize(N - V * nBack);
  }

  // 4. Non-repeating regional + micro mineral albedo palette (linear space — exact original)
  float macroTintA = dValueNoise(worldXZ * 0.0028 + vec2(3.1, -9.4));
  float macroTintB = dValueNoise(worldXZ * 0.0095 - vec2(15.2, 4.7));
  float altNorm = clamp(vWorldPos.y / 42.0, 0.0, 1.0);

  vec3 honeyQuartz = vec3(0.47, 0.30, 0.185);
  vec3 roseTerracotta = vec3(0.43, 0.225, 0.145);
  vec3 boneOchre = vec3(0.51, 0.36, 0.235);
  vec3 troughFerric = vec3(0.28, 0.165, 0.115);

  vec3 baseAlbedo = mix(honeyQuartz, roseTerracotta, smoothstep(0.25, 0.78, macroTintA));
  baseAlbedo = mix(baseAlbedo, boneOchre, smoothstep(0.55, 0.92, macroTintB) * 0.42);
  baseAlbedo = mix(troughFerric, baseAlbedo, smoothstep(0.05, 0.52, altNorm * 0.65 + 0.35));
  baseAlbedo *= mix(1.0, 0.89, slipFaceMask * 0.75);
  baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(0.72, 0.63, 0.59), mineralMask * 0.32);
  float stackLipContrast = smoothstep(0.35, 0.88, priCrestHeight) * primaryRippleFade;
  baseAlbedo *= 1.0 + crestMicroMask * 0.09 + stackLipContrast * 0.055;

  if (macroColorFade > 0.01) {
    vec3 detailCol = sampleStochasticColorMap(
      uSandColorMap,
      (worldXZ + pomDeltaWorldXZ) * 0.29,
      dWorldX * 0.29,
      dWorldY * 0.29
    );
    vec3 grainMod = mix(vec3(1.0), detailCol * 1.18, 0.62 * macroColorFade);
    baseAlbedo *= grainMod;
  }

  // Exposed slightly darker cooler compacted subsurface sand inside cavities & bright dry sheared berm crests
  if (trackCompact > 0.005 || trackSharp > 0.005) {
    float bermLift = clamp(trackH * 1.25 + trackSharp * 0.35, 0.0, 1.0);
    float cavityCool = clamp(trackAO * 0.92 + max(0.0, trackCrease) * 0.35, 0.0, 0.85);
    baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(0.70, 0.63, 0.62), cavityCool);
    baseAlbedo *= 1.0 + bermLift * 0.13 + trackSharp * 0.055;
  }

  // 5. Original PBR Material Calibration (per-texel Roughness + dielectric F0 = 0.042)
  float packedCrest = clamp(crestMicroMask * 0.6 + rippleHeight * 0.4, 0.0, 1.0);
  float roughness = clamp(
    mix(0.88, 0.60, packedCrest * 0.72 + slipFaceMask * 0.28) +
      (0.5 - grainHeight) * 0.12 +
      mineralMask * 0.08 +
      clamp(trackH, 0.0, 1.0) * 0.16 +
      trackSharp * 0.08 -
      trackAO * 0.18,
    0.46,
    0.97
  );
  vec3 F0 = vec3(0.042);

  // Compute NdotL & backLight first so macroShadow is skipped ONLY when literally multiplied by 0
  // (eliminates shadow popping on tilted sunlit ripple lips while keeping full speedup on dark back-slopes).
  vec3 H = normalize(L + V);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);
  float backLight = pow(max(dot(V, -L), 0.0001), 3.6);

  float macroShadow = 1.0;
  if (NdotL > 0.001 || backLight > 0.02) {
    float hSelf = hCenter + 0.20;
    float occ1 = (sampleDesertHeightWeights(worldXZ + L.xz * 7.5, fineFade, tertDetail, secDetail) - (hSelf + L.y * 7.5)) * 0.30;
    float maxOcc = occ1;
    // Early-out when closer crest already saturates smoothstep(0.05, 0.96, ...) to 1.0
    if (maxOcc < 0.96) {
      float occ2 = (sampleDesertHeightWeights(worldXZ + L.xz * 20.0, fineFade, tertDetail, secDetail) - (hSelf + L.y * 20.0)) * 0.15;
      maxOcc = max(maxOcc, occ2);
      if (maxOcc < 0.96) {
        float occ3 = (sampleDesertHeightWeights(worldXZ + L.xz * 44.0, fineFade, tertDetail, secDetail) - (hSelf + L.y * 44.0)) * 0.072;
        maxOcc = max(maxOcc, occ3);
      }
    }
    macroShadow = 1.0 - clamp(smoothstep(0.05, 0.96, maxOcc), 0.0, 0.89);
  }
  float totalShadow = macroShadow * microSelfShadow * trackShadow;

  // Stacked crevice AO darkens deep inter-ripple valleys & displaced footprint bowls (clamped [0, 1])
  float hemiAO = clamp(0.66 + 0.34 * macroN.y * (0.65 + 0.35 * altNorm), 0.50, 1.0);
  float aoWeight = clamp(primaryRippleFade * 0.72 + secondaryRippleFade * 0.28, 0.0, 1.0);
  float trackCreviceAO = 1.0 - clamp(trackAO * 0.56 + max(0.0, trackCrease) * 0.28, 0.0, 0.66);
  float stackedAO = mix(
    1.0,
    (0.76 + 0.24 * rippleHeight) * (0.88 + 0.12 * secondaryHeight) * (0.94 + 0.06 * grainHeight),
    aoWeight
  ) * trackCreviceAO;

  // Direct dusk sun light (energy-conserving Oren-Nayar diffuse + Cook-Torrance GGX specular)
  vec3 F = fresnelSchlick(HdotV, F0);
  float D = distributionGGX(NdotH, roughness);
  float G = geometrySmithGGX(NdotV, max(NdotL, 0.001), roughness);
  vec3 ggxSpec = (D * G * F) / max(4.0 * NdotV * max(NdotL, 0.001), 0.001);

  vec3 kD = vec3(1.0) - F;
  vec3 sunColor = uDirectLightCol;
  float orenDiff = orenNayarDiffuse(N, L, V, roughness);

  // Apply stackedAO only to ambient irradiance (not double-darkening direct sunlit curves)
  vec3 directDiffuse = baseAlbedo * kD * orenDiff * sunColor * totalShadow;
  vec3 directSpec = ggxSpec * NdotL * sunColor * totalShadow * 1.18;

  // Indirect sky IBL (dynamic zenith/horizon fill + sand bounce + grazing Fresnel sky sheen)
  float upSky = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  float antiSunFacing = clamp(dot(N, -normalize(vec3(L.x, -0.35, L.z))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyIrradiance = mix(uSkyFillHorizon, uSkyFillZenith, upSky);
  vec3 sandBounce = uSandBounceCol * (1.0 - upSky) * 0.72;
  vec3 ambientDiffuse = baseAlbedo * (skyIrradiance * (0.72 + 0.35 * antiSunFacing) + sandBounce) * hemiAO * stackedAO;

  vec3 R = reflect(-V, N);
  vec3 envRefl = evalDuskSky(R, false);
  vec3 Fenv = fresnelSchlick(NdotV, F0) * (1.0 - roughness * 0.72);
  vec3 ambientSpec = envRefl * Fenv * hemiAO * (0.35 + 0.65 * stackedAO) * 0.42;

  // Subsurface crest rim scatter + backlit highlight along freshly sheared berm ridges
  float crestRim = pow(max(1.0 - NdotV, 0.0001), 2.8) * smoothstep(0.1, 0.85, N.y + 0.2);
  // Only raised berm crests catch warm backlit glow — never shadowed inner pit floors
  float bermBacklight = trackSharp * smoothstep(-0.02, 0.14, trackH) * (0.25 + 0.75 * NdotL) * trackShadow;
  vec3 crestScatter = uRimScatterCol * (backLight * crestRim * 0.36 + bermBacklight * 0.28) * (0.35 + 0.65 * macroShadow);

  // Sparkling individual silica quartz crystal micro-glints atop ripple layers
  // Check sparkleFacet > 0.79 first so >85% of near-camera pixels skip hash22 + normalize + pow(85)
  if (sparkleFacet > 0.79) {
    float glintFade = (1.0 - smoothstep(4.0, 44.0, dist)) * totalShadow * smoothstep(0.02, 0.22, NdotL);
    if (glintFade > 0.005) {
      vec2 cellG = floor(worldXZ * 95.0);
      vec2 gHash = hash22(cellG + vec2(3.7, 11.1));
      vec3 microN = normalize(N + vec3(gHash.x - 0.5, 0.0, gHash.y - 0.5) * 0.55);
      float microSpec = pow(max(dot(microN, H), 0.0001), 85.0);
      float glint = smoothstep(0.79, 0.99, sparkleFacet) * microSpec * glintFade;
      directSpec += uGlintCol * glint * 0.95;
    }
  }

  vec3 litColor = directDiffuse + directSpec + ambientDiffuse + ambientSpec + crestScatter;

  // 6. Physically matched aerial perspective (fogCol & fogFactor precomputed above)
  vec3 finalHdr = mix(litColor, fogCol, fogFactor);

  vec3 col = acesToneMap(finalHdr * uExposure);
  col = linearToSrgb(col);
  float dither = (ditherHash(gl_FragCoord.xy + fract(uTime * 0.05)) - 0.5) / 255.0;
  col += vec3(dither);

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const WIND_DRIFT_VERTEX_SHADER = /* glsl */ `
precision highp float;

in vec3 aSeed;

uniform float uTime;
uniform vec2 uCamXZ;
uniform float uSpan;
uniform float uPixelRatio;
uniform vec3 uSunDir;
uniform vec2 uWindOffset;
uniform float uWindGust;

out float vAlpha;
out float vSunDot;

${DESERT_NOISE_GLSL}

void main() {
  vec2 drift = uWindOffset * (5.6 + aSeed.y * 6.4);
  vec2 rawPos = aSeed.xz * uSpan + drift;

  vec2 rel = mod(rawPos - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  float boxFade = 1.0 - smoothstep(uSpan * 0.30, uSpan * 0.49, max(abs(rel.x), abs(rel.y)));
  float dist = length(rel);
  float nearFade = smoothstep(1.2, 5.2, dist);
  if (boxFade <= 0.001 || nearFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec2 worldXZ = uCamXZ + rel;
  float groundY = sampleDesertHeightDist(worldXZ, dist);
  float floatWave = sin(uTime * (0.75 + aSeed.y * 1.25) + aSeed.x * 31.4) * (0.34 + uWindGust * 0.24);
  // Half of the sand drift skims directly across the dune surface; the rest rolls overhead
  float lowBand = aSeed.y < 0.5 ? aSeed.y * 1.85 : 0.85 + (aSeed.y - 0.5) * 8.4;
  float y = groundY + 0.08 + lowBand * (1.0 - uWindGust * 0.12) + floatWave;

  vec3 worldPos = vec3(worldXZ.x, y, worldXZ.y);
  vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
  vec4 clipCur = projectionMatrix * mvPos;
  gl_Position = clipCur;
  if (clipCur.w <= 0.1 || abs(clipCur.x) > clipCur.w * 1.38 || abs(clipCur.y) > clipCur.w * 1.38) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  float heightBias = smoothstep(4.0, 26.0, groundY) * 0.45 + 0.55;
  float baseAlpha = 0.26 + 0.24 * aSeed.y;
  vAlpha = boxFade * nearFade * heightBias * baseAlpha * (0.85 + uWindGust * 0.72);
  vec3 viewDir = normalize(worldPos - cameraPosition);
  vSunDot = clamp(dot(viewDir, uSunDir), 0.0, 1.0);

  float baseSize = mix(195.0, 440.0, aSeed.y);
  gl_PointSize = clamp((baseSize * uPixelRatio) / max(-mvPos.z, 1.0), 2.4, 110.0);
}
`;

export const WIND_DRIFT_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uSpriteMap;
uniform vec3 uCoolDustCol;
uniform vec3 uWarmDustCol;
in float vAlpha;
in float vSunDot;
out vec4 fragColor;

void main() {
  vec4 tex = texture(uSpriteMap, gl_PointCoord);
  if (tex.a < 0.01) discard;

  vec3 col = mix(uCoolDustCol, uWarmDustCol, pow(max(vSunDot, 0.0001), 1.45));

  fragColor = vec4(col, min(0.78, tex.a * vAlpha));
}
`;

export const SAND_GRAIN_VERTEX_SHADER = /* glsl */ `
precision highp float;

in vec4 aSeed; // x, z = wrapped cell seed [0..1], y = height/speed band, w = size/phase seed

uniform float uTime;
uniform vec2 uCamXZ;
uniform float uSpan;
uniform float uPixelRatio;
uniform vec3 uSunDir;
uniform vec2 uWindDir;
uniform vec2 uWindOffset;
uniform float uWindSpeed;
uniform float uWindGust;

out float vAlpha;
out float vSunDot;
out float vGlint;
out float vSoftness;
out vec2 vStreakDir;
out float vStreakLen;

${DESERT_NOISE_GLSL}

void main() {
  vec2 liveWDir = uWindDir; // already unit length from desertWind
  vec2 perpDir = vec2(-liveWDir.y, liveWDir.x);

  // Height-stratified wind speed: faster overhead gusts, skimming saltation low over crests
  float speedMul = mix(4.8, 12.2, aSeed.y);
  float swirlFreq = 1.4 + aSeed.w * 2.4;
  float swirl = sin(uTime * swirlFreq + aSeed.x * 37.0) * (0.20 + aSeed.y * 0.55);
  vec2 rawPos = aSeed.xz * uSpan + uWindOffset * speedMul + perpDir * swirl;

  vec2 rel = mod(rawPos - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  float edgeDist = max(abs(rel.x), abs(rel.y));
  float boxFade = 1.0 - smoothstep(uSpan * 0.35, uSpan * 0.495, edgeDist);
  if (boxFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec2 worldXZ = uCamXZ + rel;
  float groundY = sampleDesertHeightFull(worldXZ);

  // 3 distinct airborne strata: low bouncing saltation, mid-air swept sheet, high drifting wisps
  float cycle = fract(uTime * (1.6 + aSeed.y * 2.1 + uWindGust * 1.05) + aSeed.w * 7.13 + aSeed.x * 11.7);
  float parabola = 4.0 * cycle * (1.0 - cycle);
  float heightAbove;
  float vertVel;
  if (aSeed.y < 0.54) {
    float band = aSeed.y / 0.54;
    float arc = 0.16 + band * 0.44 + uWindGust * 0.24;
    heightAbove = 0.02 + band * 0.14 + parabola * arc;
    vertVel = (4.0 - 8.0 * cycle) * arc * 0.32;
  } else if (aSeed.y < 0.84) {
    float band = (aSeed.y - 0.54) / 0.30;
    heightAbove = 0.34 + band * 1.45 + sin(cycle * 6.2831853 + aSeed.z * 5.0) * (0.18 + uWindGust * 0.22);
    vertVel = cos(cycle * 6.2831853 + aSeed.z * 5.0) * 0.18;
  } else {
    float band = (aSeed.y - 0.84) / 0.16;
    heightAbove = 1.65 + band * 2.6 + sin(uTime * 0.9 + aSeed.x * 19.0) * 0.32;
    vertVel = cos(uTime * 0.9 + aSeed.x * 19.0) * 0.10;
  }

  vec3 worldPos = vec3(worldXZ.x, groundY + heightAbove, worldXZ.y);
  mat4 vp = projectionMatrix * viewMatrix;
  vec4 clipCur = vp * vec4(worldPos, 1.0);
  if (clipCur.w <= 0.05 || abs(clipCur.x) > clipCur.w * 1.12 || abs(clipCur.y) > clipCur.w * 1.12) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec3 toGrain = worldPos - cameraPosition;
  float viewDist = length(toGrain);
  float nearFade = smoothstep(0.42, 1.25, viewDist);
  float farFade = 1.0 - smoothstep(13.5, 29.0, viewDist);
  if (nearFade <= 0.001 || farFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  gl_Position = clipCur;

  // Dual-scale gust plume clustering so air sand sweeps across the dunes in living ribbons
  vec2 plumeXZ = worldXZ - uWindOffset * 2.1;
  vec2 plumeUV = vec2(dot(plumeXZ, liveWDir) * 0.11, dot(plumeXZ, perpDir) * 0.34);
  float plumeA = dValueNoise(plumeUV);
  float plumeB = dValueNoise(plumeUV * vec2(2.3, 1.9) + vec2(5.7, -3.1));
  float plumeMask = smoothstep(0.14, 0.80, plumeA * 0.68 + plumeB * 0.32 + uWindGust * 0.32);

  float groundSun = sampleDesertHeightFull(worldXZ + uSunDir.xz * 1.4);
  float sunSlopeLit = smoothstep(-0.32, 0.22, (groundY - groundSun) * 0.72 + 0.16);

  // Project live 3D velocity vector into screen space for true wind-aligned sand streaks
  vec3 windVel3 = vec3(liveWDir.x, vertVel, liveWDir.y) * (0.55 + uWindSpeed * 0.45 + uWindGust * 0.65);
  vec4 clipAhead = vp * vec4(worldPos + windVel3 * 0.16, 1.0);
  vec2 ndcCur = clipCur.xy / max(clipCur.w, 0.001);
  vec2 ndcAhead = clipAhead.xy / max(clipAhead.w, 0.001);
  vec2 screenVel = ndcAhead - ndcCur;
  float screenLen = length(screenVel);
  vStreakDir = screenLen > 0.0002 ? screenVel / screenLen : vec2(1.0, 0.0);
  vStreakDir.y = -vStreakDir.y;
  vStreakLen = clamp(screenLen * 11.0 + uWindGust * 0.45, 0.15, 0.90);

  // Fine crisp airborne sand grains with occasional larger close bokeh passes
  float sizeRank = pow(aSeed.w, 1.45);
  float isCloseBokeh = step(0.93, aSeed.w);

  float windVis = clamp(0.84 + uWindSpeed * 0.22 + uWindGust * 0.48, 0.76, 1.62);
  float baseOpacity = mix(mix(0.76, 0.96, aSeed.y), 0.36, isCloseBokeh);
  vAlpha = clamp(boxFade * nearFade * farFade * mix(0.42, 1.0, plumeMask) * baseOpacity * windVis, 0.0, 1.0);

  vec3 viewDir = toGrain / max(viewDist, 0.0001);
  float backScatter = clamp(dot(viewDir, uSunDir), 0.0, 1.0);
  vSunDot = clamp(backScatter * 0.78 + sunSlopeLit * 0.40, 0.0, 1.0);

  float tumble = sin(uTime * (8.5 + aSeed.w * 7.5) + aSeed.z * 53.0);
  vGlint = smoothstep(0.82, 0.99, tumble) * smoothstep(0.14, 0.92, backScatter) * sunSlopeLit * (1.0 - isCloseBokeh);

  float nearDefocus = 1.0 - smoothstep(1.1, 3.2, viewDist);
  vSoftness = clamp(nearDefocus * 0.40 + isCloseBokeh * 0.52, 0.0, 1.0);

  float basePx = mix(mix(22.0, 44.0, sizeRank), 56.0, isCloseBokeh) * (0.94 + uWindGust * 0.28);
  gl_PointSize = clamp((basePx * uPixelRatio) / max(clipCur.w, 0.72), 3.0, mix(13.5, 19.0, isCloseBokeh));
}
`;

export const SAND_GRAIN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uShadowGrainCol;
uniform vec3 uLitGrainCol;
uniform vec3 uGrainGlintCol;
in float vAlpha;
in float vSunDot;
in float vGlint;
in float vSoftness;
in vec2 vStreakDir;
in float vStreakLen;
out vec4 fragColor;

void main() {
  // Rotate gl_PointCoord onto live screen-space wind direction for tapered motion-blurred sand grains
  vec2 p = gl_PointCoord - 0.5;
  vec2 perp = vec2(-vStreakDir.y, vStreakDir.x);
  float along = dot(p, vStreakDir);
  float across = dot(p, perp);

  // Slightly thicker bright leading head tapering smoothly into a downwind tail
  float stretch = mix(1.0, 0.28, vStreakLen);
  float widthScale = mix(1.85, 4.4, vStreakLen) * (1.0 - smoothstep(-0.35, 0.35, -along) * 0.35);
  float sx = along * stretch;
  float sy = across * widthScale;
  float d2 = (sx * sx + sy * sy) * 4.2;
  if (d2 > 1.0) discard;

  float sharpness = mix(3.4, 1.75, vSoftness);
  float headTail = smoothstep(-0.48, 0.12, along) * 0.65 + 0.35;
  float alpha = exp(-d2 * sharpness) * (1.0 - smoothstep(0.55, 1.0, d2)) * headTail;

  vec3 col = mix(uShadowGrainCol, uLitGrainCol, smoothstep(0.06, 0.84, vSunDot));
  col = mix(col, uGrainGlintCol, vGlint * 0.45);

  fragColor = vec4(col, alpha * vAlpha * 0.56);
}
`;

export const DUST_MOTE_VERTEX_SHADER = /* glsl */ `
precision highp float;

in vec4 aSeed; // x, z = wrapped world seed [0..1], y = altitude seed, w = size/twinkle phase

uniform float uTime;
uniform vec2 uCamXZ;
uniform float uSpan;
uniform float uPixelRatio;
uniform vec3 uSunDir;
uniform vec2 uWindDir;
uniform vec2 uWindOffset;
uniform float uWindSpeed;
uniform float uWindGust;

out float vAlpha;
out float vSunDot;
out float vSoftness;

${DESERT_NOISE_GLSL}

void main() {
  vec2 liveWDir = uWindDir; // already unit length from desertWind
  vec2 perpDir = vec2(-liveWDir.y, liveWDir.x);

  // Fine drifting dust motes swirling gently in the dusk breeze
  float driftSpeed = mix(1.6, 4.2, aSeed.y);
  float eddyA = sin(uTime * (0.5 + aSeed.w * 0.7) + aSeed.x * 29.1) * (0.65 + aSeed.y * 1.15);
  float eddyB = cos(uTime * (0.38 + aSeed.y * 0.55) + aSeed.z * 23.7) * 0.58;
  vec2 rawPos = aSeed.xz * uSpan + uWindOffset * driftSpeed + perpDir * eddyA + liveWDir * eddyB;

  vec2 rel = mod(rawPos - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  float edgeDist = max(abs(rel.x), abs(rel.y));
  float boxFade = 1.0 - smoothstep(uSpan * 0.34, uSpan * 0.495, edgeDist);
  if (boxFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec2 worldXZ = uCamXZ + rel;
  float groundY = sampleDesertHeightFull(worldXZ);
  float floatWave = sin(uTime * (0.55 + aSeed.y * 0.85) + aSeed.w * 19.3) * (0.28 + uWindGust * 0.22);
  float heightAbove = 0.14 + pow(aSeed.y, 1.12) * 4.8 + floatWave;

  vec3 worldPos = vec3(worldXZ.x, groundY + heightAbove, worldXZ.y);
  vec4 clipCur = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  if (clipCur.w <= 0.05 || abs(clipCur.x) > clipCur.w * 1.06 || abs(clipCur.y) > clipCur.w * 1.06) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec3 toMote = worldPos - cameraPosition;
  float viewDist = length(toMote);
  float nearFade = smoothstep(0.65, 1.85, viewDist);
  float farFade = 1.0 - smoothstep(16.0, 32.0, viewDist);
  if (nearFade <= 0.001 || farFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  gl_Position = clipCur;

  float pulse = 0.60 + 0.40 * sin(uTime * (1.1 + aSeed.w * 1.7) + aSeed.x * 41.0 + aSeed.z * 17.0);
  float windVis = clamp(0.75 + uWindSpeed * 0.14 + uWindGust * 0.22, 0.65, 1.25);
  vAlpha = clamp(boxFade * nearFade * farFade * pulse * mix(0.24, 0.56, aSeed.w) * windVis, 0.0, 0.68);

  vec3 viewDir = toMote / max(viewDist, 0.0001);
  float forwardScatter = clamp(dot(viewDir, uSunDir), 0.0, 1.0);
  vSunDot = smoothstep(0.0, 1.0, forwardScatter);

  float nearBokeh = 1.0 - smoothstep(1.2, 3.6, viewDist);
  vSoftness = clamp(0.25 + nearBokeh * 0.45, 0.0, 1.0);

  float basePx = mix(6.5, 18.0, pow(aSeed.w, 1.45)) * (0.95 + uWindGust * 0.14);
  gl_PointSize = clamp((basePx * uPixelRatio) / max(clipCur.w, 0.85), 1.4, 4.6);
}
`;

export const DUST_MOTE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uCoolMoteCol;
uniform vec3 uWarmMoteCol;
in float vAlpha;
in float vSunDot;
in float vSoftness;
out vec4 fragColor;

void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d2 = dot(p, p) * 4.0;
  if (d2 > 1.0) discard;

  // Soft natural translucent sunlit sand-dust haze (no dark specks or white blobs)
  float sharpness = mix(2.8, 1.75, vSoftness);
  float alpha = exp(-d2 * sharpness) * (1.0 - smoothstep(0.55, 1.0, d2));

  vec3 col = mix(uCoolMoteCol, uWarmMoteCol, smoothstep(0.08, 0.88, vSunDot));

  fragColor = vec4(col, alpha * vAlpha * 0.52);
}
`;

/**
 * Physical terrain-hugging sand-slide cascade shader:
 * Each dot anchors to a world-locked cell on the dune surface, measures the REAL 2-step
 * steepest-descent terrain gradient, and visibly pours downhill along sloped faces and
 * windward/leeward crests (zero fake scrolling noise smeared onto the terrain texture).
 */
export const SAND_SLIDE_VERTEX_SHADER = /* glsl */ `
precision highp float;

in vec4 aSeed; // x, z = wrapped anchor seed [0..1], y = rivulet/speed seed, w = size/phase seed

uniform float uTime;
uniform vec2 uCamXZ;
uniform float uSpan;
uniform float uPixelRatio;
uniform vec3 uSunDir;
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uWindGust;

out float vAlpha;
out float vSunDot;
out float vGlint;

${DESERT_NOISE_GLSL}

void main() {
  vec2 liveWDir = uWindDir; // already unit length from desertWind

  // Anchor stays permanently locked in world space as the camera moves
  vec2 anchorRel = mod(aSeed.xz * uSpan - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  // Conservative outer corner cull (max travelDist is 4.4 * 1.27 = 5.59m) skips heightfield calls on outer corners
  if (max(abs(anchorRel.x), abs(anchorRel.y)) > uSpan * 0.49 + 5.7) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  vec2 anchorXZ = uCamXZ + anchorRel;

  // Measure real dune gradient at anchor so sand flows strictly DOWNHILL (+ light wind push)
  float eps = 0.65;
  float h0 = sampleDesertHeightFull(anchorXZ);
  float hX = sampleDesertHeightFull(anchorXZ + vec2(eps, 0.0));
  float hZ = sampleDesertHeightFull(anchorXZ + vec2(0.0, eps));
  vec2 grad0 = vec2(hX - h0, hZ - h0) / eps;
  float slope0 = length(grad0);
  vec2 down0 = slope0 > 0.01 ? -grad0 / slope0 : liveWDir;

  // Combine gravity descent with gentle live wind push across exposed ridges
  float gravWeight = smoothstep(0.06, 0.34, slope0);
  vec2 flowDir0 = normalize(down0 * (0.35 + gravWeight * 1.45) + liveWDir * (0.65 - gravWeight * 0.38));

  // Continuous looping downhill slide cycle (gravity-accelerated along slope)
  float rate = (0.34 + aSeed.y * 0.34 + slope0 * 0.42) * (0.85 + uWindSpeed * 0.16);
  float phase = fract(uTime * rate + aSeed.w * 11.73 + aSeed.x * 5.31);
  float lifeFade = smoothstep(0.0, 0.14, phase) * (1.0 - smoothstep(0.76, 1.0, phase));
  if (lifeFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  float travelDist = mix(1.4, 4.4, gravWeight) * (0.62 + aSeed.y * 0.65);
  float distAlong = pow(phase, 1.32) * travelDist;

  // 2-step curved path so sliding rivulets follow concave/convex dune faces organically
  vec2 midXZ = anchorXZ + flowDir0 * (distAlong * 0.5);
  float hm = sampleDesertHeightFull(midXZ);
  float hmX = sampleDesertHeightFull(midXZ + vec2(eps, 0.0));
  float hmZ = sampleDesertHeightFull(midXZ + vec2(0.0, eps));
  vec2 grad1 = vec2(hmX - hm, hmZ - hm) / eps;
  float slope1 = length(grad1);
  vec2 down1 = slope1 > 0.01 ? -grad1 / slope1 : down0;
  vec2 flowDir1 = normalize(mix(flowDir0, normalize(down1 * (0.4 + smoothstep(0.06, 0.34, slope1) * 1.4) + liveWDir * 0.35), 0.72));

  vec2 worldXZ = midXZ + flowDir1 * (distAlong * 0.5);
  float edgeDist = max(abs(worldXZ.x - uCamXZ.x), abs(worldXZ.y - uCamXZ.y));
  float boxFade = 1.0 - smoothstep(uSpan * 0.35, uSpan * 0.49, edgeDist);
  if (boxFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  float slopeHere = max(slope0, slope1);
  float slopeVis = smoothstep(0.055, 0.24, slopeHere) * 0.88 + 0.12 * smoothstep(0.28, 0.9, uWindGust);
  if (slopeVis <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  float groundY = sampleDesertHeightFull(worldXZ);

  // Hug the sand tightly with tiny tumbling hops over ripples as grains roll downhill
  float microHop = abs(sin(phase * 18.84955 + aSeed.w * 17.0)) * (0.014 + slopeHere * 0.045);
  float y = groundY + 0.022 + microHop;
  vec3 worldPos = vec3(worldXZ.x, y, worldXZ.y);
  vec4 clipCur = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  if (clipCur.w <= 0.05 || abs(clipCur.x) > clipCur.w * 1.06 || abs(clipCur.y) > clipCur.w * 1.06) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  vec3 toSlide = worldPos - cameraPosition;
  float viewDist = length(toSlide);
  float nearFade = smoothstep(0.4, 1.25, viewDist);
  float farFade = 1.0 - smoothstep(20.0, 38.0, viewDist);
  if (nearFade <= 0.001 || farFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  // Cluster into organic downhill rivulets / sand tongues (never flat uniform rain)
  float rivuletNoise = dValueNoise(anchorXZ * 0.42 + vec2(3.7, -9.1));
  float rivuletMask = smoothstep(0.24, 0.78, rivuletNoise + gravWeight * 0.25);

  vAlpha = boxFade * nearFade * farFade * lifeFade * rivuletMask * slopeVis * (0.64 + 0.32 * aSeed.y);
  if (vAlpha <= 0.002) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  gl_Position = clipCur;

  // Match dusk sunlight vs shadowed leeward slopes
  float hSun = sampleDesertHeightFull(worldXZ + uSunDir.xz * 1.2);
  float sunLit = smoothstep(-0.30, 0.22, (groundY - hSun) * 0.8 + 0.12);
  vec3 viewDir = toSlide / max(viewDist, 0.0001);
  float backScatter = clamp(dot(viewDir, uSunDir), 0.0, 1.0);
  vSunDot = clamp(sunLit * 0.78 + backScatter * 0.34, 0.0, 1.0);
  vGlint = smoothstep(0.86, 0.995, sin(uTime * 9.0 + aSeed.w * 43.0 + phase * 12.0)) * sunLit;

  float basePx = mix(14.0, 26.0, pow(aSeed.w, 1.25));
  gl_PointSize = clamp((basePx * uPixelRatio) / max(clipCur.w, 0.75), 2.1, 6.2);
}
`;

export const SAND_SLIDE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uShadowSlideCol;
uniform vec3 uWarmSlideCol;
uniform vec3 uSlideGlintCol;
in float vAlpha;
in float vSunDot;
in float vGlint;
out vec4 fragColor;

void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d2 = dot(p, p) * 4.0;
  if (d2 > 1.0) discard;

  float alpha = exp(-d2 * 3.0) * (1.0 - smoothstep(0.55, 1.0, d2));

  vec3 col = mix(uShadowSlideCol, uWarmSlideCol, smoothstep(0.08, 0.85, vSunDot));
  col = mix(col, uSlideGlintCol, vGlint * 0.55);

  fragColor = vec4(col, alpha * vAlpha * 0.65);
}
`;


