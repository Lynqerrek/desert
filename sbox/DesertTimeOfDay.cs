// 1:1 C# port of Dusk Dunes 24-hour celestial orbit, sky atmosphere, terrain PBR,
// particle, and scene lighting rig evaluator for s&box (Source 2).
//
// Source of truth:
//   - src/scene/desertConfig.ts
//   - src/scene/timeOfDayData.ts
//   - src/scene/timeOfDay.ts
//   - sbox/desert_time_of_day.json (machine-readable mirror)
//
// Color-space convention (CRITICAL):
//   - All Vector3 RGB fields (Zenith, UpperSky, ..., ShadowTint) are **LINEAR HDR**.
//   - All uint 0xRRGGBB hex fields (PuffHex, EffectGrainHex, KeyColorHex, HemiSkyHex,
//     HemiGroundHex, RimColorHex, BgHex) are **sRGB**. Use SrgbHexToLinear() when
//     feeding them into HDR shaders, or Color.FromBytes() for standard s&box lights.
//
// Coordinate convention (proper rotation, det = +1, NO winding flip):
//   - Three.js: RH Y-up, 1 unit = 1 m  (Forward = -Z, Right = +X, Up = +Y)
//   - s&box:    RH Z-up, 1 unit = 1 in (Forward = +X, Left  = +Y, Up = +Z)
//   - ThreeToSboxDir(x, y, z) = (-z, -x, y)
//   - SboxToThreeDir(sx, sy, sz) = (-sy, sz, -sx)

using System;
using Sandbox;

namespace DuskDunes;

public sealed record TimeOfDayKeyframeData(
    // Sky dome & atmosphere (linear HDR)
    Vector3 Zenith,
    Vector3 UpperSky,
    Vector3 MidSky,
    Vector3 WarmHorizon,
    Vector3 AntiHorizon,
    Vector3 Venus,
    Vector3 SolarHorizon,
    Vector3 EarthShadow,
    Vector3 MieWide,
    Vector3 MieTight,
    Vector3 ApronAnti,
    Vector3 ApronSun,
    Vector3 SunDiscLow,
    Vector3 SunDiscHigh,
    Vector3 Corona,
    Vector3 CloudCool,
    Vector3 CloudWarm,
    Vector3 CloudEdge,
    float CloudOpacity,
    Vector3 FogGlaze,
    float FogDensityScale,
    // Terrain PBR lighting (linear HDR)
    Vector3 DirectLight,
    Vector3 SkyFillZenith,
    Vector3 SkyFillHorizon,
    Vector3 SandBounce,
    Vector3 RimScatter,
    Vector3 Glint,
    // Particles (linear HDR triples; PuffHex & EffectGrainHex are sRGB 0xRRGGBB)
    Vector3 CoolDust,
    Vector3 WarmDust,
    Vector3 ShadowGrain,
    Vector3 LitGrain,
    Vector3 GrainGlint,
    Vector3 CoolMote,
    Vector3 WarmMote,
    Vector3 ShadowSlide,
    Vector3 WarmSlide,
    Vector3 SlideGlint,
    uint PuffHex,
    uint EffectGrainHex,
    // Character analytic shadow
    Vector3 ShadowTint,
    float ShadowOpacity,
    // Scene lighting rig (sRGB hex integers + scalar intensities)
    uint KeyColorHex,
    float KeyIntensity,
    uint HemiSkyHex,
    uint HemiGroundHex,
    float HemiIntensity,
    uint RimColorHex,
    float RimIntensity,
    float EnvIntensity,
    uint BgHex,
    float Exposure,
    // Normalized atmosphere phase weights
    float NightAmount,
    float MoonAmount,
    float DuskWarmth
);

public struct TimeOfDayState
{
    public float Hour;

    // Three.js RH Y-up unit vectors (pass directly to ported GLSL/HLSL evalDuskSky expecting Y-up)
    public Vector3 SunDirThree;
    public Vector3 MoonDirThree;
    public Vector3 LightDirThree;

    // s&box RH Z-up unit vectors (assign to DirectionalLight Rotation, Scene shaders, etc.)
    public Vector3 SunDirSbox;
    public Vector3 MoonDirSbox;
    public Vector3 LightDirSbox;

    public float SkyMix;
    public float NightAmount;
    public float MoonAmount;
    public float DuskWarmth;

    // Sky dome & atmosphere (linear HDR)
    public Vector3 ZenithCol;
    public Vector3 UpperSkyCol;
    public Vector3 MidSkyCol;
    public Vector3 WarmHorizonCol;
    public Vector3 AntiHorizonCol;
    public Vector3 VenusCol;
    public Vector3 SolarHorizonCol;
    public Vector3 EarthShadowCol;
    public Vector3 MieWideCol;
    public Vector3 MieTightCol;
    public Vector3 ApronAntiCol;
    public Vector3 ApronSunCol;
    public Vector3 SunDiscLowCol;
    public Vector3 SunDiscHighCol;
    public Vector3 CoronaCol;
    public Vector3 CloudCoolCol;
    public Vector3 CloudWarmCol;
    public Vector3 CloudEdgeCol;
    public float CloudOpacity;
    public Vector3 FogGlazeCol;
    public float FogDensityScale;

    // Terrain PBR lighting (linear HDR)
    public Vector3 DirectLightCol;
    public Vector3 SkyFillZenith;
    public Vector3 SkyFillHorizon;
    public Vector3 SandBounceCol;
    public Vector3 RimScatterCol;
    public Vector3 GlintCol;

    // Particles
    public Vector3 CoolDustCol;
    public Vector3 WarmDustCol;
    public Vector3 ShadowGrainCol;
    public Vector3 LitGrainCol;
    public Vector3 GrainGlintCol;
    public Vector3 CoolMoteCol;
    public Vector3 WarmMoteCol;
    public Vector3 ShadowSlideCol;
    public Vector3 WarmSlideCol;
    public Vector3 SlideGlintCol;
    public Vector3 PuffColLinear;
    public Vector3 EffectGrainColLinear;

    // Character analytic shadow
    public Vector3 ShadowTint;
    public float ShadowOpacity;

