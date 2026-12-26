/*
  水のしずくと輪（アプリの紹介ページ /app の最初の場面）。2026-12-26
  電話・チャット・HP・SEO の 4 つのしずくが、スマートフォンに届くたびに、まわりの水の輪に溶けていく＝「ひとつに」。
  ・WebGL を直に使う（three などは読み込まない）。形は距離の式だけで描く。写真・動画は使わない
  ・スマートフォンの後ろに回る所は描かない（前を通る所だけ、画面の上に重なる）
  ・光のあて方は、会社のトップの水（components/immersive/WaterScene.tsx）と同じ考え
  ・絵を描く部品（GPU）が無い端末では、null を返す（計算が重く、ページが固まるため）。そのときは、写しの輪とガラス玉で同じ流れを見せる
*/
const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FRAG = `
precision highp float;
#define PI 3.14159265
uniform vec2 uRes; uniform float uPx; uniform vec2 uC; uniform vec2 uHalf; uniform float uCorner; uniform float uT;
uniform vec4 uDrop[4]; uniform vec3 uTint[4]; uniform vec4 uMelt[4]; uniform vec4 uRing; uniform float uTilt;
float smin(float a,float b,float k){float h=clamp(.5+.5*(b-a)/k,0.,1.);return mix(b,a,h)-k*h*(1.-h);}
vec3 toRing(vec3 p){vec3 q=p-vec3(0.,uRing.x,0.);float c=cos(uTilt),s=sin(uTilt);return vec3(q.x,c*q.y+s*q.z,c*q.z-s*q.y);}
float thick(float a){
  float m=0.;for(int i=0;i<4;i++){float d=abs(mod(a-uMelt[i].x+PI,2.*PI)-PI);m+=uMelt[i].z*exp(-d*d/(uMelt[i].y*uMelt[i].y));}
  return uRing.z*m*(1.+.15*sin(a*3.-uT*.8)+.09*sin(a*7.+uT*1.25));
}
float ring(vec3 p){
  vec3 q=toRing(p);float a=atan(q.y,q.x),th=thick(a);
  float d=length(vec2(length(q.xy)-uRing.y-2.*sin(a*2.+uT*.55),q.z))-th;
  return d+max(0.,1.6-th)*3.;
}
float map(vec3 p){
  float d=uRing.z>.2?ring(p):1e3;
  for(int i=0;i<4;i++){vec4 s=uDrop[i];if(s.w>.4){vec3 q=p-s.xyz;float r=length(q)-s.w*(1.+.022*sin(q.x*.07+uT*1.6+float(i))+.022*sin(q.y*.06-uT*1.2+float(i)*2.));d=smin(d,r,18.);}}
  return d;
}
vec3 env(vec3 r){
  vec3 c=mix(vec3(.004,.016,.026),vec3(.05,.13,.19),smoothstep(-.7,.95,r.y));
  float a=exp(-pow((r.x*.72+r.y*.56-.30)*15.,2.))*smoothstep(-.6,.5,r.z);
  float b=exp(-pow((r.x*.62-r.y*.74+.42)*26.,2.));
  float d=pow(max(0.,dot(r,normalize(vec3(-.62,.62,.62)))),30.);
  return c+vec3(.74,1.08,1.22)*a*1.35+vec3(.25,.55,.9)*b*.8+vec3(1.)*d*2.8;
}
void main(){
  vec2 p=vec2(gl_FragCoord.x*uPx-uC.x,gl_FragCoord.y*uPx-uC.y);
  float near=1e3;
  for(int i=0;i<4;i++)if(uDrop[i].w>.4)near=min(near,length(p-uDrop[i].xy)-uDrop[i].w);
  float ry=uRing.y*abs(cos(uTilt));
  if(uRing.z>.2){vec2 e=vec2(p.x,(p.y-uRing.x)*uRing.y/max(ry,1.));near=min(near,abs(length(e)-uRing.y)*max(ry/uRing.y,.32)-uRing.z);}
  if(near>46.){gl_FragColor=vec4(0.);return;}
  vec2 q=abs(p)-uHalf+uCorner;
  float card=length(max(q,0.))+min(max(q.x,q.y),0.)-uCorner;
  float zMin=card<0.?0.:-uRing.y-60.;
  float z=uRing.y+60.,d=0.,m=1e3;bool hit=false;
  for(int i=0;i<44;i++){d=map(vec3(p,z));m=min(m,d);if(d<.35){hit=true;break;}z-=max(d*.82,.5);if(z<zMin)break;}
  vec3 tint=vec3(0.);float w=0.;
  for(int i=0;i<4;i++){float k=0.;if(uDrop[i].w>.4)k+=1./(1.+pow(max(length(p-uDrop[i].xy)-uDrop[i].w*.6,0.)*.06,2.));
    vec3 r=toRing(vec3(p,hit?z:0.));float a=abs(mod(atan(r.y,r.x)-uMelt[i].x+PI,2.*PI)-PI);float cs=min(uMelt[i].y,1.);k+=uMelt[i].z*.5*exp(-a*a/(cs*cs*.62));
    tint+=uTint[i]*k;w+=k;}
  tint=w>.0001?tint/w:vec3(.5,.85,1.);
  if(!hit){
    float g=exp(-max(m,0.)/13.);
    float sh=card<0.?exp(-max(map(vec3(p.x-5.,p.y+13.,9.)),0.)/9.)*.26:0.;
    gl_FragColor=vec4(tint*g*.20*(card<0.?.0:1.),sh);return;
  }
  vec3 h=vec3(p,z);vec2 e=vec2(.7,-.7);
  vec3 n=normalize(e.xyy*map(h+e.xyy)+e.yyx*map(h+e.yyx)+e.yxy*map(h+e.yxy)+e.xxx*map(h+e.xxx));
  float f=max(n.z,0.),rim=pow(1.-f,2.6);
  vec3 v=vec3(0.,0.,1.);
  vec3 refl=env(reflect(-v,n)),refr=env(refract(-v,n,.75)*vec3(-1.,-1.,1.));
  float low=smoothstep(-.2,1.,-n.y*.82+n.x*.34);
  vec3 col=refr*mix(vec3(.55,.85,.95),tint,.55)*.75+tint*pow(low,2.4)*.95*(1.-rim*.35)+refl*mix(vec3(1.),tint*1.5,.38)*(.32+rim*.75)+mix(vec3(.55,.9,1.),tint*1.15,.72)*rim*.62;
  float a=clamp(.34+rim*.62+pow(low,2.)*.36+dot(refl,vec3(.33))*.55,0.,1.);
  float edge=smoothstep(.0,.16,f);
  if(uRing.z>.2&&ring(h)<1.2){vec3 rq=toRing(h);float th=thick(atan(rq.y,rq.x));edge=smoothstep(1.3,4.2,th)*smoothstep(0.,mix(card<0.?.62:.22,.16,smoothstep(4.,11.,th)),f);}
  col=pow(clamp(col,0.,4.),vec3(.86));
  if(card<0.){
    float s2=dot(refl,vec3(.33));
    vec3 deep=mix(vec3(.02,.36,.60),tint*.62,.55);
    col=mix(vec3(.86,.97,1.),deep,clamp(rim*.95+low*.30,0.,1.))+vec3(1.)*smoothstep(.35,1.3,s2)*.8;
    a=clamp(.20+rim*.70+low*.26+smoothstep(.3,1.2,s2)*.8,0.,1.);
  }
  gl_FragColor=vec4(col*a*edge,a*edge);
}`;

