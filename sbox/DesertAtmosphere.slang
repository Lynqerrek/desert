// 1:1 Slang port of Dusk Dunes analytic sky & atmosphere (`evalDuskSky`).
//
// Source of truth:
//   - src/scene/shaders/atmosphere.ts
//   - src/scene/desertConfig.ts (SKY_CONFIG.atmosphere)
//
// All color fields are LINEAR HDR RGB values from DesertTimeOfDay.cs / desert_time_of_day.json.
// EvalDuskSky() expects `d` to be a unit-length direction in Three.js RH Y-up coordinates.
// Always convert s&box RH Z-up world directions with SboxToThreeDir(vWorldDir) first.

module DesertAtmosphere;

// --- Coordinate Conversion (proper rotation, det = +1, NO winding flip) ---
public float3 SboxToThreeDir( float3 s )
{
    return float3( -s.y, s.z, -s.x );
}

public float3 ThreeToSboxDir( float3 v )
{
    return float3( -v.z, -v.x, v.y );
}

// --- Atmosphere Constants (exact match to SKY_CONFIG.atmosphere in desertConfig.ts) ---
public static const float ATMO_SUN_DISC_RADIUS  = 0.029;
public static const float ATMO_HORIZON_EXP      = 5.6;
public static const float ATMO_VENUS_CENTER     = 0.075;
public static const float ATMO_VENUS_WIDTH      = 0.072;
public static const float ATMO_VENUS_WEIGHT     = 0.48;
public static const float ATMO_EARTH_SHADOW_TOP = 0.055;
public static const float ATMO_EARTH_SHADOW_W   = 0.65;
public static const float ATMO_MIE_WIDE_EXP     = 3.3;
public static const float ATMO_MIE_WIDE_W       = 0.58;
public static const float ATMO_MIE_TIGHT_EXP    = 6.4;
public static const float ATMO_MIE_TIGHT_W      = 0.72;
public static const float ATMO_DUST_APRON_EXP   = 17.5;
public static const float ATMO_DUST_APRON_W     = 0.62;
public static const float ATMO_CORONA_EXP       = 14.0;
public static const float ATMO_CORONA_W         = 0.46;

public struct DesertAtmosphereParams
{
    public float3 SunDirThree;      // Unit-length sun direction in Three.js Y-up
    public float3 MoonDirThree;     // Unit-length moon direction in Three.js Y-up
    public float3 ZenithCol;        // Linear HDR
    public float3 UpperSkyCol;      // Linear HDR
    public float3 MidSkyCol;        // Linear HDR
    public float3 WarmHorizonCol;   // Linear HDR
    public float3 AntiHorizonCol;   // Linear HDR
    public float3 VenusCol;         // Linear HDR
    public float3 SolarHorizonCol;  // Linear HDR
    public float3 EarthShadowCol;   // Linear HDR
    public float3 MieWideCol;       // Linear HDR
    public float3 MieTightCol;      // Linear HDR
    public float3 ApronAntiCol;     // Linear HDR
    public float3 ApronSunCol;      // Linear HDR
    public float3 SunDiscLowCol;    // Linear HDR
    public float3 SunDiscHighCol;   // Linear HDR
    public float3 CoronaCol;        // Linear HDR
};

