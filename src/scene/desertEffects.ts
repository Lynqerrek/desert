import * as THREE from 'three';
import {
  DESERT_NOISE_GLSL,
  sampleRenderedTerrainHeight,
  SUN_DIRECTION,
  WIND_DIR,
} from './desertNoise';
import { type ShadowCapsule } from './createHumanBody';

const MAX_CAPSULES = 2;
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

  float h = sampleDesertHeight(worldXZ) + 0.052;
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

// Assumes rd is unit-length (dot(rd, rd) == 1.0)
vec2 raySegmentClosest(vec3 ro, vec3 rd, vec3 a, vec3 b) {
  vec3 ba = b - a;
  vec3 oa = ro - a;
  float b2 = dot(ba, ba);
  if (b2 < 0.00001) {
    float t = max(0.0, dot(a - ro, rd));
    return vec2(length(ro + rd * t - a), t);
  }
  float bd = dot(ba, rd);
  float bo = dot(ba, oa);
  float od = dot(oa, rd);

  float denom = b2 - bd * bd;
  float t = 0.0;
  float s = 0.0;
  if (abs(denom) > 0.00001) {
    s = clamp((bo - bd * od) / denom, 0.0, 1.0);
    t = bd * s - od;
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

// Exact signed distance to a 2D triangle (negative strictly inside, positive outside)
float sdTriangle2D(vec2 p, vec2 p0, vec2 p1, vec2 p2) {
  vec2 e0 = p1 - p0;
  vec2 e1 = p2 - p1;
  vec2 e2 = p0 - p2;
  vec2 v0 = p - p0;
  vec2 v1 = p - p1;
  vec2 v2 = p - p2;
  vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / max(dot(e0, e0), 0.000001), 0.0, 1.0);
  vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / max(dot(e1, e1), 0.000001), 0.0, 1.0);
  vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / max(dot(e2, e2), 0.000001), 0.0, 1.0);
  float s = sign(e0.x * e2.y - e0.y * e2.x);
  if (s == 0.0) s = 1.0;
  vec2 d = min(
    min(
      vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),
      vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))
    ),
    vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x))
  );
  return -sqrt(d.x) * sign(d.y);
}

