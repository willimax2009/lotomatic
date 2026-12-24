// LotoMatic : décors en 3D (three.js). Chargé seulement quand il sert : page de connexion, accueil et entracte.
// Si le fichier, internet ou la carte graphique manquent, le site garde simplement ses fonds habituels.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
// Studio photo commun à toutes les scènes : lumière, fond, sol réfléchissant, matières et outils de modelage.


const FONT = 'Archivo, "Segoe UI", sans-serif', NUM = '"Libre Franklin", Archivo, Arial, sans-serif';

/* ---------- outils ---------- */
function rng(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const lattice = (() => { const r = rng(7), a = new Float32Array(65536); for (let i = 0; i < a.length; i++) a[i] = r(); return a; })();
function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
  const g = (a, b) => lattice[(a & 255) + ((b & 255) << 8)];
  return (g(xi, yi) * (1 - s) + g(xi + 1, yi) * s) * (1 - t) + (g(xi, yi + 1) * (1 - s) + g(xi + 1, yi + 1) * s) * t;
}
function fbm(x, y, o = 4) { let a = 0.5, r = 0, n = 0; for (let i = 0; i < o; i++) { r += a * noise(x, y); n += a; x = x * 2.03 + 17; y = y * 2.03 + 31; a *= 0.5; } return r / n; }

function canvasTex(w, h, draw, { data = false, repeat } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.anisotropy = 16;
  if (!data) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
function pixelTex(w, h, fn, opt) {
  return canvasTex(w, h, g => {
    const im = g.createImageData(w, h), d = im.data;
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { const p = fn(x / w, y / h); d[i] = p[0]; d[i + 1] = p[1]; d[i + 2] = p[2]; d[i + 3] = 255; }
    g.putImageData(im, 0, 0);
  }, opt);
}
const mix = (a, b, t) => a + (b - a) * t;
const clamp01 = x => Math.min(1, Math.max(0, x));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mixRGB = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

function mesh(geo, mat, parent, pos, rot) {
  const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true;
  if (pos) m.position.set(...pos); if (rot) m.rotation.set(...rot);
  if (parent) parent.add(m); return m;
}
// Profil tourné. Un point répété deux fois donne une arête nette, sinon la courbe est lissée.
function turned(points, seg = 96, smoothSteps = 10) {
  const out = []; let run = [];
  const flush = () => { if (run.length > 2) out.push(...new THREE.SplineCurve(run).getPoints(run.length * smoothSteps)); else out.push(...run); run = []; };
  points.forEach((p, i) => { const v = new THREE.Vector2(Math.max(p[0], 0.0001), p[1]); run.push(v); if (p[2]) { flush(); run.push(v.clone()); } });
  flush();
  const clean = out.filter((p, i) => !i || p.distanceTo(out[i - 1]) > 1e-5);
  // sépare les arêtes marquées pour garder des normales franches
  const geo = new THREE.LatheGeometry(clean, seg); return geo;
}
const tube = (pts, r, seg = 80, closed = false, rs = 14) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), closed), seg, r, rs, closed);
// Ruban plat le long d'une courbe
function ribbon(pts, width, axis = [0, 0, 1], seg = 60) {
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))), ax = new THREE.Vector3(...axis).normalize(), pos = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) { const p = c.getPointAt(i / seg); for (const s of [-0.5, 0.5]) { pos.push(p.x + ax.x * s * width, p.y + ax.y * s * width, p.z + ax.z * s * width); uv.push(s + 0.5, i / seg); } if (i < seg) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

/* ---------- lumière d'ambiance : grandes boîtes à lumière, comme en photo produit ---------- */
function studioEnv(renderer) {
  const s = new THREE.Scene();
  s.add(new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 p;void main(){p=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 p;void main(){vec3 c=mix(vec3(.06,.05,.045),vec3(.62,.58,.52),smoothstep(-.75,.7,p.y));gl_FragColor=vec4(c,1.);}'
  })));
  const box = (w, h, x, y, z, col, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms: { c: { value: new THREE.Color(col).multiplyScalar(k) } }, transparent: true,
      vertexShader: 'varying vec2 u;void main(){u=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: 'uniform vec3 c;varying vec2 u;void main(){vec2 e=smoothstep(0.,.12,u)*smoothstep(0.,.12,1.-u);gl_FragColor=vec4(c,e.x*e.y);}'
    }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  box(11, 7, -5, 12, 5, '#fff6ea', 7);        // grande boîte au-dessus
  box(3, 13, -14, 3, 3, '#f3f8ff', 6);        // bande à gauche
  box(2, 12, 14, 3, -2, '#ffd9a8', 7);        // bande chaude à droite
  box(12, 2, 3, 6, -14, '#ffffff', 5);        // contre-jour
  box(9, 5, 5, 5, 13, '#ffe9cf', 2.4);          // débouchage
  const gen = new THREE.PMREMGenerator(renderer), t = gen.fromScene(s, 0, 0.1, 100, { size: 512 }).texture; gen.dispose(); return t;
}

/* ---------- plateau : fond dégradé, sol satiné qui reflète, ombre au contact ---------- */
const BG = `
uniform vec3 bgA, bgB; uniform vec2 bgC;
float hash(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
vec3 backdrop(vec2 uv){ float d=length((uv-bgC)*vec2(1.25,1.)); vec3 c=mix(bgA,bgB,smoothstep(0.,.85,d)); return c+(hash(uv*917.)-.5)*.0035; }`;

