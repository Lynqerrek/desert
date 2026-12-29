import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { getDesertHeight, sampleRenderedTerrainHeight, SUN_DIRECTION } from './desertNoise';
import { createDesertTextures, type DesertTextureSet } from './desertTextures';
import { createCharacterTextures } from './characterTextures';
import { createHumanBody, type ShadowCapsule } from './createHumanBody';
import { createDesertCharacterEffects } from './desertEffects';
import { createDesertWind } from './desertWind';
import {
  CAMERA_CONFIG,
  MOVEMENT_CONFIG,
  PARTICLE_CONFIG,
  SKY_CONFIG,
  TERRAIN_CONFIG,
  WIND_DIR_NORM,
  WIND_PERP_NORM,
} from './desertConfig';
import {
  createTimeOfDayState,
  DEFAULT_TIME_HOUR,
  evaluateTimeOfDay,
} from './timeOfDay';
import {
  createSandTrackField,
  TRACK_RELIEF_METERS,
  TRACK_RES,
  TRACK_WORLD_SPAN,
} from './sandTrackField';
import {
  DUST_MOTE_FRAGMENT_SHADER,
  DUST_MOTE_VERTEX_SHADER,
  SAND_GRAIN_FRAGMENT_SHADER,
  SAND_GRAIN_VERTEX_SHADER,
  SAND_SLIDE_FRAGMENT_SHADER,
  SAND_SLIDE_VERTEX_SHADER,
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
  TERRAIN_FRAGMENT_SHADER,
  TERRAIN_VERTEX_SHADER,
  WIND_DRIFT_FRAGMENT_SHADER,
  WIND_DRIFT_VERTEX_SHADER,
} from './desertShaders';

export type CameraMode = 'third-person' | 'first-person' | 'aerial';

export interface DesertSceneController {
  setDrifting: (drifting: boolean) => void;
  setCameraMode: (mode: CameraMode) => void;
  setOnFootstep: (cb: ((intensity: number) => void) | null) => void;
  setOnWindChange: (cb: ((speed: number, gust: number) => void) | null) => void;
  setTimeOfDay: (hour: number) => void;
  resetView: () => void;
  dispose: () => void;
}

const _sunVec = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);
const _projScreenMatrix = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _quadBox = new THREE.Box3();
const _footL = new THREE.Vector3();
const _footR = new THREE.Vector3();
const _camTargetPos = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();
const _camLookCur = new THREE.Vector3();

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * (1 - Math.exp(-lambda * dt));
}

