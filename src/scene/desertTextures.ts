import * as THREE from 'three';

/**
 * High-resolution procedural seamless PBR texture suite for desert sand.
 * Restored to Version 1's rich, sharp, crisp sand ripple & silica grain detail.
 */

export interface DesertTextureSet {
  primaryRippleMap: THREE.DataTexture;
  secondaryRippleMap: THREE.DataTexture;
  grainDetailMap: THREE.DataTexture;
  sandColorMap: THREE.DataTexture;
  dustSpriteMap: THREE.CanvasTexture;
  dispose: () => void;
}

const SIZE = 1024;
const MASK = SIZE - 1;
const TWO_PI = Math.PI * 2;

function iHash(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

const INV_SIZE = 1 / SIZE;

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : (v + 0.5) | 0;
}

interface OctavePlan {
  period: number;
  weight: number;
  vOff: number;
  isPow2: boolean;
  mask: number;
  lattice: Float32Array;
  x0: Int32Array;
  x1: Int32Array;
  ux: Float32Array;
}

function createOctavePlan(
  period: number,
  seed: number,
  weight: number,
  uOff: number,
  vOff: number
): OctavePlan {
  const isPow2 = (period & (period - 1)) === 0;
  const mask = period - 1;
  const lattice = new Float32Array(period * period);
  for (let iy = 0; iy < period; iy++) {
    const row = iy * period;
    for (let ix = 0; ix < period; ix++) {
      lattice[row + ix] = iHash(ix, iy, seed);
    }
  }

  const x0Arr = new Int32Array(SIZE);
  const x1Arr = new Int32Array(SIZE);
  const uxArr = new Float32Array(SIZE);
  for (let x = 0; x < SIZE; x++) {
    const px = (x * INV_SIZE + uOff) * period;
    const ix = Math.floor(px);
    const fx = px - ix;
    uxArr[x] = fx * fx * (3.0 - 2.0 * fx);
    if (isPow2) {
      const c0 = ix & mask;
      x0Arr[x] = c0;
      x1Arr[x] = (c0 + 1) & mask;
    } else {
      const c0 = ix >= 0 ? (ix < period ? ix : ix % period) : ((ix % period) + period) % period;
      x0Arr[x] = c0;
      x1Arr[x] = c0 + 1 === period ? 0 : c0 + 1;
    }
  }

  return { period, weight, vOff, isPow2, mask, lattice, x0: x0Arr, x1: x1Arr, ux: uxArr };
}

function createFbmPlan(
  basePeriod: number,
  octaves: number,
  seed: number,
  uOff = 0,
  vOff = 0
): OctavePlan[] {
  const plans: OctavePlan[] = [];
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    norm += amp;
    amp *= 0.5;
  }
  const invNorm = 1 / norm;
  amp = 0.5;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    plans.push(createOctavePlan(period, seed + o * 31, amp * invNorm, uOff, vOff));
    amp *= 0.5;
    period *= 2;
  }
  return plans;
}

