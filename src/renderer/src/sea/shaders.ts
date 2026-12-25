// What the GPU draws for the sea: covers standing in the air and mirrored under the surface, the surface itself
// (a plane whose slope is a few slow waves and the rings the music sends out), and the song's name in chrome.
// `half` and other GLSL ES words are reserved: a shader that uses one fails without a word.

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
`;

/** chrome: a bright sky, a dark horizon, a floor that throws light back, with the cover's colours in all of it */
const METAL = `
uniform vec3 cA, cB, tint; uniform float T, lit;
vec3 metal(vec3 n, float turn){
  float v = n.y + n.x*0.38 - 0.37 + turn;
  float c = 0.05 + 1.05*smoothstep(0.12,0.72,-v) - 0.75*smoothstep(0.72,1.05,-v);
  c += 0.95*exp(-pow((v-0.42)*6.5,2.0)) + 0.4*exp(-pow((v-0.86)*9.0,2.0)) + 0.3*exp(-pow((v+0.03)*20.0,2.0));
  vec3 r = c*mix(vec3(1.0),vec3(0.93,0.96,1.03),n.x*0.5+0.5);
  vec3 film = vec3(0.5)+0.5*cos(6.28*(vec3(v*0.9)+vec3(0.0,0.33,0.67)));
  r += 0.10*film*(1.0-n.z);
  vec3 room = mix(cA,cB,clamp(0.5+0.55*n.x-0.3*n.y,0.0,1.0));
  r += room*(0.03+0.34*smoothstep(0.0,0.95,n.y)+0.14*(1.0-n.z));
  return (r + vec3(0.02,0.022,0.028) + vec3(0.14,0.15,0.17)*lit)*tint;
}`;

export const COVER_VERTEX = `${HEAD}
layout(location=0) in vec2 q; layout(location=1) in vec4 a; layout(location=2) in vec4 b; layout(location=3) in vec4 c; layout(location=4) in vec3 d;
uniform mat4 VP; uniform float flip, floorY;
out vec2 vq; out vec3 wp; flat out vec4 vb, vc; flat out vec3 vd; out float vz;
void main(){
  float size=b.x, m=0.11; vec2 p=q*(1.0+2.0*m)*size; vq=p;
  float cy=cos(a.w), sy=sin(a.w), cr=cos(d.y), sr=sin(d.y);
  p=mat2(cr,sr,-sr,cr)*p; vec3 w=a.xyz+vec3(p.x*cy, p.y, -p.x*sy);
  wp=w; if(flip>0.5) w.y=2.0*floorY-w.y; gl_Position=VP*vec4(w,1.0); vb=b; vc=c; vd=d; vz=gl_Position.w; }`;

export const COVER_FRAGMENT = `${HEAD}${METAL}
in vec2 vq; in vec3 wp; flat in vec4 vb, vc; flat in vec3 vd; in float vz; out vec4 O;
uniform sampler2DArray C; uniform sampler2D big; uniform vec3 fog; uniform float floorY, bass, flip, PX;
// vb: size, round (0 a square, 1 a circle), layer (-1 a drop of metal, -2 no picture yet), light
// vc: alpha, rim, how much of the picture is in, blur    vd: yaw (for the sheen), roll, how much of the big picture is in
float shape(vec2 p){ float h=vb.x*0.5, r=h*mix(0.075,1.0,vb.y); vec2 k=abs(p)-h+r; float d=min(max(k.x,k.y),0.0)+length(max(k,0.0))-r; return d; }
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
void main(){
  if(wp.y<floorY-0.002) discard;
  if(vb.z>-1.5&&vb.z<-0.5){ float r=length(vq)/(vb.x*0.5), e=fwidth(r); if(r>1.0+e) discard; vec2 k=vq/(vb.x*0.5); vec3 m=clamp(metal(vec3(k.x,-k.y,sqrt(max(0.0,1.0-r*r))),0.0),0.0,1.4); O=vec4(m,1.0)*(1.0-smoothstep(1.0-e,1.0+e,r))*vc.x; return; }
  float s=vb.x, d=shape(vq), aa=fwidth(d)*0.9+0.0005; vec2 uv=vq/s+0.5;
  float in_=1.0-smoothstep(-aa,aa,d);
  vec2 at=vec2(clamp(uv.x,0.0,1.0),1.0-clamp(uv.y,0.0,1.0)); float foot=max(fwidth(uv.x),fwidth(uv.y));
  vec3 col=mix(vec3(0.085,0.088,0.1),vec3(0.8,0.81,0.84),lit)*(1.0+0.35*uv.y);
  if(vb.z>-0.5&&vc.z>0.0) col=mix(col,textureLod(C,vec3(at,vb.z),max(0.0,log2(foot*PX))+vc.w).rgb,vc.z);
  if(vd.z>0.0) col=mix(col,textureLod(big,at,max(0.0,log2(foot*1024.0))).rgb,vd.z);
  // light that slides over the glass as a cover turns
  float sheen=exp(-pow((uv.x+uv.y*0.45-0.72+vd.x*0.9)*3.1,2.0))*0.13+exp(-pow((uv.x+uv.y*0.45-0.38+vd.x*0.9)*9.0,2.0))*0.05;
  float br=min(vb.w,1.0); col=col*vb.w+fog*(1.0-br)+sheen*vb.w*(1.0-lit*0.5); col+=smoothstep(-0.012*s-aa,0.0,d)*0.16*vb.w;
  vec4 o=vec4(col*in_,in_);
  if(vc.y>0.004){ // the song that plays is held in liquid metal
    vec2 un=vq/max(length(vq),1e-4); float drip=noise(un*2.6+vec2(9.0,T*0.35))*0.6+noise(un*5.5+vec2(T*0.3,20.0))*0.4;
    float w=s*vc.y*(0.010+0.013*drip+0.012*bass); float e=0.004*s; vec2 g=vec2(shape(vq+vec2(e,0))-shape(vq-vec2(e,0)),shape(vq+vec2(0,e))-shape(vq-vec2(0,e))); g/=max(length(g),1e-5);
    float t=(d-w*0.45)/w; float ring=1.0-smoothstep(1.0-aa/w*1.6,1.0+aa/w*1.6,abs(t));
    float z=sqrt(max(0.0,1.0-t*t)); vec3 m=clamp(metal(normalize(vec3(g.x*t,-g.y*t,z+0.001)),sin(T*0.5)*0.15),0.0,1.4)*mix(1.0,vb.w,0.4);
    o=vec4(mix(o.rgb,m,ring),mix(o.a,1.0,ring)); }
  float dip=flip>0.5?0.0:(1.0-smoothstep(0.0,0.03,wp.y-floorY)); o.rgb=mix(o.rgb,o.rgb+vec3(0.75,0.8,0.9)*0.5*o.a,dip); // where the metal wets it
  O=o*vc.x; }`;

export const FLOOR_VERTEX = `${HEAD}layout(location=0) in vec2 q; out vec2 uv; void main(){uv=q; gl_Position=vec4(q,0.0,1.0);}`;

export const FLOOR_FRAGMENT = `${HEAD}${METAL}
in vec2 uv; out vec4 O; uniform sampler2D R; uniform mat4 IVP; uniform vec3 eye; uniform float floorY, bass, sea; uniform vec4 ring[10]; uniform float swell; uniform vec3 back; uniform float clear; uniform vec4 glow;
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
vec2 slope(vec2 p, float far){ vec2 g=vec2(0.0); float t=T;
  vec2 w=p+0.35*vec2(sin(p.y*0.9+t*0.31),cos(p.x*0.8-t*0.27));
  const vec2 D[6]=vec2[6](vec2(0.86,0.51),vec2(-0.42,0.91),vec2(0.17,-0.98),vec2(-0.93,-0.36),vec2(0.61,0.79),vec2(-0.71,0.70));
  const vec3 A[6]=vec3[6](vec3(1.1,0.026,0.55),vec3(1.7,0.020,0.72),vec3(2.9,0.0095,1.0),vec3(4.3,0.0055,1.35),vec3(7.7,0.0022,1.9),vec3(12.1,0.0011,2.5));
  for(int i=0;i<6;i++){ float f=i>3?(1.0-far):1.0; g+=D[i]*A[i].x*A[i].y*cos(dot(D[i],w)*A[i].x+t*A[i].z)*f*(1.0+bass*0.8)*swell; }
  for(int i=0;i<10;i++){ if(ring[i].w<0.002) continue; vec2 v=p-ring[i].xy; float r=length(v)+1e-4, e=r-ring[i].z*1.75; float en=exp(-e*e*7.0)*exp(-ring[i].z*0.95)*ring[i].w; g+=v/r*cos(e*11.0)*en*0.55; }
  return g; }