export type WaterState = {
  /** スマートフォンのまん中（キャンバスの左上から・css px）と、半分の大きさ・角の丸み */
  center: [number, number]; half: [number, number]; corner: number;
  t: number;
  /** しずく 4 つ：x・y（上が正）・z・半径（まん中から・css px） */
  drops: Array<[number, number, number, number]>;
  /** 輪に溶けた分：角度・広がり・量 */
  melt: Array<[number, number, number]>;
  /** 輪：高さの位置・半径・太さ */
  ring: [number, number, number]; tilt: number;
};
export type Water = { resize: (cssW: number, cssH: number, ratio: number) => void; draw: (s: WaterState) => void; dispose: () => void };

export function createWater(canvas: HTMLCanvasElement, tints: Array<[number, number, number]>, onLost: () => void): Water | null {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: process.env.NODE_ENV === 'production' });   // 手元の開発では、GPU の無い所でも見られるように外す
  if (!gl) return null;
  // GPU の代わりに計算で描いている端末（仮想の画面・古いパソコンなど）：動かすとページが固まるので、写しに替える
  if (process.env.NODE_ENV === 'production') {
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)))) { gl.getExtension('WEBGL_lose_context')?.loseContext(); return null; }
  }
  const make = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { if (process.env.NODE_ENV !== 'production') console.warn(gl.getShaderInfoLog(s)); return null; }
    return s;
  };
  const vs = make(gl.VERTEX_SHADER, VERT), fs = make(gl.FRAGMENT_SHADER, FRAG), prog = gl.createProgram();
  if (!vs || !fs || !prog) return null;
  gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(gl.getAttribLocation(prog, 'p'));
  gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);
  const at = (n: string) => gl.getUniformLocation(prog, n);
  const u = { res: at('uRes'), px: at('uPx'), c: at('uC'), half: at('uHalf'), corner: at('uCorner'), t: at('uT'), drop: at('uDrop'), tint: at('uTint'), melt: at('uMelt'), ring: at('uRing'), tilt: at('uTilt') };
  gl.uniform3fv(u.tint, new Float32Array(tints.flat()));
  let lost = false, h = 1, ratio = 1;
  const onContextLost = (e: Event) => { e.preventDefault(); lost = true; onLost(); };
  canvas.addEventListener('webglcontextlost', onContextLost);
  return {
    resize(cssW, cssH, r) {
      ratio = r; h = cssH;
      canvas.width = Math.max(1, Math.round(cssW * r)); canvas.height = Math.max(1, Math.round(cssH * r));
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    draw(s) {
      if (lost) return;
      gl.uniform2f(u.res, canvas.width, canvas.height); gl.uniform1f(u.px, 1 / ratio);
      gl.uniform2f(u.c, s.center[0], h - s.center[1]); gl.uniform2f(u.half, s.half[0], s.half[1]); gl.uniform1f(u.corner, s.corner);
      gl.uniform1f(u.t, s.t);
      gl.uniform4fv(u.drop, new Float32Array(s.drops.flat()));
      gl.uniform4fv(u.melt, new Float32Array(s.melt.flatMap((m) => [...m, 0])));
      gl.uniform4f(u.ring, s.ring[0], s.ring[1], s.ring[2], 0); gl.uniform1f(u.tilt, s.tilt);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      canvas.removeEventListener('webglcontextlost', onContextLost);
      gl.deleteBuffer(buf); gl.deleteProgram(prog); gl.deleteShader(vs); gl.deleteShader(fs);
    },
  };
}
