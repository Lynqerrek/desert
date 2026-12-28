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
  onFootStrike?: (
    footWorldX: number,
    footWorldY: number,
    footWorldZ: number,
    heading: number,
    isLeft: boolean,
    intensity: number
  ) => void;
  onCapeBrushSand?: (worldX: number, worldZ: number, strength: number) => void;
}

export interface HumanBodyRig {
  root: THREE.Group;
  update: (state: HumanAnimationState) => void;
  getShadowCapsules: (out: ShadowCapsule[]) => number;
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

interface ClothConstraint {
  a: number;
  b: number;
  rest: number;
  stiffness: number;
}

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

  const maxArc = Math.PI * 0.56; // Natural shoulder wrap around +Z back (~100 deg each side)
  const attachR = collarR + 0.004; // Tucked flush inside the collar cord
  for (let r = 0; r < CAPE_ROWS; r++) {
    const v = r / (CAPE_ROWS - 1);
    const flare = 1.0 + Math.pow(v, 0.9) * 0.78;
    const pleatAmp = 0.022 * Math.sin(v * Math.PI * 0.75);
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
        // Start slightly behind collar & drape gently away from back
        const drapeBack = Math.pow(v, 0.8) * 0.22 + pleat;
        const baseX = Math.sin(angle) * attachR * (1 + v * 0.18) + t * v * 0.26 * flare * 0.52;
        const baseZ = Math.cos(angle) * attachR + drapeBack;
        // Push rest template strictly outside bean radius so initial frame has zero clipping
        const py = CAPE_COLLAR_Y - 0.004 - hemDrop;
        const minR = sampleBeanRadius(Math.max(0.02, py)) + 0.026;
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

  // Cleanly weighted PBD/Verlet distance constraints
  const constraints: ClothConstraint[] = [];
  const addConstraint = (a: number, b: number, stiffness: number) => {
    const rest = Math.hypot(
      restPtsX[b] - restPtsX[a],
      restPtsY[b] - restPtsY[a],
      restPtsZ[b] - restPtsZ[a]
    );
    if (rest > 0.0001) {
      constraints.push({ a, b, rest, stiffness });
    }
  };

  for (let r = 0; r < CAPE_ROWS; r++) {
    for (let c = 0; c < CAPE_COLS; c++) {
      const i = r * CAPE_COLS + c;
      // Structural vertical & horizontal (wool-linen weave holds shape cleanly)
      if (r < CAPE_ROWS - 1) addConstraint(i, i + CAPE_COLS, 0.96);
      if (c < CAPE_COLS - 1) addConstraint(i, i + 1, 0.92);
      // Soft shear resistance
      if (r < CAPE_ROWS - 1 && c < CAPE_COLS - 1) {
        addConstraint(i, i + CAPE_COLS + 1, 0.36);
        addConstraint(i + 1, i + CAPE_COLS, 0.36);
      }
      // Subtle bend constraints for smooth curved drapes (no stiff cardboard spikes)
      if (c < CAPE_COLS - 2) addConstraint(i, i + 2, 0.14);
      if (r < CAPE_ROWS - 2) addConstraint(i, i + CAPE_COLS * 2, 0.14);
    }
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
        const lat = isLeft ? -0.13 : 0.13;
        const fx = state.worldX + lat * cosY;
        const fz = state.worldZ - lat * sinY;
        state.onFootStrike?.(fx, state.worldY, fz, state.yaw, isLeft, 0.35 + smoothSpeed * 0.45);
      }
    }

    const moveFade = state.isGrounded ? Math.min(1, state.speed / 1.2) : 0;
    const hop = Math.abs(Math.sin(stridePhase)) * 0.03 * moveFade * (0.6 + smoothSpeed * 0.6);
    const waddleRoll = Math.sin(stridePhase) * 0.056 * moveFade;

    // Lean forward toward -Z (negative rotation.x tilts +Y axis toward -Z)
    const targetPitch = -(smoothSpeed * 0.16 + THREE.MathUtils.clamp(state.slopeAhead * 0.22, -0.09, 0.2));
    const targetRoll = waddleRoll + THREE.MathUtils.clamp(state.turnRate * 0.04, -0.1, 0.1);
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

