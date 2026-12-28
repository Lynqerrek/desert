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

  vec3 sunDir = uSunDir;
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

  float vOff = (h - 0.075) * (1.0 / 0.072);
  float venusBand = exp(-(vOff * vOff)) * antiSun;
  horizonBand += beltOfVenus * venusBand * 0.48;

  float earthShadow = (1.0 - smoothstep(0.0, 0.055, h)) * antiSun;
  horizonBand = mix(horizonBand, vec3(0.048, 0.045, 0.082), earthShadow * 0.65);

  float horizonMix = exp(-h * 5.6);
  sky = mix(sky, horizonBand, horizonMix);

  float sdPos = max(sunDot, 0.0);
  float sd2 = sdPos * sdPos;
  float sd4 = sd2 * sd2;
  float sd8 = sd4 * sd4;
  float sd16 = sd8 * sd8;
  float mieWide = sd4 * exp(-h * 3.3);
  float mieTight = (sd16 * sd4 * sd2) * exp(-h * 6.4);
  sky += vec3(1.00, 0.42, 0.14) * mieWide * 0.58;
  sky += vec3(1.58, 0.78, 0.29) * mieTight * 0.72;

  float dustApron = exp(-h * 17.5);
  vec3 apronCol = mix(vec3(0.115, 0.078, 0.118), vec3(1.06, 0.47, 0.175), pow(max(sunSide, 0.0001), 1.55));
  sky = mix(sky, apronCol, dustApron * 0.62);

  if (includeSunDisc) {
    float sunAngle = acos(clamp(sunDot, -1.0, 1.0));
    float discRadius = 0.029;
    float disc = 1.0 - smoothstep(discRadius * 0.72, discRadius * 1.12, sunAngle);
    float innerRatio = sunAngle * (1.0 / discRadius);
    float innerLimb = clamp(1.0 - innerRatio * innerRatio, 0.0001, 1.0);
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
    float sunDot = dot(dir, uSunDir);
    float sunLit = smoothstep(-0.25, 0.92, sunDot);
    float sdPos = max(sunDot, 0.0);
    float sd2 = sdPos * sdPos;
    float sd6 = sd2 * sd2 * sd2;

    vec3 cloudCool = vec3(0.115, 0.072, 0.118);
    vec3 cloudWarm = vec3(1.18, 0.46, 0.24);
    vec3 cloudEdge = vec3(1.75, 0.85, 0.42);
    vec3 cloudCol = mix(cloudCool, cloudWarm, pow(max(sunLit, 0.0001), 1.25));
    cloudCol = mix(cloudCol, cloudEdge, sd6 * (1.0 - streakMask * 0.5) * 0.6);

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
  float w1, w2, w3;
  vec2 off1, off2, off3;
  mat2 sr1, sr2, sr3;
  mat2 ir1, ir2, ir3;
  float sc1, sc2, sc3;
};

StochasticBasis buildStochasticBasis(vec2 uv, float maxAngleRad, float scaleJitter) {
  StochasticBasis b;
  float w1, w2, w3;
  vec2 id1, id2, id3;
  triangleGrid(uv, w1, w2, w3, id1, id2, id3);
  b.w1 = w1;
  b.w2 = w2;
  b.w3 = w3;

  vec2 h1 = hash22(id1 + vec2(1.7, 9.2));
  vec2 h2 = hash22(id2 + vec2(1.7, 9.2));
  vec2 h3 = hash22(id3 + vec2(1.7, 9.2));

  float a1 = (h1.x - 0.5) * 2.0 * maxAngleRad;
  float a2 = (h2.x - 0.5) * 2.0 * maxAngleRad;
  float a3 = (h3.x - 0.5) * 2.0 * maxAngleRad;

  b.sc1 = 1.0 + (h1.y - 0.5) * scaleJitter;
  b.sc2 = 1.0 + (h2.y - 0.5) * scaleJitter;
  b.sc3 = 1.0 + (h3.y - 0.5) * scaleJitter;

  mat2 r1 = rot2(a1);
  mat2 r2 = rot2(a2);
  mat2 r3 = rot2(a3);

  b.sr1 = r1 * b.sc1;
  b.sr2 = r2 * b.sc2;
  b.sr3 = r3 * b.sc3;
  b.ir1 = transpose(r1) * b.sc1;
  b.ir2 = transpose(r2) * b.sc2;
  b.ir3 = transpose(r3) * b.sc3;

  b.off1 = h1 * 17.31;
  b.off2 = h2 * 17.31;
  b.off3 = h3 * 17.31;
  return b;
}

