# Dusk Dunes — 1:1 Porting Guide for s&box (Slang + C#)

> **Important:** Modern **s&box uses Slang** (`.shader` / `.slang` modules with `import sbox.pass.v1;`, `import sbox.surface.v1;`, `import sbox.post.v1;`) — **not** legacy Source 2 VFX/HLSL (`HEADER` / `MODES` / `COMMON`). Everything in this folder is written for s&box's **Slang + C#** workflow.

## What's in This Folder (Start Here)

| File | Purpose |
|---|---|
| `sbox/desert_time_of_day.json` | Machine-readable mirror of every constant, coordinate basis, texture layout, and all 8 lighting presets (with both Three.js and s&box directions). |
| `sbox/DesertTimeOfDay.cs` | Exact 1:1 C# port of `timeOfDay.ts` + `timeOfDayData.ts` (great-circle sun/moon orbit, 12-stop interpolation, color-space helpers, attribute binding). |
| `sbox/DesertWind.cs` | Exact 1:1 C# port of `desertWind.ts` plus `DesertSkyWeather` (`randomizeSkyState` & `updateCloudWeather`). |
| `sbox/DesertSkyNoise.slang` | Exact 1:1 Slang port of `src/scene/shaders/common.ts` (`CHash`, `CNoise`, `CFbm`, `CHash3`, `CNoise3`, `AcesToneMap`, `LinearToSrgb`, `DitherHash`). |
| `sbox/DesertAtmosphere.slang` | Exact 1:1 Slang port of `src/scene/shaders/atmosphere.ts` (`SboxToThreeDir`, `ThreeToSboxDir`, `EvalDuskSky`). |
| `sbox/DesertSky.shader` | Working `sbox.pass.v1` Slang sky shader starter wired to `DesertAtmosphere.slang` and `DesertTimeOfDay.cs`. |

---

## Recommended Porting Order (Easiest Path)

1. **Sky & Lighting Rig** — Drop `DesertSkyNoise.slang`, `DesertAtmosphere.slang`, `DesertSky.shader`, `DesertTimeOfDay.cs`, and `DesertWind.cs` into your s&box project. Center a large sphere mesh on the camera every frame (`skyMesh.position.copy(camera.position)` parity). Drive it with `DesertTimeOfDay.Evaluate()` + `ApplyToScene()`.
2. **Clouds & Night Sky** — Port `src/scene/shaders/clouds.ts` (`evalVolumetricClouds`) and `src/scene/shaders/nightSky.ts` (`evalStarField`, `evalDesertAirglow`, `evalZodiacalAndGegenschein`, `evalDesertMilkyWay`, `evalVenusStar`, `evalDesertSatellite`, `evalRingedMoon`) into `DesertSky.shader` `MainPs` in the exact order shown in `src/scene/shaders/skyShader.ts`.
3. **Terrain & Fog** — Port `src/scene/desertNoise.ts` (heightfield) and `src/scene/shaders/terrainShader.ts` (7-level wind-aligned clipmap, quartz sand BRDF, and aerial fog formula below).
4. **Procedural Textures & Sand Tracks** — Port `src/scene/desertTextures.ts` (1024×1024 ripple/grain maps) and `src/scene/sandTrackField.ts` (16m × 16m rolling track map + 32×32 occupancy mask).
5. **Particles & Character** — Port the 4 emitters from `src/scene/shaders/particleShaders.ts` and the explorer lighting rig (see Section 3 — character lights are **separate** from terrain lighting!).

---

## 1. Coordinate & Unit Conversion (Zero Winding Flip)

| Space | Handedness | Up | Forward | Lateral | Unit |
|---|---|---|---|---|---|
| Three.js (web) | Right-handed | `+Y` | `-Z` | Right `+X` | `1 meter` |
| s&box | Right-handed | `+Z` | `+X` | Left `+Y` | `1 inch` (`39.37007874 / m`) |

Use this proper rotation (`det = +1`, no triangle winding inversion):