// Exact 1:1 port of GLSL evalDuskSky(vec3 d, bool includeSunDisc).
// Caller must pass a unit-length direction vector in Three.js RH Y-up coordinates.
public float3 EvalDuskSky( float3 d, bool includeSunDisc, DesertAtmosphereParams p )
{
    float elev = clamp( d.y, -0.18, 1.0 );
    float h = clamp( elev, 0.0, 1.0 );

    float3 sunDir = p.SunDirThree;
    float sunDot = dot( d, sunDir );
    float sunSide = smoothstep( -0.45, 0.92, sunDot );
    float antiSun = 1.0 - smoothstep( -0.88, 0.35, sunDot );

    float3 sky = lerp( p.MidSkyCol, p.UpperSkyCol, smoothstep( 0.08, 0.42, h ) );
    sky = lerp( sky, p.ZenithCol, smoothstep( 0.32, 0.92, h ) );

    // Roll off horizon solar smudge only when sun is high (midday); 1.0 at dusk/blue hour/dawn
    float lowSunFactor = 1.0 - smoothstep( 0.20, 0.70, p.SunDirThree.y ) * 0.58;

    float3 horizonBand = lerp( p.AntiHorizonCol, p.WarmHorizonCol, smoothstep( 0.0, 0.72, sunSide ) );
    horizonBand = lerp( horizonBand, p.SolarHorizonCol, pow( max( sunSide, 0.0001 ), 2.1 ) * 0.80 * lowSunFactor );

    float vOff = ( h - ATMO_VENUS_CENTER ) * ( 1.0 / ATMO_VENUS_WIDTH );
    float venusBand = exp( -( vOff * vOff ) ) * antiSun;
    horizonBand += p.VenusCol * venusBand * ATMO_VENUS_WEIGHT;

    float earthShadow = ( 1.0 - smoothstep( 0.0, ATMO_EARTH_SHADOW_TOP, h ) ) * antiSun;
    horizonBand = lerp( horizonBand, p.EarthShadowCol, earthShadow * ATMO_EARTH_SHADOW_W );

    float horizonMix = exp( -h * ATMO_HORIZON_EXP );
    sky = lerp( sky, horizonBand, horizonMix );

    float sdPos = max( sunDot, 0.0 );
    float sd2 = sdPos * sdPos;
    float sd4 = sd2 * sd2;
    float sd8 = sd4 * sd4;
    float sd16 = sd8 * sd8;
    float mieWide = sd4 * exp( -h * ATMO_MIE_WIDE_EXP ) * ( 0.55 + 0.45 * lowSunFactor );
    float mieTight = ( sd16 * sd4 * sd2 ) * exp( -h * ATMO_MIE_TIGHT_EXP );
    sky += p.MieWideCol * mieWide * ATMO_MIE_WIDE_W;
    sky += p.MieTightCol * mieTight * ATMO_MIE_TIGHT_W;

    float dustApron = exp( -h * ATMO_DUST_APRON_EXP );
    float3 apronCol = lerp( p.ApronAntiCol, p.ApronSunCol, pow( max( sunSide, 0.0001 ), 1.55 ) );
    sky = lerp( sky, apronCol, dustApron * ATMO_DUST_APRON_W );

    if ( includeSunDisc )
    {
        float sunHorizFade = smoothstep( -0.08, 0.03, p.SunDirThree.y );
        if ( sunHorizFade > 0.005 )
        {
            float sunAngle = acos( clamp( sunDot, -1.0, 1.0 ) );
            float disc = 1.0 - smoothstep( ATMO_SUN_DISC_RADIUS * 0.72, ATMO_SUN_DISC_RADIUS * 1.12, sunAngle );
            float innerRatio = sunAngle * ( 1.0 / ATMO_SUN_DISC_RADIUS );
            float innerLimb = clamp( 1.0 - innerRatio * innerRatio, 0.0001, 1.0 );
            float hazeAtten = smoothstep( -0.02, 0.16, d.y );
            float3 sunCol = lerp( p.SunDiscLowCol, p.SunDiscHighCol, pow( innerLimb, 0.6 ) );
            sky += sunCol * disc * ( 0.45 + 0.55 * hazeAtten ) * sunHorizFade;

            float corona = exp( -sunAngle * ATMO_CORONA_EXP ) * ( 0.55 + 0.45 * hazeAtten );
            sky += p.CoronaCol * corona * ATMO_CORONA_W * sunHorizFade;
        }

        // Atmospheric lunar scatter glow (ringed moon disc itself ports from src/scene/shaders/nightSky.ts)
        if ( p.MoonDirThree.y > -0.04 )
        {
            float moonDot = dot( d, p.MoonDirThree );
            float moonAngle = acos( clamp( moonDot, -1.0, 1.0 ) );
            float mHorizFade = smoothstep( -0.025, 0.06, d.y ) * smoothstep( -0.035, 0.04, p.MoonDirThree.y );
            float moonRed = 1.0 - smoothstep( 0.0, 0.16, p.MoonDirThree.y );
            float3 haloTint = lerp( float3( 0.24, 0.35, 0.62 ), float3( 0.56, 0.38, 0.28 ), moonRed * 0.65 );
            float moonHalo = exp( -moonAngle * 6.5 ) * mHorizFade;
            sky += haloTint * moonHalo * ( 0.48 - 0.12 * moonRed );

            float lowMoonGlow = exp( -h * 6.8 )
                * pow( max( moonDot, 0.0 ), 3.0 )
                * smoothstep( -0.02, 0.06, p.MoonDirThree.y )
                * ( 1.0 - smoothstep( 0.18, 0.5, p.MoonDirThree.y ) );
            sky += lerp( float3( 0.09, 0.14, 0.26 ), float3( 0.20, 0.14, 0.12 ), moonRed * 0.5 ) * lowMoonGlow * 0.48;
        }
    }

    if ( d.y < 0.0 )
    {
        sky = lerp( sky, horizonBand * 0.42, smoothstep( 0.0, 0.18, -d.y ) );
    }

    return sky;
}
