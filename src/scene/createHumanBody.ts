import * as THREE from 'three';
import type { CharacterTextureSet } from './characterTextures';

export interface ShadowCapsule {
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  r: number;
}

export interface HumanAnimationState {
  dt: number;
  elapsed: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  yaw: number;
  speed: number;
  maxRunSpeed: number;
  turnRate: number;
  slopeAhead: number;
  isGrounded: boolean;
  verticalVel: number;
  velX: number;
  velZ: number;
  windDirX?: number;
  windDirZ?: number;
  windSpeed?: number;
  windGust?: number;
  onFootStrike?: (
    footWorldX: number,
    footWorldY: number,
    footWorldZ: number,
    heading: number,
    isLeft: boolean,
    intensity: number
  ) => void;
}

export interface HumanBodyRig {
  root: THREE.Group;
  update: (state: HumanAnimationState) => void;
  getShadowCapsules: (out: ShadowCapsule[]) => number;
  getLeftFootWorld: (out: THREE.Vector3) => THREE.Vector3;
  getRightFootWorld: (out: THREE.Vector3) => THREE.Vector3;
  dispose: () => void;
}

// Clean smooth rounded capsule-bean dimensions
const BEAN_HEIGHT = 1.5;
const BEAN_BOTTOM_R = 0.295;
const BEAN_TOP_R = 0.268;
const BEAN_BOTTOM_CY = 0.305;
const BEAN_TOP_CY = BEAN_HEIGHT - BEAN_TOP_R;

/** Smooth analytic bean radius from bottom (y = 0.00) to crown (y = 1.50). */
function sampleBeanRadius(y: number): number {
  if (y <= 0 || y >= BEAN_HEIGHT) return 0;
  if (y < BEAN_BOTTOM_CY) {
    const dy = (BEAN_BOTTOM_CY - y) / BEAN_BOTTOM_CY;
    return BEAN_BOTTOM_R * Math.sqrt(Math.max(0, 1 - dy * dy));
  }
  if (y > BEAN_TOP_CY) {
    const dy = (y - BEAN_TOP_CY) / BEAN_TOP_R;
    return BEAN_TOP_R * Math.sqrt(Math.max(0, 1 - dy * dy));
  }
  const t = (y - BEAN_BOTTOM_CY) / (BEAN_TOP_CY - BEAN_BOTTOM_CY);
  const s = t * t * (3 - 2 * t);
  const belly = Math.sin(t * Math.PI) * 0.018;
  return BEAN_BOTTOM_R + (BEAN_TOP_R - BEAN_BOTTOM_R) * s + belly;
}

/** High-resolution analytic capsule-bean geometry with pivot strictly flush at y = 0.00m. */
function buildBeanGeometry(): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const bottomSteps = 16;
  const torsoSteps = 18;
  const topSteps = 18;

  for (let i = 0; i <= bottomSteps; i++) {
    const a = -Math.PI * 0.5 + (i / bottomSteps) * Math.PI * 0.5;
    const r = Math.max(0, Math.cos(a) * BEAN_BOTTOM_R);
    const y = BEAN_BOTTOM_CY + Math.sin(a) * BEAN_BOTTOM_CY;
    pts.push(new THREE.Vector2(i === 0 ? 0 : Math.max(0.002, r), y));
  }
  for (let i = 1; i < torsoSteps; i++) {
    const y = BEAN_BOTTOM_CY + (i / torsoSteps) * (BEAN_TOP_CY - BEAN_BOTTOM_CY);
    pts.push(new THREE.Vector2(sampleBeanRadius(y), y));
  }
  for (let i = 0; i <= topSteps; i++) {
    const a = (i / topSteps) * Math.PI * 0.5;
    const r = Math.max(0, Math.cos(a) * BEAN_TOP_R);
    const y = BEAN_TOP_CY + Math.sin(a) * BEAN_TOP_R;
    pts.push(new THREE.Vector2(i === topSteps ? 0 : Math.max(0.002, r), y));
  }

  const geo = new THREE.LatheGeometry(pts, 56);
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    geo.translate(0, -geo.boundingBox.min.y, 0);
  }
  geo.computeVertexNormals();
  return geo;
}

// Pre-allocated scratch math helpers (zero GC inside update loop)
const _pivotQuat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpVec = new THREE.Vector3();