    // Detect teleport (Reset or mode switch) and re-seed cloth hanging cleanly behind bean
    const jumpDist = Math.hypot(
      state.worldX - lastRootX,
      state.worldY - lastRootY,
      state.worldZ - lastRootZ
    );
    if (!capeInitialized || jumpDist > 2.0) {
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

    // 3 substeps x 6 iterations = rock-solid silky wool drape with zero snapping/jagged edges
    const substeps = 3;
    const subDt = dt / substeps;
    const dt2 = subDt * subDt;
    const drag = Math.pow(0.28, subDt); // Smooth continuous air damping independent of frame rate

    // Gentle prevailing dusk breeze + traveling organic billow (never blows horizontally like stiff cardboard)
    const breeze = 1.55 + Math.sin(state.elapsed * 0.72) * 0.45 + Math.sin(state.elapsed * 1.48) * 0.2;

    for (let step = 0; step < substeps; step++) {
      const t = state.elapsed + step * subDt;

      // Verlet integration
      for (let i = CAPE_COLS; i < CAPE_COUNT; i++) {
        const r = Math.floor(i / CAPE_COLS);
        const c = i - r * CAPE_COLS;
        const v = r / (CAPE_ROWS - 1);
        const u = c / (CAPE_COLS - 1);

        const vx = (simX[i] - prevX[i]) * drag;
        const vy = (simY[i] - prevY[i]) * drag;
        const vz = (simZ[i] - prevZ[i]) * drag;

        prevX[i] = simX[i];
        prevY[i] = simY[i];
        prevZ[i] = simZ[i];

        // Smooth cloth wave rolling smoothly down the cape
        const wave =
          Math.sin(t * 2.4 - v * 3.8 + u * 2.6) * 0.55 +
          Math.sin(t * 4.1 - v * 5.2 - u * 1.9) * 0.22;

        // Weight of cloth increases smoothly down the skirt; breeze gently lifts hem
        const windForce = (breeze + wave * 1.05) * (0.25 + 0.75 * v);
        // Subtle backward lift when running into still air so cape flows behind the bean
        const slipX = -state.velX * 0.42 * v;
        const slipZ = -state.velZ * 0.42 * v;

        const ax = _windUX * windForce - _windUZ * wave * 0.55 * v + slipX;
        const ay = -9.8 + Math.abs(wave) * 0.35 * v;
        const az = _windUZ * windForce + _windUX * wave * 0.55 * v + slipZ;

        simX[i] += vx + ax * dt2;
        simY[i] += vy + ay * dt2;
        simZ[i] += vz + az * dt2;
      }

      // Distance constraint relaxation + bean & terrain collision every pass
      for (let iter = 0; iter < 6; iter++) {
        for (let k = 0; k < constraints.length; k++) {
          const con = constraints[k];
          const a = con.a;
          const b = con.b;
          const dx = simX[b] - simX[a];
          const dy = simY[b] - simY[a];
          const dz = simZ[b] - simZ[a];
          const dist = Math.hypot(dx, dy, dz);
          if (dist < 0.00001) continue;
          const diff = ((dist - con.rest) / dist) * con.stiffness;

          const pinA = a < CAPE_COLS;
          const pinB = b < CAPE_COLS;
          if (pinA && !pinB) {
            simX[b] -= dx * diff;
            simY[b] -= dy * diff;
            simZ[b] -= dz * diff;
          } else if (!pinA && pinB) {
            simX[a] += dx * diff;
            simY[a] += dy * diff;
            simZ[a] += dz * diff;
          } else if (!pinA && !pinB) {
            const half = diff * 0.5;
            simX[a] += dx * half;
            simY[a] += dy * half;
            simZ[a] += dz * half;
            simX[b] -= dx * half;
            simY[b] -= dy * half;
            simZ[b] -= dz * half;
          }
        }

        // Exact bean collision in bodyPivot local space (inverse root yaw -> -hop -> inverse pivotQuat)
        for (let i = CAPE_COLS; i < CAPE_COUNT; i++) {
          const dx = simX[i] - state.worldX;
          const dy = simY[i] - state.worldY;
          const dz = simZ[i] - state.worldZ;

          const rx = dx * cosY - dz * sinY;
          const ry = dy - hop;
          const rz = dx * sinY + dz * cosY;

          _tmpVec.set(rx, ry, rz).applyQuaternion(_invPivotQuat);
          const unscaledY = _tmpVec.y / stretchY;
          if (unscaledY > -0.04 && unscaledY < BEAN_HEIGHT + 0.04) {
            const clampedY = Math.max(0.02, Math.min(BEAN_HEIGHT - 0.02, unscaledY));
            const beanR = sampleBeanRadius(clampedY) * squashXZ + 0.024;
            const horizR = Math.hypot(_tmpVec.x, _tmpVec.z);
            if (horizR < beanR) {
              if (horizR > 0.0001) {
                const scale = beanR / horizR;
                _tmpVec.x *= scale;
                _tmpVec.z *= scale;
              } else {
                _tmpVec.z = beanR;
              }
              _tmpVec.applyQuaternion(_pivotQuat);
              const px = _tmpVec.x;
              const py = _tmpVec.y + hop;
              const pz = _tmpVec.z;
              simX[i] = state.worldX + px * cosY + pz * sinY;
              simY[i] = state.worldY + py;
              simZ[i] = state.worldZ - px * sinY + pz * cosY;
            }
          }
        }

        // Exact rendered dune triangle floor collision
        for (let i = CAPE_COLS; i < CAPE_COUNT; i++) {
          const floorY = sampleRenderedTerrainHeight(simX[i], simZ[i]) + 0.036;
          if (simY[i] < floorY) {
            simY[i] = floorY;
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
    if (state.onCapeBrushSand && state.speed > 0.2) {
      const hemStart = (CAPE_ROWS - 1) * CAPE_COLS;
      for (let c = 1; c < CAPE_COLS - 1; c += 4) {
        const i = hemStart + c;
        const groundY = sampleRenderedTerrainHeight(simX[i], simZ[i]);
        if (simY[i] <= groundY + 0.06) {
          state.onCapeBrushSand(simX[i], simZ[i], Math.min(1, state.speed / 3.0));
        }
      }
    }

    writeCapeBuffer(state.worldX, state.worldY, state.worldZ, cosY, sinY);
  }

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

    // 1..6: Live billowing cape ribbons projected directly from Verlet cloth nodes
    const cols = [2, Math.floor(CAPE_COLS / 2), CAPE_COLS - 3];
    const rTop = 2;
    const rMid = Math.floor(CAPE_ROWS * 0.55);
    const rEnd = CAPE_ROWS - 1;
    let count = 1;
    for (let k = 0; k < cols.length; k++) {
      const c = cols[k];
      const i0 = rTop * CAPE_COLS + c;
      const i1 = rMid * CAPE_COLS + c;
      const i2 = rEnd * CAPE_COLS + c;

      out[count].ax = simX[i0];
      out[count].ay = simY[i0];
      out[count].az = simZ[i0];
      out[count].bx = simX[i1];
      out[count].by = simY[i1];
      out[count].bz = simZ[i1];
      out[count].r = 0.14;
      count++;

      out[count].ax = simX[i1];
      out[count].ay = simY[i1];
      out[count].az = simZ[i1];
      out[count].bx = simX[i2];
      out[count].by = simY[i2];
      out[count].bz = simZ[i2];
      out[count].r = 0.16;
      count++;
    }

    return count;
  }

  function getLeftFootWorld(out: THREE.Vector3): THREE.Vector3 {
    const cosY = Math.cos(root.rotation.y);
    const sinY = Math.sin(root.rotation.y);
    return out.set(root.position.x - 0.14 * cosY, root.position.y, root.position.z + 0.14 * sinY);
  }

  function getRightFootWorld(out: THREE.Vector3): THREE.Vector3 {
    const cosY = Math.cos(root.rotation.y);
    const sinY = Math.sin(root.rotation.y);
    return out.set(root.position.x + 0.14 * cosY, root.position.y, root.position.z - 0.14 * sinY);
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
    getLeftFootWorld,
    getRightFootWorld,
    dispose,
  };
}