    // Scene lighting rig (linear RGB interpolated in sRGB->linear matching Three.js Color.lerp)
    public Vector3 KeyColorLinear;
    public float KeyIntensity;
    public Vector3 HemiSkyColorLinear;
    public Vector3 HemiGroundColorLinear;
    public float HemiIntensity;
    public Vector3 RimColorLinear;
    public float RimIntensity;
    public float EnvIntensity;
    public Vector3 BgColorLinear;
    public float Exposure;
}

public static class DesertTimeOfDay
{
    public const float MetersToInches = 39.37007874f;
    public const float DefaultTimeHour = 18.75f;
    public const float CelestialOrbitTiltRad = 0.36f;

    // Iconic Dusk Dunes reference sun direction (Three.js RH Y-up)
    public static readonly Vector3 RawSunDirectionThree = new( -0.78f, 0.126f, -0.613f );

    // Precomputed orthonormal celestial great-circle basis (Three.js RH Y-up)
    // Identical to CELESTIAL_BASIS in src/scene/desertConfig.ts
    public static readonly Vector3 CelestialE1Three = new( -0.77998245f, 0.12599717f, -0.61298621f );
    public static readonly Vector3 CelestialE2Three = new( 0.31038866f, 0.92843829f, -0.20411081f );
    public static readonly Vector3 OrbitNormalThree = new( -0.54340248f, 0.34946682f, 0.76327366f );

    public static Vector3 ThreeToSboxDir( Vector3 v ) => new( -v.z, -v.x, v.y );
    public static Vector3 SboxToThreeDir( Vector3 s ) => new( -s.y, s.z, -s.x );

    public static float SrgbChannelToLinear( float c )
        => c <= 0.04045f ? c / 12.92f : MathF.Pow( (c + 0.055f) / 1.055f, 2.4f );

    public static Vector3 SrgbHexToLinear( uint hex )
    {
        float r = ((hex >> 16) & 0xFF) / 255.0f;
        float g = ((hex >> 8) & 0xFF) / 255.0f;
        float b = (hex & 0xFF) / 255.0f;
        return new Vector3(
            SrgbChannelToLinear( r ),
            SrgbChannelToLinear( g ),
            SrgbChannelToLinear( b )
        );
    }

    public static float SmoothT( float t ) => t * t * (3.0f - 2.0f * t);

    private static float Lerp( float a, float b, float t ) => a + (b - a) * t;
    private static Vector3 Lerp( Vector3 a, Vector3 b, float t ) => new(
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t,
        a.z + (b.z - a.z) * t
    );
    private static Vector3 LerpHexLinear( uint aHex, uint bHex, float t )
        => Lerp( SrgbHexToLinear( aHex ), SrgbHexToLinear( bHex ), t );

    // --- 8 Curated Presets (exact mirror of src/scene/timeOfDayData.ts) ---

    public static readonly TimeOfDayKeyframeData DuskData = new(
        Zenith: new( 0.007f, 0.011f, 0.036f ),
        UpperSky: new( 0.024f, 0.021f, 0.068f ),
        MidSky: new( 0.118f, 0.058f, 0.112f ),
        WarmHorizon: new( 0.43f, 0.148f, 0.105f ),
        AntiHorizon: new( 0.145f, 0.098f, 0.148f ),
        Venus: new( 0.32f, 0.155f, 0.188f ),
        SolarHorizon: new( 0.96f, 0.35f, 0.105f ),
        EarthShadow: new( 0.048f, 0.045f, 0.082f ),
        MieWide: new( 1.0f, 0.42f, 0.14f ),
        MieTight: new( 1.58f, 0.78f, 0.29f ),
        ApronAnti: new( 0.115f, 0.078f, 0.118f ),
        ApronSun: new( 1.06f, 0.47f, 0.175f ),
        SunDiscLow: new( 1.68f, 0.58f, 0.18f ),
        SunDiscHigh: new( 2.9f, 1.68f, 0.8f ),
        Corona: new( 1.22f, 0.49f, 0.18f ),
        CloudCool: new( 0.115f, 0.072f, 0.118f ),
        CloudWarm: new( 1.18f, 0.46f, 0.24f ),
        CloudEdge: new( 1.75f, 0.85f, 0.42f ),
        CloudOpacity: 0.36f,
        FogGlaze: new( 0.42f, 0.16f, 0.06f ),
        FogDensityScale: 1.0f,
        DirectLight: new( 2.65f, 1.12f, 0.44f ),
        SkyFillZenith: new( 0.098f, 0.098f, 0.202f ),
        SkyFillHorizon: new( 0.245f, 0.142f, 0.188f ),
        SandBounce: new( 0.145f, 0.075f, 0.06f ),
        RimScatter: new( 1.28f, 0.49f, 0.21f ),
        Glint: new( 2.5f, 1.4f, 0.75f ),
        CoolDust: new( 0.42f, 0.29f, 0.3f ),
        WarmDust: new( 0.86f, 0.54f, 0.31f ),
        ShadowGrain: new( 0.76f, 0.56f, 0.36f ),
        LitGrain: new( 0.98f, 0.8f, 0.54f ),
        GrainGlint: new( 1.0f, 0.91f, 0.74f ),
        CoolMote: new( 0.78f, 0.58f, 0.42f ),
        WarmMote: new( 0.97f, 0.79f, 0.56f ),
        ShadowSlide: new( 0.74f, 0.54f, 0.36f ),
        WarmSlide: new( 0.96f, 0.76f, 0.48f ),
        SlideGlint: new( 1.0f, 0.9f, 0.72f ),
        PuffHex: 0xe6b58b,
        EffectGrainHex: 0xd1915f,
        ShadowTint: new( 0.045f, 0.032f, 0.068f ),
        ShadowOpacity: 0.56f,
        KeyColorHex: 0xff8440,
        KeyIntensity: 2.35f,
        HemiSkyHex: 0x63619c,
        HemiGroundHex: 0x7c482e,
        HemiIntensity: 0.82f,
        RimColorHex: 0x9e5d6b,
        RimIntensity: 0.48f,
        EnvIntensity: 0.24f,
        BgHex: 0x1f1928,
        Exposure: 1.05f,
        NightAmount: 0.0f,
        MoonAmount: 0.0f,
        DuskWarmth: 1.0f
    );

