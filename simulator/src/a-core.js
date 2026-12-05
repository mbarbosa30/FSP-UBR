'use strict';
const T = window.THREE, X = window.X;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const stage = $('#stage'), canvas = $('#c'), labelsEl = $('#labels');
const mq = matchMedia('(max-width: 820px)');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const MINT = 0x8fe3cf, CORAL = 0xff6b5b, UP = new T.Vector3(0, 1, 0);

let seed = 7;
const rand = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const R = (a, b) => a + rand() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angLerp = (a, b, k) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; };
const tEu = new T.Euler(), tv = new T.Vector3(), tv2 = new T.Vector3(), V = new T.Vector3(), tmpM = new T.Matrix4(), tq = new T.Quaternion(), tc = new T.Color(), ts = new T.Vector3(1, 1, 1);

/* periodic value noise (tileable) */
const hash2 = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
function pnoise(x, z, P) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const m = n => P ? ((n % P) + P) % P : n;
  const a = hash2(m(xi), m(zi)), b = hash2(m(xi + 1), m(zi)), c = hash2(m(xi), m(zi + 1)), d = hash2(m(xi + 1), m(zi + 1));
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}
const fbm = (x, z, o = 4, P = 0) => { let s = 0, a = .5, f = 1; for (let i = 0; i < o; i++) { s += a * pnoise(x * f, z * f, P ? P * f : 0); a *= .5; f *= 2; } return s; };

/* ---------- renderer + post ---------- */
let renderer;
try { renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }); }
catch (e) { $('#loading').textContent = 'WebGL is not available in this browser.'; throw e; }
const DPR_MAX = Math.min(window.devicePixelRatio || 1, 2);
let dpr = DPR_MAX;
renderer.setPixelRatio(dpr);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.toneMapping = T.ACESFilmicToneMapping;
const MAXANISO = renderer.capabilities.getMaxAnisotropy();

const scene = new T.Scene();
scene.fog = new T.FogExp2(0x13262e, .004);
const skyG = new T.Group(), robots = new T.Group(), actors = new T.Group(), fx = new T.Group();
scene.add(skyG, robots, actors, fx);
const cam = new T.PerspectiveCamera(38, 1, .3, 3000);
const pov = new T.PerspectiveCamera(56, 1, .08, 2500);
const dcam = new T.PerspectiveCamera(24, 16 / 9, .1, 2500);
cam.position.set(200, 150, 240);
let active = cam, W = 1, H = 1;
const controls = new X.OrbitControls(cam, canvas);
Object.assign(controls, { enableDamping: true, dampingFactor: .07, maxPolarAngle: 1.45, minDistance: 5, maxDistance: 460, autoRotateSpeed: .22 });

