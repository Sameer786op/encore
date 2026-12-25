// The liquid metal, drawn by the GPU. Shapes are signed distances joined with a smooth minimum, so they pull
// together like one liquid. The same drawing as the iPhone app's (ios/, MercuryShader.swift).
//
// u[0]  width, height, pixels per CSS pixel, time       u[1]  the drawing's left, top; the joins' reach; light's turn
// u[2]  logo: centre, size, how much of its edge is off u[3]  disc radius, disc to rings, play shape's edge off, how far its shadows are lifted
// u[4]  how much of the bars is metal, shadow, light look, (none)
// u[5]  u[6]  the cover's colours, which the metal picks up
// u[8 to 12] bars: centre, half size    u[13 to 17] bars: corner, reach
// u[18 to 31] drops: centre, half size  u[32 to 45] drops: corner, (none), stretch
// N     how many drops and bars there are               T     the metal's own colour: white is silver
export const DROPS = 14;
export const BARS = 5;

export const VERTEX = `#version 300 es
in vec2 q;
void main() { gl_Position = vec4(q, 0.0, 1.0); }`;

export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform vec4 u[46];
uniform ivec2 N;
uniform vec3 T;
uniform sampler2D G;
uniform float H;
out vec4 O;
#define ARGS
#define PASS
#define LOGO(c) texture(G, c).rg
#define ANGLE(y, x) atan(y, x)