    public static readonly TimeOfDayKeyframeData NightData = new(
        Zenith: new( 0.001f, 0.0028f, 0.018f ),
        UpperSky: new( 0.0025f, 0.007f, 0.042f ),
        MidSky: new( 0.008f, 0.02f, 0.078f ),
        WarmHorizon: new( 0.026f, 0.036f, 0.115f ),
        AntiHorizon: new( 0.012f, 0.022f, 0.072f ),
        Venus: new( 0.018f, 0.016f, 0.058f ),
        SolarHorizon: new( 0.038f, 0.046f, 0.135f ),
        EarthShadow: new( 0.004f, 0.008f, 0.028f ),
        MieWide: new( 0.045f, 0.072f, 0.165f ),
        MieTight: new( 0.068f, 0.105f, 0.22f ),
        ApronAnti: new( 0.009f, 0.015f, 0.046f ),
        ApronSun: new( 0.022f, 0.034f, 0.095f ),
        SunDiscLow: new( 0.0f, 0.0f, 0.0f ),
        SunDiscHigh: new( 0.0f, 0.0f, 0.0f ),
        Corona: new( 0.0f, 0.0f, 0.0f ),
        CloudCool: new( 0.007f, 0.014f, 0.038f ),
        CloudWarm: new( 0.052f, 0.082f, 0.165f ),
        CloudEdge: new( 0.14f, 0.21f, 0.36f ),
        CloudOpacity: 0.11f,
        FogGlaze: new( 0.016f, 0.03f, 0.09f ),
        FogDensityScale: 0.76f,
        DirectLight: new( 0.34f, 0.48f, 0.96f ),
        SkyFillZenith: new( 0.009f, 0.018f, 0.068f ),
        SkyFillHorizon: new( 0.014f, 0.024f, 0.064f ),
        SandBounce: new( 0.004f, 0.006f, 0.018f ),
        RimScatter: new( 0.22f, 0.36f, 0.82f ),
        Glint: new( 1.35f, 1.55f, 2.15f ),
        CoolDust: new( 0.042f, 0.065f, 0.135f ),
        WarmDust: new( 0.125f, 0.185f, 0.32f ),
        ShadowGrain: new( 0.09f, 0.14f, 0.26f ),
        LitGrain: new( 0.32f, 0.45f, 0.68f ),
        GrainGlint: new( 0.82f, 0.91f, 1.0f ),
        CoolMote: new( 0.12f, 0.18f, 0.34f ),
        WarmMote: new( 0.36f, 0.49f, 0.74f ),
        ShadowSlide: new( 0.09f, 0.13f, 0.24f ),
        WarmSlide: new( 0.28f, 0.38f, 0.58f ),
        SlideGlint: new( 0.82f, 0.92f, 1.0f ),
        PuffHex: 0x3f5888,
        EffectGrainHex: 0x3a507c,
        ShadowTint: new( 0.003f, 0.006f, 0.028f ),
        ShadowOpacity: 0.72f,
        KeyColorHex: 0x9ec0ff,
        KeyIntensity: 0.72f,
        HemiSkyHex: 0x162458,
        HemiGroundHex: 0x0a0e1f,
        HemiIntensity: 0.28f,
        RimColorHex: 0x5c84e0,
        RimIntensity: 0.48f,
        EnvIntensity: 0.05f,
        BgHex: 0x030616,
        Exposure: 1.0f,
        NightAmount: 1.0f,
        MoonAmount: 1.0f,
        DuskWarmth: 0.0f
    );

    public static readonly TimeOfDayKeyframeData BlueHourData = new(
        Zenith: new( 0.042f, 0.018f, 0.145f ),
        UpperSky: new( 0.095f, 0.036f, 0.245f ),
        MidSky: new( 0.225f, 0.078f, 0.315f ),
        WarmHorizon: new( 0.44f, 0.165f, 0.38f ),
        AntiHorizon: new( 0.26f, 0.125f, 0.35f ),
        Venus: new( 0.48f, 0.19f, 0.42f ),
        SolarHorizon: new( 0.58f, 0.22f, 0.34f ),
        EarthShadow: new( 0.105f, 0.048f, 0.195f ),
        MieWide: new( 0.52f, 0.22f, 0.44f ),
        MieTight: new( 0.72f, 0.32f, 0.48f ),
        ApronAnti: new( 0.22f, 0.115f, 0.31f ),
        ApronSun: new( 0.52f, 0.22f, 0.38f ),
        SunDiscLow: new( 0.85f, 0.36f, 0.42f ),
        SunDiscHigh: new( 1.3f, 0.68f, 0.62f ),
        Corona: new( 0.62f, 0.28f, 0.46f ),
        CloudCool: new( 0.088f, 0.048f, 0.165f ),
        CloudWarm: new( 0.48f, 0.22f, 0.42f ),
        CloudEdge: new( 0.76f, 0.42f, 0.62f ),
        CloudOpacity: 0.26f,
        FogGlaze: new( 0.32f, 0.155f, 0.32f ),
        FogDensityScale: 1.08f,
        DirectLight: new( 0.56f, 0.38f, 0.86f ),
        SkyFillZenith: new( 0.095f, 0.068f, 0.26f ),
        SkyFillHorizon: new( 0.2f, 0.115f, 0.28f ),
        SandBounce: new( 0.085f, 0.048f, 0.105f ),
        RimScatter: new( 0.66f, 0.28f, 0.62f ),
        Glint: new( 1.32f, 0.96f, 1.48f ),
        CoolDust: new( 0.28f, 0.18f, 0.38f ),
        WarmDust: new( 0.54f, 0.3f, 0.52f ),
        ShadowGrain: new( 0.34f, 0.24f, 0.44f ),
        LitGrain: new( 0.64f, 0.46f, 0.7f ),
        GrainGlint: new( 0.96f, 0.86f, 1.0f ),
        CoolMote: new( 0.4f, 0.3f, 0.56f ),
        WarmMote: new( 0.72f, 0.52f, 0.78f ),
        ShadowSlide: new( 0.32f, 0.22f, 0.42f ),
        WarmSlide: new( 0.58f, 0.4f, 0.64f ),
        SlideGlint: new( 0.94f, 0.84f, 1.0f ),
        PuffHex: 0x9b7eb4,
        EffectGrainHex: 0x8b6ca2,
        ShadowTint: new( 0.032f, 0.016f, 0.098f ),
        ShadowOpacity: 0.44f,
        KeyColorHex: 0xc29ef0,
        KeyIntensity: 0.94f,
        HemiSkyHex: 0x7658b6,
        HemiGroundHex: 0x482a54,
        HemiIntensity: 0.68f,
        RimColorHex: 0xc074b4,
        RimIntensity: 0.5f,
        EnvIntensity: 0.17f,
        BgHex: 0x221036,
        Exposure: 1.04f,
        NightAmount: 0.48f,
        MoonAmount: 0.62f,
        DuskWarmth: 0.34f
    );