const mrt = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: mq.matches ? 2 : 4 });
const composer = new X.EffectComposer(renderer, mrt);
const rpass = new X.RenderPass(scene, cam);
const bloom = new X.UnrealBloomPass(new T.Vector2(256, 256), .38, .55, .9);
const finish = new X.ShaderPass({
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uGrain: { value: .016 }, uVig: { value: .3 }, uMono: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: 'uniform sampler2D tDiffuse; uniform float uTime, uGrain, uVig, uMono; varying vec2 vUv; float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime) * 43758.5453); } void main(){ vec4 c = texture2D(tDiffuse, vUv); if (uMono > .5) { float l = dot(c.rgb, vec3(.3, .59, .11)); l = pow(l, .85); c.rgb = vec3(l) * vec3(.9, 1., .94); } vec2 d = vUv - .5; c.rgb *= 1. - uVig * dot(d, d) * 1.7; c.rgb += (h(vUv * 917.) - .5) * uGrain; gl_FragColor = c; }'
});
/* ambient occlusion (desktop only; switched off when frames get slow, and in thermal / LiDAR) */
let gtao = null, aoKilled = false;
if (!mq.matches && X.GTAOPass) {
  gtao = new X.GTAOPass(scene, cam, 2, 2);
  gtao.updateGtaoMaterial({ radius: 2.4, distanceExponent: 1.6, thickness: 5, scale: 1.15, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  gtao.blendIntensity = .85;
  gtao.overrideVisibility = function () {
    const c = this._visibilityCache;
    this.scene.traverse(o => { c.set(o, o.visible); if (o.isPoints || o.isLine || o.isSprite || o === skyG || o === fx || o.userData.thin || o.userData.keep || o.userData.aoSkip || (o.material && o.material.transparent)) o.visible = false; });
  };
  const ss = gtao.setSize.bind(gtao);
  gtao.setSize = (w, h) => { const k = w > 2200 ? .5 : .75; ss(Math.max(2, Math.round(w * k)), Math.max(2, Math.round(h * k))); };
}
composer.addPass(rpass); if (gtao) composer.addPass(gtao); composer.addPass(bloom); composer.addPass(new X.OutputPass()); composer.addPass(finish);

/* ---------- sky, time of day, environment ---------- */
const skyU = { uTop: { value: new T.Color() }, uHor: { value: new T.Color() }, uGround: { value: new T.Color() }, uSunDir: { value: new T.Vector3(0, 1, 0) }, uSunCol: { value: new T.Color() }, uDisc: { value: 1 }, uHalo: { value: .3 },
  uTime: { value: 0 }, uCloud: { value: .4 }, uCl: { value: new T.Color() }, uCd: { value: new T.Color() } };
const skyMat = new T.ShaderMaterial({
  uniforms: skyU, side: T.BackSide, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: 'uniform vec3 uTop, uHor, uGround, uSunCol, uSunDir; uniform float uDisc, uHalo; varying vec3 vD; void main(){ vec3 d = normalize(vD); float h = d.y; vec3 c = mix(uHor, uTop, pow(clamp(h, 0., 1.), .5)); c = mix(c, uGround, smoothstep(0., -.1, h)); float s = max(dot(d, normalize(uSunDir)), 0.); c += uSunCol * (smoothstep(.99975, .9999, s) * 5. * uDisc + pow(s, 14.) * uHalo + pow(s, 400.) * .6 * uDisc); gl_FragColor = vec4(c, 1.); }'
});
/* drifting cloud layer, drawn after the stars so it can hide them */
const cloudMat = new T.ShaderMaterial({
  uniforms: skyU, side: T.BackSide, depthWrite: false, fog: false, transparent: true,
  vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `uniform vec3 uSunCol, uSunDir, uCl, uCd;
uniform float uTime, uCloud, uHalo;
varying vec3 vD;
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hh(i), hh(i + vec2(1., 0.)), f.x), mix(hh(i + vec2(0., 1.)), hh(i + vec2(1., 1.)), f.x), f.y); }
float fb(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * vn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= .5; } return s; }
void main(){
  vec3 d = normalize(vD);
  if (d.y < .005) discard;
  vec2 p = d.xz / (d.y + .1) * 1.25 + vec2(uTime * .006, uTime * .0022);
  float n = fb(p), cov = smoothstep(1. - uCloud, 1.22 - uCloud, n);
  float a = cov * smoothstep(.005, .22, d.y) * .94;
  if (a < .004) discard;
  float l = clamp(.55 + (n - fb(p + normalize(uSunDir).xz * .12)) * 3.5, 0., 1.);
  float s = max(dot(d, normalize(uSunDir)), 0.);
  vec3 c = mix(uCd, uCl, l) + uSunCol * pow(s, 8.) * uHalo * .6 * (1. - cov * .5);
  gl_FragColor = vec4(c, a);
}`
});
const dome = new T.Mesh(new T.SphereGeometry(1500, 48, 24), skyMat); dome.frustumCulled = false; dome.renderOrder = -10; skyG.add(dome);
const clouds = new T.Mesh(new T.SphereGeometry(1450, 48, 24), cloudMat); clouds.frustumCulled = false; clouds.renderOrder = -8; skyG.add(clouds);
let stars;
{
  const n = 2200, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    let v; do { v = new T.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1); } while (v.lengthSq() > 1 || v.lengthSq() < .01 || v.y < .06 * v.length());
    v.normalize().multiplyScalar(1400); a.set([v.x, v.y, v.z], i * 3);
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(a, 3));
  stars = new T.Points(g, new T.PointsMaterial({ color: 0xdfe9ff, size: 1.4, sizeAttenuation: false, fog: false, transparent: true, opacity: 1, depthWrite: false }));
  stars.frustumCulled = false; stars.renderOrder = -9; skyG.add(stars);
}
const envScene = new T.Scene(); envScene.add(new T.Mesh(new T.SphereGeometry(100, 32, 16), skyMat)); { const m = new T.Mesh(new T.SphereGeometry(96, 32, 16), cloudMat); m.renderOrder = 1; envScene.add(m); }
const pmrem = new T.PMREMGenerator(renderer);
let envRT = null;
function bakeEnv() { const rt = pmrem.fromScene(envScene, 0, .1, 400); if (envRT) envRT.dispose(); envRT = rt; scene.environment = rt.texture; }

const hemi = new T.HemisphereLight(0xffffff, 0x000000, 1);
const sunL = new T.DirectionalLight(0xffffff, 1);
sunL.castShadow = true;
{ const s = mq.matches ? 2048 : 4096; sunL.shadow.mapSize.set(s, s); sunL.shadow.bias = -.0003; sunL.shadow.normalBias = .035; sunL.shadow.radius = 2; }
scene.add(hemi, sunL, sunL.target);
function shadowBounds(cx, cz, r) {
  sunL.target.position.set(cx, 0, cz);
  Object.assign(sunL.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 10, far: 520 });
  sunL.shadow.camera.updateProjectionMatrix();
}

