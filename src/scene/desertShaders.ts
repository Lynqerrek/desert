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
  vec2 wDir = normalize(WIND_DIR);
  vec2 wPerp = vec2(-wDir.y, wDir.x);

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
uniform sampler2D uTrackMap;
uniform vec2 uTrackCenter;
uniform float uTrackSpan;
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
  float x = clamp(1.0 - cosTheta, 0.0, 1.0);
  float x2 = x * x;
  return F0 + (1.0 - F0) * (x2 * x2 * x);
}

void main() {
  vec2 worldXZ = vWorldPos.xz;
  float dist = vCamDist;
  vec2 wDir = normalize(WIND_DIR);
  vec2 wPerp = vec2(-wDir.y, wDir.x);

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
  vec3 L = normalize(uSunDir);

  // Early-out fog computation: skip all heavy shading for fully horizon-fogged pixels (< 0.8% weight)
  float lowDust = exp(-max(vWorldPos.y, 0.0) * 0.032) * 0.35;
  float fogDensity = 0.00142 + lowDust * 0.00055;
  float fogFactor = 1.0 - exp(-pow(max(dist * fogDensity, 0.0001), 1.32));
  float edgeMelt = smoothstep(1380.0, 2180.0, dist);
  fogFactor = clamp(max(fogFactor, edgeMelt), 0.0, 1.0);

  vec3 fogCol = evalDuskSky(viewDir, false);
  float sunGlaze = pow(max(dot(viewDir, L), 0.0001), 3.0) * smoothstep(60.0, 800.0, dist);
  fogCol += vec3(0.42, 0.16, 0.06) * sunGlaze * 0.25;

  if (fogFactor > 0.992) {
    vec3 col = acesToneMap(fogCol * 1.05);
    col = linearToSrgb(col);
    float dither = (ditherHash(gl_FragCoord.xy + fract(uTime * 0.05)) - 0.5) / 255.0;
    fragColor = vec4(clamp(col + vec3(dither), 0.0, 1.0), 1.0);
    return;
  }

  vec2 flowOffset = vec2(
    dSnoise(worldXZ * 0.018 + vec2(7.2, -3.9)) * 0.42 +
      dSnoise(worldXZ * 0.045 - vec2(4.1, 6.8)) * 0.14,
    dSnoise(worldXZ * 0.014 - vec2(2.7, 5.4)) * 0.30
  );
  vec2 warpedWindUV = windBase + flowOffset;

  // 1. Centered 3-tap equilateral macro normal sharing exact center height hCenter with macroShadow
  float pixelFootprint = max(length(dWorldX), length(dWorldY));
  float hCenter = 0.0;
  vec3 macroN = evalMacroNormalAndCenter(worldXZ, vCamXZDist, pixelFootprint, hCenter);
  float slopeMag = length(macroN.xz);

  // Build exact orthonormal wind-aligned surface tangent frame (T, B, macroN)
  vec3 T = normalize(vec3(wDir.x, 0.0, wDir.y) - macroN * dot(macroN, vec3(wDir.x, 0.0, wDir.y)));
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

  float ripplePatch = smoothstep(0.22, 0.78, dValueNoise(worldXZ * 0.019 + vec2(12.3, -8.7)));

  // Persistent GPU sand displacement trail (Dune-style compacted cavities & sunlit raised berms)
  float trackH = 0.0;
  float trackCompact = 0.0;
  float trackAO = 0.0;
  vec2 trackGradTB = vec2(0.0);
  float trackShadow = 1.0;
  vec2 trackRel = worldXZ - uTrackCenter;
  float trackBoxDist = max(abs(trackRel.x), abs(trackRel.y));
  float trackWindowMask = (1.0 - smoothstep(7.0, 8.7, trackBoxDist)) * (1.0 - smoothstep(28.0, 52.0, dist));
  if (trackWindowMask > 0.002) {
    float neutral = 128.0 / 255.0;
    float trackTexel = 1.0 / 384.0;
    vec2 trackUV = fract(worldXZ / uTrackSpan);

    // Subtle 2-step view-ray parallax offset so footprints show true recessed 3D depth obliquely
    float pGuard = smoothstep(0.14, 0.45, abs(Vts.z)) * (1.0 - smoothstep(14.0, 38.0, dist));
    if (pGuard > 0.01) {
      vec2 vDirUV = (V.xz / max(abs(Vts.z), 0.35)) * (0.088 * pGuard / uTrackSpan);
      float h0 = (textureLod(uTrackMap, trackUV, 0.0).r - neutral) * 2.0;
      vec2 uv1 = fract(trackUV + vDirUV * h0 * 0.55);
      float h1 = (textureLod(uTrackMap, uv1, 0.0).r - neutral) * 2.0;
      trackUV = fract(trackUV + vDirUV * (h0 * 0.45 + h1 * 0.55));
    }

    vec4 tCenter = textureLod(uTrackMap, trackUV, 0.0);
    trackH = (tCenter.r - neutral) * 2.0 * trackWindowMask;
    trackCompact = tCenter.g * trackWindowMask;
    trackAO = tCenter.b * trackWindowMask;

    // 4-tap finite difference displaced sand berm normal (smooth across bilinear filtered texels)
    float hL = (textureLod(uTrackMap, fract(trackUV - vec2(trackTexel, 0.0)), 0.0).r - neutral) * 2.0;
    float hR = (textureLod(uTrackMap, fract(trackUV + vec2(trackTexel, 0.0)), 0.0).r - neutral) * 2.0;
    float hD = (textureLod(uTrackMap, fract(trackUV - vec2(0.0, trackTexel)), 0.0).r - neutral) * 2.0;
    float hU = (textureLod(uTrackMap, fract(trackUV + vec2(0.0, trackTexel)), 0.0).r - neutral) * 2.0;
    vec2 tGradXZ = vec2(hL - hR, hD - hU) * 2.25 * trackWindowMask;
    trackGradTB = vec2(dot(tGradXZ, wDir), dot(tGradXZ, wPerp));

    // 4-step sun-direction horizon occlusion so raised berms cast crisp dusk shadows inside tracks
    if (trackCompact > 0.02 && Lts.z > 0.03) {
      float rawH = (tCenter.r - neutral) * 2.0;
      vec2 sStep = normalize(L.xz + vec2(0.0001)) * (trackTexel * 1.45);
      float maxOcc = 0.0;
      for (int s = 1; s <= 4; s++) {
        float fs = float(s);
        float sh = (textureLod(uTrackMap, fract(trackUV + sStep * fs), 0.0).r - neutral) * 2.0;
        float occ = (sh - rawH - fs * 0.045) * 2.45;
        maxOcc = max(maxOcc, occ);
      }
      trackShadow = 1.0 - clamp(maxOcc, 0.0, 1.0) * 0.62 * trackWindowMask * smoothstep(0.03, 0.24, Lts.z);
    }

    // Smooth/erase untouched wind ripples inside pressed tracks and fresh pushed-out sand berms
    float rippleErase = 1.0 - clamp(trackCompact * 0.9, 0.0, 0.92);
    primaryRippleFade *= rippleErase;
    secondaryRippleFade *= mix(1.0, rippleErase, 0.72);
  }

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

  // Exposed slightly darker cooler compacted subsurface sand inside cavities & brighter dry pushed-out berms
  if (trackCompact > 0.005) {
    float bermLift = clamp(trackH * 1.15, 0.0, 1.0);
    baseAlbedo = mix(baseAlbedo, baseAlbedo * vec3(0.76, 0.69, 0.66), clamp(trackAO * 0.85, 0.0, 0.75));
    baseAlbedo *= 1.0 + bermLift * 0.085;
  }

  // 5. Original PBR Material Calibration (per-texel Roughness + dielectric F0 = 0.042)
  float packedCrest = clamp(crestMicroMask * 0.6 + rippleHeight * 0.4, 0.0, 1.0);
  float roughness = clamp(
    mix(0.88, 0.60, packedCrest * 0.72 + slipFaceMask * 0.28) +
      (0.5 - grainHeight) * 0.12 +
      mineralMask * 0.08 +
      clamp(trackH, 0.0, 1.0) * 0.14 -
      trackAO * 0.14,
    0.48,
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
  float trackCreviceAO = 1.0 - clamp(trackAO * 0.48, 0.0, 0.52);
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

  // Subsurface dusk crest rim scatter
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
