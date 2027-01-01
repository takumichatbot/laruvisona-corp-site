/*
  水のガラスの見た目（会社のトップの輪と粒）。会社のトップ（WaterScene）と、LARU HP の紹介ページ（components/lp/HpWater.tsx）が同じものを使う。
  式は、前から WaterScene の中にあったものをそのまま移しただけ（2027-01-02）。
*/
export const waterVertex = `
  uniform float uTime;
  uniform float uFlow;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec3 vNormal;
  vec3 deform(vec3 p,vec3 n){
    float wave=sin(p.y*3.1+uTime*.47)*cos(p.z*2.6-uTime*.31);
    wave+=.48*sin(p.x*4.0-p.y*2.0+uTime*.38);
    p+=n*wave*.085*uFlow;
    p.x+=.055*sin(p.y*2.4+uTime*.32)*uFlow;
    return p;
  }
  void main(){
    vec3 p=deform(position,normal);
    vec3 tangent=normalize(cross(normal,abs(normal.y)>.9?vec3(1.,0.,0.):vec3(0.,1.,0.)));
    vec3 bitangent=cross(normal,tangent);
    vec3 pt=deform(position+tangent*.005,normal);
    vec3 pb=deform(position+bitangent*.005,normal);
    vNormal=normalize(mat3(modelMatrix)*cross(pt-p,pb-p));
    vLocal=p;
    vec4 world=modelMatrix*vec4(p,1.);
    vWorld=world.xyz;
    gl_Position=projectionMatrix*viewMatrix*world;
  }
`;
export const waterFragment = `
  precision highp float;
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vLocal;
  varying vec3 vNormal;
  vec3 environment(vec3 r){
    vec3 c=mix(vec3(.001,.004,.008),vec3(.025,.065,.10),smoothstep(-.65,.95,r.y));
    float a=exp(-pow((r.x*.72+r.y*.56-.28)*18.,2.))*smoothstep(-.55,.5,r.z);
    float b=exp(-pow((r.x*.62-r.y*.74+.40)*32.,2.));
    float d=pow(max(0.,dot(r,normalize(vec3(-.7,.5,.8)))),26.);
    c+=vec3(.74,1.10,1.24)*a*1.7;
    c+=vec3(.23,.51,.85)*b*.85;
    c+=vec3(.96,1.0,1.0)*d*2.6;
    c+=vec3(.14,.30,.38)*exp(-pow((r.x*.7+r.y*.55+.02)*42.,2.));
    return c;
  }
  void main(){
    vec3 n=normalize(vNormal);
    if(!gl_FrontFacing)n=-n;
    vec3 v=normalize(cameraPosition-vWorld);
    float facing=max(0.,dot(n,v));
    float fresnel=.025+.975*pow(1.-facing,4.);
    vec3 refl=environment(reflect(-v,n));
    vec3 refr=environment(refract(-v,n,.75));
    // Water absorbs long wavelengths; a second interface adds the inner light edge.
    vec3 inner=environment(reflect(refract(-v,n,.75),-n));
    vec3 col=mix(refr*vec3(.30,.76,.88)+inner*.22,refl,fresnel*.86+.20);
    float rim=pow(1.-facing,10.);
    col+=vec3(.37,.80,1.)*rim*.85;
    float caustic=pow(.5+.5*sin(vLocal.y*8.+vLocal.x*3.+uTime*.26),18.);
    col+=vec3(.13,.32,.41)*caustic*.18*(1.-facing);
    col=pow(col,vec3(.8));
    gl_FragColor=vec4(col,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;
