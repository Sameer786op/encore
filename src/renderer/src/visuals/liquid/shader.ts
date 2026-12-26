// The liquid, drawn by the GPU: hot lava with a little clear water. Lava is what's live or the thing to press; water is
// the beads it throws. Shapes are signed distances joined with a smooth minimum, so they pull together like one liquid.
//
// The lava is lit from below, the way a lava lamp is: its heat rises through it, thin edges let more of that light out
// than the thick middle does, and a clear coat over it catches the window above.
//
// u[0]  width, height, pixels per CSS pixel, time       u[1]  the drawing's left, top; the joins' reach; light's turn
// u[2]  logo: centre, size, how much of its edge is off u[3]  disc radius, disc to rings, play shape's edge off, how hot the drops are
// u[4]  how much of the bars is lava, shadow, light look, the light it throws round itself
// u[5]  u[6]  the cover's colours, which the clear coat picks up
// u[7]  the flood: how far down its top edge is, how long the strands are that it leaves hanging; how deep the drops' edges go
// u[8 to 12] bars: centre, half size    u[13 to 17] bars: corner, reach
// u[18 to 31] drops: centre, half size  u[32 to 45] drops: corner, water (1) or lava (0), stretch
// N     how many drops and bars there are               L     the lava's own colours, from its cool skin to its core
export const DROPS = 14;
export const BARS = 5;

export const VERTEX = `#version 300 es
in vec2 q;
void main() { gl_Position = vec4(q, 0.0, 1.0); }`;

/** the lava's colours by heat, and what a rounded piece of it looks like; the lake (sea/shaders.ts) is made of the same */
export const LAVA = `
vec3 heat_(vec3 l0, vec3 l1, vec3 l2, vec3 l3, float h) {
  h = clamp(h, 0.0, 1.0);
  vec3 c = mix(l0, l1, smoothstep(0.0, 0.42, h));
  c = mix(c, l2, smoothstep(0.34, 0.74, h));
  return mix(c, l3, smoothstep(0.70, 1.0, h));
}
// slow currents inside it: how hot it is here, 0 to 1
float current_(vec2 p, float t) {
  vec2 q = p + 0.7 * vec2(sin(p.y * 1.7 + t * 0.55), cos(p.x * 1.5 - t * 0.43));
  q += 0.45 * vec2(sin(q.y * 2.3 - t * 0.37), cos(q.x * 2.1 + t * 0.31));
  return 0.5 + 0.5 * sin(q.x * 1.25 + t * 0.21) * cos(q.y * 1.35 - q.x * 0.4);
}
// n: which way the surface faces (y down), rim: 0 deep inside, 1 at the edge, hot: 0 ruby, 1 glowing, shine: of its coat
vec3 lava_(vec3 l0, vec3 l1, vec3 l2, vec3 l3, vec3 n, float rim, float current, float hot, float shine, vec3 room) {
  float below = clamp(0.5 + 0.56 * n.y, 0.0, 1.0);
  float up = -n.y * 0.82 - n.x * 0.34;
  float h = mix(0.24, 0.62, hot) + mix(0.30, 0.20, hot) * below + mix(0.20, 0.14, hot) * (current - 0.5);
  // light from below comes out of the thin edges
  h += rim * rim * (0.05 + 0.34 * below * below) * mix(1.0, 0.8, hot);
  vec3 c = heat_(l0, l1, l2, l3, h);
  // the side turned away from it is deeper
  c *= 1.0 - mix(0.40, 0.13, hot) * smoothstep(0.15, 1.0, rim) * smoothstep(0.1, 1.0, up);
  // the clear coat: a window above it, sharp and soft, and the room at its edges
  float key = max(dot(n, normalize(vec3(-0.32, -0.62, 1.72))), 0.0);
  c += vec3(1.0, 0.95, 0.90) * shine * (pow(key, 170.0) * 0.9 * shine + smoothstep(0.42, 0.98, up) * mix(0.24, 0.34, hot));
  c += room * pow(1.0 - n.z, 2.5) * 0.30;
  return c;
}
`;

