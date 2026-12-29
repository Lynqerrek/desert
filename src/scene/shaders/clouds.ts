/**
 * Curved-Earth raymarched 3D volumetric cumulus cloud shader block.
 * Driven by SKY_CONFIG.cloudShell constants for exact 1:1 porting to s&box Slang.
 */

import { SKY_CONFIG } from '../desertConfig';

const CS = SKY_CONFIG.cloudShell;

export const VOLUMETRIC_CLOUDS_GLSL = /* glsl */ `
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
const float CLOUD_EARTH_R = ${CS.earthRadius.toFixed(1)};
const float CLOUD_BASE_R = ${CS.baseRadius.toFixed(2)};
const float CLOUD_TOP_R = ${CS.topRadius.toFixed(2)};
const float CLOUD_THICK = CLOUD_TOP_R - CLOUD_BASE_R;
const float CLOUD_BASE_D2 = CLOUD_BASE_R * CLOUD_BASE_R - CLOUD_EARTH_R * CLOUD_EARTH_R;
const float CLOUD_TOP_D2 = CLOUD_TOP_R * CLOUD_TOP_R - CLOUD_EARTH_R * CLOUD_EARTH_R;

float computeCloudBaseThresh() {
  return mix(${CS.baseThreshLowOpacity.toFixed(3)}, ${CS.baseThreshHighOpacity.toFixed(3)}, smoothstep(0.14, 0.38, uCloudOpacity)) + uCloudBias;
}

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
  float marchDist = min(tEnd - tStart, ${CS.maxMarchDist.toFixed(1)});
  if (marchDist <= 0.05) return vec4(0.0);

  // Balanced desert cloud thresholds: randomized weather per visit + gentle breathing
  float baseThresh = computeCloudBaseThresh();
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

  const int STEPS = ${CS.marchSteps};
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
`;
