// Modern s&box Slang Graphics Pass Shader starter for the Dusk Dunes sky dome.
//
// Uses the official s&box Slang `sbox.pass.v1` workflow (NOT legacy Source 2 VFX/HLSL).
// Place `DesertSkyNoise.slang` and `DesertAtmosphere.slang` beside this `.shader` file
// (or in your project's shader search path).
//
// Setup in s&box Scene:
//   - Attach a large sphere mesh (radius e.g. 4200 m * 39.37007874 = 165,354 in, or any
//     radius well beyond far terrain) and center it on the active Camera every frame —
//     matching `skyMesh.position.copy(camera.position)` in `src/scene/createDesertScene.ts`.
//     Because the sphere is camera-centered, `i.vPositionOs` IS the exact world view ray!
//   - Assign a Material using this shader and drive attributes each frame via
//     `DesertTimeOfDay.ApplyToScene(...)`.
//
// Next layers to port into `MainPs`:
//   1. Volumetric clouds: src/scene/shaders/clouds.ts   (`evalVolumetricClouds`)
//   2. Night sky vault:   src/scene/shaders/nightSky.ts (stars, Milky Way, ringed Moon)
//      NOTE: Keep the intentional Y-shaped dark rifts along cube-face seams!

import sbox.pass.v1;
import DesertSkyNoise;
import DesertAtmosphere;

[Feature]
bool ManualTonemap;

// Runtime attributes driven each frame by DesertTimeOfDay.ApplyToScene() + DesertWind.
// Direction vectors are pre-expressed in Three.js RH Y-up coordinates.
[Attribute( "SunDir" )]          float3 SunDir          = float3( -0.779982, 0.125997, -0.612986 );
[Attribute( "MoonDir" )]         float3 MoonDir         = float3( 0.779982, -0.125997, 0.612986 );
[Attribute( "NightAmount" )]     float  NightAmount     = 0.0;
[Attribute( "MoonAmount" )]      float  MoonAmount      = 0.0;
[Attribute( "Exposure" )]        float  Exposure        = 1.05;
[Attribute( "TimeSec" )]         float  TimeSec         = 0.0;

// Linear HDR sky palette (defaults = iconic 18:45 DUSK preset)
[Attribute( "ZenithCol" )]       float3 ZenithCol       = float3( 0.007, 0.011, 0.036 );
[Attribute( "UpperSkyCol" )]     float3 UpperSkyCol     = float3( 0.024, 0.021, 0.068 );
[Attribute( "MidSkyCol" )]       float3 MidSkyCol       = float3( 0.118, 0.058, 0.112 );
[Attribute( "WarmHorizonCol" )]  float3 WarmHorizonCol  = float3( 0.43, 0.148, 0.105 );
[Attribute( "AntiHorizonCol" )]  float3 AntiHorizonCol  = float3( 0.145, 0.098, 0.148 );
[Attribute( "VenusCol" )]        float3 VenusCol        = float3( 0.32, 0.155, 0.188 );
[Attribute( "SolarHorizonCol" )] float3 SolarHorizonCol = float3( 0.96, 0.35, 0.105 );
[Attribute( "EarthShadowCol" )]  float3 EarthShadowCol  = float3( 0.048, 0.045, 0.082 );
[Attribute( "MieWideCol" )]      float3 MieWideCol      = float3( 1.0, 0.42, 0.14 );
[Attribute( "MieTightCol" )]     float3 MieTightCol     = float3( 1.58, 0.78, 0.29 );
[Attribute( "ApronAntiCol" )]    float3 ApronAntiCol    = float3( 0.115, 0.078, 0.118 );
[Attribute( "ApronSunCol" )]     float3 ApronSunCol     = float3( 1.06, 0.47, 0.175 );
[Attribute( "SunDiscLowCol" )]   float3 SunDiscLowCol   = float3( 1.68, 0.58, 0.18 );
[Attribute( "SunDiscHighCol" )]  float3 SunDiscHighCol  = float3( 2.9, 1.68, 0.8 );
[Attribute( "CoronaCol" )]       float3 CoronaCol       = float3( 1.22, 0.49, 0.18 );