void main() {
  vec3 ro = vWorldPos;
  vec3 rd = uSunDir;

  // 1. Bean torso body capsule shadow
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

  float aoL = 0.0;
  vec2 dL = vWorldPos.xz - uFootL.xz;
  float dL2 = dot(dL, dL);
  if (dL2 < 0.1156) {
    aoL = (1.0 - smoothstep(0.08, 0.34, sqrt(dL2))) *
      (1.0 - smoothstep(0.0, 0.45, max(0.0, uFootL.y - vWorldPos.y)));
  }
  float aoR = 0.0;
  vec2 dR = vWorldPos.xz - uFootR.xz;
  float dR2 = dot(dR, dR);
  if (dR2 < 0.1156) {
    aoR = (1.0 - smoothstep(0.08, 0.34, sqrt(dR2))) *
      (1.0 - smoothstep(0.0, 0.45, max(0.0, uFootR.y - vWorldPos.y)));
  }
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
  spawnFootstep: (
    x: number,
    y: number,
    z: number,
    heading: number,
    isLeft: boolean,
    intensity: number,
    velX?: number,
    velZ?: number,
    windDirX?: number,
    windDirZ?: number,
    windSpeed?: number
  ) => void;
  spawnSandBurst: (
    x: number,
    z: number,
    velX: number,
    velZ: number,
    grainCount: number,
    power: number,
    windDirX?: number,
    windDirZ?: number,
    windSpeed?: number
  ) => void;
  spawnSlidingGrain: (x: number, z: number, dirX: number, dirZ: number, speed: number) => void;
  updateParticles: (dt: number, windDirX?: number, windDirZ?: number, windSpeed?: number) => void;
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

  // 1. High-resolution terrain-conforming analytic dusk shadow mesh (72x40 clears 0.5m clipmap crests cleanly)
  const shadowGeo = new THREE.PlaneGeometry(1, 1, 72, 40);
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
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -8,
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
  puffs.visible = false;
  group.add(puffs);
  let puffCursor = 0;
  let activePuffCount = 0;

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
  grains.visible = false;
  group.add(grains);
  let grainCursor = 0;
  let activeGrainCount = 0;

  function updateShadow(
    playerX: number,
    playerZ: number,
    capsules: ShadowCapsule[],
    capsuleCount: number,
    footL: THREE.Vector3,
    footR: THREE.Vector3
  ): void {
    shadowMat.uniforms.uCenterXZ.value.set(playerX, playerZ);
    const nCaps = Math.min(capsuleCount, MAX_CAPSULES);
    shadowMat.uniforms.uCapCount.value = nCaps;
    for (let i = 0; i < nCaps; i++) {
      const c = capsules[i];
      capAUniform[i].set(c.ax, c.ay, c.az, c.r);
      capBUniform[i].set(c.bx, c.by, c.bz, 0);
    }

    shadowMat.uniforms.uFootL.value.copy(footL);
    shadowMat.uniforms.uFootR.value.copy(footR);
  }

  function spawnGrain(x: number, groundY: number, z: number, vx: number, vy: number, vz: number, life: number): void {
    const g = grainCursor;
    if (grainAges[g] >= grainLife[g]) activeGrainCount++;
    const g3 = g * 3;
    grainPositions[g3] = x;
    grainPositions[g3 + 1] = groundY + 0.03;
    grainPositions[g3 + 2] = z;
    grainVel[g3] = vx;
    grainVel[g3 + 1] = vy;
    grainVel[g3 + 2] = vz;
    grainAges[g] = 0;
    grainLife[g] = life;
    grains.visible = true;
    grainCursor = (g + 1) % GRAIN_COUNT;
  }

  function spawnPuff(x: number, groundY: number, z: number, vx: number, vy: number, vz: number, life: number): void {
    const p = puffCursor;
    if (puffAges[p] >= puffLife[p]) activePuffCount++;
    const p3 = p * 3;
    puffPositions[p3] = x;
    puffPositions[p3 + 1] = groundY + 0.045;
    puffPositions[p3 + 2] = z;
    puffVel[p3] = vx;
    puffVel[p3 + 1] = vy;
    puffVel[p3 + 2] = vz;
    puffAges[p] = 0;
    puffLife[p] = life;
    puffs.visible = true;
    puffCursor = (p + 1) % PUFF_COUNT;
  }

  function spawnFootstep(
    x: number,
    _y: number,
    z: number,
    heading: number,
    isLeft: boolean,
    intensity: number,
    velX = 0,
    velZ = 0,
    windDirX = _windUx,
    windDirZ = _windUz,
    windSpeed = 0.85
  ): void {
    const groundY = sampleRenderedTerrainHeight(x, z);
    // Kick displaced sand outward & slightly backward opposite push-off, then let live wind carry it
    const rightX = Math.cos(heading);
    const rightZ = -Math.sin(heading);
    const outSign = isLeft ? -1 : 1;
    const wBoost = 0.5 + windSpeed * 0.65;

    const grainBurst = Math.round(5 + intensity * 7 + Math.max(0, windSpeed - 1.0) * 3);
    for (let k = 0; k < grainBurst; k++) {
      const ang = Math.random() * Math.PI * 2;
      const spread = 0.08 + Math.random() * 0.14;
      const radial = 0.55 + Math.random() * 1.15 * intensity;
      spawnGrain(
        x + Math.cos(ang) * spread,
        groundY,
        z + Math.sin(ang) * spread,
        -velX * 0.28 + rightX * outSign * 0.35 + Math.cos(ang) * radial + windDirX * 0.48 * wBoost,
        1.15 + Math.random() * 1.45 * (0.6 + intensity * 0.6),
        -velZ * 0.28 + rightZ * outSign * 0.35 + Math.sin(ang) * radial + windDirZ * 0.48 * wBoost,
        0.45 + Math.random() * 0.38
      );
    }
    grainGeo.attributes.position.needsUpdate = true;

    const puffBurst = intensity > 0.72 || windSpeed > 1.25 ? 3 : 2;
    for (let k = 0; k < puffBurst; k++) {
      spawnPuff(
        x + (Math.random() - 0.5) * 0.22,
        groundY,
        z + (Math.random() - 0.5) * 0.22,
        windDirX * (0.75 + Math.random() * 0.95) * wBoost - velX * 0.15 + (Math.random() - 0.5) * 0.36,
        0.22 + Math.random() * 0.36 * intensity,
        windDirZ * (0.75 + Math.random() * 0.95) * wBoost - velZ * 0.15 + (Math.random() - 0.5) * 0.36,
        0.85 + Math.random() * (0.65 + windSpeed * 0.32)
      );
    }
    puffGeo.attributes.position.needsUpdate = true;
  }

  function spawnSandBurst(
    x: number,
    z: number,
    velX: number,
    velZ: number,
    grainCount: number,
    power: number,
    windDirX = _windUx,
    windDirZ = _windUz,
    windSpeed = 0.85
  ): void {
    const groundY = sampleRenderedTerrainHeight(x, z);
    const wBoost = 0.5 + windSpeed * 0.65;
    for (let k = 0; k < grainCount; k++) {
      const ang = (k / grainCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = (0.9 + Math.random() * 1.6) * power;
      spawnGrain(
        x + Math.cos(ang) * (0.12 + Math.random() * 0.16),
        groundY,
        z + Math.sin(ang) * (0.12 + Math.random() * 0.16),
        Math.cos(ang) * spd - velX * 0.2 + windDirX * 0.52 * wBoost,
        (1.4 + Math.random() * 1.65) * power,
        Math.sin(ang) * spd - velZ * 0.2 + windDirZ * 0.52 * wBoost,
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
        Math.cos(ang) * spd + windDirX * 0.9 * wBoost,
        0.24 + Math.random() * 0.48 * power,
        Math.sin(ang) * spd + windDirZ * 0.9 * wBoost,
        1.0 + Math.random() * (0.75 + windSpeed * 0.35)
      );
    }
    puffGeo.attributes.position.needsUpdate = true;
  }

  function spawnSlidingGrain(x: number, z: number, dirX: number, dirZ: number, speed: number): void {
    const groundY = sampleRenderedTerrainHeight(x, z);
    spawnGrain(
      x,
      groundY,
      z,
      dirX * speed + (Math.random() - 0.5) * 0.25,
      0.22 + Math.random() * 0.34,
      dirZ * speed + (Math.random() - 0.5) * 0.25,
      0.42 + Math.random() * 0.35
    );
    grainGeo.attributes.position.needsUpdate = true;
  }

  function updateParticles(
    dt: number,
    windDirX = _windUx,
    windDirZ = _windUz,
    windSpeed = 0.85
  ): void {
    const wPush = 0.75 + windSpeed * 1.15;
    if (activePuffCount > 0) {
      let alivePuffs = 0;
      const dampY = 1 - Math.min(1, dt * 1.9);
      const puffAccelX = windDirX * 1.45 * wPush * dt;
      const puffAccelZ = windDirZ * 1.45 * wPush * dt;
      for (let i = 0; i < PUFF_COUNT; i++) {
        if (puffAges[i] < puffLife[i]) {
          const i3 = i * 3;
          puffAges[i] += dt;
          if (puffAges[i] >= puffLife[i]) {
            puffPositions[i3 + 1] = -999;
          } else {
            puffVel[i3] += puffAccelX;
            puffVel[i3 + 2] += puffAccelZ;
            puffPositions[i3] += puffVel[i3] * dt;
            puffPositions[i3 + 1] += puffVel[i3 + 1] * dt;
            puffPositions[i3 + 2] += puffVel[i3 + 2] * dt;
            puffVel[i3 + 1] *= dampY;
            alivePuffs++;
          }
        }
      }
      activePuffCount = alivePuffs;
      puffs.visible = alivePuffs > 0;
      puffGeo.attributes.position.needsUpdate = true;
    }

    if (activeGrainCount > 0) {
      let aliveGrains = 0;
      const windAccelX = windDirX * 3.1 * wPush * dt;
      const windAccelZ = windDirZ * 3.1 * wPush * dt;
      const grav = 11.2 * dt;
      for (let i = 0; i < GRAIN_COUNT; i++) {
        if (grainAges[i] < grainLife[i]) {
          const i3 = i * 3;
          grainAges[i] += dt;
          if (grainAges[i] >= grainLife[i]) {
            grainPositions[i3 + 1] = -999;
          } else {
            grainVel[i3 + 1] -= grav;
            grainVel[i3] += windAccelX;
            grainVel[i3 + 2] += windAccelZ;

            const nx = grainPositions[i3] + grainVel[i3] * dt;
            const ny = grainPositions[i3 + 1] + grainVel[i3 + 1] * dt;
            const nz = grainPositions[i3 + 2] + grainVel[i3 + 2] * dt;
            const groundY = sampleRenderedTerrainHeight(nx, nz);

            if (ny <= groundY + 0.015) {
              grainAges[i] = grainLife[i];
              grainPositions[i3 + 1] = -999;
            } else {
              grainPositions[i3] = nx;
              grainPositions[i3 + 1] = ny;
              grainPositions[i3 + 2] = nz;
              aliveGrains++;
            }
          }
        }
      }
      activeGrainCount = aliveGrains;
      grains.visible = aliveGrains > 0;
      grainGeo.attributes.position.needsUpdate = true;
    }
  }

  return {
    group,
    updateShadow,
    spawnFootstep,
    spawnSandBurst,
    spawnSlidingGrain,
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
