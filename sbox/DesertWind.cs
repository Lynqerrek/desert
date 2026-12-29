// Exact 1:1 C# port of src/scene/desertWind.ts and the randomized sky weather state
// from src/scene/createDesertScene.ts (randomizeSkyState / updateCloudWeather).

using System;
using Sandbox;

namespace DuskDunes;

public sealed class DesertWind
{
    private readonly float _baseAngle;

    // Three.js XZ plane (matches shader WindDir / WindOffset uniforms directly)
    public float DirX { get; private set; }
    public float DirZ { get; private set; }
    public float Speed { get; private set; } = 1.85f;
    public float Gust { get; private set; } = 0.58f;
    public float OffsetX { get; private set; }
    public float OffsetZ { get; private set; }

    public DesertWind( float windDirX = 0.86f, float windDirZ = 0.51f )
    {
        float len = MathF.Sqrt( windDirX * windDirX + windDirZ * windDirZ );
        _baseAngle = MathF.Atan2( windDirZ / len, windDirX / len );
        DirX = MathF.Cos( _baseAngle );
        DirZ = MathF.Sin( _baseAngle );
    }

    public void Update( float elapsed, float dt )
    {
        // Organic wind vane meander around dune wind axis (+/- ~14 deg)
        float angleDrift =
            MathF.Sin( elapsed * 0.22f + 0.4f ) * 0.18f +
            MathF.Sin( elapsed * 0.46f - 1.1f ) * 0.095f +
            MathF.Sin( elapsed * 0.85f + 2.3f ) * 0.04f;
        float angle = _baseAngle + angleDrift;
        DirX = MathF.Cos( angle );
        DirZ = MathF.Sin( angle );

        // Brisk dusk wind with rolling gusts (~8-12s waves, lulls ~0.95, sweeps ~2.9)
        float swell = MathF.Sin( elapsed * 0.56f + 0.6f ) * 0.5f + 0.5f;
        float pulse = MathF.Sin( elapsed * 1.15f + 1.4f ) * 0.5f + 0.5f;
        float shimmer = MathF.Sin( elapsed * 2.15f - 0.9f ) * 0.5f + 0.5f;

        float gustWave = MathF.Pow( swell, 1.35f ) * 0.95f + MathF.Pow( pulse, 1.8f ) * 0.55f;
        float targetSpeed = 0.95f + gustWave * 1.25f + shimmer * 0.25f;
        float blend = 1.0f - MathF.Exp( -MathF.Max( 0.0f, dt ) * 2.8f );
        Speed += ( targetSpeed - Speed ) * blend;

        Gust = Math.Clamp( ( Speed - 0.95f ) / 1.65f, 0.0f, 1.0f );

        // Integrated drift offset keeps airborne grains & clouds accelerating seamlessly
        OffsetX += DirX * Speed * dt;
        OffsetZ += DirZ * Speed * dt;
    }
}

public sealed class DesertSkyWeather
{
    public Vector3 SkySeed { get; private set; }
    public Vector4 SkySeed2 { get; private set; }
    public Vector2 CloudSeed { get; private set; }
    public float CloudBias { get; private set; }
    public Vector4 SkyMood { get; private set; }

    private float _cloudBaseBias;
    private float _cloudBreathPhase;

    public DesertSkyWeather()
    {
        Randomize( 0.0f );
    }

    public void Randomize( float elapsed = 0.0f, Random rng = null )
    {
        rng ??= Random.Shared;
        float R() => (float)rng.NextDouble();

        SkySeed = new Vector3( R() * 900.0f + 20.0f, R() * 900.0f + 20.0f, R() * 900.0f + 20.0f );
        SkySeed2 = new Vector4( R() * 100.0f + 1.0f, R() * 100.0f + 1.0f, R() * 100.0f + 1.0f, R() * 100.0f + 1.0f );
        CloudSeed = new Vector2( ( R() - 0.5f ) * 420.0f, ( R() - 0.5f ) * 420.0f );

        // Ranges from lush scattered cumulus (-0.044) to crystal-clear starry desert night (+0.046)
        _cloudBaseBias = -0.044f + R() * 0.090f;
        _cloudBreathPhase = R() * MathF.PI * 2.0f;

        SkyMood = new Vector4(
            R(),                                                          // x: airglow hue & strength
            ( R() > 0.5f ? 1.0f : -1.0f ) * ( 0.45f + R() * 0.65f ),      // y: Venus side & spread
            ( R() - 0.5f ) * 2.0f,                                        // z: zodiacal lean & ring roll variation
            R()                                                           // w: Milky Way silver-blue <-> honey-amber shift
        );

        Update( elapsed );
    }

    public void Update( float elapsed )
    {
        // Subtle slow breathing of desert cloud coverage over minutes
        CloudBias = _cloudBaseBias + MathF.Sin( elapsed * 0.022f + _cloudBreathPhase ) * 0.014f;
    }
}