const TOD = {
  night: { top: 0x040a12, hor: 0x17303b, ground: 0x0a1214, sun: [-.42, .55, -.72], sunCol: 0xa9bcdc, disc: .8, halo: .12, light: 0xb4c8f0, li: 1.45, hs: 0x6585a0, hg: 0x10140f, hi: 1.15, exp: 1.45, stars: 1, lamps: 1, env: .3, fog: 0x13262e, cl: 0x2a3a46, cd: 0x0b1218 },
  dusk: { top: 0x1b2a4c, hor: 0xd8875c, ground: 0x2a2420, sun: [.86, .09, -.5], sunCol: 0xffb07a, disc: 1.4, halo: .9, light: 0xffb88a, li: 2.4, hs: 0x8da2c3, hg: 0x3a2c22, hi: .75, exp: 1, stars: .1, lamps: .8, env: .65, fog: 0x5d5257, cl: 0xf0a47a, cd: 0x3b3448 },
  day: { top: 0x3c7cbf, hor: 0xcfe1ec, ground: 0x5a5a50, sun: [.45, .78, .38], sunCol: 0xfff3df, disc: 1.2, halo: .45, light: 0xfff1de, li: 3.2, hs: 0xbdd7ee, hg: 0x5b5242, hi: 1.05, exp: .88, stars: 0, lamps: 0, env: 1, fog: 0xb7cfdc, cl: 0xf6f8fa, cd: 0x9eabb8 }
};
const CK = ['top', 'hor', 'ground', 'sunCol', 'light', 'hs', 'hg', 'fog', 'cl', 'cd'], NK = ['disc', 'halo', 'li', 'hi', 'exp', 'stars', 'lamps', 'env'];
const todRead = p => { const o = { sun: new T.Vector3(...p.sun).normalize() }; CK.forEach(k => { o[k] = new T.Color(p[k]); }); NK.forEach(k => { o[k] = p[k]; }); return o; };
const todNow = todRead(TOD.night), todFrom = todRead(TOD.night);
let todTo = todRead(TOD.night), todK = 1, todName = 'night';
const lampHeadMat = new T.MeshStandardMaterial({ color: 0x1a1a1a, emissive: 0xffd9a8, emissiveIntensity: 5, roughness: .4 });
const winMats = [];
let sceneLamps = [];
let weather = 'clear';
const wxFog = () => weather === 'fog' ? .009 : weather === 'rain' ? .0025 : 0;
const grey = (c, k) => { const l = c.r * .3 + c.g * .59 + c.b * .11; return c.lerp(tc.setRGB(l, l, l), k); };
function applyTod() {
  const p = todNow, wk = weather === 'rain' ? .5 : weather === 'fog' ? .72 : 1, gk = (1 - wk) * 1.4;
  skyU.uTop.value.copy(p.top); skyU.uHor.value.copy(p.hor); skyU.uGround.value.copy(p.ground).lerp(p.fog, .85);
  grey(skyU.uTop.value, gk); grey(skyU.uHor.value, gk);
  skyU.uSunDir.value.copy(p.sun); skyU.uSunCol.value.copy(p.sunCol); skyU.uDisc.value = p.disc * (wk < 1 ? .15 : 1); skyU.uHalo.value = p.halo * wk;
  sunL.color.copy(p.light); sunL.intensity = p.li * wk;
  sunL.position.copy(p.sun).multiplyScalar(220).add(sunL.target.position);
  hemi.color.copy(p.hs); hemi.groundColor.copy(p.hg); hemi.intensity = p.hi * (.75 + .25 * wk);
  const irK = sensor === 'ir' ? p.lamps : 0;
  renderer.toneMappingExposure = p.exp * (1 + 2.4 * irK);
  if (irK) { skyU.uTop.value.multiplyScalar(1 - .75 * irK); skyU.uHor.value.multiplyScalar(1 - .6 * irK); }
  skyU.uCl.value.copy(p.cl).multiplyScalar(1 - .6 * irK); skyU.uCd.value.copy(p.cd).multiplyScalar(1 - .6 * irK); grey(skyU.uCl.value, gk * .8); grey(skyU.uCd.value, gk * .8);
  skyU.uCloud.value = weather === 'rain' ? .95 : weather === 'fog' ? .75 : .42;
  stars.material.opacity = p.stars * (wk < 1 || sensor === 'ir' ? 0 : 1); stars.visible = stars.material.opacity > .02;
  lampHeadMat.emissiveIntensity = .2 + 5 * p.lamps;
  winMats.forEach(m => { m.emissiveIntensity = m.userData.base * (.15 + .85 * p.lamps); });
  sceneLamps.forEach(l => { l.intensity = l.userData.base * p.lamps; l.visible = p.lamps > .02; });
  scene.environmentIntensity = p.env;
  if (sensor === 'camera' || sensor === 'ir') grey(scene.fog.color.copy(p.fog), gk * .6);
}
function lerpTod(k) {
  CK.forEach(c => todNow[c].copy(todFrom[c]).lerp(todTo[c], k));
  NK.forEach(c => { todNow[c] = lerp(todFrom[c], todTo[c], k); });
  todNow.sun.copy(todFrom.sun).lerp(todTo.sun, k).normalize();
  applyTod();
}
function setTod(name, instant) {
  todName = name;
  CK.forEach(c => todFrom[c].copy(todNow[c])); NK.forEach(c => { todFrom[c] = todNow[c]; }); todFrom.sun.copy(todNow.sun);
  todTo = todRead(TOD[name]);
  if (instant || reduceMotion) { todK = 1; lerpTod(1); bakeEnv(); } else todK = 0;
}