void main(){
  vec4 a=IVP*vec4(uv,-1.0,1.0), b=IVP*vec4(uv,1.0,1.0); vec3 rd=normalize(b.xyz/b.w-a.xyz/a.w);
  float up=rd.y; vec2 c=uv-glow.xy; c.x*=1.6; float gl=exp(-dot(c,c)*1.5)*glow.z;
  vec3 sky=back+mix(cA,cB,smoothstep(-0.7,0.7,uv.x))*(gl*(0.46+0.16*bass))*mix(1.0,0.22,lit);
  float solid=1.0-clear;
  vec3 col=sky;
  if(up<-0.0005 && sea>0.001){
    float t=(floorY-eye.y)/up; vec3 p=eye+rd*t; float dist=t, far=smoothstep(5.0,16.0,dist);
    vec2 g=slope(p.xz,far); vec3 n=normalize(vec3(-g.x,1.0,-g.y));
    float fr=mix(0.42,1.0,pow(1.0-max(dot(-rd,n),0.0),3.0));
    vec2 off=vec2(n.x,n.z*0.9)*(1.15/(1.0+dist*0.13)); vec2 ruv=uv*0.5+0.5+off*vec2(0.55,0.8);
    float lod=1.0+far*2.2+clamp(length(g)*9.0,0.0,1.6);
    vec4 refl=textureLod(R,ruv,lod);
    vec3 r=reflect(rd,n);
    float v=r.y; float box=exp(-pow((v-0.40)*8.5,2.0))*0.50+exp(-pow((v-0.66)*13.0,2.0))*0.34+smoothstep(0.86,1.0,v)*0.5;
    vec3 tintOf=mix(cA,cB,clamp(r.x*0.9+0.5,0.0,1.0));
    vec3 env=box*(vec3(0.62,0.66,0.74)*0.85+tintOf*0.95)+tintOf*0.045;
    vec3 m=refl.rgb*(0.92*fr+0.10)+env*fr*0.72;
    float glint=pow(max(0.0,dot(r,normalize(vec3(0.25,0.62,-0.74)))),90.0); m+=glint*vec3(1.0)*0.9;
    m*=mix(vec3(1.0),tint,0.6);
    if(lit>0.0){ // on silver: a bright pool, dark only where a wave turns away
      vec3 pool=back*(0.93+0.10*v)-vec3(0.30,0.28,0.24)*exp(-pow((v-0.52)*7.0,2.0))+vec3(0.22)*box; pool=mix(pool,pool*(0.72+0.5*tintOf),0.35); m=mix(m,pool*(1.0-refl.a*0.86)+refl.rgb*0.86+glint*0.4,lit); }
    float fade=smoothstep(0.0,0.035,-up)*exp(-max(0.0,dist-7.0)*0.085);
    col=mix(sky,m,fade*sea); solid=mix(solid,1.0,fade*sea); }
  col+= (hash(gl_FragCoord.xy+T)-0.5)*0.012;
  O=vec4(max(col,0.0)*solid,solid); }`;

export const TITLE_VERTEX = `${HEAD}layout(location=0) in vec2 q; uniform mat4 VP; uniform vec4 box; uniform float z, flip, floorY; out vec2 uv; out float y;
void main(){ uv=q+0.5; vec3 w=vec3(box.xy+q*box.zw,z); y=w.y; if(flip>0.5) w.y=2.0*floorY-w.y; gl_Position=VP*vec4(w,1.0);} `;

export const TITLE_FRAGMENT = `${HEAD}${METAL}
in vec2 uv; in float y; out vec4 O; uniform sampler2D X; uniform float alpha, floorY, sweep;
void main(){ if(y<floorY) discard; vec4 t=texture(X,vec2(uv.x,1.0-uv.y)); vec2 px=1.6/vec2(textureSize(X,0));
  vec2 g=vec2(texture(X,vec2(uv.x+px.x*3.0,1.0-uv.y)).g-texture(X,vec2(uv.x-px.x*3.0,1.0-uv.y)).g, texture(X,vec2(uv.x,1.0-uv.y+px.y*3.0)).g-texture(X,vec2(uv.x,1.0-uv.y-px.y*3.0)).g);
  vec3 n=normalize(vec3(-g*1.9+vec2(sin(uv.x*7.0+T*0.6)*0.16,(uv.y-0.5)*-1.15+sin(uv.x*5.0-T*0.4)*0.14),0.75));
  O=vec4(clamp(metal(n,sweep),0.0,1.3),1.0)*t.r*alpha; }`;
