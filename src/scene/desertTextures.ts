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

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const px = u * period;
  const py = v * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3.0 - 2.0 * fx);
  const uy = fy * fy * (3.0 - 2.0 * fy);

  let x0: number, x1: number, y0: number, y1: number;
  if ((period & (period - 1)) === 0) {
    const m = period - 1;
    x0 = ix & m;
    x1 = (x0 + 1) & m;
    y0 = iy & m;
    y1 = (y0 + 1) & m;
  } else {
    x0 = ix >= 0 ? (ix < period ? ix : ix % period) : ((ix % period) + period) % period;
    x1 = x0 + 1 === period ? 0 : x0 + 1;
    y0 = iy >= 0 ? (iy < period ? iy : iy % period) : ((iy % period) + period) % period;
    y1 = y0 + 1 === period ? 0 : y0 + 1;
  }

  const a = iHash(x0, y0, seed);
  const b = iHash(x1, y0, seed);
  const c = iHash(x0, y1, seed);
  const d = iHash(x1, y1, seed);

  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += periodicNoise(u, v, period, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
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

  const freqMain = 18;

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u = x * INV_SIZE;

      const warpA = periodicFbm(u, v, 3, 3, 17) - 0.5;
      const warpB = periodicFbm(u + 0.37, v + 0.19, 6, 3, 53) - 0.5;
      const warpC = periodicNoise(u, v, 12, 91) - 0.5;

      const basePhase = (u * freqMain + v * 2.0 + warpA * 4.4 + warpB * 1.45 + warpC * 0.28) * TWO_PI;

      const s1 = Math.sin(basePhase);
      const s2 = Math.sin(basePhase - 0.52 * s1 - 0.16 * Math.sin(basePhase * 2.0));

      const crest = Math.pow(Math.max(0, 0.5 + 0.5 * s2), 0.78);
      const sharpEdge = 1.0 - Math.abs(Math.sin((basePhase - 0.42 * s1) * 0.5));

      const bifurc = periodicFbm(u + 0.11, v + 0.63, 4, 2, 137);
      const microRipplePhase = (u * 38.0 - v * 2.0 + warpA * 3.1 + warpB * 1.2) * TWO_PI;
      const microRipple = Math.sin(microRipplePhase) * 0.045 * (1.0 - crest);

      const grain = (periodicNoise(u, v, 128, 211) - 0.5) * 0.06 +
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

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u = x * INV_SIZE;

      const warpLow = periodicFbm(u, v, 2, 3, 401) - 0.5;
      const warpMid = periodicFbm(u + 0.41, v + 0.29, 5, 3, 449) - 0.5;

      const phase = (u * 9.0 - v * 3.0 + warpLow * 3.6 + warpMid * 1.25) * TWO_PI;
      const wave = Math.sin(phase);
      const asym = Math.sin(phase - 0.46 * wave);

      const crossPhase = (u * 26.0 + v * 5.0 + warpMid * 2.4) * TWO_PI;
      const cross = Math.sin(crossPhase) * 0.14;

      const broadRelief = periodicFbm(u, v, 4, 4, 523) * 0.35;
      const h = (0.5 + 0.5 * asym) * 0.62 + broadRelief + cross;

      const troughSort = Math.pow(Math.max(0, 1.0 - (0.5 + 0.5 * asym)), 2.2);
      const streakNoise = periodicFbm(u, v, 8, 3, 613);
      heights[row + x] = h;
      mineralStreak[row + x] = Math.max(0, Math.min(1, troughSort * (0.45 + 0.7 * streakNoise)));
    }
  }

  return packNormalHeightTexture(heights, mineralStreak, 6.8);
}

function buildGrainDetailTexture(): THREE.DataTexture {
  const heights = new Float32Array(SIZE * SIZE);
  const sparkle = new Float32Array(SIZE * SIZE);

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u = x * INV_SIZE;

      const clump = periodicNoise(u, v, 48, 709) * 0.32;
      const medGrain = periodicNoise(u, v, 128, 761) * 0.36;
      const fineGrain = periodicNoise(u, v, 256, 823) * 0.32;
      const pxGrain = iHash(x, y, 887);

      heights[row + x] = clump + medGrain * 0.8 + fineGrain * 0.7 + pxGrain * 0.35;

      const rawFacet = iHash(x, y, 971);
      const clusterMod = periodicNoise(u, v, 64, 997);
      sparkle[row + x] = Math.pow(rawFacet, 1.8) * (0.4 + 0.6 * clusterMod);
    }
  }

  return packNormalHeightTexture(heights, sparkle, 2.35);
}

function buildSandColorTexture(): THREE.DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);

  for (let y = 0; y < SIZE; y++) {
    const v = y * INV_SIZE;
    const row = y * SIZE;
    for (let x = 0; x < SIZE; x++) {
      const u = x * INV_SIZE;

      const patch = periodicFbm(u, v, 4, 4, 1103);
      const fine = periodicNoise(u, v, 96, 1187);
      const speckle = iHash(x, y, 1249);
      const hueShift = periodicFbm(u + 0.23, v + 0.71, 6, 3, 1307);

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
