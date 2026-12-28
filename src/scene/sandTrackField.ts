import * as THREE from 'three';

export const TRACK_WORLD_SPAN = 18.0; // 18m x 18m rolling world-space trail window
export const TRACK_RES = 384; // ~4.69 cm per texel with bilinear GPU filtering

const NEUTRAL_H = 128; // 0.0 height displacement
const TEXELS_PER_METER = TRACK_RES / TRACK_WORLD_SPAN;

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function wrapIndex(i: number): number {
  const m = i % TRACK_RES;
  return m < 0 ? m + TRACK_RES : m;
}

function fract(x: number): number {
  return x - Math.floor(x);
}

/**
 * Persistent torus-wrapped GPU sand displacement heightfield.
 *
 * Channels (RGBA, Uint8, LinearFilter, RepeatWrapping):
 * - R: Displaced sand height (128 = flat, < 128 = pressed cavity, > 128 = pushed-out berm rim)
 * - G: Sand disturbance / compaction mask (0 = untouched wind ripples, 255 = smoothed cavity/berm)
 * - B: Cavity occlusion / deep compressed shadow weight
 * - A: 255
 */
export interface SandTrackField {
  texture: THREE.DataTexture;
  center: THREE.Vector2;
  /** Advance window center cleanly (clears wrapped-around old tracks) & gently refill via wind erosion */
  update: (playerX: number, playerZ: number, dt: number) => void;
  /** Stamp an asymmetric bean footstep with pressed heel trough + raised pushed-out sand berm */
  stampFootstep: (x: number, z: number, heading: number, isLeft: boolean, intensity: number) => void;
  /** Stamp a continuous soft sand-plowing drag furrow while walking/sliding */
  stampFurrow: (x: number, z: number, heading: number, width: number, depth: number) => void;
  /** Stamp a dramatic wide radial compression crater + raised donut berm (jump landing / launch) */
  stampCrater: (x: number, z: number, radius: number, depth: number, rimHeight: number) => void;
  /** Stamp a whisper-soft brush mark where the red cloth cape hem skims the sand */
  stampCapeBrush: (x: number, z: number, strength: number) => void;
  clearAll: () => void;
  dispose: () => void;
}

