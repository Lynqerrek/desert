import * as THREE from 'three';
import {
  DESERT_NOISE_GLSL,
  sampleRenderedTerrainHeight,
  sampleRenderedTerrainNormal,
  SUN_DIRECTION,
  WIND_DIR,
} from './desertNoise';
import type { ShadowCapsule } from './createHumanBody';

const MAX_CAPSULES = 10;
const FOOTPRINT_COUNT = 52;
const PUFF_COUNT = 64;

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

  float h = sampleDesertHeight(worldXZ) + 0.028;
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

// Shortest distance from ray (ro + t*rd, t >= 0) to line segment (a..b), returning (dist, rayT)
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
    // Physically softened dusk penumbra grows smoothly with distance from body
    float penumbra = 0.025 + t * 0.042;
    float occ = 1.0 - smoothstep(r * 0.55, r + penumbra, dist);
    // Fade far tail softly so shadow blends seamlessly into twilight dunes
    float distFade = exp(-t * 0.075);
    shadow = max(shadow, occ * distFade);
  }

  // Grounded contact ambient occlusion right underneath both leather boots
  float aoL = (1.0 - smoothstep(0.08, 0.34, length(vWorldPos.xz - uFootL.xz))) *
    (1.0 - smoothstep(0.0, 0.45, max(0.0, uFootL.y - vWorldPos.y)));
  float aoR = (1.0 - smoothstep(0.08, 0.34, length(vWorldPos.xz - uFootR.xz))) *
    (1.0 - smoothstep(0.0, 0.45, max(0.0, uFootR.y - vWorldPos.y)));
  float contactAO = max(aoL, aoR) * 0.62;

  float alpha = max(shadow * 0.56, contactAO);
  if (alpha < 0.01) discard;

  // Cool indigo-plum dusk shadow hue matching twilight sky fill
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
  spawnFootstep: (x: number, y: number, z: number, heading: number, isLeft: boolean, intensity: number) => void;
  updateParticles: (dt: number) => void;
  setVisible: (visible: boolean) => void;
  dispose: () => void;
}

const _dummy = new THREE.Object3D();
const _up = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _yawQuat = new THREE.Quaternion();
const _color = new THREE.Color();
const _sunVec = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
const _windUx = WIND_DIR.x / Math.hypot(WIND_DIR.x, WIND_DIR.z);
const _windUz = WIND_DIR.z / Math.hypot(WIND_DIR.x, WIND_DIR.z);

