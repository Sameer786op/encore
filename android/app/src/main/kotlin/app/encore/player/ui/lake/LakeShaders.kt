package app.encore.player.ui.lake

import org.intellij.lang.annotations.Language

// What the graphics card draws for the lake (OpenGL ES 3): covers standing in clear water over it and mirrored in it, the lava
// itself (a plane whose slope is a few slow waves and the rings the music sends out, with a skin that cracks where it's hot),
// giant letters, and buttons of clear water that bend what's behind them. The desktop app's `sea/shaders.ts`: keep them alike.
// `half` and other GLSL ES words are reserved: a shader that uses one fails without a word.

private const val HEAD = """#version 300 es
precision highp float; precision highp int;
"""

/** the lava's colours by heat, and what a rounded piece of it looks like */
@Language("GLSL")
private const val LAVA = """
vec3 heat_(vec3 l0, vec3 l1, vec3 l2, vec3 l3, float h) {
  h = clamp(h, 0.0, 1.0);
  vec3 c = mix(l0, l1, smoothstep(0.0, 0.42, h));
  c = mix(c, l2, smoothstep(0.34, 0.74, h));
  return mix(c, l3, smoothstep(0.70, 1.0, h));
}
float current_(vec2 p, float t) {
  vec2 q = p + 0.7 * vec2(sin(p.y * 1.7 + t * 0.55), cos(p.x * 1.5 - t * 0.43));
  q += 0.45 * vec2(sin(q.y * 2.3 - t * 0.37), cos(q.x * 2.1 + t * 0.31));
  return 0.5 + 0.5 * sin(q.x * 1.25 + t * 0.21) * cos(q.y * 1.35 - q.x * 0.4);
}
vec3 lava_(vec3 l0, vec3 l1, vec3 l2, vec3 l3, vec3 n, float rim, float current, float hot, float shine, vec3 room) {
  float below = clamp(0.5 + 0.56 * n.y, 0.0, 1.0);
  float up = -n.y * 0.82 - n.x * 0.34;
  float h = mix(0.24, 0.62, hot) + mix(0.30, 0.20, hot) * below + mix(0.20, 0.14, hot) * (current - 0.5);
  h += rim * rim * (0.05 + 0.34 * below * below) * mix(1.0, 0.8, hot);
  vec3 c = heat_(l0, l1, l2, l3, h);
  c *= 1.0 - mix(0.40, 0.13, hot) * smoothstep(0.15, 1.0, rim) * smoothstep(0.1, 1.0, up);
  float key = max(dot(n, normalize(vec3(-0.32, -0.62, 1.72))), 0.0);
  c += vec3(1.0, 0.95, 0.90) * shine * (pow(key, 170.0) * 0.9 * shine + smoothstep(0.42, 0.98, up) * mix(0.24, 0.34, hot));
  c += room * pow(1.0 - n.z, 2.5) * 0.30;
  return c;
}
"""

/** the lava's colours, the playing cover's (cA, cB), the time, and whether it lies in a light page */
@Language("GLSL")
private const val SHARED = """
uniform vec3 L[4]; uniform vec3 cA, cB; uniform float T, lit;
$LAVA
vec3 heat(float h){ return heat_(L[0],L[1],L[2],L[3],h); }
vec3 room(float x){ return mix(cA,cB,clamp(0.5+0.5*x,0.0,1.0)); }
"""

/** covers the whole picture with one triangle */
internal const val SCREEN_VERTEX = "$HEAD layout(location=0) in vec2 q; out vec2 uv; void main(){ uv=q; gl_Position=vec4(q,0.0,1.0); }"

/**
 * The side of the picture of noise, which is drawn once and repeats without a seam. Reading it is far cheaper than working it
 * out for every pixel, and its smaller copies keep the far lava from shimmering.
 */
internal const val NOISE_SIDE = 512

