import { DESERT_NOISE_GLSL } from './desertNoise';

const DUSK_ATMOSPHERE_GLSL = /* glsl */ `
uniform vec3 uSunDir;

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

vec3 evalDuskSky(vec3 dir, bool includeSunDisc) {
  vec3 d = normalize(dir);
  float elev = clamp(d.y, -0.18, 1.0);
  float h = clamp(elev, 0.0, 1.0);

  vec3 sunDir = normalize(uSunDir);
  float sunDot = dot(d, sunDir);
  float sunSide = smoothstep(-0.45, 0.92, sunDot);
  float antiSun = 1.0 - smoothstep(-0.88, 0.35, sunDot);

  vec3 zenithCol = vec3(0.007, 0.011, 0.036);
  vec3 upperTwilight = vec3(0.024, 0.021, 0.068);
  vec3 midMauve = vec3(0.118, 0.058, 0.112);
  vec3 warmRose = vec3(0.43, 0.148, 0.105);
  vec3 antiHorizon = vec3(0.145, 0.098, 0.148);
  vec3 beltOfVenus = vec3(0.32, 0.155, 0.188);
  vec3 solarHorizon = vec3(0.96, 0.35, 0.105);

  vec3 sky = mix(midMauve, upperTwilight, smoothstep(0.08, 0.42, h));
  sky = mix(sky, zenithCol, smoothstep(0.32, 0.92, h));

  vec3 horizonBand = mix(antiHorizon, warmRose, smoothstep(0.0, 0.72, sunSide));
  horizonBand = mix(horizonBand, solarHorizon, pow(max(sunSide, 0.0001), 2.1) * 0.80);

  float venusBand = exp(-pow((h - 0.075) / 0.072, 2.0)) * antiSun;
  horizonBand += beltOfVenus * venusBand * 0.48;

  float earthShadow = (1.0 - smoothstep(0.0, 0.055, h)) * antiSun;
  horizonBand = mix(horizonBand, vec3(0.048, 0.045, 0.082), earthShadow * 0.65);

  float horizonMix = exp(-h * 5.6);
  sky = mix(sky, horizonBand, horizonMix);

  float mieWide = pow(max(sunDot, 0.0001), 4.0) * exp(-h * 3.3);
  float mieTight = pow(max(sunDot, 0.0001), 22.0) * exp(-h * 6.4);
  sky += vec3(1.00, 0.42, 0.14) * mieWide * 0.58;
  sky += vec3(1.58, 0.78, 0.29) * mieTight * 0.72;

  float dustApron = exp(-h * 17.5);
  vec3 apronCol = mix(vec3(0.115, 0.078, 0.118), vec3(1.06, 0.47, 0.175), pow(max(sunSide, 0.0001), 1.55));
  sky = mix(sky, apronCol, dustApron * 0.62);

  if (includeSunDisc) {
    float sunAngle = acos(clamp(sunDot, -1.0, 1.0));
    float discRadius = 0.029;
    float disc = 1.0 - smoothstep(discRadius * 0.72, discRadius * 1.12, sunAngle);
    float innerLimb = clamp(1.0 - (sunAngle / discRadius) * (sunAngle / discRadius), 0.0001, 1.0);
    float hazeAtten = smoothstep(-0.02, 0.16, d.y);
    vec3 sunCol = mix(vec3(1.68, 0.58, 0.18), vec3(2.90, 1.68, 0.80), pow(innerLimb, 0.6));
    sky += sunCol * disc * (0.45 + 0.55 * hazeAtten);

    float corona = exp(-sunAngle * 14.0) * (0.55 + 0.45 * hazeAtten);
    sky += vec3(1.22, 0.49, 0.18) * corona * 0.46;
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
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    v += a * cNoise(p);
    p = rot * p * 2.07 + vec2(13.1, 7.7);
    a *= 0.48;
  }
  return v;
}

void main() {
  vec3 dir = normalize(vWorldDir);
  vec3 sky = evalDuskSky(dir, true);

  if (dir.y > 0.018) {
    float projY = dir.y + 0.14;
    vec2 cloudUV = dir.xz / projY;
    vec2 windUV = vec2(
      cloudUV.x * 0.86 + cloudUV.y * 0.51,
      -cloudUV.x * 0.51 + cloudUV.y * 0.86
    );
    vec2 drift = vec2(uTime * 0.0022, uTime * 0.0005);

    float warp = cFbm(windUV * vec2(0.45, 1.2) + drift);
    float wisps = cFbm(windUV * vec2(0.9, 2.8) + vec2(warp * 1.45, -warp * 0.6) + drift * 1.4);
    float streakMask = smoothstep(0.49, 0.84, wisps);

    float altFade = smoothstep(0.02, 0.16, dir.y) * (1.0 - smoothstep(0.65, 0.98, dir.y) * 0.45);
    float sunDot = dot(dir, normalize(uSunDir));
    float sunLit = smoothstep(-0.25, 0.92, sunDot);

    vec3 cloudCool = vec3(0.115, 0.072, 0.118);
    vec3 cloudWarm = vec3(1.18, 0.46, 0.24);
    vec3 cloudEdge = vec3(1.75, 0.85, 0.42);
    vec3 cloudCol = mix(cloudCool, cloudWarm, pow(max(sunLit, 0.0001), 1.25));
    cloudCol = mix(cloudCol, cloudEdge, pow(max(sunDot, 0.0001), 6.0) * (1.0 - streakMask * 0.5) * 0.6);

    float alpha = streakMask * altFade * 0.36;
    sky = mix(sky, cloudCol, alpha);
  }

  vec3 col = acesToneMap(sky * 1.05);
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

uniform vec2 uTerrainOffset;

out vec3 vWorldPos;
out float vCamDist;

${DESERT_NOISE_GLSL}

void main() {
  // Rotate local grid frame so primary ridges run parallel to grid rows (eliminating shark teeth)
  vec2 alignedLocal = vec2(
    position.x * WIND_DIR.x - position.z * WIND_DIR.y,
    position.x * WIND_DIR.y + position.z * WIND_DIR.x
  );
  vec2 worldXZ = alignedLocal + uTerrainOffset;
  float approxDist = length(alignedLocal);
  float h = sampleDesertHeightDist(worldXZ, approxDist);

  vec3 worldPos = vec3(worldXZ.x, h, worldXZ.y);
  vWorldPos = worldPos;
  vCamDist = length(worldPos - cameraPosition);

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
uniform float uTime;

in vec3 vWorldPos;
in float vCamDist;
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

vec4 sampleStochasticNormalMap(
  sampler2D tex,
  vec2 uv,
  vec2 dx,
  vec2 dy,
  float maxAngleRad,
  float scaleJitter
) {
  float w1, w2, w3;
  vec2 id1, id2, id3;
  triangleGrid(uv, w1, w2, w3, id1, id2, id3);

  vec2 h1 = hash22(id1 + vec2(1.7, 9.2));
  vec2 h2 = hash22(id2 + vec2(1.7, 9.2));
  vec2 h3 = hash22(id3 + vec2(1.7, 9.2));

  float a1 = (h1.x - 0.5) * 2.0 * maxAngleRad;
  float a2 = (h2.x - 0.5) * 2.0 * maxAngleRad;
  float a3 = (h3.x - 0.5) * 2.0 * maxAngleRad;

  float sc1 = 1.0 + (h1.y - 0.5) * scaleJitter;
  float sc2 = 1.0 + (h2.y - 0.5) * scaleJitter;
  float sc3 = 1.0 + (h3.y - 0.5) * scaleJitter;

  mat2 r1 = rot2(a1);
  mat2 r2 = rot2(a2);
  mat2 r3 = rot2(a3);

  vec4 t1 = textureGrad(tex, r1 * (uv * sc1) + h1 * 17.31, r1 * dx * sc1, r1 * dy * sc1);
  vec4 t2 = textureGrad(tex, r2 * (uv * sc2) + h2 * 17.31, r2 * dx * sc2, r2 * dy * sc2);
  vec4 t3 = textureGrad(tex, r3 * (uv * sc3) + h3 * 17.31, r3 * dx * sc3, r3 * dy * sc3);

  vec2 n1 = rot2(-a1) * (t1.rg * 2.0 - 1.0);
  vec2 n2 = rot2(-a2) * (t2.rg * 2.0 - 1.0);
  vec2 n3 = rot2(-a3) * (t3.rg * 2.0 - 1.0);

  float varBoost = 1.0 / sqrt(max(w1 * w1 + w2 * w2 + w3 * w3, 0.25));
  vec2 nBlend = (n1 * w1 + n2 * w2 + n3 * w3) * varBoost;
  float hBlend = t1.b * w1 + t2.b * w2 + t3.b * w3;
  float aBlend = t1.a * w1 + t2.a * w2 + t3.a * w3;

  return vec4(nBlend, hBlend, aBlend);
}

vec3 sampleStochasticColorMap(sampler2D tex, vec2 uv, vec2 dx, vec2 dy) {
  float w1, w2, w3;
  vec2 id1, id2, id3;
  triangleGrid(uv, w1, w2, w3, id1, id2, id3);

  vec2 h1 = hash22(id1 + vec2(4.3, 2.9));
  vec2 h2 = hash22(id2 + vec2(4.3, 2.9));
  vec2 h3 = hash22(id3 + vec2(4.3, 2.9));

  mat2 r1 = rot2(h1.x * 6.2831853);
  mat2 r2 = rot2(h2.x * 6.2831853);
  mat2 r3 = rot2(h3.x * 6.2831853);

  float sc1 = 0.85 + h1.y * 0.32;
  float sc2 = 0.85 + h2.y * 0.32;
  float sc3 = 0.85 + h3.y * 0.32;

  vec3 c1 = textureGrad(tex, r1 * (uv * sc1) + h1 * 11.7, r1 * dx * sc1, r1 * dy * sc1).rgb;
  vec3 c2 = textureGrad(tex, r2 * (uv * sc2) + h2 * 11.7, r2 * dx * sc2, r2 * dy * sc2).rgb;
  vec3 c3 = textureGrad(tex, r3 * (uv * sc3) + h3 * 11.7, r3 * dx * sc3, r3 * dy * sc3).rgb;

  return c1 * w1 + c2 * w2 + c3 * w3;
}

vec3 evalMacroNormal(vec2 w, float dist) {
  float eps = clamp(0.24 + dist * 0.0042, 0.24, 3.6);
  float hL = sampleDesertHeightDist(w - vec2(eps, 0.0), dist);
  float hR = sampleDesertHeightDist(w + vec2(eps, 0.0), dist);
  float hD = sampleDesertHeightDist(w - vec2(0.0, eps), dist);
  float hU = sampleDesertHeightDist(w + vec2(0.0, eps), dist);
  return normalize(vec3(hL - hR, 2.0 * eps, hD - hU));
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

  float alpha = max(acos(NdotL), acos(NdotV));
  float beta = min(acos(NdotL), acos(NdotV));
  return NdotL * (A + B * cosPhi * sin(alpha) * tan(beta));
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
  return F0 + (1.0 - F0) * pow(max(1.0 - cosTheta, 0.0001), 5.0);
}

void main() {
  vec2 worldXZ = vWorldPos.xz;
  float dist = vCamDist;

  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(uSunDir);

  // 1. Crisp distance-matched analytical macro normal
  vec3 macroN = evalMacroNormal(worldXZ, dist);
  float slopeMag = length(macroN.xz);

  // Leeward avalanche slip-face mask
  float leewardFactor = dot(normalize(macroN.xz + vec2(0.0001)), WIND_DIR);
  float slipFaceMask = smoothstep(0.18, 0.44, slopeMag) * smoothstep(0.15, 0.72, leewardFactor);

  // 2. Pure world-space wind-aligned sand coordinates with bounded gentle meander
  // (Additive offset never multiplies world position magnitude -> zero stretching anywhere!)
  vec2 flowOffset = vec2(
    dSnoise(worldXZ * 0.018 + vec2(7.2, -3.9)) * 0.42 +
      dSnoise(worldXZ * 0.045 - vec2(4.1, 6.8)) * 0.14,
    dSnoise(worldXZ * 0.014 - vec2(2.7, 5.4)) * 0.30
  );
  vec2 windBase = vec2(dot(worldXZ, WIND_DIR), dot(worldXZ, WIND_PERP));
  vec2 warpedWindUV = windBase + flowOffset;

  // Precompute all UV derivatives in uniform control flow (GLSL ES 3.00 compliance)
  vec2 dWindX = dFdx(warpedWindUV);
  vec2 dWindY = dFdy(warpedWindUV);
  vec2 dWorldX = dFdx(worldXZ);
  vec2 dWorldY = dFdy(worldXZ);

  float primaryRippleFade = (1.0 - smoothstep(32.0, 210.0, dist)) * (1.0 - slipFaceMask * 0.90);
  float secondaryRippleFade = (1.0 - smoothstep(65.0, 380.0, dist)) * (1.0 - slipFaceMask * 0.72);
  float grainFade = 1.0 - smoothstep(7.0, 52.0, dist);
  float macroColorFade = 1.0 - smoothstep(90.0, 620.0, dist);
  float parallaxFade = 1.0 - smoothstep(10.0, 75.0, dist);

  float ripplePatch = smoothstep(0.22, 0.78, dValueNoise(worldXZ * 0.019 + vec2(12.3, -8.7)));

  // View & sun rays projected onto the local wind/world plane (clamped to prevent grazing smear)
  float viewSlopeClamp = max(abs(dot(V, macroN)), 0.45);
  vec2 viewWindRaw = vec2(dot(V.xz, WIND_DIR), dot(V.xz, WIND_PERP)) / viewSlopeClamp;
  vec2 viewWindDir = viewWindRaw / max(length(viewWindRaw) / 1.5, 1.0);
  vec2 viewWorldRaw = V.xz / viewSlopeClamp;
  vec2 viewWorldDir = viewWorldRaw / max(length(viewWorldRaw) / 1.5, 1.0);
  vec2 sunWindDir = vec2(dot(L.xz, WIND_DIR), dot(L.xz, WIND_PERP));

  // 3. THREE-LAYER STACKED PARALLAX SAND TEXTURES (depth without extra 3D geometry!)
  vec2 nAccumXZ = vec2(0.0);
  float rippleHeight = 0.5;
  float secondaryHeight = 0.5;
  float mineralMask = 0.0;
  float sparkleFacet = 0.0;
  float crestMicroMask = 0.0;
  float microSelfShadow = 1.0;

  // --- Layer 1 (Deepest stratum): Coarser secondary sand waves ---
  vec2 secUV = warpedWindUV * 0.072;
  if (secondaryRippleFade > 0.005) {
    // Deepest parallax offset lets primary ripples stack visibly over this stratum
    vec4 srProbe = sampleStochasticNormalMap(
      uSecondaryRippleMap,
      secUV,
      dWindX * 0.072,
      dWindY * 0.072,
      0.34,
      0.28
    );
    vec2 srShift = -viewWindDir * ((0.5 - srProbe.b) * 0.026 * parallaxFade);
    vec4 sr = sampleStochasticNormalMap(
      uSecondaryRippleMap,
      secUV + srShift,
      dWindX * 0.072,
      dWindY * 0.072,
      0.34,
      0.28
    );
    vec2 srWorld = sr.r * WIND_DIR + sr.g * WIND_PERP;
    nAccumXZ += srWorld * (0.36 + 0.18 * (1.0 - ripplePatch)) * secondaryRippleFade;
    mineralMask += sr.a * 0.58 * secondaryRippleFade;
    secondaryHeight = sr.b;
    rippleHeight = mix(rippleHeight, sr.b, 0.35 * secondaryRippleFade);
  }

  // --- Layer 2 (Middle stacked ripple sheet): Sharp primary wind ripples with micro-parallax & self-shadow ---
  vec2 priUV = warpedWindUV * 0.145;
  float priCrestHeight = 0.5;
  if (primaryRippleFade > 0.005) {
    // First parallax step probes crest height to offset view coordinate (stacked 2.5D relief)
    vec4 prProbe = sampleStochasticNormalMap(
      uPrimaryRippleMap,
      priUV,
      dWindX * 0.145,
      dWindY * 0.145,
      0.24,
      0.24
    );
    vec2 prShift = -viewWindDir * ((0.62 - prProbe.b) * 0.018 * parallaxFade);
    vec2 priShiftedUV = priUV + prShift;
    vec4 pr = sampleStochasticNormalMap(
      uPrimaryRippleMap,
      priShiftedUV,
      dWindX * 0.145,
      dWindY * 0.145,
      0.24,
      0.24
    );
    priCrestHeight = pr.b;

    // Micro-shadow cast by each ripple crest onto the trough and deeper stratum behind it
    float sunOcc = 0.0;
    if (parallaxFade > 0.02) {
      vec4 prLit = sampleStochasticNormalMap(
        uPrimaryRippleMap,
        priShiftedUV + sunWindDir * 0.022,
        dWindX * 0.145,
        dWindY * 0.145,
        0.24,
        0.24
      );
      sunOcc = clamp((prLit.b - pr.b) * 2.55, 0.0, 1.0);
      // Soft contact shadow cast by upper primary sheet onto lower secondary valleys
      float layerCast = clamp((0.55 - secondaryHeight) * 0.75 + 0.35, 0.0, 1.0);
      microSelfShadow = 1.0 - sunOcc * (0.42 + 0.16 * layerCast) * primaryRippleFade * parallaxFade;
    }

    // Weight primary layer strongly on crests so it visually stacks atop the coarser base stratum
    float layerStackWeight = mix(0.72, 1.14, smoothstep(0.28, 0.82, pr.b));
    vec2 prWorld = pr.r * WIND_DIR + pr.g * WIND_PERP;
    nAccumXZ += prWorld * (0.72 + 0.24 * ripplePatch) * primaryRippleFade * layerStackWeight;
    crestMicroMask = pr.a * primaryRippleFade;
    rippleHeight = mix(rippleHeight, pr.b, 0.74 * primaryRippleFade);
  }

  // --- Layer 3 (Top stacked silica film): Ultra-fine crisp quartz grains sitting above ripple crests ---
  float grainHeight = 0.5;
  if (grainFade > 0.005) {
    // Raised crests protrude toward the viewer (+viewWorldDir when rippleHeight > 0.5)
    vec2 grainShift = viewWorldDir * ((rippleHeight - 0.5) * 0.010 * parallaxFade);
    vec4 gr = sampleStochasticNormalMap(
      uGrainDetailMap,
      worldXZ * 0.68 + grainShift,
      dWorldX * 0.68,
      dWorldY * 0.68,
      3.14159,
      0.32
    );
    // Grains nest slightly sharper along upper wind-blown crests
    float topBoost = 0.85 + 0.42 * crestMicroMask;
    nAccumXZ += gr.rg * 0.36 * grainFade * topBoost;
    grainHeight = gr.b;
    sparkleFacet = gr.a * grainFade;
  }

  // Combine stacked normals cleanly with macro dune normal for sculpted 2.5D PBR depth
  vec3 N = normalize(vec3(macroN.x + nAccumXZ.x * 0.68, macroN.y, macroN.z + nAccumXZ.y * 0.68));

  // 4. Non-repeating regional + micro mineral albedo palette (linear space)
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
  // Subtle paler sunlit silica dust stacked onto upper ripple lips over darker lower valleys
  float stackLipContrast = smoothstep(0.35, 0.88, priCrestHeight) * primaryRippleFade;
  baseAlbedo *= 1.0 + crestMicroMask * 0.09 + stackLipContrast * 0.055;

  if (macroColorFade > 0.01) {
    vec2 colShift = viewWorldDir * ((rippleHeight - 0.5) * 0.014 * parallaxFade);
    vec3 detailCol = sampleStochasticColorMap(
      uSandColorMap,
      worldXZ * 0.29 + colShift,
      dWorldX * 0.29,
      dWorldY * 0.29
    );
    vec3 grainMod = mix(vec3(1.0), detailCol * 1.18, 0.62 * macroColorFade);
    baseAlbedo *= grainMod;
  }

  // 5. True PBR Material Calibration (per-texel Roughness + dielectric F0 = 0.04)
  // Smooth wind-packed ripple crests gleam slightly; rougher porous troughs scatter softly
  float packedCrest = clamp(crestMicroMask * 0.6 + rippleHeight * 0.4, 0.0, 1.0);
  float roughness = clamp(
    mix(0.88, 0.60, packedCrest * 0.72 + slipFaceMask * 0.28) + (0.5 - grainHeight) * 0.12 + mineralMask * 0.08,
    0.48,
    0.96
  );
  vec3 F0 = vec3(0.042);

  // Macro terrain self-shadowing matched cleanly to distance-filtered heights
  float hSelf = vWorldPos.y + 0.20;
  float hStep1 = sampleDesertHeightDist(worldXZ + L.xz * 7.5, dist);
  float hStep2 = sampleDesertHeightDist(worldXZ + L.xz * 20.0, dist);
  float hStep3 = sampleDesertHeightDist(worldXZ + L.xz * 44.0, dist);
  float occ1 = (hStep1 - (hSelf + L.y * 7.5)) * 0.30;
  float occ2 = (hStep2 - (hSelf + L.y * 20.0)) * 0.15;
  float occ3 = (hStep3 - (hSelf + L.y * 44.0)) * 0.072;
  float macroShadow = 1.0 - clamp(smoothstep(0.05, 0.96, max(max(occ1, occ2), occ3)), 0.0, 0.89);
  float totalShadow = macroShadow * microSelfShadow;

  // Stacked crevice AO darkens deep inter-ripple valleys for rich non-3D layered depth
  float hemiAO = clamp(0.66 + 0.34 * macroN.y * (0.65 + 0.35 * altNorm), 0.50, 1.0);
  float stackedAO = mix(
    1.0,
    (0.72 + 0.32 * rippleHeight) * (0.86 + 0.16 * secondaryHeight) * (0.92 + 0.10 * grainHeight),
    primaryRippleFade * 0.76 + secondaryRippleFade * 0.34
  );

  // Direct dusk sun light (energy-conserving Oren-Nayar diffuse + Cook-Torrance GGX specular)
  vec3 H = normalize(L + V);
  float NdotL = max(dot(N, L), 0.0);
  float NdotV = max(dot(N, V), 0.001);
  float NdotH = max(dot(N, H), 0.0);
  float HdotV = max(dot(H, V), 0.0);

  vec3 F = fresnelSchlick(HdotV, F0);
  float D = distributionGGX(NdotH, roughness);
  float G = geometrySmithGGX(NdotV, max(NdotL, 0.001), roughness);
  vec3 ggxSpec = (D * G * F) / max(4.0 * NdotV * max(NdotL, 0.001), 0.001);

  vec3 kD = vec3(1.0) - F;
  vec3 sunColor = vec3(2.65, 1.12, 0.44);
  float orenDiff = orenNayarDiffuse(N, L, V, roughness);

  vec3 directDiffuse = baseAlbedo * kD * orenDiff * sunColor * totalShadow * stackedAO;
  vec3 directSpec = ggxSpec * NdotL * sunColor * totalShadow * 1.18;

  // Indirect dusk twilight IBL (cool indigo-mauve sky fill + warm sand bounce + grazing Fresnel sky sheen)
  float upSky = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  float antiSunFacing = clamp(dot(N, -normalize(vec3(L.x, -0.35, L.z))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyFillZenith = vec3(0.098, 0.098, 0.202);
  vec3 skyFillHorizon = vec3(0.245, 0.142, 0.188);
  vec3 skyIrradiance = mix(skyFillHorizon, skyFillZenith, upSky);
  vec3 sandBounce = vec3(0.145, 0.075, 0.060) * (1.0 - upSky) * 0.72;
  vec3 ambientDiffuse = baseAlbedo * (skyIrradiance * (0.72 + 0.35 * antiSunFacing) + sandBounce) * hemiAO * stackedAO;

  // Subtle grazing twilight sky reflection across individual ripple backs
  vec3 R = reflect(-V, N);
  vec3 envRefl = evalDuskSky(R, false);
  vec3 Fenv = fresnelSchlick(NdotV, F0) * (1.0 - roughness * 0.72);
  vec3 ambientSpec = envRefl * Fenv * hemiAO * (0.35 + 0.65 * stackedAO) * 0.42;

  // Subsurface dusk crest rim scatter
  float backLight = pow(max(dot(V, -L), 0.0001), 3.6);
  float crestRim = pow(max(1.0 - NdotV, 0.0001), 2.8) * smoothstep(0.1, 0.85, N.y + 0.2);
  vec3 crestScatter = vec3(1.28, 0.49, 0.21) * backLight * crestRim * (0.35 + 0.65 * macroShadow) * 0.36;

  // Sparkling individual silica quartz crystal micro-glints atop ripple layers
  float glintFade = (1.0 - smoothstep(4.0, 44.0, dist)) * totalShadow * smoothstep(0.02, 0.22, NdotL);
  if (glintFade > 0.005) {
    vec2 cellG = floor(worldXZ * 95.0);
    vec2 gHash = hash22(cellG + vec2(3.7, 11.1));
    vec3 microN = normalize(N + vec3(gHash.x - 0.5, 0.0, gHash.y - 0.5) * 0.55);
    float microSpec = pow(max(dot(microN, H), 0.0001), 85.0);
    float glint = smoothstep(0.79, 0.99, sparkleFacet) * microSpec * glintFade;
    directSpec += vec3(2.5, 1.40, 0.75) * glint * 0.95;
  }

  vec3 litColor = directDiffuse + directSpec + ambientDiffuse + ambientSpec + crestScatter;

  // 6. Physically matched dusk aerial perspective
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  vec3 fogCol = evalDuskSky(viewDir, false);

  float lowDust = exp(-max(vWorldPos.y, 0.0) * 0.032) * 0.35;
  float fogDensity = 0.00142 + lowDust * 0.00055;
  float fogFactor = 1.0 - exp(-pow(max(dist * fogDensity, 0.0001), 1.32));
  float edgeMelt = smoothstep(1380.0, 2180.0, dist);
  fogFactor = clamp(max(fogFactor, edgeMelt), 0.0, 1.0);

  float sunGlaze = pow(max(dot(viewDir, L), 0.0001), 3.0) * smoothstep(60.0, 800.0, dist);
  fogCol += vec3(0.42, 0.16, 0.06) * sunGlaze * 0.25;

  vec3 finalHdr = mix(litColor, fogCol, fogFactor);

  vec3 col = acesToneMap(finalHdr * 1.05);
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

out float vAlpha;
out float vSunDot;

${DESERT_NOISE_GLSL}

void main() {
  vec2 drift = WIND_DIR * uTime * (1.8 + aSeed.y * 2.4);
  vec2 rawPos = aSeed.xz * uSpan + drift;

  vec2 rel = mod(rawPos - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  vec2 worldXZ = uCamXZ + rel;

  float groundY = sampleDesertHeight(worldXZ);
  float floatWave = sin(uTime * (0.5 + aSeed.y * 0.9) + aSeed.x * 31.4) * 0.45;
  float y = groundY + 0.35 + aSeed.y * 5.8 + floatWave;

  vec3 worldPos = vec3(worldXZ.x, y, worldXZ.y);
  vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPos;

  float dist = length(rel);
  float boxFade = 1.0 - smoothstep(uSpan * 0.30, uSpan * 0.49, max(abs(rel.x), abs(rel.y)));
  float nearFade = smoothstep(2.5, 11.0, dist);
  float heightBias = smoothstep(4.0, 26.0, groundY) * 0.65 + 0.35;

  vAlpha = boxFade * nearFade * heightBias * (0.14 + 0.14 * aSeed.y);
  vec3 viewDir = normalize(worldPos - cameraPosition);
  vSunDot = clamp(dot(viewDir, normalize(uSunDir)), 0.0, 1.0);

  float baseSize = mix(115.0, 290.0, aSeed.y);
  gl_PointSize = clamp((baseSize * uPixelRatio) / max(-mvPos.z, 1.0), 1.5, 72.0);
}
`;

export const WIND_DRIFT_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform sampler2D uSpriteMap;
in float vAlpha;
in float vSunDot;
out vec4 fragColor;

void main() {
  vec4 tex = texture(uSpriteMap, gl_PointCoord);
  if (tex.a < 0.01) discard;

  vec3 coolDust = vec3(0.46, 0.33, 0.36);
  vec3 warmDust = vec3(0.95, 0.60, 0.36);
  vec3 col = mix(coolDust, warmDust, pow(max(vSunDot, 0.0001), 1.6));

  fragColor = vec4(col, tex.a * vAlpha);
}
`;