/* ---------- textures ---------- */
function pixTex(size, fn, srgb = true, rep = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'), img = x.createImageData(size, size), d = img.data, o = [0, 0, 0];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) { fn(i / size, j / size, o); const k = (j * size + i) * 4; d[k] = o[0]; d[k + 1] = o[1]; d[k + 2] = o[2]; d[k + 3] = 255; }
  x.putImageData(img, 0, 0);
  return finishTex(new T.CanvasTexture(c), srgb, rep);
}
function drawTex(w, h, draw, srgb = true, rep = 1) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  return finishTex(new T.CanvasTexture(c), srgb, rep);
}
function finishTex(t, srgb, rep) { t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rep, rep); t.anisotropy = MAXANISO; t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; return t; }
function normalTex(size, hf, strength = 2, rep = 1) {
  const hs = new Float32Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) hs[j * size + i] = hf(i / size, j / size);
  const at = (i, j) => hs[((j + size) % size) * size + ((i + size) % size)];
  return pixTex(size, (u, v, o) => {
    const i = Math.round(u * size), j = Math.round(v * size);
    const dx = (at(i + 1, j) - at(i - 1, j)) * strength, dy = (at(i, j + 1) - at(i, j - 1)) * strength;
    const l = Math.hypot(dx, dy, 1);
    o[0] = (-dx / l * .5 + .5) * 255; o[1] = (dy / l * .5 + .5) * 255; o[2] = (1 / l * .5 + .5) * 255;
  }, false, rep);
}
const speckle = (base, vary, lo = .35, freq = 6) => (u, v, o) => {
  const n = fbm(u * freq, v * freq, 4, freq), s = Math.random();
  const k = 1 + (n - .5) * lo * 2 + (s - .5) * vary;
  o[0] = clamp(base[0] * k, 0, 255); o[1] = clamp(base[1] * k, 0, 255); o[2] = clamp(base[2] * k, 0, 255);
};
const TEX = {};
const tex = (k, mk) => TEX[k] || (TEX[k] = mk());
const ribsN = () => tex('ribsN', () => normalTex(256, u => Math.sin(u * Math.PI * 2 * 18) * .5, 3));
const ribsHN = () => tex('ribsHN', () => normalTex(256, (u, v) => Math.sin(v * Math.PI * 2 * 24) * .5, 3));
const grainN = () => tex('grainN', () => normalTex(256, (u, v) => fbm(u * 32, v * 32, 3, 32) + Math.random() * .25, 1.6));
const grimeT = () => tex('grime', () => pixTex(256, speckle([235, 232, 226], .12, .22, 4)));

/* ---------- materials ---------- */
const MAT = {};
const mat = (k, o) => MAT[k] || (MAT[k] = groundDetail(k, new T.MeshStandardMaterial(Object.assign({ roughness: .8, metalness: 0 }, o))));
/* close-range ground detail: cracks, joints and grit laid in world space, so a camera 10 to 30 cm above the ground sees
   paving and asphalt texture instead of a smooth blur (field clip review, docs/field-calibration-ugv-a.md) */
const GROUND_DETAIL = /^(asph|conc|quay|slab|floor|pad|labFloor|ground|dirt|gravel)/;
const detailU = { uCrack: { value: null }, uCrackK: { value: .4 } };
let crackTex = null;
function crackT() {
  if (crackTex) return crackTex;
  const S = 512, N = 22, px = [], pz = [];
  for (let i = 0; i < N; i++) { px.push(Math.random()); pz.push(Math.random()); }
  const c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d'), img = x.createImageData(S, S), d = img.data;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const u = i / S, v = j / S; let d1 = 9, d2 = 9;
    for (let k = 0; k < N; k++) {
      let dx = Math.abs(u - px[k]), dz = Math.abs(v - pz[k]); dx = Math.min(dx, 1 - dx); dz = Math.min(dz, 1 - dz);
      const e = dx * dx + dz * dz; if (e < d1) { d2 = d1; d1 = e; } else if (e < d2) d2 = e;
    }
    const gap = Math.sqrt(d2) - Math.sqrt(d1), w = .004 + .003 * fbm(u * 24, v * 24, 2, 24);
    const crack = gap < w ? .25 + .75 * gap / w : 1, grit = .75 + .5 * fbm(u * 96, v * 96, 3, 96) + (Math.random() - .5) * .18;
    const k4 = (j * S + i) * 4; d[k4] = Math.round(clamp(crack, 0, 1) * 255); d[k4 + 1] = Math.round(clamp(grit, 0, 1) * 255); d[k4 + 2] = 255; d[k4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return (crackTex = finishTex(new T.CanvasTexture(c), false, 1));
}
function groundDetail(k, m) {
  if (!GROUND_DETAIL.test(k)) return m;
  m.onBeforeCompile = sh => {
    detailU.uCrack.value = crackT(); sh.uniforms.uCrack = detailU.uCrack; sh.uniforms.uCrackK = detailU.uCrackK;
    sh.vertexShader = 'varying vec3 vGW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vGW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'uniform sampler2D uCrack; uniform float uCrackK; varying vec3 vGW;\n' + sh.fragmentShader.replace('#include <map_fragment>',
      '#include <map_fragment>\n  { float c1 = texture2D(uCrack, vGW.xz * .55).r, g2 = texture2D(uCrack, vGW.xz * 2.3 + .37).g; diffuseColor.rgb *= mix(1., c1 * g2, uCrackK); }');
  };
  m.customProgramCacheKey = () => 'groundDetail';
  return m;
}
const STEEL = () => mat('steel', { color: 0x8c979c, metalness: .75, roughness: .38 });
const TYRE = () => mat('tyre', { color: 0x141618, roughness: .92 });
const GLASS = () => mat('glass', { color: 0x0b1418, metalness: .9, roughness: .06 });
const glow = (c, k = 2.2) => new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(k) });
const winMat = (texr, base = 1.6, warm = 0xffffff) => { const m = new T.MeshStandardMaterial({ color: 0x0b0d0e, emissive: warm, emissiveMap: texr, emissiveIntensity: base, roughness: .25, metalness: .4 }); m.userData.base = base; winMats.push(m); return m; };
const windowsTex = (cols, rows, lit, warm = true) => drawTex(512, 512, (x, w, h) => {
  x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
  const cw = w / cols, rh = h / rows;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if (Math.random() < lit) {
    x.fillStyle = warm ? `hsl(${34 + Math.random() * 10},75%,${58 + Math.random() * 18}%)` : `hsl(195,30%,${70 + Math.random() * 14}%)`;
    x.fillRect(c * cw + cw * .16, r * rh + rh * .24, cw * .68, rh * .48);
  }
});

