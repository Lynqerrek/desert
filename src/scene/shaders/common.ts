/**
 * Shared GLSL ES 3.00 utilities & noise functions for Dusk Dunes shaders.
 *
 * GLSL -> s&box Slang Quick Translation Table:
 * - vec2/3/4     -> float2/3/4
 * - mat2         -> float2x2  (NOTE: Slang/HLSL is row-major; write scalar dot lines or transpose!)
 * - fract(x)     -> frac(x)
 * - mix(a,b,t)   -> lerp(a,b,t)
 * - mod(x, y)    -> (x - y * floor(x / y))  // NOT fmod() for negative values!
 * - atan(y, x)   -> atan2(y, x)
 * - dFdx/dFdy    -> ddx/ddy
 * - textureLod   -> tex.SampleLevel(samp, uv, lod)
 * - textureGrad  -> tex.SampleGrad(samp, uv, dx, dy)
 * - gl_FragCoord -> i.vPositionSs
 * - toneMapped:false: s&box Source 2 HDR pipeline applies ACES + sRGB in post-processing!
 *   Output LINEAR HDR radiance directly in s&box unless explicitly matching raw LDR output.
 */

export const TONE_MAP_AND_DITHER_GLSL = /* glsl */ `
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
`;

export const SKY_NOISE_GLSL = /* glsl */ `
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
`;