    public static readonly TimeOfDayKeyframeData DawnData = new(
        Zenith: new( 0.022f, 0.062f, 0.215f ),
        UpperSky: new( 0.065f, 0.135f, 0.325f ),
        MidSky: new( 0.24f, 0.22f, 0.34f ),
        WarmHorizon: new( 0.84f, 0.46f, 0.34f ),
        AntiHorizon: new( 0.26f, 0.26f, 0.42f ),
        Venus: new( 0.62f, 0.36f, 0.44f ),
        SolarHorizon: new( 1.35f, 0.72f, 0.36f ),
        EarthShadow: new( 0.078f, 0.102f, 0.205f ),
        MieWide: new( 1.28f, 0.76f, 0.42f ),
        MieTight: new( 2.05f, 1.32f, 0.72f ),
        ApronAnti: new( 0.22f, 0.21f, 0.33f ),
        ApronSun: new( 1.34f, 0.78f, 0.42f ),
        SunDiscLow: new( 2.15f, 1.08f, 0.48f ),
        SunDiscHigh: new( 3.4f, 2.48f, 1.52f ),
        Corona: new( 1.58f, 0.94f, 0.48f ),
        CloudCool: new( 0.24f, 0.24f, 0.36f ),
        CloudWarm: new( 1.48f, 0.88f, 0.62f ),
        CloudEdge: new( 2.15f, 1.48f, 1.02f ),
        CloudOpacity: 0.32f,
        FogGlaze: new( 0.56f, 0.32f, 0.18f ),
        FogDensityScale: 1.0f,
        DirectLight: new( 3.05f, 1.88f, 1.12f ),
        SkyFillZenith: new( 0.16f, 0.22f, 0.44f ),
        SkyFillHorizon: new( 0.32f, 0.25f, 0.34f ),
        SandBounce: new( 0.16f, 0.1f, 0.08f ),
        RimScatter: new( 1.52f, 0.88f, 0.48f ),
        Glint: new( 2.95f, 2.15f, 1.4f ),
        CoolDust: new( 0.54f, 0.46f, 0.52f ),
        WarmDust: new( 0.98f, 0.74f, 0.54f ),
        ShadowGrain: new( 0.76f, 0.64f, 0.54f ),
        LitGrain: new( 1.0f, 0.88f, 0.72f ),
        GrainGlint: new( 1.0f, 0.96f, 0.86f ),
        CoolMote: new( 0.8f, 0.72f, 0.66f ),
        WarmMote: new( 1.0f, 0.88f, 0.72f ),
        ShadowSlide: new( 0.72f, 0.62f, 0.52f ),
        WarmSlide: new( 0.98f, 0.84f, 0.66f ),
        SlideGlint: new( 1.0f, 0.95f, 0.84f ),
        PuffHex: 0xf1ceb3,
        EffectGrainHex: 0xdfa982,
        ShadowTint: new( 0.055f, 0.062f, 0.145f ),
        ShadowOpacity: 0.56f,
        KeyColorHex: 0xffc092,
        KeyIntensity: 2.48f,
        HemiSkyHex: 0x7e96d4,
        HemiGroundHex: 0x805a48,
        HemiIntensity: 0.86f,
        RimColorHex: 0xc292b0,
        RimIntensity: 0.46f,
        EnvIntensity: 0.26f,
        BgHex: 0x3b3d64,
        Exposure: 1.0f,
        NightAmount: 0.06f,
        MoonAmount: 1.0f,
        DuskWarmth: 0.82f
    );

    public static readonly TimeOfDayKeyframeData MorningData = new(
        Zenith: new( 0.028f, 0.14f, 0.56f ),
        UpperSky: new( 0.075f, 0.255f, 0.72f ),
        MidSky: new( 0.21f, 0.42f, 0.78f ),
        WarmHorizon: new( 0.64f, 0.59f, 0.54f ),
        AntiHorizon: new( 0.4f, 0.54f, 0.74f ),
        Venus: new( 0.52f, 0.52f, 0.62f ),
        SolarHorizon: new( 0.96f, 0.78f, 0.54f ),
        EarthShadow: new( 0.3f, 0.4f, 0.58f ),
        MieWide: new( 0.7f, 0.62f, 0.46f ),
        MieTight: new( 1.32f, 1.16f, 0.86f ),
        ApronAnti: new( 0.46f, 0.53f, 0.64f ),
        ApronSun: new( 0.88f, 0.74f, 0.54f ),
        SunDiscLow: new( 2.25f, 1.84f, 1.24f ),
        SunDiscHigh: new( 3.45f, 3.05f, 2.38f ),
        Corona: new( 1.14f, 0.98f, 0.74f ),
        CloudCool: new( 0.48f, 0.59f, 0.76f ),
        CloudWarm: new( 1.06f, 0.96f, 0.84f ),
        CloudEdge: new( 1.48f, 1.38f, 1.18f ),
        CloudOpacity: 0.24f,
        FogGlaze: new( 0.34f, 0.27f, 0.18f ),
        FogDensityScale: 0.78f,
        DirectLight: new( 2.62f, 2.15f, 1.56f ),
        SkyFillZenith: new( 0.14f, 0.27f, 0.56f ),
        SkyFillHorizon: new( 0.26f, 0.28f, 0.36f ),
        SandBounce: new( 0.15f, 0.105f, 0.068f ),
        RimScatter: new( 1.02f, 0.82f, 0.52f ),
        Glint: new( 2.6f, 2.3f, 1.86f ),
        CoolDust: new( 0.6f, 0.56f, 0.5f ),
        WarmDust: new( 0.9f, 0.82f, 0.68f ),
        ShadowGrain: new( 0.72f, 0.62f, 0.48f ),
        LitGrain: new( 0.94f, 0.86f, 0.72f ),
        GrainGlint: new( 1.0f, 0.97f, 0.9f ),
        CoolMote: new( 0.76f, 0.7f, 0.62f ),
        WarmMote: new( 0.94f, 0.88f, 0.74f ),
        ShadowSlide: new( 0.7f, 0.6f, 0.46f ),
        WarmSlide: new( 0.9f, 0.82f, 0.66f ),
        SlideGlint: new( 1.0f, 0.96f, 0.88f ),
        PuffHex: 0xe6cda8,
        EffectGrainHex: 0xd0a67e,
        ShadowTint: new( 0.036f, 0.058f, 0.152f ),
        ShadowOpacity: 0.58f,
        KeyColorHex: 0xffdfba,
        KeyIntensity: 2.32f,
        HemiSkyHex: 0x7aa8e4,
        HemiGroundHex: 0x90643d,
        HemiIntensity: 0.8f,
        RimColorHex: 0xb4ccf0,
        RimIntensity: 0.34f,
        EnvIntensity: 0.26f,
        BgHex: 0x678cb8,
        Exposure: 0.8f,
        NightAmount: 0.0f,
        MoonAmount: 0.0f,
        DuskWarmth: 0.18f
    );