```text
ThreeToSboxDir(x, y, z)    = (sx: -z, sy: -x, sz: y)
SboxToThreeDir(sx, sy, sz) = (x: -sy, y: sz, z: -sx)
inches                     = meters * 39.37007874
```

**Pro tip:** Keep all ported shader math (`EvalDuskSky`, clouds, night sky, heightfield, ripples) in **Three.js RH Y-up meters** by converting incoming s&box world directions once with `SboxToThreeDir()` (and positions × `0.0254`). That guarantees 1:1 numerical parity with zero axis bugs.

---

## 2. Critical Color-Space & Tone-Mapping Traps

Check ALL FOUR of these — missing any one will cause wrong brightness or washed-out colors:

1. **Sky & Terrain shaders** (`toneMapped: false` in web):
   - Web runs `acesToneMap(col * uExposure)` → `linearToSrgb(col)` → `dither`.
   - s&box's HDR pipeline already applies tone mapping and sRGB output.
   - **In s&box, output linear HDR directly** (`ManualTonemap = false` in `DesertSky.shader`). Only toggle `ManualTonemap = true` for raw side-by-side LDR debugging against the browser canvas.
2. **Particle shaders** (`toneMapped: false` in web, **NO** tone map, **NO** linearToSrgb!):
   - All 4 shaders in `src/scene/shaders/particleShaders.ts` output raw blended color directly (`WIND_DRIFT`, `SAND_GRAIN`, `DUST_MOTE`, `SAND_SLIDE`).
   - Do **not** add `AcesToneMap` or `LinearToSrgb` when porting them — let s&box blend them as linear HDR/unlit sprites (in `sbox.surface.v1`, set `o.Unlit = true;` with `[Blend(BlendMode.Alpha)]`).
3. **Mixed color spaces in `timeOfDayData.ts` / `desert_time_of_day.json`:**
   - Every `[r, g, b]` array is **linear HDR**.
   - Every `0xRRGGBB` integer (`puff`, `effectGrain`, `keyColor`, `hemiSky`, `hemiGround`, `rimColor`, `bg`) is **sRGB hex**.
   - Convert sRGB hex → linear (`SrgbHexToLinear()`) before interpolating or passing to HDR shaders (Three.js `Color.setHex()` converts to linear automatically, and `Color.lerp()` blends in linear).
4. **Terrain vs Character lighting are TWO SEPARATE rigs:**
   - The Three.js `DirectionalLight` (`sunKeyLight`), `HemisphereLight` (`twilightHemi`), and rim `DirectionalLight` (`antiSunRim`) **only light the character**, NOT the terrain! (`renderer.shadowMap.enabled = false`.)
   - The terrain shader uses its own linear HDR palette: `DirectLightCol`, `SkyFillZenith`, `SkyFillHorizon`, `SandBounceCol`, `RimScatterCol`, `GlintCol`, `FogGlazeCol`, `FogDensityScale`.
   - `sunKeyLight` position: `lightDir * 40` (pointing **to** the light; in s&box negate it: `Rotation.LookAt(-s.LightDirSbox, Vector3.Up)`).
   - `antiSunRim` position: `(-sunDir.x * 24, 12, -sunDir.z * 24)`.

---

## 3. Exact Aerial Fog Formula (from `terrainShader.ts` lines 534–543)

```slang
// viewDir is unit vector FROM camera TO worldPos (Three.js Y-up); dist is meters.
float lowDust    = exp( -max( worldPos.y, 0.0 ) * 0.032 ) * 0.35;
float fogDensity = ( 0.00142 + lowDust * 0.00055 ) * FogDensityScale;
float fogFactor  = 1.0 - exp( -pow( max( dist * fogDensity, 0.0001 ), 1.32 ) );
float edgeMelt   = smoothstep( 1380.0, 2180.0, dist );
fogFactor        = clamp( max( fogFactor, edgeMelt ), 0.0, 1.0 );

float3 fogCol    = EvalDuskSky( viewDir, false, p );
float vDotL      = max( dot( viewDir, lightDirThree ), 0.0 );
float sunGlaze   = ( vDotL * vDotL * vDotL ) * smoothstep( 60.0, 800.0, dist );
fogCol          += FogGlazeCol * sunGlaze * 0.25;
float3 finalHdr  = lerp( litColor, fogCol, fogFactor );
```

