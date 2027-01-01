'use client';
import { useEffect, useRef } from 'react';
import { waterFragment, waterVertex } from '@/components/immersive/water-shader';

/*
  紹介ページの最初の画面：会社のトップと同じ水の輪の中に、見本のサイトの画面を浮かべる（2027-01-02）。
  ・輪と粒の見た目は会社のトップと同じ式（components/immersive/water-shader.ts）。輪の手前側では、うしろの画面が水ごしに曲がって見える
  ・絵は、見本（laruhp.com/demo/…）を撮ったもの。パソコンでは PC とスマホの 2 枚、スマホではスマホの 1 枚
  ・位置は、画面の部品（stage）に合わせる。絵の上の押せる所（リンク）は HTML の側にある
  ・WebGL が使えない・動きを減らす設定：何も描かない。下に置いてある HTML の絵が、そのまま見える
*/

export type HpScreen = { slug: string; pc: string; sp: string };

const sheetVertex = `
  uniform float uTime,uBend;
  varying vec2 vUv;
  varying float vLight;
  void main(){
    vUv=uv;
    vec3 p=position;
    float a=p.x*2.3+uTime*.55,b=p.y*2.0-uTime*.40;
    p.z+=sin(a)*cos(b)*.028*uBend;
    vLight=cos(a)*cos(b)*uBend;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
  }
`;
const sheetFragment = `
  precision highp float;
  uniform sampler2D uFrom,uTo;
  uniform vec2 uSize,uCenter;
  uniform float uWave,uGo,uRadius;
  varying vec2 vUv;
  varying float vLight;
  float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
  void main(){
    vec2 p=(vUv-.5)*uSize;
    float edge=box(p,uSize*.5,uRadius);
    float alpha=1.-smoothstep(-fwidth(edge)*1.4,0.,edge);
    if(alpha<.01)discard;
    vec2 away=p-uCenter;
    float d=length(away),w=d-uWave;
    float ring=exp(-w*w*90.)*uGo;
    vec2 uv=vUv+away/max(d,.001)/uSize*sin(w*34.)*ring*.022;
    vec3 from=texture2D(uFrom,uv).rgb,to=texture2D(uTo,uv).rgb;
    vec3 c=mix(from,mix(to,from,smoothstep(-.03,.03,w)),uGo);
    c+=ring*vec3(.10,.17,.20);
    c*=.965+vLight*.05;
    float lip=1.-smoothstep(0.,.012,-edge);
    c+=lip*vec3(.16,.26,.30);
    gl_FragColor=vec4(c,alpha);
    #include <colorspace_fragment>
  }
`;
/* 輪：会社のトップと同じ。うしろに画面があるところだけ、水ごしに見せる */
const glassFragment = waterFragment
  .replace('varying vec3 vWorld;', 'uniform sampler2D uBack;\n  uniform vec2 uRes;\n  varying vec3 vWorld;')
  .replace('col=pow(col,vec3(.8));', `
    vec3 eye=normalize((viewMatrix*vec4(n,0.)).xyz);
    vec2 at=gl_FragCoord.xy/uRes,bend=eye.xy*(.030+.075*(1.-facing));
    vec4 near=texture2D(uBack,at-bend);
    vec4 far=texture2D(uBack,at-bend*1.05);
    vec3 seen=vec3(near.r,near.g,mix(near.b,far.b,far.a));
    col=mix(col,seen*vec3(.66,.90,1.)+col*.50,near.a*(1.-fresnel)*.92);
    col=pow(col,vec3(.8));`);