    public static readonly TimeOfDayKeyframeData NoonData = new(
        Zenith: new( 0.02f, 0.118f, 0.52f ),
        UpperSky: new( 0.055f, 0.228f, 0.68f ),
        MidSky: new( 0.165f, 0.375f, 0.74f ),
        WarmHorizon: new( 0.54f, 0.55f, 0.58f ),
        AntiHorizon: new( 0.43f, 0.53f, 0.66f ),
        Venus: new( 0.48f, 0.54f, 0.64f ),
        SolarHorizon: new( 0.7f, 0.66f, 0.58f ),
        EarthShadow: new( 0.36f, 0.45f, 0.58f ),
        MieWide: new( 0.36f, 0.34f, 0.3f ),
        MieTight: new( 0.88f, 0.85f, 0.74f ),
        ApronAnti: new( 0.46f, 0.52f, 0.6f ),
        ApronSun: new( 0.64f, 0.61f, 0.54f ),
        SunDiscLow: new( 2.4f, 2.25f, 1.88f ),
        SunDiscHigh: new( 3.65f, 3.45f, 2.98f ),
        Corona: new( 0.88f, 0.84f, 0.74f ),
        CloudCool: new( 0.48f, 0.58f, 0.74f ),
        CloudWarm: new( 0.94f, 0.92f, 0.88f ),
        CloudEdge: new( 1.26f, 1.24f, 1.18f ),
        CloudOpacity: 0.18f,
        FogGlaze: new( 0.19f, 0.165f, 0.125f ),
        FogDensityScale: 0.66f,
        DirectLight: new( 2.15f, 1.82f, 1.38f ),
        SkyFillZenith: new( 0.1f, 0.21f, 0.46f ),
        SkyFillHorizon: new( 0.19f, 0.22f, 0.3f ),
        SandBounce: new( 0.11f, 0.075f, 0.048f ),
        RimScatter: new( 0.68f, 0.56f, 0.4f ),
        Glint: new( 2.5f, 2.3f, 1.98f ),
        CoolDust: new( 0.62f, 0.58f, 0.52f ),
        WarmDust: new( 0.88f, 0.82f, 0.7f ),
        ShadowGrain: new( 0.72f, 0.62f, 0.5f ),
        LitGrain: new( 0.92f, 0.85f, 0.72f ),
        GrainGlint: new( 0.98f, 0.96f, 0.9f ),
        CoolMote: new( 0.72f, 0.67f, 0.58f ),
        WarmMote: new( 0.9f, 0.85f, 0.74f ),
        ShadowSlide: new( 0.7f, 0.6f, 0.48f ),
        WarmSlide: new( 0.88f, 0.81f, 0.68f ),
        SlideGlint: new( 0.98f, 0.95f, 0.88f ),
        PuffHex: 0xe0c8a4,
        EffectGrainHex: 0xcc9e74,
        ShadowTint: new( 0.025f, 0.042f, 0.12f ),
        ShadowOpacity: 0.62f,
        KeyColorHex: 0xffeacc,
        KeyIntensity: 2.25f,
        HemiSkyHex: 0x76a8e8,
        HemiGroundHex: 0x8e6238,
        HemiIntensity: 0.74f,
        RimColorHex: 0xb6ccf0,
        RimIntensity: 0.3f,
        EnvIntensity: 0.22f,
        BgHex: 0x5c84b2,
        Exposure: 0.62f,
        NightAmount: 0.0f,
        MoonAmount: 0.0f,
        DuskWarmth: 0.0f
    );

    public static readonly TimeOfDayKeyframeData AfternoonData = new(
        Zenith: new( 0.03f, 0.125f, 0.48f ),
        UpperSky: new( 0.08f, 0.235f, 0.64f ),
        MidSky: new( 0.235f, 0.39f, 0.7f ),
        WarmHorizon: new( 0.7f, 0.55f, 0.39f ),
        AntiHorizon: new( 0.36f, 0.45f, 0.64f ),
        Venus: new( 0.54f, 0.46f, 0.54f ),
        SolarHorizon: new( 1.12f, 0.74f, 0.39f ),
        EarthShadow: new( 0.25f, 0.31f, 0.46f ),
        MieWide: new( 0.88f, 0.64f, 0.35f ),
        MieTight: new( 1.56f, 1.18f, 0.68f ),
        ApronAnti: new( 0.39f, 0.41f, 0.52f ),
        ApronSun: new( 1.06f, 0.72f, 0.38f ),
        SunDiscLow: new( 2.15f, 1.48f, 0.8f ),
        SunDiscHigh: new( 3.4f, 2.75f, 1.85f ),
        Corona: new( 1.22f, 0.9f, 0.54f ),
        CloudCool: new( 0.42f, 0.5f, 0.66f ),
        CloudWarm: new( 1.2f, 0.92f, 0.66f ),
        CloudEdge: new( 1.72f, 1.38f, 0.98f ),
        CloudOpacity: 0.24f,
        FogGlaze: new( 0.4f, 0.27f, 0.15f ),
        FogDensityScale: 0.8f,
        DirectLight: new( 2.72f, 2.02f, 1.28f ),
        SkyFillZenith: new( 0.14f, 0.25f, 0.52f ),
        SkyFillHorizon: new( 0.28f, 0.26f, 0.34f ),
        SandBounce: new( 0.17f, 0.115f, 0.075f ),
        RimScatter: new( 1.18f, 0.8f, 0.44f ),
        Glint: new( 2.72f, 2.24f, 1.56f ),
        CoolDust: new( 0.6f, 0.5f, 0.46f ),
        WarmDust: new( 0.92f, 0.76f, 0.56f ),
        ShadowGrain: new( 0.74f, 0.6f, 0.44f ),
        LitGrain: new( 0.94f, 0.85f, 0.68f ),
        GrainGlint: new( 1.0f, 0.95f, 0.84f ),
        CoolMote: new( 0.78f, 0.69f, 0.58f ),
        WarmMote: new( 0.94f, 0.85f, 0.68f ),
        ShadowSlide: new( 0.72f, 0.58f, 0.42f ),
        WarmSlide: new( 0.92f, 0.8f, 0.6f ),
        SlideGlint: new( 1.0f, 0.94f, 0.82f ),
        PuffHex: 0xe8c8a2,
        EffectGrainHex: 0xd09e70,
        ShadowTint: new( 0.04f, 0.052f, 0.132f ),
        ShadowOpacity: 0.58f,
        KeyColorHex: 0xffd092,
        KeyIntensity: 2.38f,
        HemiSkyHex: 0x749cda,
        HemiGroundHex: 0x90623e,
        HemiIntensity: 0.82f,
        RimColorHex: 0xbcb2de,
        RimIntensity: 0.38f,
        EnvIntensity: 0.26f,
        BgHex: 0x566f98,
        Exposure: 0.82f,
        NightAmount: 0.0f,
        MoonAmount: 0.0f,
        DuskWarmth: 0.42f
    );

