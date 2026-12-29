// 1:1 Slang port of Dusk Dunes shared sky noise, tone-mapping, and dithering helpers.
//
// Source of truth:
//   - src/scene/shaders/common.ts
//
// Designed as a pure Slang module so it can be imported by any s&box shader
// (`sbox.pass.v1`, `sbox.surface.v1`, `sbox.post.v1`).

module DesertSkyNoise;

// --- Optional Manual Tone-Map & sRGB Helpers ---
// Source 2 / s&box HDR post-processing ALREADY performs tone mapping and sRGB output.
// Keep these disabled by default (output linear HDR) to avoid double tone-mapping!
public float3 AcesToneMap( float3 x )
{
    static const float a = 2.51;
    static const float b = 0.03;
    static const float c = 2.43;
    static const float d = 0.59;
    static const float e = 0.14;
    return clamp( ( x * ( a * x + b ) ) / ( x * ( c * x + d ) + e ), 0.0, 1.0 );
}

public float3 LinearToSrgb( float3 col )
{
    float3 c = max( col, float3( 0.0, 0.0, 0.0 ) );
    return lerp(
        c * 12.92,
        1.055 * pow( c, float3( 1.0 / 2.4, 1.0 / 2.4, 1.0 / 2.4 ) ) - 0.055,
        step( float3( 0.0031308, 0.0031308, 0.0031308 ), c )
    );
}

public float DitherHash( float2 p )
{
    float3 p3 = frac( float3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return frac( ( p3.x + p3.y ) * p3.z );
}

// --- 2D & 3D Value Noise (exact match to cHash / cNoise / cFbm / cHash3 / cNoise3) ---
public float CHash( float2 p )
{
    float3 p3 = frac( float3( p.xyx ) * 0.1031 );
    p3 += dot( p3, p3.yzx + 33.33 );
    return frac( ( p3.x + p3.y ) * p3.z );
}

public float CNoise( float2 p )
{
    float2 i = floor( p );
    float2 f = frac( p );
    float2 u = f * f * ( 3.0 - 2.0 * f );
    return lerp(
        lerp( CHash( i ), CHash( i + float2( 1.0, 0.0 ) ), u.x ),
        lerp( CHash( i + float2( 0.0, 1.0 ) ), CHash( i + float2( 1.0, 1.0 ) ), u.x ),
        u.y
    );
}

public float CFbm( float2 p )
{
    float v = 0.0;
    float a = 0.5;
    for ( int i = 0; i < 5; i++ )
    {
        v += a * CNoise( p );
        // Explicit scalar form avoids GLSL column-major mat2 vs Slang row-major float2x2 traps.
        // Matches GLSL: mat2(1.656, 1.242, -1.242, 1.656) * p + vec2(13.1, 7.7)
        p = float2(
            1.656 * p.x - 1.242 * p.y + 13.1,
            1.242 * p.x + 1.656 * p.y + 7.7
        );
        a *= 0.48;
    }
    return v;
}

public float CHash3( float3 p )
{
    p = frac( p * 0.1031 );
    p += dot( p, p.zyx + 31.32 );
    return frac( ( p.x + p.y ) * p.z );
}

public float CNoise3( float3 p )
{
    float3 i = floor( p );
    float3 f = frac( p );
    float3 u = f * f * ( 3.0 - 2.0 * f );

    float n000 = CHash3( i );
    float n100 = CHash3( i + float3( 1.0, 0.0, 0.0 ) );
    float n010 = CHash3( i + float3( 0.0, 1.0, 0.0 ) );
    float n110 = CHash3( i + float3( 1.0, 1.0, 0.0 ) );
    float n001 = CHash3( i + float3( 0.0, 0.0, 1.0 ) );
    float n101 = CHash3( i + float3( 1.0, 0.0, 1.0 ) );
    float n011 = CHash3( i + float3( 0.0, 1.0, 1.0 ) );
    float n111 = CHash3( i + float3( 1.0, 1.0, 1.0 ) );

    float nx00 = lerp( n000, n100, u.x );
    float nx10 = lerp( n010, n110, u.x );
    float nx01 = lerp( n001, n101, u.x );
    float nx11 = lerp( n011, n111, u.x );

    return lerp( lerp( nx00, nx10, u.y ), lerp( nx01, nx11, u.y ), u.z );
}
