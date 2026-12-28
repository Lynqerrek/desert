import * as THREE from 'three';
import {
  DESERT_NOISE_GLSL,
  sampleRenderedTerrainHeight,
  SUN_DIRECTION,
  WIND_DIR,
} from './desertNoise';
import type { ShadowCapsule } from './createHumanBody';

const MAX_CAPSULES = 10;
const PUFF_COUNT = 80;
const GRAIN_COUNT = 128;

const SHADOW_VERTEX_SHADER = /* glsl */ `
precision highp float;

uniform vec2 uCenterXZ;
uniform vec2 uSunXZ;
out vec3 vWorldPos;

${DESERT_NOISE_GLSL}

void main() {
  // Grid X lies along shadow axis (-sunXZ), grid Z lies perpendicular to sun
  vec2 fwd = normalize(-uSunXZ);
  vec2 right = vec2(-fwd.y, fwd.x);
  // Shift patch predominantly downwind of the sun so the entire ~14m dusk shadow fits cleanly
  float along = position.x * 19.0 + 7.4;
  float across = position.z * 7.8;
  vec2 worldXZ = uCenterXZ + fwd * along + right * across;

  float h = sampleDesertHeight(worldXZ) + 0.022;
  vec3 worldPos = vec3(worldXZ.x, h, worldXZ.y);
  vWorldPos = worldPos;
  gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
}
`;

const SHADOW_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

uniform vec3 uSunDir;
uniform vec4 uCapA[${MAX_CAPSULES}]; // (ax, ay, az, r)
uniform vec4 uCapB[${MAX_CAPSULES}]; // (bx, by, bz, 0)
uniform int uCapCount;
uniform vec3 uFootL;
uniform vec3 uFootR;

in vec3 vWorldPos;
out vec4 fragColor;

vec2 raySegmentClosest(vec3 ro, vec3 rd, vec3 a, vec3 b) {
  vec3 ba = b - a;
  vec3 oa = ro - a;
  float b2 = dot(ba, ba);
  if (b2 < 0.00001) {
    float t = max(0.0, dot(a - ro, rd));
    return vec2(length(ro + rd * t - a), t);
  }
  float d2 = dot(rd, rd);
  float bd = dot(ba, rd);
  float bo = dot(ba, oa);
  float od = dot(oa, rd);

  float denom = b2 * d2 - bd * bd;
  float t = 0.0;
  float s = 0.0;
  if (abs(denom) > 0.00001) {
    s = clamp((bo * d2 - bd * od) / denom, 0.0, 1.0);
    t = (bd * s - od) / d2;
    if (t < 0.0) {
      t = 0.0;
      s = clamp(bo / b2, 0.0, 1.0);
    }
  } else {
    s = clamp(bo / b2, 0.0, 1.0);
    t = max(0.0, dot(a + ba * s - ro, rd));
  }
  vec3 pRay = ro + rd * t;
  vec3 pSeg = a + ba * s;
  return vec2(length(pRay - pSeg), t);
}