    public static readonly TimeOfDayKeyframeData GoldenData = new(
        Zenith: new( 0.022f, 0.072f, 0.34f ),
        UpperSky: new( 0.075f, 0.172f, 0.48f ),
        MidSky: new( 0.32f, 0.255f, 0.335f ),
        WarmHorizon: new( 0.92f, 0.46f, 0.22f ),
        AntiHorizon: new( 0.28f, 0.28f, 0.48f ),
        Venus: new( 0.58f, 0.33f, 0.4f ),
        SolarHorizon: new( 1.56f, 0.74f, 0.22f ),
        EarthShadow: new( 0.15f, 0.16f, 0.3f ),
        MieWide: new( 1.46f, 0.8f, 0.28f ),
        MieTight: new( 2.42f, 1.48f, 0.62f ),
        ApronAnti: new( 0.28f, 0.25f, 0.38f ),
        ApronSun: new( 1.52f, 0.78f, 0.28f ),
        SunDiscLow: new( 2.35f, 1.12f, 0.36f ),
        SunDiscHigh: new( 3.65f, 2.55f, 1.32f ),
        Corona: new( 1.68f, 0.94f, 0.36f ),
        CloudCool: new( 0.28f, 0.26f, 0.4f ),
        CloudWarm: new( 1.65f, 0.92f, 0.44f ),
        CloudEdge: new( 2.35f, 1.52f, 0.82f ),
        CloudOpacity: 0.34f,
        FogGlaze: new( 0.64f, 0.32f, 0.11f ),
        FogDensityScale: 0.94f,
        DirectLight: new( 3.28f, 1.78f, 0.74f ),
        SkyFillZenith: new( 0.14f, 0.2f, 0.44f ),
        SkyFillHorizon: new( 0.32f, 0.22f, 0.3f ),
        SandBounce: new( 0.2f, 0.12f, 0.07f ),
        RimScatter: new( 1.72f, 0.88f, 0.34f ),
        Glint: new( 3.18f, 2.18f, 1.18f ),
        CoolDust: new( 0.6f, 0.46f, 0.44f ),
        WarmDust: new( 1.0f, 0.72f, 0.42f ),
        ShadowGrain: new( 0.8f, 0.62f, 0.44f ),
        LitGrain: new( 1.0f, 0.86f, 0.62f ),
        GrainGlint: new( 1.0f, 0.93f, 0.78f ),
        CoolMote: new( 0.82f, 0.68f, 0.54f ),
        WarmMote: new( 1.0f, 0.84f, 0.6f ),
        ShadowSlide: new( 0.76f, 0.6f, 0.42f ),
        WarmSlide: new( 0.98f, 0.8f, 0.54f ),
        SlideGlint: new( 1.0f, 0.92f, 0.74f ),
        PuffHex: 0xf2c595,
        EffectGrainHex: 0xdca06a,
        ShadowTint: new( 0.045f, 0.042f, 0.115f ),
        ShadowOpacity: 0.58f,
        KeyColorHex: 0xffa855,
        KeyIntensity: 2.65f,
        HemiSkyHex: 0x6f84c8,
        HemiGroundHex: 0x945c38,
        HemiIntensity: 0.86f,
        RimColorHex: 0xc2869a,
        RimIntensity: 0.46f,
        EnvIntensity: 0.28f,
        BgHex: 0x3b385c,
        Exposure: 0.96f,
        NightAmount: 0.0f,
        MoonAmount: 0.0f,
        DuskWarmth: 0.76f
    );

    public static readonly (float Hour, TimeOfDayKeyframeData Data)[] Stops =
    {
        ( 0.0f, NightData ),
        ( 4.8f, NightData ),
        ( 6.0f, BlueHourData ),
        ( 7.0f, DawnData ),
        ( 9.2f, MorningData ),
        ( 13.0f, NoonData ),
        ( 15.6f, AfternoonData ),
        ( 17.5f, GoldenData ),
        ( DefaultTimeHour, DuskData ),
        ( 19.75f, BlueHourData ),
        ( 21.0f, NightData ),
        ( 24.0f, NightData ),
    };