export default function HpWater({
  screens, index, paused, stage, onReady, onFail,
}: {
  screens: readonly HpScreen[];
  index: number;
  paused: boolean;
  /** 絵を置く場所（この部品の大きさと位置に合わせて描く） */
  stage: React.RefObject<HTMLDivElement | null>;
  onReady: () => void;
  onFail: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const live = useRef({ index, paused, onReady, onFail });
  useEffect(() => {
    live.current = { index, paused, onReady, onFail };
    host.current?.dispatchEvent(new Event('hp-water'));
  }, [index, paused, onReady, onFail]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let gone = false;
    let cleanup = () => {};
    import('three').then((T) => {
      if (gone) return;
      let renderer: InstanceType<typeof T.WebGLRenderer>;
      try {
        renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
      } catch {
        live.current.onFail();
        return;
      }
      const narrow = () => window.innerWidth < 760;
      const ratio = () => Math.min(window.devicePixelRatio || 1, narrow() ? 1.6 : 1.7);
      renderer.outputColorSpace = T.SRGBColorSpace;
      renderer.setClearColor(0x030b12, 0);
      el.appendChild(renderer.domElement);
      const camera = new T.PerspectiveCamera(35, 1, 0.1, 50);
      camera.position.z = 10;
      const scene = new T.Scene(), root = new T.Group();
      scene.add(root);
      const back = new T.WebGLRenderTarget(2, 2, { depthBuffer: true });
      back.texture.generateMipmaps = false;

      /* 輪と粒 */
      const time = { value: 1.7 };
      const glass = new T.ShaderMaterial({
        vertexShader: waterVertex, fragmentShader: glassFragment, side: T.DoubleSide,
        uniforms: { uTime: time, uFlow: { value: 1 }, uBack: { value: back.texture }, uRes: { value: new T.Vector2(1, 1) } },
      });
      const torus = new T.TorusGeometry(1.26, 0.43, narrow() ? 40 : 56, narrow() ? 96 : 128);
      const ball = new T.SphereGeometry(1, 48, 32);
      const water = new T.Group(), ring = new T.Mesh(torus, glass);
      water.add(ring);
      const drops = [0, 1, 2, 3].map(() => { const m = new T.Mesh(ball, glass); water.add(m); return m; });
      root.add(water);

      /* 画面の絵 */
      const plane = new T.PlaneGeometry(1, 1, 28, 20);
      const blank = new T.DataTexture(new Uint8Array([238, 243, 244, 255]), 1, 1);
      blank.colorSpace = T.SRGBColorSpace;
      blank.needsUpdate = true;
      const sheet = (w: number, h: number, radius: number) => {
        const material = new T.ShaderMaterial({
          vertexShader: sheetVertex, fragmentShader: sheetFragment, transparent: true,
          uniforms: {
            uTime: time, uBend: { value: 1 }, uFrom: { value: blank }, uTo: { value: blank },
            uSize: { value: new T.Vector2(w, h) }, uCenter: { value: new T.Vector2(0, 0) },
            uWave: { value: 9 }, uGo: { value: 0 }, uRadius: { value: radius },
          },
        });
        const mesh = new T.Mesh(plane, material);
        root.add(mesh);
        return { mesh, u: material.uniforms, w, h, material };
      };
      const pc = sheet(1.6, 1, 0.014), sp = sheet(0.78, 1.688, 0.06);
      const loader = new T.TextureLoader();
      const kept = new Map<string, Promise<InstanceType<typeof T.Texture>>>();
      const picture = (url: string) => {
        const had = kept.get(url);
        if (had) return had;
        const made = loader.loadAsync(url).then((t) => {
          t.colorSpace = T.SRGBColorSpace;
          t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
          return t;
        });
        kept.set(url, made);
        made.catch(() => kept.delete(url));
        return made;
      };
      const wanted = (i: number) => (narrow() ? [screens[i].sp] : [screens[i].pc, screens[i].sp]);

      let raf = 0, before = 0, seen = true, usable = true, started = false;
      let shown = -1, going = false, wave = 9, order = 0;
      let mx = 0, my = 0, px = 0, py = 0, away = 0;
      let w = 1, h = 1, unit = 1, cx = 0, cy = 0, sw = 1, sh = 1;

      const place = () => {
        const box = el.getBoundingClientRect(), s = stage.current?.getBoundingClientRect();
        if (!s) return;
        unit = h / 6.306;                       // 画角 35°・距離 10 のときの、1 の長さ（px）
        cx = (s.left - box.left + s.width / 2 - w / 2) / unit;
        cy = (h / 2 - (s.top - box.top + s.height / 2)) / unit;
        sw = s.width / unit;
        sh = s.height / unit;
      };
      const size = () => {
        w = el.clientWidth || 1;
        h = el.clientHeight || 1;
        const r = ratio();
        renderer.setPixelRatio(r);
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        back.setSize(Math.round(w * r * 0.6), Math.round(h * r * 0.6));
        glass.uniforms.uRes.value.set(w * r, h * r);
        place();
        wake();
      };

      async function turn() {
        const want = live.current.index, mine = ++order;
        if (want === shown) return;
        try {
          const [a, b] = await Promise.all(wanted(want).map(picture));
          if (gone || mine !== order) return;
          const first = narrow() ? undefined : a, second = narrow() ? a : b;
          for (const [s, t] of [[pc, first], [sp, second]] as const) {
            if (!t) continue;
            if (going) s.u.uFrom.value = s.u.uTo.value;   // 途中で選び直したとき
            s.u.uTo.value = t;
            if (shown < 0) s.u.uFrom.value = t;
          }
          if (shown >= 0 && !live.current.paused) { going = true; wave = 0; } else for (const s of [pc, sp]) s.u.uFrom.value = s.u.uTo.value;
          const was = shown;
          shown = want;
          wake();
          if (was < 0) {
            // 1 枚目が出たあと、残りを 1 枚ずつ
            setTimeout(async () => { for (let i = 0; i < screens.length && !gone; i++) for (const url of wanted(i)) await picture(url).catch(() => null); }, 1800);
          }
        } catch {
          if (shown < 0 && mine === order) live.current.onFail();
        }
      }

      function draw(now: number) {
        raf = 0;
        if (gone || !usable || document.hidden) return;
        const moving = !live.current.paused, dt = before ? Math.min((now - before) / 1000, 0.04) : 0;
        before = now;
        if (moving) {
          time.value += dt;
          px += (mx - px) * 0.05;
          py += (my - py) * 0.05;
        }
        if (going) {
          wave += dt * 1.9;
          if (wave > 2.6) { going = false; for (const s of [pc, sp]) s.u.uFrom.value = s.u.uTo.value; }
        }
        const t = time.value, small = narrow();
        root.position.set(cx, cy, 0);
        if (small) {
          /* スマホ：縦の画面が、横に寝た輪をくぐる */
          const tall = Math.min(sh * 0.9, sw * 1.1);
          pc.mesh.visible = false;
          sp.mesh.scale.set(tall * (0.78 / 1.688), tall, 1);
          sp.mesh.position.set(0, Math.sin(t * 0.5) * 0.03, 0);
          sp.mesh.rotation.set(-0.05 + py * 0.05, -0.22 + Math.sin(t * 0.33) * 0.05 + px * 0.12, 0.03);
          water.scale.setScalar(tall * 0.29);
          water.position.set(0, -tall * 0.2, 0);
          ring.rotation.set(1.35 + Math.sin(t * 0.25) * 0.05, 0.15 + px * 0.1, 0.28 + Math.sin(t * 0.22) * 0.04);
        } else {
          const wide = Math.min(sw * 0.9, sh * 1.5);
          pc.mesh.visible = true;
          pc.mesh.scale.set(wide, wide / 1.6, 1);
          pc.mesh.position.set(-sw * 0.05, Math.sin(t * 0.5) * 0.03 + away * 0.25, 0);
          pc.mesh.rotation.set(0.05 - py * 0.05, -0.2 + Math.sin(t * 0.3) * 0.03 + px * 0.08, 0.022);
          /* 手前に出した分だけ、見た目の位置と大きさがずれないように戻す */
          const near = (10 - 1.4) / 10, tall = wide * 0.56;
          sp.mesh.scale.set(tall * (0.78 / 1.688) * near, tall * near, 1);
          sp.mesh.position.set((cx + wide * 0.41) * near - cx, (cy - wide * 0.17) * near - cy + Math.sin(t * 0.6 + 1) * 0.04 + away * 0.5, 1.4);
          sp.mesh.rotation.set(0.04 - py * 0.05, -0.30 + Math.sin(t * 0.3 + 0.5) * 0.04 + px * 0.10, -0.03);
          water.scale.setScalar(wide * 0.32);
          water.position.set(wide * 0.20, wide * 0.1 + away * 0.3, -0.6);
          ring.rotation.set(0.25 + Math.sin(t * 0.25) * 0.10 + py * 0.10, -0.85 + Math.sin(t * 0.22) * 0.12 + px * 0.16 + away * 0.6, -0.45 + away * 0.3);
        }
        drops.forEach((m, i) => {
          const phase = i * Math.PI * 0.5 - 0.5, orbit = small ? 1.9 : 1.78;
          m.position.set(Math.cos(phase) * orbit, Math.sin(phase) * orbit * (small ? 0.5 : 1) + Math.sin(t * 0.38 + i) * 0.05, Math.sin(phase) * 0.35);
          m.scale.setScalar(i === 0 ? 0.1 : i === 2 ? 0.045 : 0.02);
        });
        for (const s of [pc, sp]) {
          s.u.uSize.value.set(s.mesh.scale.x, s.mesh.scale.y);
          s.u.uRadius.value = s === pc ? s.mesh.scale.x * 0.012 : s.mesh.scale.x * 0.075;
          s.u.uGo.value = going ? 1 : 0;
          s.u.uWave.value = wave * Math.max(0.5, s.mesh.scale.x * 0.5);
          s.u.uCenter.value.set(0, -s.mesh.scale.y * 0.1);
        }
        water.visible = false;
        renderer.setRenderTarget(back);
        renderer.clear();
        renderer.render(scene, camera);
        water.visible = true;
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        if (!started && shown >= 0) { started = true; live.current.onReady(); }
        if (moving && seen) raf = requestAnimationFrame(draw);
      }
      function wake() { if (!raf && usable) raf = requestAnimationFrame(draw); }

      const tell = () => { before = 0; void turn(); wake(); };
      const scroll = () => { const b = el.getBoundingClientRect(); if (!live.current.paused) away = Math.max(0, Math.min(1, -b.top / Math.max(1, b.height))); };
      const point = (e: PointerEvent) => { mx = (e.clientX / window.innerWidth) * 2 - 1; my = (e.clientY / window.innerHeight) * 2 - 1; };
      const show = () => { before = 0; wake(); };
      const lost = (e: Event) => { e.preventDefault(); usable = false; cancelAnimationFrame(raf); raf = 0; live.current.onFail(); };
      const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) show(); }, { rootMargin: '60px' });
      const ro = new ResizeObserver(() => { const was = shown, wide = pc.mesh.visible; size(); if (was >= 0 && wide === narrow()) { shown = -1; void turn(); } });
      io.observe(el);
      ro.observe(el);
      if (stage.current) ro.observe(stage.current);
      el.addEventListener('hp-water', tell);
      window.addEventListener('scroll', scroll, { passive: true });
      window.addEventListener('pointermove', point, { passive: true });
      document.addEventListener('visibilitychange', show);
      renderer.domElement.addEventListener('webglcontextlost', lost);
      size();
      void turn();
      cleanup = () => {
        cancelAnimationFrame(raf);
        io.disconnect();
        ro.disconnect();
        el.removeEventListener('hp-water', tell);
        window.removeEventListener('scroll', scroll);
        window.removeEventListener('pointermove', point);
        document.removeEventListener('visibilitychange', show);
        renderer.domElement.removeEventListener('webglcontextlost', lost);
        for (const p of kept.values()) p.then((t) => t.dispose()).catch(() => null);
        for (const d of [torus, ball, plane, blank, glass, pc.material, sp.material, back]) d.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    }).catch(() => live.current.onFail());
    return () => { gone = true; cleanup(); };
  }, [screens, stage]);
  return <div ref={host} className="hv-water" aria-hidden="true" />;
}