function detectSoftwareWebGL(): boolean {
  const probeCanvas = document.createElement('canvas');
  const gl = probeCanvas.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

/**
 * Single high-resolution continuous radial grid (NO LOD rings, NO holes, NO cracks, NO popping!).
 *
 * Spacing check (halfSegs = 190 -> 380x380 quads in ONE draw call, alternating diagonals):
 * - Near feet (0m):   ~1.37 m (sharp foreground sculpting, wind-aligned rows)
 * - At 150m:          ~2.15 m (ultra-clean midground silhouettes)
 * - At 300m:          ~4.5 m  (smooth sweeping horizon ridges)
 * - Outer horizon:    +/-2200 m (4.4 km x 4.4 km seamless window)
 */
const WIND_UX = WIND_DIR_NORM.x;
const WIND_UZ = WIND_DIR_NORM.z;
const WIND_PX = WIND_PERP_NORM.x;
const WIND_PZ = WIND_PERP_NORM.z;

// 7-level GPU Geometry Clipmap (Hoppe / Losasso style):
// Each level covers [-80, +80] cells in wind-aligned integer index coordinates.
// Every level snaps strictly to integer multiples of (2 * cellStep) = parent cellStep,
// locking vertices permanently in world space (ZERO vertex swimming or ridge waving).
const CLIP_LEVELS = TERRAIN_CONFIG.clipLevels;
const CLIP_BASE_STEP = TERRAIN_CONFIG.clipBaseStepMeters;
const CLIP_HALF_N = TERRAIN_CONFIG.clipHalfN;
const CLIP_HOLE_HALF = TERRAIN_CONFIG.clipHoleHalf;

/**
 * Builds one quadrant of a clipmap grid storing exact integer grid indices (ix, 0, iz) in `position`.
 * Splitting each ring into 4 quadrants lets the CPU frustum-cull 60%-70% of unseen terrain behind
 * the camera every frame without changing a single visible pixel.
 */
interface QuadrantSpec {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const QUADRANT_SPECS: QuadrantSpec[] = [
  { minX: -CLIP_HALF_N, maxX: 0, minZ: -CLIP_HALF_N, maxZ: 0 },
  { minX: 0, maxX: CLIP_HALF_N, minZ: -CLIP_HALF_N, maxZ: 0 },
  { minX: -CLIP_HALF_N, maxX: 0, minZ: 0, maxZ: CLIP_HALF_N },
  { minX: 0, maxX: CLIP_HALF_N, minZ: 0, maxZ: CLIP_HALF_N },
];

const CLIP_CELL_STEPS = Array.from({ length: CLIP_LEVELS }, (_, k) => CLIP_BASE_STEP * Math.pow(2, k));
const CLIP_QUAD_OFFSETS = CLIP_CELL_STEPS.map((cellStep) =>
  QUADRANT_SPECS.map((spec) => {
    const u0 = spec.minX * cellStep;
    const u1 = spec.maxX * cellStep;
    const v0 = spec.minZ * cellStep;
    const v1 = spec.maxZ * cellStep;
    const c0x = u0 * WIND_UX + v0 * WIND_PX;
    const c0z = u0 * WIND_UZ + v0 * WIND_PZ;
    const c1x = u1 * WIND_UX + v0 * WIND_PX;
    const c1z = u1 * WIND_UZ + v0 * WIND_PZ;
    const c2x = u0 * WIND_UX + v1 * WIND_PX;
    const c2z = u0 * WIND_UZ + v1 * WIND_PZ;
    const c3x = u1 * WIND_UX + v1 * WIND_PX;
    const c3z = u1 * WIND_UZ + v1 * WIND_PZ;
    return {
      minX: Math.min(c0x, c1x, c2x, c3x),
      maxX: Math.max(c0x, c1x, c2x, c3x),
      minZ: Math.min(c0z, c1z, c2z, c3z),
      maxZ: Math.max(c0z, c1z, c2z, c3z),
    };
  })
);

function buildClipmapQuadrantGeometry(spec: QuadrantSpec, holeHalf: number): THREE.BufferGeometry {
  const width = spec.maxX - spec.minX;
  const depth = spec.maxZ - spec.minZ;
  const sideX = width + 1;
  const sideZ = depth + 1;
  const positions = new Float32Array(sideX * sideZ * 3);

  let ptr = 0;
  for (let iz = spec.minZ; iz <= spec.maxZ; iz++) {
    for (let ix = spec.minX; ix <= spec.maxX; ix++) {
      positions[ptr++] = ix;
      positions[ptr++] = 0;
      positions[ptr++] = iz;
    }
  }

  const maxQuads = width * depth;
  const indices = new Uint32Array(maxQuads * 6);
  let iPtr = 0;

  for (let iz = 0; iz < depth; iz++) {
    const gz = spec.minZ + iz;
    const rowA = iz * sideX;
    const rowB = (iz + 1) * sideX;
    for (let ix = 0; ix < width; ix++) {
      const gx = spec.minX + ix;
      // Omit interior quads strictly covered by the child clipmap level
      if (
        holeHalf > 0 &&
        gx >= -holeHalf &&
        gx < holeHalf &&
        gz >= -holeHalf &&
        gz < holeHalf
      ) {
        continue;
      }
      const a = rowA + ix;
      const b = a + 1;
      const c = rowB + ix;
      const d = c + 1;
      // Alternating diagonal split keyed to even-aligned integer grid indices (invariant across 2*step snaps)
      if (((gx + gz) & 1) === 0) {
        indices[iPtr++] = a;
        indices[iPtr++] = c;
        indices[iPtr++] = b;
        indices[iPtr++] = b;
        indices[iPtr++] = c;
        indices[iPtr++] = d;
      } else {
        indices[iPtr++] = a;
        indices[iPtr++] = c;
        indices[iPtr++] = d;
        indices[iPtr++] = a;
        indices[iPtr++] = d;
        indices[iPtr++] = b;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(new THREE.BufferAttribute(indices.subarray(0, iPtr), 1));
  return geo;
}

function findScenicStart(): { x: number; z: number; yaw: number; pitch: number; altitude: number } {
  let bestX = 24;
  let bestZ = 18;
  let bestScore = -Infinity;

  const sunYaw = Math.atan2(-SUN_DIRECTION.x, -SUN_DIRECTION.z);
  const viewYaw = sunYaw - 0.34;
  const fwdX = -Math.sin(viewYaw);
  const fwdZ = -Math.cos(viewYaw);

  for (let ix = -3; ix <= 3; ix++) {
    for (let iz = -3; iz <= 3; iz++) {
      const cx = ix * 38 + 12;
      const cz = iz * 38 - 10;
      const hHere = getDesertHeight(cx, cz);
      const hAhead = getDesertHeight(cx + fwdX * 55, cz + fwdZ * 55);
      const hFar = getDesertHeight(cx + fwdX * 140, cz + fwdZ * 140);
      const vistaOpenness = (hHere - hAhead) * 1.4 + Math.max(0, hFar - hAhead) * 0.55;
      const score = hHere * 0.55 + vistaOpenness;
      if (score > bestScore) {
        bestScore = score;
        bestX = cx;
        bestZ = cz;
      }
    }
  }

  return {
    x: bestX,
    z: bestZ,
    yaw: viewYaw,
    pitch: -0.055,
    altitude: 7.2,
  };
}

export function createDesertScene(
  container: HTMLDivElement,
  onWebGLUnavailable: () => void,
  onContextLostChange?: (lost: boolean) => void
): DesertSceneController {
  const isSoftwareGl = detectSoftwareWebGL();
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
  } catch {
    onWebGLUnavailable();
    return {
      setDrifting: () => {},
      setCameraMode: () => {},
      setOnFootstep: () => {},
      setOnWindChange: () => {},
      setTimeOfDay: () => {},
      resetView: () => {},
      dispose: () => {},
    };
  }

  const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // ACES Filmic tone mapping applies ONLY to standard/physical character materials
  // (existing sky, terrain, and dust shaders already have toneMapped: false).
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = false;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1f1928);

  // Subtle environment reflections for forged brass clasps, pewter canteen, cornea eyes, and leather
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const roomEnv = new RoomEnvironment();
  const envTex = pmremGenerator.fromScene(roomEnv, 0.04).texture;
  roomEnv.dispose();
  scene.environment = envTex;
  scene.environmentIntensity = 0.24;
  pmremGenerator.dispose();

  // Warm/cool dusk 3-point lighting rig matched strictly to SUN_DIRECTION
  const sunKeyLight = new THREE.DirectionalLight(0xff8440, 2.35);
  sunKeyLight.position.copy(_sunVec).multiplyScalar(40);
  scene.add(sunKeyLight);
  scene.add(sunKeyLight.target);

  const twilightHemi = new THREE.HemisphereLight(0x63619c, 0x7c482e, 0.82);
  scene.add(twilightHemi);

  const antiSunRim = new THREE.DirectionalLight(0x9e5d6b, 0.48);
  antiSunRim.position.set(-_sunVec.x * 24, 12, -_sunVec.z * 24);
  scene.add(antiSunRim);
  scene.add(antiSunRim.target);

  const camera = new THREE.PerspectiveCamera(
    CAMERA_CONFIG.fovDeg,
    (container.clientWidth || window.innerWidth) / Math.max(container.clientHeight || window.innerHeight, 1),
    CAMERA_CONFIG.nearMeters,
    CAMERA_CONFIG.farMeters
  );

  const textures: DesertTextureSet = createDesertTextures(renderer);
  const sandTracks = createSandTrackField();
  const wind = createDesertWind();

  const tod = createTimeOfDayState();
  let targetTimeHour = DEFAULT_TIME_HOUR;
  let currentTimeHour = DEFAULT_TIME_HOUR;

  // Shared uniform objects avoid redundant per-frame updates across sky, clipmaps, and particle layers
  const sharedSunUniform = { value: tod.sunDir.clone() };
  const sharedMoonUniform = { value: tod.moonDir.clone() };
  const sharedLightUniform = { value: tod.lightDir.clone() };
  const sharedNightUniform = { value: tod.nightAmount };
  const sharedMoonAmountUniform = { value: tod.moonAmount };
  const sharedExposureUniform = { value: tod.exposure };
  const sharedSkyUniforms = {
    uZenithCol: { value: tod.zenithCol.clone() },
    uUpperSkyCol: { value: tod.upperSkyCol.clone() },
    uMidSkyCol: { value: tod.midSkyCol.clone() },
    uWarmHorizonCol: { value: tod.warmHorizonCol.clone() },
    uAntiHorizonCol: { value: tod.antiHorizonCol.clone() },
    uVenusCol: { value: tod.venusCol.clone() },
    uSolarHorizonCol: { value: tod.solarHorizonCol.clone() },
    uEarthShadowCol: { value: tod.earthShadowCol.clone() },
    uMieWideCol: { value: tod.mieWideCol.clone() },
    uMieTightCol: { value: tod.mieTightCol.clone() },
    uApronAntiCol: { value: tod.apronAntiCol.clone() },
    uApronSunCol: { value: tod.apronSunCol.clone() },
    uSunDiscLowCol: { value: tod.sunDiscLowCol.clone() },
    uSunDiscHighCol: { value: tod.sunDiscHighCol.clone() },
    uCoronaCol: { value: tod.coronaCol.clone() },
  };
  const sharedCloudUniforms = {
    uCloudCoolCol: { value: tod.cloudCoolCol.clone() },
    uCloudWarmCol: { value: tod.cloudWarmCol.clone() },
    uCloudEdgeCol: { value: tod.cloudEdgeCol.clone() },
    uCloudOpacity: { value: tod.cloudOpacity },
  };
  const sharedTerrainLightUniforms = {
    uDirectLightCol: { value: tod.directLightCol.clone() },
    uSkyFillZenith: { value: tod.skyFillZenith.clone() },
    uSkyFillHorizon: { value: tod.skyFillHorizon.clone() },
    uSandBounceCol: { value: tod.sandBounceCol.clone() },
    uRimScatterCol: { value: tod.rimScatterCol.clone() },
    uGlintCol: { value: tod.glintCol.clone() },
    uFogGlazeCol: { value: tod.fogGlazeCol.clone() },
    uFogDensityScale: { value: tod.fogDensityScale },
  };
  const sharedParticleColorUniforms = {
    uCoolDustCol: { value: tod.coolDustCol.clone() },
    uWarmDustCol: { value: tod.warmDustCol.clone() },
    uShadowGrainCol: { value: tod.shadowGrainCol.clone() },
    uLitGrainCol: { value: tod.litGrainCol.clone() },
    uGrainGlintCol: { value: tod.grainGlintCol.clone() },
    uCoolMoteCol: { value: tod.coolMoteCol.clone() },
    uWarmMoteCol: { value: tod.warmMoteCol.clone() },
    uShadowSlideCol: { value: tod.shadowSlideCol.clone() },
    uWarmSlideCol: { value: tod.warmSlideCol.clone() },
    uSlideGlintCol: { value: tod.slideGlintCol.clone() },
  };

  const sharedTimeUniform = { value: 0 };
  const sharedCamXZUniform = { value: new THREE.Vector2(0, 0) };
  const sharedCamUVUniform = { value: new THREE.Vector2(0, 0) };
  const sharedWindDirUniform = { value: new THREE.Vector2(wind.dirX, wind.dirZ) };
  const sharedWindOffsetUniform = { value: new THREE.Vector2(0, 0) };
  const sharedWindSpeedUniform = { value: wind.speed };
  const sharedWindGustUniform = { value: wind.gust };

  // Per-visit randomized celestial & weather state (re-rolled freshly on load and Reset)
  const sharedSkySeedUniform = { value: new THREE.Vector3() };
  const sharedSkySeed2Uniform = { value: new THREE.Vector4() };
  const sharedCloudSeedUniform = { value: new THREE.Vector2() };
  const sharedCloudBiasUniform = { value: 0 };
  const sharedSkyMoodUniform = { value: new THREE.Vector4() };
  let cloudBaseBias = 0;
  let cloudBreathPhase = 0;

  function updateCloudWeather(elapsed: number) {
    // Subtle slow breathing of desert cloud coverage over minutes
    sharedCloudBiasUniform.value = cloudBaseBias + Math.sin(elapsed * 0.022 + cloudBreathPhase) * 0.014;
  }

  function randomizeSkyState(elapsed = 0) {
    sharedSkySeedUniform.value.set(
      Math.random() * 900 + 20,
      Math.random() * 900 + 20,
      Math.random() * 900 + 20
    );
    sharedSkySeed2Uniform.value.set(
      Math.random() * 100 + 1,
      Math.random() * 100 + 1,
      Math.random() * 100 + 1,
      Math.random() * 100 + 1
    );
    sharedCloudSeedUniform.value.set(
      (Math.random() - 0.5) * 420,
      (Math.random() - 0.5) * 420
    );
    // Ranges from lush scattered cumulus (-0.044) to crystal-clear starry desert night (+0.046)
    cloudBaseBias = -0.044 + Math.random() * 0.090;
    cloudBreathPhase = Math.random() * Math.PI * 2;
    sharedSkyMoodUniform.value.set(
      Math.random(),                          // x: airglow hue & strength
      (Math.random() > 0.5 ? 1 : -1) * (0.45 + Math.random() * 0.65), // y: Venus side & spread
      (Math.random() - 0.5) * 2.0,            // z: zodiacal lean & ring roll variation
      Math.random()                           // w: Milky Way silver-blue <-> honey-amber shift
    );
    updateCloudWeather(elapsed);
  }
  let nightCycleArmed = false;
  let sawNightThisCycle = false;
  randomizeSkyState(0);

  // 1. Procedural Dynamic Atmospheric Sky Dome
  const skyGeo = new THREE.SphereGeometry(SKY_CONFIG.domeRadiusMeters, 48, 28);
  const skyMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: sharedSunUniform,
      uMoonDir: sharedMoonUniform,
      uNightAmount: sharedNightUniform,
      uMoonAmount: sharedMoonAmountUniform,
      uExposure: sharedExposureUniform,
      uTime: sharedTimeUniform,
      uWindDir: sharedWindDirUniform,
      uWindOffset: sharedWindOffsetUniform,
      uWindSpeed: sharedWindSpeedUniform,
      uWindGust: sharedWindGustUniform,
      uSkySeed: sharedSkySeedUniform,
      uSkySeed2: sharedSkySeed2Uniform,
      uCloudSeed: sharedCloudSeedUniform,
      uCloudBias: sharedCloudBiasUniform,
      uSkyMood: sharedSkyMoodUniform,
      ...sharedSkyUniforms,
      ...sharedCloudUniforms,
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  // Render sky AFTER opaque terrain so hardware Early-Z skips 60%-70% of occluded sky pixels
  skyMesh.renderOrder = 8;
  scene.add(skyMesh);

  // 2. 7-Level World-Space Snapped GPU Geometry Clipmap split into 4 frustum-culled quadrants
  const coreQuadGeos = QUADRANT_SPECS.map((spec) => buildClipmapQuadrantGeometry(spec, 0));
  const ringQuadGeos = QUADRANT_SPECS.map((spec) => buildClipmapQuadrantGeometry(spec, CLIP_HOLE_HALF));
  const clipMaterials: THREE.ShaderMaterial[] = [];
  const clipQuadMeshes: THREE.Mesh[][] = [];

  for (let k = 0; k < CLIP_LEVELS; k++) {
    const cellStep = CLIP_BASE_STEP * Math.pow(2, k);
    const hasParent = k < CLIP_LEVELS - 1 ? 1.0 : 0.0;

    const uniforms: Record<string, THREE.IUniform> = {
      uSunDir: sharedSunUniform,
      uMoonDir: sharedMoonUniform,
      uLightDir: sharedLightUniform,
      uNightAmount: sharedNightUniform,
      uMoonAmount: sharedMoonAmountUniform,
      uExposure: sharedExposureUniform,
      uTime: sharedTimeUniform,
      uTerrainOffset: { value: new THREE.Vector2(0, 0) },
      uSnapUV: { value: new THREE.Vector2(0, 0) },
      uCamXZ: sharedCamXZUniform,
      uCamUV: sharedCamUVUniform,
      uCellStep: { value: cellStep },
      uHasParent: { value: hasParent },
      uPrimaryRippleMap: { value: textures.primaryRippleMap },
      uSecondaryRippleMap: { value: textures.secondaryRippleMap },
      uGrainDetailMap: { value: textures.grainDetailMap },
      uSandColorMap: { value: textures.sandColorMap },
      ...sharedSkyUniforms,
      ...sharedTerrainLightUniforms,
    };
    const defines: Record<string, number> = {};
    if (k > 0) {
      uniforms.uCutoutRect = { value: new THREE.Vector4(0, 0, 0, 0) };
      defines.ENABLE_CUTOUT = 1;
    }
    // Track window is 16m x 16m -> fits completely inside clipmap levels 0 and 1.
    // Skipping track uniforms/branching on levels 2..6 saves ALU across the vast horizon.
    if (k <= 1) {
      uniforms.uTrackMap = { value: sandTracks.texture };
      uniforms.uTrackMask = { value: sandTracks.maskTexture };
      uniforms.uTrackCenter = { value: sandTracks.center };
      uniforms.uTrackSpan = { value: TRACK_WORLD_SPAN };
      uniforms.uTrackTexel = { value: 1.0 / TRACK_RES };
      uniforms.uTrackRelief = { value: TRACK_RELIEF_METERS };
      defines.ENABLE_TRACKS = 1;
    }

    const mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: TERRAIN_VERTEX_SHADER,
      fragmentShader: TERRAIN_FRAGMENT_SHADER,
      defines: Object.keys(defines).length > 0 ? defines : undefined,
      uniforms,
      toneMapped: false,
    });
    clipMaterials.push(mat);

    const geos = k === 0 ? coreQuadGeos : ringQuadGeos;
    const meshes: THREE.Mesh[] = [];
    for (let q = 0; q < 4; q++) {
      const mesh = new THREE.Mesh(geos[q], mat);
      mesh.frustumCulled = false; // Culled per-quadrant against exact world-space bounds in applyCameraTransform
      mesh.renderOrder = k;
      scene.add(mesh);
      meshes.push(mesh);
    }
    clipQuadMeshes.push(meshes);
  }

  // 3. Infinite Wind-Blown Sand & Dust Spindrift Sheets
  const dustCount = PARTICLE_CONFIG.windDriftSheets.count;
  const dustSpan = PARTICLE_CONFIG.windDriftSheets.spanMeters;
  const dustPositions = new Float32Array(dustCount * 3);
  const dustSeeds = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    dustSeeds[i * 3] = ((i * 0.7548776662) % 1 + 1) % 1;
    dustSeeds[i * 3 + 1] = ((i * 0.3819660112) % 1 + 1) % 1;
    dustSeeds[i * 3 + 2] = ((i * 0.5698402909) % 1 + 1) % 1;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dustSeeds, 3));
  const dustMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: WIND_DRIFT_VERTEX_SHADER,
    fragmentShader: WIND_DRIFT_FRAGMENT_SHADER,
    uniforms: {
      uTime: sharedTimeUniform,
      uCamXZ: sharedCamXZUniform,
      uSpan: { value: dustSpan },
      uPixelRatio: { value: pixelRatio },
      uSunDir: sharedLightUniform,
      uWindOffset: sharedWindOffsetUniform,
      uWindGust: sharedWindGustUniform,
      uSpriteMap: { value: textures.dustSpriteMap },
      uCoolDustCol: sharedParticleColorUniforms.uCoolDustCol,
      uWarmDustCol: sharedParticleColorUniforms.uWarmDustCol,
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    toneMapped: false,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  dustPoints.frustumCulled = false;
  dustPoints.renderOrder = 10;
  scene.add(dustPoints);

  // 3b. Wind-Blown Air Sand Grains (plume-clustered, motion-streaked along live wind, dusk-lit)
  const sandGrainCount = PARTICLE_CONFIG.airSandGrains.count;
  const sandGrainSpan = PARTICLE_CONFIG.airSandGrains.spanMeters;
  const grainSheetPositions = new Float32Array(sandGrainCount * 3);
  const grainSheetSeeds = new Float32Array(sandGrainCount * 4);
  for (let i = 0; i < sandGrainCount; i++) {
    const i4 = i * 4;
    grainSheetSeeds[i4] = ((i * 0.7548776662) % 1 + 1) % 1;
    grainSheetSeeds[i4 + 1] = ((i * 0.3819660112) % 1 + 1) % 1;
    grainSheetSeeds[i4 + 2] = ((i * 0.5698402909) % 1 + 1) % 1;
    grainSheetSeeds[i4 + 3] = ((i * 0.6180339887) % 1 + 1) % 1;
  }
  const grainSheetGeo = new THREE.BufferGeometry();
  grainSheetGeo.setAttribute('position', new THREE.BufferAttribute(grainSheetPositions, 3));
  grainSheetGeo.setAttribute('aSeed', new THREE.BufferAttribute(grainSheetSeeds, 4));
  const grainSheetMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SAND_GRAIN_VERTEX_SHADER,
    fragmentShader: SAND_GRAIN_FRAGMENT_SHADER,
    uniforms: {
      uTime: sharedTimeUniform,
      uCamXZ: sharedCamXZUniform,
      uSpan: { value: sandGrainSpan },
      uPixelRatio: { value: pixelRatio },
      uSunDir: sharedLightUniform,
      uWindDir: sharedWindDirUniform,
      uWindOffset: sharedWindOffsetUniform,
      uWindSpeed: sharedWindSpeedUniform,
      uWindGust: sharedWindGustUniform,
      uShadowGrainCol: sharedParticleColorUniforms.uShadowGrainCol,
      uLitGrainCol: sharedParticleColorUniforms.uLitGrainCol,
      uGrainGlintCol: sharedParticleColorUniforms.uGrainGlintCol,
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    toneMapped: false,
  });
  const grainSheetPoints = new THREE.Points(grainSheetGeo, grainSheetMat);
  grainSheetPoints.frustumCulled = false;
  grainSheetPoints.renderOrder = 11;
  scene.add(grainSheetPoints);

  // 3b-2. Luminous Floating Dusk Dust Motes (slow eddies, warm forward-scatter bokeh)
  const dustMoteCount = PARTICLE_CONFIG.floatingDustMotes.count;
  const dustMoteSpan = PARTICLE_CONFIG.floatingDustMotes.spanMeters;
  const motePositions = new Float32Array(dustMoteCount * 3);
  const moteSeeds = new Float32Array(dustMoteCount * 4);
  for (let i = 0; i < dustMoteCount; i++) {
    const i4 = i * 4;
    moteSeeds[i4] = ((i * 0.6180339887 + 0.07) % 1 + 1) % 1;
    moteSeeds[i4 + 1] = ((i * 0.4142135623 + 0.21) % 1 + 1) % 1;
    moteSeeds[i4 + 2] = ((i * 0.7320508075 + 0.53) % 1 + 1) % 1;
    moteSeeds[i4 + 3] = ((i * 0.2718281828 + 0.31) % 1 + 1) % 1;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeeds, 4));
  const moteMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: DUST_MOTE_VERTEX_SHADER,
    fragmentShader: DUST_MOTE_FRAGMENT_SHADER,
    uniforms: {
      uTime: sharedTimeUniform,
      uCamXZ: sharedCamXZUniform,
      uSpan: { value: dustMoteSpan },
      uPixelRatio: { value: pixelRatio },
      uSunDir: sharedLightUniform,
      uWindDir: sharedWindDirUniform,
      uWindOffset: sharedWindOffsetUniform,
      uWindSpeed: sharedWindSpeedUniform,
      uWindGust: sharedWindGustUniform,
      uCoolMoteCol: sharedParticleColorUniforms.uCoolMoteCol,
      uWarmMoteCol: sharedParticleColorUniforms.uWarmMoteCol,
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    toneMapped: false,
  });
  const motePoints = new THREE.Points(moteGeo, moteMat);
  motePoints.frustumCulled = false;
  motePoints.renderOrder = 12;
  scene.add(motePoints);

  // 3c. Terrain-Hugging Downhill Sand-Slide Cascades (real steepest-descent flow on dune slopes)
  const sandSlideCount = PARTICLE_CONFIG.sandSlideCascades.count;
  const sandSlideSpan = PARTICLE_CONFIG.sandSlideCascades.spanMeters;
  const slidePositions = new Float32Array(sandSlideCount * 3);
  const slideSeeds = new Float32Array(sandSlideCount * 4);
  for (let i = 0; i < sandSlideCount; i++) {
    const i4 = i * 4;
    slideSeeds[i4] = ((i * 0.6823278038 + 0.13) % 1 + 1) % 1;
    slideSeeds[i4 + 1] = ((i * 0.4655712319 + 0.37) % 1 + 1) % 1;
    slideSeeds[i4 + 2] = ((i * 0.3176721962 + 0.71) % 1 + 1) % 1;
    slideSeeds[i4 + 3] = ((i * 0.8191725134 + 0.29) % 1 + 1) % 1;
  }
  const slideGeo = new THREE.BufferGeometry();
  slideGeo.setAttribute('position', new THREE.BufferAttribute(slidePositions, 3));
  slideGeo.setAttribute('aSeed', new THREE.BufferAttribute(slideSeeds, 4));
  const slideMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SAND_SLIDE_VERTEX_SHADER,
    fragmentShader: SAND_SLIDE_FRAGMENT_SHADER,
    uniforms: {
      uTime: sharedTimeUniform,
      uCamXZ: sharedCamXZUniform,
      uSpan: { value: sandSlideSpan },
      uPixelRatio: { value: pixelRatio },
      uSunDir: sharedLightUniform,
      uWindDir: sharedWindDirUniform,
      uWindSpeed: sharedWindSpeedUniform,
      uWindGust: sharedWindGustUniform,
      uShadowSlideCol: sharedParticleColorUniforms.uShadowSlideCol,
      uWarmSlideCol: sharedParticleColorUniforms.uWarmSlideCol,
      uSlideGlintCol: sharedParticleColorUniforms.uSlideGlintCol,
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    toneMapped: false,
  });
  const slidePoints = new THREE.Points(slideGeo, slideMat);
  slidePoints.frustumCulled = false;
  slidePoints.renderOrder = 10;
  scene.add(slidePoints);

  // 4. Realistic Procedural Human Traveler + Terrain Shadow / Footprints / Puffs
  const charTextures = createCharacterTextures(renderer);
  const human = createHumanBody(charTextures);
  scene.add(human.root);

  const effects = createDesertCharacterEffects(charTextures.footprintMap, textures.dustSpriteMap);
  scene.add(effects.group);

  function syncTimeOfDayUniforms(hour: number, elapsed = 0): void {
    evaluateTimeOfDay(hour, tod);
    if (tod.nightAmount <= 0.005) {
      if (sawNightThisCycle) {
        nightCycleArmed = true;
        sawNightThisCycle = false;
      }
    } else {
      if (nightCycleArmed) {
        randomizeSkyState(elapsed);
        nightCycleArmed = false;
      }
      sawNightThisCycle = true;
    }
    sharedSunUniform.value.copy(tod.sunDir);
    sharedMoonUniform.value.copy(tod.moonDir);
    sharedLightUniform.value.copy(tod.lightDir);
    sharedNightUniform.value = tod.nightAmount;
    sharedMoonAmountUniform.value = tod.moonAmount;
    sharedExposureUniform.value = tod.exposure;

    sharedSkyUniforms.uZenithCol.value.copy(tod.zenithCol);
    sharedSkyUniforms.uUpperSkyCol.value.copy(tod.upperSkyCol);
    sharedSkyUniforms.uMidSkyCol.value.copy(tod.midSkyCol);
    sharedSkyUniforms.uWarmHorizonCol.value.copy(tod.warmHorizonCol);
    sharedSkyUniforms.uAntiHorizonCol.value.copy(tod.antiHorizonCol);
    sharedSkyUniforms.uVenusCol.value.copy(tod.venusCol);
    sharedSkyUniforms.uSolarHorizonCol.value.copy(tod.solarHorizonCol);
    sharedSkyUniforms.uEarthShadowCol.value.copy(tod.earthShadowCol);
    sharedSkyUniforms.uMieWideCol.value.copy(tod.mieWideCol);
    sharedSkyUniforms.uMieTightCol.value.copy(tod.mieTightCol);
    sharedSkyUniforms.uApronAntiCol.value.copy(tod.apronAntiCol);
    sharedSkyUniforms.uApronSunCol.value.copy(tod.apronSunCol);
    sharedSkyUniforms.uSunDiscLowCol.value.copy(tod.sunDiscLowCol);
    sharedSkyUniforms.uSunDiscHighCol.value.copy(tod.sunDiscHighCol);
    sharedSkyUniforms.uCoronaCol.value.copy(tod.coronaCol);

    sharedCloudUniforms.uCloudCoolCol.value.copy(tod.cloudCoolCol);
    sharedCloudUniforms.uCloudWarmCol.value.copy(tod.cloudWarmCol);
    sharedCloudUniforms.uCloudEdgeCol.value.copy(tod.cloudEdgeCol);
    sharedCloudUniforms.uCloudOpacity.value = tod.cloudOpacity;

    sharedTerrainLightUniforms.uDirectLightCol.value.copy(tod.directLightCol);
    sharedTerrainLightUniforms.uSkyFillZenith.value.copy(tod.skyFillZenith);
    sharedTerrainLightUniforms.uSkyFillHorizon.value.copy(tod.skyFillHorizon);
    sharedTerrainLightUniforms.uSandBounceCol.value.copy(tod.sandBounceCol);
    sharedTerrainLightUniforms.uRimScatterCol.value.copy(tod.rimScatterCol);
    sharedTerrainLightUniforms.uGlintCol.value.copy(tod.glintCol);
    sharedTerrainLightUniforms.uFogGlazeCol.value.copy(tod.fogGlazeCol);
    sharedTerrainLightUniforms.uFogDensityScale.value = tod.fogDensityScale;

    sharedParticleColorUniforms.uCoolDustCol.value.copy(tod.coolDustCol);
    sharedParticleColorUniforms.uWarmDustCol.value.copy(tod.warmDustCol);
    sharedParticleColorUniforms.uShadowGrainCol.value.copy(tod.shadowGrainCol);
    sharedParticleColorUniforms.uLitGrainCol.value.copy(tod.litGrainCol);
    sharedParticleColorUniforms.uGrainGlintCol.value.copy(tod.grainGlintCol);
    sharedParticleColorUniforms.uCoolMoteCol.value.copy(tod.coolMoteCol);
    sharedParticleColorUniforms.uWarmMoteCol.value.copy(tod.warmMoteCol);
    sharedParticleColorUniforms.uShadowSlideCol.value.copy(tod.shadowSlideCol);
    sharedParticleColorUniforms.uWarmSlideCol.value.copy(tod.warmSlideCol);
    sharedParticleColorUniforms.uSlideGlintCol.value.copy(tod.slideGlintCol);

    sunKeyLight.color.copy(tod.keyColor);
    sunKeyLight.intensity = tod.keyIntensity;
    twilightHemi.color.copy(tod.hemiSkyColor);
    twilightHemi.groundColor.copy(tod.hemiGroundColor);
    twilightHemi.intensity = tod.hemiIntensity;
    antiSunRim.color.copy(tod.rimColor);
    antiSunRim.intensity = tod.rimIntensity;
    scene.environmentIntensity = tod.envIntensity;
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(tod.bgColor);
    }
    renderer.toneMappingExposure = tod.exposure;

    effects.setTimeLighting(tod);
  }
  syncTimeOfDayUniforms(currentTimeHour);

  const shadowCapsules: ShadowCapsule[] = Array.from({ length: 2 }, () => ({
    ax: 0,
    ay: 0,
    az: 0,
    bx: 0,
    by: 0,
    bz: 0,
    r: 0.1,
  }));

  const startPose = findScenicStart();
  let cameraMode: CameraMode = 'third-person';
  let onFootstepCb: ((intensity: number) => void) | null = null;
  let onWindChangeCb: ((speed: number, gust: number) => void) | null = null;

  // Player kinematic state (ground-locked on exact rendered dune triangles)
  let playerX = startPose.x;
  let playerZ = startPose.z;
  let playerY = sampleRenderedTerrainHeight(playerX, playerZ);
  let playerVelX = 0;
  let playerVelZ = 0;
  let playerVelY = 0;
  let playerGrounded = true;
  let playerYaw = startPose.yaw + 0.12;
  let prevPlayerYaw = playerYaw;
  let jumpBuffer = 0;
  let prevSpacePressed = false;
  let lastFurrowX = playerX;
  let lastFurrowZ = playerZ;
  let landingImpactVel = 0;

  // Third-person orbit camera state (slightly right-of-shoulder cinematic framing)
  let tpOrbitYaw = startPose.yaw - 0.12;
  let tpTargetOrbitYaw = tpOrbitYaw;
  let tpOrbitPitch = 0.2;
  let tpTargetOrbitPitch = 0.2;
  let tpDistance = 3.95;
  let tpTargetDistance = 3.95;

  // First-person eye-level camera state
  let fpYaw = startPose.yaw - 0.12;
  let fpTargetYaw = fpYaw;
  let fpPitch = -0.02;
  let fpTargetPitch = -0.02;
  let fpBobPhase = 0;
  let fpBobAmp = 0;
  let fpLandingDip = 0;

  // Aerial free-glide camera state (preserved mode)
  let posX = startPose.x;
  let posZ = startPose.z;
  let velX = 0;
  let velZ = 0;
  let targetYaw = startPose.yaw;
  let currentYaw = startPose.yaw;
  let targetPitch = startPose.pitch;
  let currentPitch = startPose.pitch;
  let targetAltitude = startPose.altitude;
  let currentAltitude = startPose.altitude;
  let currentCamY = getDesertHeight(posX, posZ) + currentAltitude;

  let drifting = !prefersReducedMotion;
  let elapsedTime = 0;
  let lastFrameMs = performance.now();
  let disposed = false;
  let frameId = 0;
  let contextLost = false;

  const keys = new Set<string>();
  let isDragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let activePinchDist: number | null = null;

  // Initialize character, crisp standing two-foot prints & shadow pose immediately on frame 0
  const initCos = Math.cos(playerYaw);
  const initSin = Math.sin(playerYaw);
  sandTracks.stampFootstep(playerX - 0.17 * initCos, playerZ + 0.17 * initSin, playerYaw, true, 0.56, true);
  sandTracks.stampFootstep(playerX + 0.17 * initCos, playerZ - 0.17 * initSin, playerYaw, false, 0.56, true);
  sandTracks.update(playerX, playerZ, 0);
  human.update({
    dt: 0.016,
    elapsed: 0,
    worldX: playerX,
    worldY: playerY,
    worldZ: playerZ,
    yaw: playerYaw,
    speed: 0,
    maxRunSpeed: 5.8,
    turnRate: 0,
    slopeAhead: 0,
    isGrounded: true,
    verticalVel: 0,
    velX: 0,
    velZ: 0,
  });
  const initCapCount = human.getShadowCapsules(shadowCapsules);
  human.getLeftFootWorld(_footL);
  human.getRightFootWorld(_footR);
  effects.updateShadow(playerX, playerZ, shadowCapsules, initCapCount, _footL, _footR);

  // Set initial third-person camera position cleanly with zero jump on mount
  const initSinY = Math.sin(tpOrbitYaw);
  const initCosY = Math.cos(tpOrbitYaw);
  const initCosP = Math.cos(tpOrbitPitch);
  const initSinP = Math.sin(tpOrbitPitch);
  _lookTarget.set(playerX + initCosY * 0.14, playerY + 0.94, playerZ - initSinY * 0.14);
  _camLookCur.copy(_lookTarget);
  const initCamX = _lookTarget.x + initSinY * initCosP * tpDistance;
  const initCamZ = _lookTarget.z + initCosY * initCosP * tpDistance;
  camera.position.set(
    initCamX,
    Math.max(sampleRenderedTerrainHeight(initCamX, initCamZ) + 0.52, _lookTarget.y + initSinP * tpDistance + 0.18),
    initCamZ
  );
  camera.lookAt(_camLookCur);

  function applyCameraTransform(): void {
    skyMesh.position.copy(camera.position);

    camera.updateMatrixWorld();
    _projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreenMatrix);

    // Project camera into wind-aligned coordinates (u, v) and snap every clipmap level
    // strictly to multiples of (2 * cellStep) so vertices NEVER slide over terrain curves.
    const refX = camera.position.x;
    const refZ = camera.position.z;
    const camU = refX * WIND_UX + refZ * WIND_UZ;
    const camV = refX * WIND_PX + refZ * WIND_PZ;
    let prevMinU = 0;
    let prevMinV = 0;
    let prevMaxU = 0;
    let prevMaxV = 0;

    sharedCamXZUniform.value.set(refX, refZ);
    sharedCamUVUniform.value.set(camU, camV);

    for (let k = 0; k < CLIP_LEVELS; k++) {
      const mat = clipMaterials[k];
      const cellStep = CLIP_CELL_STEPS[k];
      const snapUnit = cellStep * 2.0;
      const snapU = Math.round(camU / snapUnit) * snapUnit;
      const snapV = Math.round(camV / snapUnit) * snapUnit;
      const offX = snapU * WIND_UX + snapV * WIND_PX;
      const offZ = snapU * WIND_UZ + snapV * WIND_PZ;

      mat.uniforms.uTerrainOffset.value.set(offX, offZ);
      mat.uniforms.uSnapUV.value.set(snapU, snapV);

      if (k > 0) {
        // Inset cutout slightly by 0.25 child cells so floating-point precision can never leave a 1px pinhole seam
        const pad = cellStep * 0.125;
        mat.uniforms.uCutoutRect.value.set(prevMinU + pad, prevMinV + pad, prevMaxU - pad, prevMaxV - pad);
      }

      // Frustum-cull each of the 4 wind-aligned quadrants against its precomputed local world-space AABB
      const meshes = clipQuadMeshes[k];
      const quadOffsets = CLIP_QUAD_OFFSETS[k];
      for (let q = 0; q < 4; q++) {
        const qo = quadOffsets[q];
        _quadBox.min.set(qo.minX + offX, -4.0, qo.minZ + offZ);
        _quadBox.max.set(qo.maxX + offX, 72.0, qo.maxZ + offZ);
        meshes[q].visible = _frustum.intersectsBox(_quadBox);
      }

      const halfExtent = CLIP_HALF_N * cellStep;
      prevMinU = snapU - halfExtent;
      prevMinV = snapV - halfExtent;
      prevMaxU = snapU + halfExtent;
      prevMaxV = snapV + halfExtent;
    }
  }

  applyCameraTransform();

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  const dom = renderer.domElement;
  dom.style.cursor = 'grab';
  dom.style.touchAction = 'none';

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    isDragging = true;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    dom.style.cursor = 'grabbing';
    dom.setPointerCapture?.(e.pointerId);
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;

    if (cameraMode === 'third-person') {
      const sens = 0.0046;
      tpTargetOrbitYaw -= dx * sens;
      tpTargetOrbitPitch = THREE.MathUtils.clamp(tpTargetOrbitPitch + dy * sens, -0.34, 0.98);
    } else if (cameraMode === 'first-person') {
      const sens = 0.0038;
      fpTargetYaw -= dx * sens;
      fpTargetPitch = THREE.MathUtils.clamp(fpTargetPitch - dy * sens, -1.24, 1.38);
    } else {
      const sens = 0.0032;
      targetYaw -= dx * sens;
      targetPitch = THREE.MathUtils.clamp(targetPitch - dy * sens, -0.78, 0.92);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!isDragging) return;
    isDragging = false;
    dom.style.cursor = 'grab';
    dom.releasePointerCapture?.(e.pointerId);
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (cameraMode === 'first-person') return;
    const zoomFactor = Math.exp(e.deltaY * 0.0012);
    if (cameraMode === 'third-person') {
      tpTargetDistance = THREE.MathUtils.clamp(tpTargetDistance * zoomFactor, 1.4, 14.5);
    } else {
      targetAltitude = THREE.MathUtils.clamp(targetAltitude * zoomFactor, 1.5, 62.0);
    }
  };

  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length === 2) {
      if (cameraMode === 'first-person') return;
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (activePinchDist !== null && dist > 10) {
        const scale = activePinchDist / dist;
        if (cameraMode === 'third-person') {
          tpTargetDistance = THREE.MathUtils.clamp(tpTargetDistance * scale, 1.4, 14.5);
        } else {
          targetAltitude = THREE.MathUtils.clamp(targetAltitude * scale, 1.5, 62.0);
        }
      }
      activePinchDist = dist;
    }
  };

  const onTouchEnd = () => {
    activePinchDist = null;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    if (
      code === 'KeyW' ||
      code === 'KeyA' ||
      code === 'KeyS' ||
      code === 'KeyD' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'ShiftLeft' ||
      code === 'ShiftRight' ||
      code === 'Space' ||
      code === 'KeyQ' ||
      code === 'KeyE'
    ) {
      if (code === 'Space' && (cameraMode === 'third-person' || cameraMode === 'first-person')) {
        e.preventDefault();
        if (!prevSpacePressed) {
          jumpBuffer = 0.16;
        }
        prevSpacePressed = true;
      }
      keys.add(code);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'Space') prevSpacePressed = false;
    keys.delete(e.code);
  };

  const onResize = () => {
    if (disposed) return;
    const w = container.clientWidth || window.innerWidth;
    const h = Math.max(container.clientHeight || window.innerHeight, 1);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    onContextLostChange?.(true);
  };

  const onContextRestored = () => {
    contextLost = false;
    onContextLostChange?.(false);
    scheduleNext();
  };

  dom.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  dom.addEventListener('wheel', onWheel, { passive: false });
  dom.addEventListener('touchmove', onTouchMove, { passive: true });
  dom.addEventListener('touchend', onTouchEnd);
  dom.addEventListener('webglcontextlost', onContextLost);
  dom.addEventListener('webglcontextrestored', onContextRestored);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('resize', onResize);

  function afterDraw(cb: () => void): void {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 5);
  }

  function scheduleNext(): void {
    if (disposed || contextLost) return;
    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = window.requestAnimationFrame(tick);
    }
  }

  function tick(): void {
    if (disposed || contextLost) return;

    const now = performance.now();
    const dt = Math.min((now - lastFrameMs) / 1000, 0.06);
    lastFrameMs = now;
    elapsedTime += dt;
    wind.update(elapsedTime, dt);
    onWindChangeCb?.(wind.speed, wind.gust);

    if (Math.abs(targetTimeHour - currentTimeHour) > 0.0004) {
      currentTimeHour = THREE.MathUtils.damp(currentTimeHour, targetTimeHour, 14, dt);
      if (Math.abs(targetTimeHour - currentTimeHour) <= 0.0004) {
        currentTimeHour = targetTimeHour;
      }
      syncTimeOfDayUniforms(currentTimeHour, elapsedTime);
    }

    let moveF = 0;
    let moveR = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;
    const isSprinting = keys.has('ShiftLeft') || keys.has('ShiftRight');

    if (cameraMode === 'third-person' || cameraMode === 'first-person') {
      const isFirstPerson = cameraMode === 'first-person';
      human.root.visible = !isFirstPerson;
      effects.setVisible(true);

      // Update first-person look orientation smoothly before movement basis
      if (isFirstPerson) {
        fpYaw = dampAngle(fpYaw, fpTargetYaw, 16, dt);
        fpPitch = THREE.MathUtils.damp(fpPitch, fpTargetPitch, 16, dt);
      }

      const activeLookYaw = isFirstPerson ? fpYaw : tpOrbitYaw;
      // Move traveler relative to active camera horizontal facing direction
      _forward.set(-Math.sin(activeLookYaw), 0, -Math.cos(activeLookYaw)).normalize();
      _right.crossVectors(_forward, _worldUp).normalize();

      const groundHere = sampleRenderedTerrainHeight(playerX, playerZ, camera.position.x, camera.position.z);
      const fwdX = -Math.sin(playerYaw);
      const fwdZ = -Math.cos(playerYaw);
      const groundAhead = sampleRenderedTerrainHeight(
        playerX + fwdX * 1.1,
        playerZ + fwdZ * 1.1,
        camera.position.x,
        camera.position.z
      );
      const slopeAhead = (groundAhead - groundHere) / 1.1;

      const maxWalk = MOVEMENT_CONFIG.walkSpeedMps;
      const maxRun = MOVEMENT_CONFIG.runSpeedMps;
      // Gently slow steep uphill climbs and add subtle organic tailwind/headwind resistance
      const slopeSpeedScale = THREE.MathUtils.clamp(1.0 - slopeAhead * 0.42, 0.68, 1.15);
      const targetSpeed = (isSprinting ? maxRun : maxWalk) * slopeSpeedScale;

      let desiredVX = 0;
      let desiredVZ = 0;
      const hasMove = moveF !== 0 || moveR !== 0;

      if (hasMove) {
        const invLen = 1 / Math.hypot(moveF, moveR);
        const dirX = (_forward.x * moveF + _right.x * moveR) * invLen;
        const dirZ = (_forward.z * moveF + _right.z * moveR) * invLen;
        const windAlign = dirX * wind.dirX + dirZ * wind.dirZ;
        const windSpeedScale = 1.0 + windAlign * wind.gust * 0.045;
        desiredVX = dirX * targetSpeed * windSpeedScale;
        desiredVZ = dirZ * targetSpeed * windSpeedScale;

        // Smoothly rotate traveler to face travel direction (or look direction in first-person)
        const targetFacing = isFirstPerson ? fpYaw : Math.atan2(-dirX, -dirZ);
        playerYaw = dampAngle(playerYaw, targetFacing, isFirstPerson ? 14 : 9.5, dt);
      } else if (isFirstPerson) {
        playerYaw = dampAngle(playerYaw, fpYaw, 10, dt);
      }

      const accelLambda = hasMove ? 7.8 : 9.2;
      playerVelX = THREE.MathUtils.damp(playerVelX, desiredVX, accelLambda, dt);
      playerVelZ = THREE.MathUtils.damp(playerVelZ, desiredVZ, accelLambda, dt);

      playerX += playerVelX * dt;
      playerZ += playerVelZ * dt;

      // Vertical jump & gravity physics over undulating dunes
      if (jumpBuffer > 0) jumpBuffer = Math.max(0, jumpBuffer - dt);
      if (playerGrounded && jumpBuffer > 0) {
        playerVelY = 6.2;
        playerGrounded = false;
        jumpBuffer = 0;
        landingImpactVel = 0;
        sandTracks.stampCrater(playerX, playerZ, playerYaw, 0.36, 0.80, 0.54);
        effects.spawnSandBurst(playerX, playerZ, playerVelX, playerVelZ, 18, 0.92, wind.dirX, wind.dirZ, wind.speed);
      }

      const groundNext = sampleRenderedTerrainHeight(playerX, playerZ, camera.position.x, camera.position.z);
      if (!playerGrounded) {
        playerVelY -= 16.5 * dt;
        landingImpactVel = Math.max(landingImpactVel, -playerVelY);
        playerY += playerVelY * dt;
        if (playerY <= groundNext) {
          playerY = groundNext;
          playerGrounded = true;
          const impactPower = THREE.MathUtils.clamp(landingImpactVel / 9.5, 0.45, 1.15);
          if (isFirstPerson) {
            fpLandingDip = Math.min(0.24, impactPower * 0.16);
          }
          sandTracks.stampCrater(
            playerX,
            playerZ,
            playerYaw,
            0.40 + impactPower * 0.14,
            0.94 * impactPower,
            0.66 * impactPower
          );
          effects.spawnSandBurst(playerX, playerZ, playerVelX, playerVelZ, 26, impactPower, wind.dirX, wind.dirZ, wind.speed);
          onFootstepCb?.(Math.min(1, 0.55 + impactPower * 0.45));
          playerVelY = 0;
          landingImpactVel = 0;
        }
      } else {
        // Stay flush on dune crests and troughs
        playerY = groundNext;
        playerVelY = 0;
      }

      const horizSpeed = Math.hypot(playerVelX, playerVelZ);
      let yawDelta = playerYaw - prevPlayerYaw;
      while (yawDelta > Math.PI) yawDelta -= Math.PI * 2;
      while (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      const turnRate = dt > 0.0001 ? yawDelta / dt : 0;
      prevPlayerYaw = playerYaw;

      // Update rolling GPU sand displacement window, downhill avalanche & live wind-driven sand drift
      sandTracks.update(playerX, playerZ, dt, wind.dirX, wind.dirZ, wind.speed, effects.spawnSlidingGrain);

      // Narrow outer heel-drag scuff ONLY when pivoting sharply or fast downhill sliding
      // so individual left/right sculpted footprints remain razor-clear and never buried!
      if (playerGrounded && horizSpeed > 2.1 && (Math.abs(turnRate) > 1.8 || slopeAhead < -0.22)) {
        const moveDist = Math.hypot(playerX - lastFurrowX, playerZ - lastFurrowZ);
        if (moveDist >= 0.22) {
          const cosY = Math.cos(playerYaw);
          const sinY = Math.sin(playerYaw);
          const sideSign = turnRate >= 0 ? -1 : 1;
          const scuffX = playerX + sideSign * 0.17 * cosY;
          const scuffZ = playerZ - sideSign * 0.17 * sinY;
          const speedNorm = THREE.MathUtils.clamp(horizSpeed / maxRun, 0, 1);
          sandTracks.stampDragScuff(scuffX, scuffZ, playerYaw, 0.068 + speedNorm * 0.022, 0.24 + speedNorm * 0.16);
          lastFurrowX = playerX;
          lastFurrowZ = playerZ;
        }
      } else {
        lastFurrowX = playerX;
        lastFurrowZ = playerZ;
      }

      // Update smooth rounded bean rig + live wind-coupled red cloth cape physics (still drives footsteps & shadow in 1st-person)
      human.update({
        dt,
        elapsed: elapsedTime,
        worldX: playerX,
        worldY: playerY,
        worldZ: playerZ,
        yaw: playerYaw,
        speed: horizSpeed,
        maxRunSpeed: maxRun,
        turnRate,
        slopeAhead,
        isGrounded: playerGrounded,
        verticalVel: playerVelY,
        velX: playerVelX,
        velZ: playerVelZ,
        windDirX: wind.dirX,
        windDirZ: wind.dirZ,
        windSpeed: wind.speed,
        windGust: wind.gust,
        onFootStrike: (fx, fy, fz, heading, isLeft, intensity) => {
          sandTracks.stampFootstep(fx, fz, heading, isLeft, intensity);
          effects.spawnFootstep(fx, fy, fz, heading, isLeft, intensity, playerVelX, playerVelZ, wind.dirX, wind.dirZ, wind.speed);
          onFootstepCb?.(intensity);
        },
      });

      // Update analytic terrain-conforming dusk capsule shadow + footprints + dust puffs
      const capCount = human.getShadowCapsules(shadowCapsules);
      human.getLeftFootWorld(_footL);
      human.getRightFootWorld(_footR);
      effects.updateShadow(playerX, playerZ, shadowCapsules, capCount, _footL, _footR);
      effects.updateParticles(dt, wind.dirX, wind.dirZ, wind.speed);

      // Keep sun/moon key & rim lights tracking around player for crisp precision
      sunKeyLight.position.set(
        playerX + tod.lightDir.x * 28,
        playerY + tod.lightDir.y * 28,
        playerZ + tod.lightDir.z * 28
      );
      sunKeyLight.target.position.set(playerX, playerY + 1.0, playerZ);
      sunKeyLight.target.updateMatrixWorld();

      antiSunRim.position.set(
        playerX - tod.lightDir.x * 18,
        playerY + 9,
        playerZ - tod.lightDir.z * 18
      );
      antiSunRim.target.position.set(playerX, playerY + 1.0, playerZ);
      antiSunRim.target.updateMatrixWorld();

      if (isFirstPerson) {
        // First-person eye-height camera with subtle organic stride head-bob & landing dip
        const moveRatio = playerGrounded ? THREE.MathUtils.clamp(horizSpeed / maxRun, 0, 1) : 0;
        const bobTargetAmp = moveRatio > 0.04 ? (isSprinting ? 0.068 : 0.036) * Math.min(1, moveRatio * 2.2) : 0;
        fpBobAmp = THREE.MathUtils.damp(fpBobAmp, bobTargetAmp, 9, dt);
        fpLandingDip = THREE.MathUtils.damp(fpLandingDip, 0, 11, dt);
        if (playerGrounded && horizSpeed > 0.25) {
          fpBobPhase += dt * (isSprinting ? 11.4 : 7.2);
        }
        const bobY = Math.sin(fpBobPhase) * fpBobAmp;
        const bobSide = Math.cos(fpBobPhase * 0.5) * fpBobAmp * 0.42;

        const eyeX = playerX + _right.x * bobSide;
        const eyeZ = playerZ + _right.z * bobSide;
        const eyeFloor = sampleRenderedTerrainHeight(eyeX, eyeZ) + 0.55;
        const eyeY = Math.max(eyeFloor, playerY + 1.56 + bobY - fpLandingDip);

        camera.position.set(eyeX, eyeY, eyeZ);
        camera.rotation.order = 'YXZ';
        camera.rotation.y = fpYaw;
        camera.rotation.x = fpPitch;
        camera.rotation.z = Math.cos(fpBobPhase * 0.5) * fpBobAmp * 0.14;
      } else {
        // Smooth third-person orbit camera with subtle over-shoulder rule-of-thirds offset & terrain guard
        tpOrbitYaw = dampAngle(tpOrbitYaw, tpTargetOrbitYaw, 10.5, dt);
        tpOrbitPitch = THREE.MathUtils.damp(tpOrbitPitch, tpTargetOrbitPitch, 10.5, dt);
        tpDistance = THREE.MathUtils.damp(tpDistance, tpTargetDistance, 8.5, dt);

        const sinOY = Math.sin(tpOrbitYaw);
        const cosOY = Math.cos(tpOrbitYaw);
        const cosOP = Math.cos(tpOrbitPitch);
        const sinOP = Math.sin(tpOrbitPitch);

        // Slight right shoulder offset fades smoothly to center at extreme close-up inspection
        const shoulderScale = THREE.MathUtils.smoothstep(tpDistance, 1.8, 3.8) * 0.18;
        _lookTarget.set(
          playerX + cosOY * shoulderScale,
          playerY + 0.94 + (tpDistance < 2.4 ? 0.14 * (1 - (tpDistance - 1.4) / 1.0) : 0),
          playerZ - sinOY * shoulderScale
        );
        _camLookCur.x = THREE.MathUtils.damp(_camLookCur.x, _lookTarget.x, 12, dt);
        _camLookCur.y = THREE.MathUtils.damp(_camLookCur.y, _lookTarget.y, 10, dt);
        _camLookCur.z = THREE.MathUtils.damp(_camLookCur.z, _lookTarget.z, 12, dt);

        const desiredCamX = _camLookCur.x + sinOY * cosOP * tpDistance;
        const desiredCamZ = _camLookCur.z + cosOY * cosOP * tpDistance;
        const camGroundY = Math.max(
          sampleRenderedTerrainHeight(desiredCamX, desiredCamZ, camera.position.x, camera.position.z),
          sampleRenderedTerrainHeight(
            (desiredCamX + _camLookCur.x) * 0.5,
            (desiredCamZ + _camLookCur.z) * 0.5,
            camera.position.x,
            camera.position.z
          ) - 0.18
        );
        const desiredCamY = Math.max(camGroundY + 0.48, _camLookCur.y + sinOP * tpDistance + 0.14);

        _camTargetPos.set(desiredCamX, desiredCamY, desiredCamZ);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, 12, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, 10, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, 12, dt);
        // Hard terrain floor guard so damped camera motion never dips below sharp sand crests
        const hardFloorY = sampleRenderedTerrainHeight(camera.position.x, camera.position.z) + 0.36;
        if (camera.position.y < hardFloorY) camera.position.y = hardFloorY;
        camera.lookAt(_camLookCur);
      }
    } else {
      // Aerial free-glide mode (original Dusk Dunes experience)
      human.root.visible = false;
      effects.setVisible(false);

      _forward.set(-Math.sin(currentYaw), 0, -Math.cos(currentYaw)).normalize();
      _right.crossVectors(_forward, _worldUp).normalize();

      if (keys.has('KeyE')) {
        targetAltitude = THREE.MathUtils.clamp(targetAltitude + 18 * dt, 1.5, 62.0);
      }
      if (keys.has('KeyQ')) {
        targetAltitude = THREE.MathUtils.clamp(targetAltitude - 18 * dt, 1.5, 62.0);
      }

      const boost = isSprinting ? 2.6 : 1.0;
      const altScale = 0.65 + (currentAltitude / 62.0) * 1.45;
      const userSpeed = 16.0 * boost * altScale;

      let desiredVX = 0;
      let desiredVZ = 0;

      if (moveF !== 0 || moveR !== 0) {
        const invLen = 1 / Math.hypot(moveF, moveR);
        desiredVX = (_forward.x * moveF + _right.x * moveR) * invLen * userSpeed;
        desiredVZ = (_forward.z * moveF + _right.z * moveR) * invLen * userSpeed;
      } else if (drifting) {
        const glideSpeed = 4.6 * (0.72 + (currentAltitude / 62.0) * 0.9);
        desiredVX = _forward.x * glideSpeed;
        desiredVZ = _forward.z * glideSpeed;
      }

      velX = THREE.MathUtils.damp(velX, desiredVX, 3.2, dt);
      velZ = THREE.MathUtils.damp(velZ, desiredVZ, 3.2, dt);

      posX += velX * dt;
      posZ += velZ * dt;

      currentYaw = THREE.MathUtils.damp(currentYaw, targetYaw, 8.5, dt);
      currentPitch = THREE.MathUtils.damp(currentPitch, targetPitch, 8.5, dt);
      currentAltitude = THREE.MathUtils.damp(currentAltitude, targetAltitude, 5.2, dt);

      const groundY = getDesertHeight(posX, posZ);
      const aheadY = getDesertHeight(posX + _forward.x * 12, posZ + _forward.z * 12);
      const desiredCamY = Math.max(groundY, groundY * 0.7 + aheadY * 0.3) + currentAltitude;
      currentCamY = THREE.MathUtils.damp(currentCamY, desiredCamY, 3.8, dt);
      if (currentCamY < groundY + 1.35) {
        currentCamY = groundY + 1.35;
      }

      camera.position.set(posX, currentCamY, posZ);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = currentYaw;
      camera.rotation.x = currentPitch;
      camera.rotation.z = 0;
    }

    applyCameraTransform();

    sharedTimeUniform.value = elapsedTime;
    sharedWindDirUniform.value.set(wind.dirX, wind.dirZ);
    sharedWindOffsetUniform.value.set(wind.offsetX, wind.offsetZ);
    sharedWindSpeedUniform.value = wind.speed;
    sharedWindGustUniform.value = wind.gust;
    updateCloudWeather(elapsedTime);

    sandTracks.flush(renderer);
    renderer.render(scene, camera);
    scheduleNext();
  }

  sandTracks.flush(renderer);
  renderer.render(scene, camera);
  scheduleNext();

  return {
    setDrifting: (next: boolean) => {
      drifting = next;
    },
    setCameraMode: (nextMode: CameraMode) => {
      if (nextMode === cameraMode) return;
      const prevMode = cameraMode;
      cameraMode = nextMode;

      if (nextMode === 'first-person') {
        if (prevMode === 'aerial') {
          playerX = posX;
          playerZ = posZ;
          playerY = sampleRenderedTerrainHeight(playerX, playerZ);
          playerVelX = 0;
          playerVelZ = 0;
          playerVelY = 0;
          playerGrounded = true;
          fpYaw = currentYaw;
          fpTargetYaw = currentYaw;
          fpPitch = THREE.MathUtils.clamp(currentPitch, -1.24, 1.38);
          fpTargetPitch = fpPitch;
          playerYaw = currentYaw;
          prevPlayerYaw = currentYaw;
          lastFurrowX = playerX;
          lastFurrowZ = playerZ;
          sandTracks.clearAll();
          sandTracks.update(playerX, playerZ, 0.016);
        } else {
          // Seamless step from third-person right into the traveler's perspective
          fpYaw = tpOrbitYaw;
          fpTargetYaw = tpOrbitYaw;
          fpPitch = -0.02;
          fpTargetPitch = -0.02;
        }
        fpBobAmp = 0;
        fpLandingDip = 0;
      } else if (nextMode === 'third-person') {
        if (prevMode === 'aerial') {
          // Place traveler neatly beneath current aerial view
          playerX = posX;
          playerZ = posZ;
          playerY = sampleRenderedTerrainHeight(playerX, playerZ);
          playerYaw = currentYaw;
          prevPlayerYaw = currentYaw;
          playerVelX = 0;
          playerVelZ = 0;
          playerVelY = 0;
          playerGrounded = true;
          tpOrbitYaw = currentYaw;
          tpTargetOrbitYaw = currentYaw;
          lastFurrowX = playerX;
          lastFurrowZ = playerZ;
          sandTracks.clearAll();
          sandTracks.update(playerX, playerZ, 0.016);
        } else {
          // Pull smoothly out behind where the player was looking in first-person
          tpOrbitYaw = fpYaw;
          tpTargetOrbitYaw = fpYaw;
        }
        tpOrbitPitch = 0.2;
        tpTargetOrbitPitch = 0.2;
        tpDistance = 3.95;
        tpTargetDistance = 3.95;
        _camLookCur.set(playerX, playerY + 0.94, playerZ);
      } else {
        // Launch aerial view seamlessly from behind/above the traveler
        posX = camera.position.x;
        posZ = camera.position.z;
        const g = getDesertHeight(posX, posZ);
        targetAltitude = Math.max(2.4, camera.position.y - g);
        currentAltitude = targetAltitude;
        currentCamY = camera.position.y;
        const launchYaw = prevMode === 'first-person' ? fpYaw : tpOrbitYaw;
        const launchPitch = prevMode === 'first-person' ? THREE.MathUtils.clamp(fpPitch, -0.78, 0.92) : -0.055;
        targetYaw = launchYaw;
        currentYaw = launchYaw;
        targetPitch = launchPitch;
        currentPitch = launchPitch;
        velX = 0;
        velZ = 0;
      }
    },
    setOnFootstep: (cb) => {
      onFootstepCb = cb;
    },
    setOnWindChange: (cb) => {
      onWindChangeCb = cb;
    },
    setTimeOfDay: (hour: number) => {
      targetTimeHour = Math.max(0, Math.min(24, hour));
    },
    resetView: () => {
      const p = findScenicStart();
      posX = p.x;
      posZ = p.z;
      velX = 0;
      velZ = 0;
      targetYaw = p.yaw;
      targetPitch = p.pitch;
      targetAltitude = p.altitude;
      currentYaw = p.yaw;
      currentPitch = p.pitch;
      currentAltitude = p.altitude;
      currentCamY = getDesertHeight(posX, posZ) + p.altitude;

      playerX = p.x;
      playerZ = p.z;
      playerY = sampleRenderedTerrainHeight(playerX, playerZ);
      playerVelX = 0;
      playerVelZ = 0;
      playerVelY = 0;
      playerGrounded = true;
      playerYaw = p.yaw + 0.12;
      prevPlayerYaw = playerYaw;
      tpOrbitYaw = p.yaw - 0.12;
      tpTargetOrbitYaw = tpOrbitYaw;
      tpOrbitPitch = 0.2;
      tpTargetOrbitPitch = 0.2;
      tpDistance = 3.95;
      tpTargetDistance = 3.95;
      fpYaw = p.yaw - 0.12;
      fpTargetYaw = fpYaw;
      fpPitch = -0.02;
      fpTargetPitch = -0.02;
      fpBobPhase = 0;
      fpBobAmp = 0;
      nightCycleArmed = false;
      sawNightThisCycle = false;
      randomizeSkyState(elapsedTime);
      fpLandingDip = 0;
      _camLookCur.set(playerX, playerY + 0.94, playerZ);
      lastFurrowX = playerX;
      lastFurrowZ = playerZ;
      sandTracks.clearAll();
      const rCos = Math.cos(playerYaw);
      const rSin = Math.sin(playerYaw);
      sandTracks.stampFootstep(playerX - 0.17 * rCos, playerZ + 0.17 * rSin, playerYaw, true, 0.56, true);
      sandTracks.stampFootstep(playerX + 0.17 * rCos, playerZ - 0.17 * rSin, playerYaw, false, 0.56, true);
      sandTracks.update(playerX, playerZ, 0.016);

      applyCameraTransform();
    },
    dispose: () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);

      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('touchmove', onTouchMove);
      dom.removeEventListener('touchend', onTouchEnd);
      dom.removeEventListener('webglcontextlost', onContextLost);
      dom.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('resize', onResize);

      human.dispose();
      effects.dispose();
      sandTracks.dispose();
      charTextures.dispose();
      envTex.dispose();

      skyGeo.dispose();
      skyMat.dispose();
      for (const geo of coreQuadGeos) geo.dispose();
      for (const geo of ringQuadGeos) geo.dispose();
      for (const mat of clipMaterials) {
        mat.dispose();
      }
      dustGeo.dispose();
      dustMat.dispose();
      grainSheetGeo.dispose();
      grainSheetMat.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      slideGeo.dispose();
      slideMat.dispose();
      textures.dispose();
      renderer.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
    },
  };
}
