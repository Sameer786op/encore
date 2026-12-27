package app.encore.player.ui.liquid

import org.intellij.lang.annotations.Language

// The liquid, as Android shaders (AGSL, Android 13 and newer): hot lava with a little clear water. Lava is what's live or the
// thing to press; water is the beads it throws. Shapes are signed distances joined with a smooth minimum, so they pull together
// like one liquid. The same drawing as the desktop app's (visuals/liquid/shader.ts): keep them alike.
//
// The lava is lit from below, the way a lava lamp is: its heat rises through it, thin edges let more of that light out than the
// thick middle does, and a clear coat over it catches the window above.
//
// u[0]  the drawing's left, top; pixels to a dp; time      u[1]  the joins' reach, light's turn, shadow, light it throws round itself
// u[2]  light look, how deep its edges go, how hot it is, whether there are beads of water
// u[3]  u[4]  the cover's colours, which the clear coat picks up
// u[5 to 8] the lava's own colours, from its cool skin to its core
// u[9 + 2i] a drop's centre and half its size   u[10 + 2i] its corner, water (1) or lava (0), its stretch
// o[0]  the logo's centre and size, how much of its edge is off (below 0 it swells)
// o[1]  the blob's radius, blob to rings, how much of the play shape's edge is off, how long the flood's strands are
// o[2]  how far down the flood's top edge is

internal const val LIQUID_DROPS = 12
internal const val LIQUID_VALUES = 9 + LIQUID_DROPS * 2

/** the logo's shape is a 128 x 128 picture of distances: red to the rings, green to the play shape */
internal const val LOGO_SIDE = 128

@Language("AGSL")
private const val LAVA = """
float3 heat(float h) {
  h = clamp(h, 0.0, 1.0);
  float3 c = mix(u[5].rgb, u[6].rgb, smoothstep(0.0, 0.42, h));
  c = mix(c, u[7].rgb, smoothstep(0.34, 0.74, h));
  return mix(c, u[8].rgb, smoothstep(0.70, 1.0, h));
}
// slow currents inside it: how hot it is here, 0 to 1
float current(float2 p, float t) {
  float2 q = p + 0.7 * float2(sin(p.y * 1.7 + t * 0.55), cos(p.x * 1.5 - t * 0.43));
  q += 0.45 * float2(sin(q.y * 2.3 - t * 0.37), cos(q.x * 2.1 + t * 0.31));
  return 0.5 + 0.5 * sin(q.x * 1.25 + t * 0.21) * cos(q.y * 1.35 - q.x * 0.4);
}
// n: which way the surface faces (y down), rim: 0 deep inside, 1 at the edge, hot: 0 ruby, 1 glowing, shine: of its coat
float3 lava(float3 n, float rim, float stream, float hot, float shine, float3 room) {
  float below = clamp(0.5 + 0.56 * n.y, 0.0, 1.0);
  float up = -n.y * 0.82 - n.x * 0.34;
  float h = mix(0.24, 0.62, hot) + mix(0.30, 0.20, hot) * below + mix(0.20, 0.14, hot) * (stream - 0.5);
  // light from below comes out of the thin edges
  h += rim * rim * (0.05 + 0.34 * below * below) * mix(1.0, 0.8, hot);
  float3 c = heat(h);
  // the side turned away from it is deeper
  c *= 1.0 - mix(0.40, 0.13, hot) * smoothstep(0.15, 1.0, rim) * smoothstep(0.1, 1.0, up);
  // the clear coat: a window above it, sharp and soft, and the room at its edges
  float key = max(dot(n, normalize(float3(-0.32, -0.62, 1.72))), 0.0);
  c += float3(1.0, 0.95, 0.90) * shine * (pow(key, 170.0) * 0.9 * shine + smoothstep(0.42, 0.98, up) * mix(0.24, 0.34, hot));
  c += room * pow(1.0 - n.z, 2.5) * 0.30;
  return c;
}
float join(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float drop(float2 p, float4 b, float4 m) {
  p = p - b.xy;
  float s = length(m.zw);
  if (s > 0.02) {
    float2 w = m.zw / s;
    float a = dot(p, w);
    float c = dot(p, float2(-w.y, w.x)) * sqrt(1.0 + s * 0.7);
    // behind it, it's drawn out into a tail; a box is stretched the same way as a round drop
    if (a < 0.0) { float q = min(-a / (b.z * (1.0 + s)), 1.0); c = c * (1.0 + q * q * s * 1.3); a = a / (1.0 + s); }
    p = w * a + float2(-w.y, w.x) * c;
  }
  float2 q = abs(p) - b.zw + float2(m.x, m.x);
  return min(max(q.x, q.y), 0.0) + length(max(q, float2(0.0, 0.0))) - m.x;
}
"""

