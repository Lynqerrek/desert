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

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const px = u * period;
  const py = v * period;
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const fx = px - ix;
  const fy = py - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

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

  const a = hash2i(x0, y0, seed);
  const b = hash2i(x1, y0, seed);
  const c = hash2i(x0, y1, seed);
  const d = hash2i(x1, y1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += periodicNoise(u, v, p, seed + o * 53) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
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

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      const px = i * 4;

      const cloud = periodicFbm(u, v, 4, 4, 29) - 0.5;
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

  for (let y = 0; y < size; y++) {
    const v = y / size; // v=0 top collar, v=1 bottom hem
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const i = y * size + x;
      const px = i * 4;

      // Authentic fine plain/twill woven warp & weft threads
      const warpX = (x % 4) / 4;
      const weftY = (y % 4) / 4;
      const over = ((Math.floor(x / 4) + Math.floor(y / 4)) & 1) === 0;
      const threadH = over
        ? 0.35 + Math.sin(warpX * Math.PI) * 0.45
        : 0.3 + Math.sin(weftY * Math.PI) * 0.4;

      const slub = (periodicNoise(u, v, 48, 307) - 0.5) * 0.16;
      const macroWear = periodicFbm(u, v, 4, 4, 151);
      const fiberJitter = (hash2i(x, y, 421) - 0.5) * 0.08;

      const h = Math.max(0, Math.min(1, threadH + slub * 0.5 + (macroWear - 0.5) * 0.16 + fiberJitter));
      heights[i] = h;

      // Rich natural crimson-vermilion dye (no neon saturation, realistic depth)
      const dye = 0.8 + macroWear * 0.26 + (h - 0.5) * 0.18;
      let r = 162 * dye;
      let g = 34 * dye;
      let b = 36 * dye;

      // Subtle darker woven border stitching right along side hems and bottom hem
      const edgeU = Math.min(u, 1 - u);
      const edgeHem = edgeU < 0.025 || v > 0.955;
      if (edgeHem) {
        r *= 0.68;
        g *= 0.62;
        b *= 0.65;
      }

      // Subtle wind-blown desert dust patina near lower cape hem
      const dustMask = Math.pow(Math.max(0, (v - 0.48) / 0.52), 1.9) * (0.14 + macroWear * 0.18);
      r = r * (1 - dustMask) + 178 * dustMask;
      g = g * (1 - dustMask) + 128 * dustMask;
      b = b * (1 - dustMask) + 98 * dustMask;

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