// red and green: two soft fields of clouds, which push the lava's skin about and say where it's hotter
// blue: how far a point is from the nearest crack between the plates of its skin, 0 on the crack    alpha: fine grain
internal const val NOISE_FRAGMENT = """$HEAD
out vec4 O;
const int PLATES=6;
float chance(ivec2 c, int cells, uint seed){ uvec2 u=uvec2((c%cells+cells)%cells); uint h=(u.x+1u)*374761393u^(u.y+1u)*668265263u^(seed+1u)*2147483647u; h=(h^(h>>13))*1274126177u; return float((h^(h>>16))>>8)/16777215.0; }
float bumps(vec2 p, int cells, uint seed){ p*=float(cells); ivec2 i=ivec2(floor(p)); vec2 f=fract(p); f=f*f*f*(f*(f*6.0-15.0)+10.0);
  return mix(mix(chance(i,cells,seed),chance(i+ivec2(1,0),cells,seed),f.x),mix(chance(i+ivec2(0,1),cells,seed),chance(i+ivec2(1,1),cells,seed),f.x),f.y); }
float clouds(vec2 p, int first, uint seed){ float sum=0.0, weight=0.5; for(int i=0;i<5;i++){ sum+=bumps(p,first<<i,seed+uint(i))*weight; weight*=0.5; } return sum/0.96875; }
vec2 middle(ivec2 c){ return vec2(0.12)+0.76*vec2(chance(c,PLATES,71u),chance(c,PLATES,72u)); }
float crack(vec2 p){ p*=float(PLATES); ivec2 i=ivec2(floor(p)); vec2 f=fract(p); vec2 near=vec2(9.0); float best=99.0, least=9.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 m=vec2(x,y)+middle(i+ivec2(x,y))-f; float d=dot(m,m); if(d<best){ best=d; near=m; } }
  for(int y=-2;y<=2;y++) for(int x=-2;x<=2;x++){ vec2 m=vec2(x,y)+middle(i+ivec2(x,y))-f; vec2 gap=m-near; if(dot(gap,gap)>1e-5) least=min(least,dot(0.5*(m+near),normalize(gap))); }
  return least; }
// clouds seldom reach either end, so they're spread over the whole range
void main(){ vec2 p=gl_FragCoord.xy/$NOISE_SIDE.0; float a=clouds(p,4,3u), b=clouds(p,4,19u);
  // the cracks wander, as real ones do
  O=vec4((a-0.5)*1.7+0.5,(b-0.5)*1.7+0.5,crack(p+(vec2(a,b)-0.5)*0.11)*1.9,clouds(p,16,41u)); }"""

// at: x, y, z, yaw    how: size, light, alpha, water round it    kind: 0 a cover, 1 a drop of lava, 2 a drop of water; how much of its picture is in
internal const val COVER_VERTEX = """$HEAD
layout(location=0) in vec2 q; uniform vec4 at, how;
uniform mat4 VP; uniform float flip;
out vec2 vq; out vec3 wp;
void main(){
  vec2 p=q*1.22*how.x; vq=p;
  float cy=cos(at.w), sy=sin(at.w); vec3 w=at.xyz+vec3(p.x*cy, p.y, -p.x*sy);
  wp=w; if(flip>0.5) w.y=-w.y; gl_Position=VP*vec4(w,1.0); }"""