---

## 4. Intentional Visual Features (Do NOT "Fix")

1. **Y-shaped dark rifts in the night sky (`src/scene/shaders/nightSky.ts` lines 161–166):**
   ```glsl
   float cubeEdge = smoothstep(0.985, 0.87, max(abs(uv.x), abs(uv.y)));
   float faceEdgeFade = cubeEdge * cubeEdge;
   ```
   Preserve this exact widened/sharpened cube-face boundary fade — it intentionally creates dramatic Y-shaped dark rifts where three faces meet.
2. **Ringed desert Moon (`nightSky.ts` lines 552–752):**
   - `MOON_RADIUS = 0.068 rad`, rings `R_INNER = 1.44`, `R_OUTER = 3.12`.
   - Constant orbital normal `ORBIT_N = (-0.543402, 0.349467, 0.763274)` (Three.js Y-up) — guarantees `|dot(moonDir, ORBIT_N)| < 2e-16` with zero pole flips across 24 hours.
   - Cassini gap stays see-through so background stars show through while the Moon sphere and dense rings occlude stars.
   - Ring roll subtly varies with `SkyMood.z` (`-0.34 + SkyMood.z * 0.16 + time * 0.048`), and ring tilt with `SkySeed2.x` (`0.42 + frac(SkySeed2.x * 0.37) * 0.14 + sin(time * 0.17) * 0.045`).
3. **Cloud occlusion:**
   - Volumetric clouds blend toward `skyNoDisc` (`EvalDuskSky(dir, false, p)`) so thick cumulus cores cleanly block the sun, moon, Milky Way, and stars without leaking the sun disc.
4. **Sky draw order:**
   - Web renders the sky dome **after** opaque terrain (`renderOrder = 8`) so Early-Z skips 60–70% of occluded sky pixels.

---

## 5. Module-by-Module Porting Map

| Web Source File | Role | s&box Target |
|---|---|---|
| `src/scene/desertConfig.ts` | All constants, celestial basis, channel layout | `DesertTimeOfDay.cs` / `desert_time_of_day.json` |
| `src/scene/timeOfDayData.ts` | 8 presets, 12-stop 24h cycle | `DesertTimeOfDay.cs` |
| `src/scene/timeOfDay.ts` | Great-circle orbit & interpolation | `DesertTimeOfDay.Evaluate()` |
| `src/scene/desertWind.ts` | Meandering wind + gust wave + drift offset | `DesertWind.cs` |
| `src/scene/shaders/common.ts` | Tone map, dither, sky noise | `DesertSkyNoise.slang` |
| `src/scene/shaders/atmosphere.ts` | Analytic sky gradient, Mie, sun/moon glow | `DesertAtmosphere.slang` + `DesertSky.shader` |
| `src/scene/shaders/clouds.ts` | Curved-Earth 16-step raymarched cumulus | Add to `DesertSky.shader` `MainPs` |
| `src/scene/shaders/nightSky.ts` | Stars, Milky Way, airglow, zodiacal, Venus, satellite, ringed Moon | Add to `DesertSky.shader` `MainPs` |
| `src/scene/shaders/skyShader.ts` | Full sky dome composition + crepuscular god rays | `DesertSky.shader` |
| `src/scene/desertNoise.ts` | Procedural terrain heightfield (CPU + GLSL) | C# height query + `.slang` terrain module |
| `src/scene/shaders/terrainShader.ts` | 7-level clipmap + quartz sand BRDF + fog | Custom mesh + `sbox.pass.v1` `.shader` |
| `src/scene/desertTextures.ts` | Procedural 1024×1024 ripple/grain textures | `Texture.Create` or baked `.vtex` |
| `src/scene/sandTrackField.ts` | Rolling 16m × 16m footprint/slide heightfield | CPU/Compute `Texture` + 32×32 occupancy mask |
| `src/scene/shaders/particleShaders.ts` | 4 particle layers (drift, grains, motes, slides) | Instanced quads / `sbox.surface.v1` (`o.Unlit = true`) |
| `src/scene/createHumanBody.ts` + `characterTextures.ts` | Stylized desert explorer character | `SkinnedModelRenderer` + `sbox.surface.v1` |
| `src/scene/createDesertScene.ts` | Camera modes, movement, weather, lighting rig | s&box `Component` controller |