export function createDesertCharacterEffects(
  footprintMap: THREE.Texture,
  dustSpriteMap: THREE.Texture
): DesertCharacterEffects {
  const group = new THREE.Group();
  group.name = 'CharacterEffects';

  // 1. Terrain-Conforming Analytic Dusk Shadow Mesh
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

  // 2. Terrain-Aligned Rounded Bean Sand-Dimple Trail (InstancedMesh)
  const fpGeo = new THREE.PlaneGeometry(0.24, 0.24);
  fpGeo.rotateX(-Math.PI / 2);
  const fpMat = new THREE.MeshBasicMaterial({
    map: footprintMap,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    opacity: 0.72,
    toneMapped: false,
  });
  const footprints = new THREE.InstancedMesh(fpGeo, fpMat, FOOTPRINT_COUNT);
  footprints.frustumCulled = false;
  footprints.renderOrder = 6;
  const fpAges = new Float32Array(FOOTPRINT_COUNT);
  const fpLife = 28; // Wind gently buries footprints after ~28s
  fpAges.fill(fpLife + 1);
  const fpZeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  for (let i = 0; i < FOOTPRINT_COUNT; i++) {
    footprints.setMatrixAt(i, fpZeroMatrix);
    footprints.setColorAt(i, new THREE.Color(1, 1, 1));
  }
  footprints.instanceMatrix.needsUpdate = true;
  if (footprints.instanceColor) footprints.instanceColor.needsUpdate = true;
  group.add(footprints);

  let fpCursor = 0;

  // 3. Soft Wind-Carried Sand Footstep Dust Puffs
  const puffPositions = new Float32Array(PUFF_COUNT * 3);
  const puffAges = new Float32Array(PUFF_COUNT);
  const puffLife = new Float32Array(PUFF_COUNT);
  const puffVel = new Float32Array(PUFF_COUNT * 3);
  puffAges.fill(99);

  const puffGeo = new THREE.BufferGeometry();
  puffGeo.setAttribute('position', new THREE.BufferAttribute(puffPositions, 3));
  const puffMat = new THREE.PointsMaterial({
    map: dustSpriteMap,
    size: 0.65,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    opacity: 0.42,
    color: new THREE.Color(0xdfb18c),
    toneMapped: false,
  });
  const puffs = new THREE.Points(puffGeo, puffMat);
  puffs.frustumCulled = false;
  puffs.renderOrder = 9;
  group.add(puffs);
  let puffCursor = 0;

  function sampleTerrainNormal(wx: number, wz: number, out: THREE.Vector3): THREE.Vector3 {
    sampleRenderedTerrainNormal(wx, wz, out);
    return out;
  }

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

  function spawnFootstep(x: number, _y: number, z: number, heading: number, isLeft: boolean, intensity: number): void {
    const groundY = sampleRenderedTerrainHeight(x, z);
    sampleTerrainNormal(x, z, _normal);

    // Stamp footprint aligned to rendered terrain slope and heading
    _quat.setFromUnitVectors(_up, _normal);
    _yawQuat.setFromAxisAngle(_up, heading);
    _quat.multiply(_yawQuat);

    _dummy.position.set(x, groundY + 0.018, z);
    _dummy.quaternion.copy(_quat);
    _dummy.scale.set(isLeft ? 1 : -1, 1, 0.92 + intensity * 0.14);
    _dummy.updateMatrix();
    footprints.setMatrixAt(fpCursor, _dummy.matrix);
    fpAges[fpCursor] = 0;
    const tone = 0.85 + (1 - intensity) * 0.15;
    _color.setRGB(tone, tone, tone);
    footprints.setColorAt(fpCursor, _color);
    footprints.instanceMatrix.needsUpdate = true;
    if (footprints.instanceColor) footprints.instanceColor.needsUpdate = true;
    fpCursor = (fpCursor + 1) % FOOTPRINT_COUNT;

    // Kick up 2-3 soft sand puffs drifting subtly downwind
    const burst = intensity > 0.78 ? 4 : 2;
    for (let k = 0; k < burst; k++) {
      const p = puffCursor;
      const spread = (Math.random() - 0.5) * 0.24;
      puffPositions[p * 3] = x + spread;
      puffPositions[p * 3 + 1] = groundY + 0.08 + Math.random() * 0.06;
      puffPositions[p * 3 + 2] = z + (Math.random() - 0.5) * 0.24;

      puffVel[p * 3] = _windUx * (0.7 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.55;
      puffVel[p * 3 + 1] = 0.28 + Math.random() * 0.42 * intensity;
      puffVel[p * 3 + 2] = _windUz * (0.7 + Math.random() * 0.9) + (Math.random() - 0.5) * 0.55;

      puffAges[p] = 0;
      puffLife[p] = 0.85 + Math.random() * 0.65;
      puffCursor = (puffCursor + 1) % PUFF_COUNT;
    }
    puffGeo.attributes.position.needsUpdate = true;
  }

  function updateParticles(dt: number): void {
    let anyFp = false;
    for (let i = 0; i < FOOTPRINT_COUNT; i++) {
      if (fpAges[i] <= fpLife) {
        fpAges[i] += dt;
        const fade = Math.max(0, 1 - fpAges[i] / fpLife);
        if (fade <= 0.005) {
          footprints.setMatrixAt(i, fpZeroMatrix);
          footprints.instanceMatrix.needsUpdate = true;
        } else {
          // Darken less as sand blows back into the print
          const lift = 1 - fade;
          _color.setRGB(1 + lift * 0.1, 1 + lift * 0.08, 1 + lift * 0.06);
          footprints.setColorAt(i, _color);
          anyFp = true;
        }
      }
    }
    if (anyFp && footprints.instanceColor) footprints.instanceColor.needsUpdate = true;

    let anyPuff = false;
    for (let i = 0; i < PUFF_COUNT; i++) {
      if (puffAges[i] < puffLife[i]) {
        puffAges[i] += dt;
        const lifeT = puffAges[i] / puffLife[i];
        if (lifeT >= 1) {
          puffPositions[i * 3 + 1] = -999;
        } else {
          puffPositions[i * 3] += puffVel[i * 3] * dt;
          puffPositions[i * 3 + 1] += puffVel[i * 3 + 1] * dt;
          puffPositions[i * 3 + 2] += puffVel[i * 3 + 2] * dt;
          puffVel[i * 3 + 1] *= 1 - Math.min(1, dt * 1.8);
        }
        anyPuff = true;
      }
    }
    if (anyPuff) {
      puffGeo.attributes.position.needsUpdate = true;
    }
  }

  return {
    group,
    updateShadow,
    spawnFootstep,
    updateParticles,
    setVisible: (visible: boolean) => {
      group.visible = visible;
    },
    dispose: () => {
      shadowGeo.dispose();
      shadowMat.dispose();
      fpGeo.dispose();
      fpMat.dispose();
      puffGeo.dispose();
      puffMat.dispose();
    },
  };
}