void main() {
  vec3 ro = vWorldPos;
  vec3 rd = normalize(uSunDir);

  float shadow = 0.0;
  for (int i = 0; i < ${MAX_CAPSULES}; i++) {
    if (i >= uCapCount) break;
    vec3 a = uCapA[i].xyz;
    vec3 b = uCapB[i].xyz;
    float r = uCapA[i].w;
    vec2 res = raySegmentClosest(ro, rd, a, b);
    float dist = res.x;
    float t = res.y;
    float penumbra = 0.024 + t * 0.042;
    float occ = 1.0 - smoothstep(r * 0.55, r + penumbra, dist);
    float distFade = exp(-t * 0.075);
    shadow = max(shadow, occ * distFade);
  }

  float aoL = (1.0 - smoothstep(0.08, 0.34, length(vWorldPos.xz - uFootL.xz))) *
    (1.0 - smoothstep(0.0, 0.45, max(0.0, uFootL.y - vWorldPos.y)));
  float aoR = (1.0 - smoothstep(0.08, 0.34, length(vWorldPos.xz - uFootR.xz))) *
    (1.0 - smoothstep(0.0, 0.45, max(0.0, uFootR.y - vWorldPos.y)));
  float contactAO = max(aoL, aoR) * 0.62;

  float alpha = max(shadow * 0.56, contactAO);
  if (alpha < 0.01) discard;

  vec3 shadowTint = vec3(0.045, 0.032, 0.068);
  fragColor = vec4(shadowTint, alpha);
}
`;

export interface DesertCharacterEffects {
  group: THREE.Group;
  updateShadow: (
    playerX: number,
    playerZ: number,
    capsules: ShadowCapsule[],
    capsuleCount: number,
    footL: THREE.Vector3,
    footR: THREE.Vector3
  ) => void;
  spawnFootstep: (x: number, y: number, z: number, heading: number, isLeft: boolean, intensity: number, velX?: number, velZ?: number) => void;
  spawnSandBurst: (x: number, z: number, velX: number, velZ: number, grainCount: number, power: number) => void;
  updateParticles: (dt: number) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const _sunVec = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
const _windUx = WIND_DIR.x / Math.hypot(WIND_DIR.x, WIND_DIR.z);
const _windUz = WIND_DIR.z / Math.hypot(WIND_DIR.x, WIND_DIR.z);

export function createDesertCharacterEffects(
  _footprintMap: THREE.Texture,
  dustSpriteMap: THREE.Texture
): DesertCharacterEffects {
  const group = new THREE.Group();
  group.name = 'CharacterEffects';

  // 1. Terrain-Conforming Analytic Dusk Shadow Mesh (no floating footprint planes!)
  const shadowGeo = new THREE.PlaneGeometry(1, 1, 28, 18);
  shadowGeo.rotateX(-Math.PI / 2);

  const capAUniform: THREE.Vector4[] = [];
  const capBUniform: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_CAPSULES; i++) {
    capAUniform.push(new THREE.Vector4(0, 0, 0, 0.1));
    capBUniform.push(new THREE.Vector4(0, 0, 0, 0));
  }

  const shadowMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SHADOW_VERTEX_SHADER,
    fragmentShader: SHADOW_FRAGMENT_SHADER,
    uniforms: {
      uCenterXZ: { value: new THREE.Vector2(0, 0) },
      uSunXZ: { value: new THREE.Vector2(_sunVec.x, _sunVec.z) },
      uSunDir: { value: _sunVec.clone() },
      uCapA: { value: capAUniform },
      uCapB: { value: capBUniform },
      uCapCount: { value: 0 },
      uFootL: { value: new THREE.Vector3() },
      uFootR: { value: new THREE.Vector3() },
    },
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    toneMapped: false,
  });

  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.frustumCulled = false;
  shadowMesh.renderOrder = 7;
  group.add(shadowMesh);

  // 2. Soft Wind-Carried Sand Dust Veil Blooming Strictly at Ground Contact
  const puffPositions = new Float32Array(PUFF_COUNT * 3);
  const puffAges = new Float32Array(PUFF_COUNT);
  const puffLife = new Float32Array(PUFF_COUNT);
  const puffVel = new Float32Array(PUFF_COUNT * 3);
  puffAges.fill(99);
  for (let i = 0; i < PUFF_COUNT; i++) {
    puffPositions[i * 3 + 1] = -999;
  }

  const puffGeo = new THREE.BufferGeometry();
  puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPositions, 3));
  const puffMat = new THREE.PointsMaterial({
    map: dustSpriteMap,
    size: 0.78,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    opacity: 0.34,
    color: new THREE.Color(0xe6b58b),
    toneMapped: false,
  });
  const puffs = new THREE.Points(puffGeo, puffMat);
  puffs.frustumCulled = false;
  puffs.renderOrder = 9;
  group.add(puffs);
  let puffCursor = 0;

  // 3. Ballistic Displaced Sand Grains / Clods (arc & land directly on exact terrain height!)
  const grainPositions = new Float32Array(GRAIN_COUNT * 3);
  const grainVel = new Float32Array(GRAIN_COUNT * 3);
  const grainAges = new Float32Array(GRAIN_COUNT);
  const grainLife = new Float32Array(GRAIN_COUNT);
  grainAges.fill(99);
  for (let i = 0; i < GRAIN_COUNT; i++) {
    grainPositions[i * 3 + 1] = -999;
  }

  const grainGeo = new THREE.BufferGeometry();
  grainGeo.setAttribute('position', new THREE.BufferAttribute(grainPositions, 3));
  const grainMat = new THREE.PointsMaterial({
    map: dustSpriteMap,
    size: 0.14,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    opacity: 0.85,
    color: new THREE.Color(0xd1915f),
    toneMapped: false,
  });
  const grains = new THREE.Points(grainGeo, grainMat);
  grains.frustumCulled = false;
  grains.renderOrder = 10;
  group.add(grains);
  let grainCursor = 0;

  function updateShadow(
    playerX: number,
    playerZ: number,
    capsules: ShadowCapsule[],
    capsuleCount: number,
    footL: THREE.Vector3,
    footR: THREE.Vector3
  ): void {
    shadowMat.uniforms.uCenterXZ.value.set(playerX, playerZ);
    shadowMat.uniforms.uCapCount.value = Math.min(capsuleCount, MAX_CAPSULES);
    for (let i = 0; i < Math.min(capsuleCount, MAX_CAPSULES); i++) {
      const c = capsules[i];
      capAUniform[i].set(c.ax, c.ay, c.az, c.r);
      capBUniform[i].set(c.bx, c.by, c.bz, 0);
    }
    shadowMat.uniforms.uFootL.value.copy(footL);
    shadowMat.uniforms.uFootR.value.copy(footR);
  }

  function spawnGrain(x: number, groundY: number, z: number, vx: number, vy: number, vz: number, life: number): void {
    const g = grainCursor;
    grainPositions[g * 3] = x;
    grainPositions[g * 3 + 1] = groundY + 0.03;
    grainPositions[g * 3 + 2] = z;
    grainVel[g * 3] = vx;
    grainVel[g * 3 + 1] = vy;
    grainVel[g * 3 + 2] = vz;
    grainAges[g] = 0;
    grainLife[g] = life;
    grainCursor = (grainCursor + 1) % GRAIN_COUNT;
  }

  function spawnPuff(x: number, groundY: number, z: number, vx: number, vy: number, vz: number, life: number): void {
    const p = puffCursor;
    puffPositions[p * 3] = x;
    puffPositions[p * 3 + 1] = groundY + 0.045;
    puffPositions[p * 3 + 2] = z;
    puffVel[p * 3] = vx;
    puffVel[p * 3 + 1] = vy;
    puffVel[p * 3 + 2] = vz;
    puffAges[p] = 0;
    puffLife[p] = life;
    puffCursor = (puffCursor + 1) % PUFF_COUNT;
  }

  function spawnFootstep(
    x: number,
    _y: number,
    z: number,
    heading: number,
    isLeft: boolean,
    intensity: number,
    velX = 0,
    velZ = 0
  ): void {
    const groundY = sampleRenderedTerrainHeight(x, z);
    // Kick displaced sand outward & slightly backward opposite push-off
    const rightX = Math.cos(heading);
    const rightZ = -Math.sin(heading);
    const outSign = isLeft ? -1 : 1;

    const grainBurst = Math.round(5 + intensity * 7);
    for (let k = 0; k < grainBurst; k++) {
      const ang = Math.random() * Math.PI * 2;
      const spread = 0.08 + Math.random() * 0.14;
      const radial = 0.55 + Math.random() * 1.15 * intensity;
      spawnGrain(
        x + Math.cos(ang) * spread,
        groundY,
        z + Math.sin(ang) * spread,
        -velX * 0.28 + rightX * outSign * 0.35 + Math.cos(ang) * radial + _windUx * 0.4,
        1.15 + Math.random() * 1.45 * (0.6 + intensity * 0.6),
        -velZ * 0.28 + rightZ * outSign * 0.35 + Math.sin(ang) * radial + _windUz * 0.4,
        0.45 + Math.random() * 0.38
      );
    }
    grainGeo.attributes.position.needsUpdate = true;

    const puffBurst = intensity > 0.72 ? 3 : 2;
    for (let k = 0; k < puffBurst; k++) {
      spawnPuff(
        x + (Math.random() - 0.5) * 0.22,
        groundY,
        z + (Math.random() - 0.5) * 0.22,
        _windUx * (0.85 + Math.random() * 0.85) - velX * 0.15 + (Math.random() - 0.5) * 0.4,
        0.22 + Math.random() * 0.36 * intensity,
        _windUz * (0.85 + Math.random() * 0.85) - velZ * 0.15 + (Math.random() - 0.5) * 0.4,
        0.85 + Math.random() * 0.65
      );
    }
    puffGeo.attributes.position.needsUpdate = true;
  }

  function spawnSandBurst(x: number, z: number, velX: number, velZ: number, grainCount: number, power: number): void {
    const groundY = sampleRenderedTerrainHeight(x, z);
    for (let k = 0; k < grainCount; k++) {
      const ang = (k / grainCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = (0.9 + Math.random() * 1.6) * power;
      spawnGrain(
        x + Math.cos(ang) * (0.12 + Math.random() * 0.16),
        groundY,
        z + Math.sin(ang) * (0.12 + Math.random() * 0.16),
        Math.cos(ang) * spd - velX * 0.2 + _windUx * 0.45,
        (1.4 + Math.random() * 1.65) * power,
        Math.sin(ang) * spd - velZ * 0.2 + _windUz * 0.45,
        0.5 + Math.random() * 0.45
      );
    }
    grainGeo.attributes.position.needsUpdate = true;

    const pCount = Math.round(5 + power * 4);
    for (let k = 0; k < pCount; k++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.5 + Math.random() * 0.85) * power;
      spawnPuff(
        x + Math.cos(ang) * 0.2,
        groundY,
        z + Math.sin(ang) * 0.2,
        Math.cos(ang) * spd + _windUx * 0.9,
        0.24 + Math.random() * 0.48 * power,
        Math.sin(ang) * spd + _windUz * 0.9,
        1.0 + Math.random() * 0.8
      );
    }
    puffGeo.attributes.position.needsUpdate = true;
  }

  function updateParticles(dt: number): void {
    let anyPuff = false;
    for (let i = 0; i < PUFF_COUNT; i++) {
      if (puffAges[i] < puffLife[i]) {
        puffAges[i] += dt;
        if (puffAges[i] >= puffLife[i]) {
          puffPositions[i * 3 + 1] = -999;
        } else {
          puffPositions[i * 3] += puffVel[i * 3] * dt;
          puffPositions[i * 3 + 1] += puffVel[i * 3 + 1] * dt;
          puffPositions[i * 3 + 2] += puffVel[i * 3 + 2] * dt;
          puffVel[i * 3 + 1] *= 1 - Math.min(1, dt * 1.9);
        }
        anyPuff = true;
      }
    }
    if (anyPuff) {
      puffGeo.attributes.position.needsUpdate = true;
    }

    let anyGrain = false;
    for (let i = 0; i < GRAIN_COUNT; i++) {
      if (grainAges[i] < grainLife[i]) {
        grainAges[i] += dt;
        if (grainAges[i] >= grainLife[i]) {
          grainPositions[i * 3 + 1] = -999;
        } else {
          grainVel[i * 3 + 1] -= 11.5 * dt;
          grainVel[i * 3] += _windUx * 1.3 * dt;
          grainVel[i * 3 + 2] += _windUz * 1.3 * dt;

          const nx = grainPositions[i * 3] + grainVel[i * 3] * dt;
          const ny = grainPositions[i * 3 + 1] + grainVel[i * 3 + 1] * dt;
          const nz = grainPositions[i * 3 + 2] + grainVel[i * 3 + 2] * dt;
          const groundY = sampleRenderedTerrainHeight(nx, nz);

          if (ny <= groundY + 0.015) {
            grainAges[i] = grainLife[i];
            grainPositions[i * 3 + 1] = -999;
          } else {
            grainPositions[i * 3] = nx;
            grainPositions[i * 3 + 1] = ny;
            grainPositions[i * 3 + 2] = nz;
          }
        }
        anyGrain = true;
      }
    }
    if (anyGrain) {
      grainGeo.attributes.position.needsUpdate = true;
    }
  }

  return {
    group,
    updateShadow,
    spawnFootstep,
    spawnSandBurst,
    updateParticles,
    setVisible: (visible: boolean) => {
      group.visible = visible;
    },
    dispose: () => {
      shadowGeo.dispose();
      shadowMat.dispose();
      puffGeo.dispose();
      puffMat.dispose();
      grainGeo.dispose();
      grainMat.dispose();
    },
  };
}
