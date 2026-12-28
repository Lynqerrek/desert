import * as THREE from 'three';
import { getDesertHeight, SUN_DIRECTION } from './desertNoise';
import { createDesertTextures, type DesertTextureSet } from './desertTextures';
import {
  SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
  TERRAIN_FRAGMENT_SHADER,
  TERRAIN_VERTEX_SHADER,
  WIND_DRIFT_FRAGMENT_SHADER,
  WIND_DRIFT_VERTEX_SHADER,
} from './desertShaders';

export interface DesertSceneController {
  setDrifting: (drifting: boolean) => void;
  resetView: () => void;
  dispose: () => void;
}

const _sunVec = new THREE.Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _worldUp = new THREE.Vector3(0, 1, 0);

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
function warpGridCoord(t: number): number {
  const a = Math.abs(t);
  return Math.sign(t) * (a * 260.0 + Math.pow(a, 3.8) * 1940.0);
}

function buildUnifiedInfiniteTerrainGeometry(halfSegs = 190): THREE.BufferGeometry {
  const sideVerts = halfSegs * 2 + 1;
  const positions = new Float32Array(sideVerts * sideVerts * 3);

  let ptr = 0;
  for (let iz = -halfSegs; iz <= halfSegs; iz++) {
    const z = warpGridCoord(iz / halfSegs);
    for (let ix = -halfSegs; ix <= halfSegs; ix++) {
      positions[ptr++] = warpGridCoord(ix / halfSegs);
      positions[ptr++] = 0;
      positions[ptr++] = z;
    }
  }

  const indices = new Uint32Array(halfSegs * 2 * halfSegs * 2 * 6);
  let iPtr = 0;
  for (let iz = 0; iz < halfSegs * 2; iz++) {
    const rowA = iz * sideVerts;
    const rowB = (iz + 1) * sideVerts;
    for (let ix = 0; ix < halfSegs * 2; ix++) {
      const a = rowA + ix;
      const b = a + 1;
      const c = rowB + ix;
      const d = c + 1;
      // Alternating diagonal split prevents directional sawtooth bias on curved ridges
      if (((ix + iz) & 1) === 0) {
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
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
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
      resetView: () => {},
      dispose: () => {},
    };
  }

  const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = false;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1f1928);

  const camera = new THREE.PerspectiveCamera(
    54,
    (container.clientWidth || window.innerWidth) / Math.max(container.clientHeight || window.innerHeight, 1),
    0.25,
    4600
  );

  const textures: DesertTextureSet = createDesertTextures(renderer);

  // 1. Procedural Dusk Atmospheric Sky Dome
  const skyGeo = new THREE.SphereGeometry(3600, 48, 28);
  const skyMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: SKY_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: { value: _sunVec.clone() },
      uTime: { value: 0 },
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = -10;
  scene.add(skyMesh);

  // 2. Single Seamless High-Resolution Infinite Desert Mesh (ZERO LOD rings!)
  const terrainGeo = buildUnifiedInfiniteTerrainGeometry(190);
  const terrainMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: TERRAIN_VERTEX_SHADER,
    fragmentShader: TERRAIN_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: { value: _sunVec.clone() },
      uTime: { value: 0 },
      uTerrainOffset: { value: new THREE.Vector2(0, 0) },
      uPrimaryRippleMap: { value: textures.primaryRippleMap },
      uSecondaryRippleMap: { value: textures.secondaryRippleMap },
      uGrainDetailMap: { value: textures.grainDetailMap },
      uSandColorMap: { value: textures.sandColorMap },
    },
    toneMapped: false,
  });
  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.frustumCulled = false;
  terrainMesh.renderOrder = 0;
  scene.add(terrainMesh);

  // 3. Subtle Infinite Wind-Blown Sand Spindrift
  const dustCount = 520;
  const dustSpan = 168;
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
      uTime: { value: 0 },
      uCamXZ: { value: new THREE.Vector2(0, 0) },
      uSpan: { value: dustSpan },
      uPixelRatio: { value: pixelRatio },
      uSunDir: { value: _sunVec.clone() },
      uSpriteMap: { value: textures.dustSpriteMap },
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

  const startPose = findScenicStart();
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

  function applyCameraTransform(): void {
    camera.position.set(posX, currentCamY, posZ);
    camera.rotation.order = 'YXZ';
    camera.rotation.y = currentYaw;
    camera.rotation.x = currentPitch;
    camera.rotation.z = 0;
    skyMesh.position.set(posX, currentCamY, posZ);
    terrainMat.uniforms.uTerrainOffset.value.set(posX, posZ);
    dustMat.uniforms.uCamXZ.value.set(posX, posZ);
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

    const sens = 0.0032;
    targetYaw -= dx * sens;
    targetPitch = THREE.MathUtils.clamp(targetPitch - dy * sens, -0.78, 0.92);
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!isDragging) return;
    isDragging = false;
    dom.style.cursor = 'grab';
    dom.releasePointerCapture?.(e.pointerId);
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const zoomFactor = Math.exp(e.deltaY * 0.0012);
    targetAltitude = THREE.MathUtils.clamp(targetAltitude * zoomFactor, 1.5, 62.0);
  };

  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (activePinchDist !== null && dist > 10) {
        const scale = activePinchDist / dist;
        targetAltitude = THREE.MathUtils.clamp(targetAltitude * scale, 1.5, 62.0);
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
      code === 'KeyQ' ||
      code === 'KeyE'
    ) {
      keys.add(code);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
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
    const dt = Math.min((now - lastFrameMs) / 1000, 0.1);
    lastFrameMs = now;
    elapsedTime += dt;

    _forward.set(-Math.sin(currentYaw), 0, -Math.cos(currentYaw)).normalize();
    _right.crossVectors(_forward, _worldUp).normalize();

    let moveF = 0;
    let moveR = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) moveF += 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) moveF -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) moveR += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) moveR -= 1;

    if (keys.has('KeyE')) {
      targetAltitude = THREE.MathUtils.clamp(targetAltitude + 18 * dt, 1.5, 62.0);
    }
    if (keys.has('KeyQ')) {
      targetAltitude = THREE.MathUtils.clamp(targetAltitude - 18 * dt, 1.5, 62.0);
    }

    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.6 : 1.0;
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

    applyCameraTransform();

    skyMat.uniforms.uTime.value = elapsedTime;
    dustMat.uniforms.uTime.value = elapsedTime;
    terrainMat.uniforms.uTime.value = elapsedTime;

    renderer.render(scene, camera);
    scheduleNext();
  }

  renderer.render(scene, camera);
  scheduleNext();

  return {
    setDrifting: (next: boolean) => {
      drifting = next;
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

      skyGeo.dispose();
      skyMat.dispose();
      terrainGeo.dispose();
      terrainMat.dispose();
      dustGeo.dispose();
      dustMat.dispose();
      textures.dispose();
      renderer.dispose();
      if (dom.parentNode === container) {
        container.removeChild(dom);
      }
    },
  };
}