/** the light round it and its shadow, the lava itself, and the beads of water; [`more`] shapes of lava are joined to the drops */
@Language("AGSL")
private const val DROPS = """
float beads(float2 p) {
  float d = 1000.0;
  for (int i = 0; i < 12; i++) { if (u[9 + 2 * i].z > 0.3 && u[10 + 2 * i].y > 0.5) { d = join(d, drop(p, u[9 + 2 * i], u[10 + 2 * i]), u[1].x); } }
  return d;
}
float4 dropsOver(float4 o, float2 p, float d, float3 room) {
  float e = 0.8;
  float px = u[0].z;
  if (d < 3.0) {
    float2 g = float2(drops(p + float2(e, 0.0)) - drops(p - float2(e, 0.0)), drops(p + float2(0.0, e)) - drops(p - float2(0.0, e))) / (2.0 * e);
    d = d / max(length(g), 0.25);
    g = g / max(length(g), 0.001);
    float a = 1.0 - smoothstep(-0.6, 0.6, d * px);
    float s = 1.0 - clamp(-d / u[2].y, 0.0, 1.0);
    float3 n = float3(g * s, sqrt(max(1.0 - s * s, 0.0)));
    n = normalize(float3(n.xy + float2(sin(u[1].y), 0.0) * 0.5 * n.z, n.z));
    float3 m = lava(n, s, current(p * 0.045, u[0].w), u[2].z, 1.0, room);
    o = float4(mix(o.rgb, clamp(m, float3(0.0), float3(1.0)), a), mix(o.a, 1.0, a));
  }
  if (u[2].w > 0.0) {
    float d3 = beads(p);
    if (d3 < 2.0) {
      // a bead of clear water: hardly there in the middle, bright where it turns away, with the lava's light at its foot
      float2 g = float2(beads(p + float2(e, 0.0)) - beads(p - float2(e, 0.0)), beads(p + float2(0.0, e)) - beads(p - float2(0.0, e))) / (2.0 * e);
      g = g / max(length(g), 0.001);
      float a = 1.0 - smoothstep(-0.6, 0.6, d3 * px);
      float s = 1.0 - clamp(-d3 / 9.0, 0.0, 1.0);
      float3 n = float3(g * s, sqrt(max(1.0 - s * s, 0.0)));
      float key = pow(max(dot(n, normalize(float3(-0.42, -0.62, 1.4))), 0.0), 60.0);
      float ring = pow(s, 3.0) * (0.35 + 0.65 * abs(dot(g, float2(-0.5, -0.86))));
      float foot = smoothstep(0.1, 1.0, n.y) * s;
      float3 lit = float3(1.0, 0.98, 0.96) * (0.10 + key + ring * 0.8) + u[7].rgb * foot * 0.75;
      // on a light page its edge is a dark line instead
      lit = mix(lit, float3(1.0, 0.98, 0.96) * (0.92 + key) * (1.0 - ring * 0.8) + u[7].rgb * foot * 0.6, u[2].x);
      float solid = clamp(0.14 + 0.12 * u[2].x + key + ring * 0.75 + foot * 0.5, 0.0, 1.0) * a;
      o = float4(o.rgb * (1.0 - solid) + min(lit, float3(1.0)) * solid, o.a + (1.0 - o.a) * solid);
    }
  }
  return o;
}
"""

/** drops of lava and beads of water */
@Language("AGSL")
internal const val DROPS_SHADER = """
uniform float4 u[33];
$LAVA
float drops(float2 p) {
  float d = 1000.0;
  for (int i = 0; i < 12; i++) { if (u[9 + 2 * i].z > 0.3 && u[10 + 2 * i].y < 0.5) { d = join(d, drop(p, u[9 + 2 * i], u[10 + 2 * i]), u[1].x); } }
  return d;
}
$DROPS
half4 main(float2 at) {
  float2 p = at / u[0].z + u[0].xy;
  float d = drops(p);
  // far from everything there is nothing to draw, not even its light
  if (min(d, u[2].w > 0.0 ? beads(p) : 1000.0) > 34.0) { return half4(0.0); }
  float3 room = mix(u[3].rgb, u[4].rgb, 0.5);
  float under = u[1].z > 0.0 ? 1.0 - smoothstep(-8.0, 16.0, drops(p - float2(0.0, 5.0))) : 0.0;
  float glow = u[1].w * exp(-max(d, 0.0) * 0.17) * step(0.0, d);
  float4 o = float4(u[7].rgb * glow, max(under * u[1].z, glow));
  return half4(dropsOver(o, p, d, room));
}
"""

