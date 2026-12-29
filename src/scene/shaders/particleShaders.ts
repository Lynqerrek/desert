/**
 * GPU point-sprite particle shaders for Dusk Dunes:
 * - WIND_DRIFT_*: Infinite wind-blown dust spindrift sheets (1100 sprites, 168m span)
 * - SAND_GRAIN_*: Motion-streaked airborne saltation sand grains (6400 sprites, 32m span)
 * - DUST_MOTE_*: Luminous floating dusk dust motes (2400 sprites, 34m span)
 * - SAND_SLIDE_*: Terrain-hugging downhill sand-slide cascades (3200 sprites, 42m span)
 *
 * s&box Porting Note:
 * Map directly to 4 s&box ParticleController / SpriteRenderer emitters using the
 * spans and counts from PARTICLE_CONFIG in desertConfig.ts.
 */

import { DESERT_NOISE_GLSL } from '../desertNoise';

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