    /// <summary>
    /// Exact 1:1 port of evaluateTimeOfDay() from src/scene/timeOfDay.ts.
    /// Zero heap allocations.
    /// </summary>
    public static void Evaluate( float rawHour, ref TimeOfDayState o )
    {
        float hour = ((rawHour % 24.0f) + 24.0f) % 24.0f;
        o.Hour = hour;

        // Pure rigid 360-degree rotation around tilted great circle passing through Dusk sun at 18:45
        if ( MathF.Abs( hour - DefaultTimeHour ) < 0.0005f )
        {
            o.SunDirThree = CelestialE1Three;
            o.MoonDirThree = -CelestialE1Three;
        }
        else
        {
            float theta = ((DefaultTimeHour - hour) / 24.0f) * MathF.PI * 2.0f;
            float cosT = MathF.Cos( theta );
            float sinT = MathF.Sin( theta );
            Vector3 sun = (CelestialE1Three * cosT + CelestialE2Three * sinT).Normal;
            o.SunDirThree = sun;
            o.MoonDirThree = -sun;
        }

        int idxA = 0;
        int idxB = Stops.Length - 1;
        for ( int i = 0; i < Stops.Length - 1; i++ )
        {
            if ( hour >= Stops[i].Hour && hour <= Stops[i + 1].Hour )
            {
                idxA = i;
                idxB = i + 1;
                break;
            }
        }

        var stopA = Stops[idxA];
        var stopB = Stops[idxB];
        float span = MathF.Max( 0.0001f, stopB.Hour - stopA.Hour );
        float t = SmoothT( Math.Clamp( (hour - stopA.Hour) / span, 0.0f, 1.0f ) );
        var a = stopA.Data;
        var b = stopB.Data;

        o.NightAmount = Lerp( a.NightAmount, b.NightAmount, t );
        o.MoonAmount = Lerp( a.MoonAmount, b.MoonAmount, t );
        o.DuskWarmth = Lerp( a.DuskWarmth, b.DuskWarmth, t );
        o.SkyMix = MathF.Min( 1.0f, o.NightAmount + o.DuskWarmth * 0.65f );

        // Active light direction: exact sunDir during day/dusk/dawn, arching overhead to moonDir at night
        float mixW = o.NightAmount;
        Vector3 sClamped = new Vector3( o.SunDirThree.x, MathF.Max( 0.07f, o.SunDirThree.y ), o.SunDirThree.z ).Normal;
        Vector3 mClamped = new Vector3( o.MoonDirThree.x, MathF.Max( 0.24f, o.MoonDirThree.y ), o.MoonDirThree.z ).Normal;
        float arch = MathF.Sin( mixW * MathF.PI ) * 0.68f;
        o.LightDirThree = new Vector3(
            Lerp( sClamped.x, mClamped.x, mixW ),
            Lerp( sClamped.y, mClamped.y, mixW ) + arch,
            Lerp( sClamped.z, mClamped.z, mixW )
        ).Normal;

        o.SunDirSbox = ThreeToSboxDir( o.SunDirThree );
        o.MoonDirSbox = ThreeToSboxDir( o.MoonDirThree );
        o.LightDirSbox = ThreeToSboxDir( o.LightDirThree );

        o.ZenithCol = Lerp( a.Zenith, b.Zenith, t );
        o.UpperSkyCol = Lerp( a.UpperSky, b.UpperSky, t );
        o.MidSkyCol = Lerp( a.MidSky, b.MidSky, t );
        o.WarmHorizonCol = Lerp( a.WarmHorizon, b.WarmHorizon, t );
        o.AntiHorizonCol = Lerp( a.AntiHorizon, b.AntiHorizon, t );
        o.VenusCol = Lerp( a.Venus, b.Venus, t );
        o.SolarHorizonCol = Lerp( a.SolarHorizon, b.SolarHorizon, t );
        o.EarthShadowCol = Lerp( a.EarthShadow, b.EarthShadow, t );
        o.MieWideCol = Lerp( a.MieWide, b.MieWide, t );
        o.MieTightCol = Lerp( a.MieTight, b.MieTight, t );
        o.ApronAntiCol = Lerp( a.ApronAnti, b.ApronAnti, t );
        o.ApronSunCol = Lerp( a.ApronSun, b.ApronSun, t );
        o.SunDiscLowCol = Lerp( a.SunDiscLow, b.SunDiscLow, t );
        o.SunDiscHighCol = Lerp( a.SunDiscHigh, b.SunDiscHigh, t );
        o.CoronaCol = Lerp( a.Corona, b.Corona, t );
        o.CloudCoolCol = Lerp( a.CloudCool, b.CloudCool, t );
        o.CloudWarmCol = Lerp( a.CloudWarm, b.CloudWarm, t );
        o.CloudEdgeCol = Lerp( a.CloudEdge, b.CloudEdge, t );
        o.CloudOpacity = Lerp( a.CloudOpacity, b.CloudOpacity, t );
        o.FogGlazeCol = Lerp( a.FogGlaze, b.FogGlaze, t );
        o.FogDensityScale = Lerp( a.FogDensityScale, b.FogDensityScale, t );

        o.DirectLightCol = Lerp( a.DirectLight, b.DirectLight, t );
        o.SkyFillZenith = Lerp( a.SkyFillZenith, b.SkyFillZenith, t );
        o.SkyFillHorizon = Lerp( a.SkyFillHorizon, b.SkyFillHorizon, t );
        o.SandBounceCol = Lerp( a.SandBounce, b.SandBounce, t );
        o.RimScatterCol = Lerp( a.RimScatter, b.RimScatter, t );
        o.GlintCol = Lerp( a.Glint, b.Glint, t );

        o.CoolDustCol = Lerp( a.CoolDust, b.CoolDust, t );
        o.WarmDustCol = Lerp( a.WarmDust, b.WarmDust, t );
        o.ShadowGrainCol = Lerp( a.ShadowGrain, b.ShadowGrain, t );
        o.LitGrainCol = Lerp( a.LitGrain, b.LitGrain, t );
        o.GrainGlintCol = Lerp( a.GrainGlint, b.GrainGlint, t );
        o.CoolMoteCol = Lerp( a.CoolMote, b.CoolMote, t );
        o.WarmMoteCol = Lerp( a.WarmMote, b.WarmMote, t );
        o.ShadowSlideCol = Lerp( a.ShadowSlide, b.ShadowSlide, t );
        o.WarmSlideCol = Lerp( a.WarmSlide, b.WarmSlide, t );
        o.SlideGlintCol = Lerp( a.SlideGlint, b.SlideGlint, t );
        o.PuffColLinear = LerpHexLinear( a.PuffHex, b.PuffHex, t );
        o.EffectGrainColLinear = LerpHexLinear( a.EffectGrainHex, b.EffectGrainHex, t );

        o.ShadowTint = Lerp( a.ShadowTint, b.ShadowTint, t );
        o.ShadowOpacity = Lerp( a.ShadowOpacity, b.ShadowOpacity, t );

        o.KeyColorLinear = LerpHexLinear( a.KeyColorHex, b.KeyColorHex, t );
        o.KeyIntensity = Lerp( a.KeyIntensity, b.KeyIntensity, t );
        o.HemiSkyColorLinear = LerpHexLinear( a.HemiSkyHex, b.HemiSkyHex, t );
        o.HemiGroundColorLinear = LerpHexLinear( a.HemiGroundHex, b.HemiGroundHex, t );
        o.HemiIntensity = Lerp( a.HemiIntensity, b.HemiIntensity, t );
        o.RimColorLinear = LerpHexLinear( a.RimColorHex, b.RimColorHex, t );
        o.RimIntensity = Lerp( a.RimIntensity, b.RimIntensity, t );
        o.EnvIntensity = Lerp( a.EnvIntensity, b.EnvIntensity, t );
        o.BgColorLinear = LerpHexLinear( a.BgHex, b.BgHex, t );
        o.Exposure = Lerp( a.Exposure, b.Exposure, t );
    }