/** the opening: the logo, which floods the screen and runs away, and the drops with it */
@Language("AGSL")
internal const val OPENING_SHADER = """
uniform float4 u[33];
uniform float4 o[3];
uniform shader G;
$LAVA
float2 logo(float2 p) {
  float2 q = (p - o[0].xy) / o[0].z + float2(0.5, 0.5);
  float2 c = clamp(q, float2(0.02, 0.02), float2(0.98, 0.98));
  float away = length(q - c) * o[0].z;
  return float2(G.eval(c * 128.0).rg) * o[0].z + float2(away, away);
}
float drops(float2 p) {
  float d = 1000.0;
  for (int i = 0; i < 12; i++) { if (u[9 + 2 * i].z > 0.3 && u[10 + 2 * i].y < 0.5) { d = join(d, drop(p, u[9 + 2 * i], u[10 + 2 * i]), u[1].x); } }
  if (o[0].z > 0.0 && o[1].z < 40.0) { d = join(d, logo(p).y + o[1].z, u[1].x); }
  return d;
}
$DROPS
float body(float2 p) {
  float t = u[0].w;
  float d = 1000.0;
  if (o[0].z > 0.0) {
    float2 v = p - o[0].xy;
    float an = atan(v.y, v.x + 0.0001);
    float far = min(1.0, length(v) / max(o[1].x, 1.0));
    float disc = length(v) - o[1].x - (1.0 - o[1].y) * o[1].x * far * far * (0.055 * sin(an * 3.0 + t * 5.0) + 0.035 * sin(an * 5.0 - t * 8.0));
    d = mix(disc, logo(p).x, o[1].y) + o[0].w;
  }
  if (o[1].w > 0.0) {
    // the flood runs down and away, and leaves strands hanging behind it
    float e = o[2].x + 16.0 * sin(p.x * 0.013 + t * 2.3) + 9.0 * sin(p.x * 0.031 - t * 3.1);
    e -= o[1].w * (pow(abs(sin(p.x * 0.0205 + 0.6)), 9.0) * 0.42 + pow(abs(sin(p.x * 0.0131 + 2.0)), 14.0) * 0.72 + pow(abs(sin(p.x * 0.0317 + 1.1)), 16.0) * 0.30);
    d = min(d, (e - p.y) * 0.72);
  }
  return d;
}
half4 main(float2 at) {
  float2 p = at / u[0].z + u[0].xy;
  float px = u[0].z;
  float t = u[0].w;
  float e = 0.8;
  float d = body(p);
  float d2 = drops(p);
  float near = min(d, d2);
  if (min(near, beads(p)) > 34.0) { return half4(0.0); }
  float3 room = mix(u[3].rgb, u[4].rgb, clamp(0.5 + p.x / 800.0, 0.0, 1.0));
  float glow = u[1].w * exp(-max(near, 0.0) * 0.17) * step(0.0, near);
  float4 c = float4(u[7].rgb * glow, glow);
  if (d < 3.0) {
    float edge = o[0].z > 0.0 && o[0].w > -20.0 ? mix(min(70.0, max(4.0, o[1].x * 0.92)), 13.0, clamp(o[1].y, 0.0, 1.0)) : 34.0;
    float a = 1.0;
    float s = 0.0;
    float2 g = float2(0.0);
    if (d > -edge) {
      g = float2(body(p + float2(e, 0.0)) - body(p - float2(e, 0.0)), body(p + float2(0.0, e)) - body(p - float2(0.0, e))) / (2.0 * e);
      float l = d / max(length(g), 0.25);
      g = g / max(length(g), 0.001);
      a = 1.0 - smoothstep(-0.6, 0.6, l * px);
      s = 1.0 - clamp(-l / edge, 0.0, 1.0);
    }
    // deep inside a flood nothing bends the light but slow waves
    float2 waves = float2(sin(p.x * 0.0062 + p.y * 0.0098 + t * 2.1 + 1.3 * sin(p.x * 0.0037 - t)), sin(p.y * 0.0088 - p.x * 0.0041 + t * 1.7 + 1.0 + 1.1 * sin(p.y * 0.0029 + p.x * 0.0021)));
    float2 n = g * s + waves * 0.40 * (1.0 - s);
    float3 m = lava(float3(n, sqrt(max(1.0 - dot(n, n), 0.0))), s, 0.5 + (current(p * 0.0058, t * 1.5) - 0.5) * 1.15, 0.0, 0.34 + 0.66 * s, room);
    c = float4(mix(c.rgb, clamp(m, float3(0.0), float3(1.0)), a), mix(c.a, 1.0, a));
  }
  return half4(dropsOver(c, p, d2, room));
}
"""