function makeStage({ inner, outer, center = [0.5, 0.58], reflect = 0.5, blur = 1, floor = true, light = {} }) {
  const scene = new THREE.Scene();
  const bg = { bgA: { value: new THREE.Color(inner) }, bgB: { value: new THREE.Color(outer) }, bgC: { value: new THREE.Vector2(...center) } };
  const back = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: bg, depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 v;void main(){v=position.xy*.5+.5;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader: BG + 'varying vec2 v;void main(){gl_FragColor=vec4(backdrop(v),1.);}'
  }));
  back.frustumCulled = false; back.renderOrder = -10; scene.add(back); scene.userData.bg = bg;

  if (floor) {
    const mirror = new Reflector(new THREE.CircleGeometry(40, 64), {
      textureWidth: 1024, textureHeight: 1024, multisample: 4, clipBias: 0.001,
      shader: {
        name: 'SolStudio',
        uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, amount: { value: reflect }, blur: { value: blur }, bgA: { value: null }, bgB: { value: null }, bgC: { value: null } },
        vertexShader: 'uniform mat4 textureMatrix;varying vec4 vUv;varying vec4 vC;varying vec3 vW;void main(){vUv=textureMatrix*vec4(position,1.);vW=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);vC=gl_Position;}',
        fragmentShader: BG + `
uniform sampler2D tDiffuse; uniform float amount, blur; varying vec4 vUv, vC; varying vec3 vW;
void main(){
  vec2 uv=vUv.xy/vUv.w, sc=vC.xy/vC.w*.5+.5; vec3 base=backdrop(sc), sum=vec3(0.); float w=0., a0=hash(gl_FragCoord.xy)*6.283;
  for(int i=0;i<28;i++){ float f=(float(i)+.5)/28., r=sqrt(f)*.016*blur, a=a0*.25+float(i)*2.39996; float k=1.-f*.7; sum+=min(texture2D(tDiffuse,uv+vec2(cos(a),sin(a)*1.7)*r).rgb,vec3(3.))*k; w+=k; }
  vec3 refl=sum/w; vec3 V=normalize(cameraPosition-vW); float fr=mix(.35,1.,pow(1.-max(V.y,0.),3.));
  float pool=exp(-dot(vW.xz,vW.xz)*.035), fade=smoothstep(16.,5.,length(vW.xz));
  vec3 c=base*(1.+pool*.55)+max(refl-base,-base*.6)*amount*fr;
  gl_FragColor=vec4(mix(base,c,fade),1.);
}`
      }
    });
    Object.assign(mirror.material.uniforms, bg);
    mirror.rotation.x = -Math.PI / 2; mirror.position.y = -0.002; scene.add(mirror);
    const sh = new THREE.Mesh(new THREE.CircleGeometry(20, 48), new THREE.ShadowMaterial({ opacity: 0.42 }));
    sh.rotation.x = -Math.PI / 2; sh.receiveShadow = true; sh.renderOrder = 1; scene.add(sh);
  }
  const key = new THREE.SpotLight(light.key || '#fff1dd', light.power || 260, 0, 0.5, 0.9, 2);
  key.position.set(...(light.pos || [-4.5, 9, 6])); key.target.position.set(0, 0.8, 0);
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 9; key.shadow.blurSamples = 20; key.shadow.bias = -0.0002; key.shadow.normalBias = 0.02; key.shadow.camera.near = 3; key.shadow.camera.far = 24;
  scene.add(key, key.target);
  const rim = new THREE.SpotLight(light.rim || '#ffd7a0', light.rimPower ?? 160, 0, 0.6, 1, 2); rim.position.set(6, 5, -6); rim.target.position.set(0, 1, 0); scene.add(rim, rim.target);
  return scene;
}
const blobMap = () => canvasTex(256, 256, g => { const r = g.createRadialGradient(128, 128, 0, 128, 128, 128); r.addColorStop(0, 'rgba(0,0,0,.95)'); r.addColorStop(.35, 'rgba(0,0,0,.6)'); r.addColorStop(.7, 'rgba(0,0,0,.14)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 256, 256); });
let blobT;
function contact(parent, x, z, w, d = w, opacity = 0.8, y = 0.004) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: blobT ||= blobMap(), transparent: true, opacity, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.renderOrder = 2; parent.add(m); return m;
}

/* ---------- matières ---------- */
const P = o => new THREE.MeshPhysicalMaterial(o);
const mat = {
  gold: (o = {}) => P({ color: '#f6bb52', metalness: 1, roughness: 0.17, clearcoat: 0.6, clearcoatRoughness: 0.08, ...o }),
  brass: (o = {}) => P({ color: '#dcaa4e', metalness: 1, roughness: 0.26, ...o }),
  steel: (o = {}) => P({ color: '#c9ccd0', metalness: 1, roughness: 0.22, ...o }),
  porcelain: (o = {}) => P({ color: '#f4efe6', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.05, ...o }),
  lacquer: (color, o = {}) => P({ color, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.04, ...o }),
  glass: (o = {}) => P({ color: '#ffffff', roughness: 0.02, transmission: 1, thickness: 0.4, ior: 1.5, ...o }),
  matte: (color, o = {}) => P({ color, roughness: 0.8, ...o }),
  marble: () => P({ roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.04, map: pixelTex(512, 512, (u, v) => { const w = fbm(u * 5, v * 5, 5) * 3.2, vein = Math.pow(1 - Math.abs(Math.sin((u * 3 + v * 2 + w) * 3.1)), 14), f = fbm(u * 9 + 40, v * 9, 4); return mixRGB([16 + f * 16, 18 + f * 16, 19 + f * 16], [205, 190, 160], vein * 0.65); }) })
};
function walnut(rep = [1, 1]) {
  const ring = (u, v) => { const w = fbm(u * 1.6, v * 7, 4); return { a: Math.sin((v * 9 + w * 6) * 6.283) * 0.5 + 0.5, g: fbm(u * 6, v * 170, 3) }; };
  const m = P({
    roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.2, envMapIntensity: 0.6,
    map: pixelTex(1024, 512, (u, v) => { const r = ring(u, v); return mixRGB(mixRGB([70, 35, 17], [146, 86, 44], r.a * 0.75), [34, 17, 9], smooth(0.5, 0.75, r.g) * 0.6); }, { repeat: rep }),
    bumpMap: pixelTex(512, 512, (u, v) => { const g = 255 * ring(u, v).g; return [g, g, g]; }, { data: true, repeat: rep }), bumpScale: 0.35
  });
  for (const t of [m.map, m.bumpMap]) t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;       // pas de raccord visible
  return m;
}

/* ---------- boule de loto : pastille et numéro projetés dans le shader, donc nets et sans déformation ---------- */
const numCache = new Map();
function numberTex(n) {
  if (!numCache.has(n)) numCache.set(n, canvasTex(512, 512, g => {
    g.fillStyle = '#000'; g.fillRect(0, 0, 512, 512); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.font = '800 ' + (n > 9 ? 290 : 340) + 'px ' + NUM; const y = n > 9 ? 360 : 374; g.fillText(n, 256, y);
    if ([6, 9, 66, 68, 86, 89].includes(n)) { const w = n > 9 ? 200 : 120; g.fillRect(256 - w / 2, y + 26, w, 20); }
  }, { data: true }));
  return numCache.get(n);
}
function ballMaterial(n, color, { metal = 0, rough = 0.24, disc = 0.56, six = true } = {}) {
  const m = P({ color, metalness: metal, roughness: rough, clearcoat: 1, clearcoatRoughness: 0.035 });
  const num = { value: numberTex(n) }; m.userData.setNumber = k => { num.value = numberTex(k); };
  m.onBeforeCompile = s => {
    s.uniforms.numMap = num; s.uniforms.discR = { value: disc };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vObj;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj=position;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj; uniform sampler2D numMap; uniform float discR; float gDisc;')
      .replace('#include <map_fragment>', `
        vec3 od=normalize(vObj), oa=abs(od); vec2 q; 
        if(${six ? 'oa.z>=oa.x&&oa.z>=oa.y' : 'true'}){ float k=od.z<0.?-1.:1.; q=vec2(od.x*k,od.y); }
        else if(oa.x>=oa.y){ float k=od.x<0.?-1.:1.; q=vec2(-od.z*k,od.y); }
        else { float k=od.y<0.?-1.:1.; q=vec2(od.x,-od.z*k); }
        float qr=length(q), aa=clamp(fwidth(qr),.0005,.03);
        gDisc=1.-smoothstep(discR-aa,discR+aa,qr);
        float ink=texture2D(numMap,q/(2.*discR)+.5).r*gDisc;
        float ring=smoothstep(discR*.9-aa,discR*.9+aa,qr)*(1.-smoothstep(discR*.93-aa,discR*.93+aa,qr));
        float seat=smoothstep(discR+.05,discR,qr)*(1.-gDisc);
        vec3 face=mix(vec3(.90,.86,.78),vec3(.016,.015,.014),clamp(ink+ring*.85,0.,1.));
        diffuseColor.rgb=mix(diffuseColor.rgb*(1.-seat*.55),face,gDisc);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.42,gDisc);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor*=1.-gDisc;');
  };
  m.customProgramCacheKey = () => 'boule' + six; return m;
}
const BALLS = ['#c8281e', '#1657b8', '#e8a50c', '#0c7a4d', '#6a2aa0', '#e2620e'];

const V = (x, y, z) => new THREE.Vector3(x, y, z), TAU = Math.PI * 2;
const sphere = (r, d = 64) => new THREE.SphereGeometry(r, d, d / 2);
const rbox = (w, h, d, r = 0.05) => new RoundedBoxGeometry(w, h, d, 6, r);

/* ================= Accueil : le boulier ================= */
function boulier() {
  const scene = makeStage({ inner: '#123f55', outer: '#020b14', center: [0.64, 0.6], reflect: 0.6, light: { pos: [-4, 10, 6.5], power: 330 } });
  const g = new THREE.Group(); scene.add(g); g.rotation.y = -0.42;
  const brass = mat.brass({ roughness: 0.2 }), wood = walnut([1, 1]), C = V(0, 2.42, 0), R = 1.55, r = 0.205;
  // socle et montants
  mesh(rbox(5, 0.3, 2.5, 0.09), wood, g, [0, 0.15, 0]); mesh(rbox(4.7, 0.12, 2.2, 0.05), wood, g, [0, 0.35, 0]);
  contact(g, 0, 0, 6.6, 4, 0.9);
  const post = turned([[0.34, 0, 1], [0.34, 0.08, 1], [0.27, 0.12], [0.16, 0.24], [0.13, 0.4], [0.17, 0.52], [0.11, 0.64], [0.085, 1.1], [0.1, 1.5], [0.15, 1.62], [0.1, 1.74], [0.09, 1.85, 1], [0, 1.85]], 48);
  for (const s of [-1, 1]) { mesh(post, brass, g, [s * 2.05, 0.41, 0]); mesh(sphere(0.21, 48), brass, g, [s * 2.05, C.y, 0]); }
  // cage
  const cage = new THREE.Group(); cage.position.copy(C); g.add(cage);
  for (let i = 0; i < 13; i++) mesh(new THREE.TorusGeometry(R, 0.017, 10, 140), brass, cage, null, [i * Math.PI / 13, 0, 0]);
  for (const a of [-1.15, -0.8, -0.4, 0, 0.4, 0.8, 1.15]) mesh(new THREE.TorusGeometry(R * Math.cos(a), a ? 0.017 : 0.034, 10, 140), brass, cage, [R * Math.sin(a), 0, 0], [0, Math.PI / 2, 0]);
  for (const s of [-1, 1]) mesh(turned([[0, -0.06], [0.36, -0.06, 1], [0.38, 0, 1], [0.3, 0.05], [0.16, 0.09], [0.1, 0.2], [0.09, 0.5, 1], [0, 0.5]], 48), brass, cage, [s * (R - 0.02), 0, 0], [0, 0, -s * Math.PI / 2]);
  // manivelle
  const crank = new THREE.Group(); crank.position.set(2.35, C.y, 0); g.add(crank);
  mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.4, 24), brass, crank, [0, 0, 0], [0, 0, Math.PI / 2]);
  mesh(rbox(0.08, 0.85, 0.15, 0.035), brass, crank, [0.18, -0.36, 0]);
  mesh(turned([[0, 0], [0.06, 0, 1], [0.075, 0.1], [0.12, 0.3], [0.1, 0.46], [0, 0.52]], 32), wood, crank, [0.2, -0.7, 0], [0, 0, -Math.PI / 2]);
  // rampe avec les dernières boules sorties
  for (const z of [0.86, 1.14]) mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.6, 16), brass, g, [0, 0.5, z], [0, 0, Math.PI / 2]);
  for (const s of [-1, 1]) for (const z of [0.86, 1.14]) mesh(sphere(0.045, 24), brass, g, [s * 1.3, 0.5, z]);
  [[7, 0], [58, 4], [23, 2], [81, 3]].forEach(([n, c], i) => mesh(sphere(r, 48), ballMaterial(n, BALLS[c]), g, [-0.95 + i * 0.43, 0.655, 1], [-0.25, 0.38, [0.1, -0.2, 0.15, -0.08][i]]));
  // boules et physique
  const rand = rng(5), balls = [], geo = sphere(r, 40);
  for (let i = 0; i < 42; i++) {
    const b = mesh(geo, ballMaterial(1 + ((i * 37) % 90), BALLS[i % 6], {}), g), a = rand() * TAU, d = rand() * 0.9;
    b.userData = { p: V(Math.cos(a) * d, -0.9 + rand() * 1.6, Math.sin(a) * d), v: V(0, 0, 0) }; b.quaternion.setFromEuler(new THREE.Euler(rand() * 6, rand() * 6, rand() * 6)); balls.push(b);
  }
  const N = V(), S = V(), Q = new THREE.Quaternion(), W = V(), lim = R - r - 0.02; let ang = 0;
  function step(h, om) {
    for (const b of balls) { const { p, v } = b.userData; v.y -= 9.8 * h; v.multiplyScalar(1 - 0.12 * h); p.addScaledVector(v, h); }
    for (let i = 0; i < balls.length; i++) for (let j = i + 1; j < balls.length; j++) {
      const A = balls[i].userData, B = balls[j].userData; N.subVectors(B.p, A.p); const d2 = N.lengthSq(); if (d2 > 4 * r * r || d2 < 1e-9) continue;
      const d = Math.sqrt(d2); N.multiplyScalar(1 / d); const push = (2 * r - d) * 0.5; A.p.addScaledVector(N, -push); B.p.addScaledVector(N, push);
      const rel = S.subVectors(B.v, A.v).dot(N); if (rel < 0) { const k = -rel * 0.5 * 1.45; A.v.addScaledVector(N, -k); B.v.addScaledVector(N, k); }
    }
    for (const b of balls) {
      const { p, v } = b.userData, d = p.length(); if (d < lim) continue;
      N.copy(p).multiplyScalar(1 / d); p.copy(N).multiplyScalar(lim); const vn = v.dot(N); if (vn > 0) v.addScaledVector(N, -vn * 1.4);
      S.set(0, -om * p.z, om * p.y).sub(v); S.addScaledVector(N, -S.dot(N)); v.addScaledVector(S, 1 - Math.exp(-14 * h));      // la cage entraîne les boules
    }
  }
  const place = h => { for (const b of balls) { const { p, v } = b.userData; b.position.copy(p).add(C); W.set(v.z, 0, -v.x).multiplyScalar(1 / r); const a = W.length() * h * 0.6; if (a > 1e-5) b.quaternion.premultiply(Q.setFromAxisAngle(W.normalize(), a)); } };
  for (let i = 0; i < 500; i++) step(1 / 240, 2); place(0);
  return {
    scene, eye: [0, 3.5, 10.6], target: [0, 1.95, 0], fov: 30,
    theme(t) { const bg = scene.userData.bg, k = t.light ? 1.0 : 1.3; bg.bgA.value.set(t.b[0]).multiplyScalar(k); bg.bgB.value.set(t.b[1]).multiplyScalar(t.light ? 1 : 1.1); },
    update(t, dt) { const om = 2.0 + Math.sin(t * 0.5) * 0.35; ang += om * dt; cage.rotation.x = crank.rotation.x = ang; for (let i = 0; i < 4; i++) if (dt) step(dt / 4, om); place(dt); }
  };
}

/* ================= Entracte : café et crêpes, aux couleurs du style ================= */
function crepeTex(seed) {
  return pixelTex(1024, 1024, (u, v) => {
    const x = u * 2 - 1, y = v * 2 - 1, r = Math.hypot(x, y), a = Math.atan2(y, x), edge = 0.93 + (noise(Math.cos(a) * 3 + seed, Math.sin(a) * 3) - 0.5) * 0.08;
    const cell = noise(u * 34 + seed, v * 34) * 0.55 + noise(u * 17, v * 17 + seed) * 0.45, big = fbm(u * 4 + seed, v * 4, 4), k = smooth(0.5, 0.74, cell * 0.62 + big * 0.42);
    let c = mixRGB([244, 205, 128], [178, 98, 34], k * 0.9); c = mixRGB(c, [150, 78, 26], smooth(edge - 0.09, edge, r) * (0.45 + 0.5 * big)); return c;
  });
}
function crepeGeo(R, seed, droop = 0.05) {
  const seg = 160, rings = 26, pos = [], uv = [], idx = [], th = 0.036;
  const rr = a => R * (1 + (noise(Math.cos(a) * 2 + seed, Math.sin(a) * 2 + seed) - 0.5) * 0.09), h = (x, y) => (fbm(x * 1.7 + seed, y * 1.7, 3) - 0.5) * 0.045;
  const prof = []; for (let i = 0; i <= rings; i++) prof.push([i / rings, th]); prof.push([1.006, th * 0.5], [1, 0]); for (let i = rings - 1; i >= 0; i -= 5) prof.push([i / rings, 0]);
  prof.forEach(([q, y]) => { for (let j = 0; j <= seg; j++) { const a = j / seg * TAU, r = rr(a) * q, x = Math.cos(a) * r, z = Math.sin(a) * r, e = Math.pow(q, 9); pos.push(x, y + h(x, z) - e * droop * (0.5 + noise(a * 3 + seed, seed)), z); uv.push(0.5 + Math.cos(a) * q * 0.49, 0.5 + Math.sin(a) * q * 0.49); } });
  for (let i = 0; i < prof.length - 1; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function nappage(R, drop) {
  const seg = 240, rings = 60, pos = [], idx = [];
  const L = a => { const c = Math.cos(a), s = Math.sin(a), n = noise(c * 2.6 + 5, s * 2.6 + 5); return R * 0.8 + Math.pow(smooth(0.42, 0.85, n), 1.1) * (R * 0.2 + drop); };
  for (let i = 0; i <= rings; i++) for (let j = 0; j <= seg; j++) {
    const a = j / seg * TAU, Lm = L(a), q = i / rings, s = q * Lm, over = Math.max(0, s - R * 0.985), body = 0.055 * Math.sqrt(Math.max(0, 1 - Math.pow(q, 7))), bead = Lm > R * 1.05 ? 0.035 * Math.exp(-Math.pow((q - 0.93) / 0.05, 2)) : 0;
    const bend = Math.min(1, over / 0.09), rad = Math.min(s, R * 0.985) + (bend * 0.05 + (body + bead) * bend), y = -Math.max(0, over - 0.02) + body * (1 - bend) - bend * 0.015; pos.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
  }
  for (let i = 0; i < rings; i++) for (let j = 0; j < seg; j++) { const a = i * (seg + 1) + j, b = a + seg + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
function framboise() {
  const g = new THREE.Group(), m = new THREE.MeshPhysicalMaterial({ color: '#b3122c', roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.15, sheen: 0.6, sheenColor: '#ff9aa8' }), s = sphere(0.052, 20);
  for (let k = 0; k < 6; k++) { const a = 0.25 + k * 0.29, n = Math.max(1, Math.round(Math.sin(a) * 13)); for (let i = 0; i < n; i++) { const b = (i + (k % 2) / 2) / n * TAU; mesh(s, m, g, [Math.sin(a) * 0.145 * Math.cos(b), Math.cos(a) * 0.19, Math.sin(a) * 0.145 * Math.sin(b)]); } } return g;
}
/* ---------- objets des styles de fête et des styles exclusifs ---------- */
function coeur(s, color) {
  const h = new THREE.Shape(); h.moveTo(0, -0.95); h.bezierCurveTo(-0.35, -0.55, -1, -0.1, -1, 0.42); h.bezierCurveTo(-1, 0.98, -0.3, 1.12, 0, 0.55); h.bezierCurveTo(0.3, 1.12, 1, 0.98, 1, 0.42); h.bezierCurveTo(1, -0.1, 0.35, -0.55, 0, -0.95);
  const o = new THREE.Mesh(new THREE.ExtrudeGeometry(h, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.26, bevelSize: 0.2, bevelOffset: -0.2, bevelSegments: 16, curveSegments: 40 }), mat.lacquer(color, { roughness: 0.16 })); o.castShadow = true; o.scale.setScalar(s); return o;
}
const OBJETS = {
  noel() {
    const g = new THREE.Group(); [[0, 0, 0.42, '#b3121f'], [0.62, 0.42, 0.29, '#d9a441'], [-0.3, 0.62, 0.24, '#e9e4da']].forEach(([x, z, r, c], i) => {
      const b = new THREE.Group(); b.position.set(x, r, z); b.rotation.set(0.5, i, [0.45, -0.7, 0.8][i]); g.add(b); mesh(sphere(r, 72), i === 1 ? mat.gold({ roughness: 0.22 }) : mat.lacquer(c, { roughness: 0.14 }), b);
      mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.22, r * 0.24, 32), mat.gold(), b, [0, r * 1.05, 0]); mesh(new THREE.TorusGeometry(r * 0.12, r * 0.025, 10, 32), mat.gold(), b, [0, r * 1.26, 0]);
    }); return g;
  },
  halloween() {
    const g = new THREE.Group(), geo = new THREE.SphereGeometry(0.62, 160, 80), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), h = y / 0.62, k = 1 - 0.13 * Math.pow(Math.abs(Math.cos(a * 5)), 5) * Math.sqrt(Math.max(0, 1 - h * h * 0.6)), dip = Math.exp(-(x * x + z * z) * 16) * 0.16 * Math.sign(y); p.setXYZ(i, x * k * 1.08, (y - dip) * 0.8, z * k * 1.08); } geo.computeVertexNormals();
    mesh(geo, new THREE.MeshPhysicalMaterial({ color: '#d95a0c', roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.25 }), g, [0, 0.47, 0]);
    mesh(tube([[0, 0.82, 0], [0.01, 0.98, 0], [0.07, 1.1, 0.02], [0.17, 1.17, 0.03]], 0.055, 30), new THREE.MeshPhysicalMaterial({ color: '#4d5a23', roughness: 0.75 }), g); return g;
  },
  valentin() { const g = new THREE.Group(), a = coeur(0.44, '#c4163c'), b = coeur(0.27, '#f08aa5'); a.position.set(0, 0.42, 0); a.rotation.set(-0.12, 0.35, 0.1); b.position.set(0.62, 0.26, 0.4); b.rotation.set(-0.12, -0.3, -0.18); g.add(a, b); return g; },
  pink() {
    const g = new THREE.Group(), pts = [[-0.34, 0, 0.05], [-0.16, 0.42, 0.04], [0.1, 0.92, 0.02], [0.22, 1.24, 0], [0.12, 1.48, -0.03], [0, 1.53, -0.04], [-0.12, 1.48, -0.05], [-0.22, 1.24, -0.06], [-0.1, 0.92, -0.05], [0.16, 0.42, -0.03], [0.34, 0, 0]];
    mesh(ribbon(pts, 0.24, [0.42, 0, 0.9], 120), new THREE.MeshPhysicalMaterial({ color: '#ee6fa5', roughness: 0.34, sheen: 1, sheenColor: '#ffd0e4', clearcoat: 0.4, side: THREE.DoubleSide }), g); return g;
  },
  pompiers() {
    const g = new THREE.Group(), red = mat.lacquer('#c4141c', { roughness: 0.2 }), blk = new THREE.MeshPhysicalMaterial({ color: '#141414', roughness: 0.5 });
    mesh(turned([[0, 0.02], [0.27, 0, 1], [0.3, 0.03], [0.3, 0.95], [0.27, 1.07], [0.17, 1.16], [0.09, 1.19, 1], [0.09, 1.25], [0, 1.25]], 72), red, g);
    const lab = canvasTex(512, 256, (c, w, h) => { c.fillStyle = '#f4efe4'; c.fillRect(0, 0, w, h); c.fillStyle = '#c4141c'; c.fillRect(0, 0, w, 54); c.fillRect(0, h - 26, w, 26); c.fillStyle = '#1b1b1b'; c.font = '700 74px Arial, sans-serif'; c.textAlign = 'center'; c.fillText('POMPIERS', w / 2, 168); });
    mesh(new THREE.CylinderGeometry(0.318, 0.318, 0.36, 64, 1, true, -0.85, 1.7), new THREE.MeshPhysicalMaterial({ map: lab, roughness: 0.4, clearcoat: 0.5 }), g, [0, 0.62, 0]).castShadow = false;
    mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.14, 32), mat.brass(), g, [0, 1.3, 0]); mesh(tube([[-0.02, 1.36, 0], [0.14, 1.41, 0], [0.36, 1.36, 0]], 0.03, 20), blk, g); mesh(tube([[-0.02, 1.41, 0], [0.12, 1.5, 0], [0.38, 1.52, 0]], 0.03, 20), red, g);
    mesh(tube([[-0.06, 1.31, 0], [-0.3, 1.28, 0.02], [-0.42, 1.02, 0.05], [-0.4, 0.68, 0.1], [-0.37, 0.42, 0.14]], 0.034, 60), blk, g); mesh(new THREE.CylinderGeometry(0.035, 0.075, 0.24, 32), blk, g, [-0.365, 0.32, 0.15]); g.rotation.y = 0.12; return g;
  },
  pecheur() {
    const g = new THREE.Group(), b = new THREE.Group(); b.position.set(0, 0.42, 0); b.rotation.set(0.25, 0, -0.62); g.add(b); const pt = [[0, -0.42], [0.2, -0.36], [0.36, -0.2], [0.42, 0]], top = [[0.42, 0], [0.36, 0.2], [0.2, 0.36], [0.05, 0.42]];
    mesh(turned(pt, 72), mat.lacquer('#f3efe6', { roughness: 0.2 }), b); mesh(turned(top, 72), mat.lacquer('#d3241c', { roughness: 0.2 }), b); mesh(new THREE.TorusGeometry(0.418, 0.016, 10, 90), mat.lacquer('#141414'), b, null, [Math.PI / 2, 0, 0]);
    mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.42, 32), mat.lacquer('#d3241c'), b, [0, 0.6, 0]); mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.2, 24), mat.lacquer('#f3efe6'), b, [0, -0.5, 0]);
    mesh(tube([[0.42, 0.84, -0.1], [0.75, 0.5, 0.2], [0.8, 0.02, 0.5], [0.45, 0.012, 0.75], [0.05, 0.012, 0.7], [-0.25, 0.012, 0.95]], 0.008, 90, false, 6), mat.matte('#e8f4f8'), g); return g;
  }
};

function entracte() {
  const scene = makeStage({ inner: '#14403b', outer: '#0a1c1b', center: [0.3, 0.6], reflect: 0.45, blur: 1.4, light: { key: '#ffe9cc', power: 250, pos: [-5, 8, 3.5], rimPower: 40 } });
  // guirlande lumineuse floue derrière la table
  const glow = canvasTex(256, 256, g => { const r = g.createRadialGradient(128, 128, 0, 128, 128, 126); r.addColorStop(0, 'rgba(255,255,255,.75)'); r.addColorStop(0.82, 'rgba(255,255,255,.85)'); r.addColorStop(0.93, 'rgba(255,255,255,.95)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 256, 256); });
  const bulbs = []; for (let i = 0; i < 19; i++) { const u = i / 18, sw = (i * 7) % 5, b = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, depthWrite: false, opacity: 0.16 + sw * 0.07, blending: THREE.AdditiveBlending })); b.position.set(-9.5 + u * 19, 3.0 - Math.sin(((u * 2.5) % 1) * Math.PI) * 1.3 + (sw - 2) * 0.12, -9); b.scale.setScalar(0.65 + sw * 0.13); b.userData.o = b.material.opacity; if (Math.abs(b.position.x) > 4.2) { scene.add(b); bulbs.push(b); } }
  // tasse émaillée, liseré doré
  const cup = new THREE.Group(); cup.position.set(-3.95, 0, 0.1); cup.scale.setScalar(0.82); scene.add(cup);
  const glaze = new THREE.MeshPhysicalMaterial({ color: '#0b4a40', roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.03 }), white = mat.porcelain({ side: THREE.DoubleSide });
  mesh(turned([[0, 0.05], [0.5, 0.05], [0.62, 0.02, 1], [0.66, 0.05], [0.95, 0.12], [1.2, 0.2], [1.22, 0.225], [1.19, 0.235], [0.95, 0.16], [0.6, 0.09], [0, 0.09]], 128), glaze, cup); mesh(new THREE.TorusGeometry(1.212, 0.012, 10, 160), mat.gold(), cup, [0, 0.226, 0], [Math.PI / 2, 0, 0]);
  contact(cup, 0, 0, 3.1, 3.1, 0.85);
  mesh(turned([[0, 0.1], [0.36, 0.1, 1], [0.38, 0.16, 1], [0.5, 0.24], [0.68, 0.5], [0.76, 0.85], [0.79, 1.12, 1], [0.775, 1.135]], 128), glaze, cup);
  mesh(turned([[0.755, 1.13], [0.72, 0.85], [0.64, 0.52], [0.45, 0.28], [0, 0.22]], 96), white, cup); mesh(new THREE.TorusGeometry(0.772, 0.018, 12, 160), mat.gold(), cup, [0, 1.13, 0], [Math.PI / 2, 0, 0]);
  const handle = mesh(tube([[0.7, 0.92, 0], [0.95, 1.0, 0], [1.16, 0.86, 0], [1.1, 0.6, 0], [0.86, 0.46, 0], [0.62, 0.46, 0]], 0.062, 70), glaze, cup); handle.scale.z = 1.35; handle.rotation.y = 0.5;
  const crema = pixelTex(1024, 1024, (u, v) => {
    const x = (u * 2 - 1) * 1.03, y = (v * 2 - 1) * 1.03 + 0.03, r = Math.hypot(x, y), w = (fbm(u * 6, v * 6, 4) - 0.5) * 0.07;
    let c = mixRGB([150, 82, 34], [92, 44, 16], smooth(0.55, 1, r) + (fbm(u * 28, v * 28, 3) - 0.5) * 0.5);
    // cœur en mousse de lait, en couches
    const hx = Math.abs(x + w) * 1.12, hy = -(y) * 1.05 + 0.08 + w, f = Math.pow(hx * hx + hy * hy - 0.3, 3) - hx * hx * hy * hy * hy * 1.0, d = Math.cbrt(f);
    const band = smooth(0.02, -0.03, d), line = smooth(0.35, 0.65, Math.sin(d * 58) * 0.5 + 0.5), halo = smooth(0.2, 0.17, d) * smooth(0.05, 0.075, d);
    c = mixRGB(c, [250, 234, 206], Math.max(band * (d < -0.11 ? 1 : 0.35 + 0.65 * line), halo * 0.75)); return c;
  });
  mesh(new THREE.CircleGeometry(0.752, 96), new THREE.MeshPhysicalMaterial({ map: crema, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.2 }), cup, [0, 1.03, 0], [-Math.PI / 2, 0, 0.25]);
  // petite cuillère
  const spoon = new THREE.Group(), st = mat.steel({ roughness: 0.14 }); spoon.position.set(0.1, 0.25, 0.98); spoon.rotation.set(0, 0.22, 0.02); cup.add(spoon);
  const bowl = mesh(sphere(0.17, 48), st, spoon, [-0.62, 0, 0]); bowl.scale.set(1.45, 0.28, 0.95); mesh(tube([[-0.42, 0.01, 0], [-0.1, 0.05, 0], [0.4, 0.05, 0], [0.8, 0.02, 0]], 0.03, 40), st, spoon);
  // vapeur
  const steam = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { t: { value: 0 } }, vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec2 v;uniform float t;float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
    float fb(vec2 p){return n(p)*.5+n(p*2.1+7.)*.27+n(p*4.3+3.)*.15+n(p*8.7)*.08;}
    void main(){vec2 p=v;p.x+=(fb(vec2(v.y*2.2-t*.22,t*.07))-.5)*.55*v.y;float w=mix(.13,.3,v.y),body=exp(-pow((p.x-.5)/w,2.)*2.2);float f=fb(vec2(p.x*5.,v.y*3.2-t*.42)+fb(vec2(p.x*3.,v.y*2.-t*.25))*1.7);float a=smoothstep(.42,.82,f)*body*smoothstep(0.,.14,v.y)*smoothstep(1.,.35,v.y)*.42;gl_FragColor=vec4(vec3(1.,.95,.88),a);}`
  });
  const sm = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.5), steam); sm.position.set(0, 2.25, 0); sm.renderOrder = 5; cup.add(sm);
  // assiette et pile de crêpes
  const st2 = new THREE.Group(); st2.position.set(3.8, 0, -0.1); st2.scale.setScalar(0.68); scene.add(st2); contact(st2, 0, 0, 4.4, 4.4, 0.85);
  mesh(turned([[0, 0.06], [0.95, 0.05], [1.0, 0.0, 1], [1.05, 0.02], [1.45, 0.13], [1.78, 0.2], [1.8, 0.225], [1.76, 0.235], [1.4, 0.17], [1.1, 0.1], [0, 0.1]], 160), mat.porcelain(), st2); mesh(new THREE.TorusGeometry(1.79, 0.011, 10, 180), mat.gold(), st2, [0, 0.226, 0], [Math.PI / 2, 0, 0]);
  const maps = [1, 9, 23].map(s => new THREE.MeshPhysicalMaterial({ map: crepeTex(s), roughness: 0.58, sheen: 0.3, sheenColor: '#ffe0a0', side: THREE.DoubleSide })), K = 15; let y = 0.12;
  for (let i = 0; i < K; i++) { const c = mesh(crepeGeo(1.22, i * 3.7 + 1, 0.05 + 0.03 * (i / K)), maps[i % 3], st2, [(noise(i, 2) - 0.5) * 0.09, y, (noise(i, 8) - 0.5) * 0.09], [0, i * 2.1, 0]); c.receiveShadow = true; y += 0.047; }
  const choc = new THREE.MeshPhysicalMaterial({ color: '#3a1306', roughness: 0.22, clearcoat: 0.8, clearcoatRoughness: 0.06, envMapIntensity: 0.45, side: THREE.DoubleSide }); mesh(nappage(1.2, 0.5), choc, st2, [0, y + 0.02, 0], [0, 0.6, 0]);
  const top0 = y + 0.075; [[0, 0.16, 0, 0.2], [0.27, 0.14, 0.12, -1.0], [-0.2, 0.14, 0.24, 1.1], [0.04, 0.14, -0.27, 0.5]].forEach(([x, h, z, k]) => { const f = framboise(); f.scale.setScalar(1.12); f.position.set(x, top0 + h - 0.03, z); f.rotation.set(k * 0.45, k * 3, k * 0.4); st2.add(f); });
  const leafG = new THREE.PlaneGeometry(0.3, 0.52, 14, 22), lp = leafG.attributes.position; for (let i = 0; i < lp.count; i++) { const v = lp.getY(i) / 0.52 + 0.5, w = Math.pow(Math.sin(Math.PI * Math.pow(v, 0.75)), 0.8) * (1 + 0.07 * Math.sin(v * 46)), x = lp.getX(i) * w; lp.setX(i, x); lp.setZ(i, Math.abs(x) * 0.45 - Math.pow(v, 2) * 0.12 + Math.sin(v * 26) * 0.007); } leafG.computeVertexNormals();
  const leaf = new THREE.MeshPhysicalMaterial({ color: '#2f7a25', roughness: 0.5, side: THREE.DoubleSide, sheen: 0.4 }); mesh(leafG, leaf, st2, [-0.3, top0 + 0.13, -0.08], [-1.0, 0.4, 1.2]); mesh(leafG, leaf, st2, [-0.2, top0 + 0.15, -0.28], [-0.9, 0.1, 0.45]);
  // petit objet propre à certains styles, posé près de la tasse
  const spot = new THREE.Group(), made = {}; spot.position.set(-2.5, 0, 0.75); spot.scale.setScalar(0.72); scene.add(spot); contact(spot, 0, 0, 1.5, 1.5, 0.75);
  const c1 = new THREE.Color(), hsl = {};
  return {
    scene, eye: [0, 2.7, 10.6], target: [0, 1.0, 0], fov: 30, env: 0.7,
    theme(t) {
      const bg = scene.userData.bg, k = t.light ? 1.12 : 1.25; bg.bgA.value.set(t.b[0]).multiplyScalar(k); bg.bgB.value.set(t.b[1]).multiplyScalar(k);
      c1.set(t.light ? t.a : t.b[0]).getHSL(hsl); glaze.color.setHSL(hsl.h, Math.min(hsl.s, 0.8), Math.min(0.42, Math.max(0.09, hsl.l * (t.light ? 1.1 : 0.85))));
      bulbs.forEach(b => b.material.color.set(t.light ? '#ffffff' : t.a));
      Object.values(made).forEach(o => o.visible = false); if (OBJETS[t.id]) { made[t.id] ??= OBJETS[t.id](); spot.add(made[t.id]); made[t.id].visible = true; } spot.visible = !!OBJETS[t.id];
    },
    update(t) { steam.uniforms.t.value = t; bulbs.forEach((b, i) => { b.material.opacity = b.userData.o * (0.85 + 0.15 * Math.sin(t * 1.3 + i * 2.1)); }); }
  };
}