internal const val COVER_FRAGMENT = """$HEAD$SHARED
in vec2 vq; in vec3 wp; out vec4 O;
uniform vec4 at, how; uniform vec2 kind; uniform sampler2D C; uniform vec3 fog; uniform float bass, flip, PX;
float shape(vec2 p){ float r=how.x*0.0375; vec2 k=abs(p)-how.x*0.5+r; return min(max(k.x,k.y),0.0)+length(max(k,0.0))-r; }
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
vec3 picture(vec2 uv, float blur){
  vec2 to=vec2(clamp(uv.x,0.004,0.996),1.0-clamp(uv.y,0.004,0.996)); float foot=max(fwidth(uv.x),fwidth(uv.y));
  vec3 col=mix(vec3(0.10,0.055,0.055),vec3(0.86,0.80,0.78),lit)*(1.0+0.35*uv.y);
  if(kind.y>0.0) col=mix(col,textureLod(C,to,max(0.0,log2(foot*PX))+blur).rgb,kind.y);
  return col; }
void main(){
  if(wp.y<-0.002) discard;
  if(kind.x>0.5){ // a drop thrown up out of the lake
    float r=length(vq)/(how.x*0.5), e=fwidth(r); if(r>1.0+e) discard; vec2 k=vq/(how.x*0.5); float edge=1.0-smoothstep(1.0-e,1.0+e,r);
    vec3 n=vec3(k.x,-k.y,sqrt(max(0.0,1.0-r*r)));
    if(kind.x<1.5){ O=vec4(clamp(lava_(L[0],L[1],L[2],L[3],n,r,0.5+0.5*sin(T*3.0+how.x*90.0),0.55,1.0,room(k.x)),0.0,1.4),1.0)*edge; return; }
    float key=pow(max(dot(n,normalize(vec3(-0.42,-0.62,1.4))),0.0),60.0), rim=pow(r,3.0); vec3 w=vec3(1.0,0.97,0.94)*(key+rim*(0.25+0.5*max(-n.y,0.0)))+L[2]*smoothstep(0.0,1.0,n.y)*r*0.9;
    O=vec4(w,clamp(0.10+key+rim*0.6,0.0,1.0))*edge; return; }
  float s=how.x, d=shape(vq), aa=fwidth(d)*0.9+0.0005; vec2 uv=vq/s+0.5;
  float in_=1.0-smoothstep(-aa,aa,d);
  vec3 col=picture(uv,0.0);
  // light that slides over the glass as a cover turns
  float sheen=exp(-pow((uv.x+uv.y*0.45-0.72+at.w*0.9)*3.1,2.0))*0.11+exp(-pow((uv.x+uv.y*0.45-0.38+at.w*0.9)*9.0,2.0))*0.05;
  float br=min(how.y,1.0); col=col*how.y+fog*(1.0-br)+sheen*how.y*(1.0-lit*0.5);
  // the lake lights it from below
  float low=clamp(wp.y,0.0,4.0); vec3 fire=mix(L[1],L[2],0.6); col+=fire*exp(-low*4.2)*(0.34+0.26*bass)*(1.0-0.72*col)*(1.0-0.5*lit);
  vec4 o=vec4(col*in_,in_);
  if(how.w>0.004){ // the song that plays stands in clear water: it bends the cover's edge, and catches the lake's light at its foot
    vec2 un=vq/max(length(vq),1e-4); float drip=noise(un*2.6+vec2(9.0,T*0.35))*0.6+noise(un*5.5+vec2(T*0.3,20.0))*0.4;
    float w=s*how.w*(0.017+0.013*drip+0.010*bass); float e=0.004*s; vec2 g=vec2(shape(vq+vec2(e,0))-shape(vq-vec2(e,0)),shape(vq+vec2(0,e))-shape(vq-vec2(0,e))); g/=max(length(g),1e-5);
    float t=(d-w*0.30)/w; float ring=1.0-smoothstep(1.0-aa/w*1.6,1.0+aa/w*1.6,abs(t));
    if(ring>0.001){
      float z=sqrt(max(0.0,1.0-t*t)); vec3 n=normalize(vec3(g.x*t,-g.y*t,z+0.05));
      // through it: the cover, turned over and spread the way a round bead of water spreads it, its colours parted a little
      vec2 to=uv-g*(d+w*(2.6-2.2*t))/s; vec2 part=g*w*0.35/s;
      vec3 through=vec3(picture(to+part,2.2).r,picture(to,2.2).g,picture(to-part,2.2).b)*how.y;
      float facing=dot(n,normalize(vec3(-0.45,-0.80,0.55))), foot=smoothstep(-0.2,1.0,n.y);
      float line=exp(-pow((t+0.42)*6.5,2.0))*max(dot(vec3(g.x,-g.y,0.0),normalize(vec3(-0.45,0.89,0.0))),0.0);
      vec3 wet=through*(0.62+0.45*z)+vec3(1.0,0.97,0.94)*(pow(max(facing,0.0),10.0)*0.95+line*0.70+pow(max(-facing,0.0),14.0)*0.50+pow(1.0-z,2.5)*0.38);
      wet+=fire*(foot*(0.30+0.9*exp(-low*1.6))+exp(-low*5.0)*0.5)*(0.7+0.5*bass);
      // its outer half lies over the lake, and lets it through
      float body=mix(0.62,1.0,smoothstep(0.35,-0.25,t)); body=max(body,clamp(max(wet.r,max(wet.g,wet.b)),0.0,1.0));
      vec4 water=vec4(min(wet,vec3(1.3))*body,body);
      o=mix(o,water+o*(1.0-body),ring); }
  }
  float dip=flip>0.5?0.0:(1.0-smoothstep(0.0,0.035,wp.y)); o.rgb+=heat(0.86)*0.75*o.a*dip; // where it touches the lake
  O=o*how.z; }"""

