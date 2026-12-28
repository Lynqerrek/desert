import * as THREE from 'three';
import { sampleRenderedTerrainHeight, WIND_DIR } from './desertNoise';

export const TRACK_WORLD_SPAN = 16.0; // 16m x 16m rolling torus trail window
export const TRACK_RES = 1024; // 1.5625 cm per texel — 9x sharper texel density than 384/18m
export const TRACK_RELIEF_METERS = 0.14; // Physical max displacement amplitude for 1:1 POM/normal/shadow match

const TRACK_MASK = TRACK_RES - 1;
const CHUNK_SIZE = 32; // 32x32 texels (0.5m x 0.5m) per chunk
export const TRACK_CHUNK_GRID = TRACK_RES / CHUNK_SIZE; // 32x32 chunks
const CHUNK_COUNT = TRACK_CHUNK_GRID * TRACK_CHUNK_GRID;

const NEUTRAL_H = 128; // 0.0 height displacement
const TEXELS_PER_METER = TRACK_RES / TRACK_WORLD_SPAN;

const _IS_LE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const NEUTRAL_U32 = _IS_LE ? 0x00000080 : 0x80000000;

const _windLen = Math.hypot(WIND_DIR.x, WIND_DIR.z);
const _windUX = WIND_DIR.x / _windLen;
const _windUZ = WIND_DIR.z / _windLen;

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function wrapIndex(i: number): number {
  return i & TRACK_MASK;
}