/* ================= Page de connexion : cartons et jetons ================= */
const GRILLES = [
  [[4, 0, 23, 0, 41, 0, 60, 0, 85], [0, 12, 0, 35, 0, 52, 0, 77, 88], [8, 0, 29, 0, 46, 58, 0, 71, 0]],
  [[0, 15, 21, 0, 0, 50, 64, 0, 82], [3, 0, 0, 37, 44, 0, 68, 79, 0], [0, 18, 26, 39, 0, 57, 0, 0, 90]],
  [[1, 0, 0, 32, 48, 0, 0, 73, 80], [0, 10, 27, 0, 49, 53, 0, 75, 0], [6, 16, 0, 38, 0, 0, 65, 0, 87]]
];
function carton(k, color) {
  const W = 1800, H = 840, x0 = 60, y0 = 150, cw = (W - 120) / 9, ch = (H - 210) / 3;
  const map = canvasTex(W, H, g => {
    g.fillStyle = '#f7f0e0'; g.fillRect(0, 0, W, H); for (let i = 0; i < 26000; i++) { g.fillStyle = `rgba(${Math.random() < 0.5 ? '120,95,60' : '255,255,255'},${Math.random() * 0.09})`; g.fillRect(Math.random() * W, Math.random() * H, 2.5, 1.5); }
    g.fillStyle = color; g.textBaseline = 'middle'; g.textAlign = 'left'; g.font = '800 76px ' + FONT; g.fillText('LotoMatic', x0, 84); g.textAlign = 'right'; g.font = '600 44px ' + FONT; g.fillText('Carton n° ' + (1207 + k * 38), W - x0, 86);
    GRILLES[k].forEach((row, r) => row.forEach((n, c) => { const x = x0 + c * cw, y = y0 + r * ch; if (!n) { g.fillStyle = color; g.globalAlpha = 0.9; g.fillRect(x, y, cw, ch); g.globalAlpha = 0.25; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(x + cw / 2, y + ch / 2, 46, 0, 7); g.stroke(); g.beginPath(); g.arc(x + cw / 2, y + ch / 2, 32, 0, 7); g.stroke(); g.globalAlpha = 1; } else { g.fillStyle = '#191410'; g.textAlign = 'center'; g.font = '800 120px ' + NUM; g.fillText(n, x + cw / 2, y + ch / 2 + 8); } }));
    g.strokeStyle = color; g.lineWidth = 5; for (let c = 0; c <= 9; c++) { g.beginPath(); g.moveTo(x0 + c * cw, y0); g.lineTo(x0 + c * cw, y0 + 3 * ch); g.stroke(); } for (let r = 0; r <= 3; r++) { g.beginPath(); g.moveTo(x0, y0 + r * ch); g.lineTo(x0 + 9 * cw, y0 + r * ch); g.stroke(); }
  });
  const g = new THREE.Group(), w = 4.5, h = w * H / W; mesh(rbox(w, 0.05, h, 0.02), mat.matte('#d9cdb2'), g, [0, 0.025, 0]);
  const p = mesh(new THREE.PlaneGeometry(w - 0.03, h - 0.03), new THREE.MeshPhysicalMaterial({ map, color: '#dedad2', roughness: 0.85, envMapIntensity: 0.45 }), g, [0, 0.0512, 0], [-Math.PI / 2, 0, 0]); p.castShadow = false;
  g.userData.cell = (r, c) => [(x0 + (c + 0.5) * cw) / W * w - w / 2, 0.052, (y0 + (r + 0.5) * ch) / H * h - h / 2]; return g;
}
function cartons() {
  const scene = makeStage({ inner: '#0b5d50', outer: '#01120f', center: [0.62, 0.55], reflect: 0.3, blur: 1.6, light: { pos: [-5.5, 8, 0.5], power: 125, rimPower: 60 } });
  const all = [[2, '#1c4f9c', [0.95, 0, -1.55], -0.3], [1, '#a3261e', [-0.75, 0.055, -0.75], 0.22], [0, '#0e6b5e', [0.25, 0.11, 0.75], -0.07]].map(([k, col, p, r]) => { const c = carton(k, col); c.position.set(...p); c.rotation.y = r; scene.add(c); return c; });
  contact(scene, 0.1, -0.3, 7, 6, 0.55);
  // jetons translucides
  const chip = turned([[0, 0], [0.165, 0, 1], [0.178, 0.012], [0.178, 0.034], [0.165, 0.046, 1], [0.135, 0.046, 1], [0.125, 0.036, 1], [0, 0.036]], 56), tint = c => mat.glass({ color: c, roughness: 0.08, thickness: 0.12, attenuationColor: c, attenuationDistance: 0.12 });
  const red = tint('#ff3b30'), amber = tint('#ffb020'), chips = [];
  [[2, 0, 0, red], [2, 0, 4, amber], [2, 1, 1, red], [2, 1, 5, red], [2, 2, 2, amber], [2, 2, 7, red], [1, 0, 2, amber], [1, 1, 0, red], [1, 0, 8, red]].forEach(([k, r, c, m]) => { const [x, y, z] = all[k].userData.cell(r, c), o = mesh(chip, m, all[k], [x, y, z]); chips.push(o); });
  [[-2.0, 2.05, red], [-1.62, 2.28, amber], [2.95, -0.35, amber]].forEach(([x, z, m]) => { chips.push(mesh(chip, mat.lacquer(m === red ? '#d3261b' : '#e8960f', { roughness: 0.25 }), scene, [x, 0, z])); contact(scene, x, z, 0.5, 0.5, 0.6); });
  const balls = [[2.55, 1.5, 23, 0, 0.52], [3.05, 0.35, 52, 1, 0.52], [-2.75, 0.75, 71, 2, 0.52], [-1.9, -2.55, 8, 4, 0.52], [1.6, -3.1, 41, 5, 0.52]].map(([x, z, n, c, r], i) => { contact(scene, x, z, r * 2.3, r * 2.3, 0.9); const b = mesh(sphere(r, 96), ballMaterial(n, BALLS[c]), scene, [x, r, z]); b.rotation.set(-0.62, 0, [0.12, -0.2, 0.18, -0.1, 0.15][i]); b.userData = { x, r, i }; return b; });
  // Trois poses : « table » (page de connexion), « envol » (sortie par les côtés) et « air » (page Compte, tout est figé en vol)
  chips.forEach(o => scene.attach(o)); scene.updateMatrixWorld(true);
  const solid = { red: mat.lacquer('#d3261b', { roughness: 0.22 }), amber: mat.lacquer('#e8960f', { roughness: 0.22 }) };      // en vol, les jetons ne sont plus translucides
  const glassy = chips.slice(0, 9).map(o => [o, o.material, o.material === red ? solid.red : solid.amber]), wear = air => glassy.forEach(([o, a, b]) => o.material = air ? b : a);
  const shades = []; scene.children.forEach(o => { if (o.material?.map && o.material.map === blobT) shades.push([o.material, o.material.opacity]); });
  // place en l'air : [x, y] dans l'image (de -1 à 1), taille, inclinaison
  const AIR = [
    [[0.8, 0.5], 0.62, [0.75, -0.5, -0.3]], [[-0.74, 0.42], 0.66, [0.95, 0.35, 0.22]], [[0.7, -0.42], 0.7, [0.55, 0.3, 0.26]],
    [[0.5, 0.78], 1.5, [1.1, 0, 0.5]], [[0.56, 0.12], 1.7, [0.5, 0, -0.7]], [[0.95, 0.02], 1.5, [1.4, 0, 0.3]], [[-0.52, 0.86], 1.4, [0.9, 0, 0.8]], [[-0.93, -0.06], 1.6, [1.3, 0, -0.4]], [[0.93, -0.86], 1.6, [0.7, 0, 0.6]], [[-0.5, -0.04], 1.7, [0.6, 0, 0.7]], [[-0.95, 0.88], 1.5, [1.2, 0, 0.2]], [[-0.48, -0.86], 1.5, [0.8, 0, -0.6]],
    [[-0.86, -0.82], 1.7, [1.2, 0, 0.5]], [[-0.6, 0.02], 1.3, [0.4, 0, -0.9]], [[0.52, -0.9], 1.6, [1.0, 0, -0.5]],
    [[0.9, -0.12], 0.95, [-0.5, -0.3, 0.3]], [[0.52, 0.42], 0.7, [-0.7, 0.35, -0.25]], [[-0.7, -0.5], 1.25, [-0.55, 0.3, -0.2]], [[-0.9, 0.8], 0.75, [-0.6, 0.4, 0.3]], [[0.62, 0.93], 0.7, [-0.6, -0.2, -0.3]]
  ];
  const rnd = rng(11), all3 = [...all, ...chips, ...balls].map((o, i) => ({ o, i, p0: o.position.clone(), q0: o.quaternion.clone(), pf: V(), qf: new THREE.Quaternion(), sf: 1, pt: V(), qt: new THREE.Quaternion(), st: 1, wait: rnd(), spin: (i < 3 ? 0 : i % 2 ? 1 : -1) * TAU, axis: V(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize() }));
  const E = new THREE.Euler(), Q = new THREE.Quaternion(); let pose = 'table', from = 0, k = 9, dur = 1, sway = 1, ox = 0.2, ox0 = 0.2, ox1 = 0.2, todo = false, seen = false;
  // point de l'espace visible en (x, y) dans l'image, à la distance d
  const aim = (out, c, x, y, d) => { const h = Math.tan(c.fov * Math.PI / 360); return out.set((x - 2 * ox1) * h * c.aspect, y * h, -1).normalize().applyQuaternion(c.quaternion).multiplyScalar(d).add(c.position); };
  function target(a, name, c) {
    const [[x, y], size, tilt] = AIR[a.i];
    if (name === 'table') { a.pt.copy(a.p0); a.qt.copy(a.q0); a.st = 1; return; }
    if (name === 'air') { aim(a.pt, c, x, y, 7.4); a.st = size * (a.i < 3 ? 0.9 : 0.8); } else { aim(a.pt, c, Math.sign(x) * (2.1 + a.wait * 0.4), y * 0.6 + 0.05, 7); a.st = 1; }
    a.qt.copy(c.quaternion).multiply(Q.setFromEuler(E.set(...tilt)));
  }
  const grab = a => { a.pf.copy(a.o.position); a.qf.copy(a.o.quaternion); a.sf = a.o.scale.x; };
  return {
    scene, eye: [0.1, 7.0, 8.5], target: [0.1, 0, -0.1], fov: 30, env: 0.68,
    theme(t) { const bg = scene.userData.bg, k = t.light ? 1.0 : 1.3; bg.bgA.value.set(t.b[0]).multiplyScalar(k); bg.bgB.value.set(t.b[1]); },
    get idle() { return pose !== 'table' && k > dur + 0.3 && !todo; },
    get ox() { return ox; },
    pose(name) { if (name === pose && (seen || name === 'table')) return; if (name === 'air' && (pose === 'table' || !seen)) { ox = 0; from = -1; } pose = name; todo = true; },
    resize() { if (seen && pose === 'air') { todo = true; from = -2; } },
    update(t, dt, c, jump) {
      if (todo) {                                  // nouvelle pose : on part de là où chaque objet se trouve
        todo = false; k = from === -2 || jump ? 99 : 0; dur = pose === 'envol' ? 0.9 : pose === 'air' ? 1.1 : 1.3; ox0 = ox; ox1 = pose === 'air' ? 0 : 0.2;
        all3.forEach(a => { if (from === -1) { target(a, 'envol', c); a.o.position.copy(a.pt); a.o.quaternion.copy(a.qt); } grab(a); target(a, pose, c); }); from = 0; sway = 0; if (pose !== 'table') wear(true);
      }
      seen = true; k += dt;
      if (k < dur + 0.4 || k > 90) {
        for (const a of all3) {
          const u = clamp01((k - a.wait * 0.22) / dur), e = pose === 'envol' ? Math.pow(u, 1.55) : pose === 'air' ? 1 - Math.pow(1 - u, 4) : u * u * (3 - 2 * u);
          a.o.position.lerpVectors(a.pf, a.pt, e); if (pose !== 'air') a.o.position.y += Math.sin(Math.PI * Math.min(1, u * 1.15)) * (0.45 + a.wait * 0.5) * (u < 0.87 ? 1 : 0);
          a.o.quaternion.slerpQuaternions(a.qf, a.qt, e).premultiply(Q.setFromAxisAngle(a.axis, a.spin * (1 - e))); a.o.scale.setScalar(a.sf + (a.st - a.sf) * e);
        }
        const g = clamp01(k / dur), f = pose === 'table' ? smooth(0.6, 1, g) : pose === 'air' ? 0 : 1 - smooth(0, 0.3, g); shades.forEach(([m, o]) => m.opacity = o * f); ox = ox0 + (ox1 - ox0) * smooth(0, 1, g); if (k > 90) k = 9;
      } else if (pose === 'table') {
        if (!sway) wear(false); sway = Math.min(1, sway + dt * 0.5); balls.forEach(b => { const { x, r, i } = b.userData, d = Math.sin(t * 0.7 + i * 1.4) * 0.07 * sway; b.position.x = x + d; b.rotation.set(-0.62, 0, [0.12, -0.2, 0.18, -0.1, 0.15][i] - d / r); });
      }
    }
  };
}

/* ================= Affichage ================= */
// place du sujet dans l'image : décalage horizontal, vertical (en part de l'écran) et recul
const VIEW = { entracte: [0, -0.27, 1], cartons: [0.2, 0, 1], boulier: [0.22, 0.02, 1.16] }, BUILD = { entracte, cartons, boulier };
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
let R = null, turn = 0, wanted = null, fonts = null;    // R : moteur, créé au premier affichage

/* polices des boules et des cartons : attendues 4 secondes au plus */
const loadFonts = () => fonts || (fonts = Promise.race([new Promise(ok => setTimeout(ok, 4000)), new Promise(ok => {
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.onload = l.onerror = ok; l.href = 'https://fonts.googleapis.com/css2?family=Archivo:wght@600;800&family=Libre+Franklin:wght@800&display=swap'; document.head.appendChild(l);
}).then(() => Promise.all([document.fonts.load('800 40px ' + NUM, '0123456789'), document.fonts.load('800 40px ' + FONT, 'LotoMatic'), document.fonts.load('600 40px ' + FONT, 'Carton')])).catch(() => {})]));

function engine() {
  const canvas = document.createElement('canvas'); canvas.className = 'c3d';
  const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 })), pass = new RenderPass(new THREE.Scene(), new THREE.PerspectiveCamera());
  composer.addPass(pass); composer.addPass(new UnrealBloomPass(new THREE.Vector2(4, 4), 0.22, 0.7, 1.15)); composer.addPass(new OutputPass());
  R = { canvas, renderer, composer, pass, env: studioEnv(renderer), scenes: {}, id: '', cur: null, w: 0, h: 0, q: 1, slow: 0, last: 0, on: false };
}
function loop(now) {
  const ms = now - R.last; if (ms < 30) return; R.last = now;            // 30 images par seconde suffisent pour un décor
  tick(Math.min(ms / 1000, 0.1));
  if (ms < 400) R.slow = R.slow * 0.97 + (ms > 60 ? 0.03 : 0); if (R.slow > 0.75 && R.q > 0.5) { R.q *= 0.8; R.slow = 0; R.w = 0; }   // ordinateur lent : image moins fine
}
export function tick(dt) {
  const r = R.canvas.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height), s = R.cur; if (s.idle && !R.dirty && w === R.w && h === R.h) return; if (!R.canvas.isConnected || w < 2 || h < 2 || r.bottom < 0 || r.top > innerHeight) return;
  if (w !== R.w || h !== R.h) { R.w = w; R.h = h; const p = Math.min(devicePixelRatio, 2) * R.q; R.renderer.setPixelRatio(p); R.renderer.setSize(w, h, false); R.composer.setPixelRatio(p); R.composer.setSize(w, h); s.resize?.(); R.dirty = true; }
  if (still && !R.dirty) return; R.dirty = false;
  const c = s.camera, a = w / h, [, oy, dist] = VIEW[R.id], k = dist * Math.max(1, 1.6 / a); c.aspect = a; c.fov = s.fov;
  c.position.set(...s.eye).sub(s.look).multiplyScalar(k).add(s.look); c.lookAt(s.look);
  for (let left = still ? 0 : dt; ;) { const k = Math.min(left, 0.034); left -= k; s.t += k; s.update(s.t + 20, k, c, still); if (left < 1e-6) break; }
  c.setViewOffset(w, h, -w * (s.ox ?? VIEW[R.id][0]), h * oy, w, h); R.composer.render();
}
/* Affiche un décor dans « host », aux couleurs du style « theme » */
export async function show(id, host, theme, pose) {
  const mine = ++turn; wanted = host;
  if (id !== 'entracte') await loadFonts();
  if (mine !== turn) return false;                // autre décor demandé, ou plus besoin, pendant l'attente
  if (!R) engine();
  if (!R.scenes[id]) {
    const s = R.scenes[id] = BUILD[id](); s.scene.environment = R.env; s.scene.environmentIntensity = s.env ?? 0.9; s.t = 0;
    s.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100); s.look = new THREE.Vector3(...s.target);
  }
  R.cur = R.scenes[id]; R.id = id; R.pass.scene = R.cur.scene; R.pass.camera = R.cur.camera; R.cur.theme(theme); if (pose) R.cur.pose(pose); R.dirty = true;
  R.cur.scene.traverse(m => { if (m.material?.envMapIntensity !== undefined && m.material.envMapIntensity !== 1 && !m.material.envMap) m.material.envMap = R.env; });
  if (R.canvas.parentNode !== host) { host.replaceChildren(R.canvas); R.w = 0; }
  if (!R.on) { R.on = true; R.last = performance.now(); R.renderer.setAnimationLoop(loop); }
  return true;
}
/* Change la pose des cartons : « table », « envol » ou « air » */
export function pose(name) { if (R && R.id === 'cartons') { R.cur.pose(name); R.dirty = true; } }
export function hide(host) { if (wanted === host) { wanted = null; turn++; } if (R && R.canvas.parentNode === host) { R.canvas.remove(); R.on = false; R.renderer.setAnimationLoop(null); } }
