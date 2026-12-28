import * as THREE from 'three';

/**
 * Clean procedural PBR texture suite for the matte sandstone bean traveler
 * and realistic woven crimson cloth red cape.
 */
export interface CharacterTextureSet {
  beanMap: THREE.CanvasTexture;
  beanNormalMap: THREE.CanvasTexture;
  beanRoughnessMap: THREE.CanvasTexture;

  capeMap: THREE.CanvasTexture;
  capeNormalMap: THREE.CanvasTexture;
  capeRoughnessMap: THREE.CanvasTexture;

  footprintMap: THREE.CanvasTexture;
  dispose: () => void;
}

function hash2i(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295;
}

interface OctavePlan {
  period: number;
  weight: number;
  isPow2: boolean;
  mask: number;
  lattice: Float32Array;
  x0: Int32Array;
  x1: Int32Array;
  ux: Float32Array;
}

function createOctavePlan(size: number, period: number, seed: number, weight: number): OctavePlan {
  const isPow2 = (period & (period - 1)) === 0;
  const mask = period - 1;
  const lattice = new Float32Array(period * period);
  for (let iy = 0; iy < period; iy++) {
    const row = iy * period;
    for (let ix = 0; ix < period; ix++) {
      lattice[row + ix] = hash2i(ix, iy, seed);
    }
  }

  const x0Arr = new Int32Array(size);
  const x1Arr = new Int32Array(size);
  const uxArr = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    const px = (x / size) * period;
    const ix = Math.floor(px);
    const fx = px - ix;
    uxArr[x] = fx * fx * (3 - 2 * fx);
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

  return { period, weight, isPow2, mask, lattice, x0: x0Arr, x1: x1Arr, ux: uxArr };
}

function createFbmPlan(size: number, basePeriod: number, octaves: number, seed: number): OctavePlan[] {
  const plans: OctavePlan[] = [];
  let amp = 0.5;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    norm += amp;
    amp *= 0.5;
  }
  const invNorm = 1 / norm;
  amp = 0.5;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    plans.push(createOctavePlan(size, p, seed + o * 53, amp * invNorm));
    amp *= 0.5;
    p *= 2;
  }
  return plans;
}

function evalOctaveRow(out: Float32Array, plan: OctavePlan, v: number, overwrite: boolean): void {
  const period = plan.period;
  const py = v * period;
  const iy = Math.floor(py);
  const fy = py - iy;
  const uy = fy * fy * (3 - 2 * fy);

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
  const size = out.length;

  for (let x = 0; x < size; x++) {
    const c0 = x0Arr[x];
    const c1 = x1Arr[x];
    const ux = uxArr[x];
    const a = lat[row0 + c0];
    const b = lat[row0 + c1];
    const c = lat[row1 + c0];
    const d = lat[row1 + c1];
    const val = (a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy) * weight;
    if (overwrite) {
      out[x] = val;
    } else {
      out[x] += val;
    }
  }
}

function evalFbmRow(out: Float32Array, plans: OctavePlan[], v: number): void {
  evalOctaveRow(out, plans[0], v, true);
  for (let o = 1; o < plans.length; o++) {
    evalOctaveRow(out, plans[o], v, false);
  }
}