function evalOctaveRow(out: Float32Array, plan: OctavePlan, v: number, overwrite: boolean): void {
  const period = plan.period;
  const py = (v + plan.vOff) * period;
  const iy = Math.floor(py);
  const fy = py - iy;
  const uy = fy * fy * (3.0 - 2.0 * fy);

  let y0: number;
  let y1: number;
  if (plan.isPow2) {
    y0 = iy & plan.mask;
    y1 = (y0 + 1) & plan.mask;
  } else {
    y0 = iy >= 0 ? (iy < period ? iy : iy % period) : ((iy % period) + period) % period;
    y1 = y0 + 1 === period ? 0 : y0 + 1;
  }

  const lat = plan.lattice;
  const row0 = y0 * period;
  const row1 = y1 * period;
  const x0Arr = plan.x0;
  const x1Arr = plan.x1;
  const uxArr = plan.ux;
  const weight = plan.weight;

  if (overwrite) {
    if (weight === 1) {
      for (let x = 0; x < SIZE; x++) {
        const c0 = x0Arr[x];
        const c1 = x1Arr[x];
        const ux = uxArr[x];
        const a = lat[row0 + c0];
        const b = lat[row0 + c1];
        const c = lat[row1 + c0];
        const d = lat[row1 + c1];
        const ab = a + (b - a) * ux;
        const cd = c + (d - c) * ux;
        out[x] = ab + (cd - ab) * uy;
      }
    } else {
      for (let x = 0; x < SIZE; x++) {
        const c0 = x0Arr[x];
        const c1 = x1Arr[x];
        const ux = uxArr[x];
        const a = lat[row0 + c0];
        const b = lat[row0 + c1];
        const c = lat[row1 + c0];
        const d = lat[row1 + c1];
        const ab = a + (b - a) * ux;
        const cd = c + (d - c) * ux;
        out[x] = (ab + (cd - ab) * uy) * weight;
      }
    }
  } else {
    for (let x = 0; x < SIZE; x++) {
      const c0 = x0Arr[x];
      const c1 = x1Arr[x];
      const ux = uxArr[x];
      const a = lat[row0 + c0];
      const b = lat[row0 + c1];
      const c = lat[row1 + c0];
      const d = lat[row1 + c1];
      const ab = a + (b - a) * ux;
      const cd = c + (d - c) * ux;
      out[x] += (ab + (cd - ab) * uy) * weight;
    }
  }
}

function evalFbmRow(out: Float32Array, plans: OctavePlan[], v: number): void {
  evalOctaveRow(out, plans[0], v, true);
  for (let o = 1; o < plans.length; o++) {
    evalOctaveRow(out, plans[o], v, false);
  }
}

function packNormalHeightTexture(
  heights: Float32Array,
  aux: Float32Array,
  normalStrength: number
): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);

  for (let y = 0; y < SIZE; y++) {
    const yUp = ((y - 1) & MASK) * SIZE;
    const yDn = ((y + 1) & MASK) * SIZE;
    const row = y * SIZE;

    for (let x = 0; x < SIZE; x++) {
      const xL = (x - 1) & MASK;
      const xR = (x + 1) & MASK;

      const dX = (heights[row + xR] - heights[row + xL]) * normalStrength;
      const dZ = (heights[yDn + x] - heights[yUp + x]) * normalStrength;

      const invLen = 1.0 / Math.sqrt(dX * dX + dZ * dZ + 1.0);
      const nx = -dX * invLen;
      const nz = -dZ * invLen;

      const idx = (row + x) * 4;
      data[idx] = clampByte((nx * 0.5 + 0.5) * 255);
      data[idx + 1] = clampByte((nz * 0.5 + 0.5) * 255);
      data[idx + 2] = clampByte(heights[row + x] * 255);
      data[idx + 3] = clampByte(aux[row + x] * 255);
    }
  }

  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildPrimaryRippleTexture(): THREE.DataTexture {
  const heights = new Float32Array(SIZE * SIZE);
  const crestMask = new Float32Array(SIZE * SIZE);

  const warpAPlan = createFbmPlan(3, 3, 17);
  const warpBPlan = createFbmPlan(6, 3, 53, 0.37, 0.19);
  const warpCPlan = createOctavePlan(12, 91, 1, 0, 0);
  const bifurcPlan = createFbmPlan(4, 2, 137, 0.11, 0.63);
  const grainPlan = createOctavePlan(128, 211, 1, 0, 0);

  const warpARow = new Float32Array(SIZE);
  const warpBRow = new Float32Array(SIZE);
  const warpCRow = new Float32Array(SIZE);
  const bifurcRow = new Float32Array(SIZE);
  const grainRow = new Float32Array(SIZE);

  const freqMain = 18;

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    evalFbmRow(warpARow, warpAPlan, v);
    evalFbmRow(warpBRow, warpBPlan, v);
    evalOctaveRow(warpCRow, warpCPlan, v, true);
    evalFbmRow(bifurcRow, bifurcPlan, v);
    evalOctaveRow(grainRow, grainPlan, v, true);

    const v2 = v * 2.0;
    for (let x = 0; x < SIZE; x++) {
      const u = x * INV_SIZE;

      const warpA = warpARow[x] - 0.5;
      const warpB = warpBRow[x] - 0.5;
      const warpC = warpCRow[x] - 0.5;

      const basePhase = (u * freqMain + v2 + warpA * 4.4 + warpB * 1.45 + warpC * 0.28) * TWO_PI;

      const s1 = Math.sin(basePhase);
      const s2 = Math.sin(basePhase - 0.52 * s1 - 0.16 * Math.sin(basePhase * 2.0));

      const crest = Math.pow(Math.max(0, 0.5 + 0.5 * s2), 0.78);
      const sharpEdge = 1.0 - Math.abs(Math.sin((basePhase - 0.42 * s1) * 0.5));

      const bifurc = bifurcRow[x];
      const microRipplePhase = (u * 38.0 - v2 + warpA * 3.1 + warpB * 1.2) * TWO_PI;
      const microRipple = Math.sin(microRipplePhase) * 0.045 * (1.0 - crest);

      const grain = (grainRow[x] - 0.5) * 0.06 +
        (iHash(x, y, 307) - 0.5) * 0.035;

      const h = (crest * 0.66 + sharpEdge * 0.24) * (0.72 + 0.42 * bifurc) + microRipple + grain;
      heights[row + x] = h;
      crestMask[row + x] = Math.max(0, Math.min(1, sharpEdge * sharpEdge));
    }
  }

  return packNormalHeightTexture(heights, crestMask, 9.5);
}