export function createHumanBody(textures: CharacterTextureSet): HumanBodyRig {
  const root = new THREE.Group();
  root.name = 'BeanTraveler';

  // Inner pivot sits strictly at y = 0 so lean, banking, and squash/stretch anchor to the ground
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Smooth Matte Sandstone/Ivory Rounded Bean Body
  const beanGeo = buildBeanGeometry();
  const beanMat = new THREE.MeshPhysicalMaterial({
    map: textures.beanMap,
    normalMap: textures.beanNormalMap,
    normalScale: new THREE.Vector2(0.4, 0.4),
    roughnessMap: textures.beanRoughnessMap,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.16,
  });
  const beanMesh = new THREE.Mesh(beanGeo, beanMat);
  beanMesh.name = 'BeanBody';
  bodyPivot.add(beanMesh);

  // Motion & animation state
  let stridePhase = 0;
  let lastStepHalf = 0;
  let prevGrounded = true;
  let squashAmt = 0;
  let squashVel = 0;
  let smoothPitch = 0;
  let smoothRoll = 0;
  let smoothSpeed = 0;

  function update(state: HumanAnimationState): void {
    const dt = Math.min(Math.max(state.dt, 0.001), 0.045);
    const speedNorm = THREE.MathUtils.clamp(state.speed / Math.max(state.maxRunSpeed, 0.1), 0, 1.2);
    smoothSpeed = THREE.MathUtils.damp(smoothSpeed, speedNorm, 10, dt);

    root.position.set(state.worldX, state.worldY, state.worldZ);
    root.rotation.set(0, state.yaw, 0);

    const cosY = Math.cos(state.yaw);
    const sinY = Math.sin(state.yaw);

    // Jump takeoff & landing squash-and-stretch spring
    if (prevGrounded && !state.isGrounded && state.verticalVel > 1.5) {
      squashVel += 3.2;
    } else if (!prevGrounded && state.isGrounded) {
      squashVel -= 4.2;
    }
    prevGrounded = state.isGrounded;

    squashVel += (-squashAmt * 55 - squashVel * 10.0) * dt;
    squashAmt = THREE.MathUtils.clamp(squashAmt + squashVel * dt, -0.12, 0.14);

    // Gentle idle breathing + grounded waddle bob while walking/sprinting
    const breathe = Math.sin(state.elapsed * 2.1) * 0.008 * (1 - Math.min(1, smoothSpeed * 2));
    const freq = 6.2 + smoothSpeed * 4.8;
    if (state.isGrounded && state.speed > 0.18) {
      stridePhase += dt * freq;
      const halfIdx = Math.floor(stridePhase / Math.PI);
      if (halfIdx !== lastStepHalf) {
        lastStepHalf = halfIdx;
        const isLeft = (halfIdx & 1) === 0;
        const lat = isLeft ? -0.17 : 0.17;
        const lead = 0.055 + smoothSpeed * 0.045;
        const fx = state.worldX + lat * cosY - lead * sinY;
        const fz = state.worldZ - lat * sinY - lead * cosY;
        state.onFootStrike?.(fx, state.worldY, fz, state.yaw, isLeft, 0.42 + smoothSpeed * 0.52);
      }
    }

    const moveFade = state.isGrounded ? Math.min(1, state.speed / 1.2) : 0;
    const hop = Math.abs(Math.sin(stridePhase)) * 0.03 * moveFade * (0.6 + smoothSpeed * 0.6);
    const waddleRoll = Math.sin(stridePhase) * 0.056 * moveFade;

    // Subtle organic posture lean into headwind/crosswind gusts
    const wDirX = state.windDirX ?? 0;
    const wDirZ = state.windDirZ ?? 0;
    const wGust = state.windGust ?? 0.25;
    const wBackDot = wDirX * sinY + wDirZ * cosY;
    const wRightDot = wDirX * cosY - wDirZ * sinY;
    const windLeanPitch = -Math.max(-1, Math.min(1, -wBackDot)) * wGust * 0.038;
    const windLeanRoll = wRightDot * wGust * 0.022;

    const targetPitch = -(smoothSpeed * 0.16 + THREE.MathUtils.clamp(state.slopeAhead * 0.22, -0.09, 0.2)) - windLeanPitch;
    const targetRoll = waddleRoll + THREE.MathUtils.clamp(state.turnRate * 0.04, -0.1, 0.1) + windLeanRoll;
    smoothPitch = THREE.MathUtils.damp(smoothPitch, targetPitch, 9.5, dt);
    smoothRoll = THREE.MathUtils.damp(smoothRoll, targetRoll, 9.5, dt);

    const stretchY = 1 + squashAmt + breathe + Math.abs(Math.sin(stridePhase)) * 0.018 * moveFade;
    const squashXZ = 1 / Math.sqrt(Math.max(0.78, stretchY));

    bodyPivot.position.set(0, hop, 0);
    bodyPivot.rotation.order = 'YXZ';
    bodyPivot.rotation.set(smoothPitch, 0, smoothRoll);
    bodyPivot.scale.set(squashXZ, stretchY, squashXZ);

    _euler.set(smoothPitch, 0, smoothRoll, 'YXZ');
    _pivotQuat.setFromEuler(_euler);
  }

  function getShadowCapsules(out: ShadowCapsule[]): number {
    const cosY = Math.cos(root.rotation.y);
    const sinY = Math.sin(root.rotation.y);

    _tmpVec.set(0, 0.28, 0).applyQuaternion(_pivotQuat);
    const ax = root.position.x + _tmpVec.x * cosY + _tmpVec.z * sinY;
    const ay = root.position.y + _tmpVec.y + bodyPivot.position.y;
    const az = root.position.z - _tmpVec.x * sinY + _tmpVec.z * cosY;

    _tmpVec.set(0, 1.22, 0).applyQuaternion(_pivotQuat);
    const bx = root.position.x + _tmpVec.x * cosY + _tmpVec.z * sinY;
    const by = root.position.y + _tmpVec.y + bodyPivot.position.y;
    const bz = root.position.z - _tmpVec.x * sinY + _tmpVec.z * cosY;

    out[0].ax = ax;
    out[0].ay = ay;
    out[0].az = az;
    out[0].bx = bx;
    out[0].by = by;
    out[0].bz = bz;
    out[0].r = 0.285;

    return 1;
  }

  function getLeftFootWorld(out: THREE.Vector3): THREE.Vector3 {
    const cosY = Math.cos(root.rotation.y);
    const sinY = Math.sin(root.rotation.y);
    return out.set(root.position.x - 0.17 * cosY, root.position.y, root.position.z + 0.17 * sinY);
  }

  function getRightFootWorld(out: THREE.Vector3): THREE.Vector3 {
    const cosY = Math.cos(root.rotation.y);
    const sinY = Math.sin(root.rotation.y);
    return out.set(root.position.x + 0.17 * cosY, root.position.y, root.position.z - 0.17 * sinY);
  }

  function dispose(): void {
    beanGeo.dispose();
    beanMat.dispose();
  }

  return {
    root,
    update,
    getShadowCapsules,
    getLeftFootWorld,
    getRightFootWorld,
    dispose,
  };
}