float sampleStochasticHeightLod(sampler2D tex, StochasticBasis b, vec2 uv, float lod) {
  float sum = 0.0;
  float wSum = 0.0;
  if (b.w1 > 0.015) {
    sum += textureLod(tex, b.sr1 * uv + b.off1, lod).b * b.w1;
    wSum += b.w1;
  }
  if (b.w2 > 0.015) {
    sum += textureLod(tex, b.sr2 * uv + b.off2, lod).b * b.w2;
    wSum += b.w2;
  }
  if (b.w3 > 0.015) {
    sum += textureLod(tex, b.sr3 * uv + b.off3, lod).b * b.w3;
    wSum += b.w3;
  }
  return sum / max(wSum, 0.0001);
}

vec4 sampleStochasticNormalWithBasis(sampler2D tex, StochasticBasis b, vec2 uv, vec2 dx, vec2 dy) {
  vec2 nSum = vec2(0.0);
  float hSum = 0.0;
  float aSum = 0.0;
  float wSum = 0.0;
  float wSqSum = 0.0;

  if (b.w1 > 0.015) {
    vec4 t1 = textureGrad(tex, b.sr1 * uv + b.off1, b.sr1 * dx, b.sr1 * dy);
    nSum += (b.ir1 * (t1.rg * 2.0 - 1.0)) * b.w1;
    hSum += t1.b * b.w1;
    aSum += t1.a * b.w1;
    wSum += b.w1;
    wSqSum += b.w1 * b.w1;
  }
  if (b.w2 > 0.015) {
    vec4 t2 = textureGrad(tex, b.sr2 * uv + b.off2, b.sr2 * dx, b.sr2 * dy);
    nSum += (b.ir2 * (t2.rg * 2.0 - 1.0)) * b.w2;
    hSum += t2.b * b.w2;
    aSum += t2.a * b.w2;
    wSum += b.w2;
    wSqSum += b.w2 * b.w2;
  }
  if (b.w3 > 0.015) {
    vec4 t3 = textureGrad(tex, b.sr3 * uv + b.off3, b.sr3 * dx, b.sr3 * dy);
    nSum += (b.ir3 * (t3.rg * 2.0 - 1.0)) * b.w3;
    hSum += t3.b * b.w3;
    aSum += t3.a * b.w3;
    wSum += b.w3;
    wSqSum += b.w3 * b.w3;
  }

  float invW = 1.0 / max(wSum, 0.0001);
  float normSq = wSqSum * invW * invW;
  float rawVar = 1.0 / sqrt(max(normSq, 0.333));
  float varBoost = mix(1.0, rawVar, 0.55);
  return vec4(nSum * invW * varBoost, hSum * invW, aSum * invW);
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
  return sampleStochasticNormalWithBasis(tex, b, uv, dx, dy);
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
vec3 evalMacroNormalAndCenter(vec2 w, float filterDist, float pixelFootprint, out float outCenterH) {
  float baseEps = clamp(0.18 + filterDist * 0.0018, 0.18, 1.8);
  float r = clamp(max(baseEps, pixelFootprint * 0.55), 0.38, 3.6);
  float h0 = sampleDesertHeightDist(w + vec2(0.8660254, -0.5) * r, filterDist);
  float h1 = sampleDesertHeightDist(w + vec2(-0.8660254, -0.5) * r, filterDist);
  float h2 = sampleDesertHeightDist(w + vec2(0.0, 1.0) * r, filterDist);
  outCenterH = (h0 + h1 + h2) * 0.3333333;
  return normalize(vec3((h1 - h0) * 1.7320508, 3.0 * r, h0 + h1 - 2.0 * h2));
}

// Fast cached-basis multi-step Parallax Occlusion Mapping (POM) with secant refinement.
// Uses precomputed StochasticBasis + mip-matched textureLod (1x trilinear) inside the loop.
vec2 raymarchRipplePOMCached(
  sampler2D tex,
  StochasticBasis b,
  vec2 baseUV,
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

  vec2 curUV = baseUV;
  float curLayerDepth = 0.0;
  float curTexDepth = 1.0 - sampleStochasticHeightLod(tex, b, curUV, lod);

  float prevTexDepth = curTexDepth;
  vec2 prevUV = curUV;

  for (int i = 0; i < 10; i++) {
    if (float(i) >= layersF || curLayerDepth >= curTexDepth) break;
    prevUV = curUV;
    prevTexDepth = curTexDepth;
    curUV += deltaUV;
    curLayerDepth += layerDepth;
    curTexDepth = 1.0 - sampleStochasticHeightLod(tex, b, curUV, lod);
  }

  float afterDepth = curTexDepth - curLayerDepth;
  float beforeDepth = prevTexDepth - (curLayerDepth - layerDepth);
  float denom = afterDepth - beforeDepth;
  float weight = abs(denom) > 0.0001 ? clamp(afterDepth / denom, 0.0, 1.0) : 0.0;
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

  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  vec3 V = -viewDir;
  vec3 L = uSunDir;

  // Early-out fog computation: skip all heavy shading for fully horizon-fogged pixels (< 0.8% weight)
  float lowDust = exp(-max(vWorldPos.y, 0.0) * 0.032) * 0.35;
  float fogDensity = 0.00142 + lowDust * 0.00055;
  float fogFactor = 1.0 - exp(-pow(max(dist * fogDensity, 0.0001), 1.32));
  float edgeMelt = smoothstep(1380.0, 2180.0, dist);
  fogFactor = clamp(max(fogFactor, edgeMelt), 0.0, 1.0);

  vec3 fogCol = evalDuskSky(viewDir, false);
  float vDotL = max(dot(viewDir, L), 0.0);
  float sunGlaze = (vDotL * vDotL * vDotL) * smoothstep(60.0, 800.0, dist);
  fogCol += vec3(0.42, 0.16, 0.06) * sunGlaze * 0.25;

  if (fogFactor > 0.992) {
    vec3 col = acesToneMap(fogCol * 1.05);
    col = linearToSrgb(col);
    float dither = (ditherHash(gl_FragCoord.xy + fract(uTime * 0.05)) - 0.5) / 255.0;
    fragColor = vec4(clamp(col + vec3(dither), 0.0, 1.0), 1.0);
    return;
  }

  // 1. Centered 3-tap equilateral macro normal sharing exact center height hCenter with macroShadow
  float pixelFootprint = max(length(dWorldX), length(dWorldY));
  float hCenter = 0.0;
  vec3 macroN = evalMacroNormalAndCenter(worldXZ, vCamXZDist, pixelFootprint, hCenter);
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
    vec2 baseTrackUV = fract(worldXZ * invTrackSpan);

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

        vec2 curUV = fract(baseTrackUV + rayPerUnitH * hTop);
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
          curUV = fract(curUV + dUV);
          curLayerH -= dH;
          curMapH = (textureLod(uTrackMap, curUV, 0.0).r - neutral) * hDecodeScale;
        }

        // Secant linear intersection refinement -> silky smooth concave walls with zero layer slicing lines
        float afterDiff = curMapH - curLayerH;
        float beforeDiff = prevMapH - prevLayerH;
        float denom = afterDiff - beforeDiff;
        float wSecant = abs(denom) > 0.0001 ? clamp(afterDiff / denom, 0.0, 1.0) : 0.0;
        // Shortest wrapped delta blend across torus seam
        vec2 uvDiff = prevUV - curUV;
        uvDiff -= round(uvDiff);
        trackUV = fract(curUV + uvDiff * wSecant);
        hitRawH = mix(curMapH, prevMapH, wSecant);
      }

      vec4 tCenter = textureLod(uTrackMap, trackUV, 0.0);
      float rawCenterH = (tCenter.r - neutral) * hDecodeScale;
      trackH = rawCenterH * trackWindowMask;
      trackCompact = tCenter.g * trackWindowMask;
      trackAO = tCenter.b * trackWindowMask;
      trackSharp = tCenter.a * trackWindowMask;

      // Exact physical Scharr 3x3 gradient filter (zero boxy diamond artifacts, true 1:1 slope math!)
      float tStep = uTrackTexel * 1.38;
      float hTL = (textureLod(uTrackMap, fract(trackUV + vec2(-tStep, -tStep)), 0.0).r - neutral) * hDecodeScale;
      float hTC = (textureLod(uTrackMap, fract(trackUV + vec2(0.0, -tStep)), 0.0).r - neutral) * hDecodeScale;
      float hTR = (textureLod(uTrackMap, fract(trackUV + vec2(tStep, -tStep)), 0.0).r - neutral) * hDecodeScale;
      float hML = (textureLod(uTrackMap, fract(trackUV + vec2(-tStep, 0.0)), 0.0).r - neutral) * hDecodeScale;
      float hMR = (textureLod(uTrackMap, fract(trackUV + vec2(tStep, 0.0)), 0.0).r - neutral) * hDecodeScale;
      float hBL = (textureLod(uTrackMap, fract(trackUV + vec2(-tStep, tStep)), 0.0).r - neutral) * hDecodeScale;
      float hBC = (textureLod(uTrackMap, fract(trackUV + vec2(0.0, tStep)), 0.0).r - neutral) * hDecodeScale;
      float hBR = (textureLod(uTrackMap, fract(trackUV + vec2(tStep, tStep)), 0.0).r - neutral) * hDecodeScale;

      // Weighted Scharr kernel normalized by 32.0 -> converted directly into physical meters (dh / dx)
      float dHdx = (3.0 * (hTL - hTR) + 10.0 * (hML - hMR) + 3.0 * (hBL - hBR)) * (1.0 / 32.0);
      float dHdz = (3.0 * (hTL - hBL) + 10.0 * (hTC - hBC) + 3.0 * (hTR - hBR)) * (1.0 / 32.0);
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
      float laplacian = (hTC + hBC + hML + hMR - 4.0 * rawCenterH);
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
          float sh = (textureLod(uTrackMap, fract(trackUV + sunPerUnitH * dhRay), 0.0).r - neutral) * hDecodeScale;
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
    vec2 srHitUV = secUV;
    if (pomFade > 0.01) {
      float secLod = clamp(0.5 * log2(max(max(dot(secDX, secDX), dot(secDY, secDY)) * 1048576.0, 1.0)), 0.0, 9.0);
      srHitUV = raymarchRipplePOMCached(uSecondaryRippleMap, secBasis, secUV, secLod, Vts, 0.0068 * pomFade);
    }
    vec4 sr = sampleStochasticNormalWithBasis(uSecondaryRippleMap, secBasis, srHitUV, secDX, secDY);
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
    vec2 priHitUV = priUV;
    float priLod = 0.0;
    if (pomFade > 0.01) {
      priLod = clamp(0.5 * log2(max(max(dot(priDX, priDX), dot(priDY, priDY)) * 1048576.0, 1.0)), 0.0, 9.0);
      priHitUV = raymarchRipplePOMCached(uPrimaryRippleMap, priBasis, priUV, priLod, Vts, 0.0046 * pomFade);
      pomDeltaWindMeters = (priHitUV - priUV) / 0.145;
    }
    vec4 pr = sampleStochasticNormalWithBasis(uPrimaryRippleMap, priBasis, priHitUV, priDX, priDY);
    priCrestHeight = pr.b;

    // 4-step tangent-space relief self-shadowing reusing cached basis + 1x trilinear LOD taps
    float sunSlopeFade = smoothstep(0.05, 0.30, Lts.z);
    if (pomFade > 0.02 && sunSlopeFade > 0.01) {
      vec2 sunStepUV = (Lts.xy / max(Lts.z, 0.24)) * 0.0046 * 0.28;
      float sunLen = length(sunStepUV);
      if (sunLen > 0.0042) {
        sunStepUV *= 0.0042 / sunLen;
      }
      float maxOcc = 0.0;
      float baseH = pr.b;
      for (int s = 1; s <= 4; s++) {
        float fs = float(s);
        float sh = sampleStochasticHeightLod(uPrimaryRippleMap, priBasis, priHitUV + sunStepUV * fs, priLod);
        float occ = (sh - baseH - fs * 0.06) * 2.5;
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
    float hStep1 = sampleDesertHeightDist(worldXZ + L.xz * 7.5, vCamXZDist);
    float hStep2 = sampleDesertHeightDist(worldXZ + L.xz * 20.0, vCamXZDist);
    float hStep3 = sampleDesertHeightDist(worldXZ + L.xz * 44.0, vCamXZDist);
    float occ1 = (hStep1 - (hSelf + L.y * 7.5)) * 0.30;
    float occ2 = (hStep2 - (hSelf + L.y * 20.0)) * 0.15;
    float occ3 = (hStep3 - (hSelf + L.y * 44.0)) * 0.072;
    macroShadow = 1.0 - clamp(smoothstep(0.05, 0.96, max(max(occ1, occ2), occ3)), 0.0, 0.89);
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
  vec3 sunColor = vec3(2.65, 1.12, 0.44);
  float orenDiff = orenNayarDiffuse(N, L, V, roughness);

  // Apply stackedAO only to ambient irradiance (not double-darkening direct sunlit curves)
  vec3 directDiffuse = baseAlbedo * kD * orenDiff * sunColor * totalShadow;
  vec3 directSpec = ggxSpec * NdotL * sunColor * totalShadow * 1.18;

  // Indirect dusk twilight IBL (cool indigo-mauve sky fill + warm sand bounce + grazing Fresnel sky sheen)
  float upSky = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  float antiSunFacing = clamp(dot(N, -normalize(vec3(L.x, -0.35, L.z))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyFillZenith = vec3(0.098, 0.098, 0.202);
  vec3 skyFillHorizon = vec3(0.245, 0.142, 0.188);
  vec3 skyIrradiance = mix(skyFillHorizon, skyFillZenith, upSky);
  vec3 sandBounce = vec3(0.145, 0.075, 0.060) * (1.0 - upSky) * 0.72;
  vec3 ambientDiffuse = baseAlbedo * (skyIrradiance * (0.72 + 0.35 * antiSunFacing) + sandBounce) * hemiAO * stackedAO;

  vec3 R = reflect(-V, N);
  vec3 envRefl = evalDuskSky(R, false);
  vec3 Fenv = fresnelSchlick(NdotV, F0) * (1.0 - roughness * 0.72);
  vec3 ambientSpec = envRefl * Fenv * hemiAO * (0.35 + 0.65 * stackedAO) * 0.42;

  // Subsurface dusk crest rim scatter + warm backlit highlight along freshly sheared berm ridges
  float crestRim = pow(max(1.0 - NdotV, 0.0001), 2.8) * smoothstep(0.1, 0.85, N.y + 0.2);
  // Only raised berm crests catch warm backlit amber glow — never shadowed inner pit floors
  float bermBacklight = trackSharp * smoothstep(-0.02, 0.14, trackH) * (0.25 + 0.75 * NdotL) * trackShadow;
  vec3 crestScatter = vec3(1.28, 0.49, 0.21) * (backLight * crestRim * 0.36 + bermBacklight * 0.28) * (0.35 + 0.65 * macroShadow);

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

  // 6. Physically matched dusk aerial perspective (fogCol & fogFactor precomputed above)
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
uniform vec2 uWindOffset;
uniform float uWindGust;

out float vAlpha;
out float vSunDot;

${DESERT_NOISE_GLSL}

void main() {
  vec2 drift = uWindOffset * (5.6 + aSeed.y * 6.4);
  vec2 rawPos = aSeed.xz * uSpan + drift;

  vec2 rel = mod(rawPos - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  vec2 worldXZ = uCamXZ + rel;

  float groundY = sampleDesertHeight(worldXZ);
  float floatWave = sin(uTime * (0.75 + aSeed.y * 1.25) + aSeed.x * 31.4) * (0.34 + uWindGust * 0.24);
  // Half of the sand drift skims directly across the dune surface; the rest rolls overhead
  float lowBand = aSeed.y < 0.5 ? aSeed.y * 1.85 : 0.85 + (aSeed.y - 0.5) * 8.4;
  float y = groundY + 0.08 + lowBand * (1.0 - uWindGust * 0.12) + floatWave;

  vec3 worldPos = vec3(worldXZ.x, y, worldXZ.y);
  vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
  gl_Position = projectionMatrix * mvPos;

  float dist = length(rel);
  float boxFade = 1.0 - smoothstep(uSpan * 0.30, uSpan * 0.49, max(abs(rel.x), abs(rel.y)));
  float nearFade = smoothstep(1.2, 5.2, dist);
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
in float vAlpha;
in float vSunDot;
out vec4 fragColor;

void main() {
  vec4 tex = texture(uSpriteMap, gl_PointCoord);
  if (tex.a < 0.01) discard;

  vec3 coolDust = vec3(0.42, 0.29, 0.30);
  vec3 warmDust = vec3(0.86, 0.54, 0.31);
  vec3 col = mix(coolDust, warmDust, pow(max(vSunDot, 0.0001), 1.45));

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
  vec2 liveWDir = normalize(uWindDir + vec2(0.0001));
  vec2 perpDir = vec2(-liveWDir.y, liveWDir.x);

  // Fine crisp airborne sand grains with occasional larger close bokeh passes
  float sizeRank = pow(aSeed.w, 1.45);
  float isCloseBokeh = step(0.93, aSeed.w);

  // Height-stratified wind speed: faster overhead gusts, skimming saltation low over crests
  float speedMul = mix(4.8, 12.2, aSeed.y);
  float swirlFreq = 1.4 + aSeed.w * 2.4;
  float swirl = sin(uTime * swirlFreq + aSeed.x * 37.0) * (0.20 + aSeed.y * 0.55);
  vec2 rawPos = aSeed.xz * uSpan + uWindOffset * speedMul + perpDir * swirl;

  vec2 rel = mod(rawPos - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  vec2 worldXZ = uCamXZ + rel;

  // Dual-scale gust plume clustering so air sand sweeps across the dunes in living ribbons
  vec2 plumeXZ = worldXZ - uWindOffset * 2.1;
  vec2 plumeUV = vec2(dot(plumeXZ, liveWDir) * 0.11, dot(plumeXZ, perpDir) * 0.34);
  float plumeA = dValueNoise(plumeUV);
  float plumeB = dValueNoise(plumeUV * vec2(2.3, 1.9) + vec2(5.7, -3.1));
  float plumeMask = smoothstep(0.14, 0.80, plumeA * 0.68 + plumeB * 0.32 + uWindGust * 0.32);

  float groundY = sampleDesertHeight(worldXZ);
  float groundSun = sampleDesertHeight(worldXZ + uSunDir.xz * 1.4);
  float sunSlopeLit = smoothstep(-0.32, 0.22, (groundY - groundSun) * 0.72 + 0.16);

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
  vec4 clipCur = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  gl_Position = clipCur;

  // Project live 3D velocity vector into screen space for true wind-aligned sand streaks
  vec3 windVel3 = vec3(liveWDir.x, vertVel, liveWDir.y) * (0.55 + uWindSpeed * 0.45 + uWindGust * 0.65);
  vec4 clipAhead = projectionMatrix * viewMatrix * vec4(worldPos + windVel3 * 0.16, 1.0);
  vec2 ndcCur = clipCur.xy / max(clipCur.w, 0.001);
  vec2 ndcAhead = clipAhead.xy / max(clipAhead.w, 0.001);
  vec2 screenVel = ndcAhead - ndcCur;
  float screenLen = length(screenVel);
  vStreakDir = screenLen > 0.0002 ? screenVel / screenLen : vec2(1.0, 0.0);
  vStreakDir.y = -vStreakDir.y;
  vStreakLen = clamp(screenLen * 11.0 + uWindGust * 0.45, 0.15, 0.90);

  float viewDist = length(worldPos - cameraPosition);
  float edgeDist = max(abs(rel.x), abs(rel.y));
  float boxFade = 1.0 - smoothstep(uSpan * 0.35, uSpan * 0.495, edgeDist);
  float nearFade = smoothstep(0.42, 1.25, viewDist);
  float farFade = 1.0 - smoothstep(13.5, 29.0, viewDist);
  float windVis = clamp(0.84 + uWindSpeed * 0.22 + uWindGust * 0.48, 0.76, 1.62);

  float baseOpacity = mix(mix(0.76, 0.96, aSeed.y), 0.36, isCloseBokeh);
  vAlpha = clamp(boxFade * nearFade * farFade * mix(0.42, 1.0, plumeMask) * baseOpacity * windVis, 0.0, 1.0);

  vec3 viewDir = normalize(worldPos - cameraPosition);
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

  vec3 shadowDot = vec3(0.76, 0.56, 0.36);
  vec3 litDot = vec3(0.98, 0.80, 0.54);
  vec3 glintCol = vec3(1.0, 0.91, 0.74);
  vec3 col = mix(shadowDot, litDot, smoothstep(0.06, 0.84, vSunDot));
  col = mix(col, glintCol, vGlint * 0.45);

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
  vec2 liveWDir = normalize(uWindDir + vec2(0.0001));
  vec2 perpDir = vec2(-liveWDir.y, liveWDir.x);

  // Fine drifting dust motes swirling gently in the dusk breeze
  float driftSpeed = mix(1.6, 4.2, aSeed.y);
  float eddyA = sin(uTime * (0.5 + aSeed.w * 0.7) + aSeed.x * 29.1) * (0.65 + aSeed.y * 1.15);
  float eddyB = cos(uTime * (0.38 + aSeed.y * 0.55) + aSeed.z * 23.7) * 0.58;
  vec2 rawPos = aSeed.xz * uSpan + uWindOffset * driftSpeed + perpDir * eddyA + liveWDir * eddyB;

  vec2 rel = mod(rawPos - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  vec2 worldXZ = uCamXZ + rel;

  float groundY = sampleDesertHeight(worldXZ);
  float floatWave = sin(uTime * (0.55 + aSeed.y * 0.85) + aSeed.w * 19.3) * (0.28 + uWindGust * 0.22);
  float heightAbove = 0.14 + pow(aSeed.y, 1.12) * 4.8 + floatWave;

  vec3 worldPos = vec3(worldXZ.x, groundY + heightAbove, worldXZ.y);
  vec4 clipCur = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  gl_Position = clipCur;

  float viewDist = length(worldPos - cameraPosition);
  float edgeDist = max(abs(rel.x), abs(rel.y));
  float boxFade = 1.0 - smoothstep(uSpan * 0.34, uSpan * 0.495, edgeDist);
  float nearFade = smoothstep(0.65, 1.85, viewDist);
  float farFade = 1.0 - smoothstep(16.0, 32.0, viewDist);

  float pulse = 0.60 + 0.40 * sin(uTime * (1.1 + aSeed.w * 1.7) + aSeed.x * 41.0 + aSeed.z * 17.0);
  float windVis = clamp(0.75 + uWindSpeed * 0.14 + uWindGust * 0.22, 0.65, 1.25);
  vAlpha = clamp(boxFade * nearFade * farFade * pulse * mix(0.24, 0.56, aSeed.w) * windVis, 0.0, 0.68);

  vec3 viewDir = normalize(worldPos - cameraPosition);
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

  vec3 coolMote = vec3(0.78, 0.58, 0.42);
  vec3 warmMote = vec3(0.97, 0.79, 0.56);
  vec3 col = mix(coolMote, warmMote, smoothstep(0.08, 0.88, vSunDot));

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
  vec2 liveWDir = normalize(uWindDir + vec2(0.0001));

  // Anchor stays permanently locked in world space as the camera moves
  vec2 anchorRel = mod(aSeed.xz * uSpan - uCamXZ + uSpan * 0.5, uSpan) - uSpan * 0.5;
  vec2 anchorXZ = uCamXZ + anchorRel;

  // Measure real dune gradient at anchor so sand flows strictly DOWNHILL (+ light wind push)
  float eps = 0.65;
  float h0 = sampleDesertHeight(anchorXZ);
  float hX = sampleDesertHeight(anchorXZ + vec2(eps, 0.0));
  float hZ = sampleDesertHeight(anchorXZ + vec2(0.0, eps));
  vec2 grad0 = vec2(hX - h0, hZ - h0) / eps;
  float slope0 = length(grad0);
  vec2 down0 = slope0 > 0.01 ? -grad0 / slope0 : liveWDir;

  // Combine gravity descent with gentle live wind push across exposed ridges
  float gravWeight = smoothstep(0.06, 0.34, slope0);
  vec2 flowDir0 = normalize(down0 * (0.35 + gravWeight * 1.45) + liveWDir * (0.65 - gravWeight * 0.38));

  // Continuous looping downhill slide cycle (gravity-accelerated along slope)
  float rate = (0.34 + aSeed.y * 0.34 + slope0 * 0.42) * (0.85 + uWindSpeed * 0.16);
  float phase = fract(uTime * rate + aSeed.w * 11.73 + aSeed.x * 5.31);
  float travelDist = mix(1.4, 4.4, gravWeight) * (0.62 + aSeed.y * 0.65);
  float distAlong = pow(phase, 1.32) * travelDist;

  // 2-step curved path so sliding rivulets follow concave/convex dune faces organically
  vec2 midXZ = anchorXZ + flowDir0 * (distAlong * 0.5);
  float hm = sampleDesertHeight(midXZ);
  float hmX = sampleDesertHeight(midXZ + vec2(eps, 0.0));
  float hmZ = sampleDesertHeight(midXZ + vec2(0.0, eps));
  vec2 grad1 = vec2(hmX - hm, hmZ - hm) / eps;
  float slope1 = length(grad1);
  vec2 down1 = slope1 > 0.01 ? -grad1 / slope1 : down0;
  vec2 flowDir1 = normalize(mix(flowDir0, normalize(down1 * (0.4 + smoothstep(0.06, 0.34, slope1) * 1.4) + liveWDir * 0.35), 0.72));

  vec2 worldXZ = midXZ + flowDir1 * (distAlong * 0.5);
  float groundY = sampleDesertHeight(worldXZ);
  float slopeHere = max(slope0, slope1);

  // Cluster into organic downhill rivulets / sand tongues (never flat uniform rain)
  float rivuletNoise = dValueNoise(anchorXZ * 0.42 + vec2(3.7, -9.1));
  float rivuletMask = smoothstep(0.24, 0.78, rivuletNoise + gravWeight * 0.25);

  // Hug the sand tightly with tiny tumbling hops over ripples as grains roll downhill
  float microHop = abs(sin(phase * 18.84955 + aSeed.w * 17.0)) * (0.014 + slopeHere * 0.045);
  float y = groundY + 0.022 + microHop;
  vec3 worldPos = vec3(worldXZ.x, y, worldXZ.y);
  vec4 clipCur = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  gl_Position = clipCur;

  // Visibility favors real steep dune faces, slip-faces & crests during gusts
  float viewDist = length(worldPos - cameraPosition);
  float edgeDist = max(abs(worldXZ.x - uCamXZ.x), abs(worldXZ.y - uCamXZ.y));
  float boxFade = 1.0 - smoothstep(uSpan * 0.35, uSpan * 0.49, edgeDist);
  float nearFade = smoothstep(0.4, 1.25, viewDist);
  float farFade = 1.0 - smoothstep(20.0, 38.0, viewDist);
  float lifeFade = smoothstep(0.0, 0.14, phase) * (1.0 - smoothstep(0.76, 1.0, phase));
  float slopeVis = smoothstep(0.055, 0.24, slopeHere) * 0.88 + 0.12 * smoothstep(0.28, 0.9, uWindGust);

  vAlpha = boxFade * nearFade * farFade * lifeFade * rivuletMask * slopeVis * (0.64 + 0.32 * aSeed.y);

  // Match dusk sunlight vs shadowed leeward slopes
  float hSun = sampleDesertHeight(worldXZ + uSunDir.xz * 1.2);
  float sunLit = smoothstep(-0.30, 0.22, (groundY - hSun) * 0.8 + 0.12);
  vec3 viewDir = normalize(worldPos - cameraPosition);
  float backScatter = clamp(dot(viewDir, uSunDir), 0.0, 1.0);
  vSunDot = clamp(sunLit * 0.78 + backScatter * 0.34, 0.0, 1.0);
  vGlint = smoothstep(0.86, 0.995, sin(uTime * 9.0 + aSeed.w * 43.0 + phase * 12.0)) * sunLit;

  float basePx = mix(14.0, 26.0, pow(aSeed.w, 1.25));
  gl_PointSize = clamp((basePx * uPixelRatio) / max(clipCur.w, 0.75), 2.1, 6.2);
}
`;

export const SAND_SLIDE_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

in float vAlpha;
in float vSunDot;
in float vGlint;
out vec4 fragColor;

void main() {
  vec2 p = gl_PointCoord - 0.5;
  float d2 = dot(p, p) * 4.0;
  if (d2 > 1.0) discard;

  float alpha = exp(-d2 * 3.0) * (1.0 - smoothstep(0.55, 1.0, d2));

  vec3 shadowSand = vec3(0.74, 0.54, 0.36);
  vec3 warmSand = vec3(0.96, 0.76, 0.48);
  vec3 glintCol = vec3(1.0, 0.90, 0.72);
  vec3 col = mix(shadowSand, warmSand, smoothstep(0.08, 0.85, vSunDot));
  col = mix(col, glintCol, vGlint * 0.55);

  fragColor = vec4(col, alpha * vAlpha * 0.65);
}
`;