/* ---------- geometry kit ---------- */
let G = null;
function put(geo, m, x, y, z, t, o = {}) {
  const me = new T.Mesh(geo, m);
  me.position.set(x, y, z);
  me.castShadow = o.cast !== false; me.receiveShadow = o.recv !== false;
  if (o.ry) me.rotation.y = o.ry;
  if (t !== undefined) me.userData.t = t;
  if (o.nolidar) me.userData.nolidar = true;
  (o.parent || G).add(me);
  return me;
}
const rbox = (w, h, d, r = .06, s = 2) => new X.RoundedBoxGeometry(w, h, d, s, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
function boxUV(geo, w, h, d, k = 1) {
  const uv = geo.attributes.uv, n = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i));
    const su = ax > .5 ? d : w, sv = ay > .5 ? d : h;
    uv.setXY(i, uv.getX(i) * su * k, uv.getY(i) * sv * k);
  }
  return geo;
}
function inst(geo, m, list, t, o = {}) {
  const im = new T.InstancedMesh(geo, m, list.length);
  list.forEach((p, i) => {
    tq.setFromEuler(tEu.set(p.rx || 0, p.ry || 0, 0)); ts.setScalar(p.s || 1); if (p.sy) ts.y *= p.sy;
    tmpM.compose(tv.set(p.x, p.y || 0, p.z), tq, ts); im.setMatrixAt(i, tmpM);
    if (p.c !== undefined) im.setColorAt(i, tc.set(p.c));
  });
  im.castShadow = o.cast !== false; im.receiveShadow = o.recv !== false;
  im.userData.t = t;
  (o.parent || G).add(im);
  return im;
}
const haloMat = () => MAT.halo || (MAT.halo = new T.SpriteMaterial({ map: tex('haloT', () => drawTex(128, 128, (x, w, h) => { const g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,226,180,1)'); g.addColorStop(.12, 'rgba(255,214,160,.55)'); g.addColorStop(.4, 'rgba(255,200,140,.12)'); g.addColorStop(1, 'rgba(255,190,130,0)'); x.fillStyle = g; x.fillRect(0, 0, w, h); })), transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false, opacity: 0 }));
function lamp(x, z, dir = 1, h = 8, y0 = 0) {
  put(new T.CylinderGeometry(.08, .13, h, 10), STEEL(), x, y0 + h / 2, z, .1);
  put(new T.BoxGeometry(1.8, .09, .09), STEEL(), x + dir * .9, y0 + h - .05, z, .1);
  const hx = x + dir * 1.75;
  put(rbox(.9, .16, .42, .05), lampHeadMat, hx, y0 + h - .14, z, .9, { cast: false });
  const pl = new T.PointLight(0xffc690, 0, 42, 2); pl.userData.base = 320;
  pl.position.set(hx, y0 + h - .6, z); G.add(pl);
  const hs = new T.Sprite(haloMat()); hs.position.set(hx, y0 + h - .3, z); hs.scale.setScalar(5.5); hs.userData.keep = true; G.add(hs);
  return pl;
}
const linkTex = () => tex('link', () => drawTex(128, 128, (x, w, h) => { x.fillStyle = '#000'; x.fillRect(0, 0, w, h); x.strokeStyle = '#fff'; x.lineWidth = 9; x.beginPath(); x.moveTo(0, 0); x.lineTo(w, h); x.moveTo(w, 0); x.lineTo(0, h); x.stroke(); }, false));
/* cut holes in chain-link: planted fence damage registers an irregular ellipse here, and every chain-link fragment inside it is dropped */
const FENCE_HOLES = [], HOLE_U = { uHoleA: { value: [0, 1, 2, 3].map(() => new T.Vector4()) }, uHoleB: { value: [0, 1, 2, 3].map(() => new T.Vector4()) } }, _hv = new T.Vector3();
function holesSync() {
  let n = 0;
  for (const h of FENCE_HOLES) {
    if (n >= 4) break;
    let o = h.root, vis = !!h.root.parent; while (o && vis) { vis = o.visible; o = o.parent; }
    if (!vis) continue;
    h.root.localToWorld(_hv.copy(h.c)); const yaw = h.root.rotation.y;
    HOLE_U.uHoleA.value[n].set(_hv.x, _hv.y, _hv.z, h.rx); HOLE_U.uHoleB.value[n].set(h.ry, h.seed, Math.cos(yaw), Math.sin(yaw)); n++;
  }
  for (; n < 4; n++) HOLE_U.uHoleA.value[n].w = 0;
}
const HOLE_GLSL = `for (int i = 0; i < 4; i++) { vec4 A = uHoleA[i]; if (A.w <= 0.) continue; vec3 d = vWP - A.xyz; vec4 B = uHoleB[i];
  float al = d.x * B.z - d.z * B.w, ac = d.x * B.w + d.z * B.z; if (abs(ac) > .12) continue;
  float an = atan(d.y / B.x, al / A.w), j = 1. + .16 * sin(an * 5. + B.y) + .09 * sin(an * 11. + B.y * 2.3);
  if ((al * al) / (A.w * A.w) + (d.y * d.y) / (B.x * B.x) < j * j) discard; }`;
const holeShader = sh => { Object.assign(sh.uniforms, HOLE_U);
  sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = 'varying vec3 vWP;\nuniform vec4 uHoleA[4];\nuniform vec4 uHoleB[4];\n' + sh.fragmentShader.replace('#include <alphatest_fragment>', HOLE_GLSL + '\n#include <alphatest_fragment>'); };
const linkMat = () => MAT.link || (MAT.link = Object.assign(new T.MeshStandardMaterial({ color: 0xa3adb1, metalness: .35, roughness: .62, alphaMap: linkTex(), alphaTest: .32, alphaToCoverage: true, side: T.DoubleSide }), { onBeforeCompile: holeShader }));
const linkDepth = () => MAT.linkD || (MAT.linkD = Object.assign(new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, alphaMap: linkTex(), alphaTest: .5 }), { onBeforeCompile: holeShader }));
function panelGeo(len, h) {
  const g = new T.PlaneGeometry(len, h), uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * len / .085, uv.getY(i) * h / .085);   /* 6 cm chain-link diamonds */
  return g;
}
/* fence along a polyline; skip(segIndex,x0,z0,x1,z1) may return 'skip' or 'own' (separate mesh returned in own[]) */
const FENCE_SEGS = [];   /* every fence run, so planted damage can sit on a real fence line */
function fence(pts, h = 2.4, step = 3, skip = () => null, yf = () => 0) {
  const panels = [], posts = [], wire = [], own = [];
  for (let s = 0; s < pts.length - 1; s++) FENCE_SEGS.push({ g: G, a: pts[s], b: pts[s + 1], h, yf });
  for (let s = 0; s < pts.length - 1; s++) {
    const [ax, az] = pts[s], [bx, bz] = pts[s + 1], L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(L / step));
    for (let k = 0; k < n; k++) {
      const x0 = lerp(ax, bx, k / n), z0 = lerp(az, bz, k / n), x1 = lerp(ax, bx, (k + 1) / n), z1 = lerp(az, bz, (k + 1) / n);
      const y0 = yf(x0, z0), y1 = yf(x1, z1), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, cy = (y0 + y1) / 2;
      posts.push(new T.CylinderGeometry(.045, .05, h + .45, 6).translate(x0, y0 + (h + .45) / 2, z0));
      const mode = skip(s, x0, z0, x1, z1);
      if (mode === 'skip') continue;
      for (const yy of [h + .2, h + .4]) wire.push(x0, y0 + yy, z0, x1, y1 + yy, z1);
      const g = panelGeo(Math.hypot(x1 - x0, z1 - z0), h).rotateY(-Math.atan2(z1 - z0, x1 - x0)).translate(cx, cy + h / 2 + .05, cz);
      if (mode === 'own') own.push(g); else panels.push(g);
    }
    if (s === pts.length - 2) posts.push(new T.CylinderGeometry(.045, .05, h + .45, 6).translate(bx, yf(bx, bz) + (h + .45) / 2, bz));
  }
  const mk = g => { const m = put(g, linkMat(), 0, 0, 0, .1, { recv: true }); m.customDepthMaterial = linkDepth(); m.userData.thin = true; m.onBeforeRender = holesSync; return m; };
  const main = panels.length ? mk(X.mergeGeometries(panels)) : null;
  put(X.mergeGeometries(posts), STEEL(), 0, 0, 0, .1);
  const wg = new T.BufferGeometry(); wg.setAttribute('position', new T.Float32BufferAttribute(wire, 3));
  G.add(new T.LineSegments(wg, new T.LineBasicMaterial({ color: 0x6f7b80 })));
  return { main, own: own.map(mk) };
}
/* pines: trunk + dark core, plus crossed needle cards for a believable silhouette */
const SWAY = `#include <begin_vertex>
#ifdef USE_INSTANCING
vec3 ip = instanceMatrix[3].xyz;
#else
vec3 ip = vec3(0.);
#endif
float sw = max(position.y - 1.2, 0.); sw = sw * sw * .006 * uWind;
float ph = uWT * 1.35 + ip.x * .045 + ip.z * .061;
transformed.x += sw * (sin(ph) + .35 * sin(ph * 2.7 + 1.3));
transformed.z += sw * .6 * sin(ph * .83 + 2.1);`;
const windU = { uWT: { value: 0 }, uWind: { value: 1 } };
const swayMat = m => { m.onBeforeCompile = sh => { sh.uniforms.uWT = windU.uWT; sh.uniforms.uWind = windU.uWind; sh.vertexShader = 'uniform float uWT, uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', SWAY); }; return m; };
const needleT = () => tex('needle', () => {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d');
  const twig = t => [t * 250 + 3, 64 + Math.sin(t * 3) * 4 * t];
  for (let layer = 0; layer < 3; layer++) for (let i = 0; i < 230; i++) {
    const t = Math.random(), [px, py] = twig(t), side = Math.random() < .5 ? -1 : 1, len = (1 - t * .55) * (layer === 2 ? 26 : 40) * (.6 + Math.random() * .5), a = side * (.5 + Math.random() * .8) + .25;
    const g = 40 + layer * 18 + Math.random() * 20;
    x.strokeStyle = `rgb(${g * .55 | 0},${g + 22 | 0},${g * .62 | 0})`; x.lineWidth = 1.6 + Math.random() * 1.4; x.lineCap = 'round';
    x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * len * .55, py + Math.sin(a) * len); x.stroke();
  }
  x.strokeStyle = '#4a3a2a'; x.lineWidth = 3; x.beginPath(); for (let t = 0; t <= 1; t += .05) { const [px, py] = twig(t); if (t === 0) x.moveTo(px, py); else x.lineTo(px, py); } x.stroke();
  const tx = new T.CanvasTexture(c); tx.colorSpace = T.SRGBColorSpace; tx.anisotropy = MAXANISO; return tx;
});
const pineCardMat = () => MAT.pineCard || (MAT.pineCard = swayMat(new T.MeshStandardMaterial({ map: needleT(), alphaTest: .42, side: T.DoubleSide, roughness: .86, metalness: 0 })));
const pineCardDepth = () => MAT.pineCardD || (MAT.pineCardD = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: needleT(), alphaTest: .42 }));
const pineMat = () => MAT.pine || (MAT.pine = swayMat(new T.MeshStandardMaterial({ vertexColors: true, roughness: .9, flatShading: true })));
function pineVariant(k) {
  const sd = seed; seed = 9001 + k * 77;
  const core = [new T.CylinderGeometry(.11, .22, 3.4, 7).translate(0, 1.7, 0), new T.ConeGeometry(.85, 5.4, 8).translate(0, 4.6, 0)].map(g => g.toNonIndexed());
  const cg = X.mergeGeometries(core), col = [], nT = core[0].attributes.position.count;
  for (let i = 0; i < cg.attributes.position.count; i++) col.push(...(i < nT ? [.3, .22, .16] : [.035, .06, .04]));
  cg.setAttribute('color', new T.Float32BufferAttribute(col, 3)); cg.computeVertexNormals();
  const cards = [], base = new T.PlaneGeometry(1, .5).translate(.5, 0, 0);
  const add = (L, roll, droop, yaw, y) => {
    const g = base.clone().scale(L, L * 1.15, 1).rotateX(roll).rotateZ(-droop).rotateY(yaw).translate(0, y, 0);
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) { tv.set(p.getX(i), 0, p.getZ(i)); if (tv.lengthSq() < 1e-4) tv.set(1, 0, 0); tv.normalize().multiplyScalar(.75).add(tv2.set(0, .65, 0)).normalize(); n.setXYZ(i, tv.x, tv.y, tv.z); }
    cards.push(g);
  };
  const H0 = 1.5, H1 = 7.6, W = mq.matches ? 12 : 15;
  for (let w = 0; w < W; w++) {
    const u = w / (W - 1), y = lerp(H0, H1, u) + R(-.15, .15), L = 2.5 * Math.pow(1 - u, .85) + .45, nb = mq.matches ? (w < 8 ? 8 : 6) : (w < 10 ? 10 : 7), off = R(0, 6.28);
    for (let b = 0; b < nb; b++) { const yaw = off + b / nb * 6.28 + R(-.25, .25), dr = lerp(.38, .12, u) + R(-.08, .08), l = L * R(.82, 1.08); add(l, .62, dr, yaw, y); add(l, -.62, dr, yaw, y); }
  }
  for (let b = 0; b < 3; b++) add(.9, b * 1.05, -1.25, b * 2.09, H1 + .2);
  const ng = X.mergeGeometries(cards);
  seed = sd;
  return { cg, ng };
}
function makeTrees(list, t = .08) {
  const V = tex('pineVars', () => [0, 1, 2].map(pineVariant)), out = [];
  V.forEach((v, k) => {
    const sub = list.filter((_, i) => i % 3 === k);
    if (!sub.length) return;
    inst(v.cg, pineMat(), sub, t);
    const im = inst(v.ng, pineCardMat(), sub.map(p => Object.assign({ c: new T.Color().setHSL(.3 + R(-.03, .03), .3, R(.36, .5)).getHex() }, p)), t);
    im.customDepthMaterial = pineCardDepth(); im.userData.alphaTex = needleT(); im.userData.aoSkip = true; out.push(im);
  });
  return out[0];
}
const groundMat = (k, base, rep, extra = {}) => mat(k, Object.assign({ map: tex(k + 'T', () => pixTex(512, speckle(base, .18, .3, 8))), normalMap: grainN(), normalScale: new T.Vector2(.5, .5), roughness: .95 }, extra));
function setRep(m, r) { if (m.map) m.map.repeat.set(r, r); if (m.normalMap) m.normalMap.repeat.set(r, r); return m; }
function groundPlane(k, base, size, rep, y = 0, x = 0, z = 0, t = .12) {
  const m = groundMat(k, base, rep).clone(); m.map = m.map.clone(); m.map.needsUpdate = true; m.map.repeat.set(rep, rep); m.normalMap = m.normalMap.clone(); m.normalMap.needsUpdate = true; m.normalMap.repeat.set(rep, rep);
  return put(new T.PlaneGeometry(size, size).rotateX(-Math.PI / 2), m, x, y, z, t, { cast: false });
}