---

## 6. Texture Channel Packing (`TEXTURE_CHANNEL_LAYOUT`)

All data textures MUST be **linear (no sRGB conversion)**.

| Texture | Size | Space | Channels |
|---|---|---|---|
| `primaryRippleMap` | 1024 | Linear | `R` normal X (0..1→-1..1), `G` normal Z (0..1→-1..1), `B` height, `A` crest micro-mask |
| `secondaryRippleMap` | 1024 | Linear | `R` normal X, `G` normal Z, `B` height, `A` trough mineral streak mask |
| `grainDetailMap` | 1024 | Linear | `R` normal X, `G` normal Z, `B` grain height, `A` quartz sparkle facet weight |
| `sandColorMap` | 1024 | sRGB | `RGB` micro grain mineral albedo modulation, `A` 255 |
| `trackMap` | 1024 | Linear (`flipY=false`) | `R` signed height (128=flat, <128 cavity, >128 berm), `G` disturbance/erasure, `B` compaction/AO, `A` sheared ridge sharpness |
| `trackMask` | 32 | Linear (`R8`, Point) | `R` conservative 1-chunk dilated occupancy mask for GPU early-out |

---

## 7. GLSL ES 3.00 → s&box Slang Cheat Sheet

| GLSL | s&box Slang | Notes |
|---|---|---|
| `vec2` / `vec3` / `vec4` | `float2` / `float3` / `float4` | |
| `mat2(a, b, c, d) * p` | `float2(a*p.x + c*p.y, b*p.x + d*p.y)` | Avoids GLSL column-major vs Slang row-major mistakes! |
| `fract(x)` | `frac(x)` | |
| `mix(a, b, t)` | `lerp(a, b, t)` | |
| `mod(x, y)` | `(x - y * floor(x / y))` | Do **not** use `fmod()` for negative values |
| `atan(y, x)` | `atan2(y, x)` | |
| `dFdx` / `dFdy` | `ddx` / `ddy` | |
| `textureLod(t, uv, l)` | `t.SampleLevel(s, uv, l)` | |
| `textureGrad(t, uv, dx, dy)` | `t.SampleGrad(s, uv, dx, dy)` | |
| `gl_FragCoord.xy` | `i.vPositionSs.xy` | Screen-space pixel coords in `sbox.pass.v1` |
| `uniform float uFoo;` | `[Attribute("Foo")] float Foo = 0;` | Bound via `Attributes.Set("Foo", val)` in C# |
| `#ifdef ENABLE_FOO` | `[Feature] bool EnableFoo;` | Compiled variant feature flag |
| `side: THREE.DoubleSide` | `[TwoSided]` | Placed on `ISurface` struct or `MainPs` |
| `depthWrite: false` | `[NoDepthWrite]` | Placed on `ISurface` struct or `MainPs` |
| `transparent: true` | `[Blend( BlendMode.Alpha )]` | For additive: `[Blend( BlendMode.Additive )]` |
| Unlit material | `o.Unlit = true;` | Inside `ISurface.Evaluate()` (`sbox.surface.v1`) |
| `const int` | `static const int` | |
| `vec3(s)` | `float3(s, s, s)` | Explicit broadcast is clearest |
| Pass data VS→PS | `extension PixelInput { float3 Foo : TEXCOORD8; }` | Set before `FinalizeVertex(o)` |
| Module reuse | `module Name;` / `import Name;` | Preferred over `#include` |