internal const val FLOOR_FRAGMENT = """$HEAD$SHARED
in vec2 uv; out vec4 O; uniform sampler2D R, S; uniform mat4 IVP; uniform vec3 eye; uniform float bass; uniform vec4 ring[10]; uniform vec3 back; uniform vec2 glow; uniform vec3 foot; uniform float px;
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
// how the surface leans, and in w how much a ring has stirred it here
vec3 slope(vec2 p, float far){ vec2 g=vec2(0.0); float t=T, stir=0.0;
  vec2 w=p+0.35*vec2(sin(p.y*0.9+t*0.23),cos(p.x*0.8-t*0.20));
  const vec2 D[5]=vec2[5](vec2(0.86,0.51),vec2(-0.42,0.91),vec2(0.17,-0.98),vec2(-0.93,-0.36),vec2(0.61,0.79));
  const vec3 A[5]=vec3[5](vec3(1.0,0.034,0.36),vec3(1.5,0.026,0.47),vec3(2.4,0.012,0.65),vec3(3.6,0.0066,0.88),vec3(6.4,0.0024,1.2));
  for(int i=0;i<5;i++){ float f=i>3?(1.0-far):1.0; g+=D[i]*A[i].x*A[i].y*cos(dot(D[i],w)*A[i].x+t*A[i].z)*f*(1.0+bass*0.8); }
  for(int i=0;i<10;i++){ if(ring[i].w<0.002) continue; vec2 v=p-ring[i].xy; float r=length(v)+1e-4, e=r-ring[i].z*1.55; float en=exp(-e*e*7.0)*exp(-ring[i].z*0.95)*ring[i].w; g+=v/r*cos(e*11.0)*en*0.55; stir+=en*(0.6+0.4*cos(e*11.0)); }
  return vec3(g,stir); }
// the lake's skin at p: how hot it shows, and how high it stands. Its plates are thick and rounded, like wax that's half set
vec2 skin(vec2 p, float stir, float near, float far){
  vec2 flow=vec2(0.0105,0.0062)*T;
  vec2 w=texture(S,p*0.075+flow).rg-0.5; w+=0.6*(texture(S,p*0.17-flow*1.6+w*0.35).gr-0.5);
  vec4 k=texture(S,p*0.082+w*0.17+flow*0.7); float broad=texture(S,p*0.045-flow*0.8+w*0.1).g;
  // cracks open wide where the lake runs hot, and close to threads where it's calm
  float open=mix(0.012,0.24,clamp(smoothstep(0.50,0.90,broad)*0.55+near*0.60+stir*0.9+bass*0.08,0.0,1.0));
  float gap=1.0-smoothstep(open*0.2,open+0.06+0.25*far,k.b);
  float warm=0.15+0.20*k.r+0.16*near;
  float glowing=mix(0.36+0.30*smoothstep(0.40,0.85,broad)+0.18*near,0.16,far);
  float dome=smoothstep(open*0.2,open+0.42,k.b);
  // the light comes out along the plates' edges too, where they're thin
  return vec2(clamp(warm+gap*glowing+(1.0-dome)*(1.0-gap)*0.16*(1.0-far)+stir*0.34+bass*0.06*gap,0.0,1.0),dome*(0.85+0.15*k.a)); }
void main(){
  vec4 a=IVP*vec4(uv,-1.0,1.0), b=IVP*vec4(uv,1.0,1.0); vec3 rd=normalize(b.xyz/b.w-a.xyz/a.w);
  float up=rd.y; vec2 c=uv-glow; c.x*=0.8; float gl=exp(-dot(c,c)*1.5)*0.8;
  // over the lake: its own haze low down, and the light of the playing cover
  float haze=exp(-max(up,0.0)*7.5);
  vec3 sky=back+mix(room(uv.x)*0.50,L[1],0.40)*(gl*(0.24+0.14*bass))*mix(1.0,0.28,lit)+mix(L[1],L[2],0.25)*haze*mix(0.19+0.10*bass,0.12,lit)*(0.45+0.55*exp(-c.x*c.x*0.35));
  vec3 col=sky;
  if(up<-0.0005){
    float t=-eye.y/up; vec3 p=eye+rd*t; float dist=t, far=smoothstep(4.6,13.0,dist);
    vec3 lean=slope(p.xz,far); vec2 q=p.xz-foot.xy; float near=exp(-dot(q*vec2(0.8,1.0),q*vec2(0.8,1.0))/max(0.05,foot.z*foot.z))*step(0.001,foot.z);
    vec2 here=skin(p.xz,lean.z,near,far); float e=0.10+0.015*dist; float dx=skin(p.xz+vec2(e,0.0),lean.z,near,far).y-here.y, dz=skin(p.xz+vec2(0.0,e),lean.z,near,far).y-here.y;
    vec2 bump=vec2(dx,dz)/e*0.085*(1.0-far*0.85);
    vec3 n=normalize(vec3(-lean.x-bump.x,1.0,-lean.y-bump.y));
    float fr=mix(0.10,1.0,pow(1.0-max(dot(-rd,n),0.0),3.2));
    vec2 ruv=uv*0.5+0.5+vec2(n.x,n.z*0.9)*(1.15/(1.0+dist*0.13))*vec2(0.55,0.8);
    // softer where the lava leans, and where a sharp fold squeezes a lot of the picture into one pixel
    vec2 step_=fwidth(ruv)*vec2(textureSize(R,0)); float lod=max(1.4+far*2.2+clamp(length(lean.xy)*9.0,0.0,1.6),min(7.0,1.0+log2(max(max(step_.x,step_.y),0.5))));
    vec4 refl=textureLod(R,ruv,lod);
    vec3 r=reflect(rd,n); float v=r.y;
    // what it gives off: in daylight it all glows, its plates only a little less than its cracks
    float shown=mix(here.x,0.46+here.x*0.62,lit); vec3 m=heat(shown)*mix(mix(0.42,1.0,lit),1.12,smoothstep(0.18,0.75,here.x));
    m=mix(m,m*0.55+room(r.x)*0.10,far*0.4);
    // what its wet skin gives back: the cover, a window high above, the haze behind
    float box=exp(-pow((v-0.44)*7.5,2.0))*0.80+exp(-pow((v-0.72)*12.0,2.0))*0.40;
    vec3 coat=refl.rgb*(0.50+0.50*fr)+(vec3(1.0,0.90,0.86)*0.42+room(r.x)*0.38)*box*(0.10+fr)+L[1]*0.12*fr;
    float glint=pow(max(0.0,dot(r,normalize(vec3(0.25,0.62,-0.74)))),110.0);
    m=m*(1.0-0.55*refl.a*(0.5+0.5*fr))+coat+vec3(1.0,0.94,0.88)*glint*0.75;
    if(lit>0.0) m=mix(m,mix(m,back,0.04+0.42*far),lit);
    float fade=smoothstep(0.0,0.035,-up)*exp(-max(0.0,dist-7.0)*0.085);
    col=mix(sky,m,fade); }
  // sparks rise off it
  if(lit<0.5){ vec2 g=vec2(uv.x*3.6,uv.y*5.2); for(int i=0;i<2;i++){ float k=float(i); vec2 s=g*(1.0+k*0.7); s.y-=T*(0.30+0.16*k); s.x+=0.35*sin(T*0.5+s.y*0.9+k*2.0); vec2 id=floor(s), f=fract(s)-0.5; float pick=hash(id+k*17.0);
      if(pick>0.80){ vec2 o=(vec2(hash(id+3.1),hash(id+7.7))-0.5)*0.7; float r=length((f-o)*vec2(1.0,1.2)); float life=smoothstep(-0.15,0.05,up)*smoothstep(0.42,0.0,up); col+=L[2]*(smoothstep(0.030,0.0,r)*1.1+exp(-r*26.0)*0.22)*life*(0.35+0.65*sin(T*(1.5+pick*2.0)+pick*40.0)*0.5+0.3); } } }
  O=vec4(max(col,0.0),1.0); }"""