float join(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }
float box(vec2 p, vec2 c, vec2 half_, float r) {
  vec2 q = abs(p - c) - half_ + vec2(r, r);
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0, 0.0))) - r;
}
vec2 logo(ARGS vec2 p) {
  vec2 q = (p - u[2].xy) / u[2].z + vec2(0.5, 0.5);
  vec2 c = clamp(q, vec2(0.02, 0.02), vec2(0.98, 0.98));
  float out_ = length(q - c) * u[2].z;
  return LOGO(c) * u[2].z + vec2(out_, out_);
}
float drop(vec2 p, vec4 b, vec4 m) {
  p = p - b.xy;
  float s = length(m.zw);
  if (s > 0.02) {
    vec2 w = m.zw / s;
    float a = dot(p, w);
    float c = dot(p, vec2(-w.y, w.x)) * sqrt(1.0 + s * 0.7);
    if (a < 0.0) { float q = min(-a / (b.z * (1.0 + s)), 1.0); c = c * (1.0 + q * q * s * 1.3); a = a / (1.0 + s); }
    return length(vec2(a, c)) - m.x;
  }
  return box(p, vec2(0.0, 0.0), b.zw, m.x);
}
float drops(ARGS vec2 p) {
  float d = 1000.0;
  for (int i = 0; i < N.x; i++) { if (u[18 + i].z > 0.3) { d = join(d, drop(p, u[18 + i], u[32 + i]), u[1].z); } }
  if (u[2].z > 0.0 && u[3].z < 40.0) { d = join(d, logo(PASS p).y + u[3].z, u[1].z); }
  return d;
}
float bars(ARGS vec2 p) {
  float d = 1000.0;
  if (u[4].x > 0.0) {
    for (int i = 0; i < N.y; i++) { if (u[8 + i].z > 0.3) { d = join(d, box(p, u[8 + i].xy, u[8 + i].zw, u[13 + i].x), u[13 + i].y); } }
  }
  if (u[2].z > 0.0) {
    vec2 v = p - u[2].xy;
    float t = u[0].w;
    float an = ANGLE(v.y, v.x);
    float disc = length(v) - u[3].x - (1.0 - u[3].y) * u[3].x * (0.055 * sin(an * 3.0 + t * 5.0) + 0.035 * sin(an * 5.0 - t * 8.0));
    d = join(d, mix(disc, logo(PASS p).x, u[3].y) + u[2].w, 12.0);
  }
  return d;
}
// chrome: a bright sky, a dark horizon, a floor that bounces light back, and the cover's colours in all of it
vec3 metal_(ARGS vec3 n) {
  float v = n.y + n.x * 0.38 + u[1].w;
  float c = 0.05 + 1.05 * smoothstep(0.12, 0.72, -v) - 0.75 * smoothstep(0.72, 1.05, -v);
  c += 0.95 * exp(-pow((v - 0.42) * 6.5, 2.0)) + 0.4 * exp(-pow((v - 0.86) * 9.0, 2.0)) + 0.3 * exp(-pow((v + 0.03) * 20.0, 2.0));
  vec3 r = c * mix(vec3(1.0, 1.0, 1.0), vec3(0.93, 0.96, 1.03), n.x * 0.5 + 0.5);
  vec3 film = vec3(0.5, 0.5, 0.5) + 0.5 * cos(6.28 * (vec3(v * 0.9, v * 0.9, v * 0.9) + vec3(0.0, 0.33, 0.67)));
  r += 0.10 * film * (1.0 - n.z);
  vec3 room = mix(u[5].xyz, u[6].xyz, clamp(0.5 + 0.55 * n.x - 0.3 * n.y, 0.0, 1.0));
  r += room * (0.02 + 0.24 * smoothstep(0.0, 0.95, n.y) + 0.10 * (1.0 - n.z));
  // lifted, for metal with something dark to read on it: its shadows go no deeper than steel
  r = mix(r, vec3(0.70, 0.73, 0.79) + 0.32 * r, u[3].w);
  return (r + vec3(0.02, 0.022, 0.028) + vec3(0.14, 0.15, 0.17) * u[4].z) * T;
}
vec4 shade(ARGS vec2 p) {
  float px = u[0].z;
  float e = 0.8;
  vec4 o = vec4(0.0, 0.0, 0.0, 0.0);
  float d = bars(PASS p);
  float d2 = drops(PASS p);
  float solid = u[2].z > 0.0 ? 1.0 : u[4].x;
  float under = max((1.0 - smoothstep(-14.0, 20.0, bars(PASS p - vec2(0.0, 9.0)))) * step(0.0, d) * solid, 1.0 - smoothstep(-8.0, 16.0, drops(PASS p - vec2(0.0, 5.0))));
  o.a = under * u[4].y;
  if (d < 3.0 && solid > 0.0) {
    vec2 g = vec2(bars(PASS p + vec2(e, 0.0)) - bars(PASS p - vec2(e, 0.0)), bars(PASS p + vec2(0.0, e)) - bars(PASS p - vec2(0.0, e))) / (2.0 * e);
    d = d / max(length(g), 0.25);
    g = g / max(length(g), 0.001);
    float a = (1.0 - smoothstep(-0.6, 0.6, d * px)) * solid;
    float edge = u[2].z > 0.0 ? mix(70.0, 13.0, clamp(u[3].y, 0.0, 1.0)) : 30.0;
    float s = 1.0 - clamp(-d / edge, 0.0, 1.0);
    // deep inside a big pane nothing bends the light but slow waves
    float t = u[0].w;
    vec2 waves = vec2(sin(p.x * 0.009 + p.y * 0.014 + t * 2.3), sin(p.y * 0.011 - p.x * 0.006 + t * 1.9 + 1.0));
    vec2 n = g * s + waves * 0.62 * (1.0 - s);
    vec3 m = metal_(PASS vec3(n, sqrt(max(1.0 - dot(n, n), 0.0))));
    o = vec4(mix(o.rgb, clamp(m, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)), a), mix(o.a, 1.0, a));
  }
  if (d2 < 3.0) {
    vec2 g = vec2(drops(PASS p + vec2(e, 0.0)) - drops(PASS p - vec2(e, 0.0)), drops(PASS p + vec2(0.0, e)) - drops(PASS p - vec2(0.0, e))) / (2.0 * e);
    d2 = d2 / max(length(g), 0.25);
    g = g / max(length(g), 0.001);
    float a = 1.0 - smoothstep(-0.6, 0.6, d2 * px);
    float s = 1.0 - clamp(-d2 / 22.0, 0.0, 1.0);
    vec3 m = metal_(PASS vec3(g * s, sqrt(max(1.0 - s * s, 0.0))));
    o = vec4(mix(o.rgb, clamp(m, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)), a), mix(o.a, 1.0, a));
  }
  return o;
}
void main() { O = shade(vec2(gl_FragCoord.x, H - gl_FragCoord.y) / u[0].z + u[1].xy); }`;
