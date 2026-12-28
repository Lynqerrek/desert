import * as THREE from 'three';
import type { CharacterTextureSet } from './characterTextures';
import { sampleRenderedTerrainHeight, WIND_DIR } from './desertNoise';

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
  onCapeBrushSand?: (
    worldX: number,
    worldZ: number,
    moveDirX: number,
    moveDirZ: number,
    strength: number
  ) => void;
}

export const CAPE_SHADOW_COLS = 5;
export const CAPE_SHADOW_ROWS = 4;
export const CAPE_SHADOW_VERT_COUNT = CAPE_SHADOW_COLS * CAPE_SHADOW_ROWS;

export interface HumanBodyRig {
  root: THREE.Group;
  update: (state: HumanAnimationState) => void;
  getShadowCapsules: (out: ShadowCapsule[]) => number;
  getCapeShadowVerts: (out: Float32Array) => void;
  getLeftFootWorld: (out: THREE.Vector3) => THREE.Vector3;
  getRightFootWorld: (out: THREE.Vector3) => THREE.Vector3;
  dispose: () => void;
}

const _windLen = Math.hypot(WIND_DIR.x, WIND_DIR.z);
const _windUX = WIND_DIR.x / _windLen;
const _windUZ = WIND_DIR.z / _windLen;

// Clean smooth rounded capsule-bean dimensions (no pointy tip!)
const BEAN_HEIGHT = 1.5;
const BEAN_BOTTOM_R = 0.295;
const BEAN_TOP_R = 0.268;
const BEAN_BOTTOM_CY = 0.305; // Slightly plump lower belly
const BEAN_TOP_CY = BEAN_HEIGHT - BEAN_TOP_R; // 1.232 -> exact rounded dome crown at y = 1.500