function buildSecondaryRippleTexture(): THREE.DataTexture {
  const heights = new Float32Array(SIZE * SIZE);
  const mineralStreak = new Float32Array(SIZE * SIZE);

  const warpLowPlan = createFbmPlan(2, 3, 401);
  const warpMidPlan = createFbmPlan(5, 3, 449, 0.41, 0.29);
  const broadReliefPlan = createFbmPlan(4, 4, 523);
  const streakNoisePlan = createFbmPlan(8, 3, 613);

  const warpLowRow = new Float32Array(SIZE);
  const warpMidRow = new Float32Array(SIZE);
  const broadReliefRow = new Float32Array(SIZE);
  const streakNoiseRow = new Float32Array(SIZE);

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    evalFbmRow(warpLowRow, warpLowPlan, v);
    evalFbmRow(warpMidRow, warpMidPlan, v);
    evalFbmRow(broadReliefRow, broadReliefPlan, v);
    evalFbmRow(streakNoiseRow, streakNoisePlan, v);

    const v3 = v * 3.0;
    const v5 = v * 5.0;
    for (let x = 0; x < SIZE; x++) {
      const u = x * INV_SIZE;

      const warpLow = warpLowRow[x] - 0.5;
      const warpMid = warpMidRow[x] - 0.5;

      const phase = (u * 9.0 - v3 + warpLow * 3.6 + warpMid * 1.25) * TWO_PI;
      const wave = Math.sin(phase);
      const asym = Math.sin(phase - 0.46 * wave);

      const crossPhase = (u * 26.0 + v5 + warpMid * 2.4) * TWO_PI;
      const cross = Math.sin(crossPhase) * 0.14;

      const broadRelief = broadReliefRow[x] * 0.35;
      const h = (0.5 + 0.5 * asym) * 0.62 + broadRelief + cross;

      const troughSort = Math.pow(Math.max(0, 1.0 - (0.5 + 0.5 * asym)), 2.2);
      const streakNoise = streakNoiseRow[x];
      heights[row + x] = h;
      mineralStreak[row + x] = Math.max(0, Math.min(1, troughSort * (0.45 + 0.7 * streakNoise)));
    }
  }

  return packNormalHeightTexture(heights, mineralStreak, 6.8);
}