export function createSandTrackField(): SandTrackField {
  const data = new Uint8Array(TRACK_RES * TRACK_RES * 4);
  for (let i = 0; i < TRACK_RES * TRACK_RES; i++) {
    const p = i * 4;
    data[p] = NEUTRAL_H;
    data[p + 1] = 0;
    data[p + 2] = 0;
    data[p + 3] = 255;
  }

  const texture = new THREE.DataTexture(data, TRACK_RES, TRACK_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;

  const center = new THREE.Vector2(0, 0);
  let lastCenterIX = 0;
  let lastCenterIZ = 0;
  let centerInit = false;
  let dirty = false;
  let erodeRow = 0;
  let erodeAccum = 0;

  function clearAll(): void {
    for (let i = 0; i < TRACK_RES * TRACK_RES; i++) {
      const p = i * 4;
      data[p] = NEUTRAL_H;
      data[p + 1] = 0;
      data[p + 2] = 0;
      data[p + 3] = 255;
    }
    dirty = true;
    texture.needsUpdate = true;
  }

  function clearWrappedEdge(oldX: number, oldZ: number, newX: number, newZ: number): void {
    const half = TRACK_RES >> 1;
    const dx = newX - oldX;
    const dz = newZ - oldZ;

    if (Math.abs(dx) >= TRACK_RES || Math.abs(dz) >= TRACK_RES) {
      clearAll();
      return;
    }

    // Clear the thin newly-exposed strip strictly behind the moving wrap boundary
    if (dx !== 0) {
      const startX = dx > 0 ? oldX + half : newX - half;
      const endX = dx > 0 ? newX + half : oldX - half;
      const lo = Math.min(startX, endX);
      const hi = Math.max(startX, endX);
      for (let gx = lo; gx <= hi; gx++) {
        const tx = wrapIndex(gx);
        for (let ty = 0; ty < TRACK_RES; ty++) {
          const p = (ty * TRACK_RES + tx) * 4;
          data[p] = NEUTRAL_H;
          data[p + 1] = 0;
          data[p + 2] = 0;
        }
      }
      dirty = true;
    }

    if (dz !== 0) {
      const startZ = dz > 0 ? oldZ + half : newZ - half;
      const endZ = dz > 0 ? newZ + half : oldZ - half;
      const lo = Math.min(startZ, endZ);
      const hi = Math.max(startZ, endZ);
      for (let gz = lo; gz <= hi; gz++) {
        const ty = wrapIndex(gz);
        const row = ty * TRACK_RES;
        for (let tx = 0; tx < TRACK_RES; tx++) {
          const p = (row + tx) * 4;
          data[p] = NEUTRAL_H;
          data[p + 1] = 0;
          data[p + 2] = 0;
        }
      }
      dirty = true;
    }
  }

  function update(playerX: number, playerZ: number, dt: number): void {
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

    // Gentle wind erosion gradually refills old tracks (rolls across 16 rows/tick so cost is ~0)
    erodeAccum += dt;
    if (erodeAccum >= 0.09) {
      erodeAccum = 0;
      const rowsPerSweep = 16;
      let changed = false;
      for (let r = 0; r < rowsPerSweep; r++) {
        const ty = (erodeRow + r) % TRACK_RES;
        const row = ty * TRACK_RES;
        for (let tx = 0; tx < TRACK_RES; tx++) {
          const p = (row + tx) * 4;
          const h = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          if (h !== NEUTRAL_H) {
            data[p] = h > NEUTRAL_H ? h - 1 : h + 1;
            changed = true;
          }
          if (g > 0) {
            data[p + 1] = g > 2 ? g - 2 : 0;
            changed = true;
          }
          if (b > 0) {
            data[p + 2] = b > 2 ? b - 2 : 0;
            changed = true;
          }
        }
      }
      erodeRow = (erodeRow + rowsPerSweep) % TRACK_RES;
      if (changed) dirty = true;
    }

    if (dirty) {
      texture.needsUpdate = true;
      dirty = false;
    }
  }

  /** Helper: blend displaced sand heightdelta (signed [-1, +1]), compaction [0..1], and AO [0..1] */
  function writeTexel(tx: number, ty: number, deltaH: number, compact: number, ao: number): void {
    const p = (ty * TRACK_RES + tx) * 4;
    // Allow pushing sand further up/down smoothly without abrupt overwrite seams
    const curH = (data[p] - NEUTRAL_H) / 127.0;
    let nextH = curH;
    if (deltaH < 0) {
      // Pressing down deepens cavity or pushes existing raised berm back down
      nextH = Math.min(curH, deltaH) * 0.72 + (curH + deltaH * 0.55) * 0.28;
    } else if (deltaH > 0) {
      // Raised displaced berm builds softly up around cavities without filling deep center wells
      nextH = curH < -0.18 ? curH : Math.max(curH, deltaH * 0.85 + Math.max(0, curH) * 0.35);
    }
    data[p] = clampByte(Math.round(NEUTRAL_H + Math.max(-1, Math.min(1, nextH)) * 127));

    const curG = data[p + 1];
    const nextG = Math.round(compact * 255);
    if (nextG > curG) data[p + 1] = clampByte(nextG);

    const curB = data[p + 2];
    const nextB = Math.round(ao * 255);
    if (nextB > curB) data[p + 2] = clampByte(nextB);
  }

  function stampFootstep(x: number, z: number, heading: number, isLeft: boolean, intensity: number): void {
    const cosH = Math.cos(heading);
    const sinH = Math.sin(heading);
    // Forward direction is (-sinH, -cosH); right is (cosH, -sinH)
    const fwdX = -sinH;
    const fwdZ = -cosH;
    const rightX = cosH;
    const rightZ = -sinH;

    // Asymmetric bean foot impression: oval pit + taller pushed-out sand rim behind & beside
    const halfW = 0.2 + intensity * 0.04;
    const halfL = 0.27 + intensity * 0.05;
    const outerRadius = 0.48 + intensity * 0.12;
    const pixSpan = Math.ceil(outerRadius * TEXELS_PER_METER);

    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    const depthScale = 0.72 + intensity * 0.28;
    const biasSign = isLeft ? -1 : 1;

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        // Exact sub-texel world offset from stamp center
        const wx = ((cx + dx + 0.5) - centerFX) / TEXELS_PER_METER;
        const wz = ((cz + dz + 0.5) - centerFZ) / TEXELS_PER_METER;

        // Project into heading-aligned local footprint coordinates (lx = right, lz = forward)
        const lx = wx * rightX + wz * rightZ;
        const lz = wx * fwdX + wz * fwdZ;

        // Elliptical normalized distance (slightly tapered forward like a weighted step)
        const taper = lz > 0 ? 1.0 - Math.min(0.18, lz * 0.45) : 1.0 + Math.min(0.1, -lz * 0.25);
        const nx = lx / (halfW * taper);
        const nz = lz / halfL;
        const r = Math.hypot(nx, nz);
        if (r > 2.05) continue;

        let deltaH = 0;
        let compact = 0;
        let ao = 0;

        if (r < 1.0) {
          // Smooth deep concave bowl (slightly deeper in rear push-off heel zone)
          const bowl = Math.cos(r * Math.PI * 0.5);
          const heelBias = 0.88 + Math.max(0, -nz) * 0.24;
          deltaH = -Math.pow(bowl, 1.35) * depthScale * heelBias;
          compact = Math.min(1, bowl * 1.25);
          ao = Math.pow(bowl, 0.9) * depthScale * 0.95;
        } else {
          // Raised displaced sand berm pushed cleanly around the cavity edge
          const rimT = (r - 1.0) / 1.05; // 0..1
          const ridge = Math.sin(rimT * Math.PI);
          // Taller crescent berm pushed back/outward on push-off side & outer edge
          const backPush = 0.7 + Math.max(0, -nz * 0.55);
          const sidePush = 0.86 + Math.max(0, nx * biasSign) * 0.34;
          deltaH = ridge * ridge * 0.56 * depthScale * backPush * sidePush;
          compact = ridge * 0.78;
          ao = Math.max(0, (1 - rimT * 1.8) * 0.2);
        }

        writeTexel(wrapIndex(cx + dx), wrapIndex(cz + dz), deltaH, compact, ao);
      }
    }
    dirty = true;
  }

  function stampFurrow(x: number, z: number, heading: number, width: number, depth: number): void {
    const cosH = Math.cos(heading);
    const sinH = Math.sin(heading);
    const rightX = cosH;
    const rightZ = -sinH;
    const fwdX = -sinH;
    const fwdZ = -cosH;

    const outer = width * 2.1;
    const pixSpan = Math.ceil(outer * TEXELS_PER_METER);
    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        const wx = ((cx + dx + 0.5) - centerFX) / TEXELS_PER_METER;
        const wz = ((cz + dz + 0.5) - centerFZ) / TEXELS_PER_METER;
        const lx = wx * rightX + wz * rightZ;
        const lz = wx * fwdX + wz * fwdZ;
        const r = Math.hypot(lx / width, lz / (width * 1.15));
        if (r > 2.0) continue;

        let deltaH = 0;
        let compact = 0;
        let ao = 0;
        if (r < 1.0) {
          const b = Math.cos(r * Math.PI * 0.5);
          deltaH = -b * depth;
          compact = b * 0.85;
          ao = b * depth * 0.65;
        } else {
          const rt = r - 1.0;
          const rim = Math.sin(rt * Math.PI);
          // Raised plowed sand ridges flanking either side of the furrow
          const sideBias = 0.65 + Math.abs(lx / Math.max(0.01, Math.hypot(lx, lz))) * 0.55;
          deltaH = rim * rim * depth * 0.65 * sideBias;
          compact = rim * 0.62;
        }
        writeTexel(wrapIndex(cx + dx), wrapIndex(cz + dz), deltaH, compact, ao);
      }
    }
    dirty = true;
  }

  function stampCrater(x: number, z: number, radius: number, depth: number, rimHeight: number): void {
    const outer = radius * 2.15;
    const pixSpan = Math.ceil(outer * TEXELS_PER_METER);
    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        const wx = ((cx + dx + 0.5) - centerFX) / TEXELS_PER_METER;
        const wz = ((cz + dz + 0.5) - centerFZ) / TEXELS_PER_METER;
        const r = Math.hypot(wx, wz) / radius;
        if (r > 2.1) continue;

        let deltaH = 0;
        let compact = 0;
        let ao = 0;
        if (r < 1.0) {
          const bowl = Math.cos(r * Math.PI * 0.5);
          deltaH = -Math.pow(bowl, 1.25) * depth;
          compact = Math.min(1, bowl * 1.35);
          ao = bowl * depth * 0.98;
        } else {
          const rt = (r - 1.0) / 1.1;
          const rim = Math.sin(rt * Math.PI);
          deltaH = rim * rim * rimHeight;
          compact = rim * 0.85;
        }
        writeTexel(wrapIndex(cx + dx), wrapIndex(cz + dz), deltaH, compact, ao);
      }
    }
    dirty = true;
  }

  function stampCapeBrush(x: number, z: number, strength: number): void {
    const radius = 0.14;
    const pixSpan = Math.ceil(radius * 1.8 * TEXELS_PER_METER);
    const centerFX = fract(x / TRACK_WORLD_SPAN) * TRACK_RES;
    const centerFZ = fract(z / TRACK_WORLD_SPAN) * TRACK_RES;
    const cx = Math.floor(centerFX);
    const cz = Math.floor(centerFZ);

    for (let dz = -pixSpan; dz <= pixSpan; dz++) {
      for (let dx = -pixSpan; dx <= pixSpan; dx++) {
        const wx = ((cx + dx + 0.5) - centerFX) / TEXELS_PER_METER;
        const wz = ((cz + dz + 0.5) - centerFZ) / TEXELS_PER_METER;
        const r = Math.hypot(wx, wz) / radius;
        if (r > 1.7) continue;
        const w = Math.max(0, 1 - r / 1.7);
        const deltaH = r < 1.0 ? -w * 0.18 * strength : w * 0.12 * strength;
        writeTexel(wrapIndex(cx + dx), wrapIndex(cz + dz), deltaH, w * 0.45 * strength, w * 0.12 * strength);
      }
    }
    dirty = true;
  }

  return {
    texture,
    center,
    update,
    stampFootstep,
    stampFurrow,
    stampCrater,
    stampCapeBrush,
    clearAll,
    dispose: () => {
      texture.dispose();
    },
  };
}