/** the lake on the screen: drawn small, so it's spread smoothly over the bigger picture, and bent by the buttons of water over it */
internal const val SHOW_FRAGMENT = """$HEAD
in vec2 uv; out vec4 O; uniform sampler2D F; uniform vec3 L[4]; uniform vec3 stone; uniform vec2 screen; uniform float T, lit, px;
// buttons of clear water: left, top, width, height in dp; and each one's corner and how much of it is there
uniform vec4 pane[5]; uniform vec2 how[5];
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
vec3 smooth_(vec2 at){ // four readings between the points give what sixteen would
  vec2 size=vec2(textureSize(F,0)), p=at*size-0.5, i=floor(p), f=p-i;
  vec2 w0=(1.0-f)*(1.0-f)*(1.0-f)/6.0, w1=(4.0-6.0*f*f+3.0*f*f*f)/6.0, w3=f*f*f/6.0, w2=1.0-w0-w1-w3;
  vec2 a=w0+w1, b=w2+w3; vec2 lo=(i-0.5+w1/a)/size, hi=(i+1.5+w3/b)/size;
  return (textureLod(F,lo,0.0).rgb*a.x+textureLod(F,vec2(hi.x,lo.y),0.0).rgb*b.x)*a.y+(textureLod(F,vec2(lo.x,hi.y),0.0).rgb*a.x+textureLod(F,hi,0.0).rgb*b.x)*b.y; }
float box(vec2 p, vec2 size, float r){ vec2 q=abs(p)-size+r; return min(max(q.x,q.y),0.0)+length(max(q,vec2(0.0)))-r; }
void main(){
  vec2 at=uv*0.5+0.5; vec3 col=smooth_(at);
  vec2 dp=vec2(gl_FragCoord.x,screen.y-gl_FragCoord.y)/px;
  for(int i=0;i<5;i++){ if(how[i].y<0.01) continue;
    vec2 size=pane[i].zw*0.5, p=dp-pane[i].xy-size; float r=how[i].x, d=box(p,size,r); if(d>1.0) continue;
    float a=(1.0-smoothstep(-0.5,0.5,d*px))*how[i].y;
    vec2 g=vec2(box(p+vec2(0.5,0.0),size,r)-d,box(p+vec2(0.0,0.5),size,r)-d); g/=max(length(g),1e-3);
    // a rounded slab of water: clear and flat in the middle, and near its edge it folds in what lies outside
    float edge=clamp(1.0+d/13.0,0.0,1.0), bend=edge*edge*edge; vec2 off=-g*bend*17.0+vec2(sin(p.y*0.21+T*0.9),cos(p.x*0.17-T*0.7))*0.9;
    vec2 to=at+vec2(off.x,-off.y)*px/screen;
    vec3 thru=vec3(textureLod(F,to+vec2(0.0016,0.0),2.0).r,textureLod(F,to,2.0).g,textureLod(F,to-vec2(0.0016,0.0),2.0).b);
    float y=clamp((p.y+size.y)/(2.0*size.y),0.0,1.0);
    vec3 wet=mix(thru,stone,mix(0.40,0.62,lit))+vec3(1.0,0.97,0.94)*(0.10*(1.0-smoothstep(0.0,0.5,y))+0.34*bend*max(-g.y*0.8-g.x*0.3,0.0))+L[2]*(0.20*smoothstep(0.55,1.0,y)+0.42*bend*max(g.y,0.0));
    col=mix(col,wet,a); }
  // a little grain, or the dark parts come out in steps
  O=vec4(col+(hash(gl_FragCoord.xy+fract(T)*60.0)-0.5)*0.012,1.0); }"""