function buildGrainDetailTexture(): THREE.DataTexture {
  const heights = new Float32Array(SIZE * SIZE);
  const sparkle = new Float32Array(SIZE * SIZE);

  const clumpPlan = createOctavePlan(48, 709, 0.32, 0, 0);
  const medPlan = createOctavePlan(128, 761, 0.36 * 0.8, 0, 0);
  const finePlan = createOctavePlan(256, 823, 0.32 * 0.7, 0, 0);
  const clusterPlan = createOctavePlan(64, 997, 1, 0, 0);

  const heightNoiseRow = new Float32Array(SIZE);
  const clusterRow = new Float32Array(SIZE);

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    evalOctaveRow(heightNoiseRow, clumpPlan, v, true);
    evalOctaveRow(heightNoiseRow, medPlan, v, false);
    evalOctaveRow(heightNoiseRow, finePlan, v, false);
    evalOctaveRow(clusterRow, clusterPlan, v, true);

    for (let x = 0; x < SIZE; x++) {
      const pxGrain = iHash(x, y, 887);
      heights[row + x] = heightNoiseRow[x] + pxGrain * 0.35;

      const rawFacet = iHash(x, y, 971);
      sparkle[row + x] = Math.pow(rawFacet, 1.8) * (0.4 + 0.6 * clusterRow[x]);
    }
  }

  return packNormalHeightTexture(heights, sparkle, 2.35);
}

function buildSandColorTexture(): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);

  const patchPlan = createFbmPlan(4, 4, 1103);
  const finePlan = createOctavePlan(96, 1187, 1, 0, 0);
  const hueShiftPlan = createFbmPlan(6, 3, 1307, 0.23, 0.71);

  const patchRow = new Float32Array(SIZE);
  const fineRow = new Float32Array(SIZE);
  const hueShiftRow = new Float32Array(SIZE);

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    evalFbmRow(patchRow, patchPlan, v);
    evalOctaveRow(fineRow, finePlan, v, true);
    evalFbmRow(hueShiftRow, hueShiftPlan, v);

    for (let x = 0; x < SIZE; x++) {
      const patch = patchRow[x];
      const fine = fineRow[x];
      const speckle = iHash(x, y, 1249);
      const hueShift = hueShiftRow[x];

      let r = 0.88 + (patch - 0.5) * 0.14 + (fine - 0.5) * 0.08 + (hueShift - 0.5) * 0.09;
      let g = 0.85 + (patch - 0.5) * 0.13 + (fine - 0.5) * 0.08;
      let b = 0.81 + (patch - 0.5) * 0.12 + (fine - 0.5) * 0.07 - (hueShift - 0.5) * 0.06;

      if (speckle > 0.968) {
        r += 0.12;
        g += 0.11;
        b += 0.09;
      } else if (speckle < 0.042) {
        r -= 0.22;
        g -= 0.24;
        b -= 0.24;
      } else {
        const micro = (speckle - 0.5) * 0.09;
        r += micro;
        g += micro * 0.92;
        b += micro * 0.85;
      }

      const idx = (row + x) * 4;
      data[idx] = clampByte(r * 255);
      data[idx + 1] = clampByte(g * 255);
      data[idx + 2] = clampByte(b * 255);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildDustSpriteTexture(): THREE.CanvasTexture {
  const dim = 128;
  const canvas = document.createElement('canvas');
  canvas.width = dim;
  canvas.height = dim;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(dim / 2, dim / 2, 0, dim / 2, dim / 2, dim / 2);
    g.addColorStop(0.0, 'rgba(255, 224, 192, 0.36)');
    g.addColorStop(0.35, 'rgba(242, 190, 152, 0.16)');
    g.addColorStop(0.7, 'rgba(195, 134, 128, 0.04)');
    g.addColorStop(1.0, 'rgba(195, 134, 128, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, dim, dim);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createDesertTextures(renderer: THREE.WebGLRenderer): DesertTextureSet {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const primaryRippleMap = buildPrimaryRippleTexture();
  const secondaryRippleMap = buildSecondaryRippleTexture();
  const grainDetailMap = buildGrainDetailTexture();
  const sandColorMap = buildSandColorTexture();
  const dustSpriteMap = buildDustSpriteTexture();

  for (const tex of [primaryRippleMap, secondaryRippleMap, grainDetailMap, sandColorMap]) {
    tex.anisotropy = maxAniso;
  }

  return {
    primaryRippleMap,
    secondaryRippleMap,
    grainDetailMap,
    sandColorMap,
    dustSpriteMap,
    dispose: () => {
      primaryRippleMap.dispose();
      secondaryRippleMap.dispose();
      grainDetailMap.dispose();
      sandColorMap.dispose();
      dustSpriteMap.dispose();
    },
  };
}