export const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform vec4 u[46];
uniform ivec2 N;
uniform vec3 L[4];
uniform sampler2D G;
uniform float H;
out vec4 O;
#define ARGS
#define PASS
#define LOGO(c) texture(G, c).rg
#define ANGLE(y, x) atan(y, x)
${LAVA}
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
// the drops of lava (kind 0) or of water (kind 1)
float drops(ARGS vec2 p, float kind) {
  float d = 1000.0;
  for (int i = 0; i < N.x; i++) { if (u[18 + i].z > 0.3 && abs(u[32 + i].y - kind) < 0.5) { d = join(d, drop(p, u[18 + i], u[32 + i]), u[1].z); } }
  if (kind < 0.5 && u[2].z > 0.0 && u[3].z < 40.0) { d = join(d, logo(PASS p).y + u[3].z, u[1].z); }
  return d;
}
float bars(ARGS vec2 p) {
  float d = 1000.0;
  if (u[4].x > 0.0) {
    for (int i = 0; i < N.y; i++) { if (u[8 + i].z > 0.3) { d = join(d, box(p, u[8 + i].xy, u[8 + i].zw, u[13 + i].x), u[13 + i].y); } }
  }
  float t = u[0].w;
  if (u[2].z > 0.0) {
    vec2 v = p - u[2].xy;
    float an = ANGLE(v.y, v.x);
    float far = min(1.0, length(v) / max(u[3].x, 1.0));
    float disc = length(v) - u[3].x - (1.0 - u[3].y) * u[3].x * far * far * (0.055 * sin(an * 3.0 + t * 5.0) + 0.035 * sin(an * 5.0 - t * 8.0));
    d = join(d, mix(disc, logo(PASS p).x, u[3].y) + u[2].w, 12.0);
  }
  if (u[7].y > 0.0) {
    // the flood runs down and away, and leaves strands hanging behind it
    float e = u[7].x + 16.0 * sin(p.x * 0.013 + t * 2.3) + 9.0 * sin(p.x * 0.031 - t * 3.1);
    e -= u[7].y * (pow(abs(sin(p.x * 0.0205 + 0.6)), 9.0) * 0.42 + pow(abs(sin(p.x * 0.0131 + 2.0)), 14.0) * 0.72 + pow(abs(sin(p.x * 0.0317 + 1.1)), 16.0) * 0.30);
    d = join(d, (e - p.y) * 0.72, 40.0);
  }
  return d;
}
vec4 shade(ARGS vec2 p) {
  float px = u[0].z;
  float t = u[0].w;
  float e = 0.8;
  vec4 o = vec4(0.0, 0.0, 0.0, 0.0);
  float d = bars(PASS p);
  float d2 = drops(PASS p, 0.0);
  float solid = u[2].z > 0.0 || u[7].y > 0.0 ? 1.0 : u[4].x;
  vec3 room = mix(u[5].xyz, u[6].xyz, clamp(0.5 + p.x / max(u[0].x, 1.0) * 0.5, 0.0, 1.0));
  float under = max((1.0 - smoothstep(-14.0, 20.0, bars(PASS p - vec2(0.0, 9.0)))) * step(0.0, d) * solid, 1.0 - smoothstep(-8.0, 16.0, drops(PASS p - vec2(0.0, 5.0), 0.0)));
  o.a = under * u[4].y;
  // the light it throws on what's round it
  float near = min(d2, solid > 0.0 ? d : 1000.0);
  float glow = u[4].w * exp(-max(near, 0.0) * 0.17) * step(0.0, near);
  o = vec4(o.rgb * (1.0 - glow) + L[2] * glow, max(o.a, glow));
  if (d < 3.0 && solid > 0.0) {
    vec2 g = vec2(bars(PASS p + vec2(e, 0.0)) - bars(PASS p - vec2(e, 0.0)), bars(PASS p + vec2(0.0, e)) - bars(PASS p - vec2(0.0, e))) / (2.0 * e);
    d = d / max(length(g), 0.25);
    g = g / max(length(g), 0.001);
    float a = (1.0 - smoothstep(-0.6, 0.6, d * px)) * solid;
    float edge = u[2].z > 0.0 && u[2].w > -20.0 ? mix(min(70.0, max(4.0, u[3].x * 0.92)), 13.0, clamp(u[3].y, 0.0, 1.0)) : 34.0;
    float s = 1.0 - clamp(-d / edge, 0.0, 1.0);
    // deep inside a flood nothing bends the light but slow waves
    vec2 waves = vec2(sin(p.x * 0.0062 + p.y * 0.0098 + t * 2.1 + 1.3 * sin(p.x * 0.0037 - t)), sin(p.y * 0.0088 - p.x * 0.0041 + t * 1.7 + 1.0 + 1.1 * sin(p.y * 0.0029 + p.x * 0.0021)));
    vec2 n = g * s + waves * 0.40 * (1.0 - s);
    vec3 m = lava_(L[0], L[1], L[2], L[3], vec3(n, sqrt(max(1.0 - dot(n, n), 0.0))), s, 0.5 + (current_(p * 0.0058, t * 1.5) - 0.5) * 1.15, 0.0, 0.34 + 0.66 * s, room);
    o = vec4(mix(o.rgb, clamp(m, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)), a), mix(o.a, 1.0, a));
  }
  if (d2 < 3.0) {
    vec2 g = vec2(drops(PASS p + vec2(e, 0.0), 0.0) - drops(PASS p - vec2(e, 0.0), 0.0), drops(PASS p + vec2(0.0, e), 0.0) - drops(PASS p - vec2(0.0, e), 0.0)) / (2.0 * e);
    d2 = d2 / max(length(g), 0.25);
    g = g / max(length(g), 0.001);
    float a = 1.0 - smoothstep(-0.6, 0.6, d2 * px);
    float s = 1.0 - clamp(-d2 / u[7].z, 0.0, 1.0);
    vec3 n = vec3(g * s, sqrt(max(1.0 - s * s, 0.0)));
    n = normalize(vec3(n.xy + vec2(sin(u[1].w), 0.0) * 0.5 * n.z, n.z));
    vec3 m = lava_(L[0], L[1], L[2], L[3], n, s, current_(p * 0.045, t), u[3].w, 1.0, room);
    o = vec4(mix(o.rgb, clamp(m, vec3(0.0, 0.0, 0.0), vec3(1.0, 1.0, 1.0)), a), mix(o.a, 1.0, a));
  }
  float d3 = drops(PASS p, 1.0);
  if (d3 < 2.0) {
    // a bead of clear water: hardly there in the middle, bright where it turns away, with the lava's light at its foot
    vec2 g = vec2(drops(PASS p + vec2(e, 0.0), 1.0) - drops(PASS p - vec2(e, 0.0), 1.0), drops(PASS p + vec2(0.0, e), 1.0) - drops(PASS p - vec2(0.0, e), 1.0)) / (2.0 * e);
    g = g / max(length(g), 0.001);
    float a = 1.0 - smoothstep(-0.6, 0.6, d3 * px);
    float s = 1.0 - clamp(-d3 / 9.0, 0.0, 1.0);
    vec3 n = vec3(g * s, sqrt(max(1.0 - s * s, 0.0)));
    float key = pow(max(dot(n, normalize(vec3(-0.42, -0.62, 1.4))), 0.0), 60.0);
    float ring = pow(s, 3.0) * (0.35 + 0.65 * abs(dot(g, vec2(-0.5, -0.86))));
    float foot = smoothstep(0.1, 1.0, n.y) * s;
    vec3 lit = vec3(1.0, 0.98, 0.96) * (0.10 + key + ring * 0.8) + L[2] * foot * 0.75;
    // on a light page its edge is a dark line instead
    lit = mix(lit, vec3(1.0, 0.98, 0.96) * (0.92 + key) * (1.0 - ring * 0.8) + L[2] * foot * 0.6, u[4].z);
    float solid3 = clamp(0.14 + 0.12 * u[4].z + key + ring * 0.75 + foot * 0.5, 0.0, 1.0) * a;
    o = vec4(o.rgb * (1.0 - solid3) + min(lit, vec3(1.0, 1.0, 1.0)) * solid3, o.a + (1.0 - o.a) * solid3);
  }
  return o;
}
void main() { O = shade(vec2(gl_FragCoord.x, H - gl_FragCoord.y) / u[0].z + u[1].xy); }`;