// Cloud, wind & per-visit seed attributes (ready for clouds.ts & nightSky.ts ports)
[Attribute( "CloudCoolCol" )]    float3 CloudCoolCol    = float3( 0.115, 0.072, 0.118 );
[Attribute( "CloudWarmCol" )]    float3 CloudWarmCol    = float3( 1.18, 0.46, 0.24 );
[Attribute( "CloudEdgeCol" )]    float3 CloudEdgeCol    = float3( 1.75, 0.85, 0.42 );
[Attribute( "CloudOpacity" )]    float  CloudOpacity    = 0.36;
[Attribute( "CloudSeed" )]       float2 CloudSeed       = float2( 0.0, 0.0 );
[Attribute( "CloudBias" )]       float  CloudBias       = 0.0;
[Attribute( "WindDir" )]         float2 WindDir         = float2( 0.86, 0.51 );
[Attribute( "WindOffset" )]      float2 WindOffset      = float2( 0.0, 0.0 );
[Attribute( "WindSpeed" )]       float  WindSpeed       = 1.85;
[Attribute( "WindGust" )]        float  WindGust        = 0.58;
[Attribute( "SkySeed" )]         float3 SkySeed         = float3( 100.0, 200.0, 300.0 );
[Attribute( "SkySeed2" )]        float4 SkySeed2        = float4( 10.0, 20.0, 30.0, 40.0 );
[Attribute( "SkyMood" )]         float4 SkyMood         = float4( 0.5, 0.7, 0.0, 0.5 );

extension PixelInput
{
    float3 LocalRaySbox : TEXCOORD8;
}

[shader( "vertex" )]
PixelInput MainVs( VertexInput i )
{
    PixelInput o = ProcessVertex( i );
    // Assumes sky sphere is centered on the camera every frame (same as Three.js skyMesh.position.copy(camera.position)).
    o.LocalRaySbox = i.vPositionOs;
    return FinalizeVertex( o );
}

[TwoSided]
[NoDepthWrite]
[shader( "pixel" )]
float4 MainPs( PixelInput i ) : SV_Target0
{
    float3 dirThree = normalize( SboxToThreeDir( i.LocalRaySbox ) );

    DesertAtmosphereParams p;
    p.SunDirThree     = normalize( SunDir );
    p.MoonDirThree    = normalize( MoonDir );
    p.ZenithCol       = ZenithCol;
    p.UpperSkyCol     = UpperSkyCol;
    p.MidSkyCol       = MidSkyCol;
    p.WarmHorizonCol  = WarmHorizonCol;
    p.AntiHorizonCol  = AntiHorizonCol;
    p.VenusCol        = VenusCol;
    p.SolarHorizonCol = SolarHorizonCol;
    p.EarthShadowCol  = EarthShadowCol;
    p.MieWideCol      = MieWideCol;
    p.MieTightCol     = MieTightCol;
    p.ApronAntiCol    = ApronAntiCol;
    p.ApronSunCol     = ApronSunCol;
    p.SunDiscLowCol   = SunDiscLowCol;
    p.SunDiscHighCol  = SunDiscHighCol;
    p.CoronaCol       = CoronaCol;

    float3 sky = EvalDuskSky( dirThree, true, p );

    if ( ManualTonemap )
    {
        float3 col = LinearToSrgb( AcesToneMap( sky * Exposure ) );
        float dither = ( DitherHash( i.vPositionSs.xy + frac( TimeSec * 0.1 ) ) - 0.5 ) / 255.0;
        return float4( clamp( col + dither, 0.0, 1.0 ), 1.0 );
    }

    // Output linear HDR directly for s&box post-processing & bloom.
    return float4( max( sky * Exposure, 0.0 ), 1.0 );
}