function member(a, b, t = .2) {
  const d = new T.Vector3().subVectors(b, a), len = d.length();
  const g = new T.BoxGeometry(t, len, t);
  tmpM.compose(new T.Vector3().addVectors(a, b).multiplyScalar(.5), new T.Quaternion().setFromUnitVectors(UP, d.normalize()), new T.Vector3(1, 1, 1));
  return g.applyMatrix4(tmpM);
}
const P3 = (x, y, z) => new T.Vector3(x, y, z);
function pylonGeo(x, z, h = 30, b = 3.2, tp = .9, arms = [[22, 14], [27, 10]]) {
  const g = [], at = (sx, sz, y) => { const k = y / h, r = lerp(b, tp, k); return P3(x + sx * r, y, z + sz * r); };
  const C = [[-1, -1], [1, -1], [1, 1], [-1, 1]], lv = [0, 6, 12, 18, 22, 27, h];
  C.forEach(([sx, sz]) => g.push(member(at(sx, sz, 0), at(sx, sz, h), .32)));
  for (let i = 0; i < lv.length; i++) for (let c = 0; c < 4; c++) {
    const [ax, az] = C[c], [bx, bz] = C[(c + 1) % 4];
    if (i > 0) g.push(member(at(ax, az, lv[i]), at(bx, bz, lv[i]), .16));
    if (i < lv.length - 1) { g.push(member(at(ax, az, lv[i]), at(bx, bz, lv[i + 1]), .1)); g.push(member(at(bx, bz, lv[i]), at(ax, az, lv[i + 1]), .1)); }
  }
  arms.forEach(([y, L]) => { g.push(member(P3(x - L / 2, y, z), P3(x + L / 2, y, z), .4)); g.push(member(P3(x - L / 2, y, z), at(-1, 0, y + 2.5), .14)); g.push(member(P3(x + L / 2, y, z), at(1, 0, y + 2.5), .14)); });
  g.push(member(at(0, 0, h), P3(x, h + 3, z), .22));
  return X.mergeGeometries(g);
}
function insulatorGeo(h = 2.4, r0 = .14, r1 = .32, sheds = 9) {
  const pts = [new T.Vector2(.001, 0)];
  for (let i = 0; i < sheds; i++) { const y = i * h / sheds, s = h / sheds; pts.push(new T.Vector2(r0, y), new T.Vector2(r1, y + s * .3), new T.Vector2(r0, y + s * .6)); }
  pts.push(new T.Vector2(r0, h), new T.Vector2(.001, h));
  return new T.LatheGeometry(pts, 22);
}
const PORC = () => mat('porc', { color: 0x6e4632, roughness: .22, metalness: .1 });
function catenary(arr, a, b, sag = 1.5, n = 14) {
  for (let i = 0; i < n; i++) {
    const u0 = i / n, u1 = (i + 1) / n, p = (u, o) => { o.lerpVectors(a, b, u); o.y -= sag * 4 * u * (1 - u); return o; };
    const p0 = p(u0, tv), x0 = p0.x, y0 = p0.y, z0 = p0.z, p1 = p(u1, tv2);
    arr.push(x0, y0, z0, p1.x, p1.y, p1.z);
  }
}
function lines(arr, color = 0x4b555b) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(arr, 3)); const l = new T.LineSegments(g, new T.LineBasicMaterial({ color })); G.add(l); return l; }

const WET = { asph: .3, conc: .38, gravel: .62, dirt: .55, floor: .7, mark: .3, quay: .4, crops: .8, grass: .8 };
const puddleT = () => tex('puddle', () => pixTex(256, (u, v, o) => { const n = fbm(u * 5, v * 5, 4, 5) + .12 * fbm(u * 23, v * 23, 2, 23); o[0] = o[1] = o[2] = lerp(255, 14, sstep(.52, .6, n)); }, false, .32));
function setWet(on) {
  Object.entries(WET).forEach(([k, f]) => {
    const m = MAT[k]; if (!m) return;
    if (m.userData.r0 == null) { m.userData.r0 = m.roughness; m.userData.c0 = m.color.clone(); }
    m.roughness = m.userData.r0 * (on ? f : 1); m.color.copy(m.userData.c0).multiplyScalar(on ? .72 : 1);
    if (['asph', 'conc', 'quay', 'floor'].includes(k)) { m.roughnessMap = on ? puddleT() : null; m.needsUpdate = true; }
  });
}