/** Smooth analytic bean radius from bottom (y = 0.00) to crown (y = 1.50). */
function sampleBeanRadius(y: number): number {
  if (y <= 0 || y >= BEAN_HEIGHT) return 0;
  // Rounded bottom dome
  if (y < BEAN_BOTTOM_CY) {
    const dy = (BEAN_BOTTOM_CY - y) / BEAN_BOTTOM_CY;
    return BEAN_BOTTOM_R * Math.sqrt(Math.max(0, 1 - dy * dy));
  }
  // Smooth rounded hemisphere crown
  if (y > BEAN_TOP_CY) {
    const dy = (y - BEAN_TOP_CY) / BEAN_TOP_R;
    return BEAN_TOP_R * Math.sqrt(Math.max(0, 1 - dy * dy));
  }
  // Gentle organic taper between plump lower belly and rounded upper shoulders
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

  // Bottom hemisphere (angle -PI/2 -> 0)
  for (let i = 0; i <= bottomSteps; i++) {
    const a = -Math.PI * 0.5 + (i / bottomSteps) * Math.PI * 0.5;
    const r = Math.max(0, Math.cos(a) * BEAN_BOTTOM_R);
    const y = BEAN_BOTTOM_CY + Math.sin(a) * BEAN_BOTTOM_CY;
    pts.push(new THREE.Vector2(i === 0 ? 0 : Math.max(0.002, r), y));
  }
  // Smooth torso
  for (let i = 1; i < torsoSteps; i++) {
    const y = BEAN_BOTTOM_CY + (i / torsoSteps) * (BEAN_TOP_CY - BEAN_BOTTOM_CY);
    pts.push(new THREE.Vector2(sampleBeanRadius(y), y));
  }
  // Top hemisphere (angle 0 -> +PI/2)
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

// High-resolution silky Verlet cloth grid (19 wide x 22 tall = 418 nodes)
const CAPE_COLS = 19;
const CAPE_ROWS = 22;
const CAPE_COUNT = CAPE_COLS * CAPE_ROWS;
const CAPE_COLLAR_Y = 1.095;
const CAPE_LENGTH = 0.94;

// Pre-allocated scratch math helpers (zero GC inside update loop)
const _pivotQuat = new THREE.Quaternion();
const _invPivotQuat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
const _tmpVec = new THREE.Vector3();

export function createHumanBody(textures: CharacterTextureSet): HumanBodyRig {
  const root = new THREE.Group();
  root.name = 'BeanTraveler';

  // Inner pivot sits strictly at y = 0 so lean, banking, and squash/stretch anchor to the ground
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // 1. Smooth Matte Sandstone/Ivory Rounded Bean Body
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

  // 2. Clean Dark Woven Collar Cord & Subtle Antique Brass Front Clasp
  // Cape row 0 tucks strictly inside this collar cord so there is ZERO gap or blunt seam.
  const collarR = sampleBeanRadius(CAPE_COLLAR_Y) + 0.008;
  const collarGeo = new THREE.TorusGeometry(collarR, 0.025, 18, 56);
  collarGeo.rotateX(Math.PI / 2);
  const collarMat = new THREE.MeshStandardMaterial({
    color: 0x361f1d,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.12,
  });
  const collarMesh = new THREE.Mesh(collarGeo, collarMat);
  collarMesh.position.set(0, CAPE_COLLAR_Y, 0);
  bodyPivot.add(collarMesh);

  // Subtle brass clasp centered on front (-Z)
  const claspGeo = new THREE.BoxGeometry(0.064, 0.044, 0.024);
  const claspMat = new THREE.MeshStandardMaterial({
    color: 0x947047,
    roughness: 0.42,
    metalness: 0.82,
    envMapIntensity: 0.45,
  });
  const claspMesh = new THREE.Mesh(claspGeo, claspMat);
  claspMesh.position.set(0, CAPE_COLLAR_Y, -(collarR + 0.017));
  bodyPivot.add(claspMesh);

  // 3. Realistic Woven Crimson Cloth Red Cape Material
  const capeMat = new THREE.MeshPhysicalMaterial({
    map: textures.capeMap,
    normalMap: textures.capeNormalMap,
    normalScale: new THREE.Vector2(0.58, 0.58),
    roughnessMap: textures.capeRoughnessMap,
    roughness: 0.93,
    metalness: 0.0,
    sheen: 0.8,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0xff6f56),
    envMapIntensity: 0.14,
    side: THREE.DoubleSide,
  });

  const capePositions = new Float32Array(CAPE_COUNT * 3);
  const capeUVs = new Float32Array(CAPE_COUNT * 2);
  const capeIndices: number[] = [];

  for (let r = 0; r < CAPE_ROWS; r++) {
    const v = r / (CAPE_ROWS - 1);
    for (let c = 0; c < CAPE_COLS; c++) {
      const u = c / (CAPE_COLS - 1);
      const idx = r * CAPE_COLS + c;
      capeUVs[idx * 2] = u;
      capeUVs[idx * 2 + 1] = v;
    }
  }
  for (let r = 0; r < CAPE_ROWS - 1; r++) {
    for (let c = 0; c < CAPE_COLS - 1; c++) {
      const a = r * CAPE_COLS + c;
      const b = a + 1;
      const cIdx = a + CAPE_COLS;
      const d = cIdx + 1;
      // Winding points outward toward +Z (away from bean's back)
      capeIndices.push(a, cIdx, b);
      capeIndices.push(b, cIdx, d);
    }
  }

  const capeGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(capePositions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  capeGeo.setAttribute('position', posAttr);
  capeGeo.setAttribute('uv', new THREE.BufferAttribute(capeUVs, 2));
  capeGeo.setIndex(capeIndices);

  const capeMesh = new THREE.Mesh(capeGeo, capeMat);
  capeMesh.name = 'RedClothCape';
  capeMesh.frustumCulled = false;
  // Child of root -> writeCapeBuffer transforms world-space sim coords by inverse root yaw!
  root.add(capeMesh);

  // Rest-shape template in unscaled bodyPivot local space
  const pinLocalX = new Float32Array(CAPE_COLS);
  const pinLocalY = new Float32Array(CAPE_COLS);
  const pinLocalZ = new Float32Array(CAPE_COLS);

  const restPtsX = new Float32Array(CAPE_COUNT);
  const restPtsY = new Float32Array(CAPE_COUNT);
  const restPtsZ = new Float32Array(CAPE_COUNT);

  const maxArc = Math.PI * 0.44; // Clean back-shoulder wrap (~79 deg each side) so hem hangs smoothly down the back
  const attachR = collarR + 0.01; // Seated cleanly inside the middle of the collar cord torus
  for (let r = 0; r < CAPE_ROWS; r++) {
    const v = r / (CAPE_ROWS - 1);
    const flare = 1.0 + Math.pow(v, 0.9) * 0.72;
    const pleatAmp = 0.018 * Math.sin(v * Math.PI * 0.75);
    const clearPad = 0.014 + Math.min(1, v / 0.18) * 0.02;
    for (let c = 0; c < CAPE_COLS; c++) {
      const u = c / (CAPE_COLS - 1);
      const t = u * 2 - 1; // -1 .. +1
      const angle = t * maxArc;
      const idx = r * CAPE_COLS + c;

      if (r === 0) {
        const px = Math.sin(angle) * attachR;
        const pz = Math.cos(angle) * attachR;
        const py = CAPE_COLLAR_Y - 0.004;
        pinLocalX[c] = px;
        pinLocalY[c] = py;
        pinLocalZ[c] = pz;
        restPtsX[idx] = px;
        restPtsY[idx] = py;
        restPtsZ[idx] = pz;
      } else {
        // Gentle rounded hem curve (middle hangs smoothly lower than outer corners)
        const hemDrop = (1 - t * t * 0.14) * CAPE_LENGTH * v;
        const pleat = Math.cos(t * Math.PI * 2.5) * pleatAmp;
        // Start behind collar & drape cleanly away from back
        const drapeBack = Math.pow(v, 0.78) * 0.24 + pleat;
        const baseX = Math.sin(angle) * attachR * (1 + v * 0.16) + t * v * 0.24 * flare * 0.5;
        const baseZ = Math.cos(angle) * attachR + drapeBack;
        // Push rest template strictly outside ramped bean clearance so frame 0 has zero clipping
        const py = CAPE_COLLAR_Y - 0.004 - hemDrop;
        const minR = sampleBeanRadius(Math.max(0.02, py)) + clearPad;
        const curR = Math.hypot(baseX, baseZ);
        const rx = curR < minR && curR > 0.0001 ? baseX * (minR / curR) : baseX;
        const rz = curR < minR && curR > 0.0001 ? baseZ * (minR / curR) : baseZ;
        restPtsX[idx] = rx;
        restPtsY[idx] = py;
        restPtsZ[idx] = rz;
      }
    }
  }

  // World-space cloth particle arrays (zero GC)
  const simX = new Float32Array(CAPE_COUNT);
  const simY = new Float32Array(CAPE_COUNT);
  const simZ = new Float32Array(CAPE_COUNT);
  const prevX = new Float32Array(CAPE_COUNT);
  const prevY = new Float32Array(CAPE_COUNT);
  const prevZ = new Float32Array(CAPE_COUNT);
  const pColX = new Float32Array(CAPE_COLS);
  const pColY = new Float32Array(CAPE_COLS);
  const pColZ = new Float32Array(CAPE_COLS);

  // Precomputed per-node UV factors (avoids integer divisions in inner Verlet loop)
  const nodeU = new Float32Array(CAPE_COUNT);
  const nodeV = new Float32Array(CAPE_COUNT);
  for (let r = 0; r < CAPE_ROWS; r++) {
    const v = r / (CAPE_ROWS - 1);
    const rowOff = r * CAPE_COLS;
    for (let c = 0; c < CAPE_COLS; c++) {
      nodeU[rowOff + c] = c / (CAPE_COLS - 1);
      nodeV[rowOff + c] = v;
    }
  }

  // Flat typed-array PBD/Verlet distance constraints (L1-cache linear, zero pointer chasing)
  const rawConA: number[] = [];
  const rawConB: number[] = [];
  const rawConRest: number[] = [];
  const rawConStiff: number[] = [];
  const addConstraint = (a: number, b: number, stiffness: number) => {
    const dx = restPtsX[b] - restPtsX[a];
    const dy = restPtsY[b] - restPtsY[a];
    const dz = restPtsZ[b] - restPtsZ[a];
    const rest = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (rest > 0.0001) {
      rawConA.push(a);
      rawConB.push(b);
      rawConRest.push(rest);
      rawConStiff.push(stiffness);
    }
  };

  for (let r = 0; r < CAPE_ROWS; r++) {
    for (let c = 0; c < CAPE_COLS; c++) {
      const i = r * CAPE_COLS + c;
      // Smooth wool-linen structural weave (slightly softer near collar so constraints never fight collision)
      if (r < CAPE_ROWS - 1) addConstraint(i, i + CAPE_COLS, r === 0 ? 0.84 : 0.90);
      if (c < CAPE_COLS - 1) addConstraint(i, i + 1, 0.86);
      // Shear resistance keeps fabric folds smooth without twisting spikes
      if (r < CAPE_ROWS - 1 && c < CAPE_COLS - 1) {
        addConstraint(i, i + CAPE_COLS + 1, 0.46);
        addConstraint(i + 1, i + CAPE_COLS, 0.46);
      }
      // Bend constraints for soft billowing arcs (prevents sharp crinkles & jitter)
      if (c < CAPE_COLS - 2) addConstraint(i, i + 2, 0.24);
      if (r < CAPE_ROWS - 2) addConstraint(i, i + CAPE_COLS * 2, 0.24);
    }
  }

  const conCount = rawConA.length;
  const conA = new Int16Array(rawConA);
  const conB = new Int16Array(rawConB);
  const conRest = new Float32Array(rawConRest);
  const conStiff = new Float32Array(rawConStiff);
  // Pre-packed pin flags (0 = free/free, 1 = pinA/free, 2 = free/pinB)
  const conPinMode = new Uint8Array(conCount);
  for (let k = 0; k < conCount; k++) {
    const pA = conA[k] < CAPE_COLS;
    const pB = conB[k] < CAPE_COLS;
    conPinMode[k] = pA && !pB ? 1 : !pA && pB ? 2 : 0;
  }

  let capeInitialized = false;
  let lastRootX = 0;
  let lastRootY = 0;
  let lastRootZ = 0;

  // Motion & animation state
  let stridePhase = 0;
  let lastStepHalf = 0;
  let prevGrounded = true;
  let squashAmt = 0;
  let squashVel = 0;
  let smoothPitch = 0;
  let smoothRoll = 0;
  let smoothSpeed = 0;

  /** Transform exact unscaled bodyPivot-local point into world space matching Three.js scene graph. */
  function pinToWorld(
    lx: number,
    ly: number,
    lz: number,
    squashXZ: number,
    stretchY: number,
    hop: number,
    cosY: number,
    sinY: number,
    wx: number,
    wy: number,
    wz: number
  ): void {
    // 1. bodyPivot scale -> 2. bodyPivot quaternion -> 3. bodyPivot position (hop)
    _tmpVec.set(lx * squashXZ, ly * stretchY, lz * squashXZ).applyQuaternion(_pivotQuat);
    const px = _tmpVec.x;
    const py = _tmpVec.y + hop;
    const pz = _tmpVec.z;
    // 4. root rotation around Y (+yaw) -> 5. root position
    _tmpVec.set(wx + px * cosY + pz * sinY, wy + py, wz - px * sinY + pz * cosY);
  }

  function resetCapeWorld(wx: number, wy: number, wz: number, yaw: number): void {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    for (let i = 0; i < CAPE_COUNT; i++) {
      const lx = restPtsX[i];
      const ly = restPtsY[i];
      const lz = restPtsZ[i];
      const px = wx + lx * cosY + lz * sinY;
      const py = wy + ly;
      const pz = wz - lx * sinY + lz * cosY;
      const ground = sampleRenderedTerrainHeight(px, pz) + 0.036;
      const cy = py < ground ? ground : py;
      simX[i] = px;
      simY[i] = cy;
      simZ[i] = pz;
      prevX[i] = px;
      prevY[i] = cy;
      prevZ[i] = pz;
    }
    capeInitialized = true;
  }

  /** Write world-space cloth coords back into root-local space (inverse yaw) so root.rotation.y NEVER double-rotates! */
  function writeCapeBuffer(wx: number, wy: number, wz: number, cosY: number, sinY: number): void {
    for (let i = 0; i < CAPE_COUNT; i++) {
      const dx = simX[i] - wx;
      const dy = simY[i] - wy;
      const dz = simZ[i] - wz;
      capePositions[i * 3] = dx * cosY - dz * sinY;
      capePositions[i * 3 + 1] = dy;
      capePositions[i * 3 + 2] = dx * sinY + dz * cosY;
    }
    posAttr.needsUpdate = true;
    capeGeo.computeVertexNormals();
  }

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

    // Subtle organic posture lean into headwind/crosswind gusts (grounded, never forced)
    const wDirX = state.windDirX ?? _windUX;
    const wDirZ = state.windDirZ ?? _windUZ;
    const wSpeed = state.windSpeed ?? 0.82;
    const wGust = state.windGust ?? 0.25;
    const wBackDot = wDirX * sinY + wDirZ * cosY; // >0 = tailwind hitting back, <0 = headwind hitting front
    const wRightDot = wDirX * cosY - wDirZ * sinY;
    const windLeanPitch = -Math.max(-1, Math.min(1, -wBackDot)) * wGust * 0.038;
    const windLeanRoll = wRightDot * wGust * 0.022;

    // Lean forward toward -Z (negative rotation.x tilts +Y axis toward -Z)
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
    _invPivotQuat.copy(_pivotQuat).invert();

    // Extract orthonormal 3x3 rotation matrix from _pivotQuat once per frame.
    // Its transpose equals _invPivotQuat's rotation matrix -> zero Quaternion method overhead in inner loop!
    const qx = _pivotQuat.x;
    const qy = _pivotQuat.y;
    const qz = _pivotQuat.z;
    const qw = _pivotQuat.w;
    const xx = qx * qx;
    const yy = qy * qy;
    const zz = qz * qz;
    const xy = qx * qy;
    const xz = qx * qz;
    const yz = qy * qz;
    const wx = qw * qx;
    const wy = qw * qy;
    const wz = qw * qz;
    const m00 = 1 - 2 * (yy + zz);
    const m01 = 2 * (xy - wz);
    const m02 = 2 * (xz + wy);
    const m10 = 2 * (xy + wz);
    const m11 = 1 - 2 * (xx + zz);
    const m12 = 2 * (yz - wx);
    const m20 = 2 * (xz - wy);
    const m21 = 2 * (yz + wx);
    const m22 = 1 - 2 * (xx + yy);
    const invStretchY = 1 / stretchY;

    // Detect teleport (Reset or mode switch) and re-seed cloth hanging cleanly behind bean
    const jx = state.worldX - lastRootX;
    const jy = state.worldY - lastRootY;
    const jz = state.worldZ - lastRootZ;
    if (!capeInitialized || jx * jx + jy * jy + jz * jz > 4.0) {
      resetCapeWorld(state.worldX, state.worldY, state.worldZ, state.yaw);
    }
    lastRootX = state.worldX;
    lastRootY = state.worldY;
    lastRootZ = state.worldZ;

    // Precompute exact world coords of pinned collar row for this frame
    for (let c = 0; c < CAPE_COLS; c++) {
      pinToWorld(
        pinLocalX[c],
        pinLocalY[c],
        pinLocalZ[c],
        squashXZ,
        stretchY,
        hop,
        cosY,
        sinY,
        state.worldX,
        state.worldY,
        state.worldZ
      );
      pColX[c] = _tmpVec.x;
      pColY[c] = _tmpVec.y;
      pColZ[c] = _tmpVec.z;
      simX[c] = pColX[c];
      simY[c] = pColY[c];
      simZ[c] = pColZ[c];
      prevX[c] = pColX[c];
      prevY[c] = pColY[c];
      prevZ[c] = pColZ[c];
    }

    // 4 substeps x 6 iterations with heavier wool damping & collision impulse bleed = silky drape, zero shake/flip
    const substeps = 4;
    const subDt = dt / substeps;
    const dt2 = subDt * subDt;
    const drag = Math.pow(0.08, subDt); // Weighted wool air damping stops whipping & overshooting
    const maxStepDisp = 6.5 * subDt; // Hard velocity clamp so abrupt turns/collisions never whip the cloth
    const maxStepDispSq = maxStepDisp * maxStepDisp;

    // Live dusk breeze + smooth gusting billow (clearly alive in gusts while staying fold-free)
    const gustPhaseBoost = 0.85 + wGust * 0.85;
    const breeze = 0.45 + wSpeed * 0.95 + Math.sin(state.elapsed * 0.65) * 0.18;
    const velSlipBaseX = -state.velX * 0.48;
    const velSlipBaseZ = -state.velZ * 0.48;
    const wX = state.worldX;
    const wY = state.worldY;
    const wZ = state.worldZ;

    // Decompose total horizontal air force in character-local space (+Z = straight back, +X = right shoulder).
    // Crosswind/headwind are gently deflected behind the back so the cape never twists sideways or folds over itself.
    const rawForceX = wDirX * breeze + velSlipBaseX;
    const rawForceZ = wDirZ * breeze + velSlipBaseZ;
    const localAirX = rawForceX * cosY - rawForceZ * sinY;
    const localAirZ = rawForceX * sinY + rawForceZ * cosY;

    const backX = sinY;
    const backZ = cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    // Gentle capped crosswind sway lets gusts visibly brush the hem without rotating the cape around the body
    const rawSide = localAirX * (0.28 + wGust * 0.14);
    const dampedSideX = rawSide < -0.72 ? -0.72 : rawSide > 0.72 ? 0.72 : rawSide;
    // Calm lulls drape heavy and low; gusts visibly lift and billow the hem behind the shoulders
    const minDrapeZ = 0.35 + wGust * 3.1;
    const clampedBackZ = Math.min(5.2, localAirZ < 0 ? minDrapeZ : Math.max(minDrapeZ, localAirZ));

    const safeForceX = rightX * dampedSideX + backX * clampedBackZ;
    const safeForceZ = rightZ * dampedSideX + backZ * clampedBackZ;
    const maxClothY = wY + hop + CAPE_COLLAR_Y + 0.02;

    for (let step = 0; step < substeps; step++) {
      const t = state.elapsed + step * subDt;
      const t18 = t * (1.85 * gustPhaseBoost);
      const t29 = t * (3.0 * gustPhaseBoost);

      // Verlet integration with smooth velocity clamping
      for (let i = CAPE_COLS; i < CAPE_COUNT; i++) {
        const v = nodeV[i];
        const u = nodeU[i];

        const sx = simX[i];
        const sy = simY[i];
        const sz = simZ[i];
        let vx = (sx - prevX[i]) * drag;
        let vy = (sy - prevY[i]) * drag;
        let vz = (sz - prevZ[i]) * drag;

        const v2 = vx * vx + vy * vy + vz * vz;
        if (v2 > maxStepDispSq) {
          const inv = maxStepDisp / Math.sqrt(v2);
          vx *= inv;
          vy *= inv;
          vz *= inv;
        }

        prevX[i] = sx;
        prevY[i] = sy;
        prevZ[i] = sz;

        // Soft vertical fabric wave rolling smoothly down the cape back (+Z), swelling clearly with gusts
        const wave =
          Math.sin(t18 - v * 3.4 + u * 2.2) * 0.52 +
          Math.sin(t29 - v * 4.5 - u * 1.4) * 0.2;

        const vWeight = 0.24 + 0.76 * v;
        const gustWaveScale = 0.75 + wGust * 1.35;
        const backWave = wave * 0.92 * gustWaveScale * v;
        const sideWave = wave * (0.14 + wGust * 0.16) * v;

        const ax = safeForceX * vWeight + backX * backWave + rightX * sideWave;
        const ay = -11.2 + (wave < 0 ? -wave : wave) * (0.18 + wGust * 0.55) * v;
        const az = safeForceZ * vWeight + backZ * backWave + rightZ * sideWave;

        simX[i] = sx + vx + ax * dt2;
        simY[i] = sy + vy + ay * dt2;
        simZ[i] = sz + vz + az * dt2;
      }

      // Distance constraint relaxation + bean & terrain collision every pass
      for (let iter = 0; iter < 6; iter++) {
        for (let k = 0; k < conCount; k++) {
          const a = conA[k];
          const b = conB[k];
          const dx = simX[b] - simX[a];
          const dy = simY[b] - simY[a];
          const dz = simZ[b] - simZ[a];
          const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
          if (dist < 0.00001) continue;
          const diff = ((dist - conRest[k]) / dist) * conStiff[k];
          const mode = conPinMode[k];
          if (mode === 1) {
            simX[b] -= dx * diff;
            simY[b] -= dy * diff;
            simZ[b] -= dz * diff;
          } else if (mode === 2) {
            simX[a] += dx * diff;
            simY[a] += dy * diff;
            simZ[a] += dz * diff;
          } else {
            const half = diff * 0.5;
            simX[a] += dx * half;
            simY[a] += dy * half;
            simZ[a] += dz * half;
            simX[b] -= dx * half;
            simY[b] -= dy * half;
            simZ[b] -= dz * half;
          }
        }

        // Exact bean collision in bodyPivot local space via flat 3x3 rotation matrix
        // with smooth ramped clearance & collision impulse damping (bleeds push into prevX/Y/Z
        // so nodes slide softly around the bean instead of shaking or bouncing!).
        for (let i = CAPE_COLS; i < CAPE_COUNT; i++) {
          const v = nodeV[i];
          const dx = simX[i] - wX;
          const dy = simY[i] - wY;
          const dz = simZ[i] - wZ;

          const rx = dx * cosY - dz * sinY;
          const ry = dy - hop;
          const rz = dx * sinY + dz * cosY;

          const ly = m01 * rx + m11 * ry + m21 * rz;
          const unscaledY = ly * invStretchY;
          if (unscaledY > -0.05 && unscaledY < BEAN_HEIGHT + 0.05) {
            let lx = m00 * rx + m10 * ry + m20 * rz;
            let lz = m02 * rx + m12 * ry + m22 * rz;

            const clampedY = unscaledY < 0.02 ? 0.02 : unscaledY > BEAN_HEIGHT - 0.02 ? BEAN_HEIGHT - 0.02 : unscaledY;
            const clearPad = 0.014 + (v < 0.18 ? (v / 0.18) * 0.02 : 0.02);
            const beanR = (sampleBeanRadius(clampedY) + clearPad) * squashXZ;
            const horizR2 = lx * lx + lz * lz;
            if (horizR2 < beanR * beanR) {
              if (horizR2 > 0.00000001) {
                const scale = beanR / Math.sqrt(horizR2);
                lx *= scale;
                lz *= scale;
              } else {
                lz = beanR;
              }
              const px = m00 * lx + m01 * ly + m02 * lz;
              const py = m10 * lx + m11 * ly + m12 * lz + hop;
              const pz = m20 * lx + m21 * ly + m22 * lz;
              const nx = wX + px * cosY + pz * sinY;
              const ny = wY + py;
              const nz = wZ - px * sinY + pz * cosY;
              const pushX = nx - simX[i];
              const pushY = ny - simY[i];
              const pushZ = nz - simZ[i];
              simX[i] = nx;
              simY[i] = ny;
              simZ[i] = nz;
              // Bleed collision push into prev position to kill bouncy/shaking energy
              prevX[i] += pushX * 0.82;
              prevY[i] += pushY * 0.82;
              prevZ[i] += pushZ * 0.82;
            }
          }
        }

        // Exact rendered dune triangle floor collision with backward slope drape & zero bounce
        for (let i = CAPE_COLS; i < CAPE_COUNT; i++) {
          if (simY[i] > maxClothY) {
            const drop = simY[i] - maxClothY;
            simY[i] = maxClothY;
            prevY[i] -= drop * 0.7;
          }
          const floorY = sampleRenderedTerrainHeight(simX[i], simZ[i]) + 0.04;
          if (simY[i] < floorY) {
            const lift = floorY - simY[i];
            simY[i] = floorY;
            // Lay hem gently backward along rising dune slopes instead of buckling underneath itself
            simX[i] += backX * lift * 0.42;
            simZ[i] += backZ * lift * 0.42;
            if (prevY[i] < floorY) prevY[i] = floorY;
            prevX[i] += (simX[i] - prevX[i]) * 0.25;
            prevZ[i] += (simZ[i] - prevZ[i]) * 0.25;
          }
        }

        // Lock pinned collar vertices strictly flush inside collar cord
        for (let c = 0; c < CAPE_COLS; c++) {
          simX[c] = pColX[c];
          simY[c] = pColY[c];
          simZ[c] = pColZ[c];
        }
      }
    }

    // Whisper-soft cape hem drag brush into sand when trailing edge grazes the dunes
    if (state.onCapeBrushSand && state.speed > 0.25) {
      const hemStart = (CAPE_ROWS - 1) * CAPE_COLS;
      for (let c = 1; c < CAPE_COLS - 1; c += 5) {
        const i = hemStart + c;
        const groundY = sampleRenderedTerrainHeight(simX[i], simZ[i]);
        if (simY[i] <= groundY + 0.055) {
          state.onCapeBrushSand(simX[i], simZ[i], state.velX, state.velZ, Math.min(0.85, state.speed / 3.8));
        }
      }
    }

    writeCapeBuffer(state.worldX, state.worldY, state.worldZ, cosY, sinY);
  }

  const shadowColIdx = [0, 4, 9, 14, CAPE_COLS - 1];
  const shadowRowIdx = [0, 7, 14, CAPE_ROWS - 1];

  function getShadowCapsules(out: ShadowCapsule[]): number {
    const cosY = Math.cos(root.rotation.y);
    const sinY = Math.sin(root.rotation.y);

    // 0: Bean core body capsule aligned to lean & yaw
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

  /** Pack continuous 5x4 live cape world-space cloth grid for gap-free dusk shadow projection. */
  function getCapeShadowVerts(out: Float32Array): void {
    let ptr = 0;
    for (let r = 0; r < CAPE_SHADOW_ROWS; r++) {
      const rowBase = shadowRowIdx[r] * CAPE_COLS;
      for (let c = 0; c < CAPE_SHADOW_COLS; c++) {
        const i = rowBase + shadowColIdx[c];
        out[ptr++] = simX[i];
        out[ptr++] = simY[i];
        out[ptr++] = simZ[i];
      }
    }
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
    collarGeo.dispose();
    collarMat.dispose();
    claspGeo.dispose();
    claspMat.dispose();
    capeGeo.dispose();
    capeMat.dispose();
  }

  return {
    root,
    update,
    getShadowCapsules,
    getCapeShadowVerts,
    getLeftFootWorld,
    getRightFootWorld,
    dispose,
  };
}