function configureTexture(
  tex: THREE.CanvasTexture,
  isColor: boolean,
  anisotropy: number,
  wrapS: THREE.Wrapping = THREE.RepeatWrapping,
  wrapT: THREE.Wrapping = THREE.RepeatWrapping,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function heightToNormalCanvas(heights: Float32Array, size: number, strength: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const mask = size - 1;

  for (let y = 0; y < size; y++) {
    const yU = ((y - 1) & mask) * size;
    const yD = ((y + 1) & mask) * size;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const xL = (x - 1) & mask;
      const xR = (x + 1) & mask;
      const dx = (heights[row + xR] - heights[row + xL]) * strength;
      const dy = (heights[yD + x] - heights[yU + x]) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const idx = (row + x) * 4;
      d[idx] = Math.max(0, Math.min(255, Math.round((-dx * inv * 0.5 + 0.5) * 255)));
      d[idx + 1] = Math.max(0, Math.min(255, Math.round((-dy * inv * 0.5 + 0.5) * 255)));
      d[idx + 2] = Math.max(0, Math.min(255, Math.round((inv * 0.5 + 0.5) * 255)));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** Smooth matte unglazed sandstone/ivory bean texture */
function buildBeanMaps(aniso: number) {
  const size = 256;
  const cColor = document.createElement('canvas');
  cColor.width = size;
  cColor.height = size;
  const ctx = cColor.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const cRough = document.createElement('canvas');
  cRough.width = size;
  cRough.height = size;
  const rCtx = cRough.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const heights = new Float32Array(size * size);
  const cloudPlan = createFbmPlan(size, 4, 4, 29);
  const cloudRow = new Float32Array(size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    evalFbmRow(cloudRow, cloudPlan, v);
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const i = row + x;
      const px = i * 4;

      const cloud = cloudRow[x] - 0.5;
      const speck = hash2i(x, y, 73);
      const grain = (speck - 0.5) * 0.08;
      heights[i] = 0.5 + cloud * 0.09 + grain;

      // Subtle warm ivory-bisque ceramic tone with soft sand mottling
      const r = 216 + cloud * 18 + (speck - 0.5) * 7;
      const g = 204 + cloud * 16 + (speck - 0.5) * 6;
      const b = 188 + cloud * 15 + (speck - 0.5) * 6;

      img.data[px] = Math.max(0, Math.min(255, Math.round(r)));
      img.data[px + 1] = Math.max(0, Math.min(255, Math.round(g)));
      img.data[px + 2] = Math.max(0, Math.min(255, Math.round(b)));
      img.data[px + 3] = 255;

      const rough = Math.max(176, Math.min(224, Math.round(198 + cloud * 18 + (speck - 0.5) * 14)));
      rImg.data[px] = rough;
      rImg.data[px + 1] = rough;
      rImg.data[px + 2] = rough;
      rImg.data[px + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const cNorm = heightToNormalCanvas(heights, size, 0.7);

  return {
    beanMap: configureTexture(new THREE.CanvasTexture(cColor), true, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 2, 2),
    beanNormalMap: configureTexture(new THREE.CanvasTexture(cNorm), false, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 2, 2),
    beanRoughnessMap: configureTexture(new THREE.CanvasTexture(cRough), false, aniso, THREE.RepeatWrapping, THREE.RepeatWrapping, 2, 2),
  };
}

/** Realistic woven crimson red wool/linen desert cape texture (with dusty weathered lower hem!) */
function buildCapeMaps(aniso: number) {
  const size = 512;
  const cColor = document.createElement('canvas');
  cColor.width = size;
  cColor.height = size;
  const ctx = cColor.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const cRough = document.createElement('canvas');
  cRough.width = size;
  cRough.height = size;
  const rCtx = cRough.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);

  const heights = new Float32Array(size * size);
  const slubPlan = createOctavePlan(size, 48, 307, 1);
  const wearPlan = createFbmPlan(size, 4, 4, 151);
  const slubRow = new Float32Array(size);
  const wearRow = new Float32Array(size);

  const warpLut = [
    0.35 + Math.sin(0) * 0.45,
    0.35 + Math.sin(0.25 * Math.PI) * 0.45,
    0.35 + Math.sin(0.5 * Math.PI) * 0.45,
    0.35 + Math.sin(0.75 * Math.PI) * 0.45,
  ];
  const weftLut = [
    0.3 + Math.sin(0) * 0.4,
    0.3 + Math.sin(0.25 * Math.PI) * 0.4,
    0.3 + Math.sin(0.5 * Math.PI) * 0.4,
    0.3 + Math.sin(0.75 * Math.PI) * 0.4,
  ];

  for (let y = 0; y < size; y++) {
    const v = y / size; // v=0 top collar, v=1 bottom hem
    evalOctaveRow(slubRow, slubPlan, v, true);
    evalFbmRow(wearRow, wearPlan, v);
    const row = y * size;
    const yCell = y >> 2;
    const weftH = weftLut[y & 3];
    const bottomHem = v > 0.955;
    const dustBase = Math.pow(Math.max(0, (v - 0.48) / 0.52), 1.9);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = row + x;
      const px = i * 4;

      // Authentic fine plain/twill woven warp & weft threads
      const over = (((x >> 2) + yCell) & 1) === 0;
      const threadH = over ? warpLut[x & 3] : weftH;

      const slub = (slubRow[x] - 0.5) * 0.16;
      const macroWear = wearRow[x];
      const fiberJitter = (hash2i(x, y, 421) - 0.5) * 0.08;

      const h = Math.max(0, Math.min(1, threadH + slub * 0.5 + (macroWear - 0.5) * 0.16 + fiberJitter));
      heights[i] = h;

      // Rich natural crimson-vermilion dye (no neon saturation, realistic depth)
      const dye = 0.8 + macroWear * 0.26 + (h - 0.5) * 0.18;
      let r = 162 * dye;
      let g = 34 * dye;
      let b = 36 * dye;

      // Subtle darker woven border stitching right along side hems and bottom hem
      const edgeU = u < 0.5 ? u : 1 - u;
      if (bottomHem || edgeU < 0.025) {
        r *= 0.68;
        g *= 0.62;
        b *= 0.65;
      }

      // Subtle wind-blown desert dust patina near lower cape hem
      if (dustBase > 0) {
        const dustMask = dustBase * (0.14 + macroWear * 0.18);
        r = r * (1 - dustMask) + 178 * dustMask;
        g = g * (1 - dustMask) + 128 * dustMask;
        b = b * (1 - dustMask) + 98 * dustMask;
      }

      img.data[px] = Math.max(0, Math.min(255, Math.round(r)));
      img.data[px + 1] = Math.max(0, Math.min(255, Math.round(g)));
      img.data[px + 2] = Math.max(0, Math.min(255, Math.round(b)));
      img.data[px + 3] = 255;

      // Ultra-matte wool fabric roughness (0.88 - 0.98)
      const rough = Math.max(222, Math.min(252, Math.round(236 + (0.5 - h) * 24)));
      rImg.data[px] = rough;
      rImg.data[px + 1] = rough;
      rImg.data[px + 2] = rough;
      rImg.data[px + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  const cNorm = heightToNormalCanvas(heights, size, 2.1);

  return {
    capeMap: configureTexture(new THREE.CanvasTexture(cColor), true, aniso, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
    capeNormalMap: configureTexture(new THREE.CanvasTexture(cNorm), false, aniso, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
    capeRoughnessMap: configureTexture(new THREE.CanvasTexture(cRough), false, aniso, THREE.ClampToEdgeWrapping, THREE.ClampToEdgeWrapping, 1, 1),
  };
}

function buildFootprintMap(aniso: number): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Soft rounded bean-slide/sand-dimple footprint
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size * 0.44);
  g.addColorStop(0, 'rgba(30, 17, 24, 0.45)');
  g.addColorStop(0.55, 'rgba(42, 24, 28, 0.24)');
  g.addColorStop(1, 'rgba(92, 54, 42, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

export function createCharacterTextures(renderer: THREE.WebGLRenderer): CharacterTextureSet {
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const bean = buildBeanMaps(aniso);
  const cape = buildCapeMaps(aniso);
  const footprintMap = buildFootprintMap(aniso);

  const all: THREE.Texture[] = [
    bean.beanMap,
    bean.beanNormalMap,
    bean.beanRoughnessMap,
    cape.capeMap,
    cape.capeNormalMap,
    cape.capeRoughnessMap,
    footprintMap,
  ];

  return {
    beanMap: bean.beanMap,
    beanNormalMap: bean.beanNormalMap,
    beanRoughnessMap: bean.beanRoughnessMap,
    capeMap: cape.capeMap,
    capeNormalMap: cape.capeNormalMap,
    capeRoughnessMap: cape.capeRoughnessMap,
    footprintMap,
    dispose: () => {
      for (const tex of all) tex.dispose();
    },
  };
}
