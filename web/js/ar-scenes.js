// AR の背景（キャラが立つ場所の演出）。見本ページ「キャラが立つ場所の演出案」の E F G H J L O P をそのまま移したもの
// 単位は見本と同じ（キーホルダーの横幅 0.75、窓の横幅 0.66）。group を 1/0.75 倍してマーカーの単位（横幅 1）にそろえる
// 絵柄は特定の作品をなぞらず、雰囲気を参考にした独自の描き方。看板の文字は文字風の模様で、実在の店名は入れない
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';

export const SCENES = [
  { key: 'e', label: '白いスタジオ' },
  { key: 'f', label: '木もれ日' },
  { key: 'g', label: 'シャボン玉' },
  { key: 'h', label: '花びら' },
  { key: 'j', label: '雪の夜' },
  { key: 'l', label: '夕焼け' },
  { key: 'o', label: '都会の夜景' },
  { key: 'p', label: '夏の砂浜' },
];

// 入道雲を一度だけ絵にしておく（スマホで重くならないように、毎フレームは計算しない）
const CB = [-2.05, 1.85, -0.06, 0.96]; // 絵にする範囲 x0, x1, y0, y1（地平線からの高さ）
const gf = (v) => v.toFixed(3);
function bakeCloud(cs) {
  const [X0, X1, Y0, Y1] = CB, NX = 1024, NY = 272, dx = (X1 - X0) / NX, dy = (Y1 - Y0) / NY;
  const fract = (v) => v - Math.floor(v);
  const hash = (x, y) => fract(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453);
  const vn = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
  };
  const fbm = (x, y) => { let v = 0, a = 0.5; for (let i = 0; i < 4; i++) { v += a * vn(x, y); x = x * 2.03 + 17; y = y * 2.03 + 17; a *= 0.5; } return v; };
  const smin = (a, b, k) => { const h = Math.min(Math.max(0.5 + 0.5 * (b - a) / k, 0), 1); return b + (a - b) * h - k * h * (1 - h); };
  // 横に区切って、近くの丸だけを調べる
  const BW = 0.1, nb = Math.ceil((X1 - X0) / BW), bins = Array.from({ length: nb }, () => []);
  for (const c of cs) {
    const a = Math.max(0, Math.floor((c.x - c.z - 0.12 - X0) / BW)), b = Math.min(nb - 1, Math.floor((c.x + c.z + 0.12 - X0) / BW));
    for (let i = a; i <= b; i++) bins[i].push(c);
  }
  const dist = new Float32Array(NX * NY);
  for (let j = 0; j < NY; j++) {
    const y = Y0 + (j + 0.5) * dy;
    for (let i = 0; i < NX; i++) {
      const x = X0 + (i + 0.5) * dx, list = bins[Math.min(nb - 1, Math.floor((x - X0) / BW))];
      let d = 1e3;
      for (const c of list) d = smin(d, Math.hypot(x - c.x, y - c.y) - c.z, 0.032);
      if (d < 0.08) d += (fbm(x * 11, y * 11) - 0.5) * 0.022 + (fbm(x * 30 + 3, y * 30 + 3) - 0.5) * 0.009;
      dist[j * NX + i] = d;
    }
  }
  const bulge = (i, j) => { i = Math.min(NX - 1, i); j = Math.min(NY - 1, j); return Math.sqrt(Math.min(Math.max(-dist[j * NX + i] / 0.1, 0), 1)); };
  const ex = Math.max(1, Math.round(0.012 / dx)), ey = Math.max(1, Math.round(0.012 / dy));
  const L = new THREE.Vector3(0.55, 0.75, 0.45).normalize(), n = new THREE.Vector3();
  const ss = (a, b, v) => { const t = Math.min(Math.max((v - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  const mix = (a, b, t) => a + (b - a) * t;
  const data = new Uint8Array(NX * NY * 4);
  for (let j = 0; j < NY; j++) {
    const y = Y0 + (j + 0.5) * dy;
    for (let i = 0; i < NX; i++) {
      const d = dist[j * NX + i], o = (j * NX + i) * 4;
      if (d >= 0.02) continue;
      const b0 = bulge(i, j), bx = bulge(i + ex, j), by = bulge(i, j + ey);
      n.set(-(bx - b0) / (ex * dx) * 0.09, -(by - b0) / (ey * dy) * 0.09, 1).normalize();
      const df = n.dot(L);
      let t = ss(-0.1, 0.45, df), r = mix(0.56, 0.88, t), g = mix(0.66, 0.92, t), bl = mix(0.86, 1, t);
      t = ss(0.5, 0.85, df); r = mix(r, 1, t); g = mix(g, 1, t); bl = mix(bl, 0.97, t);
      const k = mix(0.8, 1, ss(0, 0.27, y)); r *= k; g *= k; bl *= k;
      const w = (1 - b0) * 0.25; r = mix(r, 0.83, w); g = mix(g, 0.9, w); bl = mix(bl, 1, w);
      data[o] = r * 255; data[o + 1] = g * 255; data[o + 2] = bl * 255; data[o + 3] = ss(0.02, 0, d) * 255;
    }
  }
  const tx = new THREE.DataTexture(data, NX, NY);
  tx.magFilter = tx.minFilter = THREE.LinearFilter;
  tx.wrapS = tx.wrapT = THREE.ClampToEdgeWrapping;
  tx.needsUpdate = true;
  return tx;
}

// camera: AR のカメラ（雪の向き・粒の大きさに使う）
// figW: T ポーズのキャラの横幅（見本の単位）
export function makeScenes({ camera, figW, hemi, sun, skip = new Set() }) {
  let pixRatio = () => devicePixelRatio;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const W = 0.75, H = 1.0, B = 0.045, iw = W - 2 * B, ih = H - 2 * B, D = 0.75, floorY = -ih / 2, fy = floorY, Z = -D * 0.5;
  const R0 = Math.min(iw * 0.42, figW * 0.55);
  const root = new THREE.Group();
  root.scale.setScalar(1 / W);
  // 横と後ろから当てる色つきの光（ネオン・夕日など）。マーカーにくっつける
  const rimL = new THREE.DirectionalLight(0x3ff0ff, 0), rimR = new THREE.DirectionalLight(0xff4fd8, 0);
  rimL.position.set(-2, 1.2, -2.5); rimR.position.set(2, 1.2, -2.5);
  const rimTarget = new THREE.Object3D(); rimTarget.position.set(0, 0, Z);
  rimL.target = rimTarget; rimR.target = rimTarget;
  root.add(rimTarget);
  if (!skip.has('light')) root.add(rimL, rimR);
  // 粒（点）の大きさを画面の高さに合わせる
  const PS = { value: 1 };
  const ADD = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
  const NORMAL = { transparent: true, depthWrite: false };
  const tex = (f) => { const c = document.createElement('canvas'); c.width = c.height = 128; f(c.getContext('2d')); return new THREE.CanvasTexture(c); };
  const glowTex = tex((g) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.4, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); });
  const rnd = (a, b) => a + Math.random() * (b - a);
  function contactShadow(op = 0.3) { const m = new THREE.Mesh(new THREE.PlaneGeometry(R0 * 2.2, R0 * 1.4), new THREE.MeshBasicMaterial({ ...NORMAL, map: glowTex, color: 0x000000, opacity: op })); m.rotation.x = -Math.PI / 2; m.position.set(0, floorY + 0.002, Z); return m; }
  function fallPts(N, col, size, speed) {
    const pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3] = rnd(-iw * 0.48, iw * 0.48); pos[i * 3 + 2] = rnd(-D * 0.97, -0.06); seed[i] = Math.random(); }
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); gg.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({ ...ADD, uniforms: { t: { value: 0 }, map: { value: glowTex }, px: PS, c: { value: new THREE.Color(col) }, top: { value: ih / 2 }, h: { value: ih } },
      vertexShader: `uniform float t,px,top,h;attribute float seed;varying float a;void main(){float k=fract(seed*7.3+t*${speed}*(.6+seed));vec3 p=position;p.y=top-k*h;p.x+=sin(t*.7+seed*30.)*.03;a=smoothstep(0.,.08,k)*smoothstep(1.,.9,k);vec4 mv=modelViewMatrix*vec4(p,1.);gl_PointSize=(${size}+seed*${size})*px*(1./-mv.z);gl_Position=projectionMatrix*mv;}`,
      fragmentShader: 'uniform sampler2D map;uniform vec3 c;varying float a;void main(){gl_FragColor=texture2D(map,gl_PointCoord)*vec4(c,1.)*a;}' });
    return new THREE.Points(gg, m);
  }

  // 窓の奥の部屋（壁なしの案では隠す）
  const room = new THREE.Group(); root.add(room);
  const wallMat = new THREE.MeshBasicMaterial({ color: 0x05060c });
  const backMat = new THREE.ShaderMaterial({ uniforms: { c1: { value: new THREE.Color() }, c2: { value: new THREE.Color() } },
    vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform vec3 c1,c2;varying vec2 v;void main(){float d=distance(v,vec2(.5,.35));gl_FragColor=vec4(mix(c1,c2,smoothstep(0.,.75,d)),1.);}' });
  const pl = (w, h, mat, x, y, z, rx, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); room.add(m); return m; };
  pl(iw, ih, backMat, 0, 0, -D, 0, 0);
  const roomFloor = pl(iw, D, wallMat, 0, -ih / 2, -D / 2, -Math.PI / 2, 0); pl(iw, D, wallMat, 0, ih / 2, -D / 2, Math.PI / 2, 0);
  pl(D, ih, wallMat, -iw / 2, 0, -D / 2, 0, Math.PI / 2); pl(D, ih, wallMat, iw / 2, 0, -D / 2, 0, -Math.PI / 2);

  const fx = {};
// E 白いスタジオ
{const g=new THREE.Group();const col=0xf4f2f7;
 // 鏡の下の板（鏡を描いている最中に別の鏡から見たときの床）。窓より手前に出ないよう箱の中だけ
 const under=new THREE.Mesh(new THREE.PlaneGeometry(iw,D),new THREE.MeshBasicMaterial({color:0xe9e6ef}));under.rotation.x=-Math.PI/2;under.position.set(0,fy-.004,-D/2);g.add(under);

 const fl=new THREE.Mesh(new THREE.PlaneGeometry(iw,D),new THREE.ShaderMaterial({transparent:true,depthWrite:true,uniforms:{c:{value:new THREE.Color(col)}},
  vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform vec3 c;varying vec2 v;void main(){float a=.22+.5*pow(1.-v.y,1.6);float hl=exp(-pow((v.y-.62)*9.,2.))*.12;gl_FragColor=vec4(c+hl,a+hl);}'}));
 fl.rotation.x=-Math.PI/2;fl.position.set(0,fy,-D/2);fl.renderOrder=2;g.add(fl);
 // 床と左右・奥の壁を鏡にする（キャラの写しは作らず、鏡の向こうから見た絵を描く。この背景が見えている間だけ描く）
 if(!skip.has('mirror')){const rs=Math.min(512,Math.round(innerWidth*Math.min(devicePixelRatio,2)/2)),rw=Math.round(rs*.75);
  // 鏡を描いている間はほかの鏡を隠す（鏡どうしで映し合うと描く回数が何倍にもなるため。隠した鏡の後ろの壁や板が代わりに映る）
  const mirs=[];let busy=false;
  const mk=(w,h,size,place)=>{
   const mir=new Reflector(new THREE.PlaneGeometry(w,h),{textureWidth:size,textureHeight:size,clipBias:.003,color:0xb8b8c0,multisample:0});
   // 3Dで見るは視点に合わせて左右非対称の画角にしている。Reflector は鏡の中のカメラの左右を反転させるのに画角はそのまま写すため、
   // 左右のずれが逆向きになって映り込みが横にずれたり消えたりする。鏡を描く間だけ左右のずれ（elements[8]）を反転して渡す（床・左右・奥のどれも同じ）
   const ob=mir.onBeforeRender;mir.onBeforeRender=function(r,s,c,...a){if(busy)return;busy=true;const hid=mirs.filter(o=>o!==mir&&o.visible);hid.forEach(o=>{o.visible=false});
    const e=c.projectionMatrix.elements,k=e[8];e[8]=-k;try{ob.call(this,r,s,c,...a)}finally{e[8]=k;hid.forEach(o=>{o.visible=true});busy=false}};
   const rt=mir.getRenderTarget();rt.texture.type=THREE.UnsignedByteType;place(mir);mir.renderOrder=1;g.add(mir);mirs.push(mir);return mir};
  const o=.0015;
  mk(iw,D,rs,m=>{m.rotation.x=-Math.PI/2;m.position.set(0,fy-o,-D/2)});
  mk(iw,ih,rs,m=>{m.position.set(0,0,-D+o)});
  mk(D,ih,rw,m=>{m.rotation.y=Math.PI/2;m.position.set(-iw/2+o,0,-D/2)});
  mk(D,ih,rw,m=>{m.rotation.y=-Math.PI/2;m.position.set(iw/2-o,0,-D/2)});}
 const sh=contactShadow(.22);sh.renderOrder=3;g.add(sh);
 fx.e={g,back:[0xffffff,0xe4e0ec],wall:col,lift:0,floor:false,light:[0xffffff,0xd9d3e6,1.15,0xffffff,1.1],
  tick:()=>{}};}
// F 木もれ日
{const g=new THREE.Group();
 const dap=tex(x=>{x.clearRect(0,0,128,128);for(let i=0;i<26;i++){const cx=rnd(0,128),cy=rnd(0,128),r=rnd(6,18),gr=x.createRadialGradient(cx,cy,0,cx,cy,r);gr.addColorStop(0,'rgba(255,240,200,.9)');gr.addColorStop(1,'rgba(255,240,200,0)');x.fillStyle=gr;x.fillRect(0,0,128,128)}});
 dap.wrapS=dap.wrapT=THREE.RepeatWrapping;
 const fl=new THREE.Mesh(new THREE.PlaneGeometry(iw,D),new THREE.MeshBasicMaterial({...ADD,map:dap,opacity:.55}));fl.rotation.x=-Math.PI/2;fl.position.set(0,fy+.003,-D/2);g.add(fl);
 const shafts=[];for(let i=0;i<3;i++){const m=new THREE.Mesh(new THREE.PlaneGeometry(.07+i*.03,ih*1.4),new THREE.ShaderMaterial({...ADD,side:THREE.DoubleSide,uniforms:{a:{value:.12}},
  vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'uniform float a;varying vec2 v;void main(){float e=sin(v.x*3.1416);gl_FragColor=vec4(vec3(1.,.93,.75)*a*e*v.y,1.);}'}));
  m.position.set(-iw*.3+i*iw*.22,0,-D*(.3+i*.2));m.rotation.z=-.42;g.add(m);shafts.push(m)}
 const bok=[];for(let i=0;i<16;i++){const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:i%3?0xfff0c8:0xd8ffc8,...ADD,opacity:rnd(.12,.3)}));const s=rnd(.04,.11);sp.scale.set(s,s,1);
  sp.userData={x:rnd(-iw/2,iw/2),y:rnd(fy,-fy),z:rnd(-D*.95,-D*.55),p:rnd(0,6.28)};g.add(sp);bok.push(sp)}
 g.add(contactShadow(.3));
 fx.f={g,back:[0xfff3d2,0xa9c79a],wall:0xc9d6b1,lift:0,floor:true,light:[0xfff6e0,0x8a9a70,1.0,0xffe0a8,1.6],
  tick:(t)=>{dap.offset.set(Math.sin(t*.15)*.06,Math.cos(t*.11)*.06);shafts.forEach((m,i)=>m.material.uniforms.a.value=.09+.05*Math.sin(t*.7+i*2));
   bok.forEach(b=>{const u=b.userData;b.position.set(u.x+Math.sin(t*.2+u.p)*.04,u.y+Math.sin(t*.15+u.p)*.05,u.z)})}};}
// G シャボン玉
{const g=new THREE.Group();const N=12,bs=[];
 const bm=new THREE.ShaderMaterial({...ADD,uniforms:{t:{value:0}},
  vertexShader:'varying vec3 n;varying vec3 vd;void main(){vec4 p=modelMatrix*vec4(position,1.);n=normalize(mat3(modelMatrix)*normal);vd=normalize(cameraPosition-p.xyz);gl_Position=projectionMatrix*viewMatrix*p;}',
  fragmentShader:'uniform float t;varying vec3 n;varying vec3 vd;void main(){float f=pow(1.-abs(dot(n,vd)),2.5);vec3 c=.5+.5*cos(6.2832*(f*1.3+t*.08+vec3(0.,.33,.67)));float hl=pow(max(dot(n,normalize(vec3(-.4,.7,.6))),0.),40.);gl_FragColor=vec4(c*f*.9+hl,1.);}'});
 const sg=new THREE.SphereGeometry(1,24,16);
 for(let i=0;i<N;i++){const m=new THREE.Mesh(sg,bm);const r=rnd(.025,.06);m.scale.setScalar(r);m.userData={x:rnd(-iw*.42,iw*.42),z:rnd(-D*.9,-.12),v:rnd(.03,.06),p:rnd(0,6.28),o:Math.random()};g.add(m);bs.push(m)}
 g.add(contactShadow(.2));
 fx.g={g,back:[0xfff6ff,0xc3e4f0],wall:0xe2dcf2,lift:0,floor:true,light:[0xffffff,0xe6d8ff,1.15,0xfff4fb,1.2],
  tick:(t)=>{bm.uniforms.t.value=t;bs.forEach(b=>{const u=b.userData,k=(u.o+t*u.v)%1;b.position.set(u.x+Math.sin(t*.8+u.p)*.03,fy+k*ih,u.z)})}};}
// H 花びら
{const g=new THREE.Group();
 const pt=tex(x=>{x.clearRect(0,0,128,128);x.translate(64,64);const gr=x.createLinearGradient(0,-50,0,50);gr.addColorStop(0,'#ffe3ec');gr.addColorStop(1,'#f7a8c0');x.fillStyle=gr;
  x.beginPath();x.moveTo(0,52);x.bezierCurveTo(48,22,40,-38,8,-50);x.lineTo(0,-40);x.lineTo(-8,-50);x.bezierCurveTo(-40,-38,-48,22,0,52);x.fill()});
 pt.colorSpace=THREE.SRGBColorSpace;
 const N=reduce?20:40,REST=12;
 const im=new THREE.InstancedMesh(new THREE.PlaneGeometry(.04,.04),new THREE.MeshBasicMaterial({map:pt,transparent:true,alphaTest:.3,side:THREE.DoubleSide}),N+REST);
 const ps=[];for(let i=0;i<N;i++)ps.push({x:rnd(-iw*.45,iw*.45),z:rnd(-D*.95,-.08),v:rnd(.05,.09),p:rnd(0,6.28),o:Math.random(),s:rnd(.7,1.2)});
 const dm=new THREE.Object3D();
 for(let i=0;i<REST;i++){const a=rnd(0,6.28),r=rnd(R0*.7,R0*1.6);dm.position.set(Math.cos(a)*r,fy+.002+i*.0003,Z+Math.sin(a)*r*.8);dm.rotation.set(-Math.PI/2,0,rnd(0,6.28));dm.scale.setScalar(rnd(.7,1.1));dm.updateMatrix();im.setMatrixAt(N+i,dm.matrix)}
 g.add(im);g.add(contactShadow(.22));
 fx.h={g,back:[0xfff8f4,0xf3c3d2],wall:0xf6dbe2,lift:0,floor:true,light:[0xffffff,0xf0d0dc,1.15,0xfff0f3,1.2],
  tick:(t)=>{ps.forEach((u,i)=>{const k=(u.o+t*u.v)%1;dm.position.set(u.x+Math.sin(t*1.1+u.p)*.05,-fy-k*ih,u.z);dm.rotation.set(t*1.3+u.p,t*.9+u.p,t*.7);dm.scale.setScalar(u.s);dm.updateMatrix();im.setMatrixAt(i,dm.matrix)});im.instanceMatrix.needsUpdate=true}};}

const FAR=1.3; // 背景までの距離（キャラの少し後ろ）
function vista(frag,uni={}){const m=new THREE.Mesh(new THREE.PlaneGeometry(9,5),new THREE.ShaderMaterial({uniforms:{t:{value:0},...uni},
 vertexShader:'varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:frag,depthWrite:false}));
 m.position.set(0,fy+2.5-.35,-FAR);m.renderOrder=-0.5;return m}  // 地平線は p.y=-2.15（床より少し上）
function ground(near,far){const m=new THREE.Mesh(new THREE.PlaneGeometry(9,FAR),new THREE.ShaderMaterial({uniforms:{a:{value:new THREE.Color(near)},b:{value:new THREE.Color(far)}},
 vertexShader:'varying float z;void main(){z=uv.y;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
 fragmentShader:'uniform vec3 a,b;varying float z;void main(){gl_FragColor=vec4(mix(a,b,smoothstep(0.,1.,z)),1.);}'}));
 m.rotation.x=-Math.PI/2;m.position.set(0,fy,-FAR/2);return m}
const RIDGE='float ridge(float x,float s,float h){return h+.08*sin(x*1.3+s)+.05*sin(x*2.9+s*2.)+.025*sin(x*7.1+s*3.)+.012*sin(x*17.+s);}';
{const g=new THREE.Group();
 g.add(vista(RIDGE+`uniform float t;varying vec2 p;
  float hash(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}
  void main(){float y=p.y+2.15;vec3 sky=mix(vec3(.16,.22,.42),vec3(.03,.05,.13),smoothstep(0.,2.2,y));
   vec2 g=floor(p*40.);float st=step(.985,hash(g))*smoothstep(.2,1.,y)*(.6+.4*sin(t*2.+hash(g+1.)*30.));sky+=st*.8;
   float mo=length(p-vec2(1.,-.9));sky+=vec3(1.,.95,.85)*(smoothstep(.09,.08,mo)+.25*exp(-mo*4.));
   float r1=ridge(p.x,1.,.32),r2=ridge(p.x*1.6,4.,.14);
   vec3 c=sky;if(y<r1)c=mix(vec3(.55,.62,.78),vec3(.78,.83,.93),smoothstep(r1-.05,r1,y)*.6);if(y<r2)c=vec3(.84,.88,.95);
   if(y<0.)c=vec3(.9,.93,.98);gl_FragColor=vec4(c,1.);}`));
 g.add(ground(0xf2f5fb,0xd3ddee));
 // 雪（花びらと同じく一つずつ形のある粒を降らせる）
 const flake=tex(x=>{x.clearRect(0,0,128,128);const r=x.createRadialGradient(64,64,0,64,64,60);r.addColorStop(0,'rgba(255,255,255,1)');r.addColorStop(.55,'rgba(255,255,255,.9)');r.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=r;x.beginPath();x.arc(64,64,60,0,7);x.fill()});
 const SN=reduce?60:140,sf=[];for(let i=0;i<SN;i++)sf.push({x:rnd(-.9,.9),z:rnd(-FAR*.95,-.05),v:rnd(.06,.11),p:rnd(0,6.28),o:Math.random(),s:rnd(.6,1.3)});
 const sim=new THREE.InstancedMesh(new THREE.PlaneGeometry(.024,.024),new THREE.MeshBasicMaterial({map:flake,transparent:true,depthWrite:false}),SN);g.add(sim);
 const sd=new THREE.Object3D(),camQ=new THREE.Quaternion(),hq=new THREE.Quaternion(),cq=new THREE.Quaternion();
 const snowTick=(t)=>{root.getWorldQuaternion(hq);camera.getWorldQuaternion(cq);camQ.copy(hq).invert().multiply(cq);
  sf.forEach((u,i)=>{const k=(u.o+t*u.v)%1;sd.position.set(u.x+Math.sin(t*.9+u.p)*.04,ih*.75-k*(ih*.75-fy),u.z);sd.quaternion.copy(camQ);sd.scale.setScalar(u.s);sd.updateMatrix();sim.setMatrixAt(i,sd.matrix)});sim.instanceMatrix.needsUpdate=true};
 const lamp=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:0xffc98a,...ADD,opacity:.35}));lamp.scale.set(.6,.6,1);lamp.position.set(iw*.45,ih*.25,-.6);g.add(lamp);
 g.add(contactShadow(.22));
 fx.j={g,open:true,back:[0,0],lift:0,light:[0xbcd0ff,0x203050,.85,0xffd9a8,1.1],rims:[.9,0],rimCol:[0xffc98a,0xffffff],
  tick:(t)=>{snowTick(t);g.children[0].material.uniforms.t.value=t}};}

// L 夕焼け（壁なし。山に沈む夕日を背景に）
{const g=new THREE.Group();
 const v=vista(RIDGE+`uniform float t;varying vec2 p;
  void main(){float y=p.y+2.15;vec3 sky=mix(vec3(1.,.62,.32),vec3(.98,.42,.38),smoothstep(0.,.5,y));sky=mix(sky,vec3(.45,.27,.55),smoothstep(.4,1.4,y));sky=mix(sky,vec3(.14,.11,.3),smoothstep(1.3,2.4,y));
   vec2 sc=vec2(-.15,-2.15+.3);float d=length(p-sc);sky+=vec3(1.,.8,.45)*(.3*exp(-d*3.)+.12*exp(-abs(y-.2)*6.));vec3 c=mix(sky,vec3(1.,.93,.7),smoothstep(.17,.16,d));
   float r1=ridge(p.x*.8,2.,.36),r2=ridge(p.x*1.3,5.,.2),r3=ridge(p.x*2.,8.,.07);
   if(y<r1)c=mix(vec3(.42,.24,.42),c,.25);if(y<r2)c=vec3(.28,.16,.32);if(y<r3)c=vec3(.16,.09,.2);if(y<0.)c=vec3(.13,.08,.16);
   gl_FragColor=vec4(c,1.);}`);g.add(v);
 g.add(ground(0x2a1a2e,0x4a2a3e));
 const sh=contactShadow(.4);sh.scale.set(.6,3.,1);sh.position.z=Z+R0*1.2;g.add(sh);
 const dust=fallPts(reduce?16:35,0x8a6448,1.4,.02);{const pa=dust.geometry.attributes.position;for(let i=0;i<pa.count;i++){pa.setX(i,rnd(-1,1));pa.setZ(i,rnd(-FAR*.6,-.05))}}g.add(dust);
 fx.l={g,open:true,back:[0,0],lift:0,light:[0xffc8a8,0x3a2240,.6,0xffa070,.35],rims:[1.1,1.1],rimCol:[0xffa050,0xff7aa8],
  tick:(t)=>{dust.material.uniforms.t.value=-t;v.material.uniforms.t.value=t}};}

// O 都会の夜景（壁なし。夜の通り。ビルの窓明かりが中心で、看板は少しだけ。濡れた路面）
{const g=new THREE.Group();const DEP=4.2,SW=.43;let sd=5;const R=()=>{sd=(sd*16807)%2147483647;return sd/2147483647};
 // 奥の夜空と遠いビル
 const far=new THREE.Mesh(new THREE.PlaneGeometry(3,2.4),new THREE.ShaderMaterial({depthWrite:false,uniforms:{},
  vertexShader:'varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`varying vec2 p;float h1(float x){return fract(sin(x*127.1)*43758.5453);}float hash(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}
   void main(){float y=p.y+1.2;vec3 c=mix(vec3(.32,.18,.4),vec3(.04,.04,.12),smoothstep(0.,1.6,y));
    float bx=p.x*6.;float h=.2+h1(floor(bx))*.9;if(y<h&&fract(bx)>.08){c=vec3(.06,.06,.12);vec2 w=floor(vec2(p.x*40.,y*45.));if(hash(w)>.7)c+=vec3(.55,.48,.36)*.5;}
    gl_FragColor=vec4(c,1.);}`}));
 far.position.set(0,fy+1.2,-DEP);far.renderOrder=-0.5;g.add(far);
 // 路面（濡れたアスファルト、中央線、足元の横断歩道、看板の映り込み）
 const road=new THREE.Mesh(new THREE.PlaneGeometry(SW*2,DEP),new THREE.ShaderMaterial({uniforms:{t:{value:0}},
  vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`uniform float t;varying vec2 v;float hash(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}
   void main(){float x=(v.x-.5)*${(2*0.43).toFixed(2)},z=v.y*${DEP.toFixed(1)};
    vec3 c=vec3(.07,.07,.09)+hash(floor(v*vec2(300.,900.)))*.025;
    float cw=step(.1,z)*step(z,.62)*step(.5,fract(x*11.));c=mix(c,vec3(.55,.55,.6),cw*.8);
    float dash=step(.8,z)*step(abs(x),.006)*step(.5,fract(z*3.));c=mix(c,vec3(.7,.6,.3),dash*.7);
    float l=exp(-pow((x+.36)*14.,2.)),r=exp(-pow((x-.36)*14.,2.));float sh=.75+.25*sin(z*30.+t*1.2+x*8.);
    c+=(vec3(1.,.55,.7)*l+vec3(.45,.8,1.)*r)*.12*sh*smoothstep(.2,1.,z);
    c+=vec3(1.,.8,.5)*.08*exp(-pow(x*6.,2.))*smoothstep(1.,3.5,z);
    gl_FragColor=vec4(c,1.);}`}));
 road.rotation.x=-Math.PI/2;road.position.set(0,fy,-DEP/2);g.add(road);
 // 歩道
 const walkM=new THREE.MeshStandardMaterial({color:0x34343c,roughness:.8});
 for(const sgn of[-1,1]){const w=new THREE.Mesh(new THREE.BoxGeometry(.08,.02,DEP),walkM);w.position.set(sgn*(SW+.04),fy+.01,-DEP/2);g.add(w)}
 // ビルの正面（看板つき）
 const facade=(seed)=>{sd=seed;const c=document.createElement('canvas');c.width=128;c.height=256;const x=c.getContext('2d');
  x.fillStyle=['#1b1d2a','#22202a','#191c22','#251f26'][seed%4];x.fillRect(0,0,128,256);
  for(let yy=8;yy<200;yy+=18)for(let xx=8;xx<120;xx+=22){const r=R();x.fillStyle=r>.55?'#f3d9a0':r>.4?'#9fb6d8':'#2b2e3c';x.fillRect(xx,yy,14,10)}
  const cols=['#ff4f8b','#38e0ff','#ffd23f','#9c7bff','#ff8a3d','#5dff9e'];
  for(let i=0;i<(R()<.35?1:0);i++){const ch=cols[Math.floor(R()*cols.length)],sy=140+R()*90,sh=14+R()*20,sw=40+R()*70,sx=R()*(128-sw);
   x.fillStyle=ch;x.fillRect(sx,sy,sw,sh);x.fillStyle='rgba(255,255,255,.75)';for(let k=0;k<4;k++)x.fillRect(sx+6+k*(sw-12)/4,sy+sh*.3,(sw-12)/4-5,sh*.4)}
  if(R()<.15){const ch=cols[Math.floor(R()*cols.length)];x.fillStyle=ch;x.fillRect(R()<.5?4:112,60,12,110);x.fillStyle='rgba(255,255,255,.7)';for(let k=0;k<6;k++)x.fillRect(R()<.5?7:115,66+k*17,6,10)}
  x.fillStyle='#ffe9c4';x.globalAlpha=.55;x.fillRect(0,226,128,30);x.globalAlpha=1;
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t};
 const texs=[0,1,2,3,4,5,6,7].map(i=>facade(101+i*37));
 for(const sgn of[-1,1]){let z=-.05;let k=sgn<0?0:4;while(z>-DEP){const d=.35+R()*.35,h=.7+R()*1.3;
  const f=new THREE.Mesh(new THREE.PlaneGeometry(d,h),new THREE.MeshBasicMaterial({map:texs[k++%8]}));f.rotation.y=-sgn*Math.PI/2;f.position.set(sgn*(SW+.08),fy+h/2,z-d/2);g.add(f);
  if(R()<.15){const ns=new THREE.Mesh(new THREE.PlaneGeometry(.04,.16),new THREE.MeshBasicMaterial({color:[0xff4f8b,0x38e0ff,0xffd23f][k%3]}));ns.position.set(sgn*(SW+.02),fy+.35+R()*.3,z-d*.4);g.add(ns);
   const gl=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:ns.material.color,...ADD,opacity:.35}));gl.scale.set(.25,.3,1);gl.position.copy(ns.position);g.add(gl)}
  z-=d}}
 // 道路側に突き出した縦長の看板（両面に光る文字風の模様。実在の文字や店名は入れない）
 const signTex=(seed,cols)=>{let q=seed;const r=()=>{q=(q*16807)%2147483647;return q/2147483647};const c=document.createElement('canvas');c.width=48;c.height=192;const x=c.getContext('2d');
  const bg=cols[Math.floor(r()*cols.length)];x.fillStyle=bg;x.fillRect(0,0,48,192);x.strokeStyle='rgba(255,255,255,.9)';x.lineWidth=3;x.strokeRect(3,3,42,186);
  const n=3+Math.floor(r()*3),hh=170/n;x.fillStyle=r()<.5?'#ffffff':'#1a1a22';
  for(let i=0;i<n;i++){const y0=12+i*hh;for(let k=0;k<3;k++){const bw=6+r()*22,bh=3+r()*(hh*.25);x.fillRect(10+r()*(28-bw*.5),y0+r()*(hh-bh-6),bw,bh)}}
  const t=new THREE.CanvasTexture(c);t.colorSpace=THREE.SRGBColorSpace;return t};
 const SC=['#ff3d7f','#2fd3ff','#ffcf2e','#8c6bff','#ff7a2e','#3dff9a','#ffffff','#ff2e2e'];
 const sTex=[];for(let i=0;i<12;i++)sTex.push(signTex(301+i*53,SC));
 const signM=sTex.map(t=>new THREE.MeshBasicMaterial({map:t,side:THREE.DoubleSide}));
 const blades=[];
 for(const sgn of[-1,1]){let z=-.12;let k=sgn<0?0:6;while(z>-DEP+.3){const sw=.07+R()*.07,sh=.18+R()*.28,y=fy+.16+R()*.55;
   const m=new THREE.Mesh(new THREE.PlaneGeometry(sw,sh),signM[k++%12]);m.position.set(sgn*(SW+.08-sw/2),y,z);g.add(m);
   const arm=new THREE.Mesh(new THREE.BoxGeometry(.006,.006,.006),new THREE.MeshStandardMaterial({color:0x50535e,metalness:.6,roughness:.4}));arm.position.set(sgn*(SW+.08),y,z);g.add(arm);
   const gl=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:new THREE.Color(SC[(k*3)%SC.length]),...ADD,opacity:.22}));gl.scale.set(sw*3.2,sh*1.6,1);gl.position.set(m.position.x,y,z+.005);g.add(gl);blades.push(gl);
   z-=.9+R()*.7}}
 // 歩道の置き看板
 for(const sgn of[-1,1])for(const z of[-1.45]){const b=new THREE.Mesh(new THREE.BoxGeometry(.05,.07,.012),signM[Math.floor(R()*12)]);b.position.set(sgn*(SW+.035),fy+.055,z+sgn*.1);b.rotation.y=sgn*.4;g.add(b);
  const gl=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:0xffe0b0,...ADD,opacity:.2}));gl.scale.set(.14,.12,1);gl.position.copy(b.position);g.add(gl)}
 // 街灯
 const lampM=new THREE.MeshStandardMaterial({color:0x50535e,metalness:.6,roughness:.4});const lamps=[];
 for(const[x,z]of[[-1,-.95],[1,-1.6],[-1,-2.5],[1,-3.3]]){const pole=new THREE.Mesh(new THREE.CylinderGeometry(.005,.006,.55,8),lampM);pole.position.set(x*(SW-.02),fy+.275,z);g.add(pole);
  const gl=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:0xffd59a,...ADD,opacity:.8}));gl.scale.set(.16,.16,1);gl.position.set(x*(SW-.06),fy+.55,z);g.add(gl);lamps.push(gl)}
 const bok=[];for(let i=0;i<10;i++){const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,color:[0xffc27a,0xff8fc8,0x8fc0ff][i%3],...ADD,opacity:.12}));const sz=rnd(.08,.16);sp.scale.set(sz,sz,1);
  sp.position.set(rnd(-.35,.35),fy+rnd(.05,.5),rnd(-3.5,-1.5));sp.userData.p=rnd(0,6.28);g.add(sp);bok.push(sp)}
 g.add(contactShadow(.35));
 fx.o={g,open:true,back:[0,0],lift:0,light:[0x8a96ff,0x101020,.6,0xffe2c0,.6],rims:[1.4,1.4],rimCol:[0xffb0c8,0x8fd8ff],
  tick:(t)=>{road.material.uniforms.t.value=t;blades.forEach((b,i)=>b.material.opacity=.18+.06*Math.sin(t*1.3+i*2.1)+(i%5===0?.08*(Math.sin(t*7+i)>.6?1:0):0));bok.forEach(b=>b.material.opacity=.08+.06*(.5+.5*Math.sin(t*.6+b.userData.p)))}};}

// P 夏の砂浜（壁なし。太陽と入道雲、巻き波、パラソル）
{const g=new THREE.Group();
 // 入道雲：中央にそびえる入道雲と、左右の見える範囲いっぱいに続くもくもくした雲。形は固定で、ゆっくり息をするようにふくらむ
 const cs=[];{let sd=11;const R=()=>{sd=(sd*16807)%2147483647;return sd/2147483647},J=(a)=>(R()*2-1)*a;
  const stack=(cx,tiers,S)=>{const add=(x,y,r)=>cs.push(new THREE.Vector3(cx+(x-cx)*S,y*S,r*S));let sway=0;
   tiers.forEach(([ty,w,r])=>{sway+=J(.05);w*=1+J(.18);const n=Math.max(1,Math.ceil(2*w*.78/(r*1.3))+1),tilt=J(.14);
    for(let j=0;j<n;j++){const u=n===1?0:j/(n-1)*2-1,x=cx+sway+u*w*.78+J(.035);add(x,ty+(x-cx)*tilt*.5-Math.abs(u)*r*.25+J(.03),r*(1.-.15*Math.abs(u))*(1+J(.22)))}
    if(R()<.7){const sgn=R()<.5?-1:1;add(cx+sway+sgn*(w*.85+r*.2),ty-r*.3+J(.03),r*(.55+R()*.3))}})};
  stack(-.1,[[.07,.62,.13],[.24,.5,.12],[.4,.4,.11],[.55,.31,.1],[.69,.23,.09],[.81,.16,.08],[.91,.1,.07]],2/3);
  for(const side of[-1,1]){let x=-.1+side*.55;while(Math.abs(x+.1)<1.75){const h=R(),w=.22+R()*.14;
   const T=[[.05,w,.1]];if(h>.25)T.push([.17,w*.75,.09]);if(h>.6)T.push([.28,w*.5,.08]);if(h>.85)T.push([.38,w*.3,.07]);
   stack(x,T,.6+R()*.15);x+=side*(w*.75+R()*.12)}}}
 const cloudU={value:new THREE.DataTexture(new Uint8Array(4),1,1),baked:false};cloudU.value.needsUpdate=true; // 選ばれたときに作る
 const sky=vista(`uniform float t;uniform sampler2D cloud;varying vec2 p;
  float hash(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}
  void main(){vec2 q=vec2(p.x,p.y+2.15);float y=q.y;
   vec3 c=mix(vec3(.55,.8,1.),vec3(.0,.28,.86),smoothstep(0.,1.4,y));
   float inC=0.;
   if(y>${gf(CB[2])}&&y<${gf(CB[3])}&&q.x>${gf(CB[0])}&&q.x<${gf(CB[1])}){vec4 cl=texture2D(cloud,vec2((q.x-(${gf(CB[0])}))/${gf(CB[1]-CB[0])},(y-(${gf(CB[2])}))/${gf(CB[3]-CB[2])}));inC=cl.a;c=mix(c,cl.rgb,inC);}
   vec2 sp=vec2(.62,1.12);float d=length(q-sp);float ang=atan(q.y-sp.y,q.x-sp.x);
   c+=vec3(1.,.95,.8)*(.6*exp(-d*6.)+.18*exp(-d*1.8)+.08*pow(max(sin(ang*10.+t*.15),0.),10.)*exp(-d*2.5))*(1.-inC*.6);
   c=mix(c,vec3(1.,1.,.95),smoothstep(.07,.06,d)*(1.-inC));
   if(y<0.){c=mix(vec3(.02,.3,.62),vec3(.12,.52,.8),smoothstep(-.4,0.,y));c=mix(c,vec3(.75,.9,1.),smoothstep(.012,0.,-y)*.6);
    vec2 w=floor(vec2(q.x*90.,y*200.));c+=vec3(1.)*step(.975,hash(w+floor(t*3.)))*.6*smoothstep(-.4,-.02,y)*(1.-smoothstep(0.,.7,abs(q.x-.62)));}
   gl_FragColor=vec4(c,1.);}`,{cloud:cloudU});g.add(sky);
 // 砂浜と寄せる波
 const SH=.5;
 const beach=new THREE.Mesh(new THREE.PlaneGeometry(9,FAR),new THREE.ShaderMaterial({uniforms:{t:{value:0}},
  vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:`uniform float t;varying vec2 v;
   float hash(vec2 q){return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453);}
   void main(){float x=v.x*9.,z=v.y;float sw=.5+.5*sin(t*.9);float sh=${SH}+.05*sw+.012*sin(x*4.+t*1.3);
    vec3 sand=mix(vec3(1.,.9,.7),vec3(.95,.82,.6),hash(floor(v*vec2(1200.,170.)))*.4);
    sand*=.94+.06*sin(x*14.+z*40.);
    float wet=smoothstep(sh-.16,sh,z);sand=mix(sand,vec3(.8,.67,.5),wet*.55);
    vec3 sea=mix(vec3(.5,.9,.88),vec3(.08,.5,.75),smoothstep(sh,1.,z));
    vec3 c=z<sh?sand:sea;float foam=smoothstep(.03,0.,abs(z-sh))+.6*smoothstep(.02,0.,abs(z-sh-.05-.02*sin(x*6.-t)));
    foam*=.7+.3*hash(floor(v*vec2(600.,80.)));c=mix(c,vec3(1.),clamp(foam,0.,1.)*.9);gl_FragColor=vec4(c,1.);}`}));
 beach.rotation.x=-Math.PI/2;beach.position.set(0,fy,-FAR/2);g.add(beach);
 // パラソル
 const stripe=tex(x=>{for(let i=0;i<8;i++){x.fillStyle=i%2?'#ffffff':'#ff5a6e';x.beginPath();x.moveTo(64,64);x.arc(64,64,64,i*Math.PI/4,(i+1)*Math.PI/4);x.fill()}});stripe.colorSpace=THREE.SRGBColorSpace;
 const para=new THREE.Group();
 const can=new THREE.Mesh(new THREE.ConeGeometry(.2,.07,32,1,true),new THREE.MeshStandardMaterial({color:0xffffff,side:THREE.DoubleSide,roughness:.8}));
 {const uv=can.geometry.attributes.uv,pos=can.geometry.attributes.position;for(let i=0;i<uv.count;i++){const px=pos.getX(i),pz=pos.getZ(i),r=Math.hypot(px,pz)/.2;const a=Math.atan2(pz,px);uv.setXY(i,.5+.5*r*Math.cos(a),.5+.5*r*Math.sin(a))}}
 can.material.map=stripe;can.position.y=.46;para.add(can);
 const pole=new THREE.Mesh(new THREE.CylinderGeometry(.005,.005,.5,8),new THREE.MeshStandardMaterial({color:0xf2efe8}));pole.position.y=.25;para.add(pole);
 para.position.set(-iw*.55,fy,-FAR*.62);para.rotation.z=.12;g.add(para);
 const pshade=contactShadow(.18);pshade.scale.set(1.3,1.1,1);pshade.position.set(-iw*.5,fy+.0015,-FAR*.62);g.add(pshade);
 // ビーチボール
 const ballT=tex(x=>{const cs=['#ff5a6e','#ffffff','#3fb6ff','#ffffff','#ffd24a','#ffffff'];for(let i=0;i<6;i++){x.fillStyle=cs[i];x.fillRect(i*128/6,0,128/6+1,128)}});ballT.colorSpace=THREE.SRGBColorSpace;
 const ball=new THREE.Mesh(new THREE.SphereGeometry(.035,24,16),new THREE.MeshStandardMaterial({map:ballT,roughness:.4}));ball.position.set(iw*.34,fy+.035,Z+.12);g.add(ball);
 const bsh=contactShadow(.25);bsh.scale.set(.25,.25,1);bsh.position.set(iw*.34,fy+.0015,Z+.12);g.add(bsh);
 // ヒトデと貝がら
 const star=tex(x=>{x.clearRect(0,0,128,128);x.translate(64,64);x.fillStyle='#ff9f6b';x.beginPath();for(let i=0;i<10;i++){const a=i*Math.PI/5-Math.PI/2,r=i%2?18:56;x.lineTo(Math.cos(a)*r,Math.sin(a)*r)}x.fill();
  x.fillStyle='#ffd2b0';for(let i=0;i<5;i++){const a=i*Math.PI*2/5-Math.PI/2;x.beginPath();x.arc(Math.cos(a)*30,Math.sin(a)*30,4,0,7);x.fill()}});star.colorSpace=THREE.SRGBColorSpace;
 const shell=tex(x=>{x.clearRect(0,0,128,128);x.translate(64,74);x.fillStyle='#fff0e6';x.beginPath();x.moveTo(0,40);x.bezierCurveTo(-60,10,-50,-50,0,-50);x.bezierCurveTo(50,-50,60,10,0,40);x.fill();
  x.strokeStyle='#f2b8a0';x.lineWidth=4;for(let i=-3;i<=3;i++){x.beginPath();x.moveTo(0,38);x.lineTo(i*14,-44);x.stroke()}});shell.colorSpace=THREE.SRGBColorSpace;
 const decal=(m,sz,x,z,r)=>{const d=new THREE.Mesh(new THREE.PlaneGeometry(sz,sz),new THREE.MeshBasicMaterial({map:m,transparent:true,depthWrite:false}));d.rotation.set(-Math.PI/2,0,r);d.position.set(x,fy+.002,z);g.add(d)};
 decal(star,.06,R0*1.2,Z+R0*.7,.4);decal(shell,.035,-R0*1.1,Z+R0*.9,-.6);decal(shell,.028,R0*.4,Z-R0*1.3,1.2);
 g.add(contactShadow(.35));
 fx.p={g,open:true,init:()=>{if(!cloudU.baked){cloudU.value=bakeCloud(cs);cloudU.baked=true}},back:[0,0],lift:0,light:[0xffffff,0xf0d8a8,1.15,0xfff1d0,1.9],
  tick:(t)=>{sky.material.uniforms.t.value=t;beach.material.uniforms.t.value=t;}};}


  if (skip.has('fx')) { for (const n of Object.keys(fx)) delete fx[n]; root.remove(room); }
  Object.values(fx).forEach((f) => { f.g.visible = false; root.add(f.g); });
  const BOX_LIGHT = [0xffffff, 0x8877aa, 1.6, 0xffffff, 1.4];
  const DEF = { open: false, wall: 0x05060c, floor: true, rims: [0, 0] };
  let cur = null;
  return {
    group: root,
    // 案を切り替える。'box' はいつもの箱（ar.js 側の壁を使う）
    choose(k) {
      cur = fx[k] || null;
      cur?.init?.();
      Object.entries(fx).forEach(([n, f]) => { f.g.visible = n === k; });
      room.visible = !!cur && !cur.open;
      const o = { ...DEF, ...(cur || {}) };
      if (cur) {
        backMat.uniforms.c1.value.set(cur.back[0]); backMat.uniforms.c2.value.set(cur.back[1]);
        wallMat.color.set(o.wall); roomFloor.visible = o.floor;
      }
      // 見本の明るさは仮の人形に合わせてあるので、キャラ用に少し明るくする（いつもの箱と同じ比率）
      const L = cur ? [o.light[0], o.light[1], o.light[2] * 1.6, o.light[3], o.light[4] * 1.4 / 1.3] : BOX_LIGHT;
      hemi.color.set(L[0]); hemi.groundColor.set(L[1]); hemi.intensity = L[2]; sun.color.set(L[3]); sun.intensity = L[4];
      const rc = o.rimCol || [0x3ff0ff, 0xff4fd8];
      rimL.intensity = cur ? o.rims[0] : 0; rimR.intensity = cur ? o.rims[1] : 0; rimL.color.set(rc[0]); rimR.color.set(rc[1]);
    },
    // 先に準備するため、全部の背景をいったん見える状態にする（雲の絵もここで作る）。戻すときは choose を呼ぶ
    showAll() {
      Object.values(fx).forEach((f) => { f.init?.(); f.g.visible = true; });
      room.visible = true;
    },
    // 粒の大きさを、実際に描いている細かさに合わせる（描画を粗くしたときに粒が大きくならないように）
    useRenderer(r) { pixRatio = () => r.getPixelRatio(); },
    tick(t) {
      if (!cur) return;
      PS.value = (innerHeight * pixRatio()) * 0.5 * camera.projectionMatrix.elements[5] * 0.004 / W;
      cur.tick(reduce ? 1.5 : t);
    },
  };
}