function wrapChunk(c: number): number {
  const m = c & (TRACK_CHUNK_GRID - 1);
  return m < 0 ? m + TRACK_CHUNK_GRID : m;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/** Deterministic low-cost micro-grain noise so no two footprints share identical rim silhouettes. */
function rimNoise(wx: number, wz: number, seed: number): number {
  const s1 = Math.sin(wx * 23.7 + wz * 17.3 + seed * 3.17);
  const s2 = Math.sin(wx * 41.3 - wz * 37.9 + seed * 7.41);
  return s1 * 0.62 + s2 * 0.38;
}

/**
 * Signed distance to a 2D line segment (capsule core) for organic anatomical sole sculpting.
 */
function sdSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 0.00001 ? Math.max(0, Math.min(1, (pax * bax + pay * bay) / denom)) : 0;
  const dx = pax - bax * h;
  const dy = pay - bay * h;
  return Math.sqrt(dx * dx + dy * dy);
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Persistent high-resolution torus-wrapped 2D GPU sand displacement heightfield.
 *
 * Channels (RGBA8, LinearFilter, RepeatWrapping, NoColorSpace, flipY = false):
 * - R: Signed displaced sand height (128 = flat, < 128 = pressed cavity, > 128 = pushed-out berm rim)
 * - G: Disturbance / wind-ripple erasure mask (0 = untouched ripples, 255 = smoothed footprint/berm)
 * - B: Deep cavity compaction & ambient occlusion weight (0 = flat/berm, 255 = compressed sole bed)
 * - A: Fresh ridge sharpness / dry sheared rim lip (0 = soft/flat, 255 = crisp grazing-lit ridge crest)
 *
 * Performance:
 * - Chunk-tracked (32x32 grid of 32x32 texel chunks) dirty-row GPU uploads via
 *   `DataTexture.addUpdateRange` (uploads kilobytes per step instead of 4MB full texture!).
 * - Conservative 1-chunk dilated occupancy `maskTexture` (32x32 R8 = 1KB) lets the fragment shader
 *   skip ALL parallax raymarching, Scharr normals, and dusk shadow marching on >90% of flat pixels.
 * - Sparse active-chunk directional wind erosion: 0 CPU work and 0 bytes uploaded when idle.
 */
export interface SandTrackField {
  texture: THREE.DataTexture;
  maskTexture: THREE.DataTexture;
  center: THREE.Vector2;
  /** Advance rolling window center, progressive press-in stamps & live wind-driven sand infill */
  update: (
    playerX: number,
    playerZ: number,
    dt: number,
    windDirX?: number,
    windDirZ?: number,
    windSpeed?: number,
    onAvalancheGrain?: (wx: number, wz: number, dirX: number, dirZ: number, speed: number) => void
  ) => void;
  /** Upload ONLY dirty 2D chunk rectangles directly via WebGL2 texSubImage2D (32x fewer GL calls) */
  flush: (renderer?: THREE.WebGLRenderer) => void;
  /** Stamp an anatomical heel-arch-forefoot sand footprint with asymmetric sheared push-off berm */
  stampFootstep: (
    x: number,
    z: number,
    heading: number,
    isLeft: boolean,
    intensity: number,
    immediate?: boolean
  ) => void;
  /** Stamp a narrow directional sand-kick / heel-drag scuff (for hard pivots, sliding, sprint starts) */
  stampDragScuff: (x: number, z: number, heading: number, width: number, depth: number) => void;
  /** Stamp a dramatic dual-foot compression crater with starburst ejecta berm (jump takeoff / landing) */
  stampCrater: (
    x: number,
    z: number,
    heading: number,
    radius: number,
    depth: number,
    rimHeight: number,
    immediate?: boolean
  ) => void;
  /** Stamp a whisper-soft feathery brush trail where the red cloth cape hem skims the sand */
  stampCapeBrush: (x: number, z: number, moveDirX: number, moveDirZ: number, strength: number) => void;
  clearAll: () => void;
  dispose: () => void;
}

export function createSandTrackField(): SandTrackField {
  const data = new Uint8Array(TRACK_RES * TRACK_RES * 4);
  const u32 = new Uint32Array(data.buffer);
  u32.fill(NEUTRAL_U32);

  const texture = new THREE.DataTexture(data, TRACK_RES, TRACK_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;

  // Conservative 1-chunk dilated occupancy mask (32x32 R8 = 1 KB) for instant fragment early-out
  const maskData = new Uint8Array(CHUNK_COUNT);
  const maskTexture = new THREE.DataTexture(maskData, TRACK_CHUNK_GRID, TRACK_CHUNK_GRID, THREE.RedFormat, THREE.UnsignedByteType);
  maskTexture.wrapS = THREE.RepeatWrapping;
  maskTexture.wrapT = THREE.RepeatWrapping;
  maskTexture.magFilter = THREE.NearestFilter;
  maskTexture.minFilter = THREE.NearestFilter;
  maskTexture.generateMipmaps = false;
  maskTexture.colorSpace = THREE.NoColorSpace;
  maskTexture.flipY = false;
  maskTexture.unpackAlignment = 1;
  maskTexture.needsUpdate = true;

  const chunkActive = new Uint8Array(CHUNK_COUNT);
  const chunkDirty = new Uint8Array(CHUNK_COUNT);
  const chunkAwake = new Uint8Array(CHUNK_COUNT);
  const activeIndices: number[] = [];
  const inActiveList = new Uint8Array(CHUNK_COUNT);

  let anyDirty = false;
  let maskDirty = false;
  let fullUploadPending = true;

  const center = new THREE.Vector2(0, 0);
  let lastCenterIX = 0;
  let lastCenterIZ = 0;
  let centerInit = false;

  let physicsAccum = 0;
  let physicsTick = 0;
  let physicsCursor = 0;

  let erodeAccum = 0;
  let erodeCursor = 0;
  let erodeTick = 0;
  let stampSeed = 1.0;

  let lastMarkedChunk = -1;

  // Zero-GC scratch buffers for double-buffered isotropic 8-neighbor granular avalanche solver
  // Covers one 32x32 chunk plus a 1-texel halo border (34x34 = 1156 cells).
  const HALO = CHUNK_SIZE + 2;
  const deltaH = new Int16Array(HALO * HALO);
  const carryG = new Uint8Array(HALO * HALO);
  const carryA = new Uint8Array(HALO * HALO);

  // Zero-GC progressive press-in queue so footsteps and craters glide smoothly into the sand
  // over ~0.17-0.18s (with heel-to-toe weight roll) instead of popping in on a single frame.
  const MAX_ACTIVE_STAMPS = 12;
  interface ActiveStamp {
    active: boolean;
    kind: 0 | 1; // 0 = footstep, 1 = crater
    elapsed: number;
    duration: number;
    x: number;
    z: number;
    heading: number;
    seed: number;
    isLeft: boolean;
    intensity: number;
    radius: number;
    depth: number;
    rimHeight: number;
    stackBoost: number;
  }
  const activeStamps: ActiveStamp[] = Array.from({ length: MAX_ACTIVE_STAMPS }, () => ({
    active: false,
    kind: 0,
    elapsed: 0,
    duration: 0.17,
    x: 0,
    z: 0,
    heading: 0,
    seed: 0,
    isLeft: false,
    intensity: 0,
    radius: 0,
    depth: 0,
    rimHeight: 0,
    stackBoost: 0,
  }));

  function markChunkActiveAndDirty(cx: number, cy: number, wakeFrames = 26): void {
    const idx = (cy << 5) + cx;
    if (wakeFrames > chunkAwake[idx]) chunkAwake[idx] = wakeFrames;
    if (idx === lastMarkedChunk) return;
    lastMarkedChunk = idx;
    chunkDirty[idx] = 1;
    anyDirty = true;
    if (!inActiveList[idx]) {
      inActiveList[idx] = 1;
      chunkActive[idx] = 1;
      activeIndices.push(idx);
      maskDirty = true;
    }
  }

  function rebuildMask(): void {
    maskData.fill(0);
    for (let i = 0; i < activeIndices.length; i++) {
      const idx = activeIndices[i];
      const cy = idx >> 5;
      const cx = idx & 31;
      // Dilate by +/-1 chunk (0.5m) so POM rays and dusk shadows never clip at chunk borders
      for (let dy = -1; dy <= 1; dy++) {
        const ny = wrapChunk(cy + dy);
        const row = ny * TRACK_CHUNK_GRID;
        for (let dx = -1; dx <= 1; dx++) {
          maskData[row + wrapChunk(cx + dx)] = 255;
        }
      }
    }
    maskTexture.needsUpdate = true;
    maskDirty = false;
  }

  function clearAll(): void {
    u32.fill(NEUTRAL_U32);
    chunkActive.fill(0);
    chunkDirty.fill(0);
    chunkAwake.fill(0);
    inActiveList.fill(0);
    activeIndices.length = 0;
    for (let i = 0; i < MAX_ACTIVE_STAMPS; i++) {
      activeStamps[i].active = false;
    }
    maskData.fill(0);
    anyDirty = false;
    maskDirty = false;
    lastMarkedChunk = -1;
    fullUploadPending = true;
    texture.clearUpdateRanges();
    texture.needsUpdate = true;
    maskTexture.needsUpdate = true;
  }

  function clearColumn(tx: number): void {
    const cx = tx >> 5;
    for (let cy = 0; cy < TRACK_CHUNK_GRID; cy++) {
      const cIdx = cy * TRACK_CHUNK_GRID + cx;
      if (!chunkActive[cIdx]) continue;
      const yStart = cy * CHUNK_SIZE;
      const yEnd = yStart + CHUNK_SIZE;
      let cleared = false;
      for (let ty = yStart; ty < yEnd; ty++) {
        const i = ty * TRACK_RES + tx;
        if (u32[i] !== NEUTRAL_U32) {
          u32[i] = NEUTRAL_U32;
          cleared = true;
        }
      }
      if (cleared) {
        chunkDirty[cIdx] = 1;
        anyDirty = true;
      }
    }
  }

  function clearRow(ty: number): void {
    const cy = ty >> 5;
    const rowBase = ty * TRACK_RES;
    for (let cx = 0; cx < TRACK_CHUNK_GRID; cx++) {
      const cIdx = cy * TRACK_CHUNK_GRID + cx;
      if (!chunkActive[cIdx]) continue;
      const xStart = cx * CHUNK_SIZE;
      const xEnd = xStart + CHUNK_SIZE;
      let cleared = false;
      for (let tx = xStart; tx < xEnd; tx++) {
        const i = rowBase + tx;
        if (u32[i] !== NEUTRAL_U32) {
          u32[i] = NEUTRAL_U32;
          cleared = true;
        }
      }
      if (cleared) {
        chunkDirty[cIdx] = 1;
        anyDirty = true;
      }
    }
  }

  function clearWrappedEdge(oldX: number, oldZ: number, newX: number, newZ: number): void {
    const half = TRACK_RES >> 1;
    const dx = newX - oldX;
    const dz = newZ - oldZ;

    if (Math.abs(dx) >= TRACK_RES || Math.abs(dz) >= TRACK_RES) {
      clearAll();
      return;
    }

    if (dx !== 0) {
      const startX = dx > 0 ? oldX + half : newX - half;
      const endX = dx > 0 ? newX + half : oldX - half;
      const lo = Math.min(startX, endX);
      const hi = Math.max(startX, endX);
      for (let gx = lo; gx <= hi; gx++) {
        clearColumn(wrapIndex(gx));
      }
    }

    if (dz !== 0) {
      const startZ = dz > 0 ? oldZ + half : newZ - half;
      const endZ = dz > 0 ? newZ + half : oldZ - half;
      const lo = Math.min(startZ, endZ);
      const hi = Math.max(startZ, endZ);
      for (let gz = lo; gz <= hi; gz++) {
        clearRow(wrapIndex(gz));
      }
    }
  }

  function update(
    playerX: number,
    playerZ: number,
    dt: number,
    windDirX = _windUX,
    windDirZ = _windUZ,
    windSpeed = 0.85,
    onAvalancheGrain?: (wx: number, wz: number, dirX: number, dirZ: number, speed: number) => void
  ): void {
    center.set(playerX, playerZ);
    const ix = Math.round(playerX * TEXELS_PER_METER);
    const iz = Math.round(playerZ * TEXELS_PER_METER);
    if (!centerInit) {
      lastCenterIX = ix;
      lastCenterIZ = iz;
      centerInit = true;
    } else if (ix !== lastCenterIX || iz !== lastCenterIZ) {
      clearWrappedEdge(lastCenterIX, lastCenterIZ, ix, iz);
      lastCenterIX = ix;
      lastCenterIZ = iz;
    }

    // Advance active progressive press-in stamps (monotonic envelope prevents over-deepening)
    for (let i = 0; i < MAX_ACTIVE_STAMPS; i++) {
      const s = activeStamps[i];
      if (!s.active) continue;
      s.elapsed += dt;
      const p = s.elapsed >= s.duration ? 1.0 : s.elapsed / s.duration;
      if (s.kind === 0) {
        applyFootstepStamp(s.x, s.z, s.heading, s.isLeft, s.intensity, s.seed, p, true, s.stackBoost);
      } else {
        applyCraterStamp(s.x, s.z, s.heading, s.radius, s.depth, s.rimHeight, s.seed, p, true, s.stackBoost);
      }
      if (p >= 1.0) {
        s.active = false;
      }
    }

    // Real-time mass-conserving, isotropic double-buffered 8-neighbor angle-of-repose sand physics (~30 Hz)
    // - Uses per-chunk 34x34 delta buffers (Jacobi update) so sand relaxes smoothly in ALL directions
    //   with zero directional ridges, zero diagonal stripes, and zero sharp spikes inside cavities.
    // - Couples displaced berm mass with the REAL underlying dune slope gradient from terrain height
    //   so piles slump symmetrically on flat sand and cascade physically downhill on steep slip faces.
    const texelM = TRACK_WORLD_SPAN / TRACK_RES;
    const bytePerM = 127.0 / TRACK_RELIEF_METERS;
    const REPOSE_CARD = 6.2; // lively visible dry-sand angle of repose slumping
    const REPOSE_DIAG = 8.8; // REPOSE_CARD * sqrt(2)

    physicsAccum += dt;
    if (physicsAccum >= 0.024 && activeIndices.length > 0) {
      physicsAccum = 0;
      physicsTick = (physicsTick + 1) | 0;
      const curCenterFX = fract(playerX / TRACK_WORLD_SPAN) * TRACK_RES;
      const curCenterFZ = fract(playerZ / TRACK_WORLD_SPAN) * TRACK_RES;
      const maxChecks = Math.min(activeIndices.length, 48);
      let processedAwake = 0;
      let emittedGrains = 0;

      for (let step = 0; step < maxChecks && processedAwake < 14; step++) {
        if (activeIndices.length === 0) break;
        if (physicsCursor >= activeIndices.length) physicsCursor = 0;
        const cIdx = activeIndices[physicsCursor++];
        const awakeLeft = chunkAwake[cIdx];
        if (awakeLeft === 0) continue;
        processedAwake++;

        const cy = cIdx >> 5;
        const cx = cIdx & 31;
        const y0 = cy * CHUNK_SIZE;
        const x0 = cx * CHUNK_SIZE;

        // Sample true physical dune slope across this 0.5m x 0.5m chunk
        let relCX = x0 + 16 - curCenterFX;
        let relCZ = y0 + 16 - curCenterFZ;
        if (relCX > TRACK_RES * 0.5) relCX -= TRACK_RES;
        else if (relCX < -TRACK_RES * 0.5) relCX += TRACK_RES;
        if (relCZ > TRACK_RES * 0.5) relCZ -= TRACK_RES;
        else if (relCZ < -TRACK_RES * 0.5) relCZ += TRACK_RES;
        const chunkWX = playerX + relCX * texelM;
        const chunkWZ = playerZ + relCZ * texelM;
        const hXp = sampleRenderedTerrainHeight(chunkWX + 0.25, chunkWZ);
        const hXm = sampleRenderedTerrainHeight(chunkWX - 0.25, chunkWZ);
        const hZp = sampleRenderedTerrainHeight(chunkWX, chunkWZ + 0.25);
        const hZm = sampleRenderedTerrainHeight(chunkWX, chunkWZ - 0.25);
        const dHdx = (hXp - hXm) * 2.0;
        const dHdz = (hZp - hZm) * 2.0;
        // Slope bias in height-bytes per texel (stronger response so dune-face sand visibly slides downhill)
        const biasX = Math.max(-9.5, Math.min(9.5, dHdx * texelM * bytePerM * 1.35));
        const biasZ = Math.max(-9.5, Math.min(9.5, dHdz * texelM * bytePerM * 1.35));

        deltaH.fill(0);
        carryG.fill(0);
        carryA.fill(0);
        let movedInChunk = false;

        // Pass 1: Accumulate symmetric mass-conserving outflows from every unstable texel into halo buffer
        for (let ly = 0; ly < CHUNK_SIZE; ly++) {
          const ty = y0 + ly;
          const row = ty * TRACK_RES;
          const hRow = (ly + 1) * HALO;
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            const tx = x0 + lx;
            const i = row + tx;
            if (u32[i] === NEUTRAL_U32) continue;

            const p = i * 4;
            const h = data[p];
            if (h <= 2) continue;

            let e0 = 0, e1 = 0, e2 = 0, e3 = 0, e4 = 0, e5 = 0, e6 = 0, e7 = 0;
            let excessSum = 0;
            let maxExcess = 0;

            const canShedFlat = h > NEUTRAL_H;
            const nxP = (tx + 1) & TRACK_MASK;
            const nxM = (tx - 1) & TRACK_MASK;
            const nyP = (ty + 1) & TRACK_MASK;
            const nyM = (ty - 1) & TRACK_MASK;
            const rowP = nyP * TRACK_RES;
            const rowM = nyM * TRACK_RES;

            // 8 isotropic neighbors (cardinals weighted 1.0, diagonals weighted 0.707)
            let nH = data[(row + nxP) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = h - nH - biasX - REPOSE_CARD;
              if (ex > 0) { e0 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }
            nH = data[(row + nxM) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = h - nH + biasX - REPOSE_CARD;
              if (ex > 0) { e1 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }
            nH = data[(rowP + tx) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = h - nH - biasZ - REPOSE_CARD;
              if (ex > 0) { e2 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }
            nH = data[(rowM + tx) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = h - nH + biasZ - REPOSE_CARD;
              if (ex > 0) { e3 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }

            // Diagonals
            nH = data[(rowP + nxP) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = (h - nH - (biasX + biasZ) - REPOSE_DIAG) * 0.707;
              if (ex > 0) { e4 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }
            nH = data[(rowP + nxM) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = (h - nH - (-biasX + biasZ) - REPOSE_DIAG) * 0.707;
              if (ex > 0) { e5 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }
            nH = data[(rowM + nxP) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = (h - nH - (biasX - biasZ) - REPOSE_DIAG) * 0.707;
              if (ex > 0) { e6 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }
            nH = data[(rowM + nxM) * 4];
            if (canShedFlat || nH < NEUTRAL_H) {
              const ex = (h - nH - (-biasX - biasZ) - REPOSE_DIAG) * 0.707;
              if (ex > 0) { e7 = ex; excessSum += ex; if (ex > maxExcess) maxExcess = ex; }
            }

            if (excessSum <= 0.6) continue;

            // Smooth Jacobi outflow cap: lively cascading flow while staying completely spike-free
            const totalOutTarget = Math.min(maxExcess * 0.42, h - 2, 5.5);
            const scale = totalOutTarget / excessSum;
            const d0 = (e0 * scale) | 0;
            const d1 = (e1 * scale) | 0;
            const d2 = (e2 * scale) | 0;
            const d3 = (e3 * scale) | 0;
            const d4 = (e4 * scale) | 0;
            const d5 = (e5 * scale) | 0;
            const d6 = (e6 * scale) | 0;
            const d7 = (e7 * scale) | 0;
            let sent = d0 + d1 + d2 + d3 + d4 + d5 + d6 + d7;

            // When excess is fractional (0.6..~2.5), keep gentle stochastic-free creeping relaxation
            // into the single steepest neighbor so fine slopes settle smoothly down to angle of repose.
            const hc = hRow + (lx + 1);
            if (sent === 0 && maxExcess >= 1.6) {
              let bestSlot = -1;
              let bestE = 0;
              if (e0 > bestE) { bestE = e0; bestSlot = 0; }
              if (e1 > bestE) { bestE = e1; bestSlot = 1; }
              if (e2 > bestE) { bestE = e2; bestSlot = 2; }
              if (e3 > bestE) { bestE = e3; bestSlot = 3; }
              if (e4 > bestE) { bestE = e4; bestSlot = 4; }
              if (e5 > bestE) { bestE = e5; bestSlot = 5; }
              if (e6 > bestE) { bestE = e6; bestSlot = 6; }
              if (e7 > bestE) { bestE = e7; bestSlot = 7; }
              if (bestSlot >= 0) {
                const off =
                  bestSlot === 0 ? 1 :
                  bestSlot === 1 ? -1 :
                  bestSlot === 2 ? HALO :
                  bestSlot === 3 ? -HALO :
                  bestSlot === 4 ? HALO + 1 :
                  bestSlot === 5 ? HALO - 1 :
                  bestSlot === 6 ? -HALO + 1 : -HALO - 1;
                deltaH[hc] -= 1;
                deltaH[hc + off] += 1;
                const sG = (data[p + 1] * 0.82) | 0;
                const sA = (data[p + 3] * 0.42) | 0;
                if (sG > carryG[hc + off]) carryG[hc + off] = sG;
                if (sA > carryA[hc + off]) carryA[hc + off] = sA;
                movedInChunk = true;
              }
              continue;
            }

            if (sent <= 0) continue;
            if (onAvalancheGrain && emittedGrains < 8 && maxExcess > 5.0 && ((lx + ly + physicsTick) & 7) === 0) {
              const sLen = Math.hypot(biasX, biasZ);
              const dX = sLen > 0.15 ? -biasX / sLen : windDirX;
              const dZ = sLen > 0.15 ? -biasZ / sLen : windDirZ;
              let rx = tx - curCenterFX;
              let rz = ty - curCenterFZ;
              if (rx > TRACK_RES * 0.5) rx -= TRACK_RES;
              else if (rx < -TRACK_RES * 0.5) rx += TRACK_RES;
              if (rz > TRACK_RES * 0.5) rz -= TRACK_RES;
              else if (rz < -TRACK_RES * 0.5) rz += TRACK_RES;
              onAvalancheGrain(playerX + rx * texelM, playerZ + rz * texelM, dX, dZ, 0.85 + Math.min(1.6, maxExcess * 0.06));
              emittedGrains++;
            }
            const sG = (data[p + 1] * 0.82) | 0;
            const sA = (data[p + 3] * 0.42) | 0;

            deltaH[hc] -= sent;
            if (d0 > 0) { const t = hc + 1; deltaH[t] += d0; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            if (d1 > 0) { const t = hc - 1; deltaH[t] += d1; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            if (d2 > 0) { const t = hc + HALO; deltaH[t] += d2; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            if (d3 > 0) { const t = hc - HALO; deltaH[t] += d3; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            if (d4 > 0) { const t = hc + HALO + 1; deltaH[t] += d4; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            if (d5 > 0) { const t = hc + HALO - 1; deltaH[t] += d5; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            if (d6 > 0) { const t = hc - HALO + 1; deltaH[t] += d6; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            if (d7 > 0) { const t = hc - HALO - 1; deltaH[t] += d7; if (sG > carryG[t]) carryG[t] = sG; if (sA > carryA[t]) carryA[t] = sA; }
            movedInChunk = true;
          }
        }

        // Pass 2: Commit accumulated mass-conserving deltas atomically across chunk + 1-texel border
        if (movedInChunk) {
          for (let hy = 0; hy < HALO; hy++) {
            const hRow = hy * HALO;
            const ty = wrapIndex(y0 + hy - 1);
            const row = ty * TRACK_RES;
            for (let hx = 0; hx < HALO; hx++) {
              const hc = hRow + hx;
              const dh = deltaH[hc];
              if (dh === 0) continue;
              const tx = wrapIndex(x0 + hx - 1);
              const p = (row + tx) * 4;
              const nextH = clampByte(data[p] + dh);
              if (nextH !== data[p]) {
                data[p] = nextH;
                const cg = carryG[hc];
                if (cg > data[p + 1]) data[p + 1] = cg;
                const ca = carryA[hc];
                if (dh > 0) {
                  if (ca > data[p + 3]) data[p + 3] = ca;
                } else if (data[p + 3] > 2) {
                  // Flowing crests gently soften rather than sharpening into spikes
                  data[p + 3] = data[p + 3] - 2;
                }
                if (hx === 0 || hx === HALO - 1 || hy === 0 || hy === HALO - 1) {
                  lastMarkedChunk = -1;
                  markChunkActiveAndDirty(tx >> 5, ty >> 5, 28);
                }
              }
            }
          }
          chunkDirty[cIdx] = 1;
          anyDirty = true;
          chunkAwake[cIdx] = Math.min(48, Math.max(awakeLeft, 18));
        } else {
          chunkAwake[cIdx] = awakeLeft - 1;
        }
      }
    }

    // Live wind-driven directional sand transport & natural footprint burial:
    // Calm lulls let footprints linger; dusk gusts carry sand off windward berms & drift cavities shut
    // from the upwind lip inward so prints gradually fill rather than vanishing uniformly.
    const safeWind = windSpeed < 0.2 ? 0.2 : windSpeed > 3.2 ? 3.2 : windSpeed;
    const erodeInterval = 0.16 / Math.max(0.6, safeWind);
    erodeAccum += dt;
    if (erodeAccum >= erodeInterval && activeIndices.length > 0) {
      erodeAccum = 0;
      erodeTick = (erodeTick + 1) | 0;

      // Normalize live wind direction for stochastic upwind/downwind texel stepping
      const wLen = Math.hypot(windDirX, windDirZ);
      const ux = wLen > 0.001 ? windDirX / wLen : _windUX;
      const uz = wLen > 0.001 ? windDirZ / wLen : _windUZ;
      const absX = Math.abs(ux);
      const absZ = Math.abs(uz);
      const sgnX = ux >= 0 ? 1 : -1;
      const sgnZ = uz >= 0 ? 1 : -1;
      const xProb = Math.floor((absX / Math.max(0.001, absX + absZ)) * 256);

      // Gust-scaled transport chance so individual grains visibly creep across footprints
      const transportChance = Math.min(220, Math.round(95 + safeWind * 42));
      const chunksToProcess = Math.min(activeIndices.length, 16);

      for (let n = 0; n < chunksToProcess; n++) {
        if (activeIndices.length === 0) break;
        if (erodeCursor >= activeIndices.length) erodeCursor = 0;
        const idx = activeIndices[erodeCursor];
        const cy = idx >> 5;
        const cx = idx & 31;
        const y0 = cy * CHUNK_SIZE;
        const x0 = cx * CHUNK_SIZE;

        let stillHasData = false;
        let chunkChanged = false;

        for (let ly = 0; ly < CHUNK_SIZE; ly++) {
          const ty = y0 + ly;
          const row = ty * TRACK_RES;
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            const tx = x0 + lx;
            const i = row + tx;
            if (u32[i] === NEUTRAL_U32) continue;

            // Cheap deterministic per-texel/per-tick hash for non-uniform organic sand creep
            const hash = ((Math.imul(tx, 374761393) ^ Math.imul(ty, 668265263) ^ Math.imul(erodeTick, 1274126177)) >>> 0);
            if (((hash >> 8) & 255) < transportChance) {
              const stepAlongX = (hash & 255) < xProb;
              const offX = stepAlongX ? sgnX : 0;
              const offZ = stepAlongX ? 0 : sgnZ;

              const p = i * 4;
              let h = data[p];
              let g = data[p + 1];
              let b = data[p + 2];
              let a = data[p + 3];

              const upTX = (tx - offX) & TRACK_MASK;
              const upTY = (ty - offZ) & TRACK_MASK;
              const upIdx = (upTY * TRACK_RES + upTX) * 4;
              const upH = data[upIdx];
              const upG = data[upIdx + 1];

              if (h > NEUTRAL_H) {
                // Exposed raised rims erode fastest on their windward slope and shed grains downwind
                const exposed = upH < h - 3;
                const drop = exposed ? (safeWind > 1.4 ? 3 : 2) : 1;
                const actualDrop = Math.min(drop, h - NEUTRAL_H);
                h -= actualDrop;
                chunkChanged = true;

                // Slump eroded rim sand into the immediate downwind texel
                if (actualDrop > 0 && ((hash >> 16) & 1) === 0) {
                  const dnTX = (tx + offX) & TRACK_MASK;
                  const dnTY = (ty + offZ) & TRACK_MASK;
                  const dnI = dnTY * TRACK_RES + dnTX;
                  const dnP = dnI * 4;
                  const dnH = data[dnP];
                  if (dnH < NEUTRAL_H) {
                    data[dnP] = Math.min(NEUTRAL_H, dnH + 1);
                    if (dnH + 1 !== NEUTRAL_H || data[dnP + 1] !== 0 || data[dnP + 2] !== 0 || data[dnP + 3] !== 0) {
                      markChunkActiveAndDirty(dnTX >> 5, dnTY >> 5);
                    }
                  }
                }
              } else if (h < NEUTRAL_H) {
                // Sheltered footprint beds fill inward from the higher upwind lip!
                if (upH > h + 3) {
                  const fill = upH > h + 16 && safeWind > 1.2 ? 2 : 1;
                  h = Math.min(NEUTRAL_H, h + fill);
                  chunkChanged = true;
                } else if (((hash >> 17) & 7) === 0) {
                  // Gentle ambient fine-dust settling even inside sheltered lows
                  h = Math.min(NEUTRAL_H, h + 1);
                  chunkChanged = true;
                }
              }

              // Wind-ripples gradually reclaim the smoothed track bed from the upwind edge inward
              if (g > 0) {
                const upwindClear = upG < g;
                const gDrop = upwindClear ? 2 : (((hash >> 19) & 1) === 0 ? 1 : 0);
                if (gDrop > 0) {
                  g = g > gDrop ? g - gDrop : 0;
                  chunkChanged = true;
                }
              }
              if (b > 0) {
                const bDrop = upH > h ? 2 : 1;
                b = b > bDrop ? b - bDrop : 0;
                chunkChanged = true;
              }
              if (a > 0) {
                // Crisp sheared edges soften first as loose windblown grains roll over the crest
                const aDrop = safeWind > 1.4 ? 4 : 3;
                a = a > aDrop ? a - aDrop : 0;
                chunkChanged = true;
              }

              data[p] = h;
              data[p + 1] = g;
              data[p + 2] = b;
              data[p + 3] = a;
            }

            if (u32[i] !== NEUTRAL_U32) {
              stillHasData = true;
            }
          }
        }

        if (chunkChanged) {
          chunkDirty[idx] = 1;
          anyDirty = true;
        }

        if (!stillHasData) {
          // Swap-remove from active list -> 0 CPU work & 0 GPU uploads once fully buried
          chunkActive[idx] = 0;
          inActiveList[idx] = 0;
          const last = activeIndices.pop()!;
          if (erodeCursor < activeIndices.length) {
            activeIndices[erodeCursor] = last;
          }
          maskDirty = true;
        } else {
          erodeCursor++;
        }
      }
    }
  }

  function flush(renderer?: THREE.WebGLRenderer): void {
    if (maskDirty) {
      rebuildMask();
    }

    if (fullUploadPending) {
      texture.clearUpdateRanges();
      texture.needsUpdate = true;
      fullUploadPending = false;
      anyDirty = false;
      chunkDirty.fill(0);
      return;
    }

    if (!anyDirty) return;

    let dirtyChunks = 0;
    for (let i = 0; i < CHUNK_COUNT; i++) {
      dirtyChunks += chunkDirty[i];
    }

    // Fall back to a single full upload if >25% of chunks are dirty
    if (dirtyChunks > CHUNK_COUNT >> 2) {
      texture.clearUpdateRanges();
      texture.needsUpdate = true;
      anyDirty = false;
      chunkDirty.fill(0);
      lastMarkedChunk = -1;
      return;
    }

    // Fast path: upload each horizontally coalesced dirty chunk strip as a single 2D
    // WebGL2 texSubImage2D rectangle (32x fewer GL calls, zero updateRange allocs or sorting).
    const texProps = renderer ? (renderer.properties.get(texture) as { __webglTexture?: WebGLTexture }) : null;
    const gl = renderer ? (renderer.getContext() as WebGL2RenderingContext) : null;
    const webglTex = texProps?.__webglTexture;

    if (renderer && gl && webglTex && typeof gl.UNPACK_ROW_LENGTH === 'number') {
      const state = renderer.state as unknown as {
        bindTexture?: (webglType: number, webglTexture: WebGLTexture) => void;
      };
      if (state.bindTexture) {
        state.bindTexture(gl.TEXTURE_2D, webglTex);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, webglTex);
      }
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, TRACK_RES);

      for (let cy = 0; cy < TRACK_CHUNK_GRID; cy++) {
        const rowOffset = cy * TRACK_CHUNK_GRID;
        let cx = 0;
        while (cx < TRACK_CHUNK_GRID) {
          if (!chunkDirty[rowOffset + cx]) {
            cx++;
            continue;
          }
          const startCX = cx;
          while (cx < TRACK_CHUNK_GRID && chunkDirty[rowOffset + cx]) {
            chunkDirty[rowOffset + cx] = 0;
            cx++;
          }
          const px0 = startCX * CHUNK_SIZE;
          const width = (cx - startCX) * CHUNK_SIZE;
          const py0 = cy * CHUNK_SIZE;
          gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, px0);
          gl.pixelStorei(gl.UNPACK_SKIP_ROWS, py0);
          gl.texSubImage2D(gl.TEXTURE_2D, 0, px0, py0, width, CHUNK_SIZE, gl.RGBA, gl.UNSIGNED_BYTE, data);
        }
      }

      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      anyDirty = false;
      lastMarkedChunk = -1;
      return;
    }

    // Fallback path before initial GPU texture allocation
    for (let cy = 0; cy < TRACK_CHUNK_GRID; cy++) {
      const rowOffset = cy * TRACK_CHUNK_GRID;
      let cx = 0;
      while (cx < TRACK_CHUNK_GRID) {
        if (!chunkDirty[rowOffset + cx]) {
          cx++;
          continue;
        }
        const startCX = cx;
        while (cx < TRACK_CHUNK_GRID && chunkDirty[rowOffset + cx]) {
          chunkDirty[rowOffset + cx] = 0;
          cx++;
        }
        const px0 = startCX * CHUNK_SIZE;
        const count = (cx - startCX) * CHUNK_SIZE * 4;
        const py0 = cy * CHUNK_SIZE;
        const py1 = py0 + CHUNK_SIZE;
        for (let y = py0; y < py1; y++) {
          texture.addUpdateRange((y * TRACK_RES + px0) * 4, count);
        }
      }
    }

    texture.needsUpdate = true;
    anyDirty = false;
    lastMarkedChunk = -1;
  }

  /**
   * Volume-aware sand texel blend:
   * - deltaH in [-1, +1]: negative presses cavity deeper or crushes old berm;
   *   positive piles loose pushed-out berm without filling deep inner cavities.
   * - compact in [0, 1]: erases wind ripples smoothly inside both bowl & berm.
   * - ao in [0, 1]: compressed subsurface shadow/darkening weight in deep sole floor.
   * - sharpness in [0, 1]: razor-sharp sheared lip/crest highlight freshness.
   */
  function writeTexel(
    tx: number,
    ty: number,
    deltaH: number,
    compact: number,
    ao: number,
    sharpness: number
  ): void {
    const i = ty * TRACK_RES + tx;
    const prevU32 = u32[i];
    const p = i * 4;
    const curH = (data[p] - NEUTRAL_H) * (1 / 127.0);
    let nextH = curH;

    if (deltaH < 0) {
      // Foot/crater pressing down carves clean flat-ish bed or crushes prior berm firmly
      if (curH > 0) {
        nextH = Math.min(curH * 0.25 + deltaH, deltaH);
      } else {
        nextH = Math.min(curH, deltaH) * 0.8 + (curH + deltaH * 0.35) * 0.2;
      }
    } else if (deltaH > 0) {
      // Real sand stacking: newly pushed sand piles genuinely higher atop existing berms!
      if (curH < -0.18) {
        nextH = curH + deltaH * 0.28;
      } else if (curH > 0) {
        nextH = curH + deltaH * 0.68;
      } else {
        nextH = Math.max(curH, deltaH * 0.94);
      }
    }

    const clampedH = nextH < -1 ? -1 : nextH > 1 ? 1 : nextH;
    data[p] = clampByte(Math.round(NEUTRAL_H + clampedH * 127));

    const nextG = clampByte(Math.round(compact * 255));
    if (nextG > data[p + 1]) data[p + 1] = nextG;

    const nextB = clampByte(Math.round(ao * 255));
    if (nextB > data[p + 2]) data[p + 2] = nextB;

    const nextA = clampByte(Math.round(sharpness * 255));
    if (nextA > data[p + 3]) data[p + 3] = nextA;

    // Only activate/dirty chunk if this texel actually changed (keeps uTrackMask tight on GPU!)
    if (u32[i] !== prevU32) {
      markChunkActiveAndDirty(tx >> 5, ty >> 5);
    }
  }

  /**
   * Monotonic envelope sand texel blend for multi-frame progressive press-in stamps:
   * guarantees repeated frames deepen smoothly toward the target profile without ever
   * compounding past the intended depth or berm height.
   */
  function writeTexelIncremental(
    tx: number,
    ty: number,
    deltaH: number,
    compact: number,
    ao: number,
    sharpness: number
  ): void {
    const i = ty * TRACK_RES + tx;
    const prevU32 = u32[i];
    const p = i * 4;
    const curH = (data[p] - NEUTRAL_H) * (1 / 127.0);
    let nextH = curH;

    if (deltaH < 0) {
      if (curH > 0) {
        // Smoothly press prior berm down toward cavity depth without popping across zero
        nextH = curH > deltaH ? Math.max(deltaH, curH - (curH - deltaH) * 0.45) : curH;
      } else {
        nextH = deltaH < curH ? deltaH : curH;
      }
    } else if (deltaH > 0) {
      if (curH < -0.16) {
        nextH = curH;
      } else {
        nextH = deltaH > curH ? deltaH : curH;
      }
    }

    const clampedH = nextH < -1 ? -1 : nextH > 1 ? 1 : nextH;
    data[p] = clampByte(Math.round(NEUTRAL_H + clampedH * 127));

    const nextG = clampByte(Math.round(compact * 255));
    if (nextG > data[p + 1]) data[p + 1] = nextG;

    const nextB = clampByte(Math.round(ao * 255));
    if (nextB > data[p + 2]) data[p + 2] = nextB;

    const nextA = clampByte(Math.round(sharpness * 255));
    if (nextA > data[p + 3]) data[p + 3] = nextA;

    if (u32[i] !== prevU32) {
      markChunkActiveAndDirty(tx >> 5, ty >> 5);
    }
  }

  /**
   * Sculpted sand footprint kernel supporting both immediate (frame 0 / reset) and
   * smooth progressive heel-to-toe press-in animation with organic sole-shaped berm stacking.
   */
  function applyFootstepStamp(
    x: number,
    z: number,
    heading: number,
    isLeft: boolean,
    intensity: number,
    seed: number,
    progress: number,
    incremental: boolean,
    stackBoost = 0
  ): void {
    const biasSign = isLeft ? -1 : 1; // -1 = left foot (outer is -lx), +1 = right foot (outer is +lx)

    // Subtle natural outward toe-out angle (5.5 deg)
    const footYaw = heading + biasSign * -0.095;
    const cosH = Math.cos(footYaw);
    const sinH = Math.sin(footYaw);
    // Forward is (-sinH, -cosH); right is (cosH, -sinH)
    const fwdX = -sinH;
    const fwdZ = -cosH;
    const rightX = cosH;
    const rightZ = -sinH;

    // Footprint scale (~0.20m wide x 0.36m long sole, plus 0.24m asymmetric pushed berm apron)
    const sizeBoost = 0.94 + intensity * 0.14;
    const soleScale = sizeBoost;
    const outerRadius = 0.44 * sizeBoost;
    const outerRadiusSq = outerRadius * outerRadius;
    const pixSpan = Math.ceil(outerRadius * TEXELS_PER_METER);

    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    const depthScale = 0.60 + intensity * 0.26;
    // Stepping near existing pushed sand organically stacks a thicker sole-shaped berm (never a detached circle!)
    const bermHeightBase = (0.24 + intensity * 0.16) * (1.0 + Math.min(0.78, stackBoost));
    const invTexelsPerMeter = 1 / TEXELS_PER_METER;

    // Precompute local sole centers & hoisted Gaussian/capsule constants
    const heelX = 0.008 * biasSign * soleScale;
    const heelZ = -0.102 * soleScale;
    const heelR = 0.068 * soleScale;

    const ballX = -0.004 * biasSign * soleScale;
    const ballZ = 0.056 * soleScale;
    const ballR = 0.088 * soleScale;

    const toeX = -0.012 * biasSign * soleScale;
    const toeZ = 0.128 * soleScale;
    const toeR = 0.066 * soleScale;

    const midABX = ballX * 0.5 + heelX * 0.5;
    const midABZ = (heelZ + ballZ) * 0.5;
    const ballSegAZ = ballZ - 0.01 * soleScale;

    const k = 0.036 * soleScale;
    const invK = 1 / k;
    const kQuarter = k * 0.25;
    const apronW = 0.175 * soleScale;
    const invApronW = 1 / apronW;
    const invInWall = 1 / (0.056 * soleScale);
    const archCenterZ = -0.018 * soleScale;
    const invArchSigmaSq = 1 / ((0.062 * soleScale) * (0.062 * soleScale));
    const archAmp = 0.022 * soleScale;
    const invHeelSigmaSq = 1 / ((0.068 * soleScale) * (0.068 * soleScale));
    const ballPocketZ = ballZ + 0.025 * soleScale;
    const invBallSigmaSq = 1 / ((0.058 * soleScale) * (0.058 * soleScale));
    const invCrestSigmaSq = 1 / (0.22 * 0.22);
    const sharpInnerScale = 0.16 + intensity * 0.14;
    const sharpCrestScale = 0.42 + intensity * 0.24;

    // Heel-to-toe roll envelope for smooth press-in
    const heelAmt = progress >= 1 ? 1 : smoothstep(0.0, 0.58, progress);
    const ballAmt = progress >= 1 ? 1 : smoothstep(0.22, 0.92, progress);
    const bermRoll = progress >= 1 ? 1 : smoothstep(0.18, 1.0, progress);
    const rollZ0 = -0.14 * soleScale;
    const rollZ1 = 0.10 * soleScale;

    const writer = incremental ? writeTexelIncremental : writeTexel;
    lastMarkedChunk = -1;

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      const ty = wrapIndex(cz + dz);
      const wz = ((cz + dz + 0.5) - centerFZ) * invTexelsPerMeter;
      const wzSq = wz * wz;
      const worldZ = z + wz;
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        const wx = ((cx + dx + 0.5) - centerFX) * invTexelsPerMeter;

        // Fast circular reject
        const r2 = wx * wx + wzSq;
        if (r2 > outerRadiusSq) continue;

        const lx = wx * rightX + wz * rightZ;
        const lz = wx * fwdX + wz * fwdZ;

        // Slight inward medial arch carve on the inner side of the sole
        const dArchZ = lz - archCenterZ;
        const archZone = Math.exp(-(dArchZ * dArchZ) * invArchSigmaSq);
        const innerSide = lx * biasSign < 0 ? 1.0 : 0.18;
        const archCarve = archZone * innerSide * archAmp;

        // Smooth union of heel + ball + toe capsules = realistic human boot/sandal sole silhouette
        const dHeel = sdSegment(lx, lz, heelX, heelZ, midABX, midABZ) - heelR;
        const dBall = sdSegment(lx, lz, ballX, ballSegAZ, toeX, toeZ) - (ballR * (1 - 0.18 * smoothstep(ballZ, toeZ, lz)));
        const dTx = lx - toeX;
        const dTz = lz - toeZ;
        const dToe = Math.sqrt(dTx * dTx + dTz * dTz) - toeR;

        const d1 = dHeel - dBall;
        const h1 = Math.max(k - (d1 < 0 ? -d1 : d1), 0.0) * invK;
        let sd = (dHeel < dBall ? dHeel : dBall) - h1 * h1 * kQuarter;
        const d2 = sd - dToe;
        const h2 = Math.max(k - (d2 < 0 ? -d2 : d2), 0.0) * invK;
        sd = (sd < dToe ? sd : dToe) - h2 * h2 * kQuarter;
        sd += archCarve;

        // Quick conservative reject before calling sin/cos rimNoise
        if (sd > apronW + 0.012) continue;

        // Gentle organic loose-sand scallop jitter along the berm rim
        const worldX = x + wx;
        const edgeJitter = rimNoise(worldX, worldZ, seed) * 0.009;
        const s = sd + edgeJitter;

        if (s > apronW) continue;

        let deltaH = 0;
        let compact = 0;
        let ao = 0;
        let sharpness = 0;

        if (s < 0) {
          const localPress =
            progress >= 1
              ? 1
              : heelAmt + (ballAmt - heelAmt) * smoothstep(rollZ0, rollZ1, lz);
          if (localPress <= 0.001) continue;

          // Smooth concave pressed sole bed (softened wall slope eliminates neon inner-bowl spikes)
          const inDist = -s * invInWall < 1 ? -s * invInWall : 1;
          const wall = Math.pow(smoothstep(0.0, 1.0, inDist), 1.08);
          const dHz = lz - heelZ;
          const dBz = lz - ballPocketZ;
          const heelPocket = Math.exp(-(dHz * dHz) * invHeelSigmaSq) * 0.18;
          const ballPocket = Math.exp(-(dBz * dBz) * invBallSigmaSq) * 0.14;
          const archFloorLift = archZone * 0.08;
          const soleMicro = 0.98 + 0.02 * rimNoise(x + wx * 1.9, z + wz * 1.9, seed + 5.1);

          deltaH = -wall * (0.76 + heelPocket + ballPocket - archFloorLift) * depthScale * soleMicro * localPress;
          compact = Math.min(1, (0.72 + wall * 0.30) * localPress);
          ao = Math.min(1, (0.60 + heelPocket * 0.75 + ballPocket * 0.55) * wall * depthScale * 1.05 * localPress);
          sharpness =
            smoothstep(0.0, 0.40, inDist) *
            Math.max(0, 1.0 - inDist * 2.1) *
            sharpInnerScale *
            localPress;
        } else {
          if (bermRoll <= 0.001) continue;

          // Asymmetric raised sand berm pushed outward & backward by stride shear
          const u = s * invApronW; // 0 at lip, 1 at outer flat desert
          const rise = smoothstep(0.0, 0.34, u);
          const fall = Math.pow(1.0 - smoothstep(0.24, 1.0, u), 1.45);
          const profile = rise * fall * 1.24;

          const backPush = 0.70 + 0.62 * smoothstep(0.05, -0.14, lz);
          const toePush = 0.20 * smoothstep(0.06, 0.18, lz);
          const lDist = Math.sqrt(lx * lx + lz * lz);
          const sidePush = 0.86 + 0.34 * Math.max(0, (lx * biasSign) / (lDist > 0.04 ? lDist : 0.04));
          const bermJitter = 0.89 + 0.22 * rimNoise(x + wx * 1.4, z + wz * 1.4, seed + 11.7);

          deltaH = profile * bermHeightBase * (backPush + toePush) * sidePush * bermJitter * bermRoll;
          compact = Math.min(1, (1.0 - u) * 0.92 * bermRoll);
          ao = Math.max(0, (1.0 - u * 3.8) * 0.16 * bermRoll);
          const du = u - 0.30;
          const crestBand = Math.exp(-(du * du) * invCrestSigmaSq);
          sharpness =
            smoothstep(0.0, 0.22, u) *
            crestBand *
            sharpCrestScale *
            Math.min(1, backPush + toePush * 0.5) *
            bermRoll;
        }

        writer(wrapIndex(cx + dx), ty, deltaH, compact, ao, sharpness);
      }
    }
  }

  /** Sample average existing raised berm under a stamp footprint so overlapping steps stack organically. */
  function sampleExistingBerm(x: number, z: number, radius: number): number {
    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);
    const rPx = Math.max(4, Math.round(radius * TEXELS_PER_METER * 0.85));
    let sumPos = 0;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) * 0.25;
      const sx = wrapIndex(cx + Math.round(Math.cos(a) * rPx));
      const sy = wrapIndex(cz + Math.round(Math.sin(a) * rPx));
      const h = (data[(sy * TRACK_RES + sx) * 4] - NEUTRAL_H) * (1 / 127.0);
      if (h > 0.02) sumPos += h;
    }
    return Math.min(0.62, (sumPos / 8) * 1.45);
  }

  function allocateStampSlot(): ActiveStamp {
    let oldestIdx = 0;
    let maxElapsed = -1;
    for (let i = 0; i < MAX_ACTIVE_STAMPS; i++) {
      const s = activeStamps[i];
      if (!s.active) return s;
      if (s.elapsed > maxElapsed) {
        maxElapsed = s.elapsed;
        oldestIdx = i;
      }
    }
    // Pool full: settle oldest stamp immediately before reusing its slot
    const evicted = activeStamps[oldestIdx];
    if (evicted.kind === 0) {
      applyFootstepStamp(evicted.x, evicted.z, evicted.heading, evicted.isLeft, evicted.intensity, evicted.seed, 1.0, true, evicted.stackBoost);
    } else {
      applyCraterStamp(evicted.x, evicted.z, evicted.heading, evicted.radius, evicted.depth, evicted.rimHeight, evicted.seed, 1.0, true, evicted.stackBoost);
    }
    return evicted;
  }

  function stampFootstep(
    x: number,
    z: number,
    heading: number,
    isLeft: boolean,
    intensity: number,
    immediate = false
  ): void {
    stampSeed += 1.37;
    const seed = stampSeed;
    const stackBoost = sampleExistingBerm(x, z, 0.22);
    if (immediate) {
      applyFootstepStamp(x, z, heading, isLeft, intensity, seed, 1.0, false, stackBoost);
      return;
    }
    const slot = allocateStampSlot();
    slot.active = true;
    slot.kind = 0;
    slot.elapsed = 0;
    slot.duration = 0.17;
    slot.x = x;
    slot.z = z;
    slot.heading = heading;
    slot.seed = seed;
    slot.isLeft = isLeft;
    slot.intensity = intensity;
    slot.stackBoost = stackBoost;
    // Soft initial heel touch on the exact strike frame
    applyFootstepStamp(x, z, heading, isLeft, intensity, seed, 0.14, true, stackBoost);
  }

  /**
   * Subtle narrow directional scuff (pivots, sprint push-offs, steep slides)
   * — NEVER obliterates individual footprints with a wide ugly center sausage trench!
   */
  function stampDragScuff(x: number, z: number, heading: number, width: number, depth: number): void {
    stampSeed += 0.71;
    const seed = stampSeed;
    const cosH = Math.cos(heading);
    const sinH = Math.sin(heading);
    const rightX = cosH;
    const rightZ = -sinH;
    const fwdX = -sinH;
    const fwdZ = -cosH;

    const halfW = Math.max(0.045, width);
    const halfL = halfW * 1.85;
    const outer = halfL * 1.95;
    const pixSpan = Math.ceil(outer * TEXELS_PER_METER);

    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      const ty = wrapIndex(cz + dz);
      const wz = ((cz + dz + 0.5) - centerFZ) / TEXELS_PER_METER;
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        const wx = ((cx + dx + 0.5) - centerFX) / TEXELS_PER_METER;
        const lx = wx * rightX + wz * rightZ;
        const lz = wx * fwdX + wz * fwdZ;
        const r = Math.hypot(lx / halfW, lz / halfL) + rimNoise(x + wx, z + wz, seed) * 0.08;
        if (r > 1.95) continue;

        let deltaH = 0;
        let compact = 0;
        let ao = 0;
        let sharpness = 0;
        if (r < 1.0) {
          const b = Math.pow(Math.cos(r * Math.PI * 0.5), 0.9);
          deltaH = -b * depth;
          compact = b * 0.78;
          ao = b * depth * 0.75;
          sharpness = Math.max(0, r - 0.55) * 0.85;
        } else {
          const rt = (r - 1.0) / 0.95;
          const rim = Math.sin(rt * Math.PI);
          // Delicate raised flanking ridges either side of the heel scuff
          const sideBias = 0.45 + Math.abs(lx / Math.max(0.02, Math.hypot(lx, lz))) * 0.82;
          deltaH = rim * rim * depth * 0.58 * sideBias;
          compact = rim * 0.65;
          sharpness = Math.exp(-Math.pow((rt - 0.35) / 0.28, 2)) * 0.52;
        }
        writeTexel(wrapIndex(cx + dx), ty, deltaH, compact, ao, sharpness);
      }
    }
  }

  /**
   * Realistic dual-foot landing / takeoff compression crater with organic starburst ejecta berm
   * supporting smooth progressive swell animation.
   */
  function applyCraterStamp(
    x: number,
    z: number,
    heading: number,
    radius: number,
    depth: number,
    rimHeight: number,
    seed: number,
    progress: number,
    incremental: boolean,
    stackBoost = 0
  ): void {
    const cosH = Math.cos(heading);
    const sinH = Math.sin(heading);
    const rightX = cosH;
    const rightZ = -sinH;
    const fwdX = -sinH;
    const fwdZ = -cosH;

    const outer = radius * 2.1;
    const pixSpan = Math.ceil(outer * TEXELS_PER_METER);
    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    const footSep = Math.min(0.165, radius * 0.4);
    const pressAmt = progress >= 1 ? 1 : smoothstep(0.0, 0.72, progress);
    const bermAmt = progress >= 1 ? 1 : smoothstep(0.14, 1.0, progress);
    const writer = incremental ? writeTexelIncremental : writeTexel;
    lastMarkedChunk = -1;

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      const ty = wrapIndex(cz + dz);
      const wz = ((cz + dz + 0.5) - centerFZ) / TEXELS_PER_METER;
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        const wx = ((cx + dx + 0.5) - centerFX) / TEXELS_PER_METER;
        const dSq = wx * wx + wz * wz;
        if (dSq > outer * outer) continue;

        const lx = wx * rightX + wz * rightZ;
        const lz = wx * fwdX + wz * fwdZ;

        // Subtle dual-foot pinch in the center floor so landings read as two feet planting hard
        const dL = Math.hypot((lx + footSep) / 0.82, lz / 1.12);
        const dR = Math.hypot((lx - footSep) / 0.82, lz / 1.12);
        const dualR = Math.min(dL, dR) / (radius * 0.82);
        const baseR = Math.sqrt(dSq) / radius;
        const ang = Math.atan2(wz, wx);

        // Gentle organic radial starburst lobes around the ejecta splash
        const splashNoise =
          Math.sin(ang * 5.0 + seed) * 0.065 +
          Math.sin(ang * 9.0 - seed * 1.7) * 0.04 +
          rimNoise(x + wx, z + wz, seed) * 0.05;

        const r = Math.min(baseR, dualR * 0.72 + baseR * 0.28) + splashNoise * smoothstep(0.45, 1.05, baseR);
        if (r > 1.98) continue;

        let deltaH = 0;
        let compact = 0;
        let ao = 0;
        let sharpness = 0;

        if (r < 1.0) {
          if (pressAmt <= 0.001) continue;
          const wall = Math.pow(smoothstep(0.0, 1.0, 1.0 - r), 0.92);
          const midRidge = Math.exp(-Math.pow(lx / 0.055, 2)) * Math.exp(-Math.pow(lz / (radius * 0.7), 2)) * 0.24;
          deltaH = -(wall * depth - midRidge * depth * 0.65) * pressAmt;
          compact = Math.min(1, (0.68 + wall * 0.34) * pressAmt);
          ao = Math.min(1, wall * depth * 0.98 * (1.0 - midRidge * 0.65) * pressAmt);
          sharpness = smoothstep(0.55, 0.92, r) * (1.0 - smoothstep(0.92, 1.0, r)) * 0.58 * pressAmt;
        } else {
          if (bermAmt <= 0.001) continue;
          const rt = (r - 1.0) / 0.98;
          const rise = smoothstep(0.0, 0.32, rt);
          const fall = Math.pow(1.0 - smoothstep(0.24, 1.0, rt), 1.45);
          const lobeBoost = 0.82 + 0.34 * Math.max(0, Math.sin(ang * 7.0 + seed * 2.1));
          deltaH = rise * fall * 1.26 * rimHeight * (1.0 + Math.min(0.62, stackBoost)) * lobeBoost * bermAmt;
          compact = Math.min(1, (1.0 - rt) * 0.88 * bermAmt);
          ao = Math.max(0, (1.0 - rt * 3.5) * 0.16 * bermAmt);
          sharpness = smoothstep(0.0, 0.22, rt) * Math.exp(-Math.pow((rt - 0.30) / 0.22, 2)) * 0.62 * bermAmt;
        }

        writer(wrapIndex(cx + dx), ty, deltaH, compact, ao, sharpness);
      }
    }
  }

  function stampCrater(
    x: number,
    z: number,
    heading: number,
    radius: number,
    depth: number,
    rimHeight: number,
    immediate = false
  ): void {
    stampSeed += 2.13;
    const seed = stampSeed;
    const stackBoost = sampleExistingBerm(x, z, radius * 1.1);
    if (immediate) {
      applyCraterStamp(x, z, heading, radius, depth, rimHeight, seed, 1.0, false, stackBoost);
      return;
    }
    const slot = allocateStampSlot();
    slot.active = true;
    slot.kind = 1;
    slot.elapsed = 0;
    slot.duration = 0.18;
    slot.x = x;
    slot.z = z;
    slot.heading = heading;
    slot.seed = seed;
    slot.radius = radius;
    slot.depth = depth;
    slot.rimHeight = rimHeight;
    slot.stackBoost = stackBoost;
    applyCraterStamp(x, z, heading, radius, depth, rimHeight, seed, 0.16, true, stackBoost);
  }

  /**
   * Whisper-soft combed cape brush sweep aligned along travel direction.
   */
  function stampCapeBrush(
    x: number,
    z: number,
    moveDirX: number,
    moveDirZ: number,
    strength: number
  ): void {
    const radius = 0.13;
    const pixSpan = Math.ceil(radius * 1.75 * TEXELS_PER_METER);
    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    const mLen = Math.hypot(moveDirX, moveDirZ);
    const fx = mLen > 0.001 ? moveDirX / mLen : _windUX;
    const fz = mLen > 0.001 ? moveDirZ / mLen : _windUZ;
    const rx = -fz;
    const rz = fx;

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      const ty = wrapIndex(cz + dz);
      const wz = ((cz + dz + 0.5) - centerFZ) / TEXELS_PER_METER;
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        const wx = ((cx + dx + 0.5) - centerFX) / TEXELS_PER_METER;
        const lx = wx * rx + wz * rz;
        const lz = wx * fx + wz * fz;
        const r = Math.hypot(lx / radius, lz / (radius * 1.35));
        if (r > 1.6) continue;
        // Delicate brushed sand ridges parallel to drag direction
        const comb = Math.sin(lx * 78.0) * 0.035;
        const w = Math.pow(Math.max(0, 1 - r / 1.6), 1.4);
        const deltaH = (r < 0.95 ? -w * 0.12 + comb * w : w * 0.09) * strength;
        writeTexel(
          wrapIndex(cx + dx),
          ty,
          deltaH,
          w * 0.52 * strength,
          w * 0.14 * strength,
          w * 0.25 * strength
        );
      }
    }
  }

  return {
    texture,
    maskTexture,
    center,
    update,
    flush,
    stampFootstep,
    stampDragScuff,
    stampCrater,
    stampCapeBrush,
    clearAll,
    dispose: () => {
      texture.dispose();
      maskTexture.dispose();
    },
  };
}