internal const val WORDS_VERTEX = """$HEAD layout(location=0) in vec2 q; uniform mat4 VP; uniform vec4 box; uniform float z, flip; out vec2 uv; out float y;
void main(){ uv=q+0.5; vec3 w=vec3(box.xy+q*box.zw,z); y=w.y; if(flip>0.5) w.y=-w.y; gl_Position=VP*vec4(w,1.0);}"""

internal const val WORDS_FRAGMENT = """$HEAD$SHARED
in vec2 uv; in float y; out vec4 O; uniform sampler2D X; uniform float alpha;
void main(){ if(y<0.0) discard; vec4 t=texture(X,vec2(uv.x,1.0-uv.y)); vec2 px=1.6/vec2(textureSize(X,0));
  vec2 g=vec2(texture(X,vec2(uv.x+px.x*3.0,1.0-uv.y)).g-texture(X,vec2(uv.x-px.x*3.0,1.0-uv.y)).g, texture(X,vec2(uv.x,1.0-uv.y+px.y*3.0)).g-texture(X,vec2(uv.x,1.0-uv.y-px.y*3.0)).g);
  vec3 n=normalize(vec3(-g*1.9+vec2(sin(uv.x*7.0+T*0.6+sin(T*0.45)*0.4)*0.10,(uv.y-0.5)*-0.9),0.75)); float rim=clamp(length(g)*1.3,0.0,1.0);
  vec3 m=lava_(L[0],L[1],L[2],L[3],n,rim,current_(uv*vec2(9.0,2.4),T),0.12,0.9,room(uv.x*2.0-1.0)); m+=heat(0.8)*exp(-max(y,0.0)*2.6)*0.55;
  O=vec4(clamp(m,0.0,1.3),1.0)*t.r*alpha; }"""