    /// <summary>
    /// Binds evaluated state to s&box Scene components (call inside Component.OnUpdate).
    /// Attribute names match sbox/DesertSky.shader (Slang sbox.pass.v1) 1:1.
    /// NOTE: In Dusk Dunes, `keyLight` (+ hemisphere + rim) ONLY lights the character;
    /// the terrain shader uses its own linear HDR lighting uniforms listed below.
    /// </summary>
    public static void ApplyToScene(
        in TimeOfDayState s,
        float elapsedSeconds,
        DesertWind wind,
        DesertSkyWeather weather,
        DirectionalLight keyLight,
        RenderAttributes skyAttrs,
        RenderAttributes terrainAttrs = null )
    {
        // Character rig only (web uses renderer.shadowMap.enabled = false; enable Shadows if desired in s&box)
        // s&box DirectionalLight points along +Forward; negate LightDirSbox (which points TO the light)
        if ( keyLight.IsValid() )
        {
            keyLight.WorldRotation = Rotation.LookAt( -s.LightDirSbox, Vector3.Up );
            keyLight.LightColor = new Color(
                s.KeyColorLinear.x * s.KeyIntensity,
                s.KeyColorLinear.y * s.KeyIntensity,
                s.KeyColorLinear.z * s.KeyIntensity
            );
            keyLight.SkyColor = new Color(
                s.HemiSkyColorLinear.x * s.HemiIntensity,
                s.HemiSkyColorLinear.y * s.HemiIntensity,
                s.HemiSkyColorLinear.z * s.HemiIntensity
            );
        }

        // Sky shader converts view ray via SboxToThreeDir(), so pass Three.js Y-up directions directly.
        skyAttrs.Set( "SunDir", s.SunDirThree );
        skyAttrs.Set( "MoonDir", s.MoonDirThree );
        skyAttrs.Set( "NightAmount", s.NightAmount );
        skyAttrs.Set( "MoonAmount", s.MoonAmount );
        skyAttrs.Set( "Exposure", s.Exposure );
        skyAttrs.Set( "TimeSec", elapsedSeconds );

        skyAttrs.Set( "ZenithCol", s.ZenithCol );
        skyAttrs.Set( "UpperSkyCol", s.UpperSkyCol );
        skyAttrs.Set( "MidSkyCol", s.MidSkyCol );
        skyAttrs.Set( "WarmHorizonCol", s.WarmHorizonCol );
        skyAttrs.Set( "AntiHorizonCol", s.AntiHorizonCol );
        skyAttrs.Set( "VenusCol", s.VenusCol );
        skyAttrs.Set( "SolarHorizonCol", s.SolarHorizonCol );
        skyAttrs.Set( "EarthShadowCol", s.EarthShadowCol );
        skyAttrs.Set( "MieWideCol", s.MieWideCol );
        skyAttrs.Set( "MieTightCol", s.MieTightCol );
        skyAttrs.Set( "ApronAntiCol", s.ApronAntiCol );
        skyAttrs.Set( "ApronSunCol", s.ApronSunCol );
        skyAttrs.Set( "SunDiscLowCol", s.SunDiscLowCol );
        skyAttrs.Set( "SunDiscHighCol", s.SunDiscHighCol );
        skyAttrs.Set( "CoronaCol", s.CoronaCol );

        skyAttrs.Set( "CloudCoolCol", s.CloudCoolCol );
        skyAttrs.Set( "CloudWarmCol", s.CloudWarmCol );
        skyAttrs.Set( "CloudEdgeCol", s.CloudEdgeCol );
        skyAttrs.Set( "CloudOpacity", s.CloudOpacity );

        if ( wind != null )
        {
            skyAttrs.Set( "WindDir", new Vector2( wind.DirX, wind.DirZ ) );
            skyAttrs.Set( "WindOffset", new Vector2( wind.OffsetX, wind.OffsetZ ) );
            skyAttrs.Set( "WindSpeed", wind.Speed );
            skyAttrs.Set( "WindGust", wind.Gust );
        }

        if ( weather != null )
        {
            skyAttrs.Set( "CloudSeed", weather.CloudSeed );
            skyAttrs.Set( "CloudBias", weather.CloudBias );
            skyAttrs.Set( "SkySeed", weather.SkySeed );
            skyAttrs.Set( "SkySeed2", weather.SkySeed2 );
            skyAttrs.Set( "SkyMood", weather.SkyMood );
        }

        // Separate linear HDR lighting palette for terrain shader (matches terrainShader.ts)
        if ( terrainAttrs != null )
        {
            terrainAttrs.Set( "SunDir", s.SunDirThree );
            terrainAttrs.Set( "LightDir", s.LightDirThree );
            terrainAttrs.Set( "Exposure", s.Exposure );
            terrainAttrs.Set( "DirectLightCol", s.DirectLightCol );
            terrainAttrs.Set( "SkyFillZenith", s.SkyFillZenith );
            terrainAttrs.Set( "SkyFillHorizon", s.SkyFillHorizon );
            terrainAttrs.Set( "SandBounceCol", s.SandBounceCol );
            terrainAttrs.Set( "RimScatterCol", s.RimScatterCol );
            terrainAttrs.Set( "GlintCol", s.GlintCol );
            terrainAttrs.Set( "FogGlazeCol", s.FogGlazeCol );
            terrainAttrs.Set( "FogDensityScale", s.FogDensityScale );
        }
    }
}
