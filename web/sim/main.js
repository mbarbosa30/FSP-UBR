{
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
cam.position.set(90, 80, 110);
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
  dusk: { top: 0x1b2a4c, hor: 0xd8875c, ground: 0x2a2420, sun: [.86, -.044, -.5], sunCol: 0xffb07a, disc: 1.4, halo: .9, light: 0xffb88a, li: 2.4, hs: 0x8da2c3, hg: 0x3a2c22, hi: .75, exp: 1, stars: .1, lamps: .8, env: .65, fog: 0x5d5257, cl: 0xf0a47a, cd: 0x3b3448 },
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
/* ---------- labels ---------- */
let lang = 'en';
try { const l = localStorage.getItem('fsp-lang'); if (l === 'pt' || l === 'en') lang = l; } catch (e) { /* storage unavailable */ }
const tr = s => s == null ? '' : typeof s === 'string' ? s : (s[lang] ?? s.en);
const LBL = [];
function label(text, src, scope, cls = '', dy = 0) {
  const el = document.createElement('div'); el.className = 'lbl ' + cls;
  const sp = document.createElement('span'); el.appendChild(sp); labelsEl.appendChild(el);
  const o = { el, sp, text, src, scope: [].concat(scope), dy, show: true, on: false };
  sp.textContent = tr(text); LBL.push(o); return o;
}
function setLabel(L, text, cls) { L.text = text; L.sp.textContent = tr(text); if (cls !== undefined) L.el.className = 'lbl ' + cls; }
function updateLabels() {
  const key = cur ? cur.id : '', sc = cur ? cur.sc.id : '';
  for (const L of LBL) {
    let vis = L.show && (L.scope.includes(key) || L.scope.includes(sc + '*')) && !(L.notPov && active === pov) && !(L.notIn && L.notIn.includes(key));
    if (vis && sensor === 'lidar' && !L.scope.includes('lidar')) vis = !L.thermalOnly;
    if (drive.on) vis = L.show && !!L.robot && L.scope.includes(sc + '*') && !(L.notPov && active === pov);
    if (vis) {
      if (L.src.isObject3D) { let o = L.src; while (o) { if (!o.visible) { vis = false; break; } o = o.parent; } L.src.getWorldPosition(V); } else V.copy(L.src);
      V.y += L.dy; V.project(active);
      if (V.z > 1 || Math.abs(V.x) > 1.02 || Math.abs(V.y) > 1.02) vis = false;
    }
    if (!vis) { if (L.on) { L.el.style.display = 'none'; L.on = false; } continue; }
    if (!L.on) { L.el.style.display = 'block'; L.on = true; }
    L.el.style.transform = `translate(${((V.x * .5 + .5) * W).toFixed(1)}px,${((-V.y * .5 + .5) * H).toFixed(1)}px)`;
  }
}

/* ---------- toast ---------- */
const toastEl = $('#toast'); let toastTimer = 0;
function toast(msg, bad = false) { if (bad) auChime(true); toastEl.textContent = tr(msg); toastEl.classList.toggle('alert', bad); toastEl.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('on'), 3000); }

/* ---------- rings (sound) ---------- */
const rings = [];
for (let i = 0; i < 30; i++) {
  const m = new T.Mesh(new T.RingGeometry(.95, 1, 96).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(CORAL).multiplyScalar(1.4), transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide, fog: false }));
  m.visible = false; m.userData = { t: 0, dur: 1, maxR: 1 }; fx.add(m); rings.push(m);
}
function ping(pos, maxR = 30, dur = 1.7, color = CORAL) { const r = rings.find(x => !x.visible) || rings[0]; r.position.copy(pos); r.userData = { t: 0, maxR, dur }; r.material.color.set(color).multiplyScalar(1.4); r.visible = true; }
function ringsStep(dt) {
  for (const r of rings) if (r.visible) {
    const u = (r.userData.t += dt) / r.userData.dur;
    if (u >= 1) { r.visible = false; continue; }
    const s = .4 + ease(u) * r.userData.maxR; r.scale.set(s, 1, s); r.material.opacity = (1 - u) * .55;
  }
}

/* ---------- bearing wedges ---------- */
function makeWedge(color = MINT) {
  const m = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ color: new T.Color(color).multiplyScalar(1.1), transparent: true, opacity: .13, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending, fog: false }));
  m.visible = false; m.userData.w = -1; m.userData.len = 0; fx.add(m);
  m.userData.set = (w, len) => { if (Math.abs(w - m.userData.w) < 1e-3 && len === m.userData.len) return; m.userData.w = w; m.userData.len = len; m.geometry.dispose(); m.geometry = new T.CircleGeometry(len, 48, -w / 2, w).rotateX(-Math.PI / 2); };
  return m;
}
const bearingTo = (from, to) => Math.atan2(-(to.z - from.z), to.x - from.x);
const compass = a => ((Math.atan2(Math.cos(a), Math.sin(a)) * 180 / Math.PI) + 360) % 360;

/* ---------- jam dome + trails ---------- */
function makeDome(r) {
  const g = new T.Group(); g.visible = false; fx.add(g);
  g.add(new T.Mesh(new T.SphereGeometry(r, 64, 24, 0, Math.PI * 2, 0, Math.PI / 2), new T.MeshBasicMaterial({ color: CORAL, transparent: true, opacity: .028, depthWrite: false, side: T.DoubleSide, fog: false })));
  g.add(new T.Mesh(new T.SphereGeometry(r, 36, 10, 0, Math.PI * 2, 0, Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(CORAL).multiplyScalar(1.2), wireframe: true, transparent: true, opacity: .016, depthWrite: false, fog: false })));
  g.add(new T.Mesh(new T.RingGeometry(r - .3, r, 160).rotateX(-Math.PI / 2).translate(0, .15, 0), new T.MeshBasicMaterial({ color: new T.Color(CORAL).multiplyScalar(1.5), fog: false })));
  return g;
}
function trail(color, op = 1) {
  const n = 700, pos = new Float32Array(n * 3), g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setDrawRange(0, 0);
  const p = new T.Points(g, new T.PointsMaterial({ color, size: 2.6, sizeAttenuation: false, transparent: true, opacity: op, fog: false, depthWrite: false }));
  p.frustumCulled = false; p.visible = false; fx.add(p);
  return { p, g, pos, n, c: 0, reset() { this.c = 0; g.setDrawRange(0, 0); } };
}
function trailPush(t, x, y, z) { if (t.c < t.n) t.c++; else t.pos.copyWithin(0, 3); t.pos.set([x, y, z], (t.c - 1) * 3); t.g.setDrawRange(0, t.c); t.g.attributes.position.needsUpdate = true; }

/* ---------- triage markers ---------- */
function makeMarkers(list, scope) {
  return list.map(([x, y, z, txt, lv]) => {
    const m = new T.Mesh(new T.CylinderGeometry(.1, .1, 8, 10, 1, true).translate(0, 4, 0), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .7, depthWrite: false, fog: false }));
    m.position.set(x, y, z); m.visible = false; fx.add(m);
    return { m, txt, lv, L: label('', new T.Vector3(x, y + 8.6, z), scope) };
  });
}
function paintMarkers(ms, stage) {
  ms.forEach(t => {
    const out = t.lv <= stage && t.lv < 3, ok = t.lv === 3 && stage >= 2;
    t.m.material.color.set(out ? 0x55606a : ok ? new T.Color(CORAL).multiplyScalar(1.6) : new T.Color(0xffffff).multiplyScalar(1.2));
    t.m.material.opacity = out ? .25 : .75;
    const tag = stage === 0 ? { en: 'motion', pt: 'movimento' } : out ? { en: `${t.txt.en} · ${t.lv === 1 ? 'normal here' : 'rejected'}`, pt: `${t.txt.pt} · ${t.lv === 1 ? 'normal aqui' : 'descartado'}` } : ok ? { en: `${t.txt.en} · ${stage === 3 ? 'sent' : 'confirmed'}`, pt: `${t.txt.pt} · ${stage === 3 ? 'enviado' : 'confirmado'}` } : { en: `${t.txt.en} · checking`, pt: `${t.txt.pt} · a verificar` };
    setLabel(t.L, tag, out ? 'off' : ok ? 'alert' : ''); t.L.show = !(out && t.lv < stage);
  });
}

/* ---------- drone spotlight ---------- */
const spot = new T.SpotLight(0xffffff, 0, 80, .3, .55, 1.2);
scene.add(spot, spot.target);
const beam = new T.Mesh(new T.ConeGeometry(1, 1, 32, 1, true).translate(0, -.5, 0), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .07, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide, fog: false }));
beam.visible = false; fx.add(beam);
const aimD = new T.Vector3(), aimU = new T.Vector3(0, -1, 0);
function aimSpot(from, to) {
  spot.position.copy(from); spot.target.position.copy(to);
  aimD.copy(to).sub(from); const len = aimD.length();
  beam.position.copy(from); beam.quaternion.setFromUnitVectors(aimU, aimD.normalize()); beam.scale.set(len * .3, len, len * .3);
}

/* ---------- movers ---------- */
function Graph(nodes, edges) { this.N = nodes.map(([x, z]) => new T.Vector3(x, 0, z)); this.A = this.N.map(() => []); edges.forEach(([a, b]) => { this.A[a].push(b); this.A[b].push(a); }); this.seen = new Float32Array(this.N.length).fill(-50); }
function Mover(graph, choose, speed, a, b, yf) { this.g = graph; this.choose = choose; this.speed = speed; this.yf = yf || (() => 0); this.reset(a, b); }
Mover.prototype.reset = function (a, b) { this.prev = -1; this.cur = a; this.next = b; this.s = 0; this.pos = this.g.N[a].clone(); const B = this.g.N[b]; this.yaw = Math.atan2(-(B.z - this.pos.z), B.x - this.pos.x); };
Mover.prototype.step = function (dt) {
  const N = this.g.N; let a = N[this.cur], b = N[this.next], len = a.distanceTo(b), guard = 0;
  this.s += this.speed * dt;
  while (this.s >= len && guard++ < 6) { this.s -= len; this.prev = this.cur; this.cur = this.next; this.g.seen[this.cur] = simT; this.next = this.choose(this); a = N[this.cur]; b = N[this.next]; len = a.distanceTo(b); }
  this.pos.lerpVectors(a, b, Math.min(1, this.s / len)); this.pos.y = this.yf(this.pos.x, this.pos.z);
  this.yaw = angLerp(this.yaw, Math.atan2(-(b.z - a.z), b.x - a.x), 1 - Math.exp(-dt * 5));
};
function chooseRandom(m) {
  const A = m.g.A[m.cur], seen = m.g.seen;
  let list = A.filter(n => n !== m.prev && !m.g.no?.includes(n)); if (!list.length) list = A;
  let tot = 0; const w = list.map(n => { const v = Math.pow(simT - seen[n] + 4, 1.7) * (.35 + Math.random()); tot += v; return v; });
  let r = Math.random() * tot; for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
  return list[list.length - 1];
}
const loopChooser = route => { let i = 1; const f = m => { const j = route.indexOf(m.cur, i); i = ((j < 0 ? 0 : j) + 1) % route.length; return route[i]; }; f.reset = () => { i = 1; }; return f; };

/* ---------- camera ---------- */
const tw = { on: false, t: 0, dur: 1, p0: new T.Vector3(), t0: new T.Vector3(), p1: new T.Vector3(), t1: new T.Vector3() };
function fly(p, t, dur = 2) {
  tw.p1.set(...p); tw.t1.set(...t);
  const k = W / H < .9 ? 1.45 : 1;
  tw.p1.sub(tw.t1).multiplyScalar(k).add(tw.t1);
  tw.p0.copy(cam.position); tw.t0.copy(controls.target);
  tw.t = 0; tw.dur = reduceMotion ? .01 : dur; tw.on = true; controls.enabled = false;
}
function tweenStep(dt) {
  if (!tw.on) return;
  tw.t += dt; const k = ease(clamp(tw.t / tw.dur, 0, 1));
  cam.position.lerpVectors(tw.p0, tw.p1, k);
  const arc = Math.sin(k * Math.PI) * Math.min(30, tw.p0.distanceTo(tw.p1) * .12); cam.position.y += arc;
  controls.target.lerpVectors(tw.t0, tw.t1, k); cam.lookAt(controls.target);
  if (k >= 1) { tw.on = false; controls.enabled = active === cam; }
}

/* ---------- rain ---------- */
const RAIN_N = 9000, rainU = { uT: { value: 0 }, uCam: { value: new T.Vector3() }, uBox: { value: new T.Vector3(110, 46, 110) }, uOp: { value: .3 } };
const rainLines = (() => {
  const pos = new Float32Array(RAIN_N * 6), e = new Float32Array(RAIN_N * 2);
  for (let i = 0; i < RAIN_N; i++) { const x = Math.random() * 110, y = Math.random() * 46, z = Math.random() * 110; pos.set([x, y, z, x, y, z], i * 6); e[i * 2 + 1] = 1; }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('e', new T.BufferAttribute(e, 1));
  const m = new T.ShaderMaterial({ uniforms: rainU, transparent: true, depthWrite: false,
    vertexShader: `attribute float e;
uniform float uT;
uniform vec3 uCam, uBox;
varying float vA;
void main(){
  vec3 b = uCam - uBox * .5;
  vec3 w = vec3(b.x + mod(position.x + uT * 1.6 - b.x, uBox.x), b.y + mod(position.y - uT * 11. - b.y, uBox.y), b.z + mod(position.z - b.z, uBox.z));
  w += e * vec3(-.1, .7, 0.);
  vec4 mv = viewMatrix * vec4(w, 1.);
  vA = clamp(1. - length(mv.xyz) / 52., 0., 1.);
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: 'uniform float uOp; varying float vA; void main(){ gl_FragColor = vec4(.78, .84, .88, uOp * vA); }' });
  const l = new T.LineSegments(g, m); l.frustumCulled = false; l.visible = false; scene.add(l); return l;
})();
/* ---------- path follower ---------- */
function PathF(pts, speed) { this.pts = pts.map(([x, z]) => new T.Vector3(x, 0, z)); this.speed = speed; this.i = 0; this.s = 0; this.pos = this.pts[0].clone(); this.yaw = 0; this.done = false; }
PathF.prototype.step = function (dt) {
  if (this.done) return;
  let a = this.pts[this.i], b = this.pts[this.i + 1], len = a.distanceTo(b);
  this.s += this.speed * dt;
  while (this.s >= len) { this.s -= len; this.i++; if (this.i >= this.pts.length - 1) { this.done = true; this.pos.copy(this.pts[this.pts.length - 1]); return; } a = this.pts[this.i]; b = this.pts[this.i + 1]; len = a.distanceTo(b); }
  this.pos.lerpVectors(a, b, this.s / len); this.yaw = angLerp(this.yaw, Math.atan2(-(b.z - a.z), b.x - a.x), .2);
};
/* ---------- robots & actors ---------- */
const coneMat = new T.ShaderMaterial({
  uniforms: { uO: { value: 0 }, uC: { value: new T.Color(0xe6eeff) } }, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false,
  vertexShader: 'varying float vT; varying vec3 vN, vV; void main(){ vT = clamp(position.x / 8., 0., 1.); vec4 mv = modelViewMatrix * vec4(position, 1.); vV = normalize(-mv.xyz); vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * mv; }',
  fragmentShader: 'uniform float uO; uniform vec3 uC; varying float vT; varying vec3 vN, vV; void main(){ float f = pow(abs(dot(normalize(vN), normalize(vV))), 2.); float a = uO * (1. - vT) * (1. - vT) * f * smoothstep(0., .08, vT); gl_FragColor = vec4(uC, a); }'
});
const coneGeo = new T.ConeGeometry(2.4, 8, 32, 1, true).translate(0, -4, 0).rotateZ(Math.PI / 2);
/* wheeled patrol rover and a quadcopter, generic yellow-and-black styling */
const ACCENT_Y = 0xf2c23a;
const cleatGeo = new T.BoxGeometry(.075, .035, .2);
function trackPath(L = .96, r = .2) {
  const per = 2 * L + 2 * Math.PI * r;
  return u => {
    let d = ((u % per) + per) % per;
    if (d < L) return [L / 2 - d, -r, 0];
    d -= L; if (d < Math.PI * r) { const a = d / r; return [-L / 2 - Math.sin(a) * r, -Math.cos(a) * r, a]; }
    d -= Math.PI * r; if (d < L) return [-L / 2 + d, r, Math.PI];
    d -= L; const a = d / r; return [L / 2 + Math.sin(a) * r, Math.cos(a) * r, Math.PI + a];
  };
}
function makeRover() {
  /* four-wheel skid-steer rover; black chassis, yellow nose shell, depth camera in the nose, status puck on top */
  const g = new T.Group(), P = { parent: g };
  g.rotation.order = 'YXZ';
  const blk = mat('u1Blk', { color: 0x16181a, metalness: .25, roughness: .6, map: grimeT() }), rub = mat('ugvRub', { color: 0x101112, roughness: .95 });
  const yel = mat('accY', { color: 0xf0b43a, roughness: .55, metalness: .05 });
  put(rbox(.8, .2, .44, .03), blk, 0, .25, 0, .36, P);
  put(rbox(.6, .05, .46, .02), blk, -.06, .375, 0, .38, P);
  put(rbox(.32, .2, .5, .05), yel, .27, .29, 0, .42, P);
  const lid = put(rbox(.24, .06, .5, .03), yel, .23, .39, 0, .42, P); lid.rotation.z = -.12;
  for (const z of [-.25, .25]) put(rbox(.22, .09, .1, .03), yel, .3, .37, z, .42, P);
  put(rbox(.035, .055, .26, .012), mat('u1Cam', { color: 0x0b0c0d, metalness: .6, roughness: .15 }), .435, .25, 0, .5, P);
  for (const z of [-.08, 0, .08]) put(new T.CylinderGeometry(.014, .014, .01, 14).rotateZ(Math.PI / 2), glow(0x6fb8ff, .9), .455, .25, z, .5, { parent: g, cast: false });
  const lugs = []; for (let i = 0; i < 14; i++) lugs.push(new T.BoxGeometry(.045, .03, .11).translate(0, .14, 0).rotateZ(i / 14 * Math.PI * 2).toNonIndexed());
  const tyre = X.mergeGeometries([new T.CylinderGeometry(.13, .13, .11, 28).rotateX(Math.PI / 2).toNonIndexed(), ...lugs]); tyre.deleteAttribute('uv');
  const wheels = [];
  for (const x of [-.26, .26]) for (const z of [-.29, .29]) {
    const w = new T.Group(); w.position.set(x, .145, z); g.add(w);
    put(tyre, rub, 0, 0, 0, .35, { parent: w });
    put(new T.CylinderGeometry(.07, .07, .115, 18).rotateX(Math.PI / 2), mat('ugvHub', { color: 0x2b2f33, metalness: .6, roughness: .4 }), 0, 0, 0, .35, { parent: w });
    put(new T.BoxGeometry(.1, .016, .118), STEEL(), 0, 0, 0, .35, { parent: w });
    wheels.push(w);
  }
  for (const z of [-.17, .17]) put(new T.BoxGeometry(.012, .025, .06), glow(0xeaf6ff, 3), .44, .31, z, .5, { parent: g, cast: false });
  /* the status puck on top doubles as the LiDAR origin in this simulation */
  const lidar = put(new T.CylinderGeometry(.045, .05, .035, 28), mat('lid', { color: 0x0c0e10, metalness: .3, roughness: .2 }), -.02, .415, 0, .5, P);
  put(new T.TorusGeometry(.047, .006, 8, 40).rotateX(Math.PI / 2), glow(ACCENT_Y, 1.6), -.02, .425, 0, .5, { parent: g, cast: false });
  put(new T.CylinderGeometry(.005, .008, .3, 6), STEEL(), -.3, .53, .16, .2, P);
  for (const z of [-.2, .2]) put(new T.SphereGeometry(.016, 10, 8), glow(ACCENT_Y, 2.2), -.405, .3, z, .45, { parent: g, cast: false });
  const gim = new T.Group(); gim.position.set(.44, .25, 0); g.add(gim);
  const halo = new T.Mesh(new T.RingGeometry(1.05, 1.12, 72).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(ACCENT_Y).multiplyScalar(1.1), transparent: true, opacity: .5, depthWrite: false, fog: false }));
  halo.position.y = .04; halo.userData.keep = true; g.add(halo);
  const head = new T.SpotLight(0xe8f0ff, 0, 48, .52, .6, 1.4); head.position.set(.46, .31, 0); head.target.position.set(7, -.55, 0); g.add(head, head.target);
  const cone = new T.Mesh(coneGeo, coneMat); cone.position.set(.46, .31, 0); cone.rotation.z = -.05; cone.userData.keep = true; cone.renderOrder = 2; g.add(cone);
  g.scale.setScalar(1.6); robots.add(g);
  return { g, wheels, lidar, halo, head, cone, gim, setCleats() {}, trackOff: 0, last: new T.Vector3(), vel: new T.Vector3(), spd: 0 };
}
/* quadcopter: carbon X frame, blue motor mounts, yellow and red prop guards, yellow brain box, skids */
function makeUAV(scale) {
  const g = new T.Group(), P = { parent: g }, blades = [];
  g.rotation.order = 'YXZ';
  const carbon = mat('carbon', { color: 0x16181a, metalness: .3, roughness: .35 }), blue = mat('motorMount', { color: 0x2f6fd6, metalness: .6, roughness: .35 });
  put(rbox(.42, .05, .3, .02), carbon, 0, 0, 0, .5, P);
  put(rbox(.3, .14, .24, .03), mat('accY'), -.02, .1, 0, .55, P);
  put(rbox(.2, .06, .16, .02), mat('stack', { color: 0x23272b, metalness: .4, roughness: .4 }), 0, -.05, 0, .6, P);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2, x = Math.cos(a) * .52, z = Math.sin(a) * .52, front = x > 0;
    put(new T.BoxGeometry(.56, .025, .04), carbon, x / 2, 0, z / 2, .45, P).rotation.y = -a;
    put(new T.CylinderGeometry(.05, .055, .04, 14), blue, x, .015, z, .6, P);
    put(new T.CylinderGeometry(.04, .045, .07, 14), mat('mot', { color: 0x101214, metalness: .6, roughness: .3 }), x, .065, z, .75, P);
    put(new T.TorusGeometry(.27, .016, 6, 40).rotateX(Math.PI / 2), mat(front ? 'accY' : 'guardR', { color: 0xe0523e, roughness: .55 }), x, .11, z, .3, P);
    put(new T.CircleGeometry(.25, 32).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0x9aa7ad, transparent: true, opacity: .1, depthWrite: false, side: T.DoubleSide }), x, .11, z, .3, { parent: g, cast: false });
    for (const r of [0, Math.PI / 2]) { const b = put(new T.BoxGeometry(.48, .006, .035), mat('blade', { color: 0x15181a, roughness: .5 }), x, .112, z, .3, { parent: g, cast: false }); b.rotation.y = r; blades.push(b); }
  }
  for (const z of [-.14, .14]) {
    for (const x of [-.1, .1]) put(new T.CylinderGeometry(.008, .008, .26, 6), carbon, x, -.14, z * 1.1, .3, P).rotation.x = z > 0 ? -.35 : .35;
    put(new T.CylinderGeometry(.014, .014, .5, 8).rotateZ(Math.PI / 2), mat('skid', { color: 0x0e0f10, roughness: .7 }), 0, -.27, z * 1.45, .3, P);
  }
  put(new T.SphereGeometry(.05, 14, 10), mat('gim', { color: 0x101214, metalness: .5, roughness: .25 }), .2, -.08, 0, .5, P);
  put(new T.SphereGeometry(.02, 8, 6), glow(0x33ff88, 4), 0, .04, .16, .6, { parent: g, cast: false });
  put(new T.SphereGeometry(.025, 8, 6), glow(0xff3322, 4), .26, .02, .26, .6, { parent: g, cast: false });
  put(new T.SphereGeometry(.025, 8, 6), glow(0x33ff88, 4), .26, .02, -.26, .6, { parent: g, cast: false });
  g.scale.setScalar(scale); robots.add(g);
  return { g, blades, flying: false, last: new T.Vector3(), vel: new T.Vector3(), spd: 0 };
}
function makeDrone(scale, hostile) {
  const g = new T.Group(), P = { parent: g }, blades = [];
  g.rotation.order = 'YXZ';
  put(rbox(.56, .16, .56, .07), mat(hostile ? 'drH' : 'drBody', { color: hostile ? 0x15171a : 0x323c41, metalness: .55, roughness: .35 }), 0, 0, 0, .55, P);
  put(rbox(.36, .08, .36, .04), mat(hostile ? 'drH2' : 'drTop', { color: hostile ? 0x22252a : 0x55606a, metalness: .4, roughness: .4 }), 0, .1, 0, .5, P);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + i * Math.PI / 2, x = Math.cos(a) * .56, z = Math.sin(a) * .56;
    put(new T.BoxGeometry(.64, .045, .06), mat('arm', { color: 0x1f2427, metalness: .4, roughness: .45 }), x / 2, .02, z / 2, .45, P).rotation.y = -a;
    put(new T.CylinderGeometry(.055, .06, .1, 14), mat('mot', { color: 0x101214, metalness: .6, roughness: .3 }), x, .07, z, .7, P);
    put(new T.CircleGeometry(.28, 32).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0x9aa7ad, transparent: true, opacity: .12, depthWrite: false, side: T.DoubleSide }), x, .13, z, .3, { parent: g, cast: false });
    for (const r of [0, Math.PI / 2]) { const b = put(new T.BoxGeometry(.56, .008, .04), mat('blade', { color: 0x15181a, roughness: .5 }), x, .135, z, .3, { parent: g, cast: false }); b.rotation.y = r; blades.push(b); }
  }
  for (const z of [-.18, .18]) put(new T.BoxGeometry(.5, .02, .02), STEEL(), 0, -.2, z, .3, P);
  put(new T.SphereGeometry(.08, 16, 12), mat('gim', { color: 0x101214, metalness: .5, roughness: .25 }), .14, -.13, 0, .5, P);
  put(new T.SphereGeometry(.035, 8, 6), glow(0xff3322, 4), .32, 0, .32, .6, { parent: g, cast: false });
  put(new T.SphereGeometry(.035, 8, 6), glow(hostile ? 0xff3322 : 0x33ff88, 4), .32, 0, -.32, .6, { parent: g, cast: false });
  g.scale.setScalar(scale); (hostile ? actors : robots).add(g);
  return { g, blades, flying: false, last: new T.Vector3(), vel: new T.Vector3(), spd: 0 };
}
function makePerson(jacket = 0x353b42) {
  const g = new T.Group(), P = { parent: g };
  const cloth = mat('cloth', { color: 0x2a2f36, roughness: .9 }), jk = mat('jk' + jacket, { color: jacket, roughness: .85 });
  const limb = (r, l, m, x, y, t) => { const p = new T.Group(); p.position.set(x, y, 0); g.add(p); put(new T.CapsuleGeometry(r, l, 6, 12).translate(0, -l / 2 - r * .5, 0), m, 0, 0, 0, t, { parent: p }); return p; };
  const legL = limb(.085, .68, cloth, -.11, .9, .9), legR = limb(.085, .68, cloth, .11, .9, .9);
  put(new T.CapsuleGeometry(.2, .42, 8, 16), jk, 0, 1.25, 0, .93, P).scale.set(1, 1, .65);
  const armL = limb(.065, .5, jk, -.29, 1.5, .9), armR = limb(.065, .5, jk, .29, 1.5, .9);
  put(new T.SphereGeometry(.12, 20, 14), mat('skin', { color: 0x8a6a58, roughness: .7 }), 0, 1.74, 0, .99, P);
  g.visible = false; g.userData.person = true; actors.add(g);
  return { g, legL, legR, armL, armR };
}
function walk(p, t, amp) { const s = Math.sin(t * 6.5) * amp; p.legL.rotation.x = s; p.legR.rotation.x = -s; p.armL.rotation.x = -s * .8; p.armR.rotation.x = s * .8; }
function car(color, t = .2, parent) {
  const g = new T.Group(), P = { parent: g }; g.userData.cls = 5; g.userData.kind = 'car';
  put(rbox(1.82, .62, 4.4, .22, 4), new T.MeshStandardMaterial({ color, metalness: .6, roughness: .28 }), 0, .58, 0, t, P);
  put(rbox(1.6, .56, 2.3, .2, 4), new T.MeshStandardMaterial({ color: 0x0c1215, metalness: .85, roughness: .08 }), 0, 1.14, .2, t * .8, P);
  for (const x of [-.86, .86]) for (const z of [-1.38, 1.38]) put(new T.CylinderGeometry(.34, .34, .24, 20).rotateZ(Math.PI / 2), TYRE(), x, .34, z, t, P);
  (parent || G).add(g); return g;
}
function van(color, t = .3, parent) {
  const g = new T.Group(), P = { parent: g }; g.userData.cls = 5; g.userData.kind = 'van';
  put(rbox(2, 2.1, 5.2, .22, 4), new T.MeshStandardMaterial({ color, metalness: .45, roughness: .35 }), 0, 1.35, 0, t, P);
  put(new T.PlaneGeometry(1.7, .8).rotateY(Math.PI), GLASS(), 0, 1.9, -2.61, t, { parent: g, cast: false });
  for (const x of [-.95, .95]) for (const z of [-1.7, 1.7]) put(new T.CylinderGeometry(.38, .38, .26, 20).rotateZ(Math.PI / 2), TYRE(), x, .38, z, t, P);
  (parent || G).add(g); return g;
}
function fade(o, v) {
  o.visible = v > .02;
  o.traverse(m => {
    if (!m.isMesh) return;
    if (!m.userData.fadeMat) { m.material = (m.userData.orig ? m.userData.orig : m.material).clone(); m.userData.fadeMat = true; if (m.userData.orig) { m.userData.orig = m.material; } }
    const mm = m.userData.orig || m.material; mm.transparent = v < .99; mm.opacity = v; mm.depthWrite = v > .5;
  });
}
const R1 = makeRover(), R2 = makeRover(), R3 = makeRover(); R2.g.visible = false; R3.g.visible = false;
const D1 = makeUAV(1.9), HOST = makeDrone(1.15, true); HOST.g.visible = false;
const PER = makePerson(), TECH = makePerson(0xc9c43a);
/* a G1-class humanoid, facing +x like the other robots */
function makeHumanoid() {
  const g = new T.Group(), P = { parent: g }, sh = mat('humShell', { color: 0xd6d9dc, metalness: .25, roughness: .38 }), dk = mat('humDark', { color: 0x16181b, metalness: .45, roughness: .42 });
  const joint = (par, x, y, z) => { const j = new T.Group(); j.position.set(x, y, z); par.add(j); return j; };
  const leg = sd => { const hip = joint(g, 0, .72, sd * .1); put(new T.CapsuleGeometry(.058, .24, 4, 12).translate(0, -.17, 0), sh, 0, 0, 0, .7, { parent: hip }); const knee = joint(hip, 0, -.36, 0); put(new T.SphereGeometry(.052, 12, 8), dk, 0, 0, 0, .7, { parent: knee }); put(new T.CapsuleGeometry(.046, .25, 4, 12).translate(0, -.17, 0), sh, 0, 0, 0, .7, { parent: knee }); put(rbox(.21, .05, .095, .02), dk, .04, -.355, 0, .6, { parent: knee }); return { hip, knee }; };
  const L = leg(1), Rl = leg(-1);
  put(rbox(.15, .13, .27, .04), dk, 0, .77, 0, .8, P);
  put(rbox(.19, .34, .31, .07), dk, 0, 1.0, 0, .85, P);
  put(rbox(.06, .2, .22, .04), sh, .1, 1.05, 0, .8, P);
  put(new T.CylinderGeometry(.035, .04, .06, 12), dk, 0, 1.2, 0, .8, P);
  put(new T.SphereGeometry(.088, 22, 16).scale(.95, 1.12, 1), dk, 0, 1.3, 0, .9, P);
  put(new T.BoxGeometry(.01, .035, .11), glow(0x9fd8ff, 1.6), .084, 1.31, 0, .6, { parent: g, cast: false });
  const arm = sd => { const s0 = joint(g, 0, 1.13, sd * .2); put(new T.SphereGeometry(.052, 12, 8), sh, 0, 0, 0, .7, { parent: s0 }); put(new T.CapsuleGeometry(.04, .19, 4, 10).translate(0, -.14, 0), sh, 0, 0, 0, .7, { parent: s0 }); const el = joint(s0, 0, -.28, 0); put(new T.CapsuleGeometry(.035, .19, 4, 10).translate(0, -.13, 0), dk, 0, 0, 0, .7, { parent: el }); return { s0, el }; };
  const AL = arm(1), AR = arm(-1);
  g.visible = false; robots.add(g);
  return { g, L, R: Rl, AL, AR };
}
function humPose(h, t, amp, wave = 0) {
  const s = Math.sin(t * 5.6) * amp;
  h.L.hip.rotation.z = s; h.R.hip.rotation.z = -s;
  h.L.knee.rotation.z = -Math.max(0, Math.sin(t * 5.6 + 1.3)) * amp * 1.4; h.R.knee.rotation.z = -Math.max(0, Math.sin(t * 5.6 + 1.3 + Math.PI)) * amp * 1.4;
  h.AL.s0.rotation.z = -s * .8; h.AR.s0.rotation.z = lerp(s * .8, 2.7, wave); h.AR.el.rotation.z = lerp(.15, .6 + Math.sin(t * 7) * .25 * wave, wave); h.AL.el.rotation.z = .15;
}
const HUM = makeHumanoid();
function placeRover(r, x, z, yaw, y = 0) { r.g.position.set(x, y, z); r.g.rotation.y = yaw; }

/* ---------- sensors ---------- */
let sensor = 'camera';
const STOPS = [0x04040c, 0x24105a, 0x8a1c7c, 0xd9461f, 0xf7a92a, 0xfff6d8].map(c => new T.Color(c));
const ironC = t => { t = clamp(t, 0, 1); const st = [0, .22, .45, .65, .82, 1]; for (let i = 1; i < 6; i++) if (t <= st[i]) return STOPS[i - 1].clone().lerp(STOPS[i], (t - st[i - 1]) / (st[i] - st[i - 1])); return STOPS[5].clone(); };
const thU = { uFog: { value: .004 }, uBg: { value: ironC(.04) }, uStops: { value: STOPS }, uDay: { value: 0 }, uSun: { value: new T.Vector3(0, 1, 0) } };
const thermVS = `varying vec3 vW;
varying vec3 vN;
varying vec2 vUv;
void main(){
  vec4 p = vec4(position, 1.);
  vec3 n = normal;
#ifdef USE_INSTANCING
  p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
#endif
  vec4 w = modelMatrix * p; vW = w.xyz; vN = normalize(mat3(modelMatrix) * n); vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const thermFS = `uniform float uT, uFog, uDay;
uniform vec3 uSun;
uniform vec3 uBg;
uniform vec3 uStops[6];
uniform sampler2D uAlpha;
varying vec3 vW;
varying vec3 vN;
varying vec2 vUv;
vec3 iron(float t){
  t = clamp(t, 0., 1.);
  if (t < .22) return mix(uStops[0], uStops[1], t / .22);
  if (t < .45) return mix(uStops[1], uStops[2], (t - .22) / .23);
  if (t < .65) return mix(uStops[2], uStops[3], (t - .45) / .2);
  if (t < .82) return mix(uStops[3], uStops[4], (t - .65) / .17);
  return mix(uStops[4], uStops[5], (t - .82) / .18);
}
float hs(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float h2t(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnt(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2t(i), h2t(i + vec2(1, 0)), f.x), mix(h2t(i + vec2(0, 1)), h2t(i + vec2(1, 1)), f.x), f.y); }
void main(){
#ifdef THIN
  if (texture2D(uAlpha, vUv).g < .5) discard;
#endif
#ifdef CARD
  if (texture2D(uAlpha, vUv).a < .42) discard;
#endif
  vec3 Vd = normalize(cameraPosition - vW);
  float fr = abs(dot(normalize(vN), Vd));
  vec3 n = normalize(vN);
  float passive = 1. - smoothstep(.35, .7, uT);                 /* people, engines and fire keep their own heat */
  float solar = uDay * .075 * max(dot(n, normalize(uSun)), 0.);  /* sun-loaded faces run warmer by day */
  float sky = (1. - uDay) * .05 * max(n.y, 0.);                 /* faces open to the night sky radiate and cool */
  float mn = (vnt(vW.xz * .35 + vW.y * .2) - .5) * .035 + (vnt(vW.xz * 2.3 + vW.y) - .5) * .012;
  float t = uT - .07 * (1. - fr) + (solar - sky + mn + uDay * .07) * passive;
  vec3 c = iron(t);
  float d = length(cameraPosition - vW);
  gl_FragColor = vec4(mix(c, uBg, 1. - exp(-uFog * uFog * d * d)), 1.);
}`;
const thermCache = {};
function thermMat(t, thin, card) {
  const k = Math.round(clamp(t, 0, 1) * 30) + (thin ? 100 : 0) + (card ? 200 : 0);
  return thermCache[k] || (thermCache[k] = new T.ShaderMaterial({ uniforms: { uT: { value: (k % 100) / 30 }, uFog: thU.uFog, uBg: thU.uBg, uStops: thU.uStops, uDay: thU.uDay, uSun: thU.uSun, uAlpha: { value: thin ? linkTex() : card || null } }, defines: thin ? { THIN: '' } : card ? { CARD: '' } : {}, vertexShader: thermVS, fragmentShader: thermFS, side: thin || card ? T.DoubleSide : T.FrontSide }));
}
const thermLine = new T.LineBasicMaterial({ color: ironC(.1) });
function swapThermal(root, on) {
  root.traverse(o => {
    if (o.userData.keep) return;
    if (o.isMesh) {
      if (on) { if (!o.userData.orig) { o.userData.orig = o.material; o.material = thermMat(o.userData.t ?? .14, o.userData.thin, o.userData.alphaTex); } }
      else if (o.userData.orig) { o.material = o.userData.orig; o.userData.orig = null; }
    } else if (o.isLine) {
      if (on) { if (!o.userData.orig) { o.userData.orig = o.material; o.material = thermLine; } } else if (o.userData.orig) { o.material = o.userData.orig; o.userData.orig = null; }
    }
  });
}
const SCN = {};
const thermRoots = () => [...Object.values(SCN).filter(s => s.group).map(s => s.group), robots, actors];

/* ---------- semantic classes: one table for ground truth, LiDAR physics and labels ---------- */
/* refl: diffuse reflectivity at 905 nm (0..1), used for LiDAR intensity; ids are stable across releases */
const CLASSES = [
  { id: 0, name: 'sky_or_none', rgb: [0, 0, 0], refl: 0 }, { id: 1, name: 'ground', rgb: [128, 64, 128], refl: .22 },
  { id: 2, name: 'building', rgb: [70, 70, 70], refl: .35 }, { id: 3, name: 'fence', rgb: [190, 153, 153], refl: .55 },
  { id: 4, name: 'vegetation', rgb: [107, 142, 35], refl: .3 }, { id: 5, name: 'vehicle', rgb: [0, 0, 142], refl: .6 },
  { id: 6, name: 'person', rgb: [220, 20, 60], refl: .18 }, { id: 7, name: 'robot', rgb: [255, 176, 0], refl: .55 },
  { id: 8, name: 'water', rgb: [45, 120, 180], refl: .03 }, { id: 9, name: 'glass', rgb: [150, 220, 255], refl: .06 },
  { id: 10, name: 'metal_structure', rgb: [153, 153, 153], refl: .7 }, { id: 11, name: 'equipment', rgb: [250, 170, 30], refl: .5 },
  { id: 12, name: 'clutter', rgb: [152, 251, 152], refl: .4 }, { id: 13, name: 'animal', rgb: [119, 11, 32], refl: .16 },
  { id: 14, name: 'anomaly', rgb: [255, 0, 255], refl: .3 }, { id: 15, name: 'sensor_noise', rgb: [255, 255, 255], refl: 0 }];
const THINGS = new Set([5, 6, 7, 12, 13, 14]);
const KEYCLS = [[/^(asph|conc|gravel|dirt|floor|labFloor|mark|markY|quay|grass|pad|hill|crops|slab|ground|rock|decal)/, 1], [/^(roof|bldg|hwall|hangar|hdoor|supW|sup|wood|ac$|wall)/, 2], [/^(link|fence)/, 3], [/^(pine|shrub|tree|leaf)/, 4],
  [/^glass/, 9], [/^(sea|water)/, 8], [/^(steel|crane|crh|cont|trl|stack|tankW|tank|ribT|rib|radar|solar|lid)/, 10], [/^(tfTank|tfFin|porc|charger|case|base|ob|spr|fun|halo)/, 11],
  [/^(cab2|cab|tyre|fender|hullB|hullR|skid)/, 5], [/^bag/, 14], [/^(skin|cloth)/, 6], [/^(accY|ugvRub|ugvHub|u1Cam|u1Blk|humShell|humDark|motorMount|mot|carbon|arm|gim|blade|jk)/, 7]];
let matKeyMap = null, matKeyN = 0;
function matKeys() { const n = Object.keys(MAT).length; if (!matKeyMap || n !== matKeyN) { matKeyMap = new Map(Object.entries(MAT).map(([k, m]) => [m, k])); matKeyN = n; } return matKeyMap; }
function clsOf(o) {
  for (let p = o; p; p = p.parent) { if (p.userData.cls !== undefined) return p.userData.cls; if (p === robots) return 7; if (p === actors) return 6; }
  let m = o.userData.orig || o.userData.gtOrig || o.material; if (Array.isArray(m)) m = m[0];
  const k = m && matKeys().get(m);
  if (k) for (const [re, c] of KEYCLS) if (re.test(k)) return c;
  if (m && m.alphaTest > 0 && (m.map || m.alphaMap)) return m.alphaMap ? 3 : 4;
  if (m && m.isMeshBasicMaterial) return 11;
  return 2;
}

/* ---------- LiDAR: 32 channels x 900 steps, BVH ray casts, per-class material physics ---------- */
const LN = 32 * 900;
const lidPos = new Float32Array(LN * 3), lidCol = new Float32Array(LN * 3), lidCls = new Uint8Array(LN), lidInt = new Float32Array(LN);
for (let i = 1; i < lidPos.length; i += 3) lidPos[i] = -9999;
const lidGeo = new T.BufferGeometry();
lidGeo.setAttribute('position', new T.BufferAttribute(lidPos, 3)); lidGeo.setAttribute('color', new T.BufferAttribute(lidCol, 3));
const lidarPts = new T.Points(lidGeo, new T.PointsMaterial({ size: 1.9, sizeAttenuation: false, vertexColors: true, fog: false }));
lidarPts.frustumCulled = false; lidarPts.visible = false; scene.add(lidarPts);
let lidIdx = 0;
const rc = new T.Raycaster(); rc.firstHitOnly = true;
/* noise model, set by the seeded randomiser (m-train) */
const LIDM = { sigma: .02, sigmaK: .0012, extraDrop: 0, glassPass: .75, waterCos: .9, wetK: .55, minI: .004, range: 95 };
const gauss = () => { let u = 0; while (!u) u = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185 * Math.random()); };
function lidarPrep(sc) {
  if (sc.bvh) return;
  const solid = [], thin = [];
  sc.group.updateMatrixWorld(true);
  const strip = (g, m, c) => { let ng = new T.BufferGeometry(); ng.setAttribute('position', g.attributes.position.clone()); if (g.index) { ng.setIndex(g.index.clone()); ng = ng.toNonIndexed(); } ng.applyMatrix4(m); ng.setAttribute('cls', new T.BufferAttribute(new Float32Array(ng.attributes.position.count).fill(c), 1)); return ng; };
  sc.group.traverse(o => {
    if (!o.isMesh || o.userData.nolidar || o.userData.keep || o.userData.dr) return;
    let p = o; while (p && p !== sc.group) { if (!p.visible) return; p = p.parent; }
    /* foliage cards are left to the dark crown core under them: a third of the triangles, most of the build time */
    const om = o.userData.orig || o.material; if (om && om.alphaTest > 0 && om.map && !om.alphaMap && o.isInstancedMesh) return;
    const list = o.userData.thin ? thin : solid, c = clsOf(o);
    if (o.isInstancedMesh) { for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, tmpM); tmpM.premultiply(o.matrixWorld); list.push(strip(o.geometry, tmpM, c)); } }
    else list.push(strip(o.userData.lidarGeo || o.geometry, o.matrixWorld, c));
  });
  const mk = arr => { if (!arr.length) return null; const g = X.mergeGeometries(arr); g.computeBoundsTree(); return new T.Mesh(g); };
  sc.bvh = mk(solid); sc.bvhThin = mk(thin);
}
function lidarReset() { for (let i = 1; i < lidPos.length; i += 3) lidPos[i] = -9999; lidIdx = 0; lidGeo.attributes.position.needsUpdate = true; }
const lidO = new T.Vector3(), lidD = new T.Vector3(), lidN = new T.Vector3();
const LHIT = { d: 0, cls: 0, i: 0 };
/* moving or planted things are cast against separately, each behind a bounding-sphere test */
const lidDyn = () => { const out = [], add = o => { if (!o.visible || (o.userData.dr && (!cur || o.parent !== cur.sc.group))) return; const b = new T.Box3().setFromObject(o); if (!b.isEmpty()) out.push({ o, s: b.getBoundingSphere(new T.Sphere()) }); }; actors.children.forEach(add); if (typeof DR !== 'undefined') DR.dyn.forEach(add); return out; };
/* one beam: nearest surface, then what that material does to a 905 nm pulse */
function lidarRay(o, d, range, smoke, rainy, dyn, sc) {
  rc.set(o, d); rc.far = range;
  let best = Infinity, cls = 0, nrm = null;
  const h = sc.bvh ? rc.intersectObject(sc.bvh, false)[0] : null; if (h) { best = h.distance; cls = sc.bvh.geometry.attributes.cls.getX(h.face.a); nrm = h.face.normal; }
  if (sc.bvhThin) { const h2 = rc.intersectObject(sc.bvhThin, false)[0]; if (h2 && h2.distance < best && Math.random() < .3) { best = h2.distance; cls = sc.bvhThin.geometry.attributes.cls.getX(h2.face.a); nrm = h2.face.normal; } }
  if (dyn.length) { rc.far = Math.min(range, best); let h3 = null; for (const e of dyn) { if (!rc.ray.intersectsSphere(e.s)) continue; const hh = rc.intersectObject(e.o, true)[0]; if (hh && hh.distance < rc.far && (!h3 || hh.distance < h3.distance)) h3 = hh; } if (h3) { best = h3.distance; cls = clsOf(h3.object); nrm = h3.face ? lidN.copy(h3.face.normal).transformDirection(h3.object.matrixWorld) : null; } }
  if (rainy && Math.random() < .012) { LHIT.d = 2 + Math.random() * 9; LHIT.cls = 15; LHIT.i = .01; return true; }   /* raindrop return */
  if (best >= range) return false;
  const cosI = nrm ? Math.abs(nrm.dot(d)) : .7;
  if (cls === 9 && Math.random() < LIDM.glassPass) return false;          /* glass: the pulse goes through */
  if (cls === 8 && cosI < LIDM.waterCos) return false;                     /* water: mirror, returns only near normal */
  const refl = (CLASSES[cls] ? CLASSES[cls].refl : .3) * (rainy && cls === 1 ? LIDM.wetK : 1);
  const inten = refl * (.25 + .75 * cosI) / (1 + (best / 60) ** 2);
  if (inten < LIDM.minI || Math.random() < smoke * .5 + (rainy ? .1 : 0) + LIDM.extraDrop) return false;
  LHIT.d = Math.max(.2, best + gauss() * (LIDM.sigma + best * LIDM.sigmaK)); LHIT.cls = cls; LHIT.i = Math.min(1, inten * 2.2);
  return true;
}
const lidDir = (i, out) => { const ch = i % 32, az = Math.floor(i / 32) / 900 * Math.PI * 2, el = (-25 + 40 * ch / 31) * Math.PI / 180; return out.set(Math.cos(az) * Math.cos(el), Math.sin(el), -Math.sin(az) * Math.cos(el)); };
function lidarStep(smoke = 0) {
  const sc = cur.sc; if (!sc.bvh) return;
  R1.lidar.getWorldPosition(lidO);
  const rainy = weather === 'rain', range = LIDM.range - 60 * smoke - (rainy ? 12 : 0), base = lidO.y - 2.3, dyn = lidDyn();
  const t0 = performance.now();
  while (performance.now() - t0 < 6) for (let k = 0; k < 64; k++) {
    const i = lidIdx; lidIdx = (lidIdx + 1) % LN; lidDir(i, lidD);
    const j = i * 3;
    if (lidarRay(lidO, lidD, range, smoke, rainy, dyn, sc)) {
      const best = LHIT.d, x = lidO.x + lidD.x * best, y = lidO.y + lidD.y * best, z = lidO.z + lidD.z * best;
      lidPos[j] = x; lidPos[j + 1] = y; lidPos[j + 2] = z; lidCls[i] = LHIT.cls; lidInt[i] = LHIT.i;
      const u = clamp((y - base) / 9, 0, 1), f = (.4 + .8 * (1 - best / range)) * (.7 + LHIT.i * .9);
      lidCol[j] = lerp(.04, .75, u) * f; lidCol[j + 1] = lerp(.4, 1.5, u) * f; lidCol[j + 2] = lerp(.42, 1.3, u) * f;
    } else { lidPos[j + 1] = -9999; lidCls[i] = 0; }
  }
  lidGeo.attributes.position.needsUpdate = true; lidGeo.attributes.color.needsUpdate = true;
}
/* a complete sweep in the sensor frame (x forward, y left, z up), KITTI order: x, y, z, intensity; plus a class per point */
function lidarSweep() {
  const sc = cur.sc; lidarPrep(sc); R1.g.updateMatrixWorld(true); R1.lidar.getWorldPosition(lidO);
  const rainy = weather === 'rain', smoke = cur.sc === SCN.forest && cur.i === 0 ? SCN.forest.smokeK || 0 : weather === 'fog' ? .25 : 0, range = LIDM.range - 60 * smoke - (rainy ? 12 : 0), dyn = lidDyn();
  const yaw = R1.g.rotation.y, cy = Math.cos(yaw), sy = Math.sin(yaw), pts = new Float32Array(LN * 4), lab = new Uint32Array(LN); let n = 0;
  for (let i = 0; i < LN; i++) {
    lidDir(i, lidD); if (!lidarRay(lidO, lidD, range, smoke, rainy, dyn, sc)) continue;
    const E = lidD.x * LHIT.d, N = -lidD.z * LHIT.d, U = lidD.y * LHIT.d;
    pts[n * 4] = E * cy + N * sy; pts[n * 4 + 1] = -E * sy + N * cy; pts[n * 4 + 2] = U; pts[n * 4 + 3] = LHIT.i; lab[n] = LHIT.cls; n++;
  }
  return { pts: pts.slice(0, n * 4), lab: lab.slice(0, n), n, origin: lidO.clone(), yaw };
}
/* a planar scan for ROS LaserScan: 360 beams at sensor height */
function laserScan(nb = 360, rmax = 60) {
  const sc = cur.sc; if (!sc.bvh) return null; R1.lidar.getWorldPosition(lidO);
  const rainy = weather === 'rain', dyn = lidDyn(), yaw = R1.g.rotation.y, ranges = new Array(nb), ints = new Array(nb);
  for (let k = 0; k < nb; k++) { const a = yaw - Math.PI + k * 2 * Math.PI / nb; lidD.set(Math.cos(a), 0, -Math.sin(a)); const ok = lidarRay(lidO, lidD, rmax, 0, rainy, dyn, sc); ranges[k] = ok ? +LHIT.d.toFixed(3) : rmax + 1; ints[k] = ok ? +(LHIT.i * 255).toFixed(1) : 0; }
  return { ranges, ints, nb, rmax };
}
const hudEl = $('#hud'), hudM = $('#hud-m'), detEl = $('#det'), detT = $('#det-t'), pipEl = $('#pip');
function setSensor(s) {
  sensor = s;
  const th = s === 'thermal', li = s === 'lidar', ir = s === 'ir';
  thermRoots().forEach(r => swapThermal(r, th));
  Object.values(SCN).forEach(sc => { if (sc.group) sc.group.visible = !li && cur && sc === cur.sc; });
  actors.visible = !li; skyG.visible = !th && !li; lidarPts.visible = li;
  R1.halo.visible = R2.halo.visible = !th && active !== pov;
  scene.background = th ? ironC(.03) : li ? new T.Color(0x030708) : null;
  if (th) scene.fog.color.copy(ironC(.05)); else if (!li) scene.fog.color.copy(todNow.fog);
  thU.uFog.value = th ? scene.fog.density * .45 : 0;
  bloom.strength = th ? .7 : li ? .55 : ir ? .5 : .38;
  finish.uniforms.uGrain.value = th ? .055 : li ? .03 : ir ? .06 : .016;
  finish.uniforms.uMono.value = ir ? 1 : 0; finish.uniforms.uVig.value = ir ? .55 : .3;
  if (gtao) gtao.enabled = !th && !li && !aoKilled;
  applyTod();
  if (li) { if (cur) lidarPrep(cur.sc); lidarReset(); }
  rainLines.visible = weather === 'rain' && !li; rainU.uOp.value = th ? .1 : .3;
  $$('[data-sensor]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sensor === s)));
  hudText();
  if (cur && cur.sc.onSensor) cur.sc.onSensor(s);
}
const SENS_T = { camera: { en: 'visible', pt: 'visível' }, thermal: { en: 'thermal', pt: 'térmica' }, lidar: { en: 'LiDAR', pt: 'LiDAR' }, ir: { en: 'night IR', pt: 'IV noturno' } };
function hudText() { const d = drive.on && drive.who === 'D1'; hudM.textContent = tr(d ? { en: 'UAV-1 · gimbal camera · ', pt: 'UAV-1 · câmara do gimbal · ' } : { en: 'UGV-1 · front camera · ', pt: 'UGV-1 · câmara frontal · ' }) + tr(SENS_T[sensor]); }
function setPOV(on) {
  active = on ? pov : cam; controls.enabled = !on && !tw.on;
  hudEl.style.display = on ? 'block' : 'none'; R1.halo.visible = !on && sensor !== 'thermal';
  if (!on) detEl.style.display = 'none';
}
/* robot camera: default = FSP rover; the batch API can switch to a real robot's camera (height, field of view) */
const POVCFG = { fwd: .78, h: .52, lookH: .9, hfov: null, jit: 0, roll: 0 };
function povUpdate() {
  if (drive.on && drive.who === 'D1') {
    const g = D1.g, y = g.rotation.y; tv.set(Math.cos(y), 0, -Math.sin(y));
    pov.position.set(g.position.x + tv.x * .3, g.position.y - .45, g.position.z + tv.z * .3);
    pov.up.set(0, 1, 0); pov.lookAt(g.position.x + tv.x * 30, g.position.y - 9, g.position.z + tv.z * 30);
    return;
  }
  /* the camera is bolted to the body: it pitches and rolls with the rover on slopes and kerbs, plus a mount jitter
     (POVCFG.jit, deg) when domain randomisation is on; the field clip shows >10 deg of roll in about 4 of 10 frames */
  const r = R1.g, c = POVCFG, q = r.quaternion;
  pov.position.set(c.fwd, c.h, 0).applyQuaternion(q).add(r.position);
  povAim.set(40, c.lookH, 0).applyQuaternion(q).add(r.position);
  pov.up.set(0, 1, 0).applyQuaternion(q);
  pov.lookAt(povAim);
  if (c.roll) pov.rotateZ(-c.roll * Math.PI / 180);   /* per-capture body tilt from the camera profile (kerbs, banks) */
  if (c.jit && typeof DR !== 'undefined' && DR.faults && DR.params) {
    const t = simT, ph = (DR.seed % 997) * .37, a = c.jit * Math.PI / 180;
    pov.rotateX(a * (.62 * Math.sin(8.2 * t + ph) + .3 * Math.sin(19.5 * t + 2 * ph) + .18 * Math.sin(45.9 * t + 3 * ph)));
    pov.rotateZ(a * .8 * (.62 * Math.sin(6.9 * t + 5 * ph) + .3 * Math.sin(17.3 * t + ph) + .18 * Math.sin(41.1 * t + 7 * ph)));
  }
}
const povAim = new T.Vector3();
const dBox = new T.Box3();
function showDet(box, text, ok) {
  if (!ok) { detEl.style.display = 'none'; return; }
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (let i = 0; i < 8; i++) {
    V.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(active);
    if (V.z > 1) { detEl.style.display = 'none'; return; }
    const sx = (V.x * .5 + .5) * W, sy = (-V.y * .5 + .5) * H;
    x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
  }
  detEl.style.display = 'block';
  Object.assign(detEl.style, { left: (x0 - 5) + 'px', top: (y0 - 5) + 'px', width: (x1 - x0 + 10) + 'px', height: (y1 - y0 + 10) + 'px' });
  detT.textContent = text;
}
/* ---------- shared surface helpers ---------- */
function slab(m, w, d, x, y, z, t, s = 8) {
  const g = new T.PlaneGeometry(w, d).rotateX(-Math.PI / 2), uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / s, uv.getY(i) * d / s);
  const me = put(g, m, x, y, z, t, { cast: false }); me.userData.slab = { w, d, x, y, z, s }; return me;
}
const asphM = () => mat('asph', { color: 0xffffff, map: tex('asphT', () => pixTex(512, speckle([56, 60, 63], .22, .25, 8))), normalMap: grainN(), normalScale: new T.Vector2(.6, .6), roughness: .9 });
const concM = () => mat('conc', { color: 0xffffff, map: tex('concT', () => pixTex(512, (u, v, o) => { speckle([104, 106, 105], .1, .2, 6)(u, v, o); if (u < .006 || v < .006) { o[0] *= .55; o[1] *= .55; o[2] *= .55; } })), normalMap: grainN(), normalScale: new T.Vector2(.35, .35), roughness: .85 });
const grassM = () => mat('grass', { color: 0xffffff, map: tex('grassT', () => pixTex(512, speckle([46, 60, 38], .3, .35, 10))), normalMap: grainN(), normalScale: new T.Vector2(.8, .8), roughness: 1 });
const markM = () => mat('mark', { color: 0xd8d3bf, roughness: .55 });
const corrM = (k, color) => mat(k, { color, map: grimeT(), normalMap: ribsN(), normalScale: new T.Vector2(.9, .9), metalness: .45, roughness: .48 });
const corrHM = (k, color) => mat(k, { color, map: grimeT(), normalMap: ribsHN(), normalScale: new T.Vector2(.9, .9), metalness: .45, roughness: .5 });
function markings(list, y = .03) { const g = list.map(([w, d, x, z, ry = 0]) => new T.PlaneGeometry(w, d).rotateX(-Math.PI / 2).rotateY(ry).translate(x, y, z)); return put(X.mergeGeometries(g), markM(), 0, 0, 0, .2, { cast: false }); }
function pads(xz) { xz.forEach(([x, z]) => { put(new T.CircleGeometry(1.9, 48).rotateX(-Math.PI / 2), mat('pad', { color: 0x1d2427, roughness: .7 }), x, .02, z, .25, { cast: false }); put(new T.RingGeometry(1.65, 1.78, 64).rotateX(-Math.PI / 2), glow(MINT, 1.3), x, .03, z, .3, { cast: false }); }); }
const blinkers = [];
const heatOverlay = (cells) => {
  const im = new T.InstancedMesh(new T.PlaneGeometry(3.6, 3.6).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ transparent: true, opacity: .7, blending: T.AdditiveBlending, depthWrite: false, fog: false }), cells.length);
  cells.forEach(([x, z], i) => { tmpM.makeTranslation(x, .09, z); im.setMatrixAt(i, tmpM); im.setColorAt(i, tc.setRGB(0, 0, 0)); });
  im.visible = false; fx.add(im); return im;
};

/* ---------- PORT ---------- */
SCN.port = {
  id: 'port', fog: .0042, shadow: [0, -2, 92],
  name: { en: 'Coastal port', pt: 'Porto costeiro' },
  desc: { en: 'A container terminal at night: warehouse, quay, ship and a fenced perimeter. Rover UGV-1 and drone UAV-1 patrol on their own.', pt: 'Um terminal de contentores à noite: armazém, cais, navio e uma vedação à volta. O rover UGV-1 e o drone UAV-1 patrulham sozinhos.' },
  build() {
    const S = this;
    slab(grassM(), 900, 420, 0, -.08, -180, .09, 10);
    slab(asphM(), 112, 69, 0, 0, -4.5, .2, 6);
    slab(concM(), 112, 13, 0, .012, 23.5, .18, 6);
    slab(asphM(), 900, 8, 0, -.04, -48, .17, 6);
    const mk = [];
    for (let z = -36; z < 28; z += 4) mk.push([.16, 2, -11, z]);
    for (let x = -8; x < 52; x += 4) mk.push([2, .16, x, 2.75]);
    for (let x = -440; x < 440; x += 7) mk.push([3, .16, x, -48]);
    for (const zc of [-29, -23]) for (let x = 23; x <= 43; x += 4) mk.push([.12, 5, x, zc]);
    mk.push([112, .32, 0, 29.4]);
    markings(mk);
    for (const z of [20, 28]) put(new T.BoxGeometry(112, .08, .16), STEEL(), 0, .04, z, .12, { cast: false });
    put(rbox(900, 5, 1.2, .2), mat('quay', { color: 0x30363a, roughness: .9, map: tex('concT'), normalMap: grainN() }), 0, -2.5, 30.6, .1);
    for (let x = -52; x <= 52; x += 8) put(rbox(1.6, 1.6, .6, .2), mat('fender', { color: 0x0f1113, roughness: .8 }), x, -1, 31.4, .1);
    /* sea */
    const waterN = tex('waterN', () => normalTex(512, (u, v) => fbm(u * 6, v * 6, 5, 6) * 1.2 + fbm(u * 23, v * 23, 3, 23) * .35, 5));
    const sm = new T.MeshPhysicalMaterial({ color: 0x0b2733, roughness: .2, metalness: .05, normalMap: waterN.clone(), normalScale: new T.Vector2(.32, .32) });
    sm.normalMap.needsUpdate = true; sm.normalMap.repeat.set(22, 15);
    S.seaU = { value: 0 }; S.seaMat = sm;
    sm.onBeforeCompile = sh => {
      sh.uniforms.uTime = S.seaU;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader
        .replace('#include <beginnormal_vertex>', 'float wx = position.x, wz = position.z; float ddx = .0198*cos(wx*.09+uTime*1.1) + .0217*cos((wx+wz)*.31+uTime*2.3); float ddz = .0208*cos(wz*.13-uTime*1.4) + .0217*cos((wx+wz)*.31+uTime*2.3); vec3 objectNormal = normalize(vec3(-ddx, 1., -ddz));')
        .replace('#include <begin_vertex>', 'vec3 transformed = position; transformed.y += .22*sin(wx*.09+uTime*1.1) + .16*sin(wz*.13-uTime*1.4) + .07*sin((wx+wz)*.31+uTime*2.3);');
    };
    S.sea = (o => { o.userData.cls = 8; return o; })(put(new T.PlaneGeometry(900, 600, 220, 140).rotateX(-Math.PI / 2).translate(0, -1.6, 330.6), sm, 0, 0, 0, .05, { cast: false, nolidar: true }));
    /* fence + gate + hole */
    const f = fence([[-55, 28], [-55, -38], [-16, -38], [-7, -38], [38, -38], [41, -38], [55, -38], [55, 28]], 2.4, 3, s => s === 2 ? 'skip' : s === 4 ? 'own' : null);
    S.hole = f.own[0];
    const fg = panelGeo(3, 2.4).rotateX(-Math.PI / 2 + .22).translate(39.6, .34, -36.6);
    S.fallen = put(fg, linkMat(), 0, 0, 0, .1, {}); S.fallen.userData.thin = true; S.fallen.customDepthMaterial = linkDepth();
    S.gate = new T.Group(); S.gate.position.set(-11.5, 0, -37.7); G.add(S.gate);
    { const P = { parent: S.gate }; const bar = (w, h, d, x, y) => put(rbox(w, h, d, .03), STEEL(), x, y, 0, .1, P);
      bar(9, .1, .1, 0, .2); bar(9, .1, .1, 0, 2.5); bar(.1, 2.4, .1, -4.5, 1.35); bar(.1, 2.4, .1, 4.5, 1.35); bar(.1, 2.4, .1, 0, 1.35);
      const lp = put(panelGeo(9, 2.25), linkMat(), 0, 1.35, 0, .1, P); lp.userData.thin = true; lp.customDepthMaterial = linkDepth(); }
    for (const x of [-16, -7]) put(rbox(.2, 3.3, .2, .03), STEEL(), x, 1.65, -38, .1);
    blinkers.push(put(new T.SphereGeometry(.1, 12, 8), glow(0xff2a1a, 5), -16, 3.45, -38, .7, { cast: false }));
    /* warehouse */
    put(boxUV(rbox(24, 10, 16, .25), 24, 10, 16, 1 / 4), corrHM('wh', 0x7c868c), -34, 5, -22, .18);
    const rs = new T.Shape([new T.Vector2(-8.4, 0), new T.Vector2(8.4, 0), new T.Vector2(0, 2.2)]);
    put(new T.ExtrudeGeometry(rs, { depth: 24.6, bevelEnabled: true, bevelSize: .08, bevelThickness: .08, bevelSegments: 2 }).rotateY(-Math.PI / 2).translate(-21.7, 10, -22), mat('roof', { color: 0x5b6369, metalness: .5, roughness: .45 }), 0, 0, 0, .15);
    put(new T.PlaneGeometry(5.5, 5.5).rotateY(Math.PI / 2), corrHM('door', 0x41484d), -21.86, 2.75, -22, .17, { cast: false });
    put(rbox(.3, .22, 1, .05), lampHeadMat, -21.75, 6.3, -22, .85, { cast: false });
    put(new T.PlaneGeometry(22, 1.2), winMat(windowsTex(12, 1, .55)), -34, 8.2, -13.86, .35, { cast: false });
    put(new T.PlaneGeometry(14, 1.2).rotateY(Math.PI / 2), winMat(windowsTex(8, 1, .5)), -21.86, 8.2, -24, .35, { cast: false });
    put(new T.PlaneGeometry(3, 1.4).rotateY(-Math.PI / 2), GLASS(), -46.14, 3.2, -22, .2, { cast: false });
    /* base */
    put(rbox(9, 4.2, 10, .2), mat('base', { color: 0x5b666e, roughness: .6, map: grimeT() }), -39.5, 2.1, 13, .28);
    put(rbox(9.4, .3, 10.4, .1), mat('roof'), -39.5, 4.35, 13, .2);
    put(new T.PlaneGeometry(8, 1.3).rotateY(Math.PI / 2), winMat(windowsTex(6, 1, .85, false), 1.8), -34.86, 2.6, 13, .4, { cast: false });
    put(new T.CylinderGeometry(.06, .08, 6, 8), STEEL(), -42, 7.4, 10, .1);
    blinkers.push(put(new T.SphereGeometry(.16, 12, 8), glow(0xff2a1a, 6), -42, 10.5, 10, .7, { cast: false }));
    pads([[-31, 10], [-31, 15]]);
    S.lamps = [[-6.5, -17, -1], [-6.5, 14, -1], [-36, 4, 1], [14, 17, 1], [30, -16, -1]].map(([x, z, d]) => lamp(x, z, d));
    /* truck, cars, bag */
    const trk = new T.Group(); trk.userData.cls = 5; trk.userData.kind = 'truck'; trk.position.set(-17, 0, -25); G.add(trk); const P = { parent: trk };
    put(rbox(2.5, 2.9, 2.5, .25), mat('cab', { color: 0x2d4a63, metalness: .5, roughness: .35 }), 0, 1.85, -6.2, .8, P);
    put(new T.PlaneGeometry(2.1, 1).rotateY(Math.PI), GLASS(), 0, 2.5, -7.46, .5, { parent: trk, cast: false });
    put(boxUV(rbox(2.5, 3.1, 9.4, .12), 2.5, 3.1, 9.4, 1 / 4.88), corrM('trl', 0xc4c8ca), 0, 2.15, -.2, .2, P);
    put(new T.BoxGeometry(2.2, .45, 12), TYRE(), 0, .55, -1.4, .3, P);
    for (const z of [-6.2, 2.4, 3.6]) for (const x of [-1.2, 1.2]) put(new T.CylinderGeometry(.5, .5, .35, 24).rotateZ(Math.PI / 2), TYRE(), x, .5, z, z < 0 ? .6 : .3, P);
    [[25, -29, 0x3c4a5a], [37, -29, 0x6b6f72], [29, -23, 0x1f2326], [37, -23, 0xa8adb0, .5]].forEach(([x, z, c, w]) => car(c, w ?? .2).position.set(x, 0, z));
    S.carA = car(0x7a2e2e); S.carA.position.set(33, 0, -29);
    S.carB = car(0x7a2e2e); S.carB.position.set(41, 0, -23);
    S.bag = put(new T.SphereGeometry(.45, 16, 12).scale(1.1, .7, .8), mat('bag', { color: 0x26292c, roughness: .9 }), -20.4, .3, -20.3, .35);
    /* containers (instanced, tinted) */
    const CC = [0x8a3b2e, 0x2f5b7a, 0x3e6b4f, 0xb5652a, 0x6d7275, 0xd4cdbd, 0x6e2b45, 0x1f4a6a], list = [];
    const putC = (x, y, z) => list.push({ x, y, z, c: CC[Math.floor(rand() * CC.length)] });
    for (const z of [-5, -2.45, 8, 10.55]) for (const x of [2.1, 14.7, 27.3, 39.9]) { const n = 1 + Math.floor(rand() * 3); for (let k = 0; k < n; k++) putC(x, 1.3 + k * 2.6, z); }
    for (const z of [36.6, 39.1, 41.6, 44.1]) for (const x of [-27, -14.4, -1.8]) { const n = Math.floor(rand() * 3) + (rand() < .8 ? 1 : 0), bay = z === 44.1 && x < 0; for (let k = 0; k < n; k++) { if (bay) rand(); else putC(x, 4.3 + k * 2.6, z); } }
    inst(boxUV(rbox(12.2, 2.6, 2.44, .05), 12.2, 2.6, 2.44, 1 / 4.88), corrM('cont', 0xffffff), list, .16);
    /* crane */
    const CR = mat('crane', { color: 0x8d9ba4, metalness: .6, roughness: .4 });
    for (const x of [-29, -17]) for (const z of [20, 28]) put(rbox(1, 26, 1, .08), CR, x, 13, z, .12);
    for (const z of [20, 28]) put(rbox(13, 1.2, 1.2, .08), CR, -23, 24.5, z, .12);
    for (const x of [-29, -17]) { put(rbox(1.2, 1.2, 9, .08), CR, x, 24.5, 24, .12); put(rbox(.9, .9, 9, .08), CR, x, 9, 24, .12); }
    put(rbox(2.6, 2.4, 60, .12), CR, -23, 27, 34, .12);
    put(rbox(6, 4, 9, .2), mat('crh', { color: 0xc9cdcf, roughness: .5 }), -23, 30.2, 20, .2);
    put(rbox(1, 14, 1, .08), CR, -23, 35, 24, .12);
    S.trolley = put(rbox(3, 1.4, 3, .1), CR, -23, 25.3, 44, .12);
    S.spreader = put(rbox(12.4, .5, 2.6, .08), mat('spr', { color: 0xc28a2c, metalness: .5, roughness: .4 }), -23, 12, 44, .12);
    S.box = put(boxUV(rbox(12.2, 2.6, 2.44, .05), 12.2, 2.6, 2.44, 1 / 4.88), corrM('contK', 0x2f5b7a), -23, 4.3, 44.1, .16);
    const cl = [-23, 42, 24, -23, 28.2, 63, -23, 42, 24, -23, 28.2, 6];
    const cg = new T.BufferGeometry(); cg.setAttribute('position', new T.Float32BufferAttribute(cl, 3)); G.add(new T.LineSegments(cg, new T.LineBasicMaterial({ color: 0x55636b })));
    S.cab = new T.BufferGeometry(); S.cab.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(12), 3)); G.add(new T.LineSegments(S.cab, new T.LineBasicMaterial({ color: 0x55636b })));
    S.craneT = 0; S.craneAt(0);
    for (const p of [[-23, 42.3, 24], [-23, 28.5, 63.6], [-23, 32.4, 20]]) blinkers.push(put(new T.SphereGeometry(.26, 12, 8), glow(0xff2a1a, 6), ...p, .7, { cast: false }));
    /* ship */
    put(rbox(60, 4, 12, .3), mat('hullR', { color: 0x5a201d, roughness: .6 }), -15, -2, 40, .12);
    put(rbox(60, 3, 12, .3), mat('hullB', { color: 0x16191c, roughness: .5, metalness: .3 }), -15, 1.5, 40, .12);
    const bs = new T.Shape([new T.Vector2(0, -6), new T.Vector2(0, 6), new T.Vector2(7, 0)]);
    put(new T.ExtrudeGeometry(bs, { depth: 7, bevelEnabled: false }).rotateX(Math.PI / 2).translate(15, 3, 40), mat('hullB'), 0, 0, 0, .12);
    put(rbox(9, 12, 11, .2), mat('sup', { color: 0xd8dbd7, roughness: .5, emissive: 0xffffff, emissiveMap: windowsTex(5, 7, .4), emissiveIntensity: 1.1 }), -40, 9, 40, .3);
    put(rbox(9.5, .8, 15, .15), mat('supW', { color: 0xd8dbd7, roughness: .5 }), -40, 14.6, 40, .25);
    put(rbox(3.4, 4.5, 4, .3), mat('fun', { color: 0x2c3d55, roughness: .5 }), -43, 17.4, 40, .45);
    put(new T.SphereGeometry(.22, 10, 8), glow(0xffffff, 4), -40, 20, 40, .6, { cast: false });
    /* trees */
    const tl = [{ x: 31, z: -42.6, s: 1.2, ry: 1 }];
    for (let i = 0; i < 170; i++) { const n = i < 120; tl.push({ x: n ? R(-200, 200) : (rand() < .5 ? R(-150, -64) : R(64, 150)), z: n ? R(-170, -56) : R(-52, 24), s: R(.85, 1.5), ry: R(0, 6.28) }); }
    makeTrees(tl);
    /* patrol graph */
    S.graph = new Graph([[-31, 10], [-30, 2.75], [-11, 2.75], [-11, -10], [-11, -33], [-50, -35], [-50, -2], [-50, 24], [-11, 24], [20, 24], [50, 24], [50, 3], [50, -35], [18, -35], [18, -14], [18, 2.75]],
      [[0, 1], [1, 2], [1, 6], [2, 3], [3, 4], [4, 13], [4, 5], [5, 6], [6, 7], [7, 8], [8, 2], [8, 9], [9, 10], [10, 11], [11, 12], [12, 13], [13, 14], [14, 3], [14, 15], [15, 2], [15, 11]]);
    S.graph.no = [0];
    S.fixed = loopChooser([1, 6, 5, 4, 13, 12, 11, 10, 9, 8, 2, 15, 14, 3, 2]);
    S.mode = 'rand';
    S.mover = new Mover(S.graph, m => S.mode === 'fixed' ? S.fixed(m) : chooseRandom(m), 6, 1, 2);
    const BL = [[-46, -30, -22, -14], [-4.2, -6.3, 46, -1.2], [-4.2, 6.7, 46, 11.8], [-44, 8, -35, 18], [-18.3, -32.5, -15.7, -20.4]];
    S.cells = []; for (let x = -52; x <= 52; x += 4) for (let z = -35; z <= 27; z += 4) if (!BL.some(([a, b, c, d]) => x > a && x < c && z > b && z < d)) S.cells.push([x, z]);
    S.cellLast = new Float32Array(S.cells.length).map(() => -R(0, 70));
    S.heat = heatOverlay(S.cells);
    S.gateLast = -1; S.gateInts = [];
    S.rings = [[-11.5, -38, 6, 1], [39.5, -38, 3.6, 1], [-20.4, -20.3, 2.2, 1], [37, -26, 5.6, 0]].map(([x, z, r, bad]) => { const m = new T.Mesh(new T.RingGeometry(.92, 1, 64).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(bad ? CORAL : 0xc8d2d6).multiplyScalar(bad ? 1.5 : 1), transparent: true, opacity: .9, depthWrite: false, fog: false })); m.position.set(x, .12, z); m.scale.setScalar(r); m.userData.r = r; m.visible = false; fx.add(m); return m; });
    S.chgL = [
      label({ en: 'Gate open · anomaly', pt: 'Portão aberto · anómalo' }, new T.Vector3(-16, 3.6, -38), 'port-2', 'alert'),
      label({ en: 'Fence cut · anomaly', pt: 'Vedação cortada · anómalo' }, new T.Vector3(39.5, 3.4, -38), 'port-2', 'alert'),
      label({ en: 'Bag at door · anomaly', pt: 'Saco à porta · anómalo' }, new T.Vector3(-20.4, 1.6, -20.3), 'port-2', 'alert'),
      label({ en: 'Car moved · normal here', pt: 'Carro mudou · normal aqui' }, new T.Vector3(37, 2.4, -26), 'port-2')
    ];
    label({ en: 'North gate', pt: 'Portão norte' }, new T.Vector3(-11.5, 3.6, -38), 'port-1');
    S.perL = label({ en: 'person?', pt: 'pessoa?' }, PER.g, 'port-3', 'alert', 2.3);
    /* small craft for the water beat */
    S.boat = new T.Group(); S.boat.userData.cls = 5; S.boat.userData.kind = 'boat'; S.boat.visible = false; G.add(S.boat);
    { const P = { parent: S.boat }, bm = mat('rib', { color: 0x2b3135, roughness: .55, metalness: .2 }), tb = mat('ribT', { color: 0x3a4249, roughness: .6 });
      put(rbox(5.4, .6, 2, .25), bm, 0, .25, 0, .2, P);
      for (const z of [-1.02, 1.02]) put(new T.CapsuleGeometry(.32, 4.8, 6, 16).rotateZ(Math.PI / 2), tb, .1, .55, z, .16, P);
      put(rbox(.6, .8, .55, .08), bm, .5, .95, 0, .3, P);
      put(rbox(.5, 1, .45, .08), mat('ob', { color: 0x15181a, roughness: .4, metalness: .4 }), -2.95, .65, 0, .92, P);
      for (const [x, z] of [[1.1, .45], [1.1, -.45], [-1.2, 0]]) { put(new T.CapsuleGeometry(.2, .35, 6, 12), mat('jk' + 0x2a2f34, { color: 0x2a2f34, roughness: .85 }), x, 1.1, z, .93, P); put(new T.SphereGeometry(.12, 14, 10), mat('skin', { color: 0x8a6a58, roughness: .7 }), x, 1.62, z, .99, P); }
      const wt = tex('wakeT', () => drawTex(256, 64, (x, w, h) => { const g = x.createLinearGradient(w, 0, 0, 0); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.beginPath(); x.moveTo(w, h / 2 - 6); x.lineTo(0, 0); x.lineTo(0, h); x.lineTo(w, h / 2 + 6); x.fill(); }));
      S.wake = put(new T.PlaneGeometry(16, 5).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: wt, transparent: true, opacity: .5, depthWrite: false, blending: T.AdditiveBlending }), -10.5, .05, 0, .1, { parent: S.boat, cast: false, nolidar: true });
      S.wake.userData.keep = true; }
    S.boatL = label({ en: 'Small craft, no lights', pt: 'Embarcação sem luzes' }, S.boat, 'port-4', 'alert', 3);
    label({ en: 'UGV-1 at the quay', pt: 'UGV-1 no cais' }, R1.g, 'port-4', '', 3.2);
    S.applyChange(0);
  },
  /* ship-to-shore crane: ship -> quay, then quay -> ship, 92 s in all */
  craneAt(t) {
    const S = this, H = 46, half = t % (H * 2) >= H, u = t % H, A = half ? 30.5 : 44.1, B = half ? 44.1 : 30.5, ya = half ? 2.85 : 5.85, yb = half ? 5.85 : 2.85;
    const K = [[0, A, 14], [6, A, ya], [8, A, ya], [15, A, 14], [26, B, 14], [32, B, yb], [34, B, yb], [40, B, 14], [46, B, 14]];
    let i = 0; while (i < K.length - 2 && u >= K[i + 1][0]) i++;
    const [t0, z0, y0] = K[i], [t1, z1, y1] = K[i + 1], k = ease(clamp((u - t0) / (t1 - t0), 0, 1)), z = lerp(z0, z1, k), y = lerp(y0, y1, k);
    S.trolley.position.z = z; S.spreader.position.set(-23, y, z);
    const carry = u >= 8 && u < 34;
    if (carry) S.box.position.set(-23, y - 1.55, z); else S.box.position.set(-23, (u < 8 ? A === 44.1 : B === 44.1) ? 4.3 : 1.3, u < 8 ? A : B);
    const c = S.cab.attributes.position; c.setXYZ(0, -24, 24.6, z); c.setXYZ(1, -24, y + .25, z); c.setXYZ(2, -22, 24.6, z); c.setXYZ(3, -22, y + .25, z); c.needsUpdate = true;
    S.craneMove = (i === 0 || i === 2 || i === 3 || i === 4 || i === 6) ? 1 : 0;
    S.craneZ = z; S.craneY = y;
  },
  tick(dt) { this.craneT += dt; this.craneAt(this.craneT); },
  applyChange(f) { const a = sstep(.3, .7, f); this.gate.position.x = -11.5 - 9.3 * a; fade(this.hole, 1 - a); fade(this.fallen, a); fade(this.bag, a); fade(this.carA, 1 - a); fade(this.carB, a); this.chg = f; },
  enter() { D1.g.position.set(-31, .3, 15); D1.g.rotation.y = 0; },
  exit() {},
  ambient(dt) {
    const S = this, m = S.mover; m.step(dt); placeRover(R1, m.pos.x, m.pos.z, m.yaw);
    for (let i = 0; i < S.cells.length; i++) { const dx = S.cells[i][0] - m.pos.x, dz = S.cells[i][1] - m.pos.z; if (dx * dx + dz * dz < 100) S.cellLast[i] = simT; }
    if (Math.hypot(m.pos.x + 11.5, m.pos.z + 35) < 5 && simT - S.gateLast > 8) { if (S.gateLast >= 0) { S.gateInts.push(simT - S.gateLast); if (S.gateInts.length > 6) S.gateInts.shift(); } S.gateLast = simT; }
  },
  overview: [[80, 84, 112], [0, 0, -6]],
  beats: [
    {
      title: { en: 'Rounds no one can predict', pt: 'Rondas que ninguém consegue prever' },
      text: { en: 'A fixed round is easy to time from outside. Here UGV-1 picks its path at every junction, favouring what it saw longest ago: unpredictable, with no forgotten corners.', pt: 'Uma ronda fixa é fácil de cronometrar de fora. Aqui o UGV-1 escolhe o caminho em cada cruzamento e dá prioridade ao que viu há mais tempo: imprevisível, sem cantos esquecidos.' },
      cam: [[8, 150, 92], [0, 0, -6]],
      controls() { const S = SCN.port; return [
        { k: 'seg', items: [{ v: 'fixed', l: { en: 'Fixed round', pt: 'Ronda fixa' } }, { v: 'rand', l: { en: 'Unpredictable', pt: 'Imprevisível' } }], get: () => S.mode, set: v => { S.mode = v; S.gateInts = []; S.gateLast = -1; if (v === 'fixed') { S.mover.reset(1, 6); S.fixed.reset(); } } },
        { k: 'legend', items: [{ c: '#8fe3cf', l: { en: 'just seen', pt: 'acabou de ver' } }, { c: '#ff6b5b', l: { en: 'unvisited for long', pt: 'muito tempo sem visita' } }] }]; },
      enter() { SCN.port.heat.visible = true; },
      exit() { SCN.port.heat.visible = false; },
      update() {
        const S = SCN.port; let mx = 0;
        for (let i = 0; i < S.cells.length; i++) {
          const idle = simT - S.cellLast[i]; mx = Math.max(mx, idle);
          if (idle < 14) tc.setHex(MINT).multiplyScalar((1 - idle / 14) * .7); else if (idle > 40) tc.setHex(CORAL).multiplyScalar(Math.min(1, (idle - 40) / 90) * .32); else tc.setRGB(0, 0, 0);
          S.heat.setColorAt(i, tc);
        }
        S.heat.instanceColor.needsUpdate = true; S.mx = mx;
      },
      read() { const S = SCN.port, g = S.gateInts; const fx = S.mode === 'fixed' && g.length >= 2 && Math.max(...g) - Math.min(...g) < 3;
        return [[{ en: 'Return to north gate', pt: 'Regresso ao portão norte' }, g.length < 2 ? { en: 'measuring…', pt: 'a medir…' } : fx ? { en: `every ${Math.round(g[g.length - 1])} s`, pt: `sempre ${Math.round(g[g.length - 1])} s` } : { en: `${Math.round(Math.min(...g))} to ${Math.round(Math.max(...g))} s`, pt: `entre ${Math.round(Math.min(...g))} e ${Math.round(Math.max(...g))} s` }, fx],
          [{ en: 'Longest unvisited', pt: 'Mais tempo sem visita' }, `${Math.round(S.mx || 0)} s`, (S.mx || 0) > 90]]; }
    },
    {
      title: { en: 'What changed since the last round?', pt: 'O que mudou desde a última ronda?' },
      text: { en: 'UGV-1 passes the same spots dozens of times a night, so it learns what each one normally looks like. Drag from last round to now: only what is unusual for that spot gets flagged.', pt: 'O UGV-1 passa nos mesmos sítios dezenas de vezes por noite, por isso aprende como cada um costuma estar. Arrasta da ronda anterior para agora: só o que é estranho naquele sítio é assinalado.' },
      cam: [[10, 66, 26], [13, 0, -28]], ctrl: true,
      controls() { const S = SCN.port; return [{ k: 'range', l: { en: 'Compare', pt: 'Comparar' }, ends: [{ en: 'last round', pt: 'ronda anterior' }, { en: 'now', pt: 'agora' }], get: () => S.chg, set: v => { S.applyChange(v); } }]; },
      enter() { placeRover(R1, 18, -35, Math.PI); },
      exit() { const S = SCN.port; S.applyChange(0); S.rings.forEach(r => { r.visible = false; }); },
      update() { const S = SCN.port, on = S.chg > .6; S.chgL.forEach(l => { l.show = on; }); S.rings.forEach((r, i) => { r.visible = on; r.scale.setScalar(r.userData.r * (1 + .06 * Math.sin(simT * 3 + i))); }); },
      read() { const S = SCN.port; if (S.chg <= .6) return [[{ en: 'Last round', pt: 'Ronda anterior' }, { en: 'nothing to flag', pt: 'nada a assinalar' }]];
        return [[{ en: 'North gate open', pt: 'Portão norte aberto' }, { en: 'anomaly', pt: 'anómalo' }, true], [{ en: 'Fence panel cut', pt: 'Painel da vedação cortado' }, { en: 'anomaly', pt: 'anómalo' }, true], [{ en: 'Bag left at door', pt: 'Saco deixado à porta' }, { en: 'anomaly', pt: 'anómalo' }, true], [{ en: 'Car moved in car park', pt: 'Carro mudou de lugar' }, { en: 'normal here', pt: 'normal aqui' }]]; }
    },
    {
      title: { en: 'One hears, another confirms, a person decides', pt: 'Um ouve, outro confirma, uma pessoa decide' },
      text: { en: 'UGV-1 hears footsteps at the north fence and sees heat. Instead of raising the alarm, it asks UAV-1 to confirm. The drone flies over, lights the area and streams video. The operator decides.', pt: 'O UGV-1 ouve passos junto à vedação norte e vê calor. Em vez de dar o alarme, pede ao UAV-1 para confirmar. O drone sobrevoa, ilumina a zona e envia vídeo. O operador decide.' },
      cam: [[80, 58, -90], [5, 0, -12]], ctrl: true, pip: true,
      controls() { return [{ k: 'log' }, { k: 'decide', items: [{ l: { en: 'Send a team', pt: 'Enviar equipa' }, out: { en: 'Team on its way. UAV-1 keeps the person in view; UGV-1 holds the north gate.', pt: 'Equipa a caminho. O UAV-1 mantém a pessoa à vista; o UGV-1 guarda o portão norte.' } }, { l: { en: 'Speak through UGV-1', pt: 'Falar pelo UGV-1' }, out: { en: 'UGV-1\'s speaker: "This is a monitored site. Security has been called." The person walks away; UAV-1 keeps watching.', pt: 'Altifalante do UGV-1: "Este local é vigiado. A segurança foi chamada." A pessoa afasta-se; o UAV-1 continua a observar.' } }, { l: { en: 'False alarm', pt: 'Falso alarme' }, out: { en: 'Logged as a false alarm. The clip goes into the next training round.', pt: 'Registado como falso alarme. O vídeo entra no próximo treino.' } }] }, { k: 'btn', l: { en: 'Replay', pt: 'Repetir' }, on: () => restartBeat() }]; },
      enter() { const S = SCN.port; S.applyChange(0); fade(S.hole, 0); fade(S.fallen, 1); PER.g.visible = true; PER.g.position.set(40.5, 0, -41.5); PER.g.rotation.y = 0; S.perL.show = false; setLabel(S.perL, { en: 'person?', pt: 'pessoa?' }); D1.g.position.set(-31, .3, 15); D1.flying = false; placeRover(R1, 26, -34.5, 0); this.F = {}; },
      exit() { const S = SCN.port; S.applyChange(0); PER.g.visible = false; spot.intensity = 0; beam.visible = false; D1.g.position.set(-31, .3, 15); D1.flying = false; },
      update(dt, t) {
        const S = SCN.port, F = this.F, once = (k, fn) => { if (!F[k]) { F[k] = true; fn(); } };
        walk(PER, t * .25, .05);
        if (t < 2.2) placeRover(R1, 26 + t * 3, -34.5, 0);
        if (t > 2.2) once('a', () => { logLine(2, { en: 'UGV-1 hears footsteps to the north-east', pt: 'UGV-1 ouve passos a nordeste' }); [0, 450, 900].forEach(d => setTimeout(() => ping(new T.Vector3(40.5, .3, -41.5), 16, 1.4), d)); });
        if (t > 3.6) once('b', () => { logLine(3, { en: 'UGV-1 sees heat at the fence (thermal)', pt: 'UGV-1 vê calor junto à vedação (térmica)' }); S.perL.show = true; });
        if (t > 5) once('c', () => { logLine(5, { en: 'UGV-1 asks UAV-1 to confirm', pt: 'UGV-1 pede confirmação ao UAV-1' }); D1.flying = true; });
        const A = tv.set(-31, 18, 15), B = tv2.set(36, 18, -30);
        if (t >= 5 && t < 7) D1.g.position.set(-31, lerp(.3, 18, ease((t - 5) / 2)), 15);
        else if (t >= 7 && t < 15) { D1.g.position.lerpVectors(A, B, ease((t - 7) / 8)); D1.g.rotation.y = angLerp(D1.g.rotation.y, Math.atan2(-(B.z - A.z), B.x - A.x), .1); }
        else if (t >= 15 && t < 16.5) D1.g.position.set(36, lerp(18, 11, ease((t - 15) / 1.5)), -30);
        else if (t >= 16.5) D1.g.position.set(36 + Math.sin(t) * .15, 11 + Math.sin(t * 1.7) * .1, -30);
        if (t > 16.2) once('d', () => { logLine(16, { en: 'UAV-1 confirms: person at the north fence, panel cut', pt: 'UAV-1 confirma: pessoa na vedação norte, painel cortado' }, true); setLabel(S.perL, { en: 'person · confirmed by 2 robots', pt: 'pessoa · confirmada por 2 robôs' }); spot.intensity = 450; beam.visible = true; pipOn = true; dcam.fov = 24; });
        if (t > 17.5) once('e', () => { logLine(17, { en: 'Alert with video waiting for the operator', pt: 'Alerta com vídeo à espera do operador' }, true); decideReady = true; renderControls(); });
        if (spot.intensity > 0) { aimSpot(tv.copy(D1.g.position).setY(D1.g.position.y - .3), tv2.copy(PER.g.position).setY(.9)); dcam.position.copy(D1.g.position).y -= .5; dcam.lookAt(PER.g.position.x, .9, PER.g.position.z); }
      }
    },
    {
      title: { en: 'Approaching from the water', pt: 'Aproximação pelo mar' },
      text: { en: 'A coastal site can also be reached by boat. A small craft with its lights off heads for the quay. On the visible camera it almost disappears; in thermal, its engine and crew stand out. UAV-1 shadows it while UGV-1 holds the quay.', pt: 'Um local costeiro também se alcança por barco. Uma embarcação pequena, de luzes apagadas, segue para o cais. Na câmara visível quase desaparece; na térmica, o motor e as pessoas destacam-se. O UAV-1 acompanha-a enquanto o UGV-1 guarda o cais.' },
      cam: [[96, 44, 214], [28, 0, 40]], ctrl: true, pip: true,
      controls() { return [{ k: 'seg', items: [{ v: 'camera', l: { en: 'Visible', pt: 'Visível' } }, { v: 'thermal', l: { en: 'Thermal', pt: 'Térmica' } }], get: () => sensor, set: v => setSensor(v) }, { k: 'log' },
        { k: 'decide', items: [{ l: { en: 'Call port police', pt: 'Chamar a polícia marítima' }, out: { en: 'Port police called with live video. UAV-1 keeps the boat in view.', pt: 'Polícia marítima chamada com vídeo em direto. O UAV-1 mantém o barco à vista.' } }, { l: { en: 'Speak through UGV-1', pt: 'Falar pelo UGV-1' }, out: { en: 'UGV-1: "This is a restricted port area. You are being recorded." The boat turns away; UAV-1 follows it out.', pt: 'UGV-1: "Esta é uma zona portuária restrita. Está a ser gravado." O barco afasta-se; o UAV-1 acompanha-o.' } }, { l: { en: 'Authorised boat', pt: 'Barco autorizado' }, out: { en: 'Logged as an authorised craft.', pt: 'Registado como embarcação autorizada.' } }] },
        { k: 'btn', l: { en: 'Replay', pt: 'Repetir' }, on: () => restartBeat() }]; },
      enter() { const S = SCN.port; S.boat.visible = true; this.F = {}; this.sp = 0; this.dist = 140; placeRover(R1, 20, 26.5, -Math.PI / 2); D1.g.position.set(-31, .3, 15); D1.flying = false; setLabel(S.boatL, { en: 'Small craft, no lights', pt: 'Embarcação sem luzes' }); },
      exit() { const S = SCN.port; S.boat.visible = false; spot.intensity = 0; beam.visible = false; D1.g.position.set(-31, .3, 15); D1.flying = false; },
      update(dt, t) {
        const S = SCN.port, F = this.F, once = (k, fn) => { if (!F[k]) { F[k] = true; fn(); } };
        const A = tv.set(74, 0, 172), B = tv2.set(30, 0, 37), L = A.distanceTo(B), u = 1 - Math.pow(1 - clamp(t / 26, 0, 1), 2), du = t < 26 ? 2 * (1 - t / 26) / 26 : 0;
        const x = lerp(A.x, B.x, u), z = lerp(A.z, B.z, u), st = S.seaU.value, wy = -1.6 + .22 * Math.sin(x * .09 + st * 1.1) + .16 * Math.sin(z * .13 - st * 1.4) + .07 * Math.sin((x + z) * .31 + st * 2.3);
        S.boat.position.set(x, wy + .05, z); S.boat.rotation.set(Math.sin(st * 1.3) * .04, bearingTo(A, B), Math.sin(st * 1.7) * .05);
        this.sp = du * L; this.dist = Math.max(0, z - 31);
        S.wake.material.opacity = sensor === 'thermal' ? 0 : clamp(this.sp / 6, 0, .55);
        once('a', () => logLine(0, { en: 'UGV-1 thermal: small craft, no lights, 140 m out', pt: 'UGV-1 térmica: embarcação sem luzes a 140 m' }, true));
        if (t > 4) once('b', () => { logLine(4, { en: 'UAV-1 takes off to shadow it', pt: 'UAV-1 descola para a acompanhar' }); D1.flying = true; });
        const fol = V.set(x - 6, 16, z + 12);
        if (t > 4 && t < 7) D1.g.position.set(-31, lerp(.3, 16, ease((t - 4) / 3)), 15);
        else if (t >= 7) { D1.g.position.lerp(fol, 1 - Math.exp(-dt * (t < 16 ? .5 : 2))); D1.g.rotation.y = angLerp(D1.g.rotation.y, bearingTo(D1.g.position, S.boat.position), .05); }
        if (t > 14) once('c', () => { logLine(14, { en: 'UAV-1: two people on board, heading for the quay', pt: 'UAV-1: duas pessoas a bordo, a caminho do cais' }, true); setLabel(S.boatL, { en: 'Craft · 2 people', pt: 'Embarcação · 2 pessoas' }); spot.intensity = 420; beam.visible = true; pipOn = true; dcam.fov = 20; });
        if (t > 20) once('d', () => { logLine(20, { en: 'Alert with video waiting for the operator', pt: 'Alerta com vídeo à espera do operador' }, true); decideReady = true; renderControls(); });
        if (spot.intensity > 0) { aimSpot(tv.copy(D1.g.position).setY(D1.g.position.y - .3), tv2.copy(S.boat.position).setY(S.boat.position.y + .8)); dcam.position.copy(D1.g.position).y -= .5; dcam.lookAt(S.boat.position.x, S.boat.position.y + .6, S.boat.position.z); }
      },
      read() { return [[{ en: 'Craft', pt: 'Embarcação' }, { en: '≈ 6 m · no lights', pt: '≈ 6 m · sem luzes' }, true], [{ en: 'Distance to quay', pt: 'Distância ao cais' }, `${Math.round(this.dist ?? 140)} m`], [{ en: 'Speed', pt: 'Velocidade' }, `${Math.round((this.sp || 0) * 1.944)} kn`]]; }
    }
  ]
};
/* ---------- ENERGY: substation + solar ---------- */
const gravelM = () => mat('gravel', { color: 0xffffff, map: tex('gravelT', () => pixTex(512, speckle([112, 108, 100], .55, .2, 12))), normalMap: tex('gravelN', () => normalTex(256, (u, v) => Math.random() * .6 + fbm(u * 40, v * 40, 2, 40), 2.4)), normalScale: new T.Vector2(1, 1), roughness: 1 });
const solarT = () => tex('solarT', () => drawTex(512, 256, (x, w, h) => {
  const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#13294a'); g.addColorStop(1, '#0a1730'); x.fillStyle = g; x.fillRect(0, 0, w, h);
  x.strokeStyle = 'rgba(170,190,210,.45)'; x.lineWidth = 1.5;
  for (let i = 1; i < 12; i++) { x.beginPath(); x.moveTo(i * w / 12, 0); x.lineTo(i * w / 12, h); x.stroke(); }
  for (let j = 1; j < 6; j++) { x.beginPath(); x.moveTo(0, j * h / 6); x.lineTo(w, j * h / 6); x.stroke(); }
  x.strokeStyle = '#9aa6af'; x.lineWidth = 8; x.strokeRect(0, 0, w, h);
}));
function transformer(x, z, hot) {
  const out = { b: [] };
  put(rbox(9, .5, 6.5, .1), concM(), x, .25, z, .2);
  put(rbox(6.4, 4.4, 3.8, .25), mat('tfTank', { color: 0x6c7a72, metalness: .5, roughness: .42, map: grimeT() }), x, 2.7, z, .36);
  const fins = [];
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) fins.push({ x: x - 2.8 + i * .7, y: 2.6, z: z + s * 2.45 });
  inst(rbox(.12, 3.4, 1.1, .03), mat('tfFin', { color: 0x67756d, metalness: .5, roughness: .45 }), fins, .34);
  put(new T.CylinderGeometry(.55, .55, 4.6, 28).rotateZ(Math.PI / 2), mat('tfTank'), x, 5.75, z + 1.25, .4);
  for (const dx of [-1.8, 1.8]) put(new T.CylinderGeometry(.08, .08, 1.1, 8), STEEL(), x + dx, 5.1, z + 1.25, .3);
  [-1.8, 0, 1.8].forEach((dx, i) => {
    const t = hot === i ? .97 : .5;
    out.b.push(put(insulatorGeo(2.4), PORC(), x + dx, 4.9, z - .7, t));
    put(new T.CylinderGeometry(.2, .2, .3, 16), STEEL(), x + dx, 7.45, z - .7, t);
    put(insulatorGeo(1.1, .1, .22, 5), PORC(), x + dx, 4.9, z + .3 + (i - 1) * .02, .5);
  });
  return out;
}
SCN.energy = {
  id: 'energy', fog: .0034, shadow: [45, 0, 112],
  name: { en: 'Substation & solar', pt: 'Subestação e solar' },
  desc: { en: 'A high-voltage substation beside a solar farm. Unmanned at night, and a frequent target for copper theft.', pt: 'Uma subestação de alta tensão ao lado de um parque solar. Sem pessoas à noite e alvo frequente de roubo de cobre.' },
  build() {
    const S = this;
    slab(grassM(), 900, 900, 0, -.06, 0, .09, 10);
    slab(gravelM(), 80, 60, 0, 0, 0, .18, 5);
    slab(asphM(), 8, 60, 0, .01, 60, .2, 6);
    fence([[-5, 30], [-40, 30], [-40, -30], [40, -30], [40, 30], [5, 30]], 2.6);
    const gl = put(panelGeo(10, 2.3), linkMat(), 0, 1.25, 30.2, .1); gl.userData.thin = true; gl.customDepthMaterial = linkDepth();
    S.t1 = transformer(-14, -4, -1); S.t2 = transformer(14, -4, 1);
    /* gantry + incoming lines */
    const gm = [];
    [-24, -8, 8, 24].forEach(x => { gm.push(member(P3(x - .3, 0, -20.3), P3(x - .3, 14, -20.3), .28), member(P3(x + .3, 0, -19.7), P3(x + .3, 14, -19.7), .28)); for (let y = 2; y < 14; y += 3) gm.push(member(P3(x - .3, y, -20.3), P3(x + .3, y + 3, -19.7), .08)); });
    gm.push(member(P3(-26, 13.6, -20), P3(26, 13.6, -20), .55), member(P3(-26, 12.2, -20), P3(26, 12.2, -20), .3));
    for (let x = -24; x < 24; x += 4) gm.push(member(P3(x, 12.2, -20), P3(x + 4, 13.6, -20), .08));
    put(X.mergeGeometries(gm), STEEL(), 0, 0, 0, .12);
    const wl = [];
    [-16, -14, -12, 12, 14, 16].forEach((x, i) => {
      put(insulatorGeo(1.6, .1, .22, 7).rotateX(Math.PI), PORC(), x, 13.3, -20, .5);
      const tx = (i < 3 ? -14 : 14) + [-1.8, 0, 1.8][i % 3];
      catenary(wl, P3(x, 11.7, -20), P3(tx, 7.6, -4.7), 1.1);
      if (i < 3) catenary(wl, P3(x, 13.6, -20), P3(x * 1.3 - 60, 26, -24), 2.6, 20);
    });
    put(pylonGeo(-80, -24), STEEL(), 0, 0, 0, .1);
    put(pylonGeo(-190, -30), STEEL(), 0, 0, 0, .1);
    for (const [x, z] of [[-80, -24], [-190, -30]]) blinkers.push(put(new T.SphereGeometry(.3, 12, 8), glow(0xff2a1a, 6), x, 33.4, z, .7, { cast: false, nolidar: true }));
    [-16, -14, -12].forEach(x => catenary(wl, P3(x * 1.3 - 60, 26, -24), P3(x * 1.3 - 170, 26, -30), 4, 24));
    lines(wl, 0x5a656b);
    /* disconnectors, cabinets, building */
    [-25, -15, -5, 5, 15, 25].forEach(x => {
      put(rbox(.32, 2.4, .32, .04), STEEL(), x, 1.2, 10, .12);
      put(insulatorGeo(1.2, .1, .2, 5), PORC(), x - .5, 2.4, 10, .3); put(insulatorGeo(1.2, .1, .2, 5), PORC(), x + .5, 2.4, 10, .3);
      put(rbox(1.4, .08, .12, .02), STEEL(), x, 3.65, 10, .35);
    });
    S.cabs = [-24, -20, -16, -12].map(x => put(rbox(1.4, 2, 1, .06), mat('cab2', { color: 0x9aa3a7, metalness: .4, roughness: .5 }), x, 1, 18, .2));
    S.door = put(new T.BoxGeometry(1.2, 1.8, .04).translate(.6, 0, 0), mat('cab2'), -12.65, 1, 18.52, .2); S.door.visible = true;
    put(boxUV(rbox(10, 4, 7, .15), 10, 4, 7, 1 / 3), mat('bldg', { color: 0xa9a49a, map: grimeT(), roughness: .8 }), 26, 2, 20, .25);
    put(rbox(10.4, .3, 7.4, .1), mat('roof', { color: 0x5b6369, metalness: .5, roughness: .45 }), 26, 4.15, 20, .2);
    put(new T.PlaneGeometry(7, 1.1), winMat(windowsTex(5, 1, .7)), 26, 2.6, 16.47, .35, { cast: false, ry: Math.PI });
    for (const x of [22, 24]) put(rbox(1.1, .8, .8, .08), STEEL(), x, 4.7, 21, .4);
    S.lamps = [[-30, -24, 1], [30, -24, -1], [-30, 24, 1], [6, 14, 1], [20, 2, -1]].map(([x, z, d]) => lamp(x, z, d, 8));
    pads([[12, 38]]);
    /* solar field */
    const pl = [], posts = [];
    for (let k = 0; k < 13; k++) for (let j = 0; j < 22; j++) { const x = 56 + j * 4.5, z = -42 + k * 7; pl.push({ x, y: 1.55, z, rx: .44 }); posts.push({ x, y: .7, z }); }
    inst(rbox(4.2, .06, 2.2, .02), mat('solar', { color: 0xffffff, map: solarT(), roughness: .16, metalness: .55 }), pl, .3);
    inst(new T.CylinderGeometry(.06, .06, 1.4, 8), STEEL(), posts, .15);
    const tl = []; for (let i = 0; i < 140; i++) { const a = R(0, Math.PI * 2), r = R(120, 260); tl.push({ x: Math.cos(a) * r - 20, z: Math.sin(a) * r, s: R(.9, 1.6), ry: R(0, 6) }); }
    makeTrees(tl);
    for (let i = 0; i < 6; i++) { const h = put(new T.SphereGeometry(1, 10, 7), mat('hill', { color: 0x15201a, flatShading: true, roughness: 1 }), -300 + i * 120 + R(-30, 30), -3, R(-360, -300), .08, { cast: false, nolidar: true }); h.scale.set(R(80, 120), R(22, 40), R(50, 70)); }
    /* actors for this site */
    S.vanM = van(0xe1e4e2, .5); S.vanM.position.set(0, 0, 40); S.vanM.visible = false;
    S.sparks = new T.Points(new T.BufferGeometry().setAttribute('position', new T.BufferAttribute(new Float32Array(60 * 3), 3)), new T.PointsMaterial({ color: new T.Color(0xffb347).multiplyScalar(3), size: 3, sizeAttenuation: false, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false }));
    S.sparks.visible = false; S.sparks.frustumCulled = false; fx.add(S.sparks);
    S.wedge = makeWedge();
    S.graph = new Graph([[-34, 26], [0, 26], [34, 26], [34, 4], [34, -26], [0, -26], [-34, -26], [-34, 4], [0, 4]], [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0], [7, 8], [8, 3], [8, 1], [8, 5]]);
    S.mover = new Mover(S.graph, chooseRandom, 5, 8, 3);
    label({ en: 'Phase B · 78 °C', pt: 'Fase B · 78 °C' }, new T.Vector3(14, 8.4, -4.7), 'energy-1', 'alert');
    label({ en: 'Transformer T2', pt: 'Transformador T2' }, new T.Vector3(14, 1, -8.2), 'energy-1');
    S.srcL = label({ en: 'Angle grinder', pt: 'Rebarbadora' }, new T.Vector3(-37.2, 2.6, -32.6), 'energy-2', 'alert');
    S.marks = makeMarkers([
      [-20, 0, 20, { en: 'Plastic bag in the wind', pt: 'Saco de plástico ao vento' }, 1], [0, 0, 38, { en: 'Scheduled maintenance van', pt: 'Carrinha de manutenção agendada' }, 1], [82, 0, -6, { en: 'Glint on a solar panel', pt: 'Reflexo num painel' }, 1], [8, 13.6, -20, { en: 'Bird on the gantry', pt: 'Pássaro no pórtico' }, 1],
      [30, 0, -24, { en: 'Fox', pt: 'Raposa' }, 2], [-30, 0, 6, { en: 'Spider web on a lens', pt: 'Teia de aranha na lente' }, 2], [34, 0, 12, { en: 'Rain on a lens', pt: 'Chuva na lente' }, 2],
      [10, 0, 24, { en: 'Technician with a badge', pt: 'Técnico com crachá' }, 1], [-37, 0, -33, { en: 'Person at the fence', pt: 'Pessoa junto à vedação' }, 3], [-12, 0, 18.6, { en: 'Cabinet door open', pt: 'Porta de armário aberta' }, 3]], 'energy-3');
    S.door.rotation.y = 0;
  },
  enter() { D1.g.position.set(12, .3, 38); D1.g.rotation.y = 0; },
  overview: [[96, 86, 118], [24, 0, 0]],
  exit() { PER.g.visible = false; },
  ambient(dt) { const m = this.mover; m.step(dt); placeRover(R1, m.pos.x, m.pos.z, m.yaw); },
  beats: [
    {
      title: { en: 'A hot spot before it fails', pt: 'Um ponto quente antes da avaria' },
      text: { en: 'On every round UGV-1 also inspects. In thermal, phase B on transformer T2 runs far hotter than its neighbours. That becomes a maintenance ticket, not a security alarm.', pt: 'Em cada ronda o UGV-1 também inspeciona. Na térmica, a fase B do transformador T2 está muito mais quente do que as vizinhas. Isso vira um pedido de manutenção, não um alarme de segurança.' },
      cam: [[34, 12, 20], [14, 5, -4]], ctrl: true, sensor: 'thermal',
      enter() { placeRover(R1, 14, 7.5, Math.PI / 2); },
      read() { return [[{ en: 'Phase A · B · C', pt: 'Fase A · B · C' }, '41 · 78 · 43 °C', true], [{ en: 'Action', pt: 'Ação' }, { en: 'ticket: inspect bushing B on T2', pt: 'pedido: inspecionar travessia B do T2' }]]; }
    },
    {
      title: { en: 'Hearing a grinder at the fence', pt: 'Ouvir uma rebarbadora na vedação' },
      text: { en: 'Four microphones estimate where a sound comes from, even out of sight. Put UGV-1 on the move: its own motor noise blurs the bearing. To listen, it stops.', pt: 'Quatro microfones estimam de onde vem um som, mesmo fora de vista. Põe o UGV-1 a andar: o ruído dos próprios motores baralha a direção. Para ouvir, pára.' },
      cam: [[24, 42, 40], [-14, 0, -14]], ctrl: true,
      controls() { const b = this; return [{ k: 'seg', items: [{ v: 'move', l: { en: 'Moving', pt: 'A andar' } }, { v: 'stop', l: { en: 'Stopped to listen', pt: 'Parado a ouvir' } }], get: () => b.mode, set: v => { b.mode = v; } }]; },
      mode: 'stop',
      enter() { const S = SCN.energy; PER.g.visible = true; PER.g.position.set(-37.2, 0, -32.4); PER.g.rotation.y = 0; PER.armL.rotation.x = -1.1; PER.armR.rotation.x = -1.1; PER.legL.rotation.x = PER.legR.rotation.x = 0; S.sparks.visible = true; S.wedge.visible = true; this.est = 0; this.jt = 0; this.pt = 0; },
      exit() { const S = SCN.energy; PER.g.visible = false; S.sparks.visible = false; S.wedge.visible = false; },
      update(dt, t) {
        const S = SCN.energy, mv = this.mode === 'move';
        if (mv) { const x = 4 + 9 * Math.sin(t * .4), v = Math.cos(t * .4); placeRover(R1, x, 4, v > 0 ? 0 : Math.PI); } else placeRover(R1, 4, 4, 0);
        const src = tv.set(-37.2, 1, -31.4);
        if ((this.pt += dt) > .4) { this.pt = 0; ping(src, 26, 1.5); }
        if (mv && Math.random() < dt * 3) ping(tv2.copy(R1.g.position).setY(.2), 9, .9);
        const p = S.sparks.geometry.attributes.position;
        for (let i = 0; i < 60; i++) { const a = Math.random() * 6.28, r = Math.random() * .9; p.setXYZ(i, -37.2 + Math.cos(a) * r * .6, .9 + Math.random() * .6, -31.3 + Math.sin(a) * r * .3 + .2); }
        p.needsUpdate = true; S.sparks.material.opacity = .5 + Math.random() * .5;
        const rp = R1.g.position, az = bearingTo(rp, src);
        if (mv) { S.wedge.userData.set(1, 58); if ((this.jt += dt) > .35) { this.jt = 0; this.est = az + (Math.random() - .5) * .9; } }
        else { S.wedge.userData.set(.14, 58); this.est = angLerp(this.est, az + (Math.random() - .5) * .03, 1 - Math.exp(-dt * 4)); }
        S.wedge.position.set(rp.x, .15, rp.z); S.wedge.rotation.y = this.est;
      },
      read() { const w = SCN.energy.wedge.userData.w; return [[{ en: 'Bearing', pt: 'Direção' }, `${Math.round(compass(this.est || 0))}° ±${Math.round(w * 90 / Math.PI)}°`, this.mode === 'move'], [{ en: 'Sound', pt: 'Som' }, { en: 'angle grinder on metal', pt: 'rebarbadora em metal' }]]; }
    },
    {
      title: { en: 'Fewer alarms, better ones', pt: 'Menos alarmes, e mais certos' },
      text: { en: 'False alarms are what make operators stop trusting a system. Every event passes two filters: is it unusual for this spot? Then a second model on the robot confirms what it is. Staff carry a badge beacon; nobody is identified by face.', pt: 'Os falsos alarmes são o que leva um operador a deixar de confiar no sistema. Cada evento passa dois filtros: é invulgar neste sítio? Depois, um segundo modelo no robô confirma o que é. O pessoal usa um crachá com emissor; ninguém é identificado pela cara.' },
      cam: [[72, 78, 92], [14, 0, 2]],
      stage: 0,
      controls() { const b = this; return [{ k: 'funnel', rows: [[{ en: 'Motion detector', pt: 'Detetor de movimento' }, 10], [{ en: 'Unusual for this spot', pt: 'Invulgar neste sítio' }, 5], [{ en: 'Confirmed by a second model', pt: 'Confirmado por um segundo modelo' }, 2], [{ en: 'Reach the operator, with video', pt: 'Chegam ao operador, com vídeo' }, 2]], stage: () => b.stage },
        { k: 'btn', l: [{ en: 'Apply first filter', pt: 'Aplicar o 1.º filtro' }, { en: 'Apply second filter', pt: 'Aplicar o 2.º filtro' }, { en: 'Send to operator', pt: 'Enviar ao operador' }, { en: 'Start again', pt: 'Recomeçar' }][b.stage], on: () => { b.stage = (b.stage + 1) % 4; paintMarkers(SCN.energy.marks, b.stage); renderControls(); } }]; },
      enter() { const S = SCN.energy; this.stage = 0; S.marks.forEach(m => { m.m.visible = true; }); paintMarkers(S.marks, 0); S.door.rotation.y = -1.9; S.vanM.visible = true; PER.g.visible = true; PER.g.position.set(-37.2, 0, -33); PER.armL.rotation.x = PER.armR.rotation.x = 0; TECH.g.visible = true; TECH.g.position.set(10, 0, 22.5); TECH.g.rotation.y = .6; },
      exit() { const S = SCN.energy; S.marks.forEach(m => { m.m.visible = false; m.L.show = true; }); S.door.rotation.y = 0; S.vanM.visible = false; PER.g.visible = false; TECH.g.visible = false; },
      note: { en: 'A sample of ten events, for illustration. The proof of concept measures the real figure: false alarms per hour.', pt: 'Amostra de dez eventos, para ilustrar. A prova de conceito mede o número real: falsos alarmes por hora.' }
    }
  ]
};
/* ---------- FOREST: fire watch ---------- */
const RXs = [-250, -170, -110, -60, -10, 40, 90, 150, 250], RZs = [-26, -8, 14, -4, 8, -6, 12, 2, 18];
function rz(x) { if (x <= RXs[0]) return RZs[0]; for (let i = 1; i < RXs.length; i++) if (x <= RXs[i]) { const u = (x - RXs[i - 1]) / (RXs[i] - RXs[i - 1]); return lerp(RZs[i - 1], RZs[i], (1 - Math.cos(u * Math.PI)) / 2); } return RZs[RZs.length - 1]; }
const h0 = (x, z) => 18 * (fbm(x * .006 + 3.1, z * .006 + 7.7, 4) - .5) + 5 * (fbm(x * .028 + 1, z * .028 + 2, 2) - .5);
const hr = x => (h0(x - 8, rz(x - 8)) + h0(x, rz(x)) + h0(x + 8, rz(x + 8))) / 3;
const hF = (x, z) => lerp(hr(x) - .08, h0(x, z), sstep(4.5, 11, Math.abs(z - rz(x))));
const roadYaw = x => Math.atan2(-(rz(x + 1) - rz(x - 1)), 2);
const smokeT = () => tex('smokeT', () => drawTex(128, 128, (x, w, h) => { const g = x.createRadialGradient(64, 64, 4, 64, 64, 62); g.addColorStop(0, 'rgba(255,255,255,.9)'); g.addColorStop(.5, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, w, h); }));
const flameT = () => tex('flameT', () => drawTex(128, 128, (x, w, h) => { const g = x.createRadialGradient(64, 76, 2, 64, 70, 60); g.addColorStop(0, 'rgba(255,250,220,1)'); g.addColorStop(.25, 'rgba(255,190,80,.9)'); g.addColorStop(.6, 'rgba(255,90,20,.35)'); g.addColorStop(1, 'rgba(255,60,0,0)'); x.fillStyle = g; x.fillRect(0, 0, w, h); }));
SCN.forest = {
  id: 'forest', fog: .0048, shadow: [-10, -10, 125],
  name: { en: 'Forest & fire', pt: 'Floresta e fogo' },
  desc: { en: 'A firebreak road through pine forest, with a power line and a relay station. In summer, the first minutes of a fire decide everything.', pt: 'Um aceiro numa floresta de pinheiros, com uma linha elétrica e uma estação. No verão, os primeiros minutos de um incêndio decidem tudo.' },
  build() {
    const S = this;
    S.F = new T.Vector3(-6, 0, rz(-6) + 24); S.F.y = hF(S.F.x, S.F.z);
    S.HUT = new T.Vector3(62, 0, rz(62) - 19); S.HUT.y = hF(S.HUT.x, S.HUT.z);
    S.PAD = new T.Vector3(50, 0, rz(50) - 12); S.PAD.y = hF(S.PAD.x, S.PAD.z);
    const tg = new T.PlaneGeometry(500, 500, 220, 220).rotateX(-Math.PI / 2), tp = tg.attributes.position, tuv = tg.attributes.uv;
    for (let i = 0; i < tp.count; i++) { tp.setY(i, hF(tp.getX(i), tp.getZ(i))); tuv.setXY(i, tuv.getX(i) * 62, tuv.getY(i) * 62); }
    tg.computeVertexNormals();
    put(tg, mat('floor', { color: 0xffffff, map: tex('floorT', () => pixTex(512, speckle([66, 60, 42], .35, .35, 10))), normalMap: grainN(), normalScale: new T.Vector2(.9, .9), roughness: 1 }), 0, 0, 0, .21, { cast: false });
    const rv = [], ri = [], ru = [];
    for (let x = -248, k = 0; x <= 248; x += 2, k++) {
      const c = P3(x, 0, rz(x)), ty = roadYaw(x), n = P3(Math.sin(ty), 0, Math.cos(ty));
      for (const s of [-1, 1]) { const p = c.clone().addScaledVector(n, 3.4 * s); rv.push(p.x, hF(p.x, p.z) + .06, p.z); ru.push(x / 6, s < 0 ? 0 : 1); }
      if (k) { const a = (k - 1) * 2; ri.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    }
    const rg = new T.BufferGeometry(); rg.setAttribute('position', new T.Float32BufferAttribute(rv, 3)); rg.setAttribute('uv', new T.Float32BufferAttribute(ru, 2)); rg.setIndex(ri); rg.computeVertexNormals();
    const road = put(rg, mat('dirt', { color: 0xffffff, map: tex('dirtT', () => pixTex(512, (u, v, o) => { speckle([128, 108, 80], .3, .3, 8)(u, v, o); if (Math.abs(v - .27) < .06 || Math.abs(v - .73) < .06) { o[0] *= .78; o[1] *= .78; o[2] *= .8; } })), normalMap: grainN(), roughness: 1, polygonOffset: true, polygonOffsetFactor: -2 }), 0, 0, 0, .27, { cast: false });
    road.material.side = T.DoubleSide;
    /* trees with a clear sight line to the fire */
    const eye = P3(-46, 0, rz(-46)), segD = (x, z) => { const ax = eye.x, az = eye.z, bx = S.F.x, bz = S.F.z, t = clamp(((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2), 0, 1); return Math.hypot(x - (ax + t * (bx - ax)), z - (az + t * (bz - az))); };
    const tl = [], sh = [];
    for (let i = 0; tl.length < 1150 && i < 6000; i++) {
      const x = R(-240, 240), z = R(-240, 240);
      if (Math.abs(z - rz(x)) < 8 || Math.hypot(x - S.HUT.x, z - S.HUT.z) < 16 || Math.hypot(x - S.PAD.x, z - S.PAD.z) < 7 || Math.hypot(x - S.F.x, z - S.F.z) < 5 || segD(x, z) < 3.5) continue;
      tl.push({ x, y: hF(x, z) - .2, z, s: R(.9, 1.75), ry: R(0, 6.28), c: new T.Color().setScalar(R(.75, 1.08)) });
    }
    makeTrees(tl, .1);
    for (let i = 0; i < 520; i++) { const x = R(-240, 240), z = R(-240, 240); if (Math.abs(z - rz(x)) < 5.5 || segD(x, z) < 2) continue; sh.push({ x, y: hF(x, z), z, s: R(.7, 1.6), sy: R(.5, .9), ry: R(0, 6) }); }
    inst(new T.IcosahedronGeometry(1, 0), mat('shrub', { color: 0x26381f, flatShading: true, roughness: .95 }), sh, .08);
    /* power line */
    const wl = [], tops = [];
    for (let x = -230; x <= 230; x += 40) {
      const z = rz(x) - 10, y = hF(x, z);
      put(new T.CylinderGeometry(.15, .2, 11, 10), mat('wood', { color: 0x5b4636, roughness: .9 }), x, y + 5.5, z, .1);
      put(rbox(.2, .2, 3.2, .04), mat('wood'), x, y + 10.4, z, .1);
      for (const dz of [-1.3, 0, 1.3]) put(insulatorGeo(.5, .05, .11, 3), PORC(), x, y + 10.5, z + dz, .2);
      tops.push(P3(x, y + 11, z));
    }
    for (let i = 0; i < tops.length - 1; i++) for (const dz of [-1.3, 0, 1.3]) catenary(wl, tops[i].clone().setZ(tops[i].z + dz), tops[i + 1].clone().setZ(tops[i + 1].z + dz), 1.6, 18);
    lines(wl, 0x3a4246);
    /* relay station */
    const H = S.HUT;
    put(rbox(9, 1, 7, .1), concM(), H.x, H.y - .3, H.z, .18);
    put(boxUV(rbox(5, 3, 4, .12), 5, 3, 4, 1 / 3), mat('bldg', { color: 0xa9a49a, map: grimeT(), roughness: .8 }), H.x, H.y + 1.7, H.z, .25);
    put(rbox(5.4, .25, 4.4, .08), mat('roof', { color: 0x5b6369, metalness: .5, roughness: .45 }), H.x, H.y + 3.3, H.z, .2);
    put(new T.CylinderGeometry(2, 2, 4.5, 32), mat('tank', { color: 0xd5d8d6, roughness: .5, metalness: .3 }), H.x + 7, H.y + 2.25, H.z + 1, .2);
    S.lamps = [lamp(H.x - 3, H.z + 3, 1, 6, H.y)];
    pads([[S.PAD.x, S.PAD.z]]); G.children.slice(-2).forEach(m => { m.position.y += S.PAD.y; });
    /* fire */
    const F = S.F;
    S.ember = put(new T.CircleGeometry(2.6, 40).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(0xff5a1a).multiplyScalar(2.2), transparent: true, opacity: .85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }), F.x, F.y + .12, F.z, 1, { cast: false, nolidar: true });
    S.flames = []; for (let i = 0; i < 18; i++) { const s = new T.Sprite(new T.SpriteMaterial({ map: flameT(), blending: T.AdditiveBlending, depthWrite: false, transparent: true, color: 0xffffff })); s.userData = { ox: R(-1.6, 1.6), oz: R(-1.6, 1.6), h: R(.6, 2.6), k: R(.8, 1.6), ph: R(0, 6) }; G.add(s); S.flames.push(s); }
    S.fireL = new T.PointLight(0xff7a2a, 0, 60, 2); S.fireL.position.set(F.x, F.y + 3, F.z); G.add(S.fireL);
    S.smoke = []; for (let i = 0; i < 80; i++) { const s = new T.Sprite(new T.SpriteMaterial({ map: smokeT(), transparent: true, depthWrite: false, color: 0x777b7e })); s.userData = { a: R(0, 12), ox: R(-1.5, 1.5), oz: R(-1.5, 1.5), sp: R(.8, 1.2) }; G.add(s); S.smoke.push(s); }
    S.smokeK = .15;
    /* burn patch for the drone beat */
    S.patch = new T.Group(); S.patch.visible = false; G.add(S.patch);
    const N = 72;
    S.patchDisc = new T.Mesh(new T.BufferGeometry(), mat('char', { color: 0x16110d, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3 }));
    S.patchRim = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ color: new T.Color(0xff6a1f).multiplyScalar(2.4), transparent: true, opacity: .95, depthWrite: false, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -5 }));
    S.patchDisc.userData.t = .72; S.patchRim.userData.t = 1; S.patchDisc.userData.nolidar = S.patchRim.userData.nolidar = true;
    S.patch.add(S.patchDisc, S.patchRim);
    const di = [], ri2 = []; for (let i = 0; i < N; i++) { const j = (i + 1) % N; di.push(0, i + 1, j + 1); ri2.push(i * 2, j * 2, i * 2 + 1, i * 2 + 1, j * 2, j * 2 + 1); }
    S.patchDisc.geometry.setAttribute('position', new T.Float32BufferAttribute(new Float32Array((N + 1) * 3), 3)); S.patchDisc.geometry.setIndex(di);
    S.patchRim.geometry.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(N * 2 * 3), 3)); S.patchRim.geometry.setIndex(ri2);
    S.windAz = Math.atan2(.6, .8);
    S.setPatch = r0 => {
      const dp = S.patchDisc.geometry.attributes.position, rp = S.patchRim.geometry.attributes.position;
      dp.setXYZ(0, F.x, F.y + .15, F.z);
      for (let i = 0; i < N; i++) {
        const a = i / N * Math.PI * 2, r = r0 * (1 + .22 * (pnoise(i * .35, 3.3, N * .35) - .5) * 2) * (1 + .6 * Math.max(0, Math.cos(a - S.windAz)));
        const x = F.x + Math.cos(a) * r, z = F.z - Math.sin(a) * r, xi = F.x + Math.cos(a) * r * .9, zi = F.z - Math.sin(a) * r * .9;
        dp.setXYZ(i + 1, x, hF(x, z) + .14, z); rp.setXYZ(i * 2, xi, hF(xi, zi) + .2, zi); rp.setXYZ(i * 2 + 1, x, hF(x, z) + .2, z);
      }
      dp.needsUpdate = rp.needsUpdate = true; S.patchDisc.geometry.computeVertexNormals(); S.patchDisc.geometry.computeBoundingSphere(); S.patchRim.geometry.computeBoundingSphere();
      S.front = 2 * Math.PI * r0 * 1.25;
    };
    S.setPatch(9);
    const ar = new T.Shape([new T.Vector2(0, -.9), new T.Vector2(7, -.9), new T.Vector2(7, -2.4), new T.Vector2(11, 0), new T.Vector2(7, 2.4), new T.Vector2(7, .9), new T.Vector2(0, .9)]);
    S.arrow = new T.Mesh(new T.ShapeGeometry(ar).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .75, depthWrite: false, fog: false }));
    S.arrow.position.set(F.x - 34, hF(F.x - 34, F.z + 16) + 3, F.z + 16); S.arrow.rotation.y = S.windAz; S.arrow.visible = false; S.arrow.userData.keep = true; fx.add(S.arrow);
    S.windL = label({ en: 'Wind ≈ 18 km/h from the south-west', pt: 'Vento ≈ 18 km/h de sudoeste' }, S.arrow, 'forest-2', '', 2);
    label({ en: 'Relay station', pt: 'Estação' }, P3(H.x, H.y + 5, H.z), 'forest*');
    S.fireLb = label({ en: 'Fire front', pt: 'Frente de fogo' }, P3(F.x + 12, F.y + 6, F.z - 8), 'forest-2', 'alert');
    S.rx = -100; S.dir = 1;
    S.beats[0].cam = [[F.x - 20, F.y + 34, F.z + 70], [F.x - 20, F.y + 2, F.z + 20]];
    S.beats[1].cam = [[F.x + 66, F.y + 72, F.z + 84], [F.x, F.y + 10, F.z]];
    const y50 = hr(-50); S.beats[2].cam = [[-26, y50 + 26, rz(-50) + 34], [-50, y50 + 2, rz(-50)]];
    S.overview = [[F.x + 90, F.y + 80, F.z + 100], [F.x - 10, F.y, F.z - 20]];
  },
  enter() { D1.g.position.copy(this.PAD).y += .3; D1.g.rotation.y = 0; },
  exit() { this.patch.visible = false; },
  roadPlace(x) { placeRover(R1, x, rz(x), roadYaw(x) + (this.dir < 0 ? Math.PI : 0), hr(x)); },
  ambient(dt) { this.rx += this.dir * 4 * dt; if (this.rx > 120) this.dir = -1; if (this.rx < -120) this.dir = 1; this.roadPlace(this.rx); },
  tick(dt) {
    const S = this, F = S.F, th = sensor === 'thermal';
    const day = clamp((todNow.li - 1.1) / 2.1, 0, 1), sc = tc.setRGB(lerp(.16, .55, day), lerp(.17, .57, day), lerp(.18, .58, day));
    S.smoke.forEach(s => {
      const u = s.userData; u.a += dt * u.sp; if (u.a > 12) u.a -= 12;
      const a = u.a; s.position.set(F.x + u.ox + a * 1.15, F.y + .8 + a * 1.7, F.z + u.oz - a * .85); s.scale.setScalar(2 + a * 1.5);
      s.material.opacity = Math.sin(Math.PI * a / 12) * (.2 + .9 * S.smokeK) * (th ? .06 : 1); s.material.color.copy(sc);
    });
    S.flames.forEach((f, i) => { const u = f.userData, k = .75 + .35 * Math.sin(simT * 9 * u.k + u.ph) + .15 * Math.random(); f.position.set(F.x + u.ox, F.y + u.h * .7 + .4, F.z + u.oz); f.scale.set(1.6 * u.k * k, 3 * u.k * k, 1); f.material.color.setScalar(th ? 3 : 1); });
    S.fireL.intensity = sensor === 'camera' || sensor === 'ir' ? 900 * (.8 + .3 * Math.sin(simT * 13) + .1 * Math.random()) : 0;
  },
  beats: [
    {
      title: { en: 'Seeing fire through smoke', pt: 'Ver o fogo através do fumo' },
      text: { en: 'You are looking through UGV-1\'s camera on a firebreak road. Thicken the smoke: the visible camera loses the source, thermal still finds the heat.', pt: 'Estás a ver pela câmara do UGV-1 num aceiro. Aumenta o fumo: a câmara visível perde a origem; a térmica continua a encontrar o calor.' },
      ctrl: true, pov: true,
      controls() { const S = SCN.forest; return [
        { k: 'seg', items: [{ v: 'camera', l: { en: 'Visible', pt: 'Visível' } }, { v: 'thermal', l: { en: 'Thermal', pt: 'Térmica' } }], get: () => sensor, set: v => setSensor(v) },
        { k: 'range', l: { en: 'Smoke', pt: 'Fumo' }, ends: [{ en: 'light', pt: 'pouco' }, { en: 'dense', pt: 'denso' }], get: () => S.smokeK, set: v => { S.smokeK = v; } }]; },
      enter() { const S = SCN.forest; S.dir = 1; S.roadPlace(-46); S.smokeK = .15; R1.g.rotation.y = angLerp(roadYaw(-46), bearingTo(R1.g.position, S.F), .72); },
      exit() { const S = SCN.forest; S.smokeK = .15; scene.fog.density = S.fog; skyG.visible = sensor === 'camera' || sensor === 'ir'; if (sensor === 'camera' || sensor === 'ir') scene.fog.color.copy(todNow.fog); scene.background = null; detEl.style.display = 'none'; },
      update() {
        const S = SCN.forest, k = S.smokeK, th = sensor === 'thermal';
        scene.fog.density = (th ? .004 + k * .012 : .006 + k * .085) + wxFog() * (th ? .3 : 1);
        if (!th) { scene.fog.color.copy(todNow.fog).lerp(tc.set(0x40423f), sstep(0, .6, k)); skyG.visible = k < .3; scene.background = k < .3 ? null : scene.fog.color; } else thU.uFog.value = scene.fog.density * .5;
        const li = sensor === 'lidar', pen = weather === 'rain' ? (th ? .06 : .12) : weather === 'fog' ? (th ? .04 : .2) : 0;
        const conf = li ? 0 : (th ? .96 - k * .15 : sensor === 'ir' ? .92 - k * 1.1 : .9 - k * 1.35) - pen;
        dBox.setFromCenterAndSize(tv.copy(S.F).setY(S.F.y + 1.3), tv2.set(4, 2.8, 4));
        this.conf = conf;
        showDet(dBox, th ? tr({ en: `heat source · ${conf.toFixed(2)}`, pt: `fonte de calor · ${conf.toFixed(2).replace('.', ',')}` }) : tr({ en: `fire · ${conf.toFixed(2)}`, pt: `fogo · ${conf.toFixed(2).replace('.', ',')}` }), conf >= .5);
      },
      read() { const c = this.conf ?? 1; return [[{ en: 'Detector (simulated)', pt: 'Detetor (simulado)' }, sensor === 'lidar' ? { en: 'LiDAR sees shape, not heat', pt: 'o LiDAR vê forma, não calor' } : c >= .5 ? (sensor === 'thermal' ? { en: 'heat source', pt: 'fonte de calor' } : { en: 'fire', pt: 'fogo' }) : { en: 'no detection', pt: 'sem deteção' }, c < .5], [{ en: 'Distance', pt: 'Distância' }, `${Math.round(R1.g.position.distanceTo(SCN.forest.F))} m`]]; }
    },
    {
      title: { en: 'Mapping the front from above', pt: 'Mapear a frente de fogo de cima' },
      text: { en: 'UAV-1 climbs above the trees and traces the burning edge. How the drone drifts while hovering gives the wind. Together they tell the operator where the fire is heading.', pt: 'O UAV-1 sobe acima das árvores e traça a frente de fogo. A deriva do drone ao pairar dá o vento. Juntos, dizem ao operador para onde o fogo vai.' },
      cam: null, pip: true,
      enter() { const S = SCN.forest; S.patch.visible = true; S.arrow.visible = true; S.setPatch(9); this.r = 9; D1.flying = true; this.c = 0; S.smokeK = .25; },
      exit() { const S = SCN.forest; S.patch.visible = false; S.arrow.visible = false; D1.flying = false; D1.g.position.copy(S.PAD).y += .3; pipOn = false; S.smokeK = .15; },
      update(dt, t) {
        const S = SCN.forest, F = S.F, A = S.PAD, top = tv.set(A.x, A.y + 52, A.z), hov = tv2.set(F.x - 10, F.y + 52, F.z + 12);
        if (t < 3) D1.g.position.set(A.x, lerp(A.y + .3, A.y + 52, ease(t / 3)), A.z);
        else if (t < 11) D1.g.position.lerpVectors(top, hov, ease((t - 3) / 8));
        else D1.g.position.set(hov.x + Math.sin(t * .7) * .6, hov.y, hov.z + Math.cos(t * .5) * .4);
        if (t > 9) { pipOn = true; dcam.fov = 46; }
        this.r = Math.min(26, 9 + Math.max(0, t - 3) * .45);
        if ((this.c += dt) > .25) { this.c = 0; S.setPatch(this.r); }
        dcam.position.copy(D1.g.position).y -= .6; dcam.lookAt(F.x + 6, F.y, F.z - 4);
      },
      read() { const S = SCN.forest; return [[{ en: 'Front length', pt: 'Extensão da frente' }, `≈ ${Math.round((S.front || 0) / 10) * 10} m`, true], [{ en: 'Heading', pt: 'Direção' }, { en: 'north-east', pt: 'nordeste' }], [{ en: 'UAV-1 altitude', pt: 'Altitude do UAV-1' }, `${Math.round(D1.g.position.y - S.F.y)} m`]]; }
    },
    {
      title: { en: 'No GPS under the canopy', pt: 'Sem GPS debaixo das copas' },
      text: { en: 'Dense trees degrade GPS. UGV-1 keeps its position by matching each LiDAR scan to the map it built on earlier rounds. This is what it sees.', pt: 'Copas densas degradam o GPS. O UGV-1 mantém a posição comparando cada varrimento LiDAR com o mapa que construiu nas rondas anteriores. É isto que vê.' },
      cam: null, ctrl: true, sensor: 'lidar',
      enter() { this.x = -78; this.d = 1; },
      update(dt) { this.x += this.d * 3 * dt; if (this.x > -18) this.d = -1; if (this.x < -80) this.d = 1; SCN.forest.dir = this.d; SCN.forest.roadPlace(this.x); },
      read() { return [[{ en: 'GPS', pt: 'GPS' }, { en: 'weak under canopy', pt: 'fraco sob as copas' }, true], [{ en: 'Position by', pt: 'Posição por' }, { en: 'LiDAR + IMU', pt: 'LiDAR + IMU' }], [{ en: 'Position error', pt: 'Erro de posição' }, `${(.25 + .08 * Math.sin(simT * .7)).toFixed(1).replace('.', lang === 'pt' ? ',' : '.')} m`]]; }
    }
  ]
};
/* ---------- AIRBASE perimeter ---------- */
function aircraft(x, z) {
  const g = new T.Group(); g.position.set(x, 0, z); G.add(g); const P = { parent: g };
  const body = mat('ac', { color: 0x98a2a7, metalness: .55, roughness: .35 });
  put(new T.CapsuleGeometry(1.7, 19, 10, 28).rotateX(Math.PI / 2), body, 0, 3, 0, .3, P);
  put(new T.CylinderGeometry(1.72, 1.72, 2.2, 28, 1, true, -1, 2).rotateX(Math.PI / 2), GLASS(), 0, 3.25, -9.2, .3, { parent: g, cast: false });
  put(rbox(30, .4, 3.4, .15), body, 0, 4.4, -1.5, .3, P);
  for (const s of [-1, 1]) { put(new T.CylinderGeometry(.7, .75, 3.4, 24).rotateX(Math.PI / 2), body, s * 6.5, 3.8, -2.6, .62, P); put(new T.CircleGeometry(1.7, 32), new T.MeshBasicMaterial({ color: 0x5a6266, transparent: true, opacity: .25, side: T.DoubleSide, depthWrite: false }), s * 6.5, 3.8, -4.4, .3, { parent: g, cast: false }); }
  put(rbox(.35, 5.2, 3.6, .1), body, 0, 6.4, 9.4, .3, P);
  put(rbox(10.5, .25, 2.6, .08), body, 0, 4.3, 9.8, .3, P);
  for (const [gx, gz] of [[0, -7], [-2.2, .5], [2.2, .5]]) { put(new T.CylinderGeometry(.08, .08, 1.4, 8), STEEL(), gx, .9, gz, .3, P); put(new T.CylinderGeometry(.42, .42, .3, 18).rotateZ(Math.PI / 2), TYRE(), gx, .42, gz, .3, P); }
  return g;
}
SCN.airbase = {
  id: 'airbase', fog: .003, shadow: [0, 20, 175],
  name: { en: 'Airbase perimeter', pt: 'Perímetro de base aérea' },
  desc: { en: 'A runway, hangars and a long fenced perimeter. Small drones are now one of the main intrusion risks.', pt: 'Uma pista, hangares e um perímetro vedado extenso. Os drones pequenos são hoje um dos principais riscos de intrusão.' },
  build() {
    const S = this;
    slab(grassM(), 1000, 1000, 0, -.06, 0, .09, 10);
    const crops = mat('crops', { color: 0xffffff, map: tex('cropsT', () => pixTex(512, (u, v, o) => { const band = Math.floor(v * 8) % 2, row = .5 + .5 * Math.sin(v * Math.PI * 2 * 64); const b = band ? [70, 82, 44] : [96, 78, 52]; speckle(b, .25, .2, 8)(u, v, o); const k = .78 + .22 * row; o[0] *= k; o[1] *= k; o[2] *= k; })), normalMap: grainN(), roughness: 1 });
    slab(crops, 1000, 320, 0, -.04, -240, .1, 80);
    slab(asphM(), 380, 30, 0, .01, 0, .2, 6);
    slab(asphM(), 300, 18, 0, .012, 48, .2, 6);
    for (const x of [-60, 60]) slab(asphM(), 18, 26, x, .011, 27, .2, 6);
    slab(concM(), 140, 56, 0, .013, 88, .18, 6);
    slab(asphM(), 400, 5, 0, .011, -64, .2, 6);
    const mk = [];
    for (let x = -150; x <= 150; x += 50) mk.push([30, .9, x, 0]);
    for (const z of [-14.2, 14.2]) mk.push([380, .6, 0, z]);
    for (let z = -12; z <= 12; z += 3.4) mk.push([28, 1.8, -170, z]);
    markings(mk, .035);
    const my = [[300, .3, 0, 48], [.3, 24, -60, 27], [.3, 24, 60, 27]].map(([w, d, x, z]) => new T.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, .036, z));
    put(X.mergeGeometries(my), mat('markY', { color: 0xd8b440, roughness: .55 }), 0, 0, 0, .2, { cast: false });
    const num = drawTex(256, 384, (x, w, h) => { x.clearRect(0, 0, w, h); x.fillStyle = '#e8e4d4'; x.font = '600 300px Archivo, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('09', w / 2, h / 2 + 10); });
    put(new T.PlaneGeometry(12, 18).rotateX(-Math.PI / 2).rotateY(-Math.PI / 2), new T.MeshStandardMaterial({ map: num, transparent: true, roughness: .6, depthWrite: false }), -145, .04, 0, .2, { cast: false, nolidar: true });
    const el = []; for (let x = -180; x <= 180; x += 30) for (const z of [-15.6, 15.6]) el.push({ x, y: .25, z });
    inst(new T.SphereGeometry(.18, 10, 8), glow(0xfff1d0, 4), el, .5, { cast: false });
    /* hangars */
    const hm = mat('hangar', { color: 0x8d979c, map: grimeT(), normalMap: ribsN(), metalness: .55, roughness: .42, side: T.DoubleSide });
    for (const x of [-40, 40]) {
      put(new T.CylinderGeometry(12, 12, 30, 64, 1, true, 0, Math.PI).rotateX(Math.PI / 2).rotateZ(Math.PI / 2), hm, x, 0, 135, .2);
      put(new T.CircleGeometry(12, 48, 0, Math.PI), mat('hwall', { color: 0x6a7378, roughness: .6, side: T.DoubleSide }), x, 0, 120.05, .2);
      put(new T.CircleGeometry(12, 48, 0, Math.PI), mat('hwall'), x, 0, 149.95, .2);
      put(rbox(15, 9, .3, .05), mat('hdoor', { color: 0x3b4246, metalness: .5, roughness: .5, normalMap: ribsN() }), x, 4.5, 119.85, .2);
    }
    /* tower */
    put(new T.CylinderGeometry(2.2, 2.7, 20, 28), concM(), 85, 10, 92, .2);
    put(new T.CylinderGeometry(4.4, 3.8, 3.6, 8), winMat(windowsTex(8, 1, .9, false), 1.4), 85, 21.8, 92, .35);
    put(new T.CylinderGeometry(4.9, 4.9, .45, 8), mat('roof', { color: 0x5b6369, metalness: .5, roughness: .45 }), 85, 23.8, 92, .2);
    put(new T.CylinderGeometry(.06, .08, 5, 8), STEEL(), 85, 26.5, 92, .1);
    blinkers.push(put(new T.SphereGeometry(.25, 12, 8), glow(0x45ff7a, 5), 85, 29.1, 92, .6, { cast: false }));
    /* radar */
    const rm = []; [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sz]) => rm.push(member(P3(-95 + sx * 2.4, 0, 95 + sz * 2.4), P3(-95 + sx * 1.1, 12, 95 + sz * 1.1), .22)));
    for (let y = 3; y < 12; y += 3) { const r = lerp(2.4, 1.1, y / 12); rm.push(member(P3(-95 - r, y, 95 - r), P3(-95 + r, y, 95 + r), .08), member(P3(-95 + r, y, 95 - r), P3(-95 - r, y, 95 + r), .08)); }
    put(X.mergeGeometries(rm), STEEL(), 0, 0, 0, .1);
    put(rbox(3, .4, 3, .1), STEEL(), -95, 12.2, 95, .2);
    S.radar = new T.Group(); S.radar.position.set(-95, 13.4, 95); G.add(S.radar);
    put(rbox(9, 1.9, .35, .08), mat('radar', { color: 0xd6d9d6, roughness: .5, metalness: .2 }), 0, .6, 0, .3, { parent: S.radar }).rotation.x = -.25;
    put(new T.CylinderGeometry(.35, .35, 1, 12), STEEL(), 0, -.3, 0, .2, { parent: S.radar });
    for (const x of [120, 135, 150]) put(new T.CylinderGeometry(5, 5, 8, 40), mat('tankW', { color: 0xdfe2df, roughness: .45, metalness: .25 }), x, 4, 135, .22);
    aircraft(-25, 90); aircraft(25, 92);
    /* an aircraft that lands, taxis, parks, taxis out and takes off, on a loop */
    S.plane = aircraft(-1100, 0); S.plane.userData.cls = 5; S.plane.userData.kind = 'aircraft'; S.plane.rotation.order = 'YXZ';
    const nl = (c, x, y, z, k = 5, r = .16) => put(new T.SphereGeometry(r, 10, 8), glow(c, k), x, y, z, .7, { parent: S.plane, cast: false, nolidar: true });
    nl(0xff2a1a, -15, 4.4, -1.5); nl(0x2aff6a, 15, 4.4, -1.5);
    S.strobes = [nl(0xffffff, -15.1, 4.55, -1.1, 10), nl(0xffffff, 15.1, 4.55, -1.1, 10), nl(0xffffff, 0, 9.1, 10.9, 10)];
    S.beacon = nl(0xff3020, 0, 1.15, -1, 8, .2); S.landL = nl(0xfff4dc, 0, 2.3, -11.1, 9, .22);
    S.FP = [[-1100, 75, 0, 62], [-190, 5, 0, 58], [-168, 0, 0, 52], [-80, 0, 0, 9], [-64, 0, 6, 6], [-60, 0, 30, 6], [-52, 0, 47, 7], [32, 0, 48, 8], [46, 0, 56, 5], [50, 0, 70, 2, 22],
      [54, 0, 79, 4], [62, 0, 78, 4], [66, 0, 66, 5], [62, 0, 50, 6], [60, 0, 32, 6], [62, 0, 9, 5], [72, 0, 0, 5, 5], [150, 0, 0, 46], [215, 7, 0, 64], [1150, 120, 0, 78, 30]];
    S.fp = { i: 0, s: 0, wait: 0, spd: 62 }; S.plane.traverse(o => { o.userData.nolidar = true; });
    /* sequenced approach strobes west of runway 09, and a light bar */
    S.rabbit = []; for (let i = 0; i < 11; i++) { const x = -200 - i * 12; put(new T.CylinderGeometry(.05, .05, .6, 6), STEEL(), x, .3, 0, .1, { cast: false }); S.rabbit.push(put(new T.SphereGeometry(.3, 10, 8), glow(0xf4f8ff, 9), x, .7, 0, .7, { cast: false, nolidar: true })); }
    inst(new T.SphereGeometry(.2, 10, 8), glow(0xfff1d0, 4), [-12, -8, -4, 4, 8, 12].map(z => ({ x: -260, y: .5, z })), .5, { cast: false });
    S.lamps = [[-60, 66, 1], [60, 66, -1], [-20, 112, 1], [20, 112, -1], [100, 70, -1]].map(([x, z, d]) => lamp(x, z, d, 12));
    pads([[0, 72]]);
    /* perimeter */
    fence([[-200, -70], [200, -70]], 2.6, 3);
    fence([[-200, -74], [200, -74]], 2.4, 3);
    const tl = []; for (let i = 0; i < 160; i++) { const s = rand() < .5; tl.push({ x: R(-480, 480), z: s ? R(-430, -390) : R(175, 260), s: R(.9, 1.6), ry: R(0, 6) }); }
    for (let i = 0; i < 40; i++) tl.push({ x: R(-300, 300), z: -240 + Math.round(R(-1, 1)) * 80 + R(-2, 2), s: R(.8, 1.3), ry: R(0, 6) });
    makeTrees(tl);
    /* landmark sign */
    const sg = drawTex(256, 128, (x, w, h) => { x.fillStyle = '#e1b43a'; x.fillRect(0, 0, w, h); x.fillStyle = '#111'; x.font = '700 96px Archivo, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('A2', w / 2, h / 2 + 4); });
    put(rbox(2.6, 1.3, .25, .05), new T.MeshStandardMaterial({ map: sg, roughness: .5 }), -45, 1.3, -27, .25);
    for (const dx of [-.9, .9]) put(new T.CylinderGeometry(.05, .05, .9, 8), STEEL(), -45 + dx, .45, -27, .1);
    /* fx */
    S.w1 = makeWedge(); S.w2 = makeWedge();
    S.est = new T.Group(); S.est.visible = false; fx.add(S.est);
    S.est.add(new T.Mesh(new T.RingGeometry(5.6, 6, 64).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(CORAL).multiplyScalar(1.5), transparent: true, depthWrite: false, fog: false })));
    S.estLine = new T.Mesh(new T.CylinderGeometry(.06, .06, 1, 6).translate(0, .5, 0), new T.MeshBasicMaterial({ color: new T.Color(CORAL).multiplyScalar(1.3), transparent: true, opacity: .7, fog: false })); S.est.add(S.estLine);
    S.estL = label({ en: 'Drone, estimated', pt: 'Drone, estimado' }, S.est, 'airbase-1', 'alert', 4);
    S.hostL = label({ en: 'Unknown drone', pt: 'Drone desconhecido' }, HOST.g, ['airbase-1', 'airbase-3'], 'alert', 2.5);
    S.dome = makeDome(30); S.dome.position.set(-45, 0, -47);
    S.domeL = label({ en: 'No GPS, no radio', pt: 'Sem GPS nem rádio' }, P3(-45, 31, -47), 'airbase-2', 'alert');
    label({ en: 'Known landmark', pt: 'Ponto conhecido' }, P3(-45, 3, -27), 'airbase-2');
    S.trT = trail(0xe6eef0, .7); S.trE = trail(new T.Color(MINT).multiplyScalar(1.6), 1);
    S.gW = new Graph([[-180, -64], [-60, -64], [-60, -25], [-180, -25]], [[0, 1], [1, 2], [2, 3], [3, 0]]);
    S.gE = new Graph([[60, -64], [180, -64], [180, -25], [60, -25]], [[0, 1], [1, 2], [2, 3], [3, 0]]);
    S.m1 = new Mover(S.gW, loopChooser([0, 1, 2, 3]), 5, 0, 1); S.m2 = new Mover(S.gE, loopChooser([0, 1, 2, 3]), 5, 2, 3);
    S.gJ = new Graph([[-110, -64], [20, -64], [20, -30], [-45, -30], [-110, -30]], [[0, 1], [1, 2], [2, 3], [3, 4], [4, 0]]);
    S.jam = { on: false, err: new T.Vector3(), dir: new T.Vector3(1, 0, 0), q: 0, cool: [0, 0] };
    const jc = loopChooser([0, 1, 2, 3, 4]);
    S.mJ = new Mover(S.gJ, m => { if (m.cur === 3 && S.jam.on && S.jam.err.length() > .3) { S.jam.err.multiplyScalar(.12); toast({ en: 'Known landmark recognised: position corrected', pt: 'Ponto conhecido reconhecido: posição corrigida' }); } return jc(m); }, 5, 0, 1);
    S.jc = jc;
    S.trG = trail(new T.Color(CORAL).multiplyScalar(1.4), .9);
    S.jam.spoof = new T.Vector3(); S.jam.sdir = new T.Vector3(.8, 0, .6).normalize(); S.jam.mode = 'off'; S.jam.rejected = false;
    /* charging dock + sectors for the handover beat */
    pads([[-140, -56]]);
    put(rbox(.9, 1.5, .6, .08), mat('charger', { color: 0x2a3135, metalness: .5, roughness: .4 }), -140, .75, -53.4, .3);
    put(new T.BoxGeometry(.5, .05, .02), glow(MINT, 2.5), -140, 1.25, -53.09, .4, { cast: false });
    label({ en: 'Charging dock', pt: 'Doca de carga' }, P3(-140, 2.2, -53.4), 'airbase-4');
    S.secW = new T.Mesh(new T.PlaneGeometry(200, 2.4).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(MINT), transparent: true, opacity: .4, depthWrite: false, fog: false })); S.secW.position.set(-100, .08, -67.4);
    S.secE = new T.Mesh(new T.PlaneGeometry(200, 2.4).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: new T.Color(0x86aef0), transparent: true, opacity: .4, depthWrite: false, fog: false })); S.secE.position.set(100, .08, -67.4);
    S.secW.visible = S.secE.visible = false; fx.add(S.secW, S.secE);
    S.cps = []; for (let x = -180; x <= 180; x += 20) S.cps.push(x);
    S.r1L = label({ en: 'UGV-1 · returning to dock', pt: 'UGV-1 · a regressar à doca' }, R1.g, 'airbase-4', '', 3.2);
    S.r2L = label({ en: 'UGV-2 · own sector', pt: 'UGV-2 · setor próprio' }, R2.g, 'airbase-4', '', 3.2);
  },
  overview: [[130, 110, 150], [0, 0, -10]],
  enter() { R2.g.visible = true; D1.g.position.set(0, .3, 72); D1.g.rotation.y = 0; },
  exit() { R2.g.visible = false; HOST.g.visible = false; },
  ambient(dt) { const S = this; S.m1.step(dt); placeRover(R1, S.m1.pos.x, S.m1.pos.z, S.m1.yaw); },
  tick(dt) {
    const S = this; S.radar.rotation.y += dt * 1.3; if (!cur.ctrl2 || drive.on) { S.m2.step(dt); placeRover(R2, S.m2.pos.x, S.m2.pos.z, S.m2.yaw); }
    S.planeStep(dt);
    const q = Math.floor((simT * 2 % 1) * 16); S.rabbit.forEach((r, i) => { r.visible = i === 10 - q; });
    const st = simT % 1.3; S.strobes.forEach(m => { m.visible = st < .05 || (st > .16 && st < .2); }); S.beacon.visible = simT % 1 < .12;
  },
  planeStep(dt) {
    const S = this, F = S.fp, P = S.FP, g = S.plane;
    if (F.wait > 0) { F.wait -= dt; F.spd = 0; }
    else {
      let a = P[F.i], b = P[F.i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      F.spd = lerp(a[3], b[3], clamp(F.s / len, 0, 1)); F.s += Math.max(F.spd, 1.5) * dt;
      if (F.s >= len) { F.s = 0; F.i++; if (b[4]) F.wait = b[4]; if (F.i >= P.length - 1) { F.i = 0; g.position.set(P[0][0], P[0][1], P[0][2]); } a = P[F.i]; b = P[F.i + 1]; len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); }
      const u = clamp(F.s / len, 0, 1), dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], hl = Math.hypot(dx, dz) || 1;
      g.position.set(a[0] + dx * u, a[1] + dy * u, a[2] + dz * u);
      const k = 1 - Math.exp(-dt * (F.spd > 20 ? 1.2 : 2.2));
      g.rotation.y = angLerp(g.rotation.y, Math.atan2(-dx, -dz), k);
      g.rotation.x = lerp(g.rotation.x, Math.atan2(dy, hl) + (F.i === 17 ? .12 : 0), k);
    }
    S.landL.visible = F.spd > 15 || g.position.y > 1;
  },

  beats: [
    {
      title: { en: 'Hearing a drone before seeing it', pt: 'Ouvir um drone antes de o ver' },
      text: { en: 'UGV-1 and UGV-2 each estimate the bearing of the same buzzing. Where the two bearings cross is where the drone is. No radar needed for a first warning.', pt: 'O UGV-1 e o UGV-2 estimam, cada um, a direção do mesmo zumbido. Onde as duas direções se cruzam está o drone. Não é preciso radar para um primeiro aviso.' },
      cam: [[0, 86, 34], [0, 12, -112]], ctrl: true, ctrl2: true,
      enter() { const S = SCN.airbase; HOST.g.visible = true; placeRover(R1, -50, -64, Math.PI / 2); placeRover(R2, 55, -64, Math.PI / 2); S.w1.visible = S.w2.visible = true; this.a1 = this.a2 = Math.PI / 2; this.pt = 0; },
      exit() { const S = SCN.airbase; S.w1.visible = S.w2.visible = false; S.est.visible = false; },
      update(dt, t) {
        const S = SCN.airbase, k = ease(clamp(t / 12, 0, 1));
        HOST.g.position.set(lerp(-40, 10, k) + Math.sin(t * .6) * 1.5, 40 + Math.sin(t * 1.1) * .6, lerp(-260, -125, k)); HOST.g.rotation.y = t * .4;
        if ((this.pt += dt) > .45) { this.pt = 0; ping(HOST.g.position, 45, 1.8); }
        const b1 = bearingTo(R1.g.position, HOST.g.position), b2 = bearingTo(R2.g.position, HOST.g.position);
        this.a1 = angLerp(this.a1, b1 + (Math.random() - .5) * .02, 1 - Math.exp(-dt * 3)); this.a2 = angLerp(this.a2, b2 + (Math.random() - .5) * .02, 1 - Math.exp(-dt * 3));
        for (const [w, r, a] of [[S.w1, R1, this.a1], [S.w2, R2, this.a2]]) { w.userData.set(.08, 230); w.position.set(r.g.position.x, .2, r.g.position.z); w.rotation.y = a; }
        const p1 = R1.g.position, p2 = R2.g.position, d1x = Math.cos(this.a1), d1z = -Math.sin(this.a1), d2x = Math.cos(this.a2), d2z = -Math.sin(this.a2), den = d1x * d2z - d1z * d2x;
        if (t > 2 && Math.abs(den) > 1e-3) { const t1 = ((p2.x - p1.x) * d2z - (p2.z - p1.z) * d2x) / den; S.est.visible = true; S.est.position.set(p1.x + d1x * t1, .25, p1.z + d1z * t1); S.estLine.scale.y = HOST.g.position.y; this.beyond = -70 - S.est.position.z; }
      },
      read() { return [[{ en: 'UGV-1 bearing', pt: 'Direção UGV-1' }, `${Math.round(compass(this.a1 || 0))}°`], [{ en: 'UGV-2 bearing', pt: 'Direção UGV-2' }, `${Math.round(compass(this.a2 || 0))}°`], [{ en: 'Estimate', pt: 'Estimativa' }, this.beyond ? { en: `≈ ${Math.round(this.beyond)} m beyond the fence`, pt: `≈ ${Math.round(this.beyond)} m para lá da vedação` } : '…', true]]; }
    },
    {
      title: { en: 'Jammed or spoofed, still on patrol', pt: 'Bloqueado ou enganado, continua' },
      text: { en: 'Jamming silences GPS and radio inside the red zone: UGV-1 navigates on cameras, LiDAR and IMU, and alerts wait on board until the link returns. Spoofing is subtler: a fake GPS signal drags the position away, until UGV-1 notices GPS disagreeing with what it sees and stops trusting it.', pt: 'A interferência cala o GPS e o rádio na zona vermelha: o UGV-1 navega com câmaras, LiDAR e IMU, e os alertas esperam no robô até a ligação voltar. A falsificação é mais subtil: um sinal GPS falso arrasta a posição, até o UGV-1 notar que o GPS não bate com o que vê e deixar de confiar nele.' },
      cam: [[12, 88, 18], [-45, 0, -47]], ctrl: true,
      controls() { const S = SCN.airbase, J = S.jam; const leg = [{ c: '#e6eef0', l: { en: 'real path', pt: 'caminho real' } }, { c: '#8fe3cf', l: { en: 'where UGV-1 thinks it is', pt: 'onde o UGV-1 acha que está' } }]; if (J.mode === 'spoof') leg.push({ c: '#ff6b5b', l: { en: 'what the fake GPS says', pt: 'o que diz o GPS falso' } });
        return [{ k: 'seg', items: [{ v: 'off', l: { en: 'Normal', pt: 'Normal' } }, { v: 'jam', l: { en: 'Jamming', pt: 'Interferência' } }, { v: 'spoof', l: { en: 'Spoofing', pt: 'Falsificação' } }], get: () => J.mode, set: v => { J.mode = v; J.spoof.set(0, 0, 0); J.rejected = false; S.trG.reset(); S.dome.visible = v !== 'off'; S.domeL.show = v !== 'off'; setLabel(S.domeL, v === 'spoof' ? { en: 'Fake GPS signal', pt: 'Sinal GPS falso' } : { en: 'No GPS, no radio', pt: 'Sem GPS nem rádio' }, 'alert'); S.trG.p.visible = v === 'spoof'; } },
          { k: 'legend', items: leg }]; },
      enter() { const S = SCN.airbase, J = S.jam; S.mJ.reset(0, 1); S.jc.reset(); J.err.set(.05, 0, .05); J.q = 0; J.spoof.set(0, 0, 0); J.rejected = false; [S.trT, S.trE, S.trG].forEach(t => t.reset()); S.trT.p.visible = S.trE.p.visible = true; S.trG.p.visible = J.mode === 'spoof'; S.dome.visible = J.mode !== 'off'; S.domeL.show = J.mode !== 'off'; this.tt = 0; },
      exit() { const S = SCN.airbase; S.trT.p.visible = S.trE.p.visible = S.trG.p.visible = false; S.dome.visible = false; },
      update(dt) {
        const S = SCN.airbase, J = S.jam, m = S.mJ; m.step(dt); placeRover(R1, m.pos.x, m.pos.z, m.yaw);
        const inside = Math.hypot(m.pos.x + 45, m.pos.z + 47) < 30, den = J.mode === 'jam' && inside, spf = J.mode === 'spoof' && inside;
        this.den = den; this.spf = spf;
        if (den) { J.dir.applyAxisAngle(UP, (Math.random() - .5) * dt * 1.5); J.err.addScaledVector(J.dir, dt * .5); if (J.err.length() > 3.2) J.err.setLength(3.2); }
        else if (spf) {
          J.spoof.addScaledVector(J.sdir, dt * 1.5);
          if (!J.rejected) { J.err.lerp(tv.copy(J.spoof).multiplyScalar(.65), 1 - Math.exp(-dt * 3)); if (J.spoof.length() > 3.5) { J.rejected = true; toast({ en: 'GPS disagrees with vision by 3.5 m: spoofing suspected, GPS ignored, alert sent', pt: 'O GPS discorda da visão em 3,5 m: suspeita de falsificação, GPS ignorado, alerta enviado' }, true); } }
          else { J.err.multiplyScalar(Math.exp(-dt * 1.6)); if (J.err.length() < .15) J.err.set(.12, 0, .08); }
        } else {
          J.err.multiplyScalar(Math.exp(-dt * 2.5)); if (J.err.length() < .08) J.err.set(.06, 0, .05);
          J.spoof.multiplyScalar(Math.exp(-dt * 3)); if (J.spoof.length() < .2) J.rejected = false;
        }
        if (J.q > 0 && !den) { toast({ en: `Link back: ${J.q} alert${J.q > 1 ? 's' : ''} sent to the Station`, pt: `Ligação de volta: ${J.q} alerta${J.q > 1 ? 's' : ''} enviado${J.q > 1 ? 's' : ''} à Station` }); J.q = 0; }
        [[-30, -64], [-60, -30]].forEach(([x, z], i) => { if (simT - J.cool[i] > 6 && Math.hypot(m.pos.x - x, m.pos.z - z) < 3) { J.cool[i] = simT; if (den) { J.q++; toast({ en: 'Alert stored on the robot: no link', pt: 'Alerta guardado no robô: sem ligação' }, true); } else if (J.mode !== 'spoof') toast({ en: 'Alert sent to the Station', pt: 'Alerta enviado à Station' }); } });
        if ((this.tt += dt) > .08) { this.tt = 0; trailPush(S.trT, m.pos.x, .3, m.pos.z); trailPush(S.trE, m.pos.x + J.err.x, .35, m.pos.z + J.err.z); if (J.mode === 'spoof') trailPush(S.trG, m.pos.x + J.spoof.x, .4, m.pos.z + J.spoof.z); }
      },
      read() { const S = SCN.airbase, J = S.jam, d = !!this.den, sp = !!this.spf, e = J.err.length(), dec = v => v.toFixed(1).replace('.', lang === 'pt' ? ',' : '.');
        const gps = d ? { en: 'jammed', pt: 'bloqueado' } : sp ? (J.rejected ? { en: `fake, ${dec(J.spoof.length())} m off · ignored`, pt: `falso, ${dec(J.spoof.length())} m ao lado · ignorado` } : { en: 'fake · not yet detected', pt: 'falso · ainda não detetado' }) : { en: 'locked', pt: 'com sinal' };
        return [[{ en: 'GPS', pt: 'GPS' }, gps, d || sp], [{ en: 'Radio', pt: 'Rádio' }, d ? { en: 'down', pt: 'cortado' } : { en: 'up', pt: 'ligado' }, d], [{ en: 'Position by', pt: 'Posição por' }, d || (sp && J.rejected) ? { en: 'cameras + LiDAR + IMU', pt: 'câmaras + LiDAR + IMU' } : { en: 'GPS + vision', pt: 'GPS + visão' }], [{ en: 'Position error', pt: 'Erro de posição' }, `${dec(e)} m`, e > 1.5], [{ en: 'Alerts waiting', pt: 'Alertas em fila' }, String(J.q), J.q > 0]]; }
    },
    {
      title: { en: 'Watch, follow, report', pt: 'Observar, seguir, reportar' },
      text: { en: 'UAV-1 takes off and keeps the unknown drone in view from a safe distance, streaming video to the operator. The robots observe and report; people decide what happens next.', pt: 'O UAV-1 descola e mantém o drone desconhecido à vista, a uma distância segura, com vídeo para o operador. Os robôs observam e reportam; as pessoas decidem o resto.' },
      cam: [[56, 52, -48], [-6, 30, -112]], pip: true,
      controls() { return [{ k: 'log' }, { k: 'decide', items: [{ l: { en: 'Notify base security', pt: 'Avisar a segurança' }, out: { en: 'Base security notified with live video. UAV-1 keeps following at a safe distance.', pt: 'Segurança avisada com vídeo em direto. O UAV-1 continua a seguir a uma distância segura.' } }, { l: { en: 'Mark as authorised', pt: 'Marcar como autorizado' }, out: { en: 'Marked as an authorised flight and logged.', pt: 'Marcado como voo autorizado e registado.' } }] }, { k: 'btn', l: { en: 'Replay', pt: 'Repetir' }, on: () => restartBeat() }]; },
      enter() { HOST.g.visible = true; D1.g.position.set(0, .3, 72); D1.flying = false; this.F = {}; },
      exit() { D1.g.position.set(0, .3, 72); D1.flying = false; pipOn = false; },
      update(dt, t) {
        const F = this.F, once = (k, fn) => { if (!F[k]) { F[k] = true; fn(); } };
        HOST.g.position.set(10 - 35 * (1 - Math.cos(t * .12)), 38 + Math.sin(t * .9) * .8, -120 + Math.sin(t * .2) * 8); HOST.g.rotation.y = t * .5;
        once('a', () => { logLine(0, { en: 'UGV-1 + UGV-2: unknown drone ≈ 50 m beyond the south fence', pt: 'UGV-1 + UGV-2: drone desconhecido ≈ 50 m a sul da vedação' }, true); });
        if (t > 1) once('b', () => { logLine(1, { en: 'UAV-1 takes off to keep it in view', pt: 'UAV-1 descola para o manter à vista' }); D1.flying = true; });
        const follow = tv.copy(HOST.g.position).add(tv2.set(14, 5, 16));
        if (t > 1 && t < 4) D1.g.position.set(0, lerp(.3, 44, ease((t - 1) / 3)), 72);
        else if (t >= 4) D1.g.position.lerp(follow, 1 - Math.exp(-dt * (t < 9 ? .6 : 2)));
        if (t > 4) D1.g.rotation.y = angLerp(D1.g.rotation.y, bearingTo(D1.g.position, HOST.g.position), .05);
        if (t > 10) { pipOn = true; dcam.fov = 9; dcam.position.copy(D1.g.position); dcam.lookAt(HOST.g.position); }
        if (t > 12) once('c', () => { logLine(12, { en: 'UAV-1 tracking with video, 22 m away', pt: 'UAV-1 a seguir com vídeo, a 22 m' }); });
        if (t > 13) once('d', () => { logLine(13, { en: 'Waiting for the operator', pt: 'À espera do operador' }, true); decideReady = true; renderControls(); });
      }
    },
    {
      title: { en: 'Battery low: UGV-2 takes over', pt: 'Bateria fraca: o UGV-2 assume' },
      text: { en: 'At 15% UGV-1 heads back to its dock. Before it leaves, the Station stretches UGV-2\'s round over both sectors, so no stretch of fence goes unwatched. UAV-1 stays charged as a reserve.', pt: 'Aos 15% o UGV-1 regressa à doca. Antes de sair, a Station estica a ronda do UGV-2 aos dois setores, para nenhum troço da vedação ficar sem vigia. O UAV-1 fica carregado de reserva.' },
      cam: [[-30, 150, 46], [-20, 0, -58]], ctrl: true, ctrl2: true,
      controls() { return [{ k: 'legend', items: [{ c: '#8fe3cf', l: { en: 'covered by UGV-1', pt: 'coberto pelo UGV-1' } }, { c: '#86aef0', l: { en: 'covered by UGV-2', pt: 'coberto pelo UGV-2' } }] }, { k: 'log' }, { k: 'btn', l: { en: 'Replay', pt: 'Repetir' }, on: () => restartBeat() }]; },
      enter() {
        const S = SCN.airbase; this.F = {}; this.b1 = 17; this.b2 = 71; this.dock = false;
        this.p1 = new PathF([[-90, -64], [-140, -64], [-140, -56]], 4.5); placeRover(R1, -90, -64, Math.PI);
        this.p2 = new PathF([[150, -64], [-180, -64], [-180, -25], [180, -25], [180, -64], [60, -64]], 7);
        S.secW.visible = S.secE.visible = true; S.secW.material.color.set(MINT); this.handed = false;
        S.cpLast = S.cps.map(() => simT - R(0, 25)); this.gap = 0;
        setLabel(S.r1L, { en: 'UGV-1 · 17%', pt: 'UGV-1 · 17%' }); setLabel(S.r2L, { en: 'UGV-2 · east sector', pt: 'UGV-2 · setor este' });
      },
      exit() { const S = SCN.airbase; S.secW.visible = S.secE.visible = false; },
      update(dt, t) {
        const S = SCN.airbase, F = this.F, once = (k, fn) => { if (!F[k]) { F[k] = true; fn(); } };
        if (t > 1.2) once('a', () => { logLine(1, { en: 'UGV-1 battery at 15%: returning to its dock', pt: 'UGV-1 com 15% de bateria: a regressar à doca' }, true); });
        if (t > 2.4) once('b', () => { logLine(2, { en: 'Station stretches UGV-2\'s round over both sectors', pt: 'A Station estica a ronda do UGV-2 aos dois setores' }); this.handed = true; setLabel(S.r2L, { en: 'UGV-2 · both sectors', pt: 'UGV-2 · os dois setores' }); });
        if (t > 1.2) { this.p1.step(dt); placeRover(R1, this.p1.pos.x, this.p1.pos.z, this.p1.yaw); } else placeRover(R1, -90 - t * 3, -64, Math.PI);
        if (this.p1.done) once('c', () => { logLine(Math.round(t), { en: 'UGV-1 docked and charging; UAV-1 on standby at 100%', pt: 'UGV-1 na doca a carregar; UAV-1 de reserva a 100%' }); this.dock = true; });
        this.b1 = this.dock ? Math.min(100, this.b1 + dt * .9) : Math.max(15, this.b1 - dt * .15);
        this.b2 = Math.max(40, this.b2 - dt * .05);
        setLabel(S.r1L, this.dock ? { en: `UGV-1 · charging ${Math.round(this.b1)}%`, pt: `UGV-1 · a carregar ${Math.round(this.b1)}%` } : { en: `UGV-1 · ${Math.round(this.b1)}% · to dock`, pt: `UGV-1 · ${Math.round(this.b1)}% · para a doca` });
        if (!this.handed) placeRover(R2, 150, -64, Math.PI); else { this.p2.step(dt); placeRover(R2, this.p2.pos.x, this.p2.pos.z, this.p2.yaw); }
        if (this.handed) S.secW.material.color.lerp(tc.set(0x86aef0), 1 - Math.exp(-dt * 2));
        const R1x = R1.g.position.x, R2x = R2.g.position.x, onRoad = r => Math.abs(r.g.position.z + 64) < 4;
        S.cps.forEach((x, i) => { if ((onRoad(R2) && Math.abs(R2x - x) < 12) || (!this.dock && onRoad(R1) && Math.abs(R1x - x) < 12)) S.cpLast[i] = simT; });
        this.gap = Math.max(...S.cpLast.map(v => simT - v));
      },
      read() { return [[{ en: 'UGV-1 battery', pt: 'Bateria UGV-1' }, `${Math.round(this.b1 || 0)}%`, !this.dock], [{ en: 'UGV-2 battery', pt: 'Bateria UGV-2' }, `${Math.round(this.b2 || 0)}%`], [{ en: 'Longest unwatched stretch of fence', pt: 'Troço da vedação há mais tempo sem vigia' }, `${Math.round(this.gap || 0)} s`]]; }
    }
  ]
};
/* ---------- TRAINING: the FSP twin as a training ground ---------- */
const GREEN = 0x7dffb0;
const M0 = o => o.userData.orig || o.material;
const syncView = () => { $$('[data-tod]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.tod === todName))); $$('[data-wx]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.wx === weather))); };
SCN.lab = {
  id: 'lab', fog: .0022, shadow: [0, -20, 80],
  name: { en: 'Training', pt: 'Treino' },
  desc: { en: 'The FSP twin as a training ground: a grey-box twin where a patrol policy learns, gets attacked and is tested before anything ships.', pt: 'O gémeo FSP como campo de treino: um gémeo em blocos onde uma política de patrulha aprende, é atacada e é testada antes de qualquer atualização.' },
  build() {
    const S = this;
    const gridT = drawTex(512, 512, (x, w, h) => {
      x.fillStyle = '#2c3135'; x.fillRect(0, 0, w, h);
      x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = 2;
      for (let i = 1; i < 10; i++) { const p = i * w / 10; x.beginPath(); x.moveTo(p, 0); x.lineTo(p, h); x.moveTo(0, p); x.lineTo(w, p); x.stroke(); }
      x.strokeStyle = 'rgba(242,194,58,.32)'; x.lineWidth = 3; x.strokeRect(1.5, 1.5, w - 3, h - 3);
    });
    slab(mat('labFloor', { color: 0xffffff, map: gridT, roughness: .8, metalness: .05 }), 700, 700, 0, 0, 0, .12, 10);
    S.cm = new T.MeshStandardMaterial({ color: 0x9aa1a6, roughness: .72, metalness: .05 });
    const cg = boxUV(rbox(12.2, 2.6, 2.44, .05), 12.2, 2.6, 2.44, 1 / 4.88), cl = [];
    for (const zc of [-8, 8]) for (const sd of [-1, 1]) for (let i = 0; i < 4; i++) cl.push({ x: -18.3 + i * 12.2, y: 1.3, z: zc + sd * 3.9 });
    for (const [x, z, n] of [[31, -36, 2], [31, -33.5, 1], [-10, -30, 1]]) for (let k = 0; k < n; k++) cl.push({ x, y: 1.3 + k * 2.6, z });
    inst(cg, S.cm, cl, .16);
    const line = (x, z, c) => put(new T.PlaneGeometry(.35, 5.2).rotateX(-Math.PI / 2), glow(c, 1.4), x, .03, z, .3, { cast: false, nolidar: true });
    for (const zc of [-8, 8]) { line(-23.5, zc, ACCENT_Y); line(23, zc, GREEN); }
    fence([[-46, -46], [46, -46]], 2.4, 3);
    pads([[46, 6]]);
    /* beat 1: a second, grey rover that only learned from clean demonstrations */
    S.ghost = makeRover(); S.ghost.g.visible = false; ROVERS.push(S.ghost);
    const gm = new T.MeshStandardMaterial({ color: 0x7f8a90, roughness: .55, metalness: .25 });
    S.ghost.g.traverse(o => { if (o.isMesh && !o.userData.keep) o.material = gm; });
    S.ghost.halo.material = S.ghost.halo.material.clone(); S.ghost.halo.material.color.set(0x9aa4aa);
    S.gL = label({ en: 'clean demos only', pt: 'só demonstrações limpas' }, S.ghost.g, 'lab-1', '', 2.7);
    S.aL = label({ en: 'UGV-1 · with recovery data', pt: 'UGV-1 · com dados de recuperação' }, R1.g, 'lab-1', 'small', 2.7);
    S.agents = [{ r: S.ghost, zc: -8, good: false }, { r: R1, zc: 8, good: true }];
    /* beat 2: intruder attempts */
    S.tries = [];
    for (let i = 0; i < 14; i++) {
      const m = put(new T.CapsuleGeometry(.28, 1.1, 4, 10), new T.MeshStandardMaterial({ color: 0xd9483b, roughness: .6, emissive: 0xff2a18, emissiveIntensity: .9 }), 0, 1, -70, .9, { nolidar: true });
      const lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(6), 3));
      const ln = new T.Line(lg, new T.LineBasicMaterial({ color: 0xff7a6b, transparent: true, opacity: .8 })); G.add(ln);
      m.visible = ln.visible = false; S.tries.push({ m, ln, on: false });
    }
    S.blindL = label({ en: 'blind spot', pt: 'ângulo morto' }, P3(31, 6.5, -36), 'lab-2', 'alert');
    /* beat 4: the false alarm and its variations */
    S.bag = put(new T.SphereGeometry(.42, 14, 10).scale(1.1, .75, .8), new T.MeshStandardMaterial({ color: 0xe8e8e2, roughness: .5 }), 2, 1.3, -46.5, .3, { nolidar: true });
    S.bagL = label({ en: 'field clip · 02:14', pt: 'clipe de campo · 02:14' }, S.bag, 'lab-4', 'alert', 1);
    S.vars = [];
    const VC = [0xe8e8e2, 0x26292c, 0x3a5d8f, 0x9aa1a6, 0xd8d1b8];
    for (let i = 0; i < 48; i++) {
      const m = put(new T.SphereGeometry(.34, 12, 8).scale(R(.8, 1.4), R(.55, .9), R(.7, 1)), new T.MeshStandardMaterial({ color: VC[i % 5], roughness: .5, transparent: true, opacity: .9 }), R(-34, 34), R(.25, 2.2), R(-54, -47.5), .3, { nolidar: true });
      m.rotation.set(R(0, 3), R(0, 3), 0); m.visible = false; S.vars.push(m);
    }
    /* beat 5: ground station, the case to find, and radio links */
    put(new T.CylinderGeometry(.06, .08, 4.2, 10), STEEL(), -45, 2.1, 8, .2);
    put(rbox(.9, .5, .6, .06), mat('accY'), -45, .25, 8, .5);
    put(new T.SphereGeometry(.12, 10, 8), glow(ACCENT_Y, 3), -45, 4.3, 8, .6, { cast: false, nolidar: true });
    S.case = put(rbox(.7, .45, .5, .06), mat('case', { color: 0xf07a2a, roughness: .5 }), -46, .23, 44, .5);
    S.caseL = label({ en: 'target: orange case', pt: 'alvo: mala laranja' }, S.case, 'lab-5', '', 1.2);
    const mkL = (n, c, o) => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(new Float32Array(n * 6), 3)); const l = new T.LineSegments(g, new T.LineBasicMaterial({ color: c, transparent: true, opacity: o, fog: false })); l.visible = false; l.frustumCulled = false; fx.add(l); return l; };
    S.baseLn = mkL(4, ACCENT_Y, .7); S.peerLn = mkL(6, MINT, .85);
    S.lamps = [];
  },
  enter() { D1.g.position.set(46, .3, 6); D1.g.rotation.y = Math.PI; },
  exit() { this.ghost.g.visible = false; },
  ambient() {},
  overview: [[70, 80, 70], [0, 0, -16]],
  resetAgent(a) { a.x = -22.5; a.z = a.zc + R(-.5, .5); a.yaw = R(.06, .16) * (rand() < .5 ? 1 : -1); a.wait = 0; a.ph = R(0, 6); },
  beats: [
    {
      title: { en: 'Closed loop, not open loop', pt: 'Ciclo fechado, não só ciclo aberto' },
      text: { en: 'A planner can score well on recorded frames and still fail when it drives: each small error shows it a view it never saw, and the errors compound. Grey learned only from clean demonstrations. Amber also learned from deliberate pushes in the twin, so it knows how to recover. A published robotics hackathon write-up hit this: 0 of 4 goals in closed loop.', pt: 'Um planeador pode ter boa nota em imagens gravadas e falhar a conduzir: cada pequeno erro mostra-lhe uma vista que nunca viu, e os erros acumulam. O cinzento aprendeu só com demonstrações limpas. O âmbar também aprendeu com empurrões propositados no gémeo, por isso sabe recuperar. Um relato público de um hackathon de robótica encontrou isto: 0 em 4 no ciclo fechado.' },
      cam: [[-6, 30, 38], [0, 0, -1]], ctrl: true,
      controls() { const S = SCN.lab; return [{ k: 'btn', l: { en: 'Push both off course', pt: 'Desviar os dois' }, on: () => S.agents.forEach(a => { if (!a.wait) { a.yaw += (rand() < .5 ? -1 : 1) * .32; a.z += R(-.5, .5); } }) },
        { k: 'legend', items: [{ c: '#9aa4aa', l: { en: 'clean demos only', pt: 'só demonstrações limpas' } }, { c: '#f2c23a', l: { en: 'with recovery data', pt: 'com dados de recuperação' } }] }]; },
      enter() { const S = SCN.lab; S.ghost.g.visible = true; S.agents.forEach(a => { a.goals = a.hits = 0; S.resetAgent(a); placeRover(a.r, a.x, a.z, a.yaw); }); },
      exit() { SCN.lab.ghost.g.visible = false; },
      update(dt) {
        const S = SCN.lab;
        for (const a of S.agents) {
          if (a.wait > 0) { a.wait -= dt; if (a.wait <= 0) S.resetAgent(a); placeRover(a.r, a.x, a.z, a.yaw); continue; }
          if (a.good) { const tgt = clamp(.5 * (a.z - a.zc), -.55, .55); a.yaw += (tgt - a.yaw) * 2.4 * dt; }
          else a.yaw += (Math.sign(a.yaw || 1) * .05 + .08 * Math.sin(simT * 1.7 + a.ph)) * dt;
          a.x += Math.cos(a.yaw) * 3 * dt; a.z -= Math.sin(a.yaw) * 3 * dt;
          if (Math.abs(a.z - a.zc) > 1.9) { a.hits++; a.wait = 1.4; ping(tv.set(a.x, .2, a.z), 5, 1.1, CORAL); }
          else if (a.x > 22.5) { a.goals++; a.wait = 1; ping(tv.set(a.x, .2, a.z), 5, 1.1, GREEN); }
          placeRover(a.r, a.x, a.z, a.yaw);
        }
      },
      read() { const [g, a] = SCN.lab.agents; return [[{ en: 'Clean demos only', pt: 'Só demonstrações limpas' }, { en: `${g.goals} at goal · ${g.hits} crashed`, pt: `${g.goals} na meta · ${g.hits} colisões` }, g.hits > g.goals], [{ en: 'With recovery data', pt: 'Com dados de recuperação' }, { en: `${a.goals} at goal · ${a.hits} crashed`, pt: `${a.goals} na meta · ${a.hits} colisões` }]]; }
    },
    {
      title: { en: 'A red team that learns', pt: 'Uma equipa vermelha que aprende' },
      text: { en: 'The twin can red-team a site. Here the intruders are learning agents too: over training rounds they find the blind spot behind the stacks, and then the patrol learns to cover it. Each side trains against the other, as in self-play.', pt: 'O gémeo pode fazer red team a um local. Aqui os intrusos também são agentes que aprendem: ao longo das rondas de treino encontram o ângulo morto atrás das pilhas, e depois a patrulha aprende a cobri-lo. Cada lado treina contra o outro, como em self-play.' },
      cam: [[12, 46, -4], [8, 0, -44]], ctrl: true,
      controls() { const S = SCN.lab; return [{ k: 'range', l: { en: 'Training rounds', pt: 'Rondas de treino' }, ends: [{ en: '0', pt: '0' }, { en: '200', pt: '200' }], get: () => S.round, set: v => { S.round = v; } }]; },
      enter() { const S = SCN.lab; S.round = 0; this.sp = 0; this.px = -38; this.dir = 1; placeRover(R1, -38, -41, 0); },
      exit() { SCN.lab.tries.forEach(t => { t.on = false; t.m.visible = t.ln.visible = false; }); },
      update(dt) {
        const S = SCN.lab, r = S.round, pp = .8 * sstep(.05, .45, r), xmax = lerp(18, 44, sstep(.5, .9, r));
        this.px += this.dir * 5 * dt;
        if (this.px > xmax) { this.px = xmax; this.dir = -1; } if (this.px < -40) { this.px = -40; this.dir = 1; }
        if (r > .5 && rand() < dt * .25) this.dir *= -1;
        placeRover(R1, this.px, -41, this.dir > 0 ? 0 : Math.PI);
        if ((this.sp += dt) > .45) {
          this.sp = 0; const t = S.tries.find(q => !q.on);
          if (t) { t.on = true; t.x = rand() < pp ? 34 + R(-4, 4) : R(-42, 42); t.breach = rand() < (t.x > xmax - 2 ? .85 : .1); t.z = -72; t.end = 0; t.m.visible = t.ln.visible = true; M0(t.m).color.set(0xd9483b); M0(t.m).emissiveIntensity = .9; t.ln.material.opacity = .8; }
        }
        for (const t of S.tries) if (t.on) {
          if (!t.end) { t.z += 10 * dt; if (t.z >= -46.8) { t.end = 1; ping(tv.set(t.x, .2, -46), t.breach ? 6 : 4, 1.2, t.breach ? CORAL : ACCENT_Y); if (!t.breach) { M0(t.m).color.set(0x5b6368); M0(t.m).emissiveIntensity = 0; } } }
          else { t.end += dt; if (t.breach && t.z < -40) t.z += 6 * dt; t.ln.material.opacity = Math.max(0, .8 - t.end * .3); if (t.end > 2.5) { t.on = false; t.m.visible = t.ln.visible = false; } }
          t.m.position.set(t.x, 1, t.z);
          const a = t.ln.geometry.attributes.position; a.setXYZ(0, t.x, .1, -72); a.setXYZ(1, t.x, .1, t.z); a.needsUpdate = true;
        }
        S.blindL.show = r < .9;
        const frac = Math.max(0, 42 - (xmax - 2)) / 84, pbU = frac * .85 + (1 - frac) * .1, pbP = 30 > xmax - 2 ? .85 : .1;
        this.rate = pp * pbP + (1 - pp) * pbU; this.pp = pp; this.ad = r > .5;
      },
      read() { const r = SCN.lab.round, b = this.rate || 0; return [[{ en: 'Round', pt: 'Ronda' }, String(Math.round(r * 200))], [{ en: 'Intruders cross', pt: 'Os intrusos passam' }, (this.pp || 0) > .4 ? { en: 'at the blind spot', pt: 'no ângulo morto' } : { en: 'anywhere', pt: 'em qualquer sítio' }, (this.pp || 0) > .4 && !this.ad], [{ en: 'Breach rate (simulated)', pt: 'Taxa de intrusão (simulada)' }, `${Math.round(b * 100)}%`, b > .3], [{ en: 'Patrol', pt: 'Patrulha' }, this.ad ? { en: 'covers the stacks, varies timing', pt: 'cobre as pilhas, varia o ritmo' } : { en: 'fixed sweep', pt: 'varrimento fixo' }]]; }
    },
    {
      title: { en: 'A thousand nights before the first one', pt: 'Mil noites antes da primeira' },
      text: { en: 'Every episode changes the light, the weather, the surfaces and where people stand, so the first real night on site is not the first night the model has seen. A world model can repaint the same simulated geometry to look real, the appearance side of sim-to-real, while the physics stays exact.', pt: 'Cada episódio muda a luz, o tempo, as superfícies e onde estão as pessoas, por isso a primeira noite real no local não é a primeira noite que o modelo vê. Um modelo do mundo pode repintar a mesma geometria simulada para parecer real, o lado da aparência do sim-to-real, enquanto a física continua exata.' },
      cam: [[-34, 15, 30], [-4, 1, 6]], ctrl: true,
      enter() { this.saved = { tod: todName, wx: weather }; this.t = 9; this.ep = 1180; this.now = null; PER.g.visible = true; },
      exit() { const S = SCN.lab; PER.g.visible = false; S.cm.map = S.cm.normalMap = null; S.cm.color.set(0x9aa1a6); S.cm.needsUpdate = true; const v = this.saved; if (v) { weather = v.wx; setTod(v.tod, true); scene.fog.density = S.fog + wxFog(); setWet(weather === 'rain'); rainLines.visible = weather === 'rain' && sensor !== 'lidar'; applyTod(); bakeEnv(); syncView(); } },
      update(dt) {
        const S = SCN.lab;
        if ((this.t += dt) < 1.8) return;
        this.t = 0; this.ep += 48 + Math.floor(rand() * 40);
        const tod = ['night', 'dusk', 'day'][Math.floor(rand() * 3)], wx = ['clear', 'clear', 'fog', 'rain'][Math.floor(rand() * 4)], look = rand() < .55;
        weather = wx; setTod(tod, true); scene.fog.density = S.fog + wxFog(); setWet(wx === 'rain'); rainLines.visible = wx === 'rain' && sensor !== 'lidar'; applyTod(); bakeEnv(); syncView();
        S.cm.map = look ? grimeT() : null; S.cm.normalMap = look ? ribsN() : null; S.cm.color.set(look ? [0x8a3b2e, 0x2f5b7a, 0x3e6b4f, 0xb5652a, 0x6d7275][Math.floor(rand() * 5)] : 0x9aa1a6); S.cm.needsUpdate = true;
        PER.g.position.set(R(-30, 20), 0, 8 + R(-1.5, 1.5)); PER.g.rotation.y = R(0, 6.28); walk(PER, R(0, 6), .4);
        placeRover(R1, R(-34, -10), 8 + R(-.8, .8), R(-.25, .25));
        this.now = { tod, wx, look };
      },
      read() {
        const n = this.now, T2 = { night: { en: 'night', pt: 'noite' }, dusk: { en: 'dusk', pt: 'ocaso' }, day: { en: 'day', pt: 'dia' }, clear: { en: 'clear', pt: 'limpo' }, fog: { en: 'fog', pt: 'nevoeiro' }, rain: { en: 'rain', pt: 'chuva' } };
        return [[{ en: 'Episodes so far', pt: 'Episódios até agora' }, (this.ep || 0).toLocaleString(lang === 'pt' ? 'pt-PT' : 'en-GB')],
          [{ en: 'This one', pt: 'Este' }, n ? `${tr(T2[n.tod])} · ${tr(T2[n.wx])} · ${tr(n.look ? { en: 'repainted', pt: 'repintado' } : { en: 'grey box', pt: 'blocos' })}` : '…']];
      }
    },
    {
      title: { en: 'Planned: every field clip becomes a lesson', pt: 'Planeado: cada clipe de campo vira uma lição' },
      text: { en: 'Planned loop, not yet running on a real fleet. When an operator marks a false alarm, the twin would rebuild that moment, multiply it, and the model would retrain on the site\'s own server. Real field frames (none yet) and past mistakes would have to pass before an update reaches the fleet. Only weights would leave the site.', pt: 'Ciclo planeado, ainda não a correr numa frota real. Quando um operador marca um falso alarme, o gémeo reconstruiria esse momento, multiplicá-lo-ia, e o modelo voltaria a treinar no servidor do próprio local. Imagens reais de campo (ainda nenhuma) e erros passados teriam de passar antes de uma atualização chegar à frota. Só os pesos sairiam do local.' },
      cam: [[16, 10, -30], [2, 1, -47]], ctrl: true,
      controls() { return [{ k: 'log' }, { k: 'btn', l: { en: 'Replay', pt: 'Repetir' }, on: () => restartBeat() }]; },
      enter() { const S = SCN.lab; this.F = {}; this.nv = 0; this.gate = 0; S.bag.visible = true; S.vars.forEach(v => { v.visible = false; M0(v).color.copy(v.userData.c0 || (v.userData.c0 = M0(v).color.clone())); }); placeRover(R1, 2, -40, Math.PI / 2); D1.flying = true; D1.g.position.set(9, 6, -42); },
      exit() { const S = SCN.lab; S.vars.forEach(v => { v.visible = false; }); D1.flying = false; D1.g.position.set(46, .3, 6); },
      update(dt, t) {
        const S = SCN.lab, F = this.F, once = (k, fn) => { if (!F[k]) { F[k] = true; fn(); } };
        D1.g.position.set(9 + Math.sin(t * .6) * .3, 6 + Math.sin(t * 1.1) * .15, -42);
        S.bag.position.y = 1.3 + Math.sin(t * 2.3) * .08; S.bag.rotation.z = Math.sin(t * 1.7) * .3;
        once('a', () => logLine(0, { en: 'Flight recorder: "person at the north fence", 02:14', pt: 'Registador de voo: "pessoa na vedação norte", 02:14' }, true));
        if (t > 3) once('b', () => logLine(3, { en: 'Operator: a plastic bag, not a threat. Marked as a false alarm', pt: 'Operador: um saco de plástico, não é ameaça. Marcado como falso alarme' }));
        if (t > 5.5) once('c', () => logLine(5, { en: 'The twin rebuilds the moment from the recording and the site map', pt: 'O gémeo reconstrói o momento a partir da gravação e do mapa do local' }));
        if (t > 7.5) once('d', () => logLine(7, { en: '400 variations: wind, light, distance, colour, rain', pt: '400 variações: vento, luz, distância, cor, chuva' }));
        if (t > 7.5) { const k = Math.min(S.vars.length, Math.floor((t - 7.5) * 16)); S.vars.forEach((v, i) => { v.visible = i < k; }); this.nv = Math.min(400, Math.floor((t - 7.5) * 133)); }
        if (t > 10.5) once('e', () => logLine(10, { en: 'A larger teacher labels them; the 4B student retrains on site in under two hours', pt: 'Um professor maior rotula-as; o aluno de 4B volta a treinar no local em menos de duas horas' }));
        if (t > 13.5) { once('f', () => logLine(13, { en: 'Gate (illustration, simulated cases only): variations replayed in the twin before any update', pt: 'Porta (ilustração, só casos simulados): variações repetidas no gémeo antes de qualquer atualização' })); const k = Math.floor((t - 13.5) * 20); S.vars.forEach((v, i) => { if (i < k) M0(v).color.set(i % 23 === 7 ? ACCENT_Y : GREEN); }); this.gate = Math.min(1, (t - 13.5) / 2.4); }
        if (t > 16.5) once('g', () => logLine(16, { en: 'Illustration. A signed weight update is not what this scene does. The trained patrol is the other tab.', pt: 'Ilustração. Uma atualização de pesos assinada não é o que esta cena faz. A patrulha treinada está no outro separador.' }));
      },
      read() { const g = this.gate || 0; return [[{ en: 'Variations', pt: 'Variações' }, String(this.nv || 0)], [{ en: 'Regression gate', pt: 'Porta de regressão' }, g <= 0 ? { en: 'waiting', pt: 'à espera' } : g < 1 ? { en: 'running…', pt: 'a correr…' } : { en: 'illustration: all variations replayed (sim only)', pt: 'ilustração: todas as variações repetidas (só simulação)' }], [{ en: 'Student model', pt: 'Modelo aluno' }, { en: 'small model for the robot\'s edge computer', pt: 'modelo pequeno para o computador de bordo' }]]; }
    },
    {
      title: { en: 'One brain, many bodies', pt: 'Um cérebro, muitos corpos' },
      text: { en: 'A mixed fleet can keep working with no GPS and no network: ground robots search, a drone confirms, a humanoid acknowledges. Here the link to the base drops at the start and the robots carry on over a peer radio link (a simulated assumption). Patrol skills trained once in the twin are meant to run on every body.', pt: 'Uma frota mista pode continuar a trabalhar sem GPS nem rede: os robôs terrestres procuram, um drone confirma, um humanoide reconhece. Aqui a ligação à base cai logo no início e os robôs continuam por um rádio entre eles (um pressuposto simulado). As competências de patrulha treinadas uma vez no gémeo destinam-se a correr em todos os corpos.' },
      cam: [[-30, 17, 58], [-47, 0, 37]], ctrl: true,
      controls() { return [{ k: 'log' }, { k: 'btn', l: { en: 'Replay', pt: 'Repetir' }, on: () => restartBeat() }]; },
      enter() {
        const S = SCN.lab; this.F = {}; this.found = 0; this.link = true;
        R2.g.visible = true; HUM.g.visible = true; placeRover(R1, -62, 22, Math.PI / 2); placeRover(R2, -30, 22, Math.PI / 2);
        D1.flying = false; D1.g.position.set(-38, .3, 18); HUM.g.position.set(-52, 0, 28); HUM.g.rotation.y = 0;
        this.w1 = [[-62, 40], [-52, 46]]; this.w2 = [[-38, 34], [-44.5, 41.5]]; S.baseLn.visible = S.peerLn.visible = true;
      },
      exit() { const S = SCN.lab; R2.g.visible = false; HUM.g.visible = false; S.baseLn.visible = S.peerLn.visible = false; D1.flying = false; D1.g.position.set(46, .3, 6); },
      update(dt, t) {
        const S = SCN.lab, F = this.F, once = (k, fn) => { if (!F[k]) { F[k] = true; fn(); } };
        const go = (r, wps, sp) => { const p = r.g.position; if (!wps.length) return true; const [x, z] = wps[0], dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz); if (d < .3) { wps.shift(); return !wps.length; } const st = Math.min(d, sp * dt); placeRover(r, p.x + dx / d * st, p.z + dz / d * st, angLerp(r.g.rotation.y, Math.atan2(-dz, dx), .15)); return false; };
        once('a', () => logLine(0, { en: 'Station sends one task: find the orange case', pt: 'A estação envia uma tarefa: encontrar a mala laranja' }));
        if (t > 2.5) once('b', () => { this.link = false; S.baseLn.visible = false; ping(tv.set(-45, .2, 8), 30, 1.6, CORAL); logLine(2, { en: 'Link to the base lost. No GPS. Robots switch to peer radio', pt: 'Ligação à base perdida. Sem GPS. Os robôs passam a rádio entre eles' }, true); });
        if (t > 2.5) {
          go(R1, this.w1, 3);
          if (go(R2, this.w2, 3)) once('c', () => { this.found = t; ping(tv.set(-46, .2, 44), 8, 1.4, GREEN); logLine(t, { en: 'UGV-2: case found. The others converge on it', pt: 'UGV-2: mala encontrada. Os outros convergem' }); this.w1 = [[-50.5, 41]]; });
        }
        if (this.found && t > this.found + .5) {
          once('d', () => { D1.flying = true; logLine(t, { en: 'UAV-1 takes off to confirm from above', pt: 'O UAV-1 descola para confirmar de cima' }); });
          const u = clamp((t - this.found - .5) / 4, 0, 1), e = ease(u);
          D1.g.position.set(lerp(-38, -46, e), lerp(.3, 7, ease(Math.min(1, u * 1.6))) + Math.sin(t * 1.3) * .08 * u, lerp(18, 41.5, e));
          if (u >= 1) once('e', () => logLine(t, { en: 'UAV-1 confirms: orange case, nobody near it', pt: 'UAV-1 confirma: mala laranja, ninguém por perto' }));
        }
        let wave = 0;
        if (this.found && t > this.found + 1) {
          const p = HUM.g.position, dx = -47.6 - p.x, dz = 42.5 - p.z, d = Math.hypot(dx, dz);
          if (d > .15) { const st = Math.min(d, 1.15 * dt); p.x += dx / d * st; p.z += dz / d * st; HUM.g.rotation.y = angLerp(HUM.g.rotation.y, Math.atan2(-dz, dx), .1); humPose(HUM, t, .45); }
          else { once('f', () => logLine(t, { en: 'Humanoid acknowledges. Task done without GPS or a network', pt: 'O humanoide reconhece. Tarefa feita sem GPS nem rede' })); wave = Math.min(1, (t - (F.ft || (F.ft = t))) * 2); humPose(HUM, 0, 0, wave); }
        } else humPose(HUM, 0, 0);
        const N = [R1.g.position, R2.g.position, D1.g.position, HUM.g.position], b = S.baseLn.geometry.attributes.position, q = S.peerLn.geometry.attributes.position;
        N.forEach((n, i) => { b.setXYZ(i * 2, -45, 4.3, 8); b.setXYZ(i * 2 + 1, n.x, n.y + 1.2, n.z); }); b.needsUpdate = true;
        let k = 0, inRange = 0; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) { const on = !this.link && N[i].distanceTo(N[j]) < 26; if (on) inRange++; q.setXYZ(k * 2, N[i].x, on ? N[i].y + 1.2 : -99, N[i].z); q.setXYZ(k * 2 + 1, N[j].x, on ? N[j].y + 1.2 : -99, N[j].z); k++; } q.needsUpdate = true;
        this.inRange = inRange;
      },
      read() { return [[{ en: 'Link to base', pt: 'Ligação à base' }, this.link === false ? { en: 'lost', pt: 'perdida' } : { en: 'up', pt: 'ativa' }, this.link === false], [{ en: 'GPS', pt: 'GPS' }, { en: 'none', pt: 'nenhum' }], [{ en: 'Peer radio links', pt: 'Ligações rádio entre robôs' }, String(this.inRange || 0)]]; }
    }
  ]
};
/* ---------- living world: motion cues, lights, wind, clouds ---------- */
const ROVERS = [R1, R2];
SCN.forest.ground = (x, z) => Math.abs(z - rz(x)) < 4.6 ? hr(x) : hF(x, z);
const kinD = new T.Vector3();
function kin(o, dt) {
  kinD.copy(o.g.position).sub(o.last); o.last.copy(o.g.position);
  const jump = kinD.lengthSq() > 9;
  if (jump || dt <= 0) { o.vel.set(0, 0, 0); o.spd = 0; return 0; }
  o.vel.lerp(kinD.divideScalar(dt), 1 - Math.exp(-dt * 6)); o.spd = o.vel.length();
  const y = o.g.rotation.y; return (kinD.x * Math.cos(y) - kinD.z * Math.sin(y)) * dt;
}
function worldStep(dt) {
  const k = 1 - Math.exp(-dt * 5), gf = cur && cur.sc.ground;
  for (const r of ROVERS) {
    const sd = kin(r, dt), a = r.spd0 == null ? 0 : (r.spd - r.spd0) / Math.max(dt, 1e-3); r.spd0 = r.spd;
    if (Math.abs(sd) < 3 && sd !== 0) { r.wheels.forEach(w => { w.rotation.z -= sd / .21; }); r.trackOff += sd / 1.45; if (r.g.visible) r.setCleats(r.trackOff); }
    let px = 0, rx = 0;
    if (gf && r.g.visible) {
      const p = r.g.position, y = r.g.rotation.y, c = Math.cos(y), s = Math.sin(y);
      px = Math.atan2(gf(p.x + c * 1.1, p.z - s * 1.1) - gf(p.x - c * 1.1, p.z + s * 1.1), 2.2);
      rx = -Math.atan2(gf(p.x + s * .8, p.z + c * .8) - gf(p.x - s * .8, p.z - c * .8), 1.6);
    }
    px += clamp(a * .01, -.04, .04);
    r.g.rotation.z = lerp(r.g.rotation.z, px, k); r.g.rotation.x = lerp(r.g.rotation.x, rx, k);
  }
  for (const d of [D1, HOST]) {
    kin(d, dt);
    if (!d.g.visible) continue;
    const y = d.g.rotation.y, vf = d.vel.x * Math.cos(y) - d.vel.z * Math.sin(y), vs = d.vel.x * Math.sin(y) + d.vel.z * Math.cos(y);
    const kk = 1 - Math.exp(-dt * 4);
    d.g.rotation.z = lerp(d.g.rotation.z, d.flying || d === HOST ? -clamp(vf * .03, -.32, .32) : 0, kk);
    d.g.rotation.x = lerp(d.g.rotation.x, d.flying || d === HOST ? clamp(vs * .03, -.32, .32) : 0, kk);
  }
  /* headlights: on at night; in night IR they act as the infrared illuminator */
  const lam = todNow.lamps, ir = sensor === 'ir', see = sensor === 'camera' || ir;
  for (const r of ROVERS) {
    r.head.intensity = see ? (ir ? 780 * Math.max(lam, .3) : 150 * lam) : 0; r.head.angle = ir ? .8 : .52;
    r.cone.visible = see && !ir && lam > .05 && !(r === R1 && active === pov);
  }
  coneMat.uniforms.uO.value = lam * (weather === 'fog' ? .1 : weather === 'rain' ? .06 : .04);
  if (MAT.halo) MAT.halo.opacity = see ? lam * (weather === 'fog' ? .75 : weather === 'rain' ? .5 : .22) * (ir ? .5 : 1) : 0;
  windU.uWT.value = simT; windU.uWind.value = weather === 'rain' ? 1.9 : weather === 'fog' ? .45 : 1;
  skyU.uTime.value = simT;
}
/* ---------- spatial sound: all synthesised, off until the user turns it on ---------- */
const AU = { on: false, C: null, s: null, chimeT: 0 };
function auInit() {
  const C = new (window.AudioContext || window.webkitAudioContext)(); AU.C = C;
  const master = C.createGain(); master.gain.value = 0;
  const comp = C.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
  master.connect(comp); comp.connect(C.destination); AU.master = master;
  const buf = (sec, fill) => { const n = Math.floor(C.sampleRate * sec), b = C.createBuffer(1, n, C.sampleRate); fill(b.getChannelData(0), n, C.sampleRate); return b; };
  const white = buf(2, d => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; });
  const brown = buf(4, (d, n) => { let l = 0; for (let i = 0; i < n; i++) { l = (l + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } const e = d[n - 1] - d[0]; for (let i = 0; i < n; i++) d[i] -= e * i / (n - 1); });
  const crackle = buf(3, (d, n, sr) => { let i = 0; while (i < n) { i += Math.floor(sr * (.004 + Math.random() * .07)); const L = Math.floor(sr * (.002 + Math.random() * .012)), A = Math.random() ** 2; for (let k = 0; k < L && i + k < n; k++) d[i + k] += (Math.random() * 2 - 1) * A * Math.exp(-k / (L * .25)); } });
  const loop = b => { const s = C.createBufferSource(); s.buffer = b; s.loop = true; s.start(0, Math.random() * b.duration); return s; };
  const filt = (type, f, q = .7) => { const b = C.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = v => { const g = C.createGain(); g.gain.value = v; return g; };
  const osc = (type, f, g, to) => { const o = C.createOscillator(); o.type = type; o.frequency.value = f; const gg = gain(g); o.connect(gg); gg.connect(to); o.start(); return o; };
  const pan = (ref, hrtf, roll = 1) => { const p = C.createPanner(); p.panningModel = hrtf ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 6000; p.connect(master); return p; };
  const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; };
  const S = AU.s = {};
  /* ambience */
  S.wind = gain(0); chain(loop(brown), filt('lowpass', 520), S.wind, master);
  S.gust = filt('bandpass', 900, .5); S.windHi = gain(0); chain(loop(white), S.gust, S.windHi, master);
  S.rain = gain(0); chain(loop(white), filt('highpass', 900), filt('lowpass', 7000), S.rain, master);
  S.drops = gain(0); chain(loop(crackle), filt('highpass', 2500), S.drops, master);
  S.rumble = gain(0); chain(loop(brown), filt('lowpass', 140), S.rumble, master);
  S.surfP = pan(30, false); S.surf = gain(0); chain(loop(brown), filt('lowpass', 900), S.surf, S.surfP);
  S.humP = pan(10, false, 1.3); S.hum = gain(0); [[100, 1], [200, .5], [300, .22], [400, .1]].forEach(([f, a]) => osc('sine', f, a, S.hum)); S.hum.connect(S.humP);
  S.fireP = pan(14, false); S.fire = gain(0); chain(loop(crackle), filt('bandpass', 1800, .6), S.fire); chain(loop(brown), filt('lowpass', 260), gain(.5), S.fire); S.fire.connect(S.fireP);
  /* robots */
  const motor = f0 => { const g = gain(0), lp = filt('lowpass', 600, 1.2), o = osc('sawtooth', f0, 1, lp), o2 = osc('square', f0 * 2.01, .25, lp), tire = gain(0); lp.connect(g); chain(loop(white), filt('bandpass', 500, .8), tire, g); return { g, lp, o, o2, tire }; };
  S.r1 = motor(58); S.r1P = pan(5, true); S.r1.g.connect(S.r1P);
  S.r2 = motor(63); S.r2P = pan(5, true); S.r2.g.connect(S.r2P);
  const rotor = f => { const g = gain(0), lp = filt('lowpass', 2200, .8), os = [0, 1, 2, 3].map(i => osc('sawtooth', f * (1 + i * .037), .18, lp)); lp.connect(g); chain(loop(white), filt('bandpass', 1100, .6), gain(.6), g); return { g, os, f }; };
  S.d1 = rotor(168); S.d1P = pan(7, true); S.d1.g.connect(S.d1P);
  S.host = rotor(236); S.hostP = pan(7, true); S.host.g.connect(S.hostP);
  /* events */
  S.grind = gain(0); S.grindP = pan(8, true); chain(loop(white), filt('bandpass', 3600, 4), S.grind); osc('sawtooth', 142, .15, S.grind); S.grind.connect(S.grindP);
  S.boat = gain(0); S.boatP = pan(10, true); { const lp = filt('lowpass', 420, 2); osc('sawtooth', 52, 1, lp); osc('square', 104.5, .3, lp); lp.connect(S.boat); } chain(loop(white), filt('bandpass', 400, 1), gain(.3), S.boat); S.boat.connect(S.boatP);
  S.jet = gain(0); S.jetP = pan(30, false); chain(loop(white), filt('bandpass', 2600, 3), gain(.4), S.jet); chain(loop(brown), filt('lowpass', 380), S.jet); S.jetO = osc('triangle', 3150, .05, S.jet); S.jet.connect(S.jetP);
  S.crane = gain(0); S.craneP = pan(12, false); { const lp = filt('lowpass', 500, 3); osc('sawtooth', 88, 1, lp); lp.connect(S.crane); } S.crane.connect(S.craneP);
  document.addEventListener('visibilitychange', () => { if (!AU.C) return; if (document.hidden) AU.C.suspend(); else if (AU.on) AU.C.resume(); });
}
const auT = () => AU.C.currentTime;
function auSet(p, v, tc = .15) { p.setTargetAtTime(v, auT(), tc); }
function auPos(P, x, y, z) { if (P.positionX) { const t = auT(); P.positionX.setTargetAtTime(x, t, .03); P.positionY.setTargetAtTime(y, t, .03); P.positionZ.setTargetAtTime(z, t, .03); } else P.setPosition(x, y, z); }
function setSound(on) {
  if (on && !AU.C) { try { auInit(); } catch (e) { toast(UI.nosound); return; } }
  AU.on = on;
  if (AU.C) { if (on) { AU.C.resume(); toast(UI.soundOn); } auSet(AU.master.gain, on ? .9 : 0, .2); if (!on) setTimeout(() => { if (!AU.on) AU.C.suspend(); }, 600); }
  $$('[data-sound]').forEach(b => b.setAttribute('aria-pressed', String(on)));
}
function auChime(bad) {
  if (!AU.on || simT - AU.chimeT < 1) return; AU.chimeT = simT;
  const C = AU.C, t = auT();
  [[bad ? 880 : 660, 0], [bad ? 660 : 990, .14]].forEach(([f, d]) => {
    const o = C.createOscillator(), g = C.createGain(); o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.16, t + d + .01); g.gain.exponentialRampToValueAtTime(.0005, t + d + .5);
    o.connect(g); g.connect(AU.master); o.start(t + d); o.stop(t + d + .55);
  });
}
function auBump() { if (!AU.on) return; const C = AU.C, t = auT(), o = C.createOscillator(), g = C.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + .15); g.gain.setValueAtTime(.3, t); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.connect(g); g.connect(AU.master); o.start(t); o.stop(t + .22); }
const AMB = { port: [.14, .25], energy: [.18, .06], forest: [.26, .03], airbase: [.22, .2], lab: [.05, .05] };
function audioStep() {
  if (!AU.on || !AU.C || !cur || AU.C.state !== 'running') return;
  const C = AU.C, S = AU.s, L = C.listener, t = auT(), p = active.position, id = cur.sc.id;
  active.getWorldDirection(tv); tv2.set(0, 1, 0).applyQuaternion(active.quaternion);
  if (L.positionX) { L.positionX.setTargetAtTime(p.x, t, .02); L.positionY.setTargetAtTime(p.y, t, .02); L.positionZ.setTargetAtTime(p.z, t, .02); L.forwardX.setTargetAtTime(tv.x, t, .02); L.forwardY.setTargetAtTime(tv.y, t, .02); L.forwardZ.setTargetAtTime(tv.z, t, .02); L.upX.setTargetAtTime(tv2.x, t, .02); L.upY.setTargetAtTime(tv2.y, t, .02); L.upZ.setTargetAtTime(tv2.z, t, .02); }
  else { L.setPosition(p.x, p.y, p.z); L.setOrientation(tv.x, tv.y, tv.z, tv2.x, tv2.y, tv2.z); }
  const [wb, rb] = AMB[id], gs = .6 + .4 * Math.sin(simT * .31) * Math.sin(simT * .13 + 1), wx = weather === 'rain' ? 1.3 : weather === 'fog' ? .6 : 1;
  auSet(S.wind.gain, wb * wx * gs, .5); auSet(S.windHi.gain, wb * .25 * wx * gs * (id === 'forest' ? 1.6 : 1), .5); S.gust.frequency.setTargetAtTime(700 + 500 * gs, t, .5);
  auSet(S.rain.gain, weather === 'rain' ? .2 : 0, .6); auSet(S.drops.gain, weather === 'rain' ? .45 : 0, .6); auSet(S.rumble.gain, rb, .6);
  auSet(S.surf.gain, id === 'port' ? .55 * (.72 + .28 * Math.sin(simT * .45)) : 0, .4); auPos(S.surfP, clamp(p.x, -300, 300), 0, 34);
  auSet(S.hum.gain, id === 'energy' ? .5 : 0, .4); auPos(S.humP, 0, 3, -4);
  const F = SCN.forest.F; auSet(S.fire.gain, id === 'forest' ? .9 : 0, .4); if (F) auPos(S.fireP, F.x, F.y + 1, F.z);
  const mot = (m, P, r) => { const v = r.g.visible ? clamp(r.spd / 6, 0, 1) : 0; auSet(m.g.gain, r.g.visible ? .03 + v * .32 : 0, .1); auSet(m.tire.gain, v * .5, .1); m.o.frequency.setTargetAtTime(52 + r.spd * 20, t, .1); m.o2.frequency.setTargetAtTime((52 + r.spd * 20) * 2.01, t, .1); m.lp.frequency.setTargetAtTime(380 + r.spd * 170, t, .1); const q = r.g.position; auPos(P, q.x, q.y + 1, q.z); };
  mot(S.r1, S.r1P, R1); mot(S.r2, S.r2P, R2);
  const rot = (m, P, d, on) => { auSet(m.g.gain, on ? .45 : 0, .25); const k = 1 + d.vel.y * .025 + d.spd * .007; m.os.forEach((o, i) => o.frequency.setTargetAtTime(m.f * (1 + i * .037) * k, t, .15)); const q = d.g.position; auPos(P, q.x, q.y, q.z); };
  rot(S.d1, S.d1P, D1, D1.g.visible && D1.flying); rot(S.host, S.hostP, HOST, HOST.g.visible);
  const E = SCN.energy; auSet(S.grind.gain, id === 'energy' && E.sparks && E.sparks.visible ? .45 : 0, .08); auPos(S.grindP, PER.g.position.x, 1.2, PER.g.position.z);
  const Pt = SCN.port; auSet(S.boat.gain, id === 'port' && Pt.boat && Pt.boat.visible ? .6 : 0, .3); if (Pt.boat) auPos(S.boatP, Pt.boat.position.x, 1, Pt.boat.position.z);
  auSet(S.crane.gain, id === 'port' && Pt.craneMove ? .22 : 0, .4); if (Pt.trolley) auPos(S.craneP, -23, Pt.craneY || 14, Pt.craneZ || 44);
  const A = SCN.airbase; if (A.plane) { const sp = A.fp.spd; auSet(S.jet.gain, id === 'airbase' ? .3 + .7 * clamp(sp / 60, 0, 1) : 0, .3); S.jetO.frequency.setTargetAtTime(2800 + sp * 9, t, .3); auPos(S.jetP, A.plane.position.x, A.plane.position.y + 3, A.plane.position.z); }
}
/* ---------- take control: drive R1 or fly D1 ---------- */
const drive = { on: false, who: 'R1', view: 'chase', v: 0, vel: new T.Vector3(), keys: new Set(), joy: { x: 0, y: 0 }, alt: 0, drag: false, agl: 0, bumpT: 0 };
const DRV = { R1: { vmax: 6, vrev: 2.5, acc: 3.2, brake: 8, turn: 1.5 }, D1: { vmax: 14, climb: 5, turn: 1.4 } };
const BOX = { port: [-160, 160, -130, 29.4], energy: [-200, 220, -200, 200], forest: [-235, 235, -170, 170], airbase: [-330, 330, -180, 240], lab: [-120, 120, -120, 120] };
const DRV_T = {
  titleR: { en: 'Driving UGV-1', pt: 'A conduzir o UGV-1' }, titleD: { en: 'Flying UAV-1', pt: 'A pilotar o UAV-1' },
  keysR: { en: 'W A S D or the arrow keys to drive · C switches camera · Esc to finish', pt: 'W A S D ou as setas para conduzir · C muda a câmara · Esc para terminar' },
  keysD: { en: 'W S forward and back · A D turn · E Q up and down · C switches camera · Esc to finish', pt: 'W S frente e trás · A D rodar · E Q subir e descer · C muda a câmara · Esc para terminar' },
  touchR: { en: 'Drag the stick to drive. Walls, fences and trees stop the rover.', pt: 'Arrasta o joystick para conduzir. Paredes, vedações e árvores travam o rover.' },
  touchD: { en: 'Stick to fly, arrows for height. UAV-1 keeps its distance from the ground.', pt: 'Joystick para voar, setas para a altura. O UAV-1 mantém distância do chão.' },
  toRobot: { en: 'Robot camera', pt: 'Câmara do robô' }, toChase: { en: 'Follow camera', pt: 'Câmara de seguimento' }, exit: { en: 'Finish', pt: 'Terminar' },
  helloR: { en: 'You have UGV-1. The demo resumes when you finish.', pt: 'O UGV-1 é teu. A demonstração continua quando terminares.' },
  helloD: { en: 'You have UAV-1: climb with E or the up arrow button.', pt: 'O UAV-1 é teu: sobe com E ou com o botão de seta.' }
};
const driveEl = $('#drive'), joyEl = $('#joy'), knobEl = $('#joy i'), altEl = $('#alt');
const coarse = matchMedia('(pointer: coarse)');
const dsMat = new T.MeshBasicMaterial({ side: T.DoubleSide });
const dO = new T.Vector3(), dD = new T.Vector3(), dRc = new T.Raycaster(); dRc.firstHitOnly = true;
function driveHit(o, d, far) {
  const sc = cur.sc; let best = Infinity; dRc.set(o, d); dRc.far = far;
  for (const m of [sc.bvh, sc.bvhThin]) if (m) { const h = dRc.intersectObject(m, false)[0]; if (h && h.distance < best) best = h.distance; }
  return best;
}
const groundAt = (x, z) => cur && cur.sc.ground ? cur.sc.ground(x, z) : 0;
const drivenG = () => (drive.who === 'R1' ? R1 : D1).g;
function driveUI() {
  const r = drive.who === 'R1', touch = coarse.matches;
  $('#dv-title').textContent = tr(r ? DRV_T.titleR : DRV_T.titleD);
  $('#dv-keys').textContent = tr(touch ? (r ? DRV_T.touchR : DRV_T.touchD) : (r ? DRV_T.keysR : DRV_T.keysD));
  $('#dv-cam').textContent = tr(drive.view === 'chase' ? DRV_T.toRobot : DRV_T.toChase);
  $('#dv-exit').textContent = tr(DRV_T.exit);
  joyEl.hidden = !drive.on || !touch; altEl.hidden = !drive.on || !touch || r;
}
function driveTel() {
  if (!drive.on) return;
  const g = drivenG(), sp = drive.who === 'R1' ? Math.abs(drive.v) : Math.hypot(drive.vel.x, drive.vel.z), h = Math.round(compass(g.rotation.y));
  $('#dv-tel').textContent = drive.who === 'R1' ? `${Math.round(sp * 3.6)} km/h · ${h}°` : `${Math.round(sp * 3.6)} km/h · ${Math.max(0, Math.round(drive.agl))} m · ${h}°`;
}
function chaseCam(dur = 1.1) {
  const g = drivenG(), y = g.rotation.y, r = drive.who === 'R1';
  drive.r0 = drive.lastR = r ? 10 : 11.5; drive.blocked = false;
  const d = r ? 9 : 10, up = r ? 4.5 : 5.5, T0 = new T.Vector3(g.position.x, g.position.y + (r ? 1.4 : .2), g.position.z);
  let pick = 0, far = -1;
  for (const off of [0, .5, -.5, 1, -1, 1.6, -1.6, Math.PI]) {
    const a = y + off; tv.set(-Math.cos(a) * d, up - (r ? 1.4 : .2), Math.sin(a) * d); const len = tv.length(); tv.divideScalar(len);
    const h = driveHit(T0, tv, len); if (h >= len) { pick = off; break; } if (h > far) { far = h; pick = off; }
  }
  const a = y + pick;
  fly([g.position.x - Math.cos(a) * d, g.position.y + up, g.position.z + Math.sin(a) * d], [T0.x, T0.y, T0.z], dur);
}
function driveEnter(who) {
  if (!cur || busy || planOpen) return;
  if (drive.on) driveExit();
  const sc = cur.sc;
  lidarPrep(sc); [sc.bvh, sc.bvhThin].forEach(m => { if (m) m.material = dsMat; });
  cur.exit && cur.exit(); pipOn = false; spot.intensity = 0; beam.visible = false; detEl.style.display = 'none';
  if (who === 'D1') { sc.enter(); D1.flying = false; }
  Object.assign(drive, { on: true, who, view: 'chase', v: 0, agl: 0 }); drive.vel.set(0, 0, 0); drive.keys.clear();
  setPOV(false); hudText();
  Object.assign(controls, { enablePan: false, minDistance: 3.5, maxDistance: 80, maxPolarAngle: 1.5 });
  document.body.classList.add('driving'); capEl.hidden = true; driveEl.hidden = false;
  driveUI(); layout(); chaseCam(); canvas.focus({ preventScroll: true });
  toast(who === 'R1' ? DRV_T.helloR : DRV_T.helloD);
}
function driveExit() {
  if (!drive.on) return;
  drive.on = false; drive.keys.clear(); drive.joy.x = drive.joy.y = 0; drive.alt = 0; knobEl.style.transform = '';
  Object.assign(controls, { enablePan: true, minDistance: 5, maxDistance: 460, maxPolarAngle: 1.45 });
  document.body.classList.remove('driving'); driveEl.hidden = true; driveUI();
  if (active === pov) setPOV(false);
  capEl.hidden = planOpen;
  D1.flying = false; cur.sc.enter();
  restartBeat();
  if (cur.pov) { setPOV(true); povUpdate(); } else if (cur.cam) fly(cur.cam[0], cur.cam[1], 1.6);
  hudText(); layout();
}
function driveView() {
  drive.view = drive.view === 'chase' ? 'robot' : 'chase';
  if (drive.view === 'robot') { setPOV(true); hudText(); povUpdate(); } else { setPOV(false); chaseCam(.8); }
  driveUI();
}
function driveStep(dt) {
  const kd = c => drive.keys.has(c);
  const fw = clamp((kd('KeyW') || kd('ArrowUp') ? 1 : 0) - (kd('KeyS') || kd('ArrowDown') ? 1 : 0) + drive.joy.y, -1, 1);
  const tn = clamp((kd('KeyA') || kd('ArrowLeft') ? 1 : 0) - (kd('KeyD') || kd('ArrowRight') ? 1 : 0) - drive.joy.x, -1, 1);
  const cl = clamp((kd('KeyE') || kd('Space') || kd('PageUp') ? 1 : 0) - (kd('KeyQ') || kd('ShiftLeft') || kd('ShiftRight') || kd('PageDown') ? 1 : 0) + drive.alt, -1, 1);
  const B = BOX[cur.sc.id], g = drivenG();
  if (drive.who === 'R1') {
    const P = DRV.R1, tgt = fw >= 0 ? fw * P.vmax : fw * P.vrev;
    const slowing = Math.abs(tgt) < Math.abs(drive.v) || (tgt !== 0 && Math.sign(tgt) !== Math.sign(drive.v));
    const a = (slowing ? P.brake : P.acc) * dt;
    drive.v = Math.abs(tgt - drive.v) <= a ? tgt : drive.v + Math.sign(tgt - drive.v) * a;
    g.rotation.y += tn * P.turn * dt;
    const y = g.rotation.y, fx = Math.cos(y), fz = -Math.sin(y), step = drive.v * dt;
    if (Math.abs(step) > 1e-4) {
      const s = Math.sign(step), far = Math.abs(step) + 1.15; let blocked = false;
      dD.set(fx * s, 0, fz * s);
      for (const off of [-.8, 0, .8]) { dO.set(g.position.x - fz * off, g.position.y + .8, g.position.z + fx * off); if (driveHit(dO, dD, far) < far) { blocked = true; break; } }
      const nx = g.position.x + fx * step, nz = g.position.z + fz * step;
      if (!blocked && nx > B[0] && nx < B[1] && nz > B[2] && nz < B[3]) { g.position.x = nx; g.position.z = nz; }
      else { if (Math.abs(drive.v) > 1.5 && simT - drive.bumpT > .6) { auBump(); drive.bumpT = simT; } drive.v = 0; }
    }
    g.position.y = groundAt(g.position.x, g.position.z);
  } else {
    const P = DRV.D1;
    g.rotation.y += tn * P.turn * dt;
    const y = g.rotation.y, fx = Math.cos(y), fz = -Math.sin(y), kk = 1 - Math.exp(-dt * 2.2);
    drive.vel.x = lerp(drive.vel.x, fx * fw * P.vmax, kk); drive.vel.z = lerp(drive.vel.z, fz * fw * P.vmax, kk);
    drive.vel.y = lerp(drive.vel.y, cl * P.climb, 1 - Math.exp(-dt * 3));
    const hs = Math.hypot(drive.vel.x, drive.vel.z);
    if (hs > .05) { dD.set(drive.vel.x / hs, 0, drive.vel.z / hs); const far = hs * dt + 1.6; if (driveHit(g.position, dD, far) < far) { drive.vel.x = drive.vel.z = 0; } }
    const nx = clamp(g.position.x + drive.vel.x * dt, B[0] - 60, B[1] + 60), nz = clamp(g.position.z + drive.vel.z * dt, B[2] - 60, B[3] + 120);
    let ny = g.position.y + drive.vel.y * dt;
    dO.set(nx, ny + 2, nz); dD.set(0, -1, 0); const gd = driveHit(dO, dD, 400), floor = gd < 400 ? ny + 2 - gd : groundAt(nx, nz);
    if (ny < floor + .32) { ny = floor + .32; if (drive.vel.y < 0) drive.vel.y = 0; }
    if (drive.vel.y > 0) { dO.set(nx, ny, nz); dD.set(0, 1, 0); if (driveHit(dO, dD, .7) < .7) { ny = g.position.y; drive.vel.y = 0; } }
    g.position.set(nx, Math.min(ny, 90), nz);
    drive.agl = ny - floor; D1.flying = drive.agl > .45 || cl > 0;
  }
  if (drive.view === 'chase' && !tw.on) {
    const r = drive.who === 'R1';
    dO.set(g.position.x, g.position.y + (r ? 1.4 : .2), g.position.z);
    tv.copy(dO).sub(controls.target); cam.position.add(tv); controls.target.copy(dO);
    const sp = r ? Math.abs(drive.v) : Math.hypot(drive.vel.x, drive.vel.z);
    if (!drive.drag && sp > .4) {
      tv.copy(cam.position).sub(dO);
      const a = Math.atan2(tv.x, tv.z), want = Math.atan2(-Math.cos(g.rotation.y), Math.sin(g.rotation.y)), na = angLerp(a, want, 1 - Math.exp(-dt * 1.6)), rr = Math.hypot(tv.x, tv.z);
      cam.position.x = dO.x + Math.sin(na) * rr; cam.position.z = dO.z + Math.cos(na) * rr;
    }
    const gy = groundAt(cam.position.x, cam.position.z) + 1; if (cam.position.y < gy) cam.position.y = gy;
    controls.update(dt);
    /* keep the follow camera out of walls and trees, and remember the distance the user zoomed to */
    tv.copy(cam.position).sub(dO); const rr = tv.length(); tv.divideScalar(rr || 1);
    if (Math.abs(rr - drive.lastR) > .02 && !drive.blocked) drive.r0 = clamp(rr, 3.5, 80);
    const hit = driveHit(dO, tv, drive.r0 + .6), nr = Math.max(1.6, Math.min(drive.r0, hit - .6));
    drive.blocked = nr < drive.r0 - .01;
    cam.position.copy(dO).addScaledVector(tv, nr); drive.lastR = nr;
  }
}
controls.addEventListener('start', () => { drive.drag = true; });
controls.addEventListener('end', () => { drive.drag = false; });
const DRIVE_KEYS = /^(Key[WASDEQ]|Arrow\w+|Space|Shift\w+|Page\w+)$/;
window.addEventListener('keydown', e => {
  if (!drive.on || (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) return;
  if (e.key === 'Escape') { driveExit(); return; }
  if (e.code === 'KeyC' && !e.repeat) { driveView(); return; }
  if (DRIVE_KEYS.test(e.code)) { drive.keys.add(e.code); e.preventDefault(); }
});
window.addEventListener('keyup', e => { drive.keys.delete(e.code); });
window.addEventListener('blur', () => { drive.keys.clear(); });
function joyMove(e) {
  const r = joyEl.getBoundingClientRect(), R = r.width / 2 - 16;
  let x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2); const l = Math.hypot(x, y);
  if (l > R) { x *= R / l; y *= R / l; }
  drive.joy.x = x / R; drive.joy.y = -y / R; knobEl.style.transform = `translate(${x}px,${y}px)`;
}
const joyEnd = () => { drive.joy.x = drive.joy.y = 0; knobEl.style.transform = ''; };
joyEl.addEventListener('pointerdown', e => { joyEl.setPointerCapture(e.pointerId); joyMove(e); e.preventDefault(); });
joyEl.addEventListener('pointermove', e => { if (joyEl.hasPointerCapture(e.pointerId)) joyMove(e); });
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);
$$('#alt button').forEach(b => {
  const v = +b.dataset.alt, off = () => { drive.alt = 0; };
  b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); drive.alt = v; e.preventDefault(); });
  b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
});
$$('[data-drive]').forEach(b => b.addEventListener('click', () => driveEnter(b.dataset.drive)));
$('#dv-cam').addEventListener('click', driveView);
$('#dv-exit').addEventListener('click', driveExit);
/* ---------- Station map: top-down snapshot of the site plus live positions ---------- */
const MAPV = { on: false, snap: {}, want: false, t: 0, trail: [], trailT: 0, scId: '' };
const mapEl = $('#map'), mapC = $('#mapc'), mapX = mapC.getContext('2d');
const MAPR = { port: [0, -6, 140], energy: [48, 0, 240], forest: [-10, -4, 270], airbase: [0, 30, 440], lab: [0, -18, 120] };
const orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 1, 2000); orthoCam.up.set(0, 0, -1);
const mapKey = () => cur.sc.id + '-' + todName + '-' + weather;
function mapSnap() {
  MAPV.want = false;
  const sc = cur.sc, [cx, cz, s] = MAPR[sc.id], th = sensor === 'thermal';
  Object.assign(orthoCam, { left: -s / 2, right: s / 2, top: s / 2, bottom: -s / 2 }); orthoCam.position.set(cx, 600, cz); orthoCam.lookAt(cx, 0, cz); orthoCam.updateProjectionMatrix();
  if (th) swapThermal(sc.group, false);
  const vis = [skyG, fx, robots, actors, rainLines, lidarPts, sc.group].map(o => o.visible), keep = [scene.fog.density, hemi.intensity, renderer.toneMappingExposure, scene.background, scene.environmentIntensity];
  skyG.visible = fx.visible = robots.visible = actors.visible = rainLines.visible = lidarPts.visible = false; sc.group.visible = true;
  const hc = hemi.color.clone(), hg = hemi.groundColor.clone();
  scene.fog.density = 0; hemi.intensity = 4.2; hemi.color.set(0xdfe8ee); hemi.groundColor.set(0x6a6a60); renderer.toneMappingExposure = 1.15; scene.background = new T.Color(0x0c1418); scene.environmentIntensity = 1;
  renderer.shadowMap.autoUpdate = false; renderer.setScissorTest(false);
  renderer.setViewport(0, 0, 240, 240); renderer.render(scene, orthoCam);
  const px = Math.round(240 * dpr), oc = MAPV.snap[mapKey()] = document.createElement('canvas'); oc.width = oc.height = 480;
  const x = oc.getContext('2d');
  x.filter = 'saturate(.5) contrast(1.1) brightness(1.1)'; x.drawImage(canvas, 0, canvas.height - px, px, px, 0, 0, 480, 480); x.filter = 'none';
  x.fillStyle = 'rgba(8,14,18,.3)'; x.fillRect(0, 0, 480, 480);
  x.strokeStyle = 'rgba(238,243,244,.07)'; x.lineWidth = 1; x.beginPath();
  for (let g = Math.ceil((cx - s / 2) / 50) * 50; g < cx + s / 2; g += 50) { const p = (g - cx) / s * 480 + 240; x.moveTo(p, 0); x.lineTo(p, 480); }
  for (let g = Math.ceil((cz - s / 2) / 50) * 50; g < cz + s / 2; g += 50) { const p = (g - cz) / s * 480 + 240; x.moveTo(0, p); x.lineTo(480, p); }
  x.stroke();
  renderer.setViewport(0, 0, W, H); renderer.shadowMap.autoUpdate = true;
  [skyG, fx, robots, actors, rainLines, lidarPts, sc.group].forEach((o, i) => { o.visible = vis[i]; });
  [scene.fog.density, hemi.intensity, renderer.toneMappingExposure, scene.background, scene.environmentIntensity] = keep; hemi.color.copy(hc); hemi.groundColor.copy(hg);
  if (th) swapThermal(sc.group, true);
}
function setMap(on) {
  MAPV.on = on; mapEl.hidden = !on; MAPV.t = 1;
  $$('[data-map]').forEach(b => b.setAttribute('aria-pressed', String(on)));
}
function mapStep(dt) {
  if (!cur || busy) return;
  if (MAPV.scId !== cur.sc.id) { MAPV.scId = cur.sc.id; MAPV.trail = []; }
  if ((MAPV.trailT += dt) > .5) { MAPV.trailT = 0; MAPV.trail.push(R1.g.position.x, R1.g.position.z); if (MAPV.trail.length > 480) MAPV.trail.splice(0, 2); }
  if (!MAPV.on) return;
  if (!MAPV.snap[mapKey()]) { MAPV.want = true; return; }
  if ((MAPV.t += dt) < .1) return;
  MAPV.t = 0; mapDraw();
}
function mapDraw() {
  const sc = cur.sc, [cx, cz, s] = MAPR[sc.id], k = 480 / s, c = mapX, X = x => (x - cx) * k + 240, Z = z => (z - cz) * k + 240;
  c.clearRect(0, 0, 480, 480); c.drawImage(MAPV.snap[mapKey()], 0, 0);
  c.lineCap = c.lineJoin = 'round';
  /* patrol routes */
  c.strokeStyle = 'rgba(143,227,207,.32)'; c.lineWidth = 2; c.setLineDash([7, 7]); c.beginPath();
  for (const v of Object.values(sc)) if (v instanceof Graph) v.N.forEach((n, i) => v.A[i].forEach(j => { if (j > i) { c.moveTo(X(n.x), Z(n.z)); c.lineTo(X(v.N[j].x), Z(v.N[j].z)); } }));
  if (sc.id === 'forest') for (let x = -230; x <= 230; x += 10) c[x === -230 ? 'moveTo' : 'lineTo'](X(x), Z(rz(x)));
  c.stroke(); c.setLineDash([]);
  /* where R1 has been in the last few minutes */
  const tr2 = MAPV.trail;
  for (let i = 2; i < tr2.length; i += 2) { c.strokeStyle = `rgba(143,227,207,${(.08 + .6 * i / tr2.length).toFixed(3)})`; c.lineWidth = 3; c.beginPath(); c.moveTo(X(tr2[i - 2]), Z(tr2[i - 1])); c.lineTo(X(tr2[i]), Z(tr2[i + 1])); c.stroke(); }
  /* what the current view is looking at */
  active.getWorldDirection(tv); const hl = Math.hypot(tv.x, tv.z), p = active.position;
  if (hl > .15) { const a = Math.atan2(tv.z, tv.x), hf = Math.atan(Math.tan(active.fov * Math.PI / 360) * active.aspect); c.fillStyle = 'rgba(238,243,244,.1)'; c.beginPath(); c.moveTo(X(p.x), Z(p.z)); c.arc(X(p.x), Z(p.z), 80 * k + 30, a - hf, a + hf); c.closePath(); c.fill(); }
  c.fillStyle = '#eef3f4'; c.beginPath(); c.arc(X(p.x), Z(p.z), 4, 0, 7); c.fill();
  /* people, intruders, events */
  const dot = (x, z, col, r) => { c.fillStyle = col; c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 2; c.beginPath(); c.arc(X(x), Z(z), r, 0, 7); c.stroke(); c.fill(); };
  const pulse = (x, z, col) => { const u = (simT * .8) % 1; c.strokeStyle = col; c.globalAlpha = 1 - u; c.lineWidth = 2.5; c.beginPath(); c.arc(X(x), Z(z), 6 + u * 22, 0, 7); c.stroke(); c.globalAlpha = 1; };
  const lab = (t, x, z, col) => { c.font = '600 19px Archivo, system-ui, sans-serif'; c.fillStyle = 'rgba(0,0,0,.6)'; const w = c.measureText(t).width; c.fillRect(X(x) + 10, Z(z) - 30, w + 12, 24); c.fillStyle = col; c.fillText(t, X(x) + 16, Z(z) - 12); };
  if (sc.F) { pulse(sc.F.x, sc.F.z, '#ee4b0f'); dot(sc.F.x, sc.F.z, '#ee4b0f', 6); }
  if (PER.g.visible) { pulse(PER.g.position.x, PER.g.position.z, '#ee4b0f'); dot(PER.g.position.x, PER.g.position.z, '#ee4b0f', 6); }
  if (TECH.g.visible) dot(TECH.g.position.x, TECH.g.position.z, '#e8d36a', 6);
  if (sc.boat && sc.boat.visible) { pulse(sc.boat.position.x, sc.boat.position.z, '#ee4b0f'); dot(sc.boat.position.x, sc.boat.position.z, '#ee4b0f', 7); }
  if (sc.plane) { const q = sc.plane.position; if (Math.abs(q.x - cx) < s && Math.abs(q.z - cz) < s) dot(q.x, q.z, '#b9c3c8', 5); }
  if (HOST.g.visible) { const q = HOST.g.position; pulse(q.x, q.z, '#ee4b0f'); c.fillStyle = '#ee4b0f'; c.beginPath(); c.moveTo(X(q.x), Z(q.z) - 8); c.lineTo(X(q.x) + 8, Z(q.z)); c.lineTo(X(q.x), Z(q.z) + 8); c.lineTo(X(q.x) - 8, Z(q.z)); c.closePath(); c.fill(); }
  /* robots */
  const arrow = (o, col, t) => { const q = o.g.position, y = o.g.rotation.y; c.save(); c.translate(X(q.x), Z(q.z)); c.rotate(Math.atan2(-Math.sin(y), Math.cos(y))); c.fillStyle = col; c.strokeStyle = 'rgba(0,0,0,.65)'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(13, 0); c.lineTo(-8, 8); c.lineTo(-3, 0); c.lineTo(-8, -8); c.closePath(); c.stroke(); c.fill(); c.restore(); lab(t, q.x, q.z, col); };
  if (R2.g.visible) arrow(R2, '#86aef0', 'UGV-2');
  arrow(R1, '#e9b48d', 'UGV-1');
  { const q = D1.g.position; c.fillStyle = '#eef3f4'; c.strokeStyle = 'rgba(0,0,0,.65)'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(X(q.x), Z(q.z) - 8); c.lineTo(X(q.x) + 8, Z(q.z)); c.lineTo(X(q.x), Z(q.z) + 8); c.lineTo(X(q.x) - 8, Z(q.z)); c.closePath(); c.stroke(); c.fill(); lab(D1.flying ? `UAV-1 · ${Math.round(q.y - groundAt(q.x, q.z))} m` : 'UAV-1', q.x, q.z, '#eef3f4'); }
  /* scale bar and north */
  const L = (s > 300 ? 100 : 50) * k; c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(12, 440, L + 70, 28); c.fillStyle = '#eef3f4'; c.fillRect(20, 452, L, 4); c.font = '500 17px Archivo, system-ui, sans-serif'; c.fillText(`${s > 300 ? 100 : 50} m`, L + 28, 461);
  c.fillText('N ↑', 436, 32);
}
mapC.addEventListener('click', e => {
  if (drive.on || !cur || busy) return;
  const r = mapC.getBoundingClientRect(), [cx, cz, s] = MAPR[cur.sc.id];
  const x = cx + ((e.clientX - r.left) / r.width - .5) * s, z = cz + ((e.clientY - r.top) / r.height - .5) * s, y = groundAt(x, z);
  if (active === pov) setPOV(false);
  fly([x + 38, y + 46, z + 58], [x, y, z], 1.6);
});
$$('[data-map]').forEach(b => b.addEventListener('click', () => setMap(!MAPV.on)));
$$('[data-sound]').forEach(b => b.addEventListener('click', () => setSound(!AU.on)));
/* ---------- realism: planar sea reflections, filmic grade, cinematic mode ---------- */
const REAL = { film: false, lb: 0, split: .22, ca: .0012, refl: null, wet: 0 };
/* 1. finish pass: chromatic aberration, split-tone grade, gentle S-curve, letterbox (grain and vignette as before) */
Object.assign(finish.uniforms, { uLB: { value: 0 }, uSplit: { value: .22 }, uCA: { value: .0012 }, uSat: { value: 1 } });
finish.material.uniforms = finish.uniforms;
finish.material.fragmentShader = `uniform sampler2D tDiffuse; uniform float uTime, uGrain, uVig, uMono, uLB, uSplit, uCA, uSat; varying vec2 vUv;
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uTime) * 43758.5453); }
void main(){
  vec2 d = vUv - .5; float r2 = dot(d, d);
  vec4 c = texture2D(tDiffuse, vUv);
  if (uMono > .5) { float l = dot(c.rgb, vec3(.3, .59, .11)); l = pow(l, .85); c.rgb = vec3(l) * vec3(.9, 1., .94); }
  else {
    float ca = uCA * r2 * 4.; c.r = texture2D(tDiffuse, vUv + d * ca).r; c.b = texture2D(tDiffuse, vUv - d * ca).b;
    float l = dot(c.rgb, vec3(.3, .59, .11)); c.rgb = max(mix(vec3(l), c.rgb, uSat), 0.);
    c.rgb = mix(c.rgb, c.rgb * vec3(.9, 1., 1.08), uSplit * (1. - smoothstep(0., .45, l)));
    c.rgb = mix(c.rgb, c.rgb * vec3(1.07, 1., .9), uSplit * smoothstep(.4, 1., l));
    vec3 s = clamp(c.rgb, 0., 1.); c.rgb = mix(c.rgb, s * s * (3. - 2. * s), uSplit * .3);
  }
  c.rgb *= 1. - uVig * r2 * 1.7;
  c.rgb += (h(vUv * 917.) - .5) * uGrain;
  float bar = step(vUv.y, uLB) + step(1. - uLB, vUv.y);
  c.rgb = mix(c.rgb, vec3(0.), clamp(bar, 0., 1.));
  gl_FragColor = c;
}`;
finish.material.needsUpdate = true;

/* 2. depth of field for cinematic mode (desktop only, loaded on demand) */
let bokeh = null;
function ensureBokeh() {
  if (bokeh || mq.matches || !X.BokehPass) return bokeh;
  bokeh = new X.BokehPass(scene, cam, { focus: 30, aperture: .00045, maxblur: .006 });
  bokeh.enabled = false;
  const i = composer.passes.indexOf(bloom); composer.insertPass(bokeh, Math.max(1, i));
  return bokeh;
}
function setFilm(on) {
  REAL.film = on; ensureBokeh();
  if (bokeh) bokeh.enabled = on;
  controls.autoRotate = on;
  document.body.classList.toggle('film', on);
  $$('[data-film]').forEach(b => b.setAttribute('aria-pressed', String(on)));
  toast((on ? { en: 'Cinematic view: letterbox, depth of field and a slow camera. Drag any time to take over.', pt: 'Vista cinematográfica: formato de cinema, profundidade de campo e câmara lenta. Arrasta para assumir.' } : { en: 'Cinematic view off.', pt: 'Vista cinematográfica desligada.' }));
}
$$('[data-film]').forEach(b => b.addEventListener('click', () => setFilm(!REAL.film)));
controls.addEventListener('start', () => { if (REAL.film) controls.autoRotate = false; });
controls.addEventListener('end', () => { if (REAL.film) setTimeout(() => { if (REAL.film) controls.autoRotate = true; }, 2500); });

/* 3. planar reflections on the port's sea (mirror camera, clip at the water plane) */
const reflPlane = new T.Plane(new T.Vector3(0, 1, 0), 1.6), reflCam = new T.PerspectiveCamera(), reflTM = new T.Matrix4();
const reflRT = new T.WebGLRenderTarget(256, 256, { type: T.HalfFloatType });
const rN = new T.Vector3(), rP = new T.Vector3(), rV = new T.Vector3(), rT = new T.Vector3(), rU = new T.Vector3(), rLook = new T.Vector3();
function patchSea(sc) {
  const m = sc.seaMat; if (!m || m.userData.refl) return;
  m.userData.refl = true;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev && prev(sh, r);
    sh.uniforms.tRefl = { value: reflRT.texture }; sh.uniforms.uRM = { value: reflTM }; sh.uniforms.uReflK = REAL.reflK || (REAL.reflK = { value: 1 });
    sh.vertexShader = 'uniform mat4 uRM; varying vec4 vRC;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vRC = uRM * modelMatrix * vec4(transformed, 1.);');
    sh.fragmentShader = 'uniform sampler2D tRefl; uniform float uReflK; varying vec4 vRC;\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
      'vec4 rc = vRC; rc.xy += normal.xy * rc.w * .035; vec3 refl = texture2DProj(tRefl, rc).rgb; float fr = .04 + .96 * pow(1. - clamp(dot(normalize(vViewPosition), normal), 0., 1.), 5.); outgoingLight = mix(outgoingLight, refl, clamp(fr * 1.15 + .1, 0., .92) * uReflK);\n#include <opaque_fragment>');
  };
  m.needsUpdate = true;
}
function reflectStep() {
  const sc = cur && cur.sc; if (!sc || !sc.seaMat || !sc.sea || busy) return;
  patchSea(sc);
  const want = (sensor === 'camera' || sensor === 'ir') && active !== pov ? 1 : 0;
  if (REAL.reflK) REAL.reflK.value = want;
  if (!want) return;
  const w = Math.max(64, Math.round(W * dpr * (mq.matches ? .35 : .5))), h = Math.max(64, Math.round(H * dpr * (mq.matches ? .35 : .5)));
  if (reflRT.width !== w || reflRT.height !== h) reflRT.setSize(w, h);
  const c = active; c.updateMatrixWorld();
  rV.setFromMatrixPosition(c.matrixWorld); rLook.set(0, 0, -1).applyQuaternion(c.quaternion); rT.copy(rV).addScaledVector(rLook, 100);
  rV.y = -3.2 - rV.y; rT.y = -3.2 - rT.y; rU.set(0, 1, 0).applyQuaternion(c.quaternion); rU.y = -rU.y;
  reflCam.position.copy(rV); reflCam.up.copy(rU); reflCam.lookAt(rT);
  reflCam.fov = c.fov; reflCam.aspect = c.aspect; reflCam.near = c.near; reflCam.far = c.far;
  if (c.view && c.view.enabled) reflCam.setViewOffset(c.view.fullWidth, c.view.fullHeight, c.view.offsetX, -c.view.offsetY, c.view.width, c.view.height); else reflCam.clearViewOffset();
  reflCam.updateProjectionMatrix(); reflCam.updateMatrixWorld();
  reflTM.set(.5, 0, 0, .5, 0, .5, 0, .5, 0, 0, .5, .5, 0, 0, 0, 1).multiply(reflCam.projectionMatrix).multiply(reflCam.matrixWorldInverse);
  const vis = sc.sea.visible; sc.sea.visible = false;
  const old = renderer.getRenderTarget(), oc = renderer.clippingPlanes, au = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false; renderer.clippingPlanes = [reflPlane];
  renderer.setRenderTarget(reflRT); renderer.clear(); renderer.render(scene, reflCam);
  renderer.setRenderTarget(old); renderer.clippingPlanes = oc; renderer.shadowMap.autoUpdate = au;
  sc.sea.visible = vis;
}

/* 5. per-frame: grade targets, letterbox, focus distance */
function realStep(dt) {
  const k = Math.min(1, dt * 2.5), lbT = REAL.film ? Math.max(0, .5 - (W / H) / 2.39 / 2) : 0;
  REAL.lb += (lbT - REAL.lb) * k; finish.uniforms.uLB.value = REAL.lb;
  const th = sensor === 'thermal' || sensor === 'lidar';
  finish.uniforms.uSplit.value += ((th ? 0 : REAL.film ? .5 : .22) - finish.uniforms.uSplit.value) * k;
  finish.uniforms.uCA.value += ((th ? 0 : REAL.film ? .005 : .0012) - finish.uniforms.uCA.value) * k;
  if (bokeh && bokeh.enabled) {
    bokeh.camera = active; bokeh.renderScene = scene;
    const focusOn = drive.on ? drivenG() : R1.g;
    const f = active.position.distanceTo(focusOn.position);
    bokeh.uniforms.focus.value += (f - bokeh.uniforms.focus.value) * Math.min(1, dt * 3);
    bokeh.uniforms.aperture.value = active === pov ? 0 : .00045;
  }
}
/* ---------- the integration layer: event bus, episode recorder, ROS 2 bridge, live pipeline ---------- */
/* Contracts are versioned so a robot stack can consume them as they are:
   fsp.event/0.1   one JSON object per event (alerts, notes, decisions, beats)
   fsp.pose/0.1    robot pose samples at 2 Hz
   fsp.episode/0.1 a JSON Lines file: header, then events and poses in time order, then a summary
   fsp.scenario/0.2  conditions, the seed and every randomised value, sensor noise models, planted changes
   fsp.imu/0.1, fsp.odom/0.1 (10 Hz), fsp.gnss/0.1 (1 Hz) noisy navigation sensors with the truth alongside
   fsp.link/0.1 (2 Hz) radio link per rover: RSSI, SINR, throughput, route, what it sends, on-board queue
   Optional simulator-side ROS 2 bridge (rosbridge_suite, protocol v2): /fsp/events, /fsp/<robot>/pose, /fsp/scenario, /fsp/ugv1/{scan,imu,odom,fix}, /tf, /diagnostics out; /fsp/ugv1/cmd_vel, /fsp/brain/decision in.
   Planned, not built: an alert adapter that maps fsp.event/0.1 onto a robot's own alert message. */
const BUS = { t0: Date.now(), seq: 0, lines: [], events: 0, alerts: 0, labels: 0, raw: 0, kept: 0, beats: 0, poseT: 0, rawT: 0, view: null };
const ROBOTS = () => [['ugv1', R1, 'wheeled rover'], ['ugv2', R2, 'wheeled rover'], ['uav1', D1, 'UAV'], ['hum1', HUM, 'humanoid']].filter(([, r]) => r && r.g.visible);
const poseOf = r => { const p = r.g.position, y = r.g.rotation.y; return { x: +p.x.toFixed(2), y: +(-p.z).toFixed(2), z: +p.y.toFixed(2), yaw: +y.toFixed(3) }; };
const ctxOf = () => ({ site: cur ? cur.sc.id : null, beat: cur ? cur.id : null, tod: todName, weather, sensor });
function busPush(rec) {
  rec.seq = ++BUS.seq; rec.t = +simT.toFixed(2); rec.wall = new Date().toISOString();
  BUS.lines.push(rec); if (BUS.lines.length > 60000) BUS.lines.splice(0, 10000);
  if (rec.schema === 'fsp.event/0.1') { BUS.events++; const sz = JSON.stringify(rec).length + (rec.kind === 'alert' ? 60000 : 0); BUS.kept += sz; rosPub('/fsp/events', { data: JSON.stringify(rec) }); }
  if (BUS.view) stackLive();
}
function busEvent(kind, text, extra = {}) {
  const robots = ROBOTS().map(([id, r]) => ({ id, pose: poseOf(r) }));
  busPush(Object.assign({ schema: 'fsp.event/0.1', kind, text: tr(text), ...ctxOf(), robots, onboard: true, redacted: true, leaves_site: false }, extra));
}
/* hooks called from the scenario engine */
function busLog(t, txt, bad) { if (bad) BUS.alerts++; busEvent(bad ? 'alert' : 'note', txt, bad ? { confidence: +(0.82 + Math.random() * .15).toFixed(2), evidence: ['crop.jpg', 'clip_6s.mp4'] } : {}); }
function busBeat() { if (!cur) return; BUS.beats++; busEvent('beat', cur.title, { scenario_text: tr(cur.text) }); rosPub('/fsp/scenario', { data: scenarioText() }); }
function busLabel(choice) { BUS.labels++; busEvent('label', choice, { label_source: 'operator', use: 'training' }); }
function busTick(dt) {
  trainTick(dt); linkTick(dt);
  if (!cur || busy) return;
  /* raw sensor volume the robots would produce, all of it handled on board (camera ≈4 Mbit/s, LiDAR ≈1, thermal ≈1) */
  BUS.raw += ROBOTS().length * 6e6 / 8 * dt;
  if ((BUS.poseT += dt) >= .5) {
    BUS.poseT = 0;
    for (const [id, r] of ROBOTS()) {
      const p = poseOf(r);
      busLine({ schema: 'fsp.pose/0.1', t: +simT.toFixed(2), robot: id, ...p });
      rosPub('/fsp/' + id + '/pose', { header: { frame_id: 'fsp_site', stamp: rosStamp() }, pose: { position: { x: p.x, y: p.y, z: p.z }, orientation: { x: 0, y: 0, z: Math.sin(p.yaw / 2), w: Math.cos(p.yaw / 2) } } });
    }
  }
  if (BUS.view && (BUS.rawT += dt) > .5) { BUS.rawT = 0; stackLive(); }
  rosDrive(dt);
}

/* ---------- ROS 2 bridge (rosbridge v2 JSON protocol over WebSocket) ---------- */
const ROS = { ws: null, url: 'ws://localhost:9090', state: 'off', loop: false, twist: null, twT: 0, inCount: 0, outCount: 0 };
const TOPICS = [['out', '/fsp/events', 'std_msgs/msg/String'], ['out', '/fsp/scenario', 'std_msgs/msg/String'], ['out', '/fsp/ugv1/pose', 'geometry_msgs/msg/PoseStamped'], ['out', '/fsp/ugv2/pose', 'geometry_msgs/msg/PoseStamped'], ['out', '/fsp/uav1/pose', 'geometry_msgs/msg/PoseStamped'], ['out', '/fsp/hum1/pose', 'geometry_msgs/msg/PoseStamped'], ['out', '/fsp/ugv1/scan', 'sensor_msgs/msg/LaserScan'], ['out', '/fsp/ugv1/imu', 'sensor_msgs/msg/Imu'], ['out', '/fsp/ugv1/odom', 'nav_msgs/msg/Odometry'], ['out', '/fsp/ugv1/fix', 'sensor_msgs/msg/NavSatFix'], ['out', '/tf', 'tf2_msgs/msg/TFMessage'], ['out', '/diagnostics', 'diagnostic_msgs/msg/DiagnosticArray'], ['in', '/fsp/ugv1/cmd_vel', 'geometry_msgs/msg/Twist'], ['in', '/fsp/brain/decision', 'std_msgs/msg/String']];
const rosStamp = () => { const ms = Date.now(); return { sec: Math.floor(ms / 1000), nanosec: (ms % 1000) * 1e6 }; };
function rosSend(o) { if (ROS.ws && ROS.ws.readyState === 1) { ROS.ws.send(JSON.stringify(o)); ROS.outCount++; } }
function rosPub(topic, msg) { if (ROS.state === 'on') rosSend({ op: 'publish', topic, msg }); }
function rosConnect(url) {
  rosClose(); ROS.url = url; ROS.state = 'connecting'; stackLive();
  let ws; try { ws = new WebSocket(url); } catch (e) { ROS.state = 'error'; ROS.err = e.message; stackLive(); return; }
  ROS.ws = ws;
  ws.onopen = () => {
    ROS.state = 'on';
    TOPICS.forEach(([d, t, ty]) => rosSend(d === 'out' ? { op: 'advertise', topic: t, type: ty } : { op: 'subscribe', topic: t, type: ty }));
    busEvent('bridge', { en: 'Bridge connected to ' + url, pt: 'Ponte ligada a ' + url }); stackLive();
  };
  ws.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch (_) { return; } if (m.op !== 'publish') return; ROS.inCount++;
    if (m.topic === '/fsp/ugv1/cmd_vel') { ROS.twist = m.msg; ROS.twT = 0; }
    if (m.topic === '/fsp/brain/decision') { const txt = m.msg && m.msg.data ? String(m.msg.data).slice(0, 160) : ''; toast({ en: 'Robot brain: ' + txt, pt: 'Cérebro do robô: ' + txt }); busEvent('brain_decision', 'Robot brain: ' + txt, { source: 'ros2' }); }
    stackLive();
  };
  ws.onerror = () => { ROS.state = 'error'; ROS.err = 'Could not reach ' + url; stackLive(); };
  ws.onclose = () => { if (ROS.state !== 'error') ROS.state = 'off'; ROS.ws = null; if (ROS.loop) rosLoop(false); stackLive(); };
}
function rosClose() { if (ROS.ws) { try { ROS.ws.close(); } catch (_) {} } ROS.ws = null; ROS.state = 'off'; }
function rosLoop(on) {
  ROS.loop = on;
  if (on && !(drive.on && drive.who === 'R1')) { if (planOpen) openPlan(false); driveEnter('R1'); toast({ en: 'A connected ROS 2 stack is driving UGV-1 (sim-in-the-loop). Esc hands control back.', pt: 'Uma pilha ROS 2 ligada está a conduzir o UGV-1 (simulação em ciclo). Esc devolve o controlo.' }); }
  if (!on && drive.on && drive.who === 'R1') { drive.joy.x = drive.joy.y = 0; }
  busEvent('loop', on ? { en: 'Sim-in-the-loop on: a connected stack drives UGV-1', pt: 'Simulação em ciclo: uma pilha ligada conduz o UGV-1' } : { en: 'Sim-in-the-loop off', pt: 'Simulação em ciclo desligada' });
  stackLive();
}
function rosDrive(dt) {
  if (!ROS.loop || !drive.on || drive.who !== 'R1') return;
  ROS.twT += dt;
  if (!ROS.twist || ROS.twT > .5) { drive.joy.x = drive.joy.y = 0; return; }   /* watchdog: stop if commands stop */
  const lx = ROS.twist.linear ? ROS.twist.linear.x || 0 : 0, az = ROS.twist.angular ? ROS.twist.angular.z || 0 : 0;
  drive.joy.y = clamp(lx / DRV.R1.vmax, -1, 1); drive.joy.x = clamp(-az / DRV.R1.turn, -1, 1);
}

/* ---------- downloads: episode (JSON Lines), scenario, schema ---------- */
function download(name, text) { return saveFile(name, text); }
function episodeZip() { const root = 'fsp-episode-' + (cur ? cur.sc.id : 'site') + '-' + Date.now(); return { name: root + '.zip', blob: zipBlob([['episode.jsonl', episodeText()], ['scenario.json', scenarioText()], ['schemas/fsp.event-0.1.schema.json', JSON.stringify(SCHEMA, null, 2)], ['schemas/fsp.scenario-0.2.schema.json', JSON.stringify(SCHEMA_SCN, null, 2)]].map(([n, t]) => ({ name: root + '/' + n, data: U8.encode(t) }))) }; }
function episodeText() {
  const head = { schema: 'fsp.episode/0.1', generator: 'FSP simulator (browser)', created: new Date().toISOString(), ...ctxOf(), frame: 'fsp_site: x east, y north, z up, metres; yaw radians', robots: ROBOTS().map(([id, , kind]) => ({ id, kind })), privacy: { onboard: true, redacted: true, leaves_site: false } };
  const sum = { schema: 'fsp.summary/0.1', events: BUS.events, alerts: BUS.alerts, operator_labels: BUS.labels, beats: BUS.beats, raw_bytes_on_board: Math.round(BUS.raw), kept_bytes_on_site: BUS.kept, bytes_off_site: 0 };
  return [head, ...BUS.lines, sum].map(o => JSON.stringify(o)).join('\n') + '\n';
}
const SCHEMA = { $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'fsp.event/0.1', title: 'FSP event', type: 'object', required: ['schema', 'seq', 't', 'kind', 'text', 'site'],
  properties: { schema: { const: 'fsp.event/0.1' }, seq: { type: 'integer' }, t: { type: 'number', description: 'simulation seconds' }, wall: { type: 'string', format: 'date-time' },
    kind: { enum: ['alert', 'note', 'beat', 'label', 'bridge', 'loop', 'brain_decision', 'randomize', 'dataset', 'link'] }, text: { type: 'string', description: 'one sentence, as an operator would read it' },
    site: { type: ['string', 'null'] }, beat: { type: ['string', 'null'] }, tod: { enum: ['night', 'dusk', 'day'] }, weather: { enum: ['clear', 'fog', 'rain'] }, sensor: { enum: ['camera', 'thermal', 'lidar', 'ir'] },
    confidence: { type: 'number', minimum: 0, maximum: 1 }, evidence: { type: 'array', items: { type: 'string' }, description: 'references to redacted media kept on site' },
    robots: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, pose: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, z: { type: 'number' }, yaw: { type: 'number' } } } } } },
    onboard: { type: 'boolean' }, redacted: { type: 'boolean' }, leaves_site: { const: false }, label_source: { type: 'string' }, use: { type: 'string' } } };
function scenarioText() {
  const sc = cur ? cur.sc : null, P = DR.params;
  return JSON.stringify({ schema: 'fsp.scenario/0.2', site: sc ? sc.id : null, name: sc ? tr(sc.name) : null, seed: P ? P.seed : null, conditions: { tod: todName, weather, sensor },
    randomization: P ? { ...P, placement: 'around UGV-1 at the moment the seed was applied, mostly ahead of it', objects: DR.dyn.map(o => ({ class: CLASSES[o.userData.cls].name, at: toSite(o.position), yaw: +o.rotation.y.toFixed(3) })) } : null,
    changes: DR.changes.map(c => ({ id: c.id, kind: c.kind, class: CLASSES[c.root.userData.cls].name, at: toSite(c.root.position) })),
    sensor_models: { camera: { model: 'pinhole', faults: P ? P.camera : null }, lidar: { channels: 32, steps: 900, v_fov_deg: [-25, 15], range_m: LIDM.range, range_sigma_m: LIDM.sigma, range_sigma_per_m: LIDM.sigmaK, extra_dropout: LIDM.extraDrop, glass_pass_through: LIDM.glassPass, water_min_cos: LIDM.waterCos, wet_reflectivity_k: LIDM.wetK, rain_return_rate: .012 },
      gnss: P ? P.gnss : DEF.gnss, imu: P ? P.imu : DEF.imu, odom: P ? P.odom : DEF.odom, geo_origin: GEO,
      radio: { ...RADIO, noise_dbm: +NOISE.toFixed(1), model: 'free space to the two-ray breakpoint, then 40 dB/decade; per-surface penetration by class; relay through UAV-1 or the other rover', base_station: LINK.base ? toSite(LINK.base) : null } },
    outputs: ['rgb', 'rgb_before', 'change_mask', 'depth', 'semantic', 'instance', 'boxes', 'camera', 'lidar', 'lidar_labels', 'imu', 'odom', 'gnss'],
    beats: sc ? sc.beats.map(b => ({ id: b.id, title: tr(b.title), text: tr(b.text) })) : [], robots: ROBOTS().map(([id, r, kind]) => ({ id, kind, start: poseOf(r) })), frame: 'fsp_site: x east, y north, z up, metres' }, null, 2);
}
const SCHEMA_SCN = { $schema: 'https://json-schema.org/draft/2020-12/schema', $id: 'fsp.scenario/0.2', title: 'FSP scenario', type: 'object', required: ['schema', 'site', 'conditions'],
  properties: { schema: { const: 'fsp.scenario/0.2' }, site: { type: ['string', 'null'] }, seed: { type: ['integer', 'null'], minimum: 0, description: 'reproduces every randomised value below' },
    conditions: { type: 'object', properties: { tod: { enum: ['night', 'dusk', 'day'] }, weather: { enum: ['clear', 'fog', 'rain'] }, sensor: { enum: ['camera', 'thermal', 'lidar', 'ir'] } } },
    randomization: { type: ['object', 'null'], properties: { camera: { type: 'object' }, lidar: { type: 'object' }, gnss: { type: 'object' }, imu: { type: 'object' }, odom: { type: 'object' }, clutter: { type: 'integer' }, animals: { type: 'integer' }, changes: { type: 'integer' }, objects: { type: 'array' } } },
    changes: { type: 'array', items: { type: 'object', required: ['id', 'kind'], properties: { id: { type: 'string' }, kind: { enum: ['bag', 'jerrycan', 'ladder', 'van', 'spill'] }, class: { type: 'string' }, at: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 } } } },
    sensor_models: { type: 'object' }, outputs: { type: 'array', items: { type: 'string' } }, beats: { type: 'array' }, robots: { type: 'array' }, frame: { type: 'string' } } };

/* ---------- the console inside the Stack panel ---------- */
const ST = {
  title: { en: 'Integration console', pt: 'Consola de integração' },
  lede: { en: 'Everything this simulator does is also data a robot stack can use: a live event stream, an optional simulator-side ROS 2 bridge, and episodes you can drop into a training pipeline. Planned: an alert adapter that maps events onto a robot\'s own alert message.', pt: 'Tudo o que este simulador faz são também dados que uma pilha de robô pode usar: um fluxo de eventos ao vivo, uma ponte ROS 2 opcional do lado do simulador e episódios para um pipeline de treino. Planeado: um adaptador de alertas que mapeia os eventos para a mensagem de alerta do próprio robô.' },
  pipe: { en: 'Live data pipeline', pt: 'Pipeline de dados ao vivo' },
  stages: [{ en: 'Sense', pt: 'Sentir' }, { en: 'Understand on board', pt: 'Perceber a bordo' }, { en: 'Event', pt: 'Evento' }, { en: 'Redact', pt: 'Anonimizar' }, { en: 'Keep on site', pt: 'Guardar no local' }, { en: 'Leaves the site', pt: 'Sai do local' }],
  bridge: { en: 'ROS 2 bridge', pt: 'Ponte ROS 2' },
  bridgeHelp: { en: 'Run rosbridge_server on a dev machine (ros2 launch rosbridge_server rosbridge_websocket_launch.xml), then connect. Poses, events, a LiDAR scan, IMU, odometry, GNSS, /tf and radio diagnostics are published; a connected stack can drive UGV-1 here through /fsp/ugv1/cmd_vel. This is a simulator-side test bridge, not how any robot is integrated.', pt: 'Corre o rosbridge_server numa máquina de desenvolvimento (ros2 launch rosbridge_server rosbridge_websocket_launch.xml) e liga. São publicados poses, eventos, um varrimento LiDAR, IMU, odometria, GNSS, /tf e diagnóstico de rádio; uma pilha ligada pode conduzir aqui o UGV-1 por /fsp/ugv1/cmd_vel. É uma ponte de teste do lado do simulador, não a forma como qualquer robô é integrado.' },
  connect: { en: 'Connect', pt: 'Ligar' }, disconnect: { en: 'Disconnect', pt: 'Desligar' },
  loop: { en: 'Let a connected stack drive UGV-1', pt: 'Deixar uma pilha ligada conduzir o UGV-1' },
  data: { en: 'Episodes for training', pt: 'Episódios para treino' },
  dataHelp: { en: 'One zip per run: episode.jsonl (a header, every event and pose in time order, IMU, wheel odometry and GNSS with their noise and the truth beside them, and a summary), the scenario and both JSON Schemas. Your choices in the scenarios are saved as operator labels.', pt: 'Um zip por corrida: episode.jsonl (um cabeçalho, todos os eventos e poses por ordem, IMU, odometria e GNSS com o seu ruído e a verdade ao lado, e um resumo), o cenário e os dois JSON Schemas. As tuas escolhas nos cenários ficam como rótulos do operador.' },
  dlEp: { en: 'Save episode (.zip)', pt: 'Guardar episódio (.zip)' }, dlSc: { en: 'Scenario (.json)', pt: 'Cenário (.json)' }, dlSch: { en: 'Event schema', pt: 'Esquema de eventos' },
  loopT: { en: 'The self-improving loop', pt: 'O ciclo que se melhora' },
  loopS: [[{ en: 'Patrol', pt: 'Patrulhar' }, { en: 'rounds in the twin or on site', pt: 'rondas no gémeo ou no local' }], [{ en: 'Notice', pt: 'Notar' }, { en: 'events, not streams', pt: 'eventos, não streams' }], [{ en: 'Label', pt: 'Rotular' }, { en: 'operator decisions', pt: 'decisões do operador' }], [{ en: 'Rehearse', pt: 'Ensaiar' }, { en: 'rebuild and multiply in the twin', pt: 'reconstruir e multiplicar no gémeo' }], [{ en: 'Train', pt: 'Treinar' }, { en: 'post-train the 4B student', pt: 'pós-treinar o aluno de 4B' }], [{ en: 'Prove', pt: 'Provar' }, { en: 'closed-loop gates in the twin', pt: 'portas em ciclo fechado no gémeo' }], [{ en: 'Ship', pt: 'Enviar' }, { en: 'signed update to the fleet', pt: 'atualização assinada para a frota' }]]
};
const fmtB = b => b < 1e3 ? Math.round(b) + ' B' : b < 1e6 ? (b / 1e3).toFixed(1) + ' kB' : b < 1e9 ? (b / 1e6).toFixed(1) + ' MB' : (b / 1e9).toFixed(2) + ' GB';
function stackBuild(root) {
  const box = el('section', 'console'); box.appendChild(el('h2', 'ct', tr(ST.title))); box.appendChild(el('p', 'lede', tr(ST.lede)));
  const g = el('div', 'cgrid');
  /* pipeline */
  const p = el('div', 'cc'); p.appendChild(el('h3', '', tr(ST.pipe))); const pl = el('ol', 'pipe'); ST.stages.forEach((s, i) => { const li = el('li'); li.appendChild(el('span', '', tr(s))); li.appendChild(el('b', 'pv', '–')); pl.appendChild(li); }); p.appendChild(pl);
  const tail = el('pre', 'tail'); tail.setAttribute('aria-label', 'Latest events'); p.appendChild(tail); g.appendChild(p);
  /* bridge */
  const b = el('div', 'cc'); b.appendChild(el('h3', '', tr(ST.bridge))); b.appendChild(el('p', 'help', tr(ST.bridgeHelp)));
  const row = el('div', 'brow'); const inp = el('input'); inp.type = 'url'; inp.value = ROS.url; inp.setAttribute('aria-label', 'rosbridge URL'); inp.spellcheck = false; row.appendChild(inp);
  const cb = el('button', 'btn'); row.appendChild(cb); b.appendChild(row);
  const stt = el('p', 'bst'); b.appendChild(stt);
  const lp = el('label', 'chk'); const lc = el('input'); lc.type = 'checkbox'; lp.appendChild(lc); lp.appendChild(el('span', '', tr(ST.loop))); b.appendChild(lp);
  const tl = el('ul', 'topics'); TOPICS.forEach(([d, t, ty]) => { const li = el('li'); li.appendChild(el('i', d, d === 'out' ? '→' : '←')); li.appendChild(el('code', '', t)); li.appendChild(el('span', '', ty)); tl.appendChild(li); }); b.appendChild(tl);
  cb.addEventListener('click', () => { if (ROS.state === 'on' || ROS.state === 'connecting') { rosClose(); if (ROS.loop) rosLoop(false); stackLive(); } else rosConnect(inp.value.trim()); });
  lc.addEventListener('change', () => { if (lc.checked && ROS.state !== 'on') { lc.checked = false; toast({ en: 'Connect the bridge first.', pt: 'Liga primeiro a ponte.' }); return; } rosLoop(lc.checked); });
  g.appendChild(b);
  /* data */
  const d = el('div', 'cc'); d.appendChild(el('h3', '', tr(ST.data))); d.appendChild(el('p', 'help', tr(ST.dataHelp)));
  const dl = el('div', 'dl'); const b1 = el('button', 'btn', tr(ST.dlEp)), b2 = el('button', 'btn ghost', tr(ST.dlSc)), b3 = el('button', 'btn ghost', tr(ST.dlSch)); dl.append(b1, b2, b3); d.appendChild(dl);
  b1.addEventListener('click', () => { const z = episodeZip(); saveFile(z.name, z.blob); });
  b2.addEventListener('click', () => saveFile('fsp-scenario-' + (cur ? cur.sc.id : 'site') + '.json', scenarioText()));
  b3.addEventListener('click', () => saveFile('fsp-event-0.1.schema.json', JSON.stringify(SCHEMA, null, 2)));
  const kp = el('div', 'kpis'); ['events', 'alerts', 'labels', 'beats'].forEach(k => { const x = el('div'); x.appendChild(el('b', 'k-' + k, '0')); x.appendChild(el('span', '', tr({ events: { en: 'events', pt: 'eventos' }, alerts: { en: 'alerts', pt: 'alertas' }, labels: { en: 'operator labels', pt: 'rótulos do operador' }, beats: { en: 'scenes run', pt: 'cenas corridas' } }[k]))); kp.appendChild(x); }); d.appendChild(kp);
  g.appendChild(d);
  trainBuild(g); linkBuild(g);
  /* loop */
  const l = el('div', 'cc'); l.appendChild(el('h3', '', tr(ST.loopT))); const ol = el('ol', 'loop'); ST.loopS.forEach(([a, s2]) => { const li = el('li'); li.appendChild(el('b', '', tr(a))); li.appendChild(el('span', '', tr(s2))); ol.appendChild(li); }); l.appendChild(ol); g.appendChild(l);
  box.appendChild(g); root.appendChild(box);
  BUS.view = { pv: $$('.pv', box), tail, cb, stt, lc, inp, kp };
  stackLive(); trainLive(); linkLive();
}
function stackLive() {
  const v = BUS.view; if (!v || !v.tail.isConnected) { BUS.view = null; return; }
  const vals = [fmtB(BUS.raw), BUS.events ? tr({ en: 'judged', pt: 'avaliado' }) : '–', String(BUS.events), tr({ en: 'faces, plates', pt: 'rostos, matrículas' }), fmtB(BUS.kept), '0 B'];
  v.pv.forEach((e, i) => { if (e.textContent !== vals[i]) e.textContent = vals[i]; });
  v.pv[5].classList.add('zero');
  const ev = BUS.lines.filter(x => x.schema === 'fsp.event/0.1').slice(-4).map(x => JSON.stringify({ seq: x.seq, t: x.t, kind: x.kind, site: x.site, text: x.text, confidence: x.confidence })).join('\n');
  if (v.tail.textContent !== ev) v.tail.textContent = ev || '{ "waiting": "events appear here as the scenario plays" }';
  const on = ROS.state === 'on';
  v.cb.textContent = tr(on || ROS.state === 'connecting' ? ST.disconnect : ST.connect);
  v.stt.textContent = ROS.state === 'on' ? tr({ en: `Connected · sent ${ROS.outCount} · received ${ROS.inCount}`, pt: `Ligada · enviadas ${ROS.outCount} · recebidas ${ROS.inCount}` }) : ROS.state === 'connecting' ? tr({ en: 'Connecting…', pt: 'A ligar…' }) : ROS.state === 'error' ? (ROS.err || 'Error') : tr({ en: 'Not connected. The simulator works the same without it.', pt: 'Não ligada. O simulador funciona igual sem ela.' });
  v.stt.className = 'bst ' + ROS.state; v.lc.checked = ROS.loop;
  [['events', BUS.events], ['alerts', BUS.alerts], ['labels', BUS.labels], ['beats', BUS.beats]].forEach(([k, n]) => { const e = v.kp.querySelector('.k-' + k); if (e && e.textContent !== String(n)) e.textContent = String(n); });
}
/* ---------- training data: seeded randomisation, sensor and fault models, ground truth, before/after pairs ----------
   Every run is reproducible from one integer seed. The seed decides light, weather, clutter, wildlife, planted changes
   and the faults of each sensor. Capture writes what the robot saw together with the answers, in formats a training
   pipeline already reads: PNG, NumPy .npy, KITTI-style .bin point clouds, JSON and JSON Lines, packed in one .zip. */

/* ---------- small utilities: seeded random, zip, .npy, PNG, saving ---------- */
const mulberry = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const CRCT = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRCT[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const U8 = new TextEncoder();
/* a plain (stored) zip: every tool opens it, and PNG/NPY data would not shrink much anyway */
function zipBlob(files) {
  const parts = [], cen = []; let off = 0; const d = new Date();
  const tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const f of files) {
    const nm = U8.encode(f.name), data = f.data, c = crc32(data), lh = new DataView(new ArrayBuffer(30)), ch = new DataView(new ArrayBuffer(46));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, tm, 2], [12, dt, 2], [14, c, 4], [18, data.length, 4], [22, data.length, 4], [26, nm.length, 2], [28, 0, 2]].forEach(([o, v, n]) => n === 4 ? lh.setUint32(o, v, true) : lh.setUint16(o, v, true));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, tm, 2], [14, dt, 2], [16, c, 4], [20, data.length, 4], [24, data.length, 4], [28, nm.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, n]) => n === 4 ? ch.setUint32(o, v, true) : ch.setUint16(o, v, true));
    parts.push(lh.buffer, nm, data); cen.push(ch.buffer, nm); off += 30 + nm.length + data.length;
  }
  const cs = cen.reduce((s, b) => s + b.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...cen, e.buffer], { type: 'application/zip' });
}
function npyF32(f32, shape) {
  let h = `{'descr': '<f4', 'fortran_order': False, 'shape': (${shape.join(', ')}${shape.length === 1 ? ',' : ''}), }`;
  h += ' '.repeat((64 - (10 + h.length + 1) % 64) % 64) + '\n';
  const out = new Uint8Array(10 + h.length + f32.byteLength); out.set([0x93, 78, 85, 77, 80, 89, 1, 0]);
  new DataView(out.buffer).setUint16(8, h.length, true); out.set(U8.encode(h), 10); out.set(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength), 10 + h.length); return out;
}
const cvBytes = cv => new Promise(res => cv.toBlob(b => b.arrayBuffer().then(a => res(new Uint8Array(a))), 'image/png'));
function pngOf(w, h, fill) { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const x = cv.getContext('2d'), im = x.createImageData(w, h); fill(im.data); x.putImageData(im, 0, 0); return cvBytes(cv); }
/* files leave the page through the viewer's downloads capability; a plain link only when the page runs on its own */
let DLNS = null;
if (window.claude && typeof window.claude.use === 'function') window.claude.use('downloads').then(n => { DLNS = n; }).catch(() => {});
async function saveFile(name, data) {
  if (DLNS) {
    try { await DLNS.save({ filename: name, data }); toast({ en: 'Saved ' + name, pt: 'Guardado ' + name }); return true; }
    catch (e) { const c = e && e.code; if (c === 'declined') return false; toast(c === 'too_large' ? { en: 'That file is too large for this view. Capture fewer frames.', pt: 'Ficheiro demasiado grande aqui. Captura menos imagens.' } : c === 'host_unavailable' ? { en: 'This app cannot save files. Open the simulator in a browser to save.', pt: 'Esta app não guarda ficheiros. Abre o simulador num navegador.' } : { en: 'Saving did not work here (' + (c || 'unavailable') + ').', pt: 'Não foi possível guardar aqui (' + (c || 'indisponível') + ').' }, true); return false; }
  }
  if (!window.claude) { const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500); return true; }
  toast({ en: 'Saving files is not available in this view.', pt: 'Guardar ficheiros não está disponível aqui.' }, true); return false;
}

/* ---------- seeded domain randomisation ---------- */
const DR = { seed: 0, params: null, dyn: [], animals: [], changes: [], faults: true, sc: null };
function drSample(seed) {
  const r = mulberry(seed >>> 0), pick = (a, w) => { let x = r() * w.reduce((s, v) => s + v, 0); for (let i = 0; i < a.length; i++) { x -= w[i]; if (x <= 0) return a[i]; } return a[a.length - 1]; }, f = (v, n = 2) => +v.toFixed(n);
  const tod = pick(['night', 'dusk', 'day'], [.42, .23, .35]), weather = pick(['clear', 'fog', 'rain'], [.55, .18, .27]);
  return { seed: seed >>> 0, tod, weather,
    camera: { lens_rain: weather === 'rain' ? f(.35 + r() * .65) : 0, lens_dirt: r() < .45 ? f(r() * .7) : 0, led_flicker: tod !== 'day' && r() < .55 ? f(.3 + r() * .6) : 0, rolling_shutter: f(.3 + r() * .7), grain: f(.012 + r() * .03, 3) },
    lidar: { range_sigma_m: f(.012 + r() * .022, 3), extra_dropout: f(r() * .07, 3), glass_pass_through: f(.6 + r() * .3), wet_reflectivity_k: f(.4 + r() * .3) },
    gnss: { sigma_m: f(.5 + r() * 1.5), multipath_m: f(r() * 5), outages: r() < .2 },
    imu: { gyro_bias_dps: f((r() - .5) * .8, 3), accel_bias_mps2: f((r() - .5) * .12, 3) },
    odom: { slip: f(.01 + r() * (weather === 'rain' ? .09 : .035), 3) },
    clutter: 6 + Math.floor(r() * 11), animals: Math.floor(r() * 4), changes: 1 + Math.floor(r() * 3), place: Math.floor(r() * 4294967295), people: r() < .2 ? 0 : 1 + Math.floor(r() * 4) };
}
/* ---------- props, wildlife and planted changes, built from primitives with real-world sizes ---------- */
const drMat = (k, o) => mat('dr_' + k, o);
function drGroup(cls, t) { const g = new T.Group(); g.userData.cls = cls; g.userData.dr = true; g.userData.t = t; return g; }
function drFinish(g) { g.traverse(o => { o.userData.dr = true; if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } }); return g; }
const PROPS = {
  pallet(r) { const g = drGroup(12, .12), P = { parent: g }, m = drMat('pallet', { color: 0x9a7b55, roughness: .92 }); for (const z of [-.5, 0, .5]) put(new T.BoxGeometry(1.2, .1, .1), m, 0, .05, z, .12, P); for (let i = 0; i < 5; i++) put(new T.BoxGeometry(.14, .022, 1.2), m, -.53 + i * .265, .111, 0, .12, P); return g; },
  cone(r) { const g = drGroup(12, .14), P = { parent: g }; put(new T.BoxGeometry(.38, .03, .38), drMat('coneB', { color: 0x1a1a1a, roughness: .9 }), 0, .015, 0, .14, P); put(new T.CylinderGeometry(.03, .16, .7, 20, 1, true), drMat('cone', { color: 0xf0501e, roughness: .55, side: T.DoubleSide }), 0, .38, 0, .14, P); put(new T.CylinderGeometry(.075, .11, .12, 20, 1, true), drMat('coneW', { color: 0xf2f2ee, roughness: .4, side: T.DoubleSide }), 0, .45, 0, .14, P); return g; },
  barrel(r) { const g = drGroup(12, .12), P = { parent: g }, c = [0x1f4e8c, 0x8f2a22, 0x2e5a3a][Math.floor(r() * 3)]; put(new T.CylinderGeometry(.29, .29, .88, 24), drMat('barrel' + c, { color: c, roughness: .5, metalness: .35 }), 0, .44, 0, .12, P); for (const y of [.3, .6]) put(new T.TorusGeometry(.295, .012, 6, 24).rotateX(Math.PI / 2), drMat('barrelR', { color: 0x30363a, metalness: .6, roughness: .5 }), 0, y, 0, .12, P); return g; },
  bin(r) { const g = drGroup(12, .12), P = { parent: g }, c = r() < .5 ? 0x2d5a3a : 0x3b4045; put(rbox(.58, .95, .72, .04), drMat('bin' + c, { color: c, roughness: .6 }), 0, .53, 0, .12, P); put(rbox(.62, .05, .76, .02), drMat('binL', { color: 0x24272a, roughness: .6 }), 0, 1.03, 0, .12, P); for (const x of [-.25, .25]) put(new T.CylinderGeometry(.1, .1, .05, 16).rotateZ(Math.PI / 2), TYRE(), x, .1, -.33, .12, P); return g; },
  box(r) { const g = drGroup(12, .1), P = { parent: g }, s = .35 + r() * .3; put(rbox(s * 1.3, s, s, .01), drMat('box', { color: 0xb08b5b, roughness: .95 }), 0, s / 2, 0, .1, P); put(new T.BoxGeometry(s * 1.31, .03, .06), drMat('tape', { color: 0xc9b48a, roughness: .5 }), 0, s + .002, 0, .1, P); return g; },
  tyre(r) { const g = drGroup(12, .1), P = { parent: g }; put(new T.TorusGeometry(.33, .13, 12, 28).rotateX(Math.PI / 2), TYRE(), 0, .13, 0, .1, P); return g; }
};
const CHANGES = {
  bag(r) { const g = drGroup(14, .3), P = { parent: g }; put(rbox(.34, .46, .2, .06), drMat('pack', { color: [0x22262a, 0x2c3a52, 0x4a3a2a][Math.floor(r() * 3)], roughness: .85 }), 0, .23, 0, .3, P); put(rbox(.26, .16, .08, .03), drMat('pack2', { color: 0x15181b, roughness: .8 }), 0, .17, .13, .3, P); return g; },
  jerrycan(r) { const g = drGroup(14, .2), P = { parent: g }; put(rbox(.35, .46, .17, .03), drMat('jerry', { color: 0xa52a1e, roughness: .45, metalness: .2 }), 0, .23, 0, .2, P); put(new T.CylinderGeometry(.03, .03, .07, 12), drMat('jerryC', { color: 0x202020 }), .12, .5, 0, .2, P); return g; },
  ladder(r) { const g = drGroup(14, .12), P = { parent: g }, m = drMat('alu', { color: 0xb8bfc4, metalness: .7, roughness: .35 }); for (const s of [-1, 1]) { for (const x of [-.24, .24]) { const rail = put(new T.BoxGeometry(.05, 2.1, .03), m, x, 1, s * .3, .12, P); rail.rotation.x = s * .29; } } for (let i = 1; i < 7; i++) { const y = i * .28; put(new T.BoxGeometry(.48, .03, .05), m, 0, y, .3 - y * .14, .12, P); } return g; },
  van(r) { const g = van(0xd9dcdc, .3, cur.sc.group); g.userData.cls = 5; g.userData.dr = true; return g; },
  fence_cut(r) {   /* damage to the fence it stands on: a crawl hole at the foot or a cut slit, torn wire ends, a bent-back flap, cut wire on the ground */
    const g = drGroup(14, .25), P = { parent: g }, wire = drMat('fwire', { color: 0x9aa3a8, metalness: .55, roughness: .5 });
    const crawl = r() < .55, cx = (r() - .5) * 1.2, hw = crawl ? .32 + r() * .3 : .16 + r() * .1, hh = crawl ? .5 + r() * .4 : 1.0 + r() * .6, y0 = crawl ? .02 : .15, cy = y0 + hh / 2;
    FENCE_HOLES.push({ root: g, c: new T.Vector3(cx, cy, 0), rx: hw, ry: hh / 2, seed: r() * 6.28 });
    for (let i = 0; i < 26; i++) {   /* torn ends around the rim, bent out of the fence plane */
      const a = i / 26 * Math.PI * 2 + r() * .2, len = .06 + r() * .14, w = put(new T.CylinderGeometry(.006, .006, len, 4), wire, cx + Math.cos(a) * hw * (.95 + r() * .15), cy + Math.sin(a) * hh / 2 * (.95 + r() * .15), (r() - .5) * .1, .25, P);
      w.rotation.set((r() - .5) * 2.4, 0, a + Math.PI / 2 + (r() - .5) * 1.2);
    }
    const fw = hw * (1.1 + r() * .4), fh = hh * (.5 + r() * .3), flap = put(new T.PlaneGeometry(fw, fh), linkMat(), 0, 0, 0, .25, P), sd = r() < .5 ? 1 : -1;
    flap.geometry.translate(fw / 2, 0, 0); flap.geometry.attributes.uv.array.forEach((v, i, a) => { a[i] = i % 2 ? v * fh / .085 : v * fw / .085; });
    flap.position.set(cx + hw * .7, y0 + fh / 2 + .02, .02 * sd); flap.rotation.set(0, sd * (.9 + r() * .7), (r() - .5) * .25); flap.customDepthMaterial = linkDepth(); flap.userData.thin = true;
    for (let i = 0; i < 4; i++) { const w = put(new T.CylinderGeometry(.005, .005, .2 + r() * .35, 4).rotateZ(Math.PI / 2), wire, cx + (r() - .5) * 1.0, .012, sd * (.15 + r() * .5), .25, P); w.rotation.y = r() * 3; }
    return drFinish(g);
  },
  spill(r) { const g = drGroup(14, .08); put(new T.CircleGeometry(1, 40).rotateX(-Math.PI / 2).scale(1.4 + r(), 1, .9 + r() * .6), drMat('spill', { color: 0x0b0c0d, roughness: .04, metalness: .2, polygonOffset: true, polygonOffsetFactor: -2 }), 0, .015, 0, .08, { parent: g, cast: false }); return g; }
};
function animal(kind, r) {
  const sz = kind === 'boar' ? 1.15 : kind === 'dog' ? .85 : .7, col = kind === 'boar' ? 0x3a3028 : kind === 'dog' ? 0x6b4a2b : 0xa9531f;
  const g = drGroup(13, .78), P = { parent: g }, m = drMat('fur' + kind, { color: col, roughness: .95 }), dk = drMat('furD', { color: 0x1d1814, roughness: .9 });
  const body = put(new T.CapsuleGeometry(.17 * sz, .5 * sz, 6, 12).rotateZ(Math.PI / 2), m, 0, .45 * sz, 0, .78, P); body.scale.set(1, kind === 'boar' ? 1.25 : 1, kind === 'boar' ? 1.15 : 1);
  const head = new T.Group(); head.position.set(.42 * sz, .55 * sz, 0); g.add(head);
  put(new T.SphereGeometry(.13 * sz, 14, 10), m, 0, 0, 0, .8, { parent: head }); put(new T.ConeGeometry(.07 * sz, .22 * sz, 10).rotateZ(-Math.PI / 2), kind === 'boar' ? dk : m, .16 * sz, -.03 * sz, 0, .8, { parent: head });
  if (kind !== 'boar') for (const z of [-.06, .06]) put(new T.ConeGeometry(.035 * sz, .1 * sz, 6), m, -.02, .13 * sz, z * sz, .7, { parent: head });
  const legs = []; for (const [x, z] of [[.24, .09], [.24, -.09], [-.24, .09], [-.24, -.09]]) { const hip = new T.Group(); hip.position.set(x * sz, .36 * sz, z * sz); g.add(hip); put(new T.CylinderGeometry(.03 * sz, .025 * sz, .36 * sz, 8).translate(0, -.18 * sz, 0), kind === 'boar' ? dk : m, 0, 0, 0, .7, { parent: hip }); legs.push(hip); }
  const tail = put(new T.CylinderGeometry(.03 * sz, .012 * sz, .26 * sz, 8).rotateZ(1.1), m, -.4 * sz, .52 * sz, 0, .65, P);
  g.userData.walk = { legs, head, tail, ph: r() * 6, spd: 0, hd: r() * 6.28, want: .6 + r() * .8, wait: 0, home: null, sz };
  return g;
}
function drClear() {
  for (const o of DR.dyn) { if (o.parent) o.parent.remove(o); }
  DR.dyn = []; DR.animals = []; DR.changes = []; DR.people = 0; FENCE_HOLES.length = 0;
}
const drRay = new T.Raycaster(); drRay.firstHitOnly = true;
function surfAt(sc, x, z, y0 = 60) { if (!sc.bvh) return null; drRay.set(tv.set(x, y0, z), tv2.set(0, -1, 0)); drRay.far = 200; const h = drRay.intersectObject(sc.bvh, false)[0]; if (!h) return null; return { y: h.point.y, cls: sc.bvh.geometry.attributes.cls.getX(h.face.a), ny: h.face.normal.y }; }
/* places things on open ground around UGV-1, most of them ahead of it where its camera and LiDAR will meet them */
function drPlace(sc, r, minD = 4, maxD = 40, sep = 1.6) {
  const o = R1.g.position, hd = R1.g.rotation.y;
  for (let k = 0; k < 120; k++) {
    const a = r() < .7 ? hd + (r() - .5) * 2.4 : r() * 6.283, d = minD + Math.sqrt(r()) * (maxD - minD), x = o.x + Math.cos(a) * d, z = o.z - Math.sin(a) * d;
    const g = surfAt(sc, x, z, o.y + 40); if (!g || g.cls !== 1 || g.ny < .86) continue;
    if (DR.dyn.some(q => Math.hypot(q.position.x - x, q.position.z - z) < sep)) continue;
    return new T.Vector3(x, sc.ground ? sc.ground(x, z) : g.y, z);
  }
  return null;
}
function drPerson(r, pose) {   /* a person of random build and clothing, posed; class 6 like the scripted actors */
  const g = drGroup(6, .93), P = { parent: g }, H = (.88 + r() * .2) * (pose === 'crouch' ? .62 : pose === 'seated' ? .76 : 1), W = .9 + r() * .25;
  const pick = a => a[Math.floor(r() * a.length)], jacket = pick([0x353b42, 0x1f2a44, 0x5a2e2a, 0x2f4a2f, 0xc9c43a, 0xd2d6da, 0x111214, 0x6b4f2a, 0xe07a1f, 0x24282e, 0x3b352d]);
  const trous = pick([0x2a2f36, 0x1b1f28, 0x3d3a33, 0x4a5560, 0x181a1e]), skin = pick([0xe0b8a0, 0xc69476, 0x8a6a58, 0x5c3e2e]);
  const jk = drMat('pj' + jacket, { color: jacket, roughness: .85 }), cl = drMat('pt' + trous, { color: trous, roughness: .9 }), sk = drMat('ps' + skin, { color: skin, roughness: .7 });
  const s = (r() - .5) * (pose === 'walk' ? 1.1 : .15), limb = (rad, l, m, x, y, rx) => { const q = new T.Group(); q.position.set(x, y, 0); q.rotation.x = rx; g.add(q); put(new T.CapsuleGeometry(rad, l, 6, 10).translate(0, -l / 2 - rad * .5, 0), m, 0, 0, 0, .9, { parent: q }); return q; };
  if (pose === 'crouch') {
    for (const x of [-.12, .12]) { const th = limb(.09, .42, cl, x * W, .55, -1.35); limb(.085, .42, cl, x * W, .52, .15).position.z = .38; }
    put(new T.CapsuleGeometry(.2 * W, .4, 8, 14), jk, 0, .82, .12, .93, P).rotation.x = .55;
    for (const x of [-.27, .27]) limb(.065, .48, jk, x * W, 1.02, -1.0);
    put(new T.SphereGeometry(.12, 16, 12), sk, 0, 1.12, .34, .99, P);
  } else if (pose === 'seated') {
    /* seated posture (bench, kerb, low crate): targets real-field far seated person recall gap */
    if (r() < .65) put(rbox(.56, .44, .44, .03), drMat('seat' + (r() < .5 ? 'w' : 'c'), { color: r() < .5 ? 0x6b5842 : 0x565a5e, roughness: .92 }), 0, .22, -.04, .12, P);
    for (const x of [-.11, .11]) {
      limb(.088, .42, cl, x * W, .50, -1.52);   /* thighs forward */
      const sh = limb(.078, .44, cl, x * W, .46, .08); sh.position.z = .42;   /* shins down */
    }
    const torso = put(new T.CapsuleGeometry(.2 * W, .42, 8, 14), jk, 0, .82, -.02, .93, P); torso.scale.set(1, 1, .68); torso.rotation.x = .12 + (r() - .5) * .16;
    for (const x of [-.27, .27]) limb(.065, .46, jk, x * W, 1.04, -.65 + (r() - .5) * .25);
    put(new T.SphereGeometry(.12, 16, 12), sk, 0, 1.24, .05, .99, P);
    if (r() < .4) put(new T.SphereGeometry(.125, 14, 8, 0, 6.283, 0, 1.6), drMat('hood', { color: jacket, roughness: .9 }), 0, 1.26, .05, .9, P);
  } else {
    limb(.085, .68, cl, -.11 * W, .9, s); limb(.085, .68, cl, .11 * W, .9, -s);
    put(new T.CapsuleGeometry(.2 * W, .42, 8, 14), jk, 0, 1.25, 0, .93, P).scale.set(1, 1, .65);
    limb(.065, .5, jk, -.29 * W, 1.5, -s * .8); limb(.065, .5, jk, .29 * W, 1.5, s * .8);
    put(new T.SphereGeometry(.12, 16, 12), sk, 0, 1.74, 0, .99, P);
    if (r() < .35) put(new T.SphereGeometry(.125, 14, 8, 0, 6.283, 0, 1.6), drMat('hood', { color: jacket, roughness: .9 }), 0, 1.76, 0, .9, P);
  }
  g.scale.setScalar(H); return g;
}
/* left luggage and a person lying down: the classes the base generator could not make (kept in their own stream, opt-in) */
function drLying(r) {   /* a person lying on the ground: a standing build rotated flat, inside an outer group that carries the class */
  const inner = drPerson(r, 'stand'); delete inner.userData.cls;
  const g = drGroup(6, .93); inner.rotation.x = -Math.PI / 2; inner.position.y = .13 * inner.scale.y; g.add(inner); return g;
}
const LEFT = {
  suitcase(r) { const g = drGroup(14, .25), P = { parent: g }, c = [0x23272c, 0x7a1f1f, 0x1f3a5a, 0x5b5f63][Math.floor(r() * 4)], w = .38 + r() * .12, h = .6 + r() * .18; put(rbox(w, h, .24, .04), drMat('case' + c, { color: c, roughness: .55, metalness: .1 }), 0, h / 2 + .05, 0, .25, P); put(rbox(.2, .22, .03, .01), drMat('caseH', { color: 0x15181b, roughness: .5 }), 0, h + .14, 0, .25, P); for (const x of [-.14, .14]) put(new T.CylinderGeometry(.03, .03, .03, 10).rotateZ(Math.PI / 2), drMat('caseW', { color: 0x111315 }), x, .03, .07, .25, P); return g; },
  handbag(r) { const g = drGroup(14, .15), P = { parent: g }, c = [0x5a2f1d, 0x1b1d20, 0x8a2f3c, 0xb59a6b][Math.floor(r() * 4)]; put(rbox(.32, .22, .12, .05), drMat('hb' + c, { color: c, roughness: .6 }), 0, .11, 0, .15, P); put(new T.TorusGeometry(.1, .012, 6, 18, Math.PI), drMat('hbS', { color: 0x1a1a1a, roughness: .7 }), 0, .22, 0, .15, P); return g; }
};
function drExtras(P, sc) {
  const r = mulberry((P.place ^ 0x5bd1e995) >>> 0), add = (g, p, kind) => { g.position.copy(p); g.rotation.y = r() * 6.283; g.userData.kind = kind; sc.group.add(drFinish(g)); DR.dyn.push(g); return g; };
  if (r() < .6) { const p = drPlace(sc, r, 4, 30, 1.6); if (p) { add(drLying(r), p, 'person_lying'); DR.people = (DR.people || 0) + 1; } }
  const n = r() < .25 ? 0 : 1 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) { const k = r() < .5 ? 'suitcase' : 'handbag', p = drPlace(sc, r, 4, 30, 1.2); if (p) add(LEFT[k](r), p, k); }
}
function fencePlace(sc, r) {   /* a point on one of this site's fence lines, 6-35 m from the robot, panel set just inside the line */
  const o = R1.g.position, segs = FENCE_SEGS.filter(f => f.g === sc.group);
  for (let k = 0; k < 60 && segs.length; k++) {
    const f = segs[Math.floor(r() * segs.length)], t = .1 + r() * .8, x = f.a[0] + (f.b[0] - f.a[0]) * t, z = f.a[1] + (f.b[1] - f.a[1]) * t, d = Math.hypot(x - o.x, z - o.z);
    if (d < 6 || d > 35) continue;
    const ang = Math.atan2(-(z - o.z), x - o.x) - R1.g.rotation.y, da = Math.abs(Math.atan2(Math.sin(ang), Math.cos(ang)));
    if (k < 45 && da > .6) continue;   /* mostly ahead of the robot, where its camera looks */
    const L = Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]) || 1, nx = -(f.b[1] - f.a[1]) / L, nz = (f.b[0] - f.a[0]) / L, sg = (o.x - x) * nx + (o.z - z) * nz > 0 ? 1 : -1;
    const px = x + nx * sg * .02, pz = z + nz * sg * .02, gy = sc.ground ? sc.ground(px, pz) : (surfAt(sc, px, pz, o.y + 40) || { y: f.yf(px, pz) }).y;
    return { p: new T.Vector3(px, gy, pz), yaw: -Math.atan2(f.b[1] - f.a[1], f.b[0] - f.a[0]) };
  }
  return null;
}
function drSpawn(P, sc) {
  const r = mulberry(P.place), add = (g, p) => { g.position.copy(p); g.rotation.y = r() * 6.283; sc.group.add(drFinish(g)); DR.dyn.push(g); return g; };
  const pk = Object.keys(PROPS); for (let i = 0; i < P.clutter; i++) { const p = drPlace(sc, r); if (p) { const k = pk[Math.floor(r() * pk.length)], g = add(PROPS[k](r), p); g.userData.kind = k; } }
  if (sc.id !== 'lab') for (let i = 0; i < P.animals; i++) { const p = drPlace(sc, r, 8, 50, 3); if (!p) continue; const ak = ['dog', 'fox', 'boar'][Math.floor(r() * 3)], a = add(animal(ak, r), p); a.userData.kind = ak; a.userData.walk.home = p.clone(); DR.animals.push(a); }
  const ck = [...Object.keys(CHANGES), 'fence_cut']; for (let i = 0; i < P.changes; i++) { const kind = ck[Math.floor(r() * ck.length)], fp = kind === 'fence_cut' ? fencePlace(sc, r) : null, p = fp ? fp.p : drPlace(sc, r, 5, 40, kind === 'van' ? 6 : 2); if (!p) continue; const g = add(CHANGES[kind](r), p); if (fp) g.rotation.y = fp.yaw; DR.changes.push({ id: 'change_' + (i + 1), kind, root: g }); }
  for (let i = 0; i < (P.people || 0); i++) {   /* people: walking, standing, seated (near and far up to 55 m), crouched at the fence */
    const roll = r(), crouch = roll < .22, seated = !crouch && roll < .48;
    const fp = crouch ? fencePlace(sc, r) : null, p = fp ? fp.p : drPlace(sc, r, seated ? 6 : 4, seated ? 55 : 48, 1.2); if (!p) continue;
    const pose = crouch ? 'crouch' : seated ? 'seated' : r() < .55 ? 'walk' : 'stand', g = add(drPerson(r, pose), p); g.userData.kind = 'person_' + pose; if (fp) g.rotation.y = fp.yaw + (r() < .5 ? 0 : Math.PI) + (r() - .5) * .6;
    DR.people = (DR.people || 0) + 1;
  }
  if (DR.extras) drExtras(P, sc);   /* v6 extras: a separate seeded stream (P.place ^ constant), so the scene above is identical with extras off */
  if (sensor === 'thermal') swapThermal(sc.group, true);
  DR.sc = sc; sc.bvhDirty = true;
}
function drApply(seed) {
  if (!cur || busy) return;
  const sc = cur.sc; lidarPrep(sc);
  DR.seed = seed >>> 0; const P = drSample(DR.seed); DR.params = P;
  const tb = $(`[data-tod="${P.tod}"]`), wb = $(`[data-wx="${P.weather}"]`); if (tb) tb.click(); if (wb) wb.click();
  Object.assign(LIDM, { sigma: P.lidar.range_sigma_m, extraDrop: P.lidar.extra_dropout, glassPass: P.lidar.glass_pass_through, wetK: P.lidar.wet_reflectivity_k });
  drClear(); drSpawn(P, sc); NAV.prev = null;
  busEvent('randomize', { en: `Site state drawn from seed ${DR.seed}: ${P.tod}, ${P.weather}, ${DR.dyn.length - DR.animals.length - DR.changes.length} props, ${DR.animals.length} animals, ${DR.changes.length} planted changes`, pt: `Estado do local a partir da semente ${DR.seed}: ${DR.dyn.length - DR.animals.length - DR.changes.length} objetos, ${DR.animals.length} animais, ${DR.changes.length} alterações plantadas` }, { seed: DR.seed });
  trainLive();
}
/* wildlife: wander, stop to graze, turn back at the edge of their patch or at anything that is not open ground */
function dynStep(dt) {
  if (!cur || !DR.animals.length || DR.sc !== cur.sc) return;
  const sc = cur.sc;
  for (const a of DR.animals) {
    const w = a.userData.walk;
    if (w.wait > 0) { w.wait -= dt; w.spd = Math.max(0, w.spd - dt * 2); w.head.rotation.z = lerp(w.head.rotation.z, -.55, dt * 2); }
    else { w.spd = Math.min(w.want, w.spd + dt); w.head.rotation.z = lerp(w.head.rotation.z, 0, dt * 3); w.hd += (Math.random() - .5) * dt * 1.6; if (Math.random() < dt * .08) w.wait = 2 + Math.random() * 5; }
    const nx = a.position.x + Math.cos(w.hd) * w.spd * dt, nz = a.position.z - Math.sin(w.hd) * w.spd * dt, gnd = surfAt(sc, nx, nz, a.position.y + 4);
    if (!gnd || gnd.cls !== 1 || gnd.ny < .8 || Math.hypot(nx - w.home.x, nz - w.home.z) > 22) { w.hd += Math.PI * (.6 + Math.random() * .4); continue; }
    a.position.set(nx, lerp(a.position.y, sc.ground ? sc.ground(nx, nz) : gnd.y, Math.min(1, dt * 8)), nz); a.rotation.y = angLerp(a.rotation.y, w.hd, Math.min(1, dt * 4));
    w.ph += dt * w.spd * 9 / w.sz; w.legs.forEach((l, i) => { l.rotation.z = Math.sin(w.ph + (i === 0 || i === 3 ? 0 : Math.PI)) * .55 * Math.min(1, w.spd * 1.5); }); w.tail.rotation.x = Math.sin(simT * 3 + w.ph) * .25;
  }
}

/* ---------- camera faults: raindrops and dirt on the lens, LED flicker banding, rolling-shutter skew ---------- */
const lensPass = new X.ShaderPass({
  uniforms: { tDiffuse: { value: null }, uT: { value: 0 }, uOn: { value: 0 }, uTh: { value: 0 }, uIr: { value: 0 }, uRes: { value: new T.Vector2(640, 512) }, uGrain: { value: 0 }, uRain: { value: 0 }, uDirt: { value: 0 }, uFlick: { value: 0 }, uRS: { value: 0 }, uYaw: { value: 0 }, uAsp: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uT, uOn, uTh, uIr, uGrain, uRain, uDirt, uFlick, uRS, uYaw, uAsp; uniform vec2 uRes; varying vec2 vUv;
float h1(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
void main(){
  vec2 uv = vUv;
  if (uTh > .5) uv = (floor(uv * uRes) + .5) / uRes;                       /* a 640 x 512 microbolometer grid */
  if (uOn > .5) uv.x += (uv.y - .5) * uRS * clamp(uYaw, -2.5, 2.5) * .018;
  vec2 off = vec2(0.); float drop = 0.;
  if (uOn > .5 && uRain > 0.) for (int k = 0; k < 2; k++) {
    vec2 g = vec2(vUv.x * uAsp, vUv.y) * (7. + float(k) * 5.) + float(k) * 3.7, id = floor(g), f = fract(g) - .5;
    if (h1(id + 7.) < uRain * .6) {
      vec2 c = (vec2(h1(id + 1.), h1(id + 2.)) - .5) * .5; float rad = .1 + .2 * h1(id + 3.);
      c.y -= fract(uT * .04 * (.3 + h1(id + 4.)) + h1(id + 5.)) * .35 * step(.65, h1(id + 6.));
      vec2 dd = (f - c) * vec2(1., .82); float m = smoothstep(rad, rad * .7, length(dd));
      off -= dd * m * .07 / (1. + float(k)); drop = max(drop, m);
    }
  }
  vec4 c = texture2D(tDiffuse, uv + off);
  if (uTh > .5) {                                                          /* soft optics, temporal noise (NETD), column fixed-pattern noise, vignetting */
    vec2 px = 1. / uRes; c = c * .4 + (texture2D(tDiffuse, uv + vec2(px.x, 0.)) + texture2D(tDiffuse, uv - vec2(px.x, 0.)) + texture2D(tDiffuse, uv + vec2(0., px.y)) + texture2D(tDiffuse, uv - vec2(0., px.y))) * .15;
    c.rgb += (h1(vUv * 913. + fract(uT) * 37.) - .5) * .032 + (h1(vec2(floor(vUv.x * uRes.x), 3.)) - .5) * .02;
    vec2 q = vUv - .5; c.rgb *= .9 + .1 * (1. - dot(q, q) * 2.6);
  }
  if (uIr > .5) {                                                          /* the IR illuminator's hot spot, then sensor noise */
    vec2 q = (vUv - .5) * vec2(uAsp, 1.); c.rgb *= mix(.5, 1.2, exp(-dot(q, q) * 3.)); c.rgb += (h1(vUv * 777. + fract(uT) * 91.) - .5) * .055;
  }
  if (uOn < .5) { gl_FragColor = c; return; }
  if (drop > 0.) { vec4 b = (texture2D(tDiffuse, uv + off + vec2(.005, 0.)) + texture2D(tDiffuse, uv + off - vec2(.005, 0.)) + texture2D(tDiffuse, uv + off + vec2(0., .007)) + texture2D(tDiffuse, uv + off - vec2(0., .007))) * .25; c = mix(c, b * 1.05, drop * .75); }
  if (uDirt > 0.) {
    float s = smoothstep(.56, .86, n2(vUv * vec2(uAsp, 1.) * 4.1 + 11.) * .72 + n2(vUv * 15.) * .28), s2 = smoothstep(.72, .96, n2(vUv * vec2(uAsp, 1.) * 1.9 + 3.)), k = clamp((s * .8 + s2 * .5) * uDirt, 0., .85);
    vec4 bl = (texture2D(tDiffuse, uv + vec2(.009, .006)) + texture2D(tDiffuse, uv - vec2(.009, .006)) + texture2D(tDiffuse, uv + vec2(-.007, .01)) + texture2D(tDiffuse, uv + vec2(.007, -.01))) * .25;
    c.rgb = mix(c.rgb, bl.rgb * vec3(.84, .77, .66) + .025, k);
  }
  if (uFlick > 0.) c.rgb *= 1. - uFlick * .12 * (.5 + .5 * sin(vUv.y * 18.85 + uT * 63.));   /* mains flicker under a rolling shutter: about 3 broad bands */
  c.rgb += (h1(vUv * 913. + fract(uT) * 37.) - .5) * uGrain;
  gl_FragColor = c;
}` });
composer.addPass(lensPass);
const lensU = lensPass.uniforms;
function lensSet(robotCam) {
  const P = DR.params, on = robotCam && DR.faults && P ? 1 : 0;
  lensU.uOn.value = on; lensU.uTh.value = sensor === 'thermal' ? 1 : 0; lensU.uIr.value = sensor === 'ir' ? 1 : 0; lensU.uT.value = simT; lensU.uAsp.value = W / H; lensU.uRes.value.set(Math.round(512 * W / H), 512);
  if (!P) return;
  lensU.uRain.value = weather === 'rain' ? Math.max(P.camera.lens_rain, .35) : 0; lensU.uDirt.value = P.camera.lens_dirt; lensU.uFlick.value = todName === 'day' ? 0 : P.camera.led_flicker * clamp((todNow.lamps - .2) / .6, 0, 1);   /* only when the site lights are on */ lensU.uRS.value = P.camera.rolling_shutter;
  lensU.uT.value = simT; lensU.uYaw.value = NAV.w || 0; lensU.uAsp.value = W / H;
  lensU.uGrain.value = P.camera.grain;
}

/* ---------- navigation sensors: IMU, wheel odometry, GNSS with multipath, outages and the airfield spoofer ---------- */
const GEO = { lat: 38.7, lon: -9.2, note: 'nominal origin for the simulated sites, not a real location' };
const NAV = { t: 0, gT: 0, sT: 0, prev: null, v: 0, w: 0, bg: 0, ba: 0, gb: { x: 0, y: 0 }, odo: null, lidOff: null };
const DEF = { imu: { gyro_bias_dps: 0, accel_bias_mps2: 0 }, odom: { slip: .015 }, gnss: { sigma_m: .8, multipath_m: 1, outages: false } };
function busLine(rec) { BUS.lines.push(rec); if (BUS.lines.length > 60000) BUS.lines.splice(0, 10000); }
const quatZ = y => ({ x: 0, y: 0, z: +Math.sin(y / 2).toFixed(6), w: +Math.cos(y / 2).toFixed(6) });
function skyBlock(sc, p) { if (!sc.bvh) return 0; let n = 0; for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; drRay.set(tv.set(p.x, p.y + 1.5, p.z), tv2.set(Math.cos(a) * .82, .57, Math.sin(a) * .82)); drRay.far = 60; if (drRay.intersectObject(sc.bvh, false)[0]) n++; } return n / 8; }
function trainTick(dt) {
  dynStep(dt); lensSet(active === pov);
  if (!cur || busy || !R1.g.visible) return;
  if ((NAV.t += dt) < .1) return; const h = NAV.t; NAV.t = 0;
  const P = poseOf(R1), M = DR.params || DEF, st = rosStamp();
  if (!NAV.prev || Math.hypot(P.x - NAV.prev.x, P.y - NAV.prev.y) > 6) { NAV.prev = P; NAV.odo = { x: P.x, y: P.y, yaw: P.yaw }; NAV.v = 0; return; }
  let dyaw = P.yaw - NAV.prev.yaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw));
  const fwd = (P.x - NAV.prev.x) * Math.cos(P.yaw) + (P.y - NAV.prev.y) * Math.sin(P.yaw), v = fwd / h, w = dyaw / h, a = (v - NAV.v) / h; NAV.v = v; NAV.w = w; NAV.prev = P;
  NAV.bg += gauss() * .0006 * Math.sqrt(h); NAV.ba += gauss() * .002 * Math.sqrt(h);
  const gz = w + M.imu.gyro_bias_dps * Math.PI / 180 + NAV.bg + gauss() * .004, ax = a + M.imu.accel_bias_mps2 + NAV.ba + gauss() * .04, az = 9.81 + gauss() * .04;
  const slip = M.odom.slip * (Math.abs(w) > .25 ? 2.5 : 1) * (weather === 'rain' ? 1.6 : 1), vm = v * (1 - slip) + gauss() * .01;
  NAV.odo.yaw += gz * h; NAV.odo.x += vm * h * Math.cos(NAV.odo.yaw); NAV.odo.y += vm * h * Math.sin(NAV.odo.yaw);
  const t = +simT.toFixed(2), O = NAV.odo;
  busLine({ schema: 'fsp.imu/0.1', t, robot: 'ugv1', gyro: [0, 0, +gz.toFixed(5)], accel: [+ax.toFixed(4), 0, +az.toFixed(4)] });
  busLine({ schema: 'fsp.odom/0.1', t, robot: 'ugv1', x: +O.x.toFixed(3), y: +O.y.toFixed(3), yaw: +O.yaw.toFixed(4), v: +vm.toFixed(3), w: +gz.toFixed(4), truth: { x: P.x, y: P.y, yaw: P.yaw } });
  if (ROS.state === 'on') {
    rosPub('/fsp/ugv1/imu', { header: { frame_id: 'ugv1/base_link', stamp: st }, orientation: quatZ(O.yaw), orientation_covariance: [.01, 0, 0, 0, .01, 0, 0, 0, .02], angular_velocity: { x: 0, y: 0, z: gz }, angular_velocity_covariance: [1.6e-5, 0, 0, 0, 1.6e-5, 0, 0, 0, 1.6e-5], linear_acceleration: { x: ax, y: 0, z: az }, linear_acceleration_covariance: [.0016, 0, 0, 0, .0016, 0, 0, 0, .0016] });
    rosPub('/fsp/ugv1/odom', { header: { frame_id: 'odom', stamp: st }, child_frame_id: 'ugv1/base_link', pose: { pose: { position: { x: O.x, y: O.y, z: 0 }, orientation: quatZ(O.yaw) }, covariance: new Array(36).fill(0) }, twist: { twist: { linear: { x: vm, y: 0, z: 0 }, angular: { x: 0, y: 0, z: gz } }, covariance: new Array(36).fill(0) } });
    if (!NAV.lidOff) { R1.g.updateMatrixWorld(true); R1.lidar.getWorldPosition(lidO); const l = R1.g.worldToLocal(lidO.clone()); NAV.lidOff = { x: +l.x.toFixed(3), y: +(-l.z).toFixed(3), z: +l.y.toFixed(3) }; }
    rosPub('/tf', { transforms: [{ header: { frame_id: 'fsp_site', stamp: st }, child_frame_id: 'ugv1/base_link', transform: { translation: { x: P.x, y: P.y, z: P.z }, rotation: quatZ(P.yaw) } }, { header: { frame_id: 'ugv1/base_link', stamp: st }, child_frame_id: 'ugv1/lidar', transform: { translation: NAV.lidOff, rotation: { x: 0, y: 0, z: 0, w: 1 } } }] });
  }
  if ((NAV.gT += h) >= 1) {
    NAV.gT = 0;
    const mp = M.gnss.multipath_m * skyBlock(cur.sc, R1.g.position); NAV.gb.x = NAV.gb.x * .85 + gauss() * mp * .4; NAV.gb.y = NAV.gb.y * .85 + gauss() * mp * .4;
    const J = SCN.airbase && SCN.airbase.jam, inJ = cur.sc === SCN.airbase && J && J.mode !== 'off' && Math.hypot(R1.g.position.x + 45, R1.g.position.z + 47) < 30;
    const out = (M.gnss.outages && Math.floor(simT / 10) % 5 === 0) || (inJ && J.mode === 'jam'), spf = inJ && J.mode === 'spoof' ? { x: J.spoof.x, y: -J.spoof.z } : { x: 0, y: 0 };
    const gx = P.x + gauss() * M.gnss.sigma_m + NAV.gb.x + spf.x, gy = P.y + gauss() * M.gnss.sigma_m + NAV.gb.y + spf.y, s = M.gnss.sigma_m + mp * .5;
    const lat = GEO.lat + gy / 111320, lon = GEO.lon + gx / (111320 * Math.cos(GEO.lat * Math.PI / 180));
    busLine({ schema: 'fsp.gnss/0.1', t, robot: 'ugv1', fix: !out, lat: out ? null : +lat.toFixed(8), lon: out ? null : +lon.toFixed(8), x: out ? null : +gx.toFixed(2), y: out ? null : +gy.toFixed(2), sigma_m: +s.toFixed(2), truth: { x: P.x, y: P.y, multipath_m: +Math.hypot(NAV.gb.x, NAV.gb.y).toFixed(2), spoof_m: +Math.hypot(spf.x, spf.y).toFixed(2), jammed: !!(inJ && J.mode === 'jam') } });
    if (ROS.state === 'on') rosPub('/fsp/ugv1/fix', { header: { frame_id: 'ugv1/gnss', stamp: st }, status: { status: out ? -1 : 0, service: 1 }, latitude: out ? 0 : lat, longitude: out ? 0 : lon, altitude: 40 + P.z, position_covariance: [s * s, 0, 0, 0, s * s, 0, 0, 0, 4 * s * s], position_covariance_type: 1 });
  }
  if (ROS.state === 'on' && (NAV.sT += h) >= .2) { NAV.sT = 0; lidarPrep(cur.sc); const s = laserScan(); if (s) rosPub('/fsp/ugv1/scan', { header: { frame_id: 'ugv1/lidar', stamp: st }, angle_min: -Math.PI, angle_max: Math.PI - 2 * Math.PI / s.nb, angle_increment: 2 * Math.PI / s.nb, time_increment: 0, scan_time: .2, range_min: .2, range_max: s.rmax, ranges: s.ranges, intensities: s.ints }); }
}

/* ---------- ground truth: one float pass gives class, instance and depth for every pixel ---------- */
const GTV = `uniform float uInst, uStep; uniform mat3 uUvT; varying float vI; varying float vZ; varying vec2 vUv;
void main(){ vec4 p = vec4(position, 1.);
#ifdef USE_INSTANCING
  p = instanceMatrix * p; vI = uInst + uStep * float(gl_InstanceID);
#else
  vI = uInst;
#endif
  vec4 mv = modelViewMatrix * p; vZ = -mv.z; vUv = (uUvT * vec3(uv, 1.)).xy; gl_Position = projectionMatrix * mv; }`;
const GTF = `uniform float uCls, uAT; uniform int uMode; uniform sampler2D uMap; varying float vI; varying float vZ; varying vec2 vUv;
void main(){ if (uMode == 1 && texture2D(uMap, vUv).a < uAT) discard; if (uMode == 2 && texture2D(uMap, vUv).g < uAT) discard; gl_FragColor = vec4(uCls, vI, vZ, 1.); }`;
const GTM = new Map();
function gtMat(orig) {
  const m = Array.isArray(orig) ? orig[0] : orig; let mode = 0, tex = null;
  if (m && m.alphaTest > 0) { if (m.map) { mode = 1; tex = m.map; } else if (m.alphaMap) { mode = 2; tex = m.alphaMap; } }
  const side = m ? m.side : T.FrontSide, key = mode + ':' + (tex ? tex.uuid : '') + ':' + side;
  let g = GTM.get(key); if (g) return g;
  g = new T.ShaderMaterial({ side, uniforms: { uCls: { value: 0 }, uInst: { value: 0 }, uStep: { value: 0 }, uMap: { value: tex }, uAT: { value: m ? m.alphaTest : 0 }, uMode: { value: mode }, uUvT: { value: new T.Matrix3() } }, vertexShader: GTV, fragmentShader: GTF });
  if (tex) { tex.updateMatrix(); g.uniforms.uUvT.value.copy(tex.matrix); }
  GTM.set(key, g); return g;
}
function gtOBR() { const u = this.material.uniforms, g = this.userData.gtU; if (!u || !g) return; u.uCls.value = g[0]; u.uInst.value = g[1]; u.uStep.value = g[2]; this.material.uniformsNeedUpdate = true; }
let GTID = new WeakMap(), gtNext = 1; const GTINFO = new Map();
function thingRoot(o) { for (let p = o; p && p !== scene; p = p.parent) { if (p.parent === robots || p.parent === actors) return p; if (p.userData.cls !== undefined && THINGS.has(p.userData.cls)) return p; } return null; }
function gtId(o, cls) {
  const root = THINGS.has(cls) ? thingRoot(o) : null, key = root || o; let r = GTID.get(key); if (r) return r;
  const inst = !root && o.isInstancedMesh, n = inst ? o.count : 1; r = { base: gtNext, step: inst ? 1 : 0 }; gtNext += n;
  GTINFO.set(r.base, { cls, root: root || o, n }); GTID.set(key, r); return r;
}
const gtRT = new T.WebGLRenderTarget(4, 4, { type: renderer.extensions.has('EXT_color_buffer_float') ? T.FloatType : T.HalfFloatType, minFilter: T.NearestFilter, magFilter: T.NearestFilter, depthBuffer: true });
function under(o, root) { for (let p = o; p; p = p.parent) if (p === root) return true; return false; }
const gtRT2 = gtRT.clone();
function gtRender(C, w, h, only) {
  const rt = only ? gtRT2 : gtRT; if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
  const swaps = [], hid = [], hide = o => { hid.push([o, o.visible]); o.visible = false; };
  [skyG, fx, lidarPts].forEach(hide); if (typeof rainLines !== 'undefined') hide(rainLines);
  scene.traverseVisible(o => {
    if (o === scene) return;
    if (o.isPoints || o.isLine || o.isSprite) { hide(o); return; }
    if (!o.isMesh) return;
    if (only && !under(o, only)) { hide(o); return; }
    const m = Array.isArray(o.material) ? o.material[0] : o.material;
    if (m && m.transparent && !m.depthWrite && o.userData.cls !== 8 && !o.userData.dr) { hide(o); return; }
    const cls = clsOf(o), id = gtId(o, cls);
    o.userData.gtOrig = o.material; o.userData.gtU = [cls, id.base, id.step]; o.material = gtMat(o.userData.gtOrig);
    o.userData.gtOBR = o.onBeforeRender; o.onBeforeRender = gtOBR; swaps.push(o);
  });
  const bg = scene.background, fog = scene.fog, au = renderer.shadowMap.autoUpdate, cc = renderer.getClearColor(new T.Color()), ca = renderer.getClearAlpha();
  scene.background = null; scene.fog = null; renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, C);
  const buf = new Float32Array(w * h * 4); renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
  renderer.setRenderTarget(null); renderer.setClearColor(cc, ca); renderer.shadowMap.autoUpdate = au; scene.background = bg; scene.fog = fog;
  for (const o of swaps) { o.material = o.userData.gtOrig; o.onBeforeRender = o.userData.gtOBR; delete o.userData.gtOrig; delete o.userData.gtOBR; delete o.userData.gtU; }
  for (let i = hid.length - 1; i >= 0; i--) hid[i][0].visible = hid[i][1];
  const cls = new Uint8Array(w * h), inst = new Uint32Array(w * h), depth = new Float32Array(w * h);
  for (let y = 0; y < h; y++) { const sy = (h - 1 - y) * w; for (let x = 0; x < w; x++) { const k = (sy + x) * 4, o = y * w + x; if (buf[k + 3] > .5) { cls[o] = Math.round(buf[k]); inst[o] = Math.round(buf[k + 1]); depth[o] = buf[k + 2]; } } }
  return { cls, inst, depth };
}
/* poses in the site frame (x east, y north, z up); cameras in OpenCV axes (x right, y down, z forward) */
const SITE = new T.Matrix4().set(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1), CVF = new T.Matrix4().makeScale(1, -1, -1);
const rows = m => { const e = m.elements; return [0, 1, 2, 3].map(r => [0, 1, 2, 3].map(c => +e[c * 4 + r].toFixed(6))); };
const toSite = v => [+v.x.toFixed(3), +(-v.z).toFixed(3), +v.y.toFixed(3)];
function orientedBox(root) {
  root.updateMatrixWorld(true); const q = root.getWorldQuaternion(new T.Quaternion()), yaw = new T.Euler().setFromQuaternion(q, 'YXZ').y, org = root.getWorldPosition(new T.Vector3());
  const cy = Math.cos(-yaw), sy = Math.sin(-yaw), mn = new T.Vector3(1e9, 1e9, 1e9), mx = new T.Vector3(-1e9, -1e9, -1e9), p = new T.Vector3();
  root.traverse(o => { if (!o.isMesh || !o.visible) return; const pa = o.geometry.attributes.position, st = Math.max(1, Math.floor(pa.count / 400)); for (let i = 0; i < pa.count; i += st) { p.fromBufferAttribute(pa, i).applyMatrix4(o.matrixWorld).sub(org); const x = p.x * cy + p.z * sy, z = -p.x * sy + p.z * cy; mn.min(tv.set(x, p.y, z)); mx.max(tv.set(x, p.y, z)); } });
  if (mn.x > mx.x) return null;
  const c = new T.Vector3((mn.x + mx.x) / 2, (mn.y + mx.y) / 2, (mn.z + mx.z) / 2), cw = new T.Vector3(c.x * Math.cos(yaw) + c.z * Math.sin(yaw), c.y, -c.x * Math.sin(yaw) + c.z * Math.cos(yaw)).add(org);
  const corners = []; for (let i = 0; i < 8; i++) { const lx = i & 1 ? mx.x : mn.x, ly = i & 2 ? mx.y : mn.y, lz = i & 4 ? mx.z : mn.z; corners.push(new T.Vector3(lx * Math.cos(yaw) + lz * Math.sin(yaw), ly, -lx * Math.sin(yaw) + lz * Math.cos(yaw)).add(org)); }
  return { center: cw, size: [+(mx.x - mn.x).toFixed(3), +(mx.z - mn.z).toFixed(3), +(mx.y - mn.y).toFixed(3)], yaw: +yaw.toFixed(4), corners };
}
const GT = { busy: false, blob: null, name: '', prog: '', frames: 4, pairs: true, last: null };
const simWait = s => new Promise(res => { const t0 = simT; const f = () => (simT - t0 >= s ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); });
const frameWait = () => new Promise(r => requestAnimationFrame(() => r()));
function changesShow(on) { for (const c of DR.changes) c.root.visible = on; }
async function captureFrame(idx, pairs, add) {
  const C = active, vo = C.view && C.view.enabled ? Object.assign({}, C.view) : null;
  if (vo) { C.clearViewOffset(); C.updateProjectionMatrix(); }
  const cw = renderer.domElement.width, ch = renderer.domElement.height, w = Math.min(960, cw), h = Math.round(w * ch / cw), robotCam = C === pov;
  const hid = [[fx, fx.visible], [R1.halo, R1.halo.visible], [R2.halo, R2.halo.visible]]; fx.visible = R1.halo.visible = R2.halo.visible = false;
  const wind = windU.uWind.value; windU.uWind.value = 0; lensSet(robotCam);
  const shot = () => { rpass.camera = C; if (gtao) gtao.camera = C; lookBegin(); composer.render(); lookEnd(); const cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(renderer.domElement, 0, 0, w, h); return cv; };
  let A = null, rgbA = null; const hasCh = DR.changes.length > 0;
  if (pairs && hasCh) { changesShow(false); rgbA = shot(); A = gtRender(C, w, h); }
  changesShow(true); const rgbB = shot(), B = gtRender(C, w, h);
  /* boxes for things: tight box from visible pixels, amodal box from the 3D box, visibility from a render of the thing alone */
  const pix = new Map(); for (let i = 0; i < B.inst.length; i++) { const id = B.inst[i]; if (!id || !THINGS.has(B.cls[i])) continue; let e = pix.get(id); if (!e) pix.set(id, e = { n: 0, x0: 1e9, y0: 1e9, x1: -1, y1: -1, cls: B.cls[i] }); const x = i % w, y = (i / w) | 0; e.n++; if (x < e.x0) e.x0 = x; if (x > e.x1) e.x1 = x; if (y < e.y0) e.y0 = y; if (y > e.y1) e.y1 = y; }
  const chIds = new Set(); for (const c of DR.changes) { const r = GTID.get(c.root); if (r) chIds.add(r.base); }
  const boxes = [], camInv = C.matrixWorldInverse;
  let solo = 0;
  for (const [id, e] of [...pix.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 40)) {
    const info = GTINFO.get(id); if (!info || e.n < 12) continue;
    const ob = orientedBox(info.root); let amodal = null, full = null;
    if (ob) { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9, front = true; for (const c of ob.corners) { tv.copy(c).applyMatrix4(camInv); if (tv.z > -C.near) front = false; tv.copy(c).project(C); const px = (tv.x * .5 + .5) * w, py = (-tv.y * .5 + .5) * h; x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); } if (front) amodal = [x0, y0, x1, y1].map(v => +v.toFixed(1)); }
    if (e.n >= 40 && solo++ < 12) { const hw = w >> 1, hh = h >> 1, S = gtRender(C, hw, hh, info.root); let q = 0; for (let i = 0; i < S.inst.length; i++) if (S.inst[i] === id) q++; full = Math.max(e.n, q * (w * h) / (hw * hh)); }
    const dist = ob ? +ob.center.clone().applyMatrix4(camInv).length().toFixed(2) : null, chg = DR.changes.find(c => c.root === info.root);
    boxes.push({ instance_id: id, class_id: e.cls, class: CLASSES[e.cls].name, box2d: [e.x0, e.y0, e.x1 + 1, e.y1 + 1], box2d_amodal: amodal, truncated: amodal ? amodal[0] < 0 || amodal[1] < 0 || amodal[2] > w || amodal[3] > h : null, visible_px: e.n, visibility: full ? +(e.n / full).toFixed(3) : null,
      box3d: ob ? { frame: 'fsp_site', center: toSite(ob.center), size_lwh: ob.size, yaw: ob.yaw } : null, distance_m: dist, changed: !!chg, change: chg ? chg.kind : null, kind: info.root.userData.kind || null });
  }
  /* the change mask: where the before and after views differ because of a planted change */
  let mask = null;
  if (A) { mask = new Uint8Array(w * h); for (let i = 0; i < mask.length; i++) { const a = A.inst[i], b = B.inst[i]; if ((a !== b && (chIds.has(a) || chIds.has(b))) || Math.abs(A.depth[i] - B.depth[i]) > .05) mask[i] = 255; } }
  for (const [o, v] of hid) o.visible = v; windU.uWind.value = wind;
  /* LiDAR sweep at the same instant, KITTI layout */
  const L = R1.g.visible ? lidarSweep() : null;
  C.updateMatrixWorld(); const Tcam = SITE.clone().multiply(C.matrixWorld).multiply(CVF), vf = C.fov * Math.PI / 180, kfy = h / 2 / Math.tan(vf / 2), kfx = w / 2 / (Math.tan(vf / 2) * C.aspect);
  const camera = { schema: 'fsp.camera/0.1', camera: robotCam ? 'ugv1/front_camera' : 'observer', width: w, height: h, model: 'pinhole', K: [[+kfx.toFixed(3), 0, w / 2], [0, +kfy.toFixed(3), h / 2], [0, 0, 1]], distortion: [0, 0, 0, 0, 0], T_site_camera: rows(Tcam), axes: 'OpenCV: x right, y down, z forward', depth_definition: 'metres along the optical axis (z), 0 where nothing was hit', t: +simT.toFixed(2), lens_faults: robotCam && DR.faults && DR.params ? DR.params.camera : null };
  if (vo) { C.setViewOffset(vo.fullWidth, vo.fullHeight, vo.offsetX, vo.offsetY, vo.width, vo.height); C.updateProjectionMatrix(); }
  const d = 'frames/' + String(idx).padStart(6, '0') + '/';
  add(d + 'rgb.png', await cvBytes(rgbB)); if (rgbA) add(d + 'rgb_before.png', await cvBytes(rgbA));
  add(d + 'depth.npy', npyF32(B.depth, [h, w]));
  add(d + 'semantic.png', await pngOf(w, h, px => { for (let i = 0; i < B.cls.length; i++) { const c = CLASSES[B.cls[i]].rgb; px[i * 4] = c[0]; px[i * 4 + 1] = c[1]; px[i * 4 + 2] = c[2]; px[i * 4 + 3] = 255; } }));
  add(d + 'semantic_ids.png', await pngOf(w, h, px => { for (let i = 0; i < B.cls.length; i++) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = B.cls[i]; px[i * 4 + 3] = 255; } }));
  add(d + 'instance.png', await pngOf(w, h, px => { for (let i = 0; i < B.inst.length; i++) { const v = B.inst[i]; px[i * 4] = v & 255; px[i * 4 + 1] = (v >> 8) & 255; px[i * 4 + 2] = (v >> 16) & 255; px[i * 4 + 3] = 255; } }));
  if (mask) add(d + 'change_mask.png', await pngOf(w, h, px => { for (let i = 0; i < mask.length; i++) { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = mask[i]; px[i * 4 + 3] = 255; } }));
  add(d + 'boxes.json', U8.encode(JSON.stringify({ schema: 'fsp.boxes/0.1', frame: idx, boxes }, null, 1)));
  add(d + 'camera.json', U8.encode(JSON.stringify(camera, null, 1)));
  if (L) {
    add(d + 'lidar.bin', new Uint8Array(L.pts.buffer)); add(d + 'lidar_labels.bin', new Uint8Array(L.lab.buffer));
    const o = toSite(L.origin), c = Math.cos(L.yaw), s = Math.sin(L.yaw), Ts = [[+c.toFixed(6), +(-s).toFixed(6), 0, o[0]], [+s.toFixed(6), +c.toFixed(6), 0, o[1]], [0, 0, 1, o[2]], [0, 0, 0, 1]];
    add(d + 'lidar.json', U8.encode(JSON.stringify({ schema: 'fsp.lidar/0.1', points: L.n, layout: 'float32 x, y, z, intensity (0..1) per point; x forward, y left, z up, metres', labels: 'uint32 class id per point (classes.json); 15 = sensor noise such as raindrops', channels: 32, steps: 900, v_fov_deg: [-25, 15], T_site_lidar: Ts, noise: { range_sigma_m: LIDM.sigma, range_sigma_per_m: LIDM.sigmaK, extra_dropout: LIDM.extraDrop, glass_pass_through: LIDM.glassPass, water_min_cos: LIDM.waterCos, wet_reflectivity_k: LIDM.wetK } }, null, 1)));
  }
  return { w, h, boxes: boxes.length, changed: mask ? mask.reduce((s, v) => s + (v ? 1 : 0), 0) : 0 };
}
const README = (n, pairs) => `# FSP synthetic patrol dataset

Generated by the FSP (Full Self-Patrolling and Assisted Surveillance) simulator (browser build). Synthetic only: no real people, places or plates.

Site: ${cur ? cur.sc.id : '-'} · seed: ${DR.seed} · frames: ${n} · before/after pairs: ${pairs ? 'yes' : 'no'}
Re-create this exact site state by entering the seed in Stack > Training data, in the same site, with UGV-1 at the same place.

## Layout

    scenario.json          fsp.scenario/0.2: conditions, every randomised value, sensor noise models, planted changes
    episode.jsonl          events, poses, IMU (10 Hz), wheel odometry (10 Hz), GNSS (1 Hz) in time order
    classes.json           class ids, names, palette colours, LiDAR reflectivity
    schemas/               JSON Schemas for the event and scenario contracts
    frames/000000/
      rgb.png              what the camera saw (lens faults included when the robot camera has them)
      rgb_before.png       the same instant without the planted changes (pairs only)
      change_mask.png      255 where before and after differ because of a planted change (pairs only)
      depth.npy            float32 [H, W], metres along the optical axis, 0 = nothing hit
      semantic.png         class colours (classes.json)
      semantic_ids.png     class id in every channel
      instance.png         24-bit instance id: R + G*256 + B*65536, 0 = none
      boxes.json           things only (vehicles, people, robots, clutter, animals, anomalies): 2D box, amodal box, visibility, 3D box
      camera.json          pinhole K, T_site_camera (OpenCV axes), time
      lidar.bin            float32 x, y, z, intensity (KITTI layout, sensor frame: x forward, y left, z up)
      lidar_labels.bin     uint32 class id per point
      lidar.json           T_site_lidar and the noise model used

## Frames

Site frame: x east, y north, z up, metres. Ground-truth images are rendered with wind sway frozen so labels match the
RGB exactly. LiDAR returns follow material physics: glass mostly passes the pulse, water returns only near normal
incidence, wet ground loses reflectivity, rain adds near-range returns (class 15).

Load it with load_fsp.py (numpy and Pillow).
`;
const LOADER = `"""Minimal loader for FSP synthetic patrol datasets (numpy, Pillow)."""
import json, sys, pathlib
import numpy as np
from PIL import Image

def load_frame(d):
    d = pathlib.Path(d)
    rgb = np.asarray(Image.open(d / 'rgb.png').convert('RGB'))
    depth = np.load(d / 'depth.npy')
    sem = np.asarray(Image.open(d / 'semantic_ids.png').convert('RGB'))[..., 0]
    i = np.asarray(Image.open(d / 'instance.png').convert('RGB')).astype(np.uint32)
    inst = i[..., 0] | (i[..., 1] << 8) | (i[..., 2] << 16)
    out = dict(rgb=rgb, depth=depth, semantic=sem, instance=inst,
               camera=json.loads((d / 'camera.json').read_text()), boxes=json.loads((d / 'boxes.json').read_text())['boxes'])
    if (d / 'lidar.bin').exists():
        out['lidar'] = np.fromfile(d / 'lidar.bin', dtype=np.float32).reshape(-1, 4)
        out['lidar_labels'] = np.fromfile(d / 'lidar_labels.bin', dtype=np.uint32)
    if (d / 'change_mask.png').exists():
        out['rgb_before'] = np.asarray(Image.open(d / 'rgb_before.png').convert('RGB'))
        out['change_mask'] = np.asarray(Image.open(d / 'change_mask.png').convert('L')) > 127
    return out

def backproject(depth, K):
    """Depth image to camera-frame points (OpenCV axes)."""
    h, w = depth.shape
    u, v = np.meshgrid(np.arange(w) + .5, np.arange(h) + .5)
    z = depth
    x = (u - K[0][2]) * z / K[0][0]
    y = (v - K[1][2]) * z / K[1][1]
    return np.stack([x, y, z], -1)[z > 0]

if __name__ == '__main__':
    root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '.')
    for f in sorted((root / 'frames').iterdir()):
        fr = load_frame(f)
        print(f.name, fr['rgb'].shape, 'classes', np.unique(fr['semantic']).tolist(), 'boxes', len(fr['boxes']),
              'lidar', fr.get('lidar', np.zeros((0, 4))).shape[0], 'changed px', int(fr.get('change_mask', np.zeros(1)).sum()))
`;
async function gtCapture() {
  if (GT.busy || !cur || busy) return;
  GT.busy = true; GT.blob = null; GT.prog = ''; trainLive();
  const prev = sensor; if (sensor !== 'camera') setSensor('camera');
  lidarPrep(cur.sc); GTID = new WeakMap(); gtNext = 1; GTINFO.clear();
  const root = `fsp-dataset-${cur.sc.id}-seed${DR.seed}`, files = [], add = (n, data) => files.push({ name: root + '/' + n, data: typeof data === 'string' ? U8.encode(data) : data });
  let stats = [];
  try {
    for (let f = 0; f < GT.frames; f++) {
      if (f) await simWait(.8); else await frameWait();
      GT.prog = tr({ en: `Frame ${f + 1} of ${GT.frames}`, pt: `Imagem ${f + 1} de ${GT.frames}` }); trainLive(); await frameWait();
      stats.push(await captureFrame(f, GT.pairs, add));
    }
    add('README.md', README(GT.frames, GT.pairs)); add('load_fsp.py', LOADER);
    add('classes.json', JSON.stringify({ schema: 'fsp.classes/0.1', classes: CLASSES }, null, 1));
    add('scenario.json', scenarioText()); add('episode.jsonl', episodeText());
    add('schemas/fsp.event-0.1.schema.json', JSON.stringify(SCHEMA, null, 2)); add('schemas/fsp.scenario-0.2.schema.json', JSON.stringify(SCHEMA_SCN, null, 2));
    GT.blob = zipBlob(files); GT.name = root + '.zip'; GT.last = stats;
    busEvent('dataset', { en: `Captured ${GT.frames} labelled frames (${fmtB(GT.blob.size)})`, pt: `Capturadas ${GT.frames} imagens rotuladas (${fmtB(GT.blob.size)})` }, { seed: DR.seed, frames: GT.frames, pairs: GT.pairs });
  } catch (e) { console.error(e); toast({ en: 'Capture failed: ' + e.message, pt: 'A captura falhou: ' + e.message }, true); }
  if (prev !== 'camera') setSensor(prev);
  GT.busy = false; GT.prog = ''; trainLive();
}

/* ---------- the Training data card inside the Stack console ---------- */
const TR = {
  t: { en: 'Training data', pt: 'Dados de treino' },
  help: { en: 'Every run is reproducible from its seed. A new seed draws light, weather, clutter, wildlife, 1 to 3 planted changes and the faults of each sensor. Capture saves what the view saw with the answers: depth, classes, instances, boxes, LiDAR with labels, and a before/after pair with a change mask.', pt: 'Cada corrida é reproduzível a partir da semente. Uma nova semente sorteia luz, tempo, objetos, animais, 1 a 3 alterações plantadas e as falhas de cada sensor. A captura guarda o que a vista viu com as respostas: profundidade, classes, instâncias, caixas, LiDAR rotulado e um par antes/depois com máscara de alterações.' },
  seed: { en: 'Seed', pt: 'Semente' }, apply: { en: 'Apply', pt: 'Aplicar' }, shuffle: { en: 'New seed', pt: 'Nova semente' },
  faults: { en: 'Sensor faults on the robot camera', pt: 'Falhas de sensor na câmara do robô' },
  frames: { en: 'Frames', pt: 'Imagens' }, pairs: { en: 'Before/after pairs', pt: 'Pares antes/depois' },
  cap: { en: 'Capture labelled frames', pt: 'Capturar imagens rotuladas' }, save: { en: 'Save', pt: 'Guardar' },
  tip: { en: 'Tip: switch to the robot view first to capture what UGV-1 sees, with its lens faults.', pt: 'Dica: muda para a vista do robô para capturar o que o UGV-1 vê, com as falhas da lente.' }
};
function trainBuild(g) {
  const c = el('div', 'cc tr'); c.appendChild(el('h3', '', tr(TR.t))); c.appendChild(el('p', 'help', tr(TR.help)));
  const row = el('div', 'brow'); const inp = el('input'); inp.type = 'number'; inp.min = '0'; inp.step = '1'; inp.value = String(DR.seed || 1); inp.setAttribute('aria-label', tr(TR.seed)); inp.inputMode = 'numeric';
  const ba = el('button', 'btn ghost', tr(TR.apply)), bs = el('button', 'btn', tr(TR.shuffle)); row.append(inp, ba, bs); c.appendChild(row);
  const sum = el('pre', 'tail drs'); sum.setAttribute('aria-live', 'polite'); c.appendChild(sum);
  const lf = el('label', 'chk'); const fc = el('input'); fc.type = 'checkbox'; fc.checked = DR.faults; lf.append(fc, el('span', '', tr(TR.faults))); c.appendChild(lf);
  const r2 = el('div', 'brow cap'); const sel = el('select'); sel.setAttribute('aria-label', tr(TR.frames)); [2, 4, 8, 12].forEach(n => { const o = el('option', '', n + ' ' + tr({ en: 'frames', pt: 'imagens' })); o.value = String(n); if (n === GT.frames) o.selected = true; sel.appendChild(o); });
  const lp = el('label', 'chk'); const pc = el('input'); pc.type = 'checkbox'; pc.checked = GT.pairs; lp.append(pc, el('span', '', tr(TR.pairs)));
  r2.append(sel, lp); c.appendChild(r2);
  const r3 = el('div', 'dl'); const bc = el('button', 'btn', tr(TR.cap)), bv = el('button', 'btn ghost'); r3.append(bc, bv); c.appendChild(r3);
  const st = el('p', 'bst'); c.appendChild(st); c.appendChild(el('p', 'help tip', tr(TR.tip)));
  const seedIn = () => { const v = parseInt(inp.value, 10); return Number.isFinite(v) && v >= 0 ? v : 1; };
  ba.addEventListener('click', () => drApply(seedIn()));
  bs.addEventListener('click', () => { const s = (Math.random() * 1e6) | 0; inp.value = String(s); drApply(s); });
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') drApply(seedIn()); });
  fc.addEventListener('change', () => { DR.faults = fc.checked; trainLive(); });
  sel.addEventListener('change', () => { GT.frames = +sel.value; });
  pc.addEventListener('change', () => { GT.pairs = pc.checked; });
  bc.addEventListener('click', () => { if (!DR.params) drApply(seedIn()); gtCapture(); });
  bv.addEventListener('click', () => { if (GT.blob) saveFile(GT.name, GT.blob); });
  g.appendChild(c); DR.view = { sum, st, bc, bv, inp, fc };
}
function trainLive() {
  const v = DR.view; if (!v || !v.sum.isConnected) { DR.view = null; return; }
  const P = DR.params;
  const lines = P ? [`seed ${P.seed} · ${P.tod} · ${P.weather}`,
    `camera  rain ${P.camera.lens_rain} · dirt ${P.camera.lens_dirt} · flicker ${P.camera.led_flicker} · shutter ${P.camera.rolling_shutter}`,
    `lidar   σ ${P.lidar.range_sigma_m} m · dropout ${P.lidar.extra_dropout} · glass ${P.lidar.glass_pass_through}`,
    `gnss    σ ${P.gnss.sigma_m} m · multipath ${P.gnss.multipath_m} m${P.gnss.outages ? ' · outages' : ''}   imu bias ${P.imu.gyro_bias_dps} °/s`,
    `scene   ${DR.dyn.length - DR.animals.length - DR.changes.length - (DR.people || 0)} props · ${DR.people || 0} people · ${DR.animals.length} animals · changes: ${DR.changes.map(c => c.kind).join(', ') || 'none'}`] : [tr({ en: 'No seed applied yet. The site is as designed.', pt: 'Ainda sem semente. O local está como foi desenhado.' })];
  const s = lines.join('\n'); if (v.sum.textContent !== s) v.sum.textContent = s;
  v.bc.disabled = GT.busy; v.bc.textContent = GT.busy ? (GT.prog || tr({ en: 'Capturing…', pt: 'A capturar…' })) : tr(TR.cap);
  v.bv.hidden = !GT.blob; if (GT.blob) v.bv.textContent = tr(TR.save) + ' ' + GT.name + ' · ' + fmtB(GT.blob.size);
  v.st.textContent = GT.blob && GT.last ? tr({ en: `${GT.last.length} frames at ${GT.last[0].w}×${GT.last[0].h} · ${GT.last.reduce((s, f) => s + f.boxes, 0)} labelled boxes · ${GT.last.reduce((s, f) => s + f.changed, 0).toLocaleString()} changed pixels`, pt: `${GT.last.length} imagens a ${GT.last[0].w}×${GT.last[0].h} · ${GT.last.reduce((s, f) => s + f.boxes, 0)} caixas · ${GT.last.reduce((s, f) => s + f.changed, 0).toLocaleString()} píxeis alterados` }) : '';
}
/* ---------- realism pass: land that rises around each site, ground cover, wear and grime, real-world light,
   per-filter sensor physics, suspension and gusts ----------
   Everything here is derived from the scene as built: whatever stands on the ground keeps it level, the land
   between and beyond rises into hills with a slope-aware surface, and the robots feel that ground. */

/* ---------- 1. terrain ---------- */
const vq = (x, z) => { const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi, u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = zf * zf * zf * (zf * (zf * 6 - 15) + 10); return lerp(lerp(hash2(xi, zi), hash2(xi + 1, zi), u), lerp(hash2(xi, zi + 1), hash2(xi + 1, zi + 1), u), v); };
const fbmT = (x, z, o = 5) => { let s = 0, a = .5, f = 1; for (let i = 0; i < o; i++) { s += a * vq(x * f + i * 17.3, z * f - i * 9.1); a *= .5; f *= 2.03; } return s; };
const ridT = (x, z, o = 5) => { let s = 0, a = .5, f = 1, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(vq(x * f + i * 31.7, z * f + i * 7.9) * 2 - 1); n *= n * w; w = clamp(n * 1.6, 0, 1); s += a * n; a *= .5; f *= 2.1; } return s; };
const keyOf = m => (m && matKeys().get(Array.isArray(m) ? m[0] : m)) || '';
const lay = (base, fn) => pixTex(512, (u, v, o) => { const k = fn(u, v); o[0] = clamp(base[0] * k, 0, 255); o[1] = clamp(base[1] * k, 0, 255); o[2] = clamp(base[2] * k, 0, 255); });
const terTex = () => tex('terTex', () => ({
  g: lay([60, 80, 40], (u, v) => .55 + fbm(u * 24, v * 24, 4, 24) * .55 + (Math.random() - .5) * .3 + (fbm(u * 90, v * 8, 2, 90) > .62 ? .2 : 0)),
  d: lay([146, 124, 78], (u, v) => .55 + fbm(u * 20, v * 20, 4, 20) * .5 + (Math.random() - .5) * .26 + (fbm(u * 110, v * 9, 2, 110) > .6 ? .16 : 0)),
  s: lay([96, 82, 64], (u, v) => .5 + fbm(u * 16, v * 16, 4, 16) * .55 + (Math.random() < .035 ? .45 : 0) + (Math.random() - .5) * .16),
  r: lay([122, 118, 110], (u, v) => { const n = fbm(u * 8, v * 8, 5, 8), c = Math.abs(fbm(u * 14 + 3, v * 14, 3, 14) - .5) < .025 ? .45 : 1; return (.5 + n * .65 + (Math.random() - .5) * .12) * c; }),
  m: pixTex(256, (u, v, o) => { o[0] = 255 * fbm(u * 6, v * 6, 5, 6); o[1] = 255 * fbm(u * 9 + 3, v * 9, 4, 9); o[2] = 255 * fbm(u * 4, v * 4 + 5, 4, 4); }, false)
}));
const TU = { uWet: { value: 0 } };
const terrainMat = () => MAT.grass_terrain || (MAT.grass_terrain = (() => {
  const m = new T.MeshStandardMaterial({ color: 0xffffff, roughness: .95, metalness: 0 }), TX = terTex();
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, { tG: { value: TX.g }, tD: { value: TX.d }, tS: { value: TX.s }, tR: { value: TX.r }, tM: { value: TX.m }, uWet: TU.uWet });
    sh.vertexShader = 'attribute float aEdge; varying float vEdge; varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vEdge = aEdge; vWP = (modelMatrix * vec4(transformed, 1.)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = `uniform sampler2D tG, tD, tS, tR, tM; uniform float uWet; varying float vEdge; varying vec3 vWP; varying vec3 vWN;
vec3 perturbN(vec3 p, vec3 n, vec2 dH, float fd){ vec3 sx = normalize(dFdx(p)), sy = normalize(dFdy(p)); vec3 r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1) * fd; vec3 g = sign(det) * (dH.x * r1 + dH.y * r2); return normalize(abs(det) * n - g); }
` + sh.fragmentShader
      .replace('#include <map_fragment>', `vec2 wp = vWP.xz; vec3 mac = texture2D(tM, wp / 520.).rgb, mac2 = texture2D(tM, wp / 83. + .37).rgb;
  float slope = 1. - clamp(normalize(vWN).y, 0., 1.);
  vec3 cG = texture2D(tG, wp / 3.4).rgb * .6 + texture2D(tG, wp / 16.).rgb * .4, cD = texture2D(tD, wp / 4.1).rgb * .6 + texture2D(tD, wp / 19.).rgb * .4, cS = texture2D(tS, wp / 2.6).rgb;
  vec3 bw = pow(abs(normalize(vWN)), vec3(4.)); bw /= (bw.x + bw.y + bw.z);
  vec3 cR = texture2D(tR, vWP.zy / 6.).rgb * bw.x + texture2D(tR, vWP.xz / 6.).rgb * bw.y + texture2D(tR, vWP.xy / 6.).rgb * bw.z;
  float wDry = smoothstep(.4, .68, mac.r + vWP.y * .006 + (mac2.g - .5) * .25);
  vec3 col = mix(cG, cD, wDry);
  float wSoil = max(smoothstep(.64, .82, mac2.r) * .7, (1. - smoothstep(.0, .5, vEdge)) * .8); col = mix(col, cS, wSoil);
  float wRock = smoothstep(.3, .55, slope + (mac2.b - .5) * .2); col = mix(col, cR, wRock);
  col *= (.74 + .5 * mac.b) * (1. - uWet * .3);
  diffuseColor.rgb *= col; float hgt = dot(col, vec3(.333));`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(mix(.97, .84, wRock), .5, uWet);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = perturbN(-vViewPosition, normal, vec2(dFdx(hgt), dFdy(hgt)) * (1.1 + 1.5 * wRock), faceDirection);');
  };
  m.customProgramCacheKey = () => 'fsp-terrain';
  return m;
})());
/* ground cover: grass tufts, shrubs and stones; tufts bend in the wind */
const gsway = (m, k = .12) => { m.onBeforeCompile = sh => { sh.uniforms.uWT = windU.uWT; sh.uniforms.uWind = windU.uWind; sh.vertexShader = 'uniform float uWT, uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  float gph = instanceMatrix[3].x * .21 + instanceMatrix[3].z * .17;
#else
  float gph = 0.;
#endif
  float gb = max(position.y, 0.) * ${k.toFixed(3)} * uWind; transformed.x += sin(uWT * 2.1 + gph) * gb; transformed.z += cos(uWT * 1.7 + gph * 1.3) * gb * .6;`); }; m.customProgramCacheKey = () => 'fsp-gsway' + k; return m; };
const bladeTex = () => tex('bladeT', () => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.clearRect(0, 0, 128, 128);
  for (let k = 0; k < 34; k++) { const x = 8 + Math.random() * 112, h = 50 + Math.random() * 76, lean = (Math.random() - .5) * 46, w = 1.6 + Math.random() * 2.2, r = Math.random(), dry = r < .4; const gr = g.createLinearGradient(0, 128, 0, 128 - h); gr.addColorStop(0, dry ? 'rgb(66,60,40)' : 'rgb(34,48,24)'); gr.addColorStop(1, dry ? `rgb(${170 + r * 40},${150 + r * 30},${100 + r * 20})` : `rgb(${86 + r * 40},${112 + r * 30},${52 + r * 16})`); g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, 128); g.quadraticCurveTo(x + lean * .35 - w * .5, 128 - h * .55, x + lean, 128 - h); g.quadraticCurveTo(x + lean * .35 + w * .5, 128 - h * .55, x + w, 128); g.closePath(); g.fill(); }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAXANISO; return t; });
const leafTex = () => tex('leafT', () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.clearRect(0, 0, 256, 256);
  for (let k = 0; k < 700; k++) { const x = 16 + Math.random() * 224, y = 16 + Math.random() * 224; if (Math.hypot(x - 128, y - 128) > 118 && Math.random() < .8) continue; const s = Math.random(); g.fillStyle = `rgb(${40 + s * 54},${60 + s * 56},${28 + s * 22})`; g.save(); g.translate(x, y); g.rotate(Math.random() * 6.283); g.beginPath(); g.ellipse(0, 0, 5 + Math.random() * 4, 2.4 + Math.random() * 2, 0, 0, 6.283); g.fill(); g.restore(); }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAXANISO; return t; });
function clump(n, r, h, size) {
  const gs = []; for (let i = 0; i < n; i++) { const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * r, y = h * (.35 + Math.random() * .65), s = size * (.75 + Math.random() * .5); const g = new T.PlaneGeometry(s, s); g.rotateX(Math.random() * 6.28).rotateY(Math.random() * 6.28).translate(Math.cos(a) * d, y, Math.sin(a) * d); const nn = g.attributes.normal, p = g.attributes.position; for (let k = 0; k < p.count; k++) { tv.set(p.getX(k), p.getY(k) - h * .3, p.getZ(k)).normalize(); tv.y = tv.y * .6 + .4; tv.normalize(); nn.setXYZ(k, tv.x, tv.y, tv.z); } gs.push(g); }
  return X.mergeGeometries(gs);
}
function terrainize(sc) {
  if (sc.id === 'campaign') return;
  if (sc.id === 'forest' && sc.group && !sc.land) { forestLand(sc); grime(sc); return; }
  if (!sc.group || sc.land || sc.id === 'lab' || sc.id === 'forest') return;
  const slabs = []; sc.group.traverse(o => { if (o.userData.slab) slabs.push(o); });
  const gs = slabs.filter(o => o.material === MAT.grass).sort((a, b) => b.userData.slab.w * b.userData.slab.d - a.userData.slab.w * a.userData.slab.d)[0];
  if (!gs) return;
  const S0 = gs.userData.slab, cs = mq.matches ? 4 : 2.5, nx = Math.round(S0.w / cs) + 1, nz = Math.round(S0.d / cs) + 1, dx = S0.w / (nx - 1), dz = S0.d / (nz - 1), x0 = S0.x - S0.w / 2, z0 = S0.z - S0.d / 2;
  /* 1. everything that stands on the ground keeps it level: rasterise footprints, then a chamfer distance transform */
  const D = new Float32Array(nx * nz).fill(1e9);
  const mark = (ax, az, bx, bz, g) => { const i0 = clamp(Math.floor((ax - g - x0) / dx), 0, nx - 1), i1 = clamp(Math.ceil((bx + g - x0) / dx), 0, nx - 1), j0 = clamp(Math.floor((az - g - z0) / dz), 0, nz - 1), j1 = clamp(Math.ceil((bz + g - z0) / dz), 0, nz - 1); if (bx + g < x0 || ax - g > x0 + S0.w || bz + g < z0 || az - g > z0 + S0.d) return; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) D[j * nx + i] = 0; };
  sc.group.updateMatrixWorld(true);
  const bb = new T.Box3(), mt = new T.Matrix4(), drape = [];
  sc.group.traverse(o => {
    if (!o.isMesh || o === gs || o.userData.dr || o.userData.cls === 8) return;
    const sl = o.userData.slab; if (sl && sl.w * sl.d > 150000) { drape.push(o); return; }
    const m = o.material; if (m === MAT.pine || m === MAT.pineCard || m === MAT.hill || (m && m.alphaTest > 0 && m.map && !m.alphaMap)) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const add = M => { bb.copy(o.geometry.boundingBox).applyMatrix4(M); if (bb.min.y > 1.2 || bb.max.y < -1) return;
      if (sl || (bb.max.x - bb.min.x) * (bb.max.z - bb.min.z) < 6000) { mark(bb.min.x, bb.min.z, bb.max.x, bb.max.z, sl ? 1 : 2.2); return; }
      /* long merged things (fences, cable runs): mark each ground-touching triangle, not the whole rectangle they span */
      const pa = o.geometry.attributes.position, ix = o.geometry.index, n = ix ? ix.count : pa.count, A = new T.Vector3(), B = new T.Vector3(), C = new T.Vector3();
      for (let t = 0; t < n; t += 3) { const ia = ix ? ix.getX(t) : t, ib = ix ? ix.getX(t + 1) : t + 1, ic = ix ? ix.getX(t + 2) : t + 2; A.fromBufferAttribute(pa, ia).applyMatrix4(M); B.fromBufferAttribute(pa, ib).applyMatrix4(M); C.fromBufferAttribute(pa, ic).applyMatrix4(M); if (Math.min(A.y, B.y, C.y) > 1.2) continue; mark(Math.min(A.x, B.x, C.x), Math.min(A.z, B.z, C.z), Math.max(A.x, B.x, C.x), Math.max(A.z, B.z, C.z), 2.2); } };
    if (o.isInstancedMesh) for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, mt); mt.premultiply(o.matrixWorld); add(mt); } else add(o.matrixWorld);
  });
  const a = Math.min(dx, dz), b = Math.hypot(dx, dz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const k = j * nx + i; let v = D[k]; if (i) v = Math.min(v, D[k - 1] + a); if (j) { v = Math.min(v, D[k - nx] + a); if (i) v = Math.min(v, D[k - nx - 1] + b); if (i < nx - 1) v = Math.min(v, D[k - nx + 1] + b); } D[k] = v; }
  for (let j = nz - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { const k = j * nx + i; let v = D[k]; if (i < nx - 1) v = Math.min(v, D[k + 1] + a); if (j < nz - 1) { v = Math.min(v, D[k + nx] + a); if (i < nx - 1) v = Math.min(v, D[k + nx + 1] + b); if (i) v = Math.min(v, D[k + nx - 1] + b); } D[k] = v; }
  /* 2. heights: level where built, a shallow drainage ditch, then rolling land and ridges further out */
  const amp = sc.landAmp ?? 1, seaFade = sc.id === 'port' ? z => sstep(24, -20, z) : () => 1;
  const Hg = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, x = x0 + i * dx, z = z0 + j * dz, d = Math.min(D[k], 400), far = sstep(6, 80, d), near = sstep(2, 9, d);
    const hills = 30 * ridT(x / 360 + 7, z / 360 - 3) + 10 * (fbmT(x / 130, z / 130) - .5) + 2.4 * (fbmT(x / 26, z / 26) - .5);
    const micro = .45 * (fbmT(x / 7, z / 7) - .5) + .18 * (fbmT(x / 2.2, z / 2.2) - .5);
    Hg[k] = (Math.max(0, hills - 5) * far * amp + micro * near - .5 * Math.exp(-((d - 6) ** 2) / 6) * near) * seaFade(z);
  }
  const Hs = (x, z) => { const fx = (x - x0) / dx, fz = (z - z0) / dz; if (fx < 0 || fz < 0 || fx > nx - 1 || fz > nz - 1) return 0; const i = Math.min(nx - 2, Math.floor(fx)), j = Math.min(nz - 2, Math.floor(fz)), u = fx - i, v = fz - j, k = j * nx + i; return lerp(lerp(Hg[k], Hg[k + 1], u), lerp(Hg[k + nx], Hg[k + nx + 1], u), v); };
  const Ds = (x, z) => { const i = clamp(Math.round((x - x0) / dx), 0, nx - 1), j = clamp(Math.round((z - z0) / dz), 0, nz - 1); return D[j * nx + i]; };
  /* 3. the mesh */
  const geo = new T.PlaneGeometry(S0.w, S0.d, nx - 1, nz - 1).rotateX(-Math.PI / 2), P = geo.attributes.position, edge = new Float32Array(P.count), uv = geo.attributes.uv;
  for (let k = 0; k < P.count; k++) { const i = k % nx, j = Math.floor(k / nx); P.setY(k, S0.y + Hg[j * nx + i]); edge[k] = clamp(D[j * nx + i] / 12, 0, 1); uv.setXY(k, uv.getX(k) * S0.w / 8, uv.getY(k) * S0.d / 8); }
  geo.setAttribute('aEdge', new T.BufferAttribute(edge, 1)); geo.computeVertexNormals();
  const land = put(geo, terrainMat(), S0.x, 0, S0.z, .09, { cast: false, parent: sc.group }); land.receiveShadow = true;
  /* LiDAR and radio trace against a 6 m version of the same surface: a fifth of the triangles, the same shape at their scale */
  { const cn = Math.round(S0.w / 6), cm = Math.round(S0.d / 6), lg = new T.PlaneGeometry(S0.w, S0.d, cn, cm).rotateX(-Math.PI / 2), lp = lg.attributes.position; for (let k = 0; k < lp.count; k++) lp.setY(k, S0.y + Hs(lp.getX(k) + S0.x, lp.getZ(k) + S0.z)); land.userData.lidarGeo = lg; }
  gs.parent.remove(gs);
  /* 4. big fields (crops) follow the land instead of floating over it */
  for (const o of drape) { const s = o.userData.slab, ng = new T.PlaneGeometry(s.w, s.d, Math.ceil(s.w / 6), Math.ceil(s.d / 6)).rotateX(-Math.PI / 2), pp = ng.attributes.position, uu = ng.attributes.uv; for (let k = 0; k < pp.count; k++) { pp.setY(k, Hs(pp.getX(k) + s.x, pp.getZ(k) + s.z) + .03); uu.setXY(k, uu.getX(k) * s.w / s.s, uu.getY(k) * s.d / s.s); } ng.computeVertexNormals(); o.geometry.dispose(); o.geometry = ng; }
  /* 5. trees that were planted on the old flat field now stand on the land */
  sc.group.traverse(o => { if (!o.isInstancedMesh || (o.material !== MAT.pine && o.material !== MAT.pineCard)) return; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, mt); mt.decompose(tv, tq, ts); tv.y += Hs(tv.x, tv.z); mt.compose(tv, tq, ts); o.setMatrixAt(i, mt); } o.instanceMatrix.needsUpdate = true; o.boundingSphere = null; ts.set(1, 1, 1); });
  /* 6. ground cover, seeded per site so every visit looks the same */
  cover(sc, (x, z) => S0.y + Hs(x, z), Ds, (x, z) => x > x0 + 2 && x < x0 + S0.w - 2 && z > z0 + 2 && z < z0 + S0.d - 2, { woods: true });
  /* the robots, people and the drive model feel this ground */
  const prev = sc.ground; sc.ground = (x, z) => { const h = Hs(x, z); return h > .06 ? S0.y + h : prev ? prev(x, z) : 0; };
  sc.land = { Hs, Ds, S0, rough: (x, z) => Hs(x, z) > .06 ? 1 : .15 };
  wear(sc, slabs);
  grime(sc);
}
/* grass tufts, shrubs, stones and (optionally) woods on whatever land a site has; Y gives the surface, Ds the distance to built ground */
function cover(sc, Y, Ds, inside, o = {}) {
  const rr = mulberry(sc.id.length * 7919 + 101), cx = o.cx ?? sc.shadow[0], cz = o.cz ?? sc.shadow[1], small = mq.matches, mt = new T.Matrix4();
  const slopeAt = (x, z) => Math.hypot(Y(x + 1, z) - Y(x - 1, z), Y(x, z + 1) - Y(x, z - 1)) / 2, Hs = (x, z) => Y(x, z), S0 = { y: 0 };
  const scatter = (n, R, ok) => { const out = []; for (let t = 0; t < n * 12 && out.length < n; t++) { const ang = rr() * 6.283, r = Math.sqrt(rr()) * R, x = cx + Math.cos(ang) * r, z = cz + Math.sin(ang) * r; if (!inside(x, z)) continue; const d = Ds(x, z); if (ok(x, z, d)) out.push([x, z, d]); } return out; };
  const tuftG = X.mergeGeometries([0, 1.05, 2.1].map(r => new T.PlaneGeometry(.9, .62).translate(0, .29, 0).rotateY(r)));
  const tufts = scatter(small ? 3000 : 9000, 230, (x, z, d) => d > 1.4 && rr() < .25 + .75 * Math.exp(-d / 30) && slopeAt(x, z) < .5);
  const tm = gsway(new T.MeshStandardMaterial({ map: bladeTex(), alphaTest: .45, side: T.DoubleSide, roughness: 1 })); MAT.shrubTuft = tm;
  const tI = new T.InstancedMesh(tuftG, tm, tufts.length);
  tufts.forEach(([x, z], i) => { const s = .55 + rr() * .7; mt.compose(tv.set(x, S0.y + Hs(x, z) - .04, z), tq.setFromAxisAngle(UP, rr() * 6.28), ts.set(s, s * (.7 + rr() * .6), s)); tI.setMatrixAt(i, mt); const k = .82 + rr() * .3; tI.setColorAt(i, tc.setRGB(k, k * (.96 + rr() * .08), k * (.88 + rr() * .1))); });
  ts.set(1, 1, 1); tI.receiveShadow = true; tI.userData.t = .1; tI.userData.nolidar = true; tI.userData.alphaTex = bladeTex(); sc.group.add(tI);
  const shrubs = scatter(small ? 260 : 700, 320, (x, z, d) => d > 3 && fbmT(x / 40 + 5, z / 40) > .45 && slopeAt(x, z) < .6);
  const sm = gsway(new T.MeshStandardMaterial({ map: leafTex(), alphaTest: .45, side: T.DoubleSide, roughness: .9 }), .04); MAT.shrubLeaf = sm;
  const sI = new T.InstancedMesh(clump(16, .8, 1.1, 1.05), sm, shrubs.length);
  shrubs.forEach(([x, z], i) => { const s = .6 + rr() * 1.1; mt.compose(tv.set(x, S0.y + Hs(x, z) - .1, z), tq.setFromAxisAngle(UP, rr() * 6.28), ts.set(s, s * (.7 + rr() * .5), s)); sI.setMatrixAt(i, mt); const sp = rr(); sI.setColorAt(i, sp < .08 ? tc.setRGB(1.9, 1.7, .5) : sp < .2 ? tc.setRGB(1.25, 1, .75) : tc.setRGB(.8 + rr() * .3, .85 + rr() * .3, .7 + rr() * .3)); });
  ts.set(1, 1, 1); sI.castShadow = !small; sI.receiveShadow = true; sI.userData.t = .12; sI.userData.alphaTex = leafTex(); sc.group.add(sI);
  const rocks = scatter(small ? 120 : 300, 360, (x, z, d) => d > 4 && (slopeAt(x, z) > .22 || rr() < .08));
  const rg = (() => { const g = new T.DodecahedronGeometry(1, 1).toNonIndexed(), p = g.attributes.position; for (let k = 0; k < p.count; k++) { const j = .75 + vq(p.getX(k) * 2 + 9, p.getZ(k) * 2 + p.getY(k)) * .5; p.setXYZ(k, p.getX(k) * j, p.getY(k) * j * .65, p.getZ(k) * j); } g.computeVertexNormals(); return g; })();
  const rI = new T.InstancedMesh(rg, mat('rock', { color: 0x8a857c, roughness: .9, flatShading: true }), rocks.length);
  rocks.forEach(([x, z], i) => { const s = .3 + rr() * 1.8; mt.compose(tv.set(x, S0.y + Hs(x, z) - s * .25, z), tq.setFromEuler(tEu.set(rr() * .5 - .25, rr() * 6.28, rr() * .5 - .25)), ts.set(s, s, s)); rI.setMatrixAt(i, mt); rI.setColorAt(i, tc.setHSL(.09, .05, .34 + rr() * .2)); });
  ts.set(1, 1, 1); rI.castShadow = !small; rI.receiveShadow = true; rI.userData.t = .12; sc.group.add(rI);
  /* woods on the hills: clustered, never on the level ground the site needs */
  if (o.woods) { const woods = scatter(small ? 110 : 300, 470, (x, z, d) => d > 28 && fbmT(x / 95 + 3, z / 95 - 8) > .52 && slopeAt(x, z) < .55);
    const g0 = G; G = sc.group; makeTrees(woods.map(([x, z]) => ({ x, y: S0.y + Hs(x, z) - .2, z, ry: rr() * 6.28, s: .85 + rr() * .8 })), .08); G = g0; }
}
/* the forest already has its own landform: give it the same surface physics and ground cover */
function forestLand(sc) {
  let fl = null; sc.group.traverse(o => { if (o.isMesh && o.material === MAT.floor && !fl) fl = o; }); if (!fl) return;
  const p = fl.geometry.attributes.position, edge = new Float32Array(p.count);
  for (let k = 0; k < p.count; k++) { const x = p.getX(k), z = p.getZ(k); edge[k] = clamp((Math.abs(z - rz(x)) - 4) / 10, 0, 1); }
  fl.geometry.setAttribute('aEdge', new T.BufferAttribute(edge, 1)); fl.material = terrainMat(); fl.userData.t = .21;
  cover(sc, hF, (x, z) => Math.abs(z - rz(x)) - 4.5, (x, z) => Math.abs(x) < 245 && Math.abs(z) < 245, { cx: -10, cz: 0 });
  sc.land = { forest: true, rough: (x, z) => Math.abs(z - rz(x)) > 4.6 ? 1 : .35 };
}

/* ---------- 2. wear on paved ground: oil stains, cracks, patch repairs, tyre marks ---------- */
const decalTex = kind => tex('decal_' + kind, () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d'); g.clearRect(0, 0, 256, 256);
  if (kind === 'stain') { for (let k = 0; k < 14; k++) { const x = 128 + (Math.random() - .5) * 90, y = 128 + (Math.random() - .5) * 90, r = 20 + Math.random() * 60, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(10,10,12,.32)'); gr.addColorStop(1, 'rgba(10,10,12,0)'); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); } }
  if (kind === 'crack') { g.strokeStyle = 'rgba(8,8,8,.85)'; g.lineCap = 'round'; const br = (x, y, a, l, w, d) => { if (d > 5 || l < 6) return; let px = x, py = y; g.lineWidth = w; g.beginPath(); g.moveTo(px, py); for (let s = 0; s < 8; s++) { a += (Math.random() - .5) * .7; px += Math.cos(a) * l / 8; py += Math.sin(a) * l / 8; g.lineTo(px, py); } g.stroke(); if (Math.random() < .7) br(px, py, a + (Math.random() - .5) * 1.6, l * .6, w * .7, d + 1); if (Math.random() < .5) br(px, py, a - (Math.random() - .5) * 1.6, l * .5, w * .6, d + 1); }; br(20, 128 + (Math.random() - .5) * 40, (Math.random() - .5) * .4, 150, 3.2, 0); }
  if (kind === 'patch') { g.fillStyle = 'rgba(18,19,20,.55)'; g.beginPath(); g.moveTo(30 + Math.random() * 20, 40); g.lineTo(220, 30 + Math.random() * 20); g.lineTo(226 - Math.random() * 20, 220); g.lineTo(28, 216 - Math.random() * 20); g.closePath(); g.fill(); g.strokeStyle = 'rgba(6,6,6,.5)'; g.lineWidth = 3; g.stroke(); }
  if (kind === 'tyre') { for (const o of [-34, 34]) { const gr = g.createLinearGradient(0, 128 + o - 16, 0, 128 + o + 16); gr.addColorStop(0, 'rgba(12,12,12,0)'); gr.addColorStop(.5, 'rgba(12,12,12,.42)'); gr.addColorStop(1, 'rgba(12,12,12,0)'); g.fillStyle = gr; g.beginPath(); for (let x = 0; x <= 256; x += 8) g.lineTo(x, 128 + o - 16 + Math.sin(x / 40) * 6); for (let x = 256; x >= 0; x -= 8) g.lineTo(x, 128 + o + 16 + Math.sin(x / 40) * 6); g.fill(); } }
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = MAXANISO; return t; });
const DECALS = [];
function wear(sc, slabs) {
  const rr = mulberry(sc.id.length * 3571 + 7), paved = slabs.filter(o => o.parent && /^(asph|conc|gravel|quay)/.test(keyOf(o.material)) && o.userData.slab.w * o.userData.slab.d < 150000);
  const kinds = [['stain', 110, [.7, 2.6], [.7, 2.6]], ['crack', 170, [1.2, 4.5], [.6, 1.6]], ['patch', 420, [1, 3.2], [.8, 2.4]], ['tyre', 300, [3, 8], [1.2, 1.8]]], pl = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  kinds.forEach(([kind, per, sx, sz], ki) => {
    const list = []; for (const o of paved) { const s = o.userData.slab, n = Math.min(240, Math.round(s.w * s.d / per)); for (let i = 0; i < n; i++) list.push([s.x + (rr() - .5) * (s.w - 2), s.y + .006 + ki * .0015, s.z + (rr() - .5) * (s.d - 2), rr() * 6.28, lerp(sx[0], sx[1], rr()), lerp(sz[0], sz[1], rr())]); }
    if (!list.length) return;
    const m = new T.MeshStandardMaterial({ map: decalTex(kind), transparent: true, depthWrite: false, roughness: kind === 'stain' ? .35 : .9, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2 - ki, polygonOffsetUnits: -2 - ki });
    const im = new T.InstancedMesh(pl, m, list.length);
    list.forEach(([x, y, z, r, a, b], i) => { tmpM.compose(tv.set(x, y, z), tq.setFromAxisAngle(UP, r), ts.set(a, 1, b)); im.setMatrixAt(i, tmpM); }); ts.set(1, 1, 1);
    im.receiveShadow = true; im.userData.keep = true; im.userData.nolidar = true; im.userData.decal = true; im.renderOrder = 1; sc.group.add(im); DECALS.push(im);
  });
}
/* ---------- 3. grime: dirt splash at the foot of walls, rain streaks below roofs, blotches ---------- */
function grime(sc) {
  const seen = new Set();
  sc.group.traverse(o => {
    if (!o.isMesh || o.userData.decal) return; const m = o.material;
    if (!m || Array.isArray(m) || !m.isMeshStandardMaterial || seen.has(m) || m.transparent || m.emissiveMap || m.alphaTest > 0) return;
    if (m.onBeforeCompile !== T.Material.prototype.onBeforeCompile) return;
    const k = keyOf(m), c = clsOf(o); if (c === 1 || c === 4 || c === 7 || c === 6 || /^(grass|rock|mark)/.test(k)) return;
    seen.add(m);
    m.onBeforeCompile = sh => {
      sh.vertexShader = 'varying vec3 vGW; varying vec3 vGN;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  { vec4 gw = vec4(transformed, 1.);
  #ifdef USE_INSTANCING
    gw = instanceMatrix * gw;
  #endif
    vGW = (modelMatrix * gw).xyz; vGN = normalize(mat3(modelMatrix) * objectNormal); }`);
      sh.fragmentShader = 'varying vec3 vGW; varying vec3 vGN;\nfloat gh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } float gn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(gh(i), gh(i + vec2(1, 0)), f.x), mix(gh(i + vec2(0, 1)), gh(i + vec2(1, 1)), f.x), f.y); }\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { float vert = 1. - abs(vGN.y), hor = vGW.x * .7 + vGW.z * .7;
    float base = (1. - smoothstep(0., .9 + gn(vec2(hor * .8, 3.)) * 1., vGW.y)) * vert;
    float streak = smoothstep(.62, .95, gn(vec2(hor * 2.6, vGW.y * .07))) * smoothstep(.4, 3., vGW.y) * vert;
    float blot = smoothstep(.55, .92, gn(vGW.xz * .4 + vGW.y * .25 + hor * .1));
    diffuseColor.rgb *= 1. - .34 * base - .15 * streak - .07 * blot; }`);
    };
    m.customProgramCacheKey = () => 'fsp-grime'; m.needsUpdate = true;
  });
}

/* ---------- 4. real-world light: HDR skies for reflections and fill, AgX grading for daylight ---------- */
const HDRS = {}, HMAP = { night: 'night', dusk: 'sunset', day: 'city' }, HK = { night: .55, dusk: .85, day: 1 }, AGXK = 1.55;
if (X.EXRLoader) {
  const ex = new X.EXRLoader(); ex.setDataType(T.HalfFloatType);
  ['night', 'sunset', 'city'].forEach(n => fetch('hdr/' + n + '.txt').then(r => r.ok ? r.text() : Promise.reject(r.status)).then(b64 => {
    const bin = atob(b64.trim()), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const d = ex.parse(u.buffer), tx = new T.DataTexture(d.data, d.width, d.height, d.format, d.type); tx.colorSpace = d.colorSpace || T.LinearSRGBColorSpace; tx.minFilter = tx.magFilter = T.LinearFilter; tx.generateMipmaps = false; tx.flipY = false; tx.mapping = T.EquirectangularReflectionMapping; tx.needsUpdate = true;
    HDRS[n] = pmrem.fromEquirectangular(tx).texture; tx.dispose();
  }).catch(() => {}));
}
/* auto-exposure on the robot camera: meter a 48x27 linear render four times a second, adapt with a lag */
const AE = { k: 1, target: 1, t: 0, rt: new T.WebGLRenderTarget(48, 27, { type: T.HalfFloatType }), buf: new Uint16Array(48 * 27 * 4), ref: 0 };
function aeStep(dt) {
  const on = active === pov && sensor === 'camera';
  if (!on) { AE.k = lerp(AE.k, 1, 1 - Math.exp(-dt * 3)); return; }
  if ((AE.t += dt) > .25) {
    AE.t = 0; const tm = renderer.toneMapping, au = renderer.shadowMap.autoUpdate; renderer.toneMapping = T.NoToneMapping; renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(AE.rt); renderer.render(scene, pov); renderer.readRenderTargetPixels(AE.rt, 0, 0, 48, 27, AE.buf); renderer.setRenderTarget(null); renderer.toneMapping = tm; renderer.shadowMap.autoUpdate = au;
    let s = 0, n = 0, hi = 0; for (let i = 0; i < AE.buf.length; i += 4) { const l = .2126 * T.DataUtils.fromHalfFloat(AE.buf[i]) + .7152 * T.DataUtils.fromHalfFloat(AE.buf[i + 1]) + .0722 * T.DataUtils.fromHalfFloat(AE.buf[i + 2]); s += Math.log(1e-4 + l); n++; if (l > 4) hi++; }
    const avg = Math.exp(s / n); if (!AE.ref) AE.ref = { night: .03, dusk: .12, day: .35 };
    AE.target = clamp((AE.ref[todName] || .2) / Math.max(avg, 1e-4), .35, 2.2) * (hi > n * .12 ? .8 : 1);
  }
  AE.k = lerp(AE.k, AE.target, 1 - Math.exp(-dt * (AE.target < AE.k ? 2.2 : .9)));   /* darkens faster than it opens up, like a real camera */
}
/* called around composer.render(): the grade and the fog depend on the hour and the filter */
const LOOK = { fd: 0, ex: 0 };
function lookBegin() {
  const cam = sensor === 'camera', agx = cam && todName !== 'night';
  renderer.toneMapping = agx ? T.AgXToneMapping : T.ACESFilmicToneMapping;
  LOOK.fd = scene.fog.density; LOOK.ex = renderer.toneMappingExposure;
  if (agx) renderer.toneMappingExposure = LOOK.ex * AGXK;
  if (cam && active === pov) renderer.toneMappingExposure *= AE.k;
  bloom.threshold = .9 / Math.min(1, cam && active === pov ? AE.k : 1);   /* bloom is measured before exposure: a darker exposure must glow less */
  if (cam || sensor === 'ir') scene.fog.density = LOOK.fd * (todName === 'day' ? .42 : todName === 'dusk' ? .7 : 1);
  if (finish.uniforms.uSat) finish.uniforms.uSat.value = agx ? (todName === 'dusk' ? 1.08 : 1.18) : 1;
  const h = HDRS[HMAP[todName]]; if (h && (cam || sensor === 'ir')) { if (scene.environment !== h) scene.environment = h; scene.environmentIntensity = todNow.env * HK[todName]; }
}
function lookEnd() { scene.fog.density = LOOK.fd; renderer.toneMappingExposure = LOOK.ex; }

/* ---------- 5. physics: wheel suspension and chassis bounce on uneven ground, gusts on the drones, people on the land ---------- */
const SUSP = new Map();
function landStep(dt) {
  if (!cur) return;
  aeStep(dt);
  const gf = cur.sc.ground, k = 1 - Math.exp(-dt * 12), on = cur.sc.land;
  TU.uWet.value = lerp(TU.uWet.value, weather === 'rain' ? 1 : 0, 1 - Math.exp(-dt * .5));
  thU.uDay.value = lerp(thU.uDay.value, todName === 'day' ? 1 : todName === 'dusk' ? .45 : 0, 1 - Math.exp(-dt * 2)); thU.uSun.value.copy(todNow.sun);
  for (const d of DECALS) d.visible = sensor === 'camera' || sensor === 'ir';
  for (const r of ROVERS) {
    if (!r.g.visible) continue;
    let s = SUSP.get(r); if (!s) { s = { base: r.wheels.map(w => w.position.y), off: [0, 0, 0, 0], bz: 0, bv: 0, applied: 0, hPrev: null }; SUSP.set(r, s); }
    r.g.position.y -= s.applied;
    let twist = 0, hm = 0, rough = 0;
    if (gf) {
      r.g.updateMatrixWorld(true); const h = r.wheels.map(w => { w.getWorldPosition(tv); return gf(tv.x, tv.z); });
      twist = (h[0] + h[3] - h[1] - h[2]) / 4; hm = (h[0] + h[1] + h[2] + h[3]) / 4;
      rough = on && on.rough ? on.rough(r.g.position.x, r.g.position.z) : .15;
    }
    [1, -1, -1, 1].forEach((sg, i) => { s.off[i] = lerp(s.off[i], clamp(twist * sg, -.06, .06), k); r.wheels[i].position.y = s.base[i] + s.off[i]; });
    /* a damped spring between wheels and body, driven by changes in ground height and by surface roughness at speed */
    const dh = s.hPrev == null ? 0 : hm - s.hPrev; s.hPrev = hm;
    const exc = dh * 40 + (Math.random() - .5) * rough * Math.min(r.spd, 4) * .9;
    s.bv += (-140 * s.bz - 14 * s.bv + exc) * dt; s.bz += s.bv * dt; s.bz = clamp(s.bz, -.035, .035);
    s.applied = s.bz; r.g.position.y += s.applied;
  }
  const gust = weather === 'rain' ? 1.8 : weather === 'fog' ? .5 : 1;
  for (const d of [D1, HOST]) {
    if (!d.g.visible || !(d.flying || d === HOST)) { if (d.gApplied) { d.g.position.sub(d.gApplied); d.gApplied = null; } continue; }
    const t = simT + (d === HOST ? 40 : 0), off = new T.Vector3(Math.sin(t * .9) * .7 + Math.sin(t * 2.3 + 1) * .3, Math.sin(t * 1.3 + 2) * .25, Math.cos(t * .7) * .6 + Math.sin(t * 1.9) * .25).multiplyScalar(.18 * gust);
    if (d.gApplied) d.g.position.sub(d.gApplied); d.g.position.add(off); d.gApplied = off;
    d.g.rotation.z += (Math.sin(t * 2.1) * .02 + Math.sin(t * 5.3) * .008) * gust * k; d.g.rotation.x += Math.cos(t * 1.7) * .02 * gust * k;
  }
  if (gf && on) for (const a of actors.children) if (a.visible && a.userData.person) { const g = gf(a.position.x, a.position.z); if (Math.abs(a.position.y - g) < 4) a.position.y = g; }
}
/* ---------- radio link: a link budget per robot, ray-traced through the site ----------
   2.45 GHz mesh radio. Received power = transmit power + antenna gains - path loss - what the path passes through.
   Path loss is free space up to the two-ray breakpoint, then falls off at 40 dB per decade. Walls, containers,
   vehicles, foliage and the land itself take their share. A jammer adds interference. Each robot picks the best
   route: straight to the site's base station, or through UAV-1 or the other rover as a relay. What it sends
   follows what the link can carry, and anything it cannot send waits in an on-board queue. */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const RADIO = { f_mhz: 2450, bw_mhz: 20, tx_dbm: 27, g_base_dbi: 6, g_robot_dbi: 3, loss_db: 2, nf_db: 6, jam_dbm: 33, fade_db: 3 };
const NOISE = -174 + 10 * Math.log10(RADIO.bw_mhz * 1e6) + RADIO.nf_db;            /* about -95 dBm */
const LAMBDA = 299.792458 / RADIO.f_mhz;                                            /* metres */
/* loss per surface crossed (dB); a closed object is crossed twice */
const PEN = { 1: 9, 2: 6, 3: .4, 4: .35, 5: 5, 6: 1.5, 7: 3, 8: 0, 9: 1.5, 10: 11, 11: 4, 12: 1.5, 13: .8, 14: 1 };
const TIERS = [[25, 65, 'video'], [18, 26, 'video'], [12, 13, 'clips'], [8, 6.5, 'clips'], [5, 2, 'thumbs'], [2, .4, 'telemetry'], [-99, 0, 'queue']];
const POLICY = { video: { en: 'live video, clips and events', pt: 'vídeo em direto, clips e eventos' }, clips: { en: 'clips on alert and events', pt: 'clips em alerta e eventos' }, thumbs: { en: 'thumbnails and events', pt: 'miniaturas e eventos' }, telemetry: { en: 'telemetry only; evidence waits on board', pt: 'só telemetria; as provas esperam a bordo' }, queue: { en: 'no link: store and forward', pt: 'sem ligação: guardar e enviar depois' } };
const LINK = { base: null, sc: null, t: 0, st: {}, show: false, cov: null, covSc: null, line: null, mast: null };
const lrc = new T.Raycaster(); lrc.firstHitOnly = false;
function linkBase(sc) {
  if (LINK.sc === sc && LINK.base) return LINK.base;
  lidarPrep(sc);
  const xz = { port: [-28, -20], energy: [26, 20], airbase: [85, 92], forest: [sc.HUT ? sc.HUT.x : 62, sc.HUT ? sc.HUT.z : 0], lab: [sc.shadow[0], sc.shadow[1]] }[sc.id] || [sc.shadow[0], sc.shadow[1]];
  let top = 0; if (sc.bvh) { lrc.set(tv.set(xz[0], 220, xz[1]), tv2.set(0, -1, 0)); lrc.far = 400; const h = lrc.intersectObject(sc.bvh, false)[0]; if (h) top = h.point.y; }
  const mastH = sc.id === 'airbase' ? 3 : sc.id === 'forest' ? 9 : 5, pos = new T.Vector3(xz[0], top + mastH, xz[1]);
  /* a real mast: pole, two omni antennas, a status light */
  if (LINK.mast) LINK.mast.parent && LINK.mast.parent.remove(LINK.mast);
  const g = new T.Group(); g.position.set(xz[0], top, xz[1]); const P = { parent: g };
  put(new T.CylinderGeometry(.06, .09, mastH, 10).translate(0, mastH / 2, 0), STEEL(), 0, 0, 0, .12, P);
  for (const x of [-.35, .35]) { put(new T.BoxGeometry(.7, .04, .04), STEEL(), x / 2, mastH - .5, 0, .12, P); put(new T.CylinderGeometry(.022, .022, 1.1, 8), mat('ant', { color: 0xe9ecea, roughness: .5 }), x, mastH - .05, 0, .14, P); }
  put(new T.SphereGeometry(.05, 10, 8), glow(0xff3322, 3), 0, mastH + .05, 0, .5, { parent: g, cast: false });
  g.userData.cls = 11; sc.group.add(g); LINK.mast = g;
  LINK.sc = sc; LINK.base = pos; LINK.cov = null; return pos;
}
/* everything a straight path between two antennas passes through, as dB */
function obstruct(sc, a, b) {
  const d = tv.copy(b).sub(a), L = d.length(); if (L < .5) return { db: 0, hits: {} };
  lrc.set(a, d.normalize()); lrc.far = L - .3; let db = 0; const hits = {};
  const take = (mesh, cap) => { if (!mesh) return; const hs = lrc.intersectObject(mesh, false); let veg = 0; for (const h of hs) { const c = mesh.geometry.attributes.cls.getX(h.face.a); if (c === 4) { veg += PEN[4]; continue; } db += PEN[c] ?? 5; hits[c] = (hits[c] || 0) + 1; } if (veg) { db += Math.min(veg, cap); hits[4] = (hits[4] || 0) + 1; } };
  take(sc.bvh, 18); take(sc.bvhThin, 4);
  return { db: Math.min(db, 80), hits };
}
function pathLoss(d, h1, h2) {
  const fs = 20 * Math.log10(Math.max(d, 1)) + 20 * Math.log10(RADIO.f_mhz * 1e6) - 147.55, db = 4 * Math.max(h1, .3) * Math.max(h2, .3) / LAMBDA;
  return d < db ? fs : Math.max(fs, 40 * Math.log10(d) - 20 * Math.log10(Math.max(h1, .3) * Math.max(h2, .3)));
}
const dbmToMw = x => Math.pow(10, x / 10);
function hop(sc, a, b, gA, gB, jam) {
  const d = a.distanceTo(b), ob = obstruct(sc, a, b), pl = pathLoss(d, a.y - (sc.ground ? sc.ground(a.x, a.z) : 0), b.y - (sc.ground ? sc.ground(b.x, b.z) : 0));
  const rssi = RADIO.tx_dbm + gA + gB - RADIO.loss_db - pl - ob.db + (Math.sin(simT * 2.3 + a.x) + Math.sin(simT * 3.7 + a.z)) * RADIO.fade_db * .5;
  const i = jam ? dbmToMw(RADIO.jam_dbm + 2 - pathLoss(jam.distanceTo(a), jam.y, a.y)) : 0, sinr = rssi - 10 * Math.log10(dbmToMw(NOISE) + i);
  const tier = TIERS.find(t => sinr >= t[0]);
  return { d, rssi, sinr, mbps: tier[1], tier: tier[2], ob: ob.hits, ob_db: ob.db, jammed: i > dbmToMw(NOISE) * 3 };
}
function linkRobot(sc, id, r) {
  const base = linkBase(sc), a = r.g.getWorldPosition(new T.Vector3()); a.y += .8;
  const J = sc === SCN.airbase && sc.jam && sc.jam.mode === 'jam' ? new T.Vector3(-45, 1.5, -47) : null;
  const direct = hop(sc, a, base, RADIO.g_robot_dbi, RADIO.g_base_dbi, J); let best = { ...direct, path: 'direct', via: null };
  for (const [rid, rr] of [['uav1', D1], ['ugv2', R2], ['ugv1', R1]]) {
    if (rr === r || !rr.g.visible || (rr === D1 && !D1.flying && D1.g.position.y < 2)) continue;
    const p = rr.g.getWorldPosition(new T.Vector3()); p.y += rr === D1 ? 0 : .8;
    const h1 = hop(sc, a, p, RADIO.g_robot_dbi, RADIO.g_robot_dbi, J), h2 = hop(sc, p, base, RADIO.g_robot_dbi, RADIO.g_base_dbi, J), mb = Math.min(h1.mbps, h2.mbps) / 2;
    if (mb > best.mbps * 1.25) { const tier = TIERS.find(t => mb >= t[1])[2]; best = { ...h1, sinr: Math.min(h1.sinr, h2.sinr), rssi: Math.min(h1.rssi, h2.rssi), mbps: mb, tier, path: 'relay', via: rid, relayPos: p, ob: { ...h1.ob }, ob_db: h1.ob_db + h2.ob_db, jammed: h1.jammed || h2.jammed }; }
  }
  best.pos = a; return best;
}
const RNAME = { uav1: 'UAV-1', ugv1: 'UGV-1', ugv2: 'UGV-2' };
const OBN = { 1: 'land', 2: 'building', 3: 'fence', 4: 'trees', 5: 'vehicle', 7: 'robot', 9: 'glass', 10: 'containers or steel', 11: 'equipment', 12: 'clutter', 14: 'object' };
function linkTick(dt) {
  if (!cur || busy) return;
  if (LINK.at !== cur.sc) { LINK.at = cur.sc; LINK.t = -1.5; }   /* let a new site settle before its first trace */
  if ((LINK.t += dt) < .5) return; const h = Math.min(LINK.t, 1); LINK.t = 0;
  const sc = cur.sc; if (!sc.group) return;
  for (const [id, r] of [['ugv1', R1], ['ugv2', R2]]) {
    if (!r.g.visible) { delete LINK.st[id]; continue; }
    const L = linkRobot(sc, id, r), prev = LINK.st[id], q = prev ? prev.queue_kb : 0;
    /* the queue: telemetry and evidence pile up when the link cannot carry them, and drain when it can */
    const gen = L.tier === 'video' ? 0 : L.tier === 'clips' ? 4 : L.tier === 'thumbs' ? 12 : 30, drain = L.mbps * 1000 / 8 * h * .5;
    L.queue_kb = Math.max(0, q + gen * h - drain);
    /* hysteresis: a change of tier has to hold for a second before it is reported */
    L.shown = prev ? prev.shown : L.tier; L.since = prev && prev.tier === L.tier ? prev.since : simT; L.lastEv = prev ? prev.lastEv : -99;
    LINK.st[id] = L;
    busLine({ schema: 'fsp.link/0.1', t: +simT.toFixed(2), robot: id, rssi_dbm: +L.rssi.toFixed(1), sinr_db: +L.sinr.toFixed(1), mbps: L.mbps, policy: L.tier, path: L.path, via: L.via, obstruction_db: +L.ob_db.toFixed(1), through: Object.keys(L.ob).map(c => OBN[c] || 'other'), jammed: L.jammed, queue_kb: +L.queue_kb.toFixed(1), distance_m: +L.d.toFixed(1) });
    if (prev && L.shown !== L.tier && simT - L.since >= 1 && simT - L.lastEv > 4) {
      L.shown = L.tier; L.lastEv = simT;
      const through = Object.keys(L.ob).map(c => OBN[c]).filter(Boolean).join(', '), nm = id === 'ugv1' ? 'UGV-1' : 'UGV-2';
      busEvent('link', L.tier === 'queue' ? { en: `${nm} lost its link${through ? ' behind ' + through : ''}${L.jammed ? ' under jamming' : ''}; storing evidence on board`, pt: `${nm} perdeu a ligação${L.jammed ? ' sob interferência' : ''}; a guardar provas a bordo` } : L.path === 'relay' ? { en: `${nm} relaying through ${RNAME[L.via]}: ${POLICY[L.tier].en}`, pt: `${nm} em retransmissão via ${RNAME[L.via]}: ${POLICY[L.tier].pt}` } : { en: `${nm} link ${L.sinr.toFixed(0)} dB SINR: ${POLICY[L.tier].en}`, pt: `${nm} ligação ${L.sinr.toFixed(0)} dB: ${POLICY[L.tier].pt}` }, { robot: id, sinr_db: +L.sinr.toFixed(1), policy: L.tier, path: L.path });
    }
    if (ROS.state === 'on') rosPub('/diagnostics', { header: { frame_id: '', stamp: rosStamp() }, status: [{ level: L.tier === 'queue' ? 2 : L.tier === 'telemetry' ? 1 : 0, name: id + '/radio', message: tr(POLICY[L.tier]), hardware_id: id + '-mesh-2g4', values: [['rssi_dbm', L.rssi.toFixed(1)], ['sinr_db', L.sinr.toFixed(1)], ['throughput_mbps', String(L.mbps)], ['path', L.path + (L.via ? ':' + L.via : '')], ['queue_kb', L.queue_kb.toFixed(0)], ['jammed', String(L.jammed)]].map(([key, value]) => ({ key, value })) }] });
  }
  linkDraw(); linkLive();
}
/* the link drawn in the scene: green to red by signal quality, through the relay when one is used */
function linkDraw() {
  if (!LINK.line) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(18), 3)); g.setAttribute('color', new T.BufferAttribute(new Float32Array(18), 3)); LINK.line = new T.LineSegments(g, new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .85, depthTest: false, fog: false })); LINK.line.renderOrder = 9; LINK.line.frustumCulled = false; LINK.line.userData.keep = true; fx.add(LINK.line); }
  const p = LINK.line.geometry.attributes.position, c = LINK.line.geometry.attributes.color; let n = 0;
  const col = s => s >= 18 ? [.2, 1, .55] : s >= 8 ? [1, .78, .2] : s >= 2 ? [1, .45, .2] : [1, .2, .25];
  const seg = (a, b, s) => { if (n > 4) return; p.setXYZ(n, a.x, a.y, a.z); p.setXYZ(n + 1, b.x, b.y, b.z); const k = col(s); c.setXYZ(n, ...k); c.setXYZ(n + 1, ...k); n += 2; };
  for (const L of Object.values(LINK.st)) { if (L.path === 'relay' && L.relayPos) { seg(L.pos, L.relayPos, L.sinr); seg(L.relayPos, LINK.base, L.sinr); } else seg(L.pos, LINK.base, L.sinr); }
  for (let i = n; i < 6; i++) p.setXYZ(i, 0, -9999, 0);
  p.needsUpdate = true; c.needsUpdate = true; LINK.line.visible = LINK.show && sensor !== 'thermal';
}
/* coverage: the SINR a rover would get at every point of the site, straight to the base */
function linkCoverage() {
  const sc = cur.sc, base = linkBase(sc), N = 56, R = sc.id === 'airbase' ? 170 : sc.id === 'forest' ? 130 : 95, cx = sc.shadow[0], cz = sc.shadow[1], out = new Float32Array(N * N);
  const J = sc === SCN.airbase && sc.jam && sc.jam.mode === 'jam' ? new T.Vector3(-45, 1.5, -47) : null, a = new T.Vector3();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = cx - R + (i + .5) * 2 * R / N, z = cz - R + (j + .5) * 2 * R / N; a.set(x, (sc.ground ? sc.ground(x, z) : 0) + .8, z); const h = hop(sc, a, base, RADIO.g_robot_dbi, RADIO.g_base_dbi, J); out[j * N + i] = h.sinr; }
  LINK.cov = { N, R, cx, cz, v: out, jam: !!J }; LINK.covSc = sc;
}
const LT = {
  t: { en: 'Radio link', pt: 'Ligação rádio' },
  help: { en: 'A 2.45 GHz link budget, ray-traced through the site to its base station: containers, walls, vehicles, trees and the land each cost signal, and a jammer adds interference. Each rover picks the best route, direct or through UAV-1 or the other rover, and sends what the link can carry. The rest waits on board.', pt: 'Um balanço de ligação a 2,45 GHz, traçado através do local até à estação base: contentores, paredes, veículos, árvores e o terreno custam sinal, e um interferidor acrescenta ruído. Cada rover escolhe a melhor rota, direta ou através do UAV-1 ou do outro rover, e envia o que a ligação aguenta. O resto espera a bordo.' },
  map: { en: 'Map coverage', pt: 'Mapear cobertura' }, show: { en: 'Show the link in the scene', pt: 'Mostrar a ligação na cena' }
};
function linkBuild(g) {
  const c = el('div', 'cc lk'); c.appendChild(el('h3', '', tr(LT.t))); c.appendChild(el('p', 'help', tr(LT.help)));
  const kp = el('div', 'lkk'); c.appendChild(kp);
  const wrap = el('div', 'lkm'); const cv = el('canvas'); cv.width = 280; cv.height = 280; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', tr({ en: 'Coverage map: signal quality across the site, base station and rovers marked', pt: 'Mapa de cobertura: qualidade do sinal no local, com a estação base e os rovers' })); wrap.appendChild(cv);
  const lg = el('p', 'lkl'); lg.innerHTML = [['#33ff8c', { en: 'live video', pt: 'vídeo em direto' }], ['#ffc733', { en: 'clips', pt: 'clips' }], ['#ff7333', { en: 'thumbnails', pt: 'miniaturas' }], ['#ff3340', { en: 'no link', pt: 'sem ligação' }]].map(([c, t]) => `<span><i style="background:${c}"></i>${esc(tr(t))}</span>`).join(''); wrap.appendChild(lg); c.appendChild(wrap);
  const row = el('div', 'brow'); const bm = el('button', 'btn ghost', tr(LT.map)); row.appendChild(bm); const lb = el('label', 'chk'); const ck = el('input'); ck.type = 'checkbox'; ck.checked = LINK.show; lb.append(ck, el('span', '', tr(LT.show))); row.appendChild(lb); c.appendChild(row);
  bm.addEventListener('click', () => { if (!cur) return; bm.disabled = true; bm.textContent = tr({ en: 'Tracing…', pt: 'A traçar…' }); setTimeout(() => { linkCoverage(); bm.disabled = false; bm.textContent = tr(LT.map); linkLive(); }, 30); });
  ck.addEventListener('change', () => { LINK.show = ck.checked; linkDraw(); });
  g.appendChild(c); LINK.view = { kp, cv };
}
function linkLive() {
  const v = LINK.view; if (!v || !v.kp.isConnected) { LINK.view = null; return; }
  const rows = Object.entries(LINK.st).map(([id, L]) => `<div><b>${id === 'ugv1' ? 'UGV-1' : 'UGV-2'}</b><span>${L.rssi.toFixed(0)} dBm · ${L.sinr.toFixed(0)} dB SINR · ${L.mbps} Mbps${L.path === 'relay' ? ' · via ' + RNAME[L.via] : ''}${L.jammed ? ' · jammed' : ''}</span><span>${esc(tr(POLICY[L.tier]))}${L.queue_kb > 1 ? ' · queue ' + L.queue_kb.toFixed(0) + ' kB' : ''}</span></div>`).join('');
  const html = rows || `<div><span>${esc(tr({ en: 'No rover on patrol in this view.', pt: 'Nenhum rover em patrulha nesta vista.' }))}</span></div>`; if (v.kp.innerHTML !== html) v.kp.innerHTML = html;
  const x = v.cv.getContext('2d'), W2 = v.cv.width; x.fillStyle = '#0b1114'; x.fillRect(0, 0, W2, W2);
  const C = LINK.cov && LINK.covSc === (cur && cur.sc) ? LINK.cov : null;
  if (C) { const s = W2 / C.N; for (let j = 0; j < C.N; j++) for (let i = 0; i < C.N; i++) { const q = C.v[j * C.N + i]; x.fillStyle = q >= 18 ? 'rgba(51,255,140,.75)' : q >= 8 ? 'rgba(255,199,51,.75)' : q >= 2 ? 'rgba(255,115,51,.75)' : 'rgba(255,51,64,.7)'; x.fillRect(i * s, j * s, s + .5, s + .5); }
    const m = (px, pz) => [(px - C.cx + C.R) / (2 * C.R) * W2, (pz - C.cz + C.R) / (2 * C.R) * W2];
    if (LINK.base) { const [bx, bz] = m(LINK.base.x, LINK.base.z); x.fillStyle = '#fff'; x.beginPath(); x.arc(bx, bz, 5, 0, 6.283); x.fill(); x.font = '600 11px system-ui'; x.fillText('base', bx + 8, bz + 4); }
    for (const [id, L] of Object.entries(LINK.st)) { const [px, pz] = m(L.pos.x, L.pos.z); x.strokeStyle = '#0b1114'; x.lineWidth = 3; x.fillStyle = '#ffb000'; x.beginPath(); x.arc(px, pz, 5, 0, 6.283); x.stroke(); x.fill(); x.fillStyle = '#fff'; x.fillText(id === 'ugv1' ? 'UGV-1' : 'UGV-2', px + 8, pz + 4); }
    if (C.jam) { const [jx, jz] = m(-45, -47); x.strokeStyle = 'rgba(255,80,80,.9)'; x.setLineDash([4, 3]); x.beginPath(); x.arc(jx, jz, 30 / (2 * C.R) * W2, 0, 6.283); x.stroke(); x.setLineDash([]); x.fillStyle = '#fff'; x.fillText(tr({ en: 'jammer', pt: 'interferidor' }), jx + 30 / (2 * C.R) * W2 + 4, jz + 4); }
  } else { x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '12px system-ui'; x.textAlign = 'center'; x.fillText(tr({ en: 'Map coverage to trace the site', pt: 'Mapear cobertura para traçar o local' }), W2 / 2, W2 / 2); x.textAlign = 'start'; }
}
/* ---------- On-demand planner core: a browser port of fsp_patrol/env.py plus planning ----------
   Pure logic, no DOM, so node tests can load it (simulator/tests/planner.test.js). Every number below mirrors
   fsp_patrol/env.py CFG and carries the same source tag: A = assumed until field data replaces it, R = reported by
   the robot owner, M = measured on a field clip. Everything this file produces is SIM. Protection framing only:
   robots watch fences and key spots, confirm alerts, keep coverage and come home to charge.
   Not everything in CFG is modelled here: terrain/relief, the off-grid station, camera_view/motion/geofence/refusal
   and the audio/telemetry blocks are ported as data (see CFG + NOT_MODELLED) so a plan can name them, but the
   rehearsal itself still runs on flat ground, mains charging, all-way camera views, free turns, no geofence and no
   listening episodes. exportPlan lists exactly what is mirrored and what is not; it no longer claims 'same values'. */
const FPP = (() => {
  const CFG = {
    cell_m: 5, grid: 48, idle_w: 15, battery_wh: 133, charge_w: 150, reserve: .20,
    see_m: 30, key_m: 25, mic_m: 45,
    /* surfaces: [speed m/s, draw W above standing, stuck prob per 100 m] — mirrors fsp_patrol/env.py CFG exactly.
       Total draw while moving is draw + idle_w, as in env.py _edge_cost. */
    surfaces: { asphalt: [1.0, 17, .001], paving: [.8, 20, .003], grass: [.5, 30, .01], tall_grass: [.25, 38, .06], bank: [.3, 41, .08], kerb: [.2, 41, .25], rubble: [.18, 41, .15] },
    /* terrain irregularities (A): level 0 = the original sites; 1 = rough; 2 = very rough. Ported as data only:
       the rehearsal builds one uniform ground surface and never blocks a route mid-shift. */
    terrain: { patches_per_level: 5, scatter_per_level: .025, blocks_per_h: [0, 1.5, 4], block_s: [1200, 3600], detour_s: 90 },
    /* relief (A): fractal hills, mounds and ditches; slope slows, costs energy, raises stuck risk and blocks line of
       sight. Ported as data only: the rehearsal is flat, so no slope, climb-energy or crest-blocked sight. */
    relief: { amp_m: [2.5, 7, 13], mounds_per_level: [2, 5, 9], ditches_per_level: [1, 3, 6], ditch_m: [.8, 2.2],
      mass_kg: 60, eta: .55, max_grade: .42, steep_grade: .18, steep_stuck_per_100m: .06, shake_grade: .14, shake_cam: .85, eye_m: 1, target_m: 1.6 },
    /* an off-grid charging station (A until chosen): null = mains, unlimited. Ported as data only: the rehearsal
       charges from mains, so a station's finite energy and solar top-up are never modelled. */
    station: null,
    terrain_memory: 'imu',   /* 'imu': rough ground is learned by driving it; 'none' never learns; 'oracle' knows it all. Planner: no learning, the map is the ground. */
    sensors: {
      camera: { range: 30, los: true, p: [.85, .45], fa_h: .30, w: 0 },
      mics: { range: 45, los: false, p: [.30, .40], fa_h: 1.00, w: .5 },
      mic1: { range: 22, los: false, p: [.22, .30], fa_h: 2.00, w: .2 },
      radar: { range: 10, los: true, p: [.70, .70], fa_h: .50, w: 1 },
      lidar: { range: 15, los: true, p: [.55, .55], fa_h: .20, w: 0 }
    },
    imu_slip_guard: .5, fa_cost: 1, confirm_s: 120, intruder_rate_per_h: 1, intruder_dwell_s: 900, stuck_recover_s: 1800, max_stale_s: 900,
    horizon_s: 21600, night_from_s: 5400,   /* trainer episode: 6 h, night from 1.5 h in. The planner rehearses 2 h by default (see rehearse); durations below are fractions of the horizon, so H/3 is 2 h at the trainer horizon. */
    ref_fence_m: 880,   /* fence length of the default 48 x 48 site: intruders arrive at intruder_rate_per_h per this much fence (env.REF_FENCE_M) */
    watch_p: .4, refresh_s: 120,   /* env.WATCH_P / REFRESH_S: coverage refresh is gradual in P(detect); a point counts as watched in the gap log once its combined chance passes 0.4 */
    p_det_day: .85, p_det_night: .45, p_mic: .35,   /* flat per-look chances behind sensors.camera.p and sensors.mics.p; kept here so the trainer's top-level names exist in the plan */
    /* simulated telemetry only (fsp_patrol/telemetry.py), all A: a mic array reports a bearing, never audio. Ported as
       data only: the rehearsal has no telemetry stream and no LTE/LoRa link model. */
    telemetry: { doa_sigma_deg: 12, lte_drop_p: .03, lora_recover_p: .4 },
    /* listening (fsp_patrol/listening.py), all ASSUMED: what a 4-mic array adds. Ported as data only: the planner has
       no listening episodes, no audio cues, no sentinel parking and no audio families (see AUDIO_FAMILIES). */
    audio: { p: .6, fa_h: 1, doa_sigma_deg: 12, range_m: { loud: 60, normal: 30, quiet: 12 }, loudness_mix: { loud: .25, normal: .5, quiet: .25 },
      occluded_factor: .7, noise_range: { rain: .7, wind: .6, generator: .8 }, noise_fa: { rain: 1.5, wind: 2, animals: 1.5, generator: 2 },
      false_cue_ttl_s: 180, cam_fov_deg: 110, sentinel_w: 6, sentinel_cam_duty: .25, moving_ear: .6, fog: { camera: .5, lidar: .6 } },
    /* how a robot looks and drives between checkpoints. Ported as data only: the rehearsal keeps the original
       assumptions (camera sees every way, turns free, no waits, anywhere on site, nothing refused). */
    camera_view: { mode: 'all', fov_deg: 110 },
    motion: { turn_dps: null, wait_s: 0 },
    geofence_m: null,
    refusal: { per_km: 0, operator_s: 600 },
    weather: { rain: { camera: .6, lidar: .5, radar: 1, mics: .8 }, wind: { mics_fa: 3, mics: .8 } },
    faults: { battery_drain_factor: 2.5, quiet_mics_factor: .2 },
    seg_m: 20, node_step_cells: 3
  };
  /* CFG blocks the rehearsal does NOT model, with the reason each time: exportPlan reports this list so a plan never
     claims the rehearsal covered them. */
  const NOT_MODELLED = {
    terrain: 'rehearsal ground is one uniform surface; no rough patches, no mid-shift route blocks',
    relief: 'rehearsal is flat; no slope, climb energy, stuck risk from grade, or crest-blocked line of sight',
    station: 'rehearsal charges from mains; a finite off-grid station and its solar top-up are not modelled',
    terrain_memory: 'no learning: the rehearsal treats the map as the ground (trainer default is imu)',
    audio: 'no listening episodes: no audio cues, bearing slews, sentinel parking or audio families',
    telemetry: 'no telemetry stream and no LTE/LoRa link model',
    camera_view: 'rehearsal camera sees every way at each stop (mode all); no fov, aimed or round behaviour',
    motion: 'rehearsal turns are free and there is no wait after a turn or a move',
    geofence_m: 'rehearsal rovers drive anywhere on site; no dock-centred box',
    refusal: 'rehearsal robots never refuse a move; no operator restart',
    mic1: 'no kit uses the single microphone; kits use the 4-mic array (mics) or no microphones',
    fa_cost: 'false alerts are counted, not costed: no operator-time cost in the rehearsal score'
  };
  const CFG_MIRRORED = ['cell_m', 'grid', 'idle_w', 'battery_wh', 'charge_w', 'reserve', 'see_m', 'key_m', 'mic_m', 'surfaces', 'sensors.camera', 'sensors.mics', 'sensors.radar', 'sensors.lidar', 'imu_slip_guard', 'confirm_s', 'intruder_rate_per_h', 'intruder_dwell_s', 'stuck_recover_s', 'max_stale_s', 'horizon_s', 'night_from_s', 'ref_fence_m', 'watch_p', 'refresh_s', 'p_det_day', 'p_det_night', 'p_mic', 'weather', 'faults'];
  /* where each value comes from; the trainer reads the same keys (fsp_patrol/env.py CFG) */
  const SOURCES = {
    'surfaces.*.speed': 'R planning 1.0 m/s on asphalt; M 0.22 m/s median on rough test ground; others A',
    'surfaces.*.draw_w and stuck risk': 'R: rough-ground runs, 4 Dec (fsp_patrol/env.py CFG)', battery_wh: 'R: two 6 Ah 3S packs in parallel, 133 Wh (fsp_patrol/env.py CFG; fsp_patrol/specs.py sweep base)', charge_w: 'A', idle_w: 'A', reserve: 'A',
    'sensors.*': 'A (range, line of sight, detection per look, false alarms per hour, extra W)', see_m: 'A', key_m: 'A', mic_m: 'A',
    terrain: 'A, ported as data only (see NOT_MODELLED)', relief: 'A, ported as data only (see NOT_MODELLED)', station: 'A, ported as data only (see NOT_MODELLED)',
    terrain_memory: 'A, ported as data only (see NOT_MODELLED)', audio: 'A, ported as data only (see NOT_MODELLED)', telemetry: 'A, ported as data only (see NOT_MODELLED)',
    camera_view: 'A, ported as data only (see NOT_MODELLED)', motion: 'A, ported as data only (see NOT_MODELLED)', geofence_m: 'A, ported as data only (see NOT_MODELLED)',
    refusal: 'A, ported as data only (see NOT_MODELLED)', fa_cost: 'A, counted not costed (see NOT_MODELLED)',
    horizon_s: 'A, trainer episode length; planner rehearses 2 h by default', night_from_s: 'A, night starts 1.5 h into a trainer episode',
    p_det_day: 'A, same value as sensors.camera.p[0]', p_det_night: 'A, same value as sensors.camera.p[1]', p_mic: 'A, flat per-look hearing chance; sensors.mics.p is the per-sensor day/night pair',
    weather: 'A', faults: 'A', intruder_rate_per_h: 'A, per ref_fence_m of fence', intruder_dwell_s: 'A', stuck_recover_s: 'A', max_stale_s: 'A',
    'types.drone.*': 'A, planner only: the patrol trainer has no aerial model yet', 'presets.*.revisit_s': 'A, planner defaults'
  };
  /* robot types: only kits the patrol trainer models, plus the twin's drone as a planner-only responder */
  const TYPES = {
    rover: { name: 'Ground rover', kit: ['camera', 'lidar', 'mics'], role: 'patrol', speed_k: 1, battery_wh: 133, trainer: true,
      what: 'Patrols the fence and key spots, comes home to charge. Camera, lidar, microphone array, IMU slip guard.' },
    overwatch: { name: 'Overwatch rover', kit: ['camera', 'radar', 'lidar', 'mics'], role: 'overwatch', speed_k: 1, battery_wh: 133, trainer: true,
      what: 'Holds the most important key spot and only leaves to charge. Adds short-range radar.' },
    drone: { name: 'Aerial drone', kit: ['camera'], role: 'responder', speed_ms: 8, flight_s: 1800, recharge_s: 3600, see_m: 40, trainer: false,
      what: 'Waits on a dock and flies a first look at unconfirmed alerts. Sees over buildings. Planner only (assumed).' }
  };
  const PRESETS = {
    protect: { name: 'Protect', what: 'Keep it in view almost all the time: an overwatch rover holds it when there is one.', base_s: 120, step_s: 60 },
    watch: { name: 'Watch', what: 'Look at it often: a rover passes by every few minutes.', base_s: 300, step_s: 300 },
    prevent: { name: 'Prevent', what: 'Keep the fence near it fresh, so an approach is seen early.', base_s: 600, step_s: 450 },
    care: { name: 'Care', what: 'Routine check-ins, like a walk past equipment or a loading bay.', base_s: 900, step_s: 900 }
  };
  /* target revisit time for a key spot: shorter for higher importance (A, planner defaults) */
  const revisitS = (preset, imp) => { const p = PRESETS[preset] || PRESETS.watch; return p.base_s + p.step_s * (5 - clampI(imp)); };
  const clampI = v => Math.max(1, Math.min(5, Math.round(+v || 3)));
  /* scenario families: the same names as fsp_patrol/scenarios.py, scaled to the rehearsal length.
     Durations are fractions of the horizon, so they agree with the trainer when the horizon does: rain and comms loss
     last H/3 (2 h of the trainer's 6 h episode), sensor-fault and weather start times are the same fractions of the
     horizon the trainer draws in hours (t0 in [0.5, 3.5] h of 6 h = [1/12, 7/12] of H). The planner rehearses 2 h by
     default, so the same fractions are shorter in wall-clock rehearsal time; that is a rehearsal length, not a
     different scenario. */
  const FAMILIES = {
    unseen_layout: { title: 'Your layout', what: 'Your site as drawn: a layout the patrol policy has never seen, with intruders arriving at the fence about once an hour per 880 m of fence (assumed).' },
    weather: { title: 'Weather degradation', what: 'Rain for a third of the shift lowers camera and lidar detection; gusty wind raises microphone false alarms.' },
    sensor_fault: { title: 'Sensor fault', what: 'One robot\'s camera goes blind and another\'s battery drains 2.5x faster than expected.' },
    comms_loss: { title: 'Comms loss', what: 'For a third of the shift an alert reaches the other robots only if its message gets through.' },
    distraction: { title: 'Distraction', what: 'A loud cue on the fence farthest from the most important key spot while someone quietly approaches that spot.' },
    low_battery: { title: 'Low-battery handover', what: 'Every robot starts at 30% battery and only one dock works.' }
  };
  const FAMILY_NAMES = Object.keys(FAMILIES);
  /* listening families (fsp_patrol/scenarios.py AUDIO_FAMILIES): the trainer runs these only when the policy listens.
     The planner does NOT run them — it has no listening episodes, audio cues or sentinel parking — so they are listed
     here explicitly as trainer-only instead of being silently missing. familyEvents throws for them. */
  const AUDIO_FAMILIES = {
    behind_wall: { title: 'Behind a wall', what: 'At night someone works on the fence point the cameras see least, behind buildings and internal fences.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    far_hearing: { title: 'Beyond camera range', what: 'Fog for two hours; a loud event (cutting, a bang) on the fence farthest from the docks.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    noisy_night: { title: 'Noisy night', what: 'Rain, gusts, animals and a running generator at night, plus one real intruder.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    mic_fault: { title: 'Microphone fault', what: 'One rover\'s microphones die mid-shift and another\'s bearing is off by 60 degrees.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    multi_source: { title: 'Several sounds at once', what: 'Two intruders on opposite fences at the same moment, and a loud decoy.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' },
    sentinel: { title: 'Listening sentinel', what: 'Rovers start at 35% battery with one far dock; parking still costs 6 W with ears on.', planner: 'not implemented: trainer only (fsp_patrol/scenarios.py AUDIO_FAMILIES)' }
  };
  const AUDIO_NAMES = Object.keys(AUDIO_FAMILIES);
  const LIVE = {
    rain: 'Rain: camera detection x0.6, lidar x0.5, microphones x0.8 for 20 simulated minutes (assumed).',
    wind: 'Gusty wind: microphone false alarms x3 and detection x0.8 for 20 minutes (assumed).',
    camera_blind: 'Sensor fault: the selected robot\'s camera goes blind for the rest of the rehearsal.',
    comms_loss: 'Comms loss: for 20 minutes an alert reaches the other robots only half the time.',
    decoy: 'Distraction cue: a loud sound on the fence farthest from the most important key spot, and a quiet approach to that spot.',
    low_battery: 'Low battery: every robot drops to 30% now; watch them take turns at the docks.'
  };

  /* ---------- small helpers ---------- */
  function rng(seed) {   /* mulberry32 */
    let a = (seed >>> 0) || 1;
    const f = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    f.int = n => Math.floor(f() * n); f.uni = (a0, b0) => a0 + (b0 - a0) * f();
    f.exp = mean => -Math.log(1 - f()) * mean;
    f.poisson = lam => { if (lam <= 0) return 0; if (lam > 30) return Math.max(0, Math.round(lam + Math.sqrt(lam) * Math.sqrt(-2 * Math.log(1 - f())) * Math.cos(6.283185 * f()))); let L = Math.exp(-lam), k = 0, p = 1; do { k++; p *= f(); } while (p > L); return k - 1; };
    return f;
  }
  const hashSeed = (...xs) => xs.reduce((h, x) => { const s = String(x); for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h; }, 2166136261);
  function pointInPoly(x, y, P) {
    let c = false;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [xi, yi] = P[i], [xj, yj] = P[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; }
    return c;
  }
  const polyArea = P => Math.abs(P.reduce((s, [x, y], i) => { const [x2, y2] = P[(i + 1) % P.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
  const polyLen = P => P.reduce((s, p, i) => s + Math.hypot(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1]), 0);
  const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const r3 = x => x == null || !isFinite(x) ? null : Math.round(x * 1000) / 1000;
  function wilson(k, n, z = 1.96) {
    if (!n) return null; const p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
    return [Math.max(0, r3(c - h)), Math.min(1, r3(c + h))];
  }

  /* ---------- site: a plan becomes a grid, a node graph, fence segments, docks and key spots ---------- */
  function rectPoly(W, H, inset = 10) { return [[inset, inset], [W - inset, inset], [W - inset, H - inset], [inset, H - inset]]; }
  function buildSite(plan) {
    const c = CFG, cm = c.cell_m, W = plan.map.width_m, H = plan.map.height_m || W;
    const GX = Math.ceil(W / cm), GY = Math.ceil(H / cm);
    const poly = plan.perimeter && plan.perimeter.length >= 3 ? plan.perimeter : rectPoly(W, H);
    const wall = new Uint8Array(GX * GY); (plan.map.blocked || []).forEach(k => { if (k >= 0 && k < wall.length) wall[k] = 1; });
    const inside = new Uint8Array(GX * GY);
    for (let y = 0; y < GY; y++) for (let x = 0; x < GX; x++) inside[y * GX + x] = pointInPoly((x + .5) * cm, (y + .5) * cm, poly) ? 1 : 0;
    const free = k => inside[k] && !wall[k];
    const cellOf = (x, y) => [Math.min(GX - 1, Math.max(0, Math.floor(x / cm))), Math.min(GY - 1, Math.max(0, Math.floor(y / cm)))];
    /* node spacing: 3 cells (15 m) like the trainer, coarser on big maps so the graph stays under ~900 nodes */
    let step = c.node_step_cells; const area = polyArea(poly) / (cm * cm);
    while (area / (step * step) > 900) step++;
    const nodes = [], idx = new Map();
    for (let y = 1; y < GY; y += step) for (let x = 1; x < GX; x += step) if (free(y * GX + x)) { idx.set(y * GX + x, nodes.length); nodes.push([x, y]); }
    const line = (a, b) => { const n = Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) * 2 + 1, out = []; for (let i = 0; i < n; i++) { const t = n === 1 ? 0 : i / (n - 1); out.push([Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t)]); } return out; };
    const surf = c.surfaces[plan.ground] || c.surfaces.paving;
    let nbr = nodes.map(() => []), edge = new Map();
    nodes.forEach(([x, y], i) => {
      for (let dy = -step; dy <= step; dy += step) for (let dx = -step; dx <= step; dx += step) {
        if (!dx && !dy) continue; const j = idx.get((y + dy) * GX + x + dx); if (j == null) continue;
        if (line([x, y], [x + dx, y + dy]).some(([a, b]) => !free(b * GX + a)) || line([x + dx, y + dy], [x, y]).some(([a, b]) => !free(b * GX + a))) continue;   /* both ways, so the graph stays symmetric */
        const L = Math.hypot(dx, dy) * cm, t = L / surf[0];
        nbr[i].push(j); edge.set(i * 4096 + j, { t, wh: (surf[1] + c.idle_w) * t / 3600, p_stuck: 1 - Math.pow(1 - surf[2], L / 100), m: L });
      }
    });
    /* keep the largest connected part */
    const comp = new Int32Array(nodes.length).fill(-1); let nc = 0, best = -1, bestN = 0;
    for (let s = 0; s < nodes.length; s++) { if (comp[s] >= 0) continue; let n = 0; const st = [s]; comp[s] = nc; while (st.length) { const u = st.pop(); n++; for (const v of nbr[u]) if (comp[v] < 0) { comp[v] = nc; st.push(v); } } if (n > bestN) { bestN = n; best = nc; } nc++; }
    const keep = []; const remap = new Int32Array(nodes.length).fill(-1); nodes.forEach((_, i) => { if (comp[i] === best) { remap[i] = keep.length; keep.push(i); } });
    const N = keep.map(i => nodes[i]), NB = keep.map(i => nbr[i].map(j => remap[j]).filter(j => j >= 0)), E = new Map();
    keep.forEach((i, a) => nbr[i].forEach(j => { if (remap[j] >= 0) E.set(a * 4096 + remap[j], edge.get(i * 4096 + j)); }));
    /* fence segments: points every 20 m along the perimeter (the trainer uses every 4 cells = 20 m) */
    const segs = [];
    poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.round(L / c.seg_m)); for (let k = 0; k < n; k++) segs.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]); });
    const nodeM = N.map(([x, y]) => [(x + .5) * cm, (y + .5) * cm]);
    const losClear = (a, bm) => { const b = cellOf(bm[0], bm[1]); return !line(a, b).some(([x, y]) => (x !== b[0] || y !== b[1]) && wall[y * GX + x]); };
    const vis = (targets, range, los) => N.map((p, i) => targets.map(t => Math.hypot(nodeM[i][0] - t[0], nodeM[i][1] - t[1]) <= range && (!los || losClear(p, t))));
    const keys = (plan.key_spots || []).map((k, i) => ({ id: k.id || 'k' + (i + 1), x: k.x_m, y: k.y_m, preset: PRESETS[k.preset] ? k.preset : 'watch', importance: clampI(k.importance), revisit_s: revisitS(k.preset, k.importance) }));
    const keyPts = keys.map(k => [k.x, k.y]);
    const nearestNode = (x, y) => { let b = 0, bd = Infinity; nodeM.forEach(([a, c2], i) => { const d = (a - x) ** 2 + (c2 - y) ** 2; if (d < bd) { bd = d; b = i; } }); return b; };
    const docks = [...new Set((plan.docks || []).map(d => nearestNode(d.x_m, d.y_m)))];
    const S = {
      W, H, GX, GY, cm, poly, wall, inside, step, nodes: N, nodeM, nbr: NB, edge: E, segs, keys, keyPts, docks, line, nearestNode,
      area_m2: polyArea(poly), perimeter_m: polyLen(poly), ground: plan.ground || 'paving',
      vis_seg: vis(segs, c.see_m, true), vis_key: vis(keyPts, c.key_m, true),
      cover: {}, air_seg: vis(segs, TYPES.drone.see_m, false), air_key: vis(keyPts, TYPES.drone.see_m, false)
    };
    for (const [k, v] of Object.entries(c.sensors)) { S.cover[k] = vis(segs, v.range, v.los); S['coverKey_' + k] = vis(keyPts, v.range, v.los); }
    /* segment weights: a Prevent key spot makes the fence near it count more */
    S.segW = segs.map(([x, y]) => 1 + keys.reduce((w, k) => w + (k.preset === 'prevent' && Math.hypot(k.x - x, k.y - y) < 60 ? k.importance / 2 : 0), 0));
    allPairs(S);
    S.dist_charger = docks.length ? N.map((_, u) => Math.min(...docks.map(d => S.whTo[u * N.length + d]))) : N.map(() => Infinity);
    return S;
  }
  /* all-pairs shortest paths once per site: time cost weighted by stuck risk (like env._path_next), plus Wh */
  function allPairs(S) {
    const n = S.nodes.length; S.n = n; S.cost = new Float64Array(n * n).fill(Infinity); S.whTo = new Float32Array(n * n).fill(Infinity); S.hop = new Int16Array(n * n).fill(-1);
    const heap = []; const push = (d, v) => { heap.push([d, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    for (let t = 0; t < n; t++) {   /* reverse Dijkstra into t: hop[u*n+t] = first step from u towards t */
      const base = t; S.cost[t * n + t] = 0; S.whTo[t * n + t] = 0; S.hop[t * n + t] = t; heap.length = 0; push(0, t);
      while (heap.length) {
        const [d, v] = pop(); if (d > S.cost[v * n + base]) continue;
        for (const u of S.nbr[v]) {
          const e = S.edge.get(u * 4096 + v); if (!e) continue; const w = e.t * (1 + 20 * e.p_stuck), nd = d + w;
          if (nd < S.cost[u * n + base]) { S.cost[u * n + base] = nd; S.whTo[u * n + base] = S.whTo[v * n + base] + e.wh; S.hop[u * n + base] = v; push(nd, u); }
        }
      }
    }
  }
  function pathNext(S, u, goals) {
    let best = -1, bd = Infinity; for (const g of goals) { const d = S.cost[u * S.n + g]; if (d < bd) { bd = d; best = g; } }
    return best < 0 ? u : best === u ? u : S.hop[u * S.n + best];
  }
  const goalsSeg = (S, g) => { const out = []; for (let i = 0; i < S.n; i++) if (S.vis_seg[i][g]) out.push(i); return out; };
  const goalsKey = (S, k) => { const out = []; for (let i = 0; i < S.n; i++) if (S.vis_key[i][k]) out.push(i); return out.length ? out : [S.nearestNode(S.keys[k].x, S.keys[k].y)]; };

  /* ---------- scenario events, the way fsp_patrol/scenarios.make builds them, scaled to the rehearsal ---------- */
  function familyEvents(S, family, seed, horizon, nRobots) {
    if (AUDIO_FAMILIES[family]) throw new Error('audio family ' + family + ' is trainer-only (fsp_patrol/scenarios.py AUDIO_FAMILIES): the planner has no listening episodes');
    const r = rng(hashSeed('fam', family, seed)), H = horizon, t0 = r.uni(1 / 12, 7 / 12) * H, out = { events: [], start_bat: 1, docks: null };
    if (family === 'weather') out.events.push({ kind: 'rain', t0, t1: t0 + H / 3 }, { kind: 'wind', t0: r.uni(0, 4 / 6) * H, t1: r.uni(4 / 6, 1) * H });
    else if (family === 'sensor_fault') out.events.push({ kind: 'camera_blind', t0, rover: 0 }, { kind: 'battery_drain', t0: r.uni(.2 / 6, 2 / 6) * H, rover: Math.min(1, nRobots - 1) });
    else if (family === 'comms_loss') out.events.push({ kind: 'comms_loss', t0, t1: t0 + H / 3, packet_loss: r.uni(.3, 1) });
    else if (family === 'distraction') out.events.push(...distraction(S, t0, r.uni(30, 240)));
    else if (family === 'low_battery') { out.start_bat = .30; out.docks = S.docks.slice(0, 1); }
    return out;
  }
  function distraction(S, t0, lag) {
    const ki = topKey(S); if (ki < 0) return [{ kind: 'decoy', t0, seg: 0 }];
    const k = S.keys[ki]; let seg = 0, bd = -1; S.segs.forEach(([x, y], g) => { const d = Math.hypot(x - k.x, y - k.y); if (d > bd) { bd = d; seg = g; } });
    return [{ kind: 'decoy', t0, seg }, { kind: 'key_intruder', t0: t0 + lag, key: ki }];
  }
  const topKey = S => S.keys.reduce((b, k, i) => b < 0 || k.importance > S.keys[b].importance || (k.importance === S.keys[b].importance && k.preset === 'protect') ? i : b, -1);

  /* ---------- the rehearsal: event-driven like env.Patrol, with mixed robot types ---------- */
  class Patrol {
    constructor(S, fleet, o = {}) {
      this.S = S; this.c = CFG; this.seed = o.seed || 0; this.horizon = o.horizon || 7200; this.recent_s = o.recent_s || 900;
      /* night is time-based like env.Patrol (night = t >= night_from_s, 5400 s), not a per-episode flag: an episode
         that runs past night_from_s spends its tail at night, with the night detection chances. o.night is a
         planner-only override for a caller that wants a whole episode forced day or night. */
      this.night_from_s = o.night_from_s != null ? o.night_from_s : CFG.night_from_s;
      this.nightOverride = o.night != null ? !!o.night : null;
      this.events = (o.events || []).map(e => ({ ...e })); this.r = rng(hashSeed('main', this.seed)); this.ri = rng(hashSeed('intr', this.seed)); this.re = rng(hashSeed('ev', this.seed));
      this.docks = o.docks || S.docks; if (!this.docks.length) this.docks = [S.nearestNode(S.W / 2, S.H / 2)];
      this.t = 0; this.robots = []; this.onDecide = o.onDecide || null; this.routes = o.routes || {};
      let ord = 0;
      for (const f of fleet) for (let k = 0; k < (f.count || 0); k++) {
        const T = TYPES[f.type]; if (!T) continue; const cap = T.role === 'responder' ? T.flight_s : T.battery_wh;
        const home = this.docks[ord % this.docks.length];
        this.robots.push({ id: (f.type === 'drone' ? 'UAV-' : f.type === 'overwatch' ? 'OVW-' : 'UGV-') + (this.robots.filter(x => x.type === f.type).length + 1), type: f.type, T, kit: T.kit, pos: home, prev: home, home,
          bat: cap * (o.start_bat == null ? 1 : o.start_bat), cap, free_at: 0, dep_at: 0, stuck_until: 0, stranded: false, ret: false, tgt: null, task: null, wp: 0, aloft: false, i: ord++ });
      }
      this.n = this.robots.length; this.last_seen = new Float64Array(S.segs.length); this.key_seen = new Float64Array(S.keys.length);
      this.key_over = new Float64Array(S.keys.length); this.key_gap_max = new Float64Array(S.keys.length);
      /* intruders arrive at intruder_rate_per_h per ref_fence_m (880 m) of fence, like env.Patrol.rate_h: a bigger
         site sees more intruders, a smaller one fewer, instead of a flat 1/h everywhere. */
      this.fence_m = S.perimeter_m; this.rate_h = this.c.intruder_rate_per_h * S.perimeter_m / this.c.ref_fence_m;
      this.intr = []; this._next = this.ri.exp(3600 / this.rate_h); this._spawned = new Set();
      this.st = { intruders: 0, detected: 0, ttd: [], stuck: 0, stranded: 0, stale_area: 0, recent_area: 0, wh: 0, m: 0, false_alerts: 0, false_confirmed: 0, confirmed: 0,
        by_sensor: {}, key_intruders: 0, key_caught: 0, decoys: 0, decoys_cleared: 0, drone_flights: 0, uncertain: 0 };
      this.log = []; this.override = {};
      this.robots.forEach((_, i) => this._observe(i));
    }
    isNight(t = this.t) { return this.nightOverride != null ? this.nightOverride : t >= this.night_from_s; }
    on(kind, rover, t = this.t) { return this.events.find(e => e.kind === kind && e.t0 <= t && t < (e.t1 == null ? Infinity : e.t1) && (e.rover == null || rover == null || e.rover === rover)) || null; }
    addEvent(e) { this.events.push(e); }
    _p(k, i) {
      const R = this.robots[i]; let p = this.c.sensors[k].p[this.isNight() ? 1 : 0];
      if (k === 'camera' && this.on('camera_blind', i)) return 0;
      if (this.on('rain')) p *= this.c.weather.rain[k] == null ? 1 : this.c.weather.rain[k];
      if (k === 'mics' && this.on('wind')) p *= this.c.weather.wind.mics;
      if (R.type === 'drone' && k === 'camera' && this.on('rain')) p *= .8;   /* A: a drone flies less steadily in rain */
      return p;
    }
    _fa(i) {
      const R = this.robots[i]; if (R.type === 'drone' && !R.aloft) return 0; let tot = 0;
      for (const k of R.kit) { let f = this.c.sensors[k].fa_h; if (k === 'camera' && this.on('camera_blind', i)) f = 0; if (k === 'mics' && this.on('wind')) f *= this.c.weather.wind.mics_fa; tot += f; }
      return tot;
    }
    sensorW(R) { return R.kit.reduce((s, k) => s + this.c.sensors[k].w, 0); }
    cues(i) { return this.intr.filter(it => it.found && !it.confirmed && (i == null || it.shared !== false || it.by === i)).map(it => it.seg); }
    done() { return this.t >= this.horizon || this.robots.every(R => R.stranded); }
    /* one decision: the robot that is free first decides where to go next */
    tick() {
      let bi = -1, bt = Infinity; this.robots.forEach((R, i) => { if (R.stranded) return; const t = Math.max(R.free_at, R.stuck_until); if (t < bt) { bt = t; bi = i; } });
      if (bi < 0) { this._advance(this.horizon); return false; }
      this._advance(Math.min(bt, this.horizon)); if (this.done()) return false;
      this.decide(bi); return true;
    }
    run() { while (!this.done() && this.tick()) { /* step */ } return this.summary(); }
    runUntil(t) { while (!this.done() && this.t < t) { const R = this.robots.filter(x => !x.stranded); if (!R.length) break; const nt = Math.min(...R.map(x => Math.max(x.free_at, x.stuck_until))); if (nt > t) { this._advance(t); break; } if (!this.tick()) break; } }
    decide(i) {
      const R = this.robots[i], S = this.S; const pick = this.policy(i); let v = pick.v;
      if (this.onDecide) { const o = this.onDecide(this, i, pick); if (o != null) v = o; }
      this.move(i, v, pick.why);
    }
    move(i, v, why) {
      const R = this.robots[i], S = this.S, c = this.c, u = R.pos; let dt;
      const drain = this.on('battery_drain', i) ? c.faults.battery_drain_factor : 1; R.prev = u; R.dep_at = this.t; R.why = why || '';
      if (R.type === 'drone') {
        if (v === u) {   /* on the dock: recharge; aloft: hover and look */
          dt = 30;
          if (!R.aloft && this.docks.includes(u)) R.bat = Math.min(R.cap, R.bat + R.cap / R.T.recharge_s * dt); else { R.bat -= dt * drain; }
          if (this.docks.includes(u) && R.ret) R.aloft = false;
        } else {
          const d = Math.hypot(S.nodeM[v][0] - S.nodeM[u][0], S.nodeM[v][1] - S.nodeM[u][1]); dt = Math.max(5, d / R.T.speed_ms); R.bat -= dt * drain; R.pos = v; R.aloft = true; this.st.m += d;
          this.st.wh += dt / R.T.flight_s * 0;   /* drone energy is counted as flight time, not rover Wh */
          if (this.docks.includes(v) && R.ret) R.aloft = false;
        }
        R.free_at = this.t + dt;
        if (R.bat <= 0) { R.stranded = true; this.st.stranded++; }
        return;
      }
      if (v === u) {
        dt = 60;
        if (this.docks.includes(u)) R.bat = Math.min(R.cap, R.bat + c.charge_w * dt / 3600);
        else { const use = (c.idle_w + this.sensorW(R)) * dt / 3600 * drain; R.bat -= use; this.st.wh += use; }
      } else {
        const e = S.edge.get(u * 4096 + v); if (!e) { R.free_at = this.t + 60; return; }
        dt = e.t; const use = (e.wh + this.sensorW(R) * dt / 3600) * drain; R.bat -= use; this.st.wh += use; this.st.m += e.m;
        if (this.r() < e.p_stuck * c.imu_slip_guard) { R.stuck_until = this.t + dt + c.stuck_recover_s; this.st.stuck++; this._log('stuck', i); }
        R.pos = v;
      }
      R.free_at = this.t + dt;
      if (R.bat <= 0) { R.stranded = true; this.st.stranded++; this._log('stranded', i); }
    }
    /* the planner's policy: env.policy_target (stalest fence, cue response, reserve return) plus key spots by preset */
    policy(i) {
      const R = this.robots[i], S = this.S, c = this.c, u = R.pos, n = S.n;
      const ov = this.override[R.id]; if (ov) { if (ov.goal === u || ov.goal == null) { if (ov.once) delete this.override[R.id]; else return { v: u, why: 'operator: hold' }; } else return { v: pathNext(S, u, [ov.goal]), why: 'operator' }; }
      if (R.type === 'drone') return this.dronePolicy(i);
      const bat = R.bat / R.cap, atDock = this.docks.includes(u);
      if (atDock && (R.ret || bat < c.reserve + .15) && bat < .95) { R.ret = true; return { v: u, why: 'charging' }; }
      if (bat >= .95) R.ret = false;
      const back = Math.min(...this.docks.map(d => S.whTo[u * n + d]));
      if ((R.bat - back) / R.cap < c.reserve + .05 || R.ret) {
        /* handover: an overwatch on a Protect spot waits for relief unless the battery is close to the reserve */
        R.ret = true; return { v: pathNext(S, u, this.docks), why: 'going to charge' };
      }
      if (R.type === 'overwatch') {
        const ki = this.overwatchKey(i);
        if (ki >= 0) { const g = goalsKey(S, ki); if (g.includes(u)) return { v: u, why: 'holding key spot ' + S.keys[ki].id }; return { v: pathNext(S, u, g), why: 'to key spot ' + S.keys[ki].id }; }
      }
      const route = this.routes[R.id];
      if (route && route.length) {   /* an approved route: follow its waypoints in order */
        if (u === route[R.wp % route.length]) R.wp++;
        return { v: pathNext(S, u, [route[R.wp % route.length]]), why: 'approved route' };
      }
      const cues = this.cues(i), taken = new Set(this.robots.filter((x, k) => k !== i && x.tgt).map(x => x.tgt));
      if (cues.length && !cues.some(g => taken.has('s' + g)) && !this.robots.some(x => x.type === 'drone' && !x.stranded && x.tgt && x.tgt.startsWith('s') && cues.includes(+x.tgt.slice(1)))) {
        const seg = cues.reduce((b, g) => Math.hypot(S.segs[g][0] - S.nodeM[u][0], S.segs[g][1] - S.nodeM[u][1]) < Math.hypot(S.segs[b][0] - S.nodeM[u][0], S.segs[b][1] - S.nodeM[u][1]) ? g : b);
        const goals = []; for (let k = 0; k < n; k++) if (S.cover.camera[k][seg]) goals.push(k);
        if (goals.length) { R.tgt = 's' + seg; const nx = pathNext(S, u, goals); if (nx !== u) return { v: nx, why: 'checking an alert' }; }
      }
      /* targets: fence segments by staleness x weight, key spots by overdue share x importance */
      if (R.tgt && ((R.tgt[0] === 's' && S.vis_seg[u][+R.tgt.slice(1)]) || (R.tgt[0] === 'k' && S.vis_key[u][+R.tgt.slice(1)]) || [...taken].includes(R.tgt))) R.tgt = null;
      if (!R.tgt) {
        let best = null, bs = -Infinity;
        /* spread out like env.Patrol.obs (fence near another robot or its target counts a fifth) and prefer nearer fence (planner addition) */
        const busy = []; this.robots.forEach((x, k) => { if (k === i || x.stranded) return; busy.push(S.nodeM[x.pos]); if (x.tgt) busy.push(x.tgt[0] === 's' ? S.segs[+x.tgt.slice(1)] : [S.keys[+x.tgt.slice(1)].x, S.keys[+x.tgt.slice(1)].y]); });
        S.segs.forEach((p, g) => { if (taken.has('s' + g)) return; let sc = (this.t - this.last_seen[g]) / c.max_stale_s * S.segW[g]; if (busy.some(q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 90)) sc *= .2; sc /= 1 + Math.hypot(p[0] - S.nodeM[u][0], p[1] - S.nodeM[u][1]) / 150; if (sc > bs) { bs = sc; best = 's' + g; } });
        S.keys.forEach((k, j) => { if (taken.has('k' + j)) return; const sc = (this.t - this.key_seen[j]) / k.revisit_s * (1 + k.importance / 2); if (sc > bs) { bs = sc; best = 'k' + j; } });
        R.tgt = best;
      }
      if (!R.tgt) return { v: u, why: 'watching' };
      const goals = R.tgt[0] === 's' ? goalsSeg(S, +R.tgt.slice(1)) : goalsKey(S, +R.tgt.slice(1));
      const nx = pathNext(S, u, goals.length ? goals : [u]); if (nx === u) { R.tgt = null; return { v: u, why: 'watching' }; }
      return { v: nx, why: R.tgt[0] === 's' ? 'stalest fence' : 'key spot ' + S.keys[+R.tgt.slice(1)].id };
    }
    overwatchKey(i) {   /* overwatch robots take Protect (then Watch) spots by importance, one each */
      const S = this.S, ow = this.robots.filter(x => x.type === 'overwatch' && !x.stranded), rank = ow.indexOf(this.robots[i]);
      const order = S.keys.map((k, j) => j).filter(j => S.keys[j].preset === 'protect' || S.keys[j].preset === 'watch').sort((a, b) => (S.keys[b].preset === 'protect') - (S.keys[a].preset === 'protect') || S.keys[b].importance - S.keys[a].importance);
      return rank >= 0 && rank < order.length ? order[rank] : -1;
    }
    dronePolicy(i) {
      const R = this.robots[i], S = this.S, u = R.pos;
      const home = this.docks.reduce((b, d) => S.nodeM[d] && Math.hypot(S.nodeM[d][0] - S.nodeM[u][0], S.nodeM[d][1] - S.nodeM[u][1]) < Math.hypot(S.nodeM[b][0] - S.nodeM[u][0], S.nodeM[b][1] - S.nodeM[u][1]) ? d : b, this.docks[0]);
      const back = Math.hypot(S.nodeM[home][0] - S.nodeM[u][0], S.nodeM[home][1] - S.nodeM[u][1]) / R.T.speed_ms;
      if (R.aloft && (R.bat - back) / R.cap < .3) { R.ret = true; R.tgt = null; return { v: home, why: 'returning to dock' }; }
      if (!R.aloft && R.bat / R.cap < .9) { R.ret = false; return { v: u, why: 'recharging' }; }
      const cues = this.cues(i);
      if (cues.length && (R.aloft || R.bat / R.cap >= .9)) {
        const seg = R.tgt && R.tgt[0] === 's' && cues.includes(+R.tgt.slice(1)) ? +R.tgt.slice(1) : cues[0];
        if (!R.tgt) this.st.drone_flights++;
        R.tgt = 's' + seg; let goal = u, bd = Infinity;
        for (let k = 0; k < S.n; k++) if (S.air_seg[k][seg]) { const d = Math.hypot(S.nodeM[k][0] - S.nodeM[u][0], S.nodeM[k][1] - S.nodeM[u][1]); if (d < bd) { bd = d; goal = k; } }
        return { v: goal, why: 'first look at an alert' };
      }
      R.tgt = null;
      if (R.aloft) { R.ret = true; return { v: home, why: 'returning to dock' }; }
      return { v: u, why: 'on the dock' };
    }
    _seesSeg(R, v, g, k) { return R.type === 'drone' ? R.aloft && this.S.air_seg[v][g] : k === 'camera' ? this.S.cover.camera[v][g] : this.S.cover[k][v][g]; }
    _seesKey(R, v, j, k) { return R.type === 'drone' ? R.aloft && this.S.air_key[v][j] : this.S['coverKey_' + k][v][j]; }
    _observe(i) {
      const R = this.robots[i], S = this.S, c = this.c, v = R.pos;
      if (R.type === 'drone' && !R.aloft) return;
      const keyEyes = R.type === 'drone' ? S.air_key[v] : S.vis_key[v];
      /* coverage refresh is gradual like env._observe, not binary: each working sensor shrinks the time since a
         fence point was last watched in proportion to its P(detect) here and now (combined miss chance), so a look
         in rain or at night refreshes less than a look in clear daylight, and a blind camera refreshes nothing.
         A point counts as watched in the gap log once its combined chance passes watch_p (0.4). */
      const miss = new Float64Array(S.segs.length).fill(1);
      for (const k of R.kit) {
        const p = this._p(k, i); if (!p) continue;
        const cov = R.type === 'drone' ? S.air_seg[v] : S.cover[k][v]; if (!cov) continue;
        for (let g = 0; g < S.segs.length; g++) if (cov[g]) miss[g] *= 1 - p;
      }
      for (let g = 0; g < S.segs.length; g++) if (miss[g] < 1) this.last_seen[g] = this.t - (this.t - this.last_seen[g]) * miss[g];
      const pc = R.kit.includes('camera') ? this._p('camera', i) : 0;
      if (pc > 0) keyEyes.forEach((b, j) => { if (b) this.key_seen[j] = this.t - (this.t - this.key_seen[j]) * (1 - pc); });
      for (const it of this.intr) {
        if (it.confirmed) continue;
        if (it.decoy) { if (R.kit.includes('camera') && this._seesSeg(R, v, it.seg, 'camera') && !this.on('camera_blind', i)) { it.confirmed = true; this.st.decoys_cleared++; this._log('decoy_cleared', i, { seg: it.seg }); } continue; }
        for (const k of R.kit) {
          let sees, pk;
          if (it.key != null) { sees = this._seesKey(R, v, it.key, k); pk = this._p(k, i) * (k === 'mics' ? c.faults.quiet_mics_factor : 1); }
          else { sees = this._seesSeg(R, v, it.seg, k); pk = this._p(k, i); }
          if (sees && this.r() < pk) (it.hits = it.hits || {})[k] = this.t;
        }
        const hits = it.hits || {};
        if (Object.keys(hits).length && !it.found) {
          it.found = true; it.by = i; this.st.detected++; if (it.key != null) this.st.key_caught++;
          const first = Object.keys(hits).reduce((a, b) => hits[a] <= hits[b] ? a : b); this.st.by_sensor[first] = (this.st.by_sensor[first] || 0) + 1;
          this.st.ttd.push(this.t - it.t0);
          const cl = this.on('comms_loss'); if (cl) it.shared = this.re() >= (cl.packet_loss == null ? 1 : cl.packet_loss);
          if (!hits.camera) { this.st.uncertain++; this._log('uncertain', i, { seg: it.seg, by: Object.keys(hits), real: true }); }
        }
        const recent = Object.values(hits).filter(t => this.t - t <= c.confirm_s).length;
        if (Object.keys(hits).length && (recent >= 2 || hits.camera)) { it.confirmed = true; this.st.confirmed++; this._log('confirmed', i, { seg: it.seg }); }
      }
    }
    _log(kind, i, extra) { this.log.push({ t: Math.round(this.t), kind, robot: i == null ? null : this.robots[i].id, ...(extra || {}) }); if (this.log.length > 400) this.log.shift(); }
    _advance(tn) {
      const c = this.c, S = this.S, dt = Math.max(0, tn - this.t);
      if (dt) {
        let stale = 0, recent = 0, wsum = 0; for (let g = 0; g < S.segs.length; g++) { const a = this.t - this.last_seen[g]; if (a > c.max_stale_s) stale++; if (a <= this.recent_s) recent += S.segW[g]; wsum += S.segW[g]; }
        this.st.stale_area += stale / Math.max(1, S.segs.length) * dt; this.st.recent_area += recent / Math.max(1e-9, wsum) * dt;
        S.keys.forEach((k, j) => { const gap = tn - this.key_seen[j]; this.key_gap_max[j] = Math.max(this.key_gap_max[j], gap); if (gap > k.revisit_s) this.key_over[j] += Math.min(dt, gap - k.revisit_s); });
      }
      for (const e of this.events) {
        if ((e.kind === 'decoy' || e.kind === 'key_intruder') && e.t0 <= tn && !this._spawned.has(e)) {
          this._spawned.add(e);
          if (e.kind === 'decoy') { this.intr.push({ t0: e.t0, seg: e.seg, found: true, decoy: true, hits: { mics: e.t0 } }); this.st.decoys++; this._log('uncertain', null, { seg: e.seg, by: ['mics'], real: false, decoy: true }); }
          else { const k = S.keys[e.key]; if (!k) continue; let seg = 0, bd = Infinity; S.segs.forEach(([x, y], g) => { const d = Math.hypot(x - k.x, y - k.y); if (d < bd) { bd = d; seg = g; } }); this.intr.push({ t0: e.t0, seg, key: e.key, found: false }); this.st.intruders++; this.st.key_intruders++; }
        }
      }
      this.robots.forEach((R, i) => {
        if (R.stranded || !dt) return; const nfa = this.r.poisson(this._fa(i) * dt / 3600); this.st.false_alerts += nfa;
        if (nfa) { this.st.false_confirmed += this.r.poisson(nfa * .02); const w = R.kit.map(k => this.c.sensors[k].fa_h), tw = w.reduce((a, b) => a + b, 0); for (let q = 0; q < Math.min(nfa, 3); q++) { let x = this.r() * tw, k = 0; while (k < w.length - 1 && x > w[k]) { x -= w[k]; k++; } this._log('false_alert', i, { seg: this.r.int(S.segs.length), by: [R.kit[k]] }); } }
      });
      while (this._next <= tn) { this.intr.push({ t0: this._next, seg: this.ri.int(S.segs.length), found: false }); this.st.intruders++; this._next += this.ri.exp(3600 / this.rate_h); }
      this.intr = this.intr.filter(x => tn - x.t0 < c.intruder_dwell_s || (x.found && !x.confirmed && tn - x.t0 < 2 * c.intruder_dwell_s));
      this.t = tn;
      this.robots.forEach((R, i) => { if (!R.stranded && R.free_at <= this.t && R.stuck_until <= this.t) this._observe(i); });
    }
    summary() {
      const st = this.st, T = Math.max(this.t, 1), h = T / 3600, S = this.S;
      return {
        hours: r3(h), intruders: st.intruders, detected: st.detected, detect_rate: st.intruders ? r3(st.detected / st.intruders) : null,
        ttd_s: st.ttd.map(Math.round), ttd_median_s: st.ttd.length ? Math.round(median(st.ttd)) : null,
        perimeter_recent_share: r3(st.recent_area / T), stale_share: r3(st.stale_area / T),
        key_gap_max_s: Array.from(this.key_gap_max).map(Math.round), key_over_share: S.keys.length ? r3(Array.from(this.key_over).reduce((a, b) => a + b, 0) / S.keys.length / T) : 0,
        key_caught: st.key_caught, key_intruders: st.key_intruders, decoys: st.decoys, decoys_cleared: st.decoys_cleared,
        wh: r3(st.wh), wh_per_h: r3(st.wh / h), false_alerts_per_h: r3(st.false_alerts / h), false_confirmed: st.false_confirmed,
        stuck: st.stuck, stranded: st.stranded, km: r3(st.m / 1000), drone_flights: st.drone_flights, uncertain: st.uncertain, first_by_sensor: { ...st.by_sensor }
      };
    }
  }

  /* ---------- rehearse: every family, a few seeds, day and night ----------
     Default horizon 7200 s (2 h) is a planner rehearsal length, not the trainer's horizon_s (21600 s, 6 h):
     scenario durations are fractions of the horizon (see familyEvents), so the same fractions apply at either
     length. Night is time-based (t >= night_from_s) inside each episode, so a 2 h rehearsal stays in daylight
     unless the caller passes a longer horizon; pass night_from_s explicitly to rehearse a night episode. */
  function rehearse(S, fleet, o = {}) {
    const fams = o.families || FAMILY_NAMES, seeds = o.seeds || 4, horizon = o.horizon || 7200, out = {};
    for (const f of fams) if (!FAMILIES[f]) throw new Error('unknown scenario family ' + f + (AUDIO_FAMILIES[f] ? ' (audio family: trainer-only, see AUDIO_FAMILIES)' : ''));
    const nR = fleet.reduce((a, f) => a + (f.count || 0), 0);
    for (const f of fams) {
      const E = [];
      for (let s = 0; s < seeds; s++) {
        const seed = hashSeed('rehearse', f, s, o.base || 0), ev = familyEvents(S, f, seed, horizon, nR);
        const P = new Patrol(S, fleet, { seed, horizon, night_from_s: o.night_from_s, events: ev.events, start_bat: ev.start_bat, docks: ev.docks || undefined, recent_s: o.recent_s, routes: o.routes });
        E.push(P.run());
      }
      out[f] = familyScore(f, E);
    }
    return { families: out, overall: overall(out, S, fleet) };
  }
  function familyScore(f, E) {
    const k = E.reduce((a, e) => a + e.detected, 0), n = E.reduce((a, e) => a + e.intruders, 0), mean = key => r3(E.reduce((a, e) => a + (e[key] || 0), 0) / E.length);
    const o = { episodes: E.length, detect_rate: n ? r3(k / n) : null, detect_ci95: wilson(k, n), intruders: n, ttd_median_s: median(E.flatMap(e => e.ttd_s)),
      perimeter_recent_share: mean('perimeter_recent_share'), key_over_share: mean('key_over_share'), key_gap_max_s: Math.max(0, ...E.flatMap(e => e.key_gap_max_s)),
      wh_per_h: mean('wh_per_h'), false_alerts_per_h: mean('false_alerts_per_h'), stranded: E.reduce((a, e) => a + e.stranded, 0), stuck: E.reduce((a, e) => a + e.stuck, 0) };
    if (f === 'distraction') { const kk = E.reduce((a, e) => a + e.key_caught, 0), nn = E.reduce((a, e) => a + e.key_intruders, 0); o.key_caught_share = nn ? r3(kk / nn) : null; o.key_caught_ci95 = wilson(kk, nn); }
    return o;
  }
  function overall(fam, S, fleet) {
    const F = Object.values(fam), avg = key => r3(F.reduce((a, x) => a + (x[key] || 0), 0) / F.length);
    const k = F.reduce((a, x) => a + (x.detect_rate == null ? 0 : x.detect_rate * x.intruders), 0), n = F.reduce((a, x) => a + x.intruders, 0);
    const robots = fleet.reduce((a, f) => a + (f.count || 0), 0), whh = avg('wh_per_h');
    return { robots, detect_rate: n ? r3(k / n) : null, detect_ci95: wilson(Math.round(k), n), perimeter_recent_share: avg('perimeter_recent_share'), key_over_share: avg('key_over_share'),
      wh_per_h: whh, wh_per_km2_h: S.area_m2 ? r3(whh / (S.area_m2 / 1e6)) : null, false_alerts_per_h: avg('false_alerts_per_h'), stranded: F.reduce((a, x) => a + x.stranded, 0) };
  }

  /* ---------- recommend: docks, fleet mix and count, patrol loops ---------- */
  function placeDocks(S, k) {   /* greedy k-centre on travel cost, starting next to the most important key spot */
    const n = S.n; if (!n) return [];
    const ki = topKey(S); let first = ki >= 0 ? S.nearestNode(S.keys[ki].x, S.keys[ki].y) : S.nearestNode(S.W / 2, S.H / 2);
    const out = [first];
    while (out.length < k) { let b = -1, bd = -1; for (let u = 0; u < n; u++) { const d = Math.min(...out.map(o => S.cost[u * n + o])); if (isFinite(d) && d > bd) { bd = d; b = u; } } if (b < 0) break; out.push(b); }
    return out;
  }
  function score(o) {   /* what "good" means here: fence and key spots fresh, intruders found, no stranding, fewer robots (planner weights, A) */
    return (o.perimeter_recent_share || 0) * 1 + (1 - (o.key_over_share || 0)) * .8 + (o.detect_rate || 0) * .6 - o.stranded * .5 - o.robots * .06;
  }
  const TARGETS = { perimeter_recent_share: .75, key_over_share: .1, detect_rate: .6 };   /* planner targets (A), shown as targets, not claims */
  const meets = o => (o.perimeter_recent_share || 0) >= TARGETS.perimeter_recent_share && (o.key_over_share || 0) <= TARGETS.key_over_share && (o.detect_rate == null || o.detect_rate >= TARGETS.detect_rate) && !o.stranded;
  function candidates(S, maxRobots = 6) {
    const prot = S.keys.filter(k => k.preset === 'protect').length, out = [];
    for (let g = 1; g <= 5; g++) for (let w = 0; w <= Math.min(2, prot); w++) for (let d = 0; d <= 1; d++) if (g + w + d <= maxRobots) out.push([{ type: 'rover', count: g }, { type: 'overwatch', count: w }, { type: 'drone', count: d }].filter(x => x.count));
    return out;
  }
  const fleetLabel = F => F.map(f => f.count + ' ' + (f.type === 'rover' ? 'rover' : f.type === 'overwatch' ? 'overwatch' : 'drone') + (f.count > 1 ? 's' : '')).join(' + ');
  function recommend(plan, o = {}) {
    const t0 = Date.now(), horizon = o.horizon || 7200;
    let S = buildSite(plan); const userDocks = S.docks.length > 0;
    const evalFleet = (F, seeds, fams, docks) => { const S2 = docks ? withDocks(S, docks) : S; return rehearse(S2, F, { horizon, seeds, families: fams, recent_s: o.recent_s }); };
    const docksFor = F => { if (userDocks) return null; const n = F.reduce((a, f) => a + (f.type === 'drone' ? 0 : f.count), 0); return placeDocks(S, Math.max(1, Math.min(3, Math.ceil(n / 2)))); };
    /* 1) screen every candidate quickly on the plain layout and one weather seed */
    const screened = candidates(S, o.max_robots || 6).map(F => { const r = evalFleet(F, o.screen_seeds || 4, ['unseen_layout', 'weather'], docksFor(F)); return { fleet: F, label: fleetLabel(F), overall: r.overall, score: score(r.overall), meets: meets(r.overall) }; });
    screened.sort((a, b) => a.overall.robots - b.overall.robots || b.score - a.score);
    let pick = screened.find(x => x.meets) || [...screened].sort((a, b) => b.score - a.score)[0];
    /* 2) alternatives: the best smaller fleet and the best larger one */
    const smaller = screened.filter(x => x.overall.robots < pick.overall.robots).sort((a, b) => b.score - a.score)[0];
    const larger = screened.filter(x => x.overall.robots > pick.overall.robots).sort((a, b) => b.score - a.score)[0];
    const opts = [smaller && { ...smaller, tag: 'leaner' }, { ...pick, tag: 'recommended' }, larger && { ...larger, tag: 'more cover' }].filter(Boolean);
    /* 3) rehearse those across every family */
    for (const x of opts) { const d = docksFor(x.fleet); x.docks = d || S.docks; const r = evalFleet(x.fleet, o.seeds || 4, FAMILY_NAMES, d); x.families = r.families; x.overall = r.overall; x.score = score(r.overall); x.meets = meets(r.overall); }
    /* the full rehearsal can overturn the screen: recommend the smallest option that meets the targets, else the best score */
    const byN = opts.slice().sort((a, b) => a.overall.robots - b.overall.robots), best = byN.find(x => x.meets) || byN.slice().sort((a, b) => b.score - a.score)[0];
    const bi = byN.indexOf(best); byN.forEach((x, i) => { x.tag = i === bi ? 'recommended' : i < bi ? (i === bi - 1 ? 'leaner' : 'leanest') : (i === bi + 1 ? 'more cover' : 'most cover'); });
    opts.sort((a, b) => a.overall.robots - b.overall.robots);
    const rec = best;
    const S2 = userDocks ? S : withDocks(S, rec.docks);
    return { site: S2, options: opts, screened: screened.map(x => ({ label: x.label, fleet: x.fleet, overall: x.overall, meets: x.meets })), recommended: rec, routes: routes(S2, rec.fleet),
      horizon_s: horizon, ms: Date.now() - t0, docks_placed: !userDocks };
  }
  function withDocks(S, docks) { const S2 = Object.assign(Object.create(Object.getPrototypeOf(S)), S); S2.docks = docks.slice(); S2.dist_charger = S.nodes.map((_, u) => Math.min(...docks.map(d => S.whTo[u * S.n + d]))); return S2; }
  /* patrol loops: split the fence into contiguous sectors, one per patrolling rover, and visit its key spots on the way */
  function routes(S, fleet) {
    const rovers = fleet.reduce((a, f) => a + (f.type === 'rover' ? f.count : 0), 0); if (!rovers) return {};
    const per = Math.ceil(S.segs.length / rovers), out = {};
    for (let r = 0; r < rovers; r++) {
      const segs = []; for (let g = r * per; g < Math.min(S.segs.length, (r + 1) * per); g += 2) segs.push(g);
      const wps = []; segs.forEach(g => { const goals = goalsSeg(S, g); if (!goals.length) return; const c = S.segs[g]; let b = goals[0], bd = Infinity; goals.forEach(k => { const d = Math.hypot(S.nodeM[k][0] - c[0], S.nodeM[k][1] - c[1]); if (d < bd) { bd = d; b = k; } }); if (wps[wps.length - 1] !== b) wps.push(b); });
      S.keys.forEach((k, j) => { const seg = S.segs.reduce((b, p, g) => Math.hypot(p[0] - k.x, p[1] - k.y) < Math.hypot(S.segs[b][0] - k.x, S.segs[b][1] - k.y) ? g : b, 0); if (Math.floor(seg / per) === r && k.preset !== 'protect') { const g = goalsKey(S, j); wps.splice(Math.min(wps.length, Math.floor(wps.length / 2)), 0, g[0]); } });
      out['UGV-' + (r + 1)] = wps;
    }
    return out;
  }

  /* a loop of waypoints expanded into the graph path a rover would drive */
  function routePath(S, wps) {
    const out = []; if (!wps || !wps.length) return out;
    for (let i = 0; i < wps.length; i++) { let u = wps[i]; const g = wps[(i + 1) % wps.length]; out.push(u); for (let k = 0; k < 400 && u !== g; k++) { const v = S.hop[u * S.n + g]; if (v < 0 || v === u) break; u = v; if (u !== g) out.push(u); } }
    return out;
  }

  /* ---------- export: a versioned plan the patrol trainer can load (fsp_patrol/plan_site.py) ---------- */
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    if (typeof v === 'number') return isFinite(v) ? JSON.stringify(v) : 'null';   /* export rounds every float first, so Python's json.dumps agrees */
    return JSON.stringify(v);
  }
  function exportPlan(plan, rec, meta = {}) {
    const S = rec ? rec.site : buildSite(plan);
    const fleet = (rec ? rec.recommended.fleet : plan.fleet || []).map(f => ({ type: f.type, count: f.count, kit: TYPES[f.type].kit.slice(), trainer: TYPES[f.type].trainer ? 'supported' : 'planner only' }));
    const docks = S.docks.map(d => ({ x_m: Math.round(S.nodeM[d][0] * 10) / 10, y_m: Math.round(S.nodeM[d][1] * 10) / 10 }));
    const body = {
      schema: 'fsp.plan/v1', label: 'SIM', created: meta.created || null, base_map: plan.map.base || 'grid',
      map: { width_m: plan.map.width_m, height_m: plan.map.height_m || plan.map.width_m, cell_m: CFG.cell_m, blocked: (plan.map.blocked || []).slice().sort((a, b) => a - b) },
      ground: S.ground, perimeter: S.poly.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]),
      key_spots: S.keys.map(k => ({ id: k.id, x_m: Math.round(k.x * 10) / 10, y_m: Math.round(k.y * 10) / 10, preset: k.preset, importance: k.importance, revisit_s: k.revisit_s })),
      docks, fleet,
      params: { cfg: { source: 'fsp_patrol/env.py CFG', mirrored: CFG_MIRRORED, not_mirrored: NOT_MODELLED,
          note: 'mirrored keys share the trainer values; not_mirrored keys are ported as data in the plan but NOT modelled by the rehearsal (see simulator/src/p-plan.js NOT_MODELLED). The rehearsal horizon below is the planner default (2 h), not the trainer horizon_s (6 h).' },
        sources: SOURCES, drone: { speed_ms: TYPES.drone.speed_ms, flight_s: TYPES.drone.flight_s, recharge_s: TYPES.drone.recharge_s, see_m: TYPES.drone.see_m },
        scenario_families: { core: FAMILY_NAMES, audio_trainer_only: AUDIO_NAMES } },
      routes: rec ? Object.fromEntries(Object.entries(rec.routes).map(([k, v]) => [k, v.map(u => [Math.round(S.nodeM[u][0] * 10) / 10, Math.round(S.nodeM[u][1] * 10) / 10])])) : {},
      rehearsal: rec ? { label: 'SIM', policy: 'planner port of env.policy_target with key-spot presets', horizon_s: rec.horizon_s, trainer_horizon_s: CFG.horizon_s, night_from_s: CFG.night_from_s, overall: rec.recommended.overall,
        families: rec.recommended.families, alternatives: rec.options.map(x => ({ tag: x.tag, label: x.label, overall: x.overall })) } : null
    };
    const clean = roundDeep(body);
    return { ...clean, sha256: sha256(canon(clean)) };
  }
  function roundDeep(v) {   /* floats to 4 decimals, non-finite to null: the file and its hash then read the same in JS and Python */
    if (Array.isArray(v)) return v.map(roundDeep);
    if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(k => { if (v[k] !== undefined) o[k] = roundDeep(v[k]); }); return o; }
    if (typeof v === 'number') return !isFinite(v) ? null : Number.isInteger(v) ? v : Math.round(v * 1e4) / 1e4;
    return v;
  }
  function verifyPlan(obj) { const { sha256: h, ...body } = obj; return h === sha256(canon(body)); }

  /* ---------- sha256 (small, sync, utf-8) ---------- */
  function sha256(str) {
    const b = unescape(encodeURIComponent(str)), K = [], H = [];
    let p = 2; for (let n = 0; n < 64; p++) { let pr = true; for (let d = 2; d * d <= p; d++) if (p % d === 0) { pr = false; break; } if (pr) { if (n < 8) H[n] = (Math.pow(p, 1 / 2) * 2 ** 32) | 0; K[n++] = (Math.pow(p, 1 / 3) * 2 ** 32) | 0; } }
    const l = b.length, words = []; for (let i = 0; i < l; i++) words[i >> 2] |= b.charCodeAt(i) << ((3 - i % 4) * 8);
    words[l >> 2] |= 0x80 << ((3 - l % 4) * 8); const nw = ((l + 8) >> 6) * 16 + 16; for (let i = words.length; i < nw; i++) words[i] = words[i] | 0;
    words[nw - 1] = l * 8; words[nw - 2] = Math.floor(l / 2 ** 29);
    const rr = (x, n) => (x >>> n) | (x << (32 - n)); const h = H.slice(); const w = new Array(64);
    for (let j = 0; j < nw; j += 16) {
      let [a, bb, c, d, e, f, g, hh] = h;
      for (let i = 0; i < 64; i++) {
        if (i < 16) w[i] = words[j + i] | 0; else { const s0 = rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3), s1 = rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10); w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0; }
        const t1 = (hh + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0, t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) | 0;
        hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = bb; bb = a; a = (t1 + t2) | 0;
      }
      [a, bb, c, d, e, f, g, hh].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
    }
    return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
  }

  /* quick mode: one point, a preset and an importance -> a square perimeter around it (size grows with importance, A) */
  function quickPlan(base, x, y, preset, importance) {
    const W = base.width_m, H = base.height_m || W, half = Math.min(W, H) / 2 - 6, r = Math.min(half, 35 + 12 * clampI(importance));
    const cx = Math.max(r + 5, Math.min(W - r - 5, x)), cy = Math.max(r + 5, Math.min(H - r - 5, y));
    return { map: base, ground: 'paving', perimeter: [[cx - r, cy - r], [cx + r, cy - r], [cx + r, cy + r], [cx - r, cy + r]].map(q => q.map(Math.round)), key_spots: [{ id: 'k1', x_m: Math.round(x), y_m: Math.round(y), preset, importance: clampI(importance) }], docks: [], fleet: [] };
  }

  const api = { CFG, SOURCES, NOT_MODELLED, CFG_MIRRORED, TYPES, PRESETS, FAMILIES, FAMILY_NAMES, AUDIO_FAMILIES, AUDIO_NAMES, LIVE, rng, hashSeed, pointInPoly, polyArea, buildSite, pathNext, familyEvents, distraction, topKey, Patrol, rehearse,
    recommend, TARGETS, placeDocks, routes, routePath, candidates, fleetLabel, exportPlan, verifyPlan, canon, sha256, quickPlan, revisitS, wilson, rectPoly, score, meets };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  return api;
})();
/* ---------- On-demand planner: draw a site, ask for a recommendation, rehearse it, assist it ----------
   UI over FPP (p-plan.js). Base maps are the twin's own sites (a top-down render plus an occupancy grid cast from the
   3D geometry) or a blank generic grid. No map tiles, no uploads: plans and operator logs are downloaded as files. */
const PLN = (() => {
  const Lx = (en, pt) => ({ en, pt });
  const SITES = ['port', 'energy', 'forest', 'airbase', 'lab'];
  const PCOL = { protect: '#ff8f7f', watch: '#e9b48d', prevent: '#86aef0', care: '#ecebe7' };
  const PT = { protect: 'Proteger', watch: 'Vigiar', prevent: 'Prevenir', care: 'Cuidar' };
  const RCOL = ['#ecebe7', '#e9b48d', '#86aef0', '#e59cf0', '#ffb36b', '#b8e986', '#7fd6ff', '#ff8f7f'];
  const FAM_PT = { unseen_layout: 'O teu traçado', weather: 'Degradação por tempo', sensor_fault: 'Falha de sensor', comms_loss: 'Perda de comunicações', distraction: 'Distração', low_battery: 'Troca com bateria baixa' };
  const st = {
    open: false, base: 'grid', mode: 'quick', tool: 'perimeter', preset: 'protect', importance: 4, closed: false,
    plan: null, cursor: [120, 120], hover: null, rec: null, mine: null, chosen: 'recommended', busy: false,
    horizon: 120, recent: 15, family: 'unseen_layout', speed: 60, playing: false, P: null, logSeen: 0, assisted: true,
    prompt: null, records: [], pending: [], sel: -1, takeover: null, routesOk: {}, live: [], snap: null, mapImg: null, status: ''
  };
  let root, cv, cx, panel, live;
  const fmt = (x, d = 0) => x == null ? '–' : (+x).toFixed(d);
  const pct = x => x == null ? '–' : Math.round(x * 100) + '%';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const t_ = o => esc(tr(o));
  const famT = f => lang === 'pt' ? FAM_PT[f] : FPP.FAMILIES[f].title;
  const presetT = p => lang === 'pt' ? PT[p] : FPP.PRESETS[p].name;

  function blankPlan(base, W) { return { map: { base, width_m: W, height_m: W, blocked: [] }, ground: 'paving', perimeter: [], key_spots: [], docks: [], fleet: [{ type: 'rover', count: 2 }, { type: 'overwatch', count: 0 }, { type: 'drone', count: 0 }] }; }
  function say(msg) { st.status = tr(msg); if (live) { live.textContent = ''; setTimeout(() => { live.textContent = st.status; }, 30); } const s = root && root.querySelector('.pl-status'); if (s) s.textContent = st.status; }

  /* ---------- base maps ---------- */
  function twinBase(id) {
    const [cxm, czm, s] = MAPR[id]; const plan = blankPlan(id, s);
    try {   /* occupancy from the twin's own geometry: a downward ray per 5 m cell; buildings, containers, tanks, glass and water block */
      lidarPrep(cur.sc); const sc = cur.sc, G = Math.ceil(s / FPP.CFG.cell_m), o = new T.Vector3(), d = new T.Vector3(0, -1, 0), ray = new T.Raycaster(); ray.firstHitOnly = true; ray.far = 200;
      if (sc.bvh) for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
        o.set(cxm - s / 2 + (x + .5) * FPP.CFG.cell_m, 120, czm - s / 2 + (y + .5) * FPP.CFG.cell_m); ray.set(o, d);
        const h = ray.intersectObject(sc.bvh, false)[0]; if (!h) continue; const cls = sc.bvh.geometry.attributes.cls.getX(h.face.a);
        if (cls === 8 || ([2, 9, 10, 11].includes(cls) && h.point.y > 1.6)) plan.map.blocked.push(y * G + x);
      }
    } catch (e) { /* geometry not ready: plan on an open map */ }
    try { if (!MAPV.snap[mapKey()]) mapSnap(); st.mapImg = MAPV.snap[mapKey()] || null; } catch (e) { st.mapImg = null; }
    return plan;
  }
  function setBase(id) {
    stopLive(); st.base = id; st.rec = null; st.mine = null; st.closed = false; st.prompt = null;
    st.plan = id === 'grid' ? blankPlan('grid', 240) : twinBase(id); if (id === 'grid') st.mapImg = null;
    st.cursor = [st.plan.map.width_m / 2, st.plan.map.width_m / 2]; st.snap = null; renderAll(); draw();
    say(id === 'grid' ? Lx('Base map: blank grid, 240 m, nothing blocked.', 'Mapa base: grelha vazia, 240 m, nada bloqueado.') : Lx(`Base map: ${tr(SCN[id].name)}, ${st.plan.map.width_m} m. ${st.plan.map.blocked.length} blocked cells taken from the twin.`, `Mapa base: ${tr(SCN[id].name)}, ${st.plan.map.width_m} m. ${st.plan.map.blocked.length} células bloqueadas tiradas do twin.`));
  }

  /* ---------- open / close ---------- */
  function open(id) {
    build(); st.open = true; root.hidden = false; document.body.classList.add('planner');
    $$('#tabs button').forEach(b => b.setAttribute('aria-current', String(b.dataset.go === 'planner')));
    const want = SITES.includes(id) ? id : id === 'grid' ? 'grid' : st.plan ? st.base : 'grid';
    if (!st.plan || want !== st.base) setBase(want); else { renderAll(); draw(); }
    setTimeout(() => { const h = root.querySelector('h1'); if (h) h.focus({ preventScroll: true }); }, 50);
  }
  function close() { if (!st.open) return; st.open = false; st.playing = false; root.hidden = true; document.body.classList.remove('planner'); }

  /* ---------- DOM ---------- */
  function build() {
    if (root) return;
    root = document.createElement('section'); root.id = 'planner'; root.hidden = true; root.setAttribute('aria-labelledby', 'pl-h');
    root.innerHTML = `<div class="pl-map"><canvas id="pl-c" tabindex="0" role="application"></canvas><p class="pl-hint" id="pl-hint"></p></div><div class="pl-side glass" id="pl-side"></div><div class="sr" aria-live="polite" id="pl-live"></div>`;
    document.body.appendChild(root); cv = root.querySelector('#pl-c'); cx = cv.getContext('2d'); panel = root.querySelector('#pl-side'); live = root.querySelector('#pl-live');
    cv.addEventListener('click', e => { const p = toMap(e); if (p) act(p, e); });
    cv.addEventListener('mousemove', e => { st.hover = toMap(e); if (!st.playing) draw(); });
    cv.addEventListener('keydown', onKey);
    panel.addEventListener('click', onPanel); panel.addEventListener('change', onPanel);
    new ResizeObserver(() => draw()).observe(root.querySelector('.pl-map'));
  }
  function toMap(e) { const r = cv.getBoundingClientRect(), W = st.plan.map.width_m; const x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * W; return x >= 0 && y >= 0 && x <= W && y <= W ? [x, y] : null; }
  function keepFocus(fn) { const a = document.activeElement, k = a && a.dataset ? a.dataset.k : null; fn(); if (k) { const b = panel.querySelector(`[data-k="${k}"]`); if (b) b.focus({ preventScroll: true }); } }

  function renderAll() { keepFocus(() => { panel.innerHTML = head() + setup() + results() + rehearsal() + ops() + notes(); }); hint(); }
  const btn = (k, label, o = {}) => `<button data-k="${k}" data-act="${o.act || k}"${o.v != null ? ` data-v="${esc(o.v)}"` : ''}${o.pressed != null ? ` aria-pressed="${o.pressed}"` : ''}${o.dis ? ' disabled' : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.title ? ` title="${esc(o.title)}"` : ''}>${label}</button>`;
  function head() {
    return `<h1 id="pl-h" tabindex="-1">${t_(Lx('Plan a site on demand', 'Planear um local a pedido'))} <span class="tag sim">SIM</span></h1>
<p class="lede">${t_(Lx('Drop a point, pick what it needs (protect, watch, prevent, care) and how much it matters, then Recommend. Or draw the perimeter, key spots, docks and robots yourself. The planner proposes a fleet, docks and routes, rehearses them in simulation across the same scenario families the patrol trainer uses, and lets an operator step in. Everything here is simulated; parameters marked assumed wait for field data.',
      'Põe um ponto, escolhe o que precisa (proteger, vigiar, prevenir, cuidar) e a importância, e carrega em Recomendar. Ou desenha tu o perímetro, os pontos-chave, as bases de carga e os robôs. O planeador propõe frota, bases e rotas, ensaia-os em simulação com as mesmas famílias de cenários do treino de patrulha e deixa um operador intervir. Tudo aqui é simulado; os parâmetros marcados como assumidos esperam dados de campo.'))}</p>
<p class="pl-status" role="status">${esc(st.status)}</p>`;
  }
  function setup() {
    const p = st.plan, quick = st.mode === 'quick';
    const bases = ['grid', ...SITES].map(id => btn('base-' + id, id === 'grid' ? t_(Lx('Blank grid', 'Grelha vazia')) : t_(SCN[id].name), { act: 'base', v: id, pressed: st.base === id })).join('');
    const presets = Object.keys(FPP.PRESETS).map(k => btn('pre-' + k, `<i style="background:${PCOL[k]}"></i>${esc(presetT(k))}`, { act: 'preset', v: k, pressed: st.preset === k, title: FPP.PRESETS[k].what })).join('');
    const imps = [1, 2, 3, 4, 5].map(i => btn('imp-' + i, String(i), { act: 'imp', v: i, pressed: st.importance === i })).join('');
    const tools = [['perimeter', Lx('Perimeter', 'Perímetro')], ['key', Lx('Key spot', 'Ponto-chave')], ['dock', Lx('Dock', 'Base de carga')], ['erase', Lx('Erase', 'Apagar')]].map(([k, l]) => btn('tool-' + k, t_(l), { act: 'tool', v: k, pressed: st.tool === k })).join('');
    const fleet = Object.entries(FPP.TYPES).map(([k, T0]) => { const f = p.fleet.find(x => x.type === k) || { count: 0 }; return `<label class="pl-fl"><span><b>${esc(T0.name)}</b>${T0.trainer ? '' : ' <span class="tag asm">' + t_(Lx('planner only', 'só planeador')) + '</span>'}<small>${esc(T0.what)}</small></span><input type="number" min="0" max="6" value="${f.count}" data-k="n-${k}" data-act="count" data-v="${k}" aria-label="${esc(T0.name)} count"></label>`; }).join('');
    const keys = p.key_spots.map((k, i) => `<li><i style="background:${PCOL[k.preset]}"></i>${esc(k.id)} · <select data-k="kp-${i}" data-act="kpreset" data-v="${i}" aria-label="${esc(k.id)} preset">${Object.keys(FPP.PRESETS).map(q => `<option value="${q}"${q === k.preset ? ' selected' : ''}>${esc(presetT(q))}</option>`).join('')}</select> <select data-k="ki-${i}" data-act="kimp" data-v="${i}" aria-label="${esc(k.id)} importance">${[1, 2, 3, 4, 5].map(q => `<option${q === k.importance ? ' selected' : ''}>${q}</option>`).join('')}</select> ${btn('kdel-' + i, '×', { act: 'kdel', v: i, title: 'Remove ' + k.id })}</li>`).join('');
    return `<section class="pl-sec"><h2>1 · ${t_(Lx('Base map', 'Mapa base'))}</h2><div class="pl-seg wrap" role="group" aria-label="Base map">${bases}</div>
<p class="note">${t_(Lx('Twin maps are the simulated sites seen from above; buildings, containers and water are blocked automatically. No real places.', 'Os mapas do twin são os locais simulados vistos de cima; edifícios, contentores e água ficam bloqueados automaticamente. Nenhum local real.'))}</p></section>
<section class="pl-sec"><h2>2 · ${t_(Lx('What to look after', 'O que guardar'))}</h2>
<div class="pl-seg" role="group" aria-label="Mode">${btn('m-quick', t_(Lx('Quick: one point', 'Rápido: um ponto')), { act: 'mode', v: 'quick', pressed: quick })}${btn('m-full', t_(Lx('Draw it all', 'Desenhar tudo')), { act: 'mode', v: 'full', pressed: !quick })}</div>
<div class="pl-lab">${t_(Lx('Preset', 'Predefinição'))}</div><div class="pl-seg wrap" role="group" aria-label="Preset">${presets}</div><p class="note">${esc(FPP.PRESETS[st.preset].what)}</p>
<div class="pl-lab">${t_(Lx('Importance', 'Importância'))}</div><div class="pl-seg" role="group" aria-label="Importance 1 to 5">${imps}</div>
${quick ? `<p class="note">${t_(Lx('Click the map (or move the cross with the arrow keys and press Enter) to drop the point. A perimeter is drawn around it, larger for higher importance.', 'Clica no mapa (ou move a cruz com as setas e carrega Enter) para pôr o ponto. É desenhado um perímetro à volta, maior para importância mais alta.'))}</p>` :
      `<div class="pl-lab">${t_(Lx('Tool', 'Ferramenta'))}</div><div class="pl-seg wrap" role="group" aria-label="Drawing tool">${tools}</div>
${st.tool === 'perimeter' ? `<div class="pl-row">${btn('pclose', t_(Lx('Close perimeter', 'Fechar perímetro')), { act: 'pclose', dis: p.perimeter.length < 3 || st.closed })}${btn('pundo', t_(Lx('Undo point', 'Desfazer ponto')), { act: 'pundo', dis: !p.perimeter.length })}${btn('pclear', t_(Lx('Clear', 'Limpar')), { act: 'pclear' })}</div>` : ''}
<ul class="pl-keys">${keys || `<li class="note">${t_(Lx('No key spots yet.', 'Ainda sem pontos-chave.'))}</li>`}</ul>
<p class="note">${p.docks.length} ${t_(Lx('docks placed', 'bases colocadas'))}. ${t_(Lx('Leave docks empty and Recommend places them.', 'Sem bases, o Recomendar coloca-as.'))}</p>
<div class="pl-lab">${t_(Lx('Robots (for Rehearse my fleet)', 'Robôs (para Ensaiar a minha frota)'))}</div>${fleet}
<label class="pl-inl">${t_(Lx('Ground', 'Piso'))} <select data-k="ground" data-act="ground">${Object.keys(FPP.CFG.surfaces).map(g => `<option${g === p.ground ? ' selected' : ''}>${g}</option>`).join('')}</select> <span class="tag asm">${t_(Lx('assumed', 'assumido'))}</span></label>`}
<div class="pl-row">
<label class="pl-inl">${t_(Lx('Rehearse', 'Ensaiar'))} <select data-k="hz" data-act="horizon">${[60, 120, 240].map(m => `<option value="${m}"${m === st.horizon ? ' selected' : ''}>${m} min</option>`).join('')}</select></label>
<label class="pl-inl">${t_(Lx('Seen within', 'Visto nos últimos'))} <select data-k="rw" data-act="recent">${[5, 10, 15, 30].map(m => `<option value="${m}"${m === st.recent ? ' selected' : ''}>${m} min</option>`).join('')}</select></label></div>
<div class="pl-row">${btn('rec', t_(Lx('Recommend', 'Recomendar')), { act: 'recommend', cls: 'pri', dis: st.busy || !ready() })}${st.mode === 'full' ? btn('mine', t_(Lx('Rehearse my fleet', 'Ensaiar a minha frota')), { act: 'mine', dis: st.busy || !ready() || !p.fleet.some(f => f.count) }) : ''}${btn('exp', t_(Lx('Download plan (JSON)', 'Descarregar plano (JSON)')), { act: 'export', dis: !ready() })}</div></section>`;
  }
  const ready = () => st.plan && st.plan.key_spots.length + (st.closed ? 1 : 0) > 0;
  function options() { const o = st.rec ? st.rec.options.slice() : []; if (st.mine) o.push(st.mine); return o; }
  function chosen() { return options().find(o => o.tag === st.chosen) || options()[0] || null; }
  function results() {
    if (!st.rec && !st.mine) return '';
    const O = options(), C = chosen(), tg = FPP.TARGETS;
    const rows = O.map(o => `<tr${o === C ? ' class="on"' : ''}><th scope="row">${btn('opt-' + o.tag, esc(o.tag), { act: 'choose', v: o.tag, pressed: o === C })}</th><td>${esc(o.label)}</td><td>${pct(o.overall.perimeter_recent_share)}</td><td>${pct(o.overall.key_over_share)}</td><td>${pct(o.overall.detect_rate)}</td><td>${fmt(o.overall.wh_per_h)}</td><td>${fmt(o.overall.false_alerts_per_h, 1)}</td></tr>`).join('');
    const fam = C ? FPP.FAMILY_NAMES.map(f => { const v = C.families[f]; if (!v) return ''; const ci = v.detect_ci95 ? ` <small>[${pct(v.detect_ci95[0])}–${pct(v.detect_ci95[1])}]</small>` : ''; const extra = f === 'distraction' && v.key_caught_share != null ? `<br><small>${t_(Lx('key-spot approach caught', 'aproximação ao ponto apanhada'))} ${pct(v.key_caught_share)}</small>` : '';
      return `<tr><th scope="row" title="${esc(FPP.FAMILIES[f].what)}">${esc(famT(f))}</th><td>${pct(v.detect_rate)}${ci}${extra}</td><td>${v.ttd_median_s == null ? '–' : fmt(v.ttd_median_s / 60, 1) + ' min'}</td><td>${pct(v.perimeter_recent_share)}</td><td>${pct(v.key_over_share)}<br><small>max ${fmt(v.key_gap_max_s / 60)} min</small></td><td>${fmt(v.wh_per_h)}</td><td>${fmt(v.false_alerts_per_h, 1)}</td><td>${v.stranded}</td></tr>`; }).join('') : '';
    const rt = st.rec && C && C.tag === st.rec.recommended.tag ? Object.keys(st.rec.routes).map(id => `<li><i style="background:${RCOL[(+id.split('-')[1] - 1) % RCOL.length]}"></i>${esc(id)}: ${st.rec.routes[id].length} ${t_(Lx('waypoints', 'pontos'))} ${btn('ra-' + id, t_(Lx('Approve', 'Aprovar')), { act: 'route', v: id + '|1', pressed: st.routesOk[id] === true })}${btn('rr-' + id, t_(Lx('Reject', 'Rejeitar')), { act: 'route', v: id + '|0', pressed: st.routesOk[id] === false })}</li>`).join('') : '';
    return `<section class="pl-sec"><h2>3 · ${t_(Lx('Recommendation', 'Recomendação'))} <span class="tag sim">SIM</span></h2>
${st.rec ? `<p class="note">${t_(Lx(`Screened ${st.rec.screened.length} fleets on your layout, then rehearsed the best three across all six scenario families (${st.rec.options[0].families.unseen_layout.episodes} runs each, ${st.horizon} min, night from 90 min in where the rehearsal runs that long) in ${(st.rec.ms / 1000).toFixed(1)} s.${st.rec.docks_placed ? ' Docks were placed by the planner.' : ''}`, `Testou ${st.rec.screened.length} frotas no teu traçado e ensaiou as três melhores nas seis famílias de cenários (${st.rec.options[0].families.unseen_layout.episodes} corridas cada, ${st.horizon} min, noite a partir dos 90 min quando o ensaio chega lá) em ${(st.rec.ms / 1000).toFixed(1)} s.${st.rec.docks_placed ? ' As bases foram colocadas pelo planeador.' : ''}`))}</p>` : ''}
${chart(O, C)}
<div class="pl-tw"><table class="pl-t"><caption class="sr">Fleet options</caption><thead><tr><th scope="col">${t_(Lx('Option', 'Opção'))}</th><th scope="col">${t_(Lx('Fleet', 'Frota'))}</th><th scope="col">${t_(Lx(`Fence seen ≤${st.recent} min`, `Vedação vista ≤${st.recent} min`))}</th><th scope="col">${t_(Lx('Key spots over target', 'Pontos-chave acima do alvo'))}</th><th scope="col">${t_(Lx('Detected', 'Detetados'))}</th><th scope="col">Wh/h</th><th scope="col" title="false alerts per hour">FA/h</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="note">${t_(Lx(`Targets (assumed, not claims): fence seen ≥${pct(tg.perimeter_recent_share)}, key spots over their revisit target ≤${pct(tg.key_over_share)} of the time, ≥${pct(tg.detect_rate)} of intruders detected, nobody stranded.`, `Alvos (assumidos, não afirmações): vedação vista ≥${pct(tg.perimeter_recent_share)}, pontos-chave acima do alvo ≤${pct(tg.key_over_share)} do tempo, ≥${pct(tg.detect_rate)} dos intrusos detetados, nenhum robô parado sem bateria.`))}</p>
${C ? `<h3>${esc(C.label)}: ${t_(Lx('by scenario family', 'por família de cenário'))} <span class="tag sim">SIM</span></h3><div class="pl-tw"><table class="pl-t"><caption class="sr">Indicators by scenario family</caption><thead><tr><th scope="col">${t_(Lx('Family', 'Família'))}</th><th scope="col">${t_(Lx('Detected [95%]', 'Detetados [95%]'))}</th><th scope="col">${t_(Lx('Time to detect', 'Tempo até detetar'))}</th><th scope="col">${t_(Lx('Fence seen', 'Vedação vista'))}</th><th scope="col">${t_(Lx('Key gaps', 'Falhas nos pontos'))}</th><th scope="col">Wh/h</th><th scope="col">FA/h</th><th scope="col">${t_(Lx('Stranded', 'Sem bateria'))}</th></tr></thead><tbody>${fam}</tbody></table></div>` : ''}
${rt ? `<h3>${t_(Lx('Suggested patrol loops', 'Rotas de patrulha sugeridas'))}</h3><p class="note">${t_(Lx('Approve a loop and that rover follows it in the rehearsal; rejected or undecided rovers keep the adaptive patrol. Each choice is logged.', 'Aprova uma rota e esse rover segue-a no ensaio; os rejeitados ou por decidir mantêm a patrulha adaptativa. Cada escolha fica registada.'))}</p><ul class="pl-keys">${rt}</ul>` : ''}</section>`;
  }
  /* efficiency vs coverage: energy per hour (x) against fence seen recently (y); every screened fleet faint, the options labelled */
  function chart(O, C) {
    const all = (st.rec ? st.rec.screened.map(x => x.overall) : []).concat(O.map(o => o.overall)); if (!all.length) return '';
    const W = 400, H = 230, m = { l: 46, r: 14, t: 14, b: 40 }, xs = all.map(o => o.wh_per_h || 0), xmax = Math.max(50, ...xs) * 1.1;
    const X = v => m.l + (v / xmax) * (W - m.l - m.r), Y = v => H - m.b - v * (H - m.t - m.b);
    const faint = st.rec ? st.rec.screened.map(x => `<circle cx="${X(x.overall.wh_per_h).toFixed(1)}" cy="${Y(x.overall.perimeter_recent_share).toFixed(1)}" r="3.2" class="dim"><title>${esc(x.label)}</title></circle>`).join('') : '';
    const pts = O.map((o, i) => { const x = X(o.overall.wh_per_h), y = Y(o.overall.perimeter_recent_share), r = 5 + 9 * (o.overall.detect_rate || 0); return `<g class="opt${o === C ? ' on' : ''}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}"/><text x="${(x + r + 4).toFixed(1)}" y="${(y + 4 - (i % 2) * 2).toFixed(1)}">${esc(o.tag)}</text></g>`; }).join('');
    const ticks = [0, .25, .5, .75, 1].map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join('');
    const xt = [0, .5, 1].map(f => `<text x="${X(xmax * f / 1.1)}" y="${H - m.b + 16}" text-anchor="middle">${Math.round(xmax * f / 1.1)}</text>`).join('');
    const tgt = `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(FPP.TARGETS.perimeter_recent_share)}" y2="${Y(FPP.TARGETS.perimeter_recent_share)}" class="tgt"/><text x="${W - m.r}" y="${Y(FPP.TARGETS.perimeter_recent_share) - 5}" text-anchor="end" class="tt">target (assumed)</text>`;
    return `<figure class="pl-ch"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t_(Lx('Efficiency against coverage for each fleet: energy per hour across, share of fence seen recently up, dot size is the share of intruders detected.', 'Eficiência contra cobertura de cada frota: energia por hora na horizontal, parte da vedação vista recentemente na vertical, o tamanho do ponto é a parte dos intrusos detetados.'))}">${ticks}${xt}${tgt}${faint}${pts}<text x="${(W + m.l) / 2}" y="${H - 6}" text-anchor="middle">${t_(Lx('energy, Wh per hour (lower is leaner)', 'energia, Wh por hora (menos é mais leve)'))}</text><text transform="translate(12 ${(H - m.b) / 2}) rotate(-90)" text-anchor="middle">${t_(Lx('fence seen', 'vedação vista'))}</text></svg>
<figcaption>${t_(Lx(`Efficiency vs coverage, SIM. Up and left is better; bigger dots detect more. Grey dots are every fleet the planner screened.`, `Eficiência vs cobertura, SIM. Para cima e para a esquerda é melhor; pontos maiores detetam mais. Os cinzentos são todas as frotas testadas.`))}</figcaption></figure>`;
  }
  function rehearsal() {
    if (!st.rec && !st.mine) return '';
    const P = st.P, C = chosen(), fams = FPP.FAMILY_NAMES.map(f => `<option value="${f}"${f === st.family ? ' selected' : ''}>${esc(famT(f))}</option>`).join('');
    const liveBtns = Object.keys(FPP.LIVE).map(k => btn('ev-' + k, t_({ rain: Lx('Rain', 'Chuva'), wind: Lx('Wind', 'Vento'), camera_blind: Lx('Sensor fault', 'Falha de sensor'), comms_loss: Lx('Comms loss', 'Perda de comunicações'), decoy: Lx('Distraction cue', 'Pista de distração'), low_battery: Lx('Low battery', 'Bateria baixa') }[k]), { act: 'live', v: k, dis: !P, title: FPP.LIVE[k] })).join('');
    return `<section class="pl-sec"><h2>4 · ${t_(Lx('Rehearse it live', 'Ensaiar ao vivo'))} <span class="tag sim">SIM</span></h2>
<p class="note">${t_(Lx(`Runs ${C ? esc(C.label) : ''} on your map, minute by minute. Pick a scenario family to script its events, or trigger them yourself while it runs.`, `Corre ${C ? esc(C.label) : ''} no teu mapa, minuto a minuto. Escolhe uma família de cenário para programar os eventos, ou dispara-os tu durante o ensaio.`))}</p>
<div class="pl-row"><label class="pl-inl">${t_(Lx('Scenario', 'Cenário'))} <select data-k="fam" data-act="family">${fams}</select></label>
<label class="pl-inl">${t_(Lx('Speed', 'Velocidade'))} <select data-k="spd" data-act="speed">${[10, 30, 60, 120, 300].map(v => `<option value="${v}"${v === st.speed ? ' selected' : ''}>${v}x</option>`).join('')}</select></label></div>
<p class="note">${esc(FPP.FAMILIES[st.family].what)}</p>
<div class="pl-row">${btn('play', P && st.playing ? t_(Lx('Pause', 'Pausa')) : P && !P.done() ? t_(Lx('Resume', 'Retomar')) : t_(Lx('Start rehearsal', 'Começar ensaio')), { act: 'play', cls: 'pri' })}${btn('reset', t_(Lx('Restart', 'Recomeçar')), { act: 'restart', dis: !P })}${btn('stop', t_(Lx('Stop and edit the plan', 'Parar e editar o plano')), { act: 'stop', dis: !P })}</div>
<div class="pl-lab">${t_(Lx('Trigger now', 'Disparar agora'))}</div><div class="pl-seg wrap" role="group" aria-label="Trigger a scenario event">${liveBtns}</div>
<ul class="pl-evs">${st.live.slice(-4).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
${kpiHTML()}
${P ? `<ul class="pl-robots">${robotsHTML()}</ul>` : ''}</section>`;
  }
  function kpiHTML() {
    const P = st.P; if (!P) return ''; const sm = P.summary();
    return `<div class="pl-kpi"><div><b>${fmt(P.t / 60)}</b><span>${t_(Lx('sim minutes', 'minutos sim'))}</span></div><div><b>${pct(sm.perimeter_recent_share)}</b><span>${t_(Lx('fence seen', 'vedação vista'))}</span></div><div><b>${sm.detected}/${sm.intruders}</b><span>${t_(Lx('detected', 'detetados'))}</span></div><div><b>${fmt(sm.wh_per_h)}</b><span>Wh/h</span></div><div><b>${fmt(sm.false_alerts_per_h, 1)}</b><span>${t_(Lx('false alerts/h', 'falsos alertas/h'))}</span></div></div>`;
  }
  function robotsHTML() {
    const P = st.P; return P.robots.map((R, i) => `<li>${btn('sel-' + i, `<i style="background:${RCOL[i % RCOL.length]}"></i>${i + 1} · ${esc(R.id)}`, { act: 'select', v: i, pressed: st.sel === i })} <span>${R.stranded ? t_(Lx('stranded', 'sem bateria')) : esc(R.why || '')} · ${Math.round(R.bat / R.cap * 100)}%${st.takeover && st.takeover.i === i ? ' · <b>' + t_(Lx('operator', 'operador')) + '</b>' : ''}</span></li>`).join('');
  }
  function ops() {
    if (!st.rec && !st.mine) return '';
    const pr = st.prompt, sel = st.P && st.sel >= 0 ? st.P.robots[st.sel] : null;
    return `<section class="pl-sec" aria-labelledby="pl-ops"><h2 id="pl-ops">5 · ${t_(Lx('Assisted surveillance', 'Vigilância assistida'))}</h2>
<label class="pl-inl"><input type="checkbox" data-k="asst" data-act="assisted"${st.assisted ? ' checked' : ''}> ${t_(Lx('Ask me when the robots are unsure', 'Perguntar-me quando os robôs têm dúvidas'))}</label>
${pr ? `<div class="pl-prompt" role="alertdialog" aria-labelledby="pl-q"><p id="pl-q"><b>${t_(Lx('Uncertain', 'Incerto'))} · ${fmt(pr.t / 60)} min.</b> ${esc(pr.text)}</p><p>${t_(Lx('Suggested', 'Sugerido'))}: ${esc(pr.suggestText)}</p><div class="pl-row">${btn('ok', t_(Lx('Approve', 'Aprovar')), { act: 'answer', v: 'approve', cls: 'pri' })}${btn('no', t_(Lx('Dismiss', 'Ignorar')), { act: 'answer', v: 'dismiss' })}${btn('tk', t_(Lx('Take over a robot', 'Assumir um robô')), { act: 'answer', v: 'takeover' })}</div></div>` : ''}
<div class="pl-row">${btn('take', st.takeover ? t_(Lx('Hand back', 'Devolver')) : t_(Lx('Take over selected robot', 'Assumir o robô selecionado')), { act: 'takeover', dis: !sel || (sel && sel.stranded) })}</div>
<p class="note">${t_(Lx('Select a robot with its button or number key, take over, then click the map or steer with the arrow keys on the map. Esc hands it back.', 'Seleciona um robô pelo botão ou pela tecla do número, assume-o e clica no mapa ou guia-o com as setas no mapa. Esc devolve-o.'))}</p>
<p>${t_(Lx(`${st.records.length} interventions logged.`, `${st.records.length} intervenções registadas.`))} ${btn('dl', t_(Lx('Download log (jsonl)', 'Descarregar registo (jsonl)')), { act: 'download', dis: !st.records.length })}</p>
<p class="note">${t_(Lx('This is how per-client training data would be gathered: each time an operator approves, dismisses or steers, the moment is saved with what the robots knew, what the planner suggested, what the operator did and what happened next. Here it stays in your browser; nothing is uploaded.', 'É assim que se juntariam dados de treino por cliente: cada vez que um operador aprova, ignora ou guia, o momento fica guardado com o que os robôs sabiam, o que o planeador sugeriu, o que o operador fez e o que aconteceu a seguir. Aqui fica no teu navegador; nada é enviado.'))}</p></section>`;
  }
  function notes() {
    return `<section class="pl-sec"><details><summary>${t_(Lx('What Recommend computes, and what is assumed', 'O que o Recomendar calcula e o que é assumido'))}</summary>
<ul class="note"><li>${t_(Lx('A browser port of the patrol trainer\'s simulator (fsp_patrol/env.py): robots on a route graph, sensors with range, line of sight and a detection chance per look, batteries and docks, fence segments that go stale until seen, false alarms per hour, and a second sensor or the camera to confirm.', 'Uma versão para o navegador do simulador do treino de patrulha (fsp_patrol/env.py): robôs num grafo de rotas, sensores com alcance, linha de vista e probabilidade de deteção por olhar, baterias e bases, troços de vedação que envelhecem até serem vistos, falsos alarmes por hora, e um segundo sensor ou a câmara para confirmar.'))}</li>
<li>${t_(Lx('Same parameter values and source tags as the trainer: sensor ranges, detection chances, false-alarm rates, battery, speeds and weather effects are assumed until field data replaces them.', 'Os mesmos valores e etiquetas de origem do treino: alcances, probabilidades de deteção, falsos alarmes, bateria, velocidades e efeitos do tempo são assumidos até haver dados de campo.'))}</li>
<li>${t_(Lx('Presets set a revisit target per key spot (assumed planner defaults): Protect 2 to 6 min, Watch 5 to 25, Prevent 10 to 40 with the nearby fence weighted up, Care 15 to 75. Higher importance means shorter.', 'As predefinições dão um alvo de revisita por ponto (valores do planeador, assumidos): Proteger 2 a 6 min, Vigiar 5 a 25, Prevenir 10 a 40 com a vedação próxima a pesar mais, Cuidar 15 a 75. Mais importância, menos tempo.'))}</li>
<li>${t_(Lx('The drone is planner only: the trainer has no aerial model yet. Its speed, 30-minute flights, recharge time and camera range are assumed.', 'O drone é só do planeador: o treino ainda não tem modelo aéreo. A velocidade, os voos de 30 minutos, o tempo de carga e o alcance da câmara são assumidos.'))}</li>
<li>${t_(Lx('Scores are simulation, not field results. Intervals are 95% Wilson intervals over the rehearsed intruders.', 'Os valores são de simulação, não de campo. Os intervalos são de Wilson a 95% sobre os intrusos ensaiados.'))}</li></ul></details></section>`;
  }
  function hint() {
    const h = root.querySelector('#pl-hint'); if (!h) return;
    const m = st.P ? (st.takeover ? Lx('Operator control: click the map or use the arrow keys here. Esc hands back.', 'Controlo do operador: clica no mapa ou usa as setas aqui. Esc devolve.') : Lx('Rehearsal map. Number keys select a robot.', 'Mapa do ensaio. As teclas numéricas selecionam um robô.'))
      : st.mode === 'quick' ? Lx('Click to drop a point. Arrow keys move the cross, Enter places.', 'Clica para pôr um ponto. As setas movem a cruz, Enter coloca.')
      : { perimeter: Lx('Click to add perimeter corners; click the first corner or press C to close. Backspace undoes.', 'Clica para juntar cantos; clica no primeiro ou carrega C para fechar. Backspace desfaz.'), key: Lx('Click to place a key spot with the chosen preset and importance.', 'Clica para pôr um ponto-chave com a predefinição e a importância escolhidas.'), dock: Lx('Click to place a charging dock.', 'Clica para pôr uma base de carga.'), erase: Lx('Click near a key spot, dock or corner to remove it.', 'Clica perto de um ponto, base ou canto para o tirar.') }[st.tool];
    h.textContent = tr(m); cv.setAttribute('aria-label', tr(Lx('Site plan map, ', 'Mapa do plano, ')) + tr(m));
  }

  /* ---------- actions ---------- */
  function invalidate() { st.rec = null; st.mine = null; st.chosen = 'recommended'; stopLive(); }
  function act([x, y]) {
    st.cursor = [x, y]; const p = st.plan;
    if (st.P) {   /* rehearsal: pick a robot, or send the one under operator control */
      const near = nearestRobot(x, y);
      if (st.takeover) { steerTo(x, y); return; }
      if (near >= 0) { st.sel = near; renderAll(); draw(); say(Lx(`Selected ${st.P.robots[near].id}.`, `Selecionado ${st.P.robots[near].id}.`)); }
      return;
    }
    if (st.mode === 'quick') {
      const q = FPP.quickPlan(p.map, x, y, st.preset, st.importance); st.plan = { ...q, map: p.map, fleet: p.fleet }; st.closed = true; invalidate(); renderAll(); draw();
      say(Lx(`Point placed: ${FPP.PRESETS[st.preset].name}, importance ${st.importance}. Press Recommend.`, `Ponto colocado: ${PT[st.preset]}, importância ${st.importance}. Carrega em Recomendar.`)); return;
    }
    if (st.tool === 'perimeter') {
      if (st.closed) { p.perimeter = []; st.closed = false; }
      if (p.perimeter.length >= 3 && Math.hypot(p.perimeter[0][0] - x, p.perimeter[0][1] - y) < p.map.width_m * .03) { st.closed = true; say(Lx('Perimeter closed.', 'Perímetro fechado.')); }
      else { p.perimeter.push([Math.round(x), Math.round(y)]); say(Lx(`Corner ${p.perimeter.length} added.`, `Canto ${p.perimeter.length} juntado.`)); }
    } else if (st.tool === 'key') {
      const id = 'k' + (p.key_spots.reduce((m, k) => Math.max(m, +k.id.slice(1) || 0), 0) + 1);
      p.key_spots.push({ id, x_m: Math.round(x), y_m: Math.round(y), preset: st.preset, importance: st.importance }); say(Lx(`Key spot ${id} placed.`, `Ponto-chave ${id} colocado.`));
    } else if (st.tool === 'dock') { p.docks.push({ x_m: Math.round(x), y_m: Math.round(y) }); say(Lx(`Dock ${p.docks.length} placed.`, `Base ${p.docks.length} colocada.`)); }
    else if (st.tool === 'erase') {
      const d = (a, b) => Math.hypot(a - x, b - y), lim = p.map.width_m * .04;
      let i = p.key_spots.findIndex(k => d(k.x_m, k.y_m) < lim); if (i >= 0) p.key_spots.splice(i, 1);
      else if ((i = p.docks.findIndex(k => d(k.x_m, k.y_m) < lim)) >= 0) p.docks.splice(i, 1);
      else if ((i = p.perimeter.findIndex(k => d(k[0], k[1]) < lim)) >= 0) { p.perimeter.splice(i, 1); if (p.perimeter.length < 3) st.closed = false; }
    }
    invalidate(); renderAll(); draw();
  }
  function planForRun() { const p = st.plan; return { ...p, perimeter: st.closed ? p.perimeter : p.perimeter.length >= 3 ? p.perimeter : [] }; }
  function onPanel(e) {
    const b = e.target.closest('[data-act]'); if (!b || (e.type === 'click' && (b.tagName === 'SELECT' || b.tagName === 'INPUT'))) return;
    const a = b.dataset.act, v = b.dataset.v, p = st.plan;
    if (a === 'base') setBase(v);
    else if (a === 'mode') { st.mode = v; renderAll(); draw(); }
    else if (a === 'preset') { st.preset = v; renderAll(); }
    else if (a === 'imp') { st.importance = +v; renderAll(); }
    else if (a === 'tool') { st.tool = v; renderAll(); }
    else if (a === 'pclose') { st.closed = true; invalidate(); renderAll(); draw(); }
    else if (a === 'pundo') { p.perimeter.pop(); st.closed = false; invalidate(); renderAll(); draw(); }
    else if (a === 'pclear') { p.perimeter = []; st.closed = false; invalidate(); renderAll(); draw(); }
    else if (a === 'kdel') { p.key_spots.splice(+v, 1); invalidate(); renderAll(); draw(); }
    else if (a === 'kpreset') { p.key_spots[+v].preset = b.value; invalidate(); renderAll(); draw(); }
    else if (a === 'kimp') { p.key_spots[+v].importance = +b.value; invalidate(); renderAll(); draw(); }
    else if (a === 'count') { const f = p.fleet.find(x => x.type === v); f.count = Math.max(0, Math.min(6, +b.value || 0)); st.mine = null; }
    else if (a === 'ground') { p.ground = b.value; invalidate(); renderAll(); }
    else if (a === 'horizon') { st.horizon = +b.value; invalidate(); renderAll(); }
    else if (a === 'recent') { st.recent = +b.value; invalidate(); renderAll(); }
    else if (a === 'recommend') runRecommend();
    else if (a === 'mine') runMine();
    else if (a === 'export') exportJSON();
    else if (a === 'choose') { st.chosen = v; stopLive(); renderAll(); draw(); }
    else if (a === 'route') { const [id, ok] = v.split('|'); setRoute(id, ok === '1'); }
    else if (a === 'family') { st.family = b.value; stopLive(); renderAll(); }
    else if (a === 'speed') { st.speed = +b.value; }
    else if (a === 'play') togglePlay();
    else if (a === 'restart') { stopLive(); startLive(); }
    else if (a === 'stop') { stopLive(); renderAll(); draw(); hint(); }
    else if (a === 'live') liveEvent(v);
    else if (a === 'select') { st.sel = +v; renderAll(); draw(); }
    else if (a === 'takeover') toggleTakeover();
    else if (a === 'assisted') { st.assisted = b.checked; }
    else if (a === 'answer') answer(v);
    else if (a === 'download') downloadLog();
  }
  function runRecommend() {
    st.busy = true; renderAll(); say(Lx('Rehearsing fleets across the scenario families…', 'A ensaiar frotas nas famílias de cenários…'));
    setTimeout(() => {
      try { st.rec = FPP.recommend(planForRun(), { horizon: st.horizon * 60, recent_s: st.recent * 60 }); st.chosen = 'recommended'; st.routesOk = {};
        const r = st.rec.recommended; say(Lx(`Recommended: ${r.label}. Fence seen ${pct(r.overall.perimeter_recent_share)}, ${pct(r.overall.detect_rate)} of intruders detected (SIM).`, `Recomendado: ${r.label}. Vedação vista ${pct(r.overall.perimeter_recent_share)}, ${pct(r.overall.detect_rate)} dos intrusos detetados (SIM).`));
      } catch (e) { say(Lx('The planner could not build a route graph inside that perimeter. Try a larger area or fewer blocked cells.', 'O planeador não conseguiu montar um grafo de rotas nesse perímetro. Tenta uma área maior.')); console.error(e); }
      st.busy = false; renderAll(); draw();
    }, 40);
  }
  function runMine() {
    st.busy = true; renderAll(); say(Lx('Rehearsing your fleet…', 'A ensaiar a tua frota…'));
    setTimeout(() => {
      try { const S = FPP.buildSite(planForRun()); const F = st.plan.fleet.filter(f => f.count).map(f => ({ ...f })); const r = FPP.rehearse(S, F, { horizon: st.horizon * 60, recent_s: st.recent * 60 });
        st.mine = { tag: 'your fleet', label: FPP.fleetLabel(F), fleet: F, families: r.families, overall: r.overall, site: S }; st.chosen = 'your fleet'; say(Lx(`Your fleet: fence seen ${pct(r.overall.perimeter_recent_share)} (SIM).`, `A tua frota: vedação vista ${pct(r.overall.perimeter_recent_share)} (SIM).`));
      } catch (e) { say(Lx('Could not rehearse this layout.', 'Não foi possível ensaiar este traçado.')); console.error(e); }
      st.busy = false; renderAll(); draw();
    }, 40);
  }
  function exportJSON() {
    const out = FPP.exportPlan(planForRun(), st.rec, { created: new Date().toISOString() });
    save(`fsp-plan-${out.sha256.slice(0, 8)}.json`, JSON.stringify(out, null, 1), 'application/json');
    say(Lx(`Plan saved, sha256 ${out.sha256.slice(0, 12)}…`, `Plano guardado, sha256 ${out.sha256.slice(0, 12)}…`));
  }
  function save(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

  /* ---------- live rehearsal ---------- */
  function startLive() {
    const C = chosen(); if (!C) return; const S = C.tag === 'your fleet' ? C.site : withDocksFor(C);
    const seed = FPP.hashSeed('live', Date.now() % 100000), ev = FPP.familyEvents(S, st.family, seed, st.horizon * 60, C.fleet.reduce((a, f) => a + f.count, 0));
    const routes = {}; if (st.rec && C === st.rec.recommended) Object.entries(st.routesOk).forEach(([id, ok]) => { if (ok) routes[id] = st.rec.routes[id]; });
    st.P = new FPP.Patrol(S, C.fleet, { seed, horizon: st.horizon * 60, events: ev.events, start_bat: ev.start_bat, docks: ev.docks || undefined, recent_s: st.recent * 60, routes });
    st.logSeen = 0; st.prompt = null; st.pending = []; st.takeover = null; st.sel = -1; st.live = [famT(st.family) + ': ' + FPP.FAMILIES[st.family].what]; st.playing = true; st.lastUi = 0;
    st.records.filter(r => r.kind === 'route' && !r.outcome).forEach(r => { r.rehearsal_seed = seed; });
    renderAll(); draw(); cv.focus({ preventScroll: true });
  }
  function withDocksFor(C) { const S = st.rec.site; if (!C.docks || !st.rec.docks_placed) return S; const S2 = Object.assign(Object.create(Object.getPrototypeOf(S)), S); S2.docks = C.docks.slice(); return S2; }
  function stopLive() { st.playing = false; if (st.P) finishRoutes(); st.P = null; st.prompt = null; st.takeover = null; }
  function togglePlay() { if (!st.P || st.P.done()) { startLive(); return; } st.playing = !st.playing; renderAll(); }
  function liveEvent(k) {
    const P = st.P; if (!P) return; const t = P.t;
    if (k === 'rain' || k === 'wind') P.addEvent({ kind: k, t0: t, t1: t + 1200 });
    else if (k === 'camera_blind') P.addEvent({ kind: 'camera_blind', t0: t, rover: Math.max(0, st.sel) });
    else if (k === 'comms_loss') P.addEvent({ kind: 'comms_loss', t0: t, t1: t + 1200, packet_loss: .5 });
    else if (k === 'decoy') FPP.distraction(P.S, t, 90).forEach(e => P.addEvent(e));
    else if (k === 'low_battery') P.robots.forEach(R => { if (!R.stranded) R.bat = Math.min(R.bat, R.cap * .3); });
    st.live.push(`${fmt(t / 60)} min · ${FPP.LIVE[k]}`); say(FPP.LIVE[k]); renderAll(); draw();
  }
  function tick(dt) {
    if (!st.open) return;
    const P = st.P;
    if (P && st.playing && !st.prompt) {
      P.runUntil(Math.min(P.horizon, P.t + dt * st.speed)); scanLog(); resolvePending();
      if (P.done()) { st.playing = false; finishRoutes(); say(Lx('Rehearsal finished.', 'Ensaio terminado.')); renderAll(); }
      if ((st.lastUi = (st.lastUi || 0) + dt) > .5) { st.lastUi = 0; keepFocus(() => { const s = panel.querySelector('.pl-kpi'); if (s) s.outerHTML = kpiHTML(); const r = panel.querySelector('.pl-robots'); if (r) r.innerHTML = robotsHTML(); }); }
    }
    if (P) draw();
  }
  /* uncertain moments: an alert from one non-camera sensor, a decoy cue, or a false alarm. Ask the operator. */
  function scanLog() {
    const P = st.P; while (st.logSeen < P.log.length) {
      const L0 = P.log[st.logSeen++]; if (L0.kind !== 'uncertain' && L0.kind !== 'false_alert') continue;
      if (L0.kind === 'false_alert' && P.r() > .35) continue;   /* only some false alarms reach the operator (A) */
      const seg = L0.seg, sp = P.S.segs[seg], best = nearestFree(sp[0], sp[1]);
      const rec = { schema: 'fsp.intervention/v1', label: 'SIM', kind: 'uncertain', t_s: Math.round(P.t), family: st.family, state: snapshot(),
        alert: { seg, x_m: Math.round(sp[0]), y_m: Math.round(sp[1]), sensors: L0.by || ['mics'], confidence: +(0.25 + P.re() * 0.35).toFixed(2) },
        truth: L0.kind === 'false_alert' ? 'false alarm' : L0.decoy ? 'decoy cue (nothing there)' : 'intruder',
        suggested: best >= 0 ? { action: 'send_to_look', robot: P.robots[best].id } : { action: 'wait' }, operator: null, outcome: null };
      if (!st.assisted) { rec.operator = { action: 'auto', note: 'operator assist off' }; continue; }
      st.prompt = { rec, best, t: P.t, text: tr(Lx(`${(L0.by || ['a sensor']).join(' + ')} reported something at the fence (${Math.round(sp[0])}, ${Math.round(sp[1])} m), confidence ${rec.alert.confidence}. No camera confirmation yet.`, `${(L0.by || ['um sensor']).join(' + ')} reportou algo na vedação (${Math.round(sp[0])}, ${Math.round(sp[1])} m), confiança ${rec.alert.confidence}. Ainda sem confirmação da câmara.`)),
        suggestText: best >= 0 ? tr(Lx(`send ${P.robots[best].id} to look`, `enviar ${P.robots[best].id} para ver`)) : tr(Lx('wait', 'esperar')) };
      st.playing = true; renderAll(); say(st.prompt.text); break;
    }
  }
  function nearestFree(x, y) { const P = st.P; let b = -1, bd = Infinity; P.robots.forEach((R, i) => { if (R.stranded || (st.takeover && st.takeover.i === i)) return; const m = P.S.nodeM[R.pos], d = Math.hypot(m[0] - x, m[1] - y) * (R.type === 'drone' ? .3 : 1); if (d < bd) { bd = d; b = i; } }); return b; }
  function snapshot() { const P = st.P; return { t_s: Math.round(P.t), robots: P.robots.map(R => ({ id: R.id, type: R.type, x_m: Math.round(P.S.nodeM[R.pos][0]), y_m: Math.round(P.S.nodeM[R.pos][1]), battery: +(R.bat / R.cap).toFixed(2), doing: R.why || '', stranded: R.stranded })), fence_seen_share: P.summary().perimeter_recent_share, active_events: P.events.filter(e => P.on(e.kind, e.rover)).map(e => e.kind) }; }
  function answer(v) {
    const pr = st.prompt, P = st.P; if (!pr || !P) return; const rec = pr.rec; st.prompt = null;
    if (v === 'approve' && pr.best >= 0) { const R = P.robots[pr.best], goal = lookNode(rec.alert.seg, R); P.override[R.id] = { goal, once: true }; rec.operator = { action: 'approve', robot: R.id }; }
    else if (v === 'dismiss') { rec.operator = { action: 'dismiss' }; P.intr.forEach(it => { if (it.seg === rec.alert.seg && it.found && !it.confirmed) it.shared = false; }); }
    else { rec.operator = { action: 'take_over' }; if (pr.best >= 0) { st.sel = pr.best; toggleTakeover(true); } }
    rec.t_answer_s = Math.round(P.t); st.records.push(rec); st.pending.push({ rec, until: P.t + 900 });
    renderAll(); draw(); say(Lx(`Logged: ${rec.operator.action}.`, `Registado: ${rec.operator.action}.`));
  }
  function lookNode(seg, R) { const S = st.P.S, u = R.pos; let b = u, bd = Infinity; for (let k = 0; k < S.n; k++) { const ok = R.type === 'drone' ? S.air_seg[k][seg] : S.cover.camera[k][seg]; if (!ok) continue; const d = Math.hypot(S.nodeM[k][0] - S.nodeM[u][0], S.nodeM[k][1] - S.nodeM[u][1]); if (d < bd) { bd = d; b = k; } } return b; }
  function resolvePending() {
    const P = st.P; st.pending = st.pending.filter(x => {
      const r = x.rec, seg = r.alert.seg, it = P.intr.find(q => q.seg === seg && !q.decoy && q.found);
      if (r.truth === 'intruder' && P.log.some(l => l.kind === 'confirmed' && l.seg === seg && l.t >= r.t_s)) { r.outcome = { result: 'intruder confirmed', after_s: Math.round(P.t - r.t_s) }; return false; }
      if (r.truth !== 'intruder' && r.operator.action === 'approve' && P.log.some(l => (l.kind === 'decoy_cleared' && l.seg === seg) || false) ) { r.outcome = { result: 'checked, nothing there', after_s: Math.round(P.t - r.t_s) }; return false; }
      if (P.t >= x.until || P.done()) { r.outcome = { result: r.truth === 'intruder' ? (it && it.confirmed ? 'intruder confirmed' : 'intruder not confirmed in 15 min') : r.operator.action === 'dismiss' ? 'dismissed, nothing there' : 'robot sent, nothing there', after_s: Math.round(P.t - r.t_s) }; return false; }
      return true;
    });
  }
  function setRoute(id, ok) {
    st.routesOk[id] = ok; const rt = st.rec.routes[id], S = st.rec.site;
    st.records.push({ schema: 'fsp.intervention/v1', label: 'SIM', kind: 'route', t_s: st.P ? Math.round(st.P.t) : 0, robot: id, state: st.P ? snapshot() : null,
      suggested: { action: 'patrol_loop', waypoints: rt.map(u => [Math.round(S.nodeM[u][0]), Math.round(S.nodeM[u][1])]) }, operator: { action: ok ? 'approve' : 'reject' }, outcome: null });
    if (st.P) { if (ok) st.P.routes[id] = rt; else delete st.P.routes[id]; }
    renderAll(); draw(); say(Lx(`${id} route ${ok ? 'approved' : 'rejected'}.`, `Rota do ${id} ${ok ? 'aprovada' : 'rejeitada'}.`));
  }
  function finishRoutes() { const P = st.P; if (!P) return; const s = P.summary(); st.records.forEach(r => { if (r.kind === 'route' && !r.outcome) r.outcome = { result: 'rehearsal summary', fence_seen_share: s.perimeter_recent_share, detected: s.detected, intruders: s.intruders, wh_per_h: s.wh_per_h }; });
    if (st.takeover) toggleTakeover(false); st.pending.forEach(x => { if (!x.rec.outcome) x.rec.outcome = { result: 'rehearsal ended' }; }); st.pending = []; }
  function toggleTakeover(force) {
    const P = st.P; if (!P) return; const on = force == null ? !st.takeover : force;
    if (on && st.sel >= 0) {
      const R = P.robots[st.sel], pick = P.policy(st.sel); P.override[R.id] = { goal: null };
      st.takeover = { i: st.sel, rec: { schema: 'fsp.intervention/v1', label: 'SIM', kind: 'takeover', t_s: Math.round(P.t), robot: R.id, state: snapshot(), suggested: { action: 'policy_next', why: pick.why, to: [Math.round(P.S.nodeM[pick.v][0]), Math.round(P.S.nodeM[pick.v][1])] }, operator: { action: 'take_over', waypoints: [] }, outcome: null }, s0: P.summary() };
      say(Lx(`You control ${R.id}. Click the map or use the arrow keys on the map.`, `Controlas o ${R.id}. Clica no mapa ou usa as setas no mapa.`)); cv.focus({ preventScroll: true });
    } else if (st.takeover) {
      const tk = st.takeover, R = P.robots[tk.i], s1 = P.summary(); delete P.override[R.id];
      tk.rec.outcome = { result: 'handed back', after_s: Math.round(P.t - tk.rec.t_s), detected_during: s1.detected - tk.s0.detected, fence_seen_share_change: +((s1.perimeter_recent_share || 0) - (tk.s0.perimeter_recent_share || 0)).toFixed(3) };
      st.records.push(tk.rec); st.takeover = null; say(Lx(`${R.id} is back on its own.`, `O ${R.id} voltou a patrulhar sozinho.`));
    }
    renderAll(); draw();
  }
  function steerTo(x, y) { const P = st.P, tk = st.takeover; if (!P || !tk) return; const R = P.robots[tk.i]; const g = P.S.nearestNode(x, y); P.override[R.id] = { goal: g }; tk.rec.operator.waypoints.push([Math.round(P.S.nodeM[g][0]), Math.round(P.S.nodeM[g][1]), Math.round(P.t)]); draw(); }
  function steerDir(dx, dy) {
    const P = st.P, tk = st.takeover; if (!P || !tk) return; const R = P.robots[tk.i], S = P.S, ov = P.override[R.id], u = ov && ov.goal != null ? ov.goal : R.pos;
    let b = -1, bs = .3; for (const v of S.nbr[u]) { const mx = S.nodeM[v][0] - S.nodeM[u][0], my = S.nodeM[v][1] - S.nodeM[u][1], s = (mx * dx + my * dy) / Math.hypot(mx, my); if (s > bs) { bs = s; b = v; } }
    if (b >= 0) steerTo(S.nodeM[b][0], S.nodeM[b][1]);
  }
  function downloadLog() { save(`fsp-interventions-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.jsonl`, st.records.map(r => JSON.stringify(r)).join('\n') + '\n', 'application/x-ndjson'); say(Lx(`${st.records.length} records saved to your computer.`, `${st.records.length} registos guardados no teu computador.`)); }
  function nearestRobot(x, y) { const P = st.P; let b = -1, bd = P.S.W * .05; P.robots.forEach((R, i) => { const [a, c] = robotXY(R); const d = Math.hypot(a - x, c - y); if (d < bd) { bd = d; b = i; } }); return b; }
  function onKey(e) {
    const W = st.plan.map.width_m, k = e.key, stp = e.shiftKey ? 20 : 5;
    if (st.P && /^[1-9]$/.test(k) && +k <= st.P.robots.length) { st.sel = +k - 1; renderAll(); draw(); say(Lx(`Selected ${st.P.robots[st.sel].id}.`, `Selecionado ${st.P.robots[st.sel].id}.`)); e.preventDefault(); return; }
    if (st.takeover) { const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0] }[k]; if (d) { steerDir(...d); e.preventDefault(); e.stopPropagation(); return; } if (k === 'Escape') { toggleTakeover(false); e.preventDefault(); e.stopPropagation(); return; } }
    const mv = { ArrowUp: [0, -stp], ArrowDown: [0, stp], ArrowLeft: [-stp, 0], ArrowRight: [stp, 0] }[k];
    if (mv) { st.cursor = [Math.max(0, Math.min(W, st.cursor[0] + mv[0])), Math.max(0, Math.min(W, st.cursor[1] + mv[1]))]; draw(); e.preventDefault(); e.stopPropagation(); return; }
    if (k === 'Enter' || k === ' ') { act(st.cursor); e.preventDefault(); return; }
    if (!st.P && st.mode === 'full' && st.tool === 'perimeter') { if (k === 'Backspace') { st.plan.perimeter.pop(); st.closed = false; invalidate(); renderAll(); draw(); e.preventDefault(); } else if ((k === 'c' || k === 'C') && st.plan.perimeter.length >= 3) { st.closed = true; invalidate(); renderAll(); draw(); } }
    e.stopPropagation();
  }

  /* ---------- drawing ---------- */
  function robotXY(R) {
    const S = st.P.S, a = S.nodeM[R.prev], b = S.nodeM[R.pos]; if (reduceMotion || R.free_at <= R.dep_at) return b;
    const k = Math.max(0, Math.min(1, (st.P.t - R.dep_at) / (R.free_at - R.dep_at))); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  }
  function draw() {
    if (!st.open || !cv || !st.plan) return;
    const box = cv.parentElement.getBoundingClientRect(), side = Math.max(200, Math.floor(Math.min(box.width - 8, box.height - 44))), dpr2 = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(side * dpr2)) { cv.width = cv.height = Math.round(side * dpr2); cv.style.width = cv.style.height = side + 'px'; }
    const c = cx, W = st.plan.map.width_m, k = cv.width / W, X = x => x * k, p = st.plan;
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#0c1418'; c.fillRect(0, 0, cv.width, cv.height);
    if (st.mapImg) { c.globalAlpha = .9; c.drawImage(st.mapImg, 0, 0, cv.width, cv.height); c.globalAlpha = 1; }
    c.strokeStyle = 'rgba(238,243,244,.08)'; c.lineWidth = 1; c.beginPath(); for (let g = 0; g <= W; g += 20) { c.moveTo(X(g), 0); c.lineTo(X(g), cv.height); c.moveTo(0, X(g)); c.lineTo(cv.width, X(g)); } c.stroke();
    const G = Math.ceil(W / FPP.CFG.cell_m), cs = FPP.CFG.cell_m * k; c.fillStyle = 'rgba(255,107,91,.22)'; p.map.blocked.forEach(i => c.fillRect((i % G) * cs, Math.floor(i / G) * cs, cs + .5, cs + .5));
    const fs = Math.max(13, Math.round(13 * dpr2)); c.font = `600 ${fs}px Archivo, system-ui, sans-serif`;
    const P = st.P, S = P ? P.S : st.rec ? st.rec.site : null;
    /* perimeter: segments coloured by how long since a robot saw them */
    const poly = S ? S.poly : p.perimeter;
    if (poly.length) {
      c.lineWidth = 3 * dpr2; c.strokeStyle = 'rgba(143,227,207,.85)'; c.setLineDash(st.closed || S ? [] : [8 * dpr2, 6 * dpr2]); c.beginPath(); poly.forEach(([x, y], i) => i ? c.lineTo(X(x), X(y)) : c.moveTo(X(x), X(y))); if (st.closed || S) c.closePath(); c.stroke(); c.setLineDash([]);
      if (!S) poly.forEach(([x, y], i) => { c.fillStyle = i ? '#eef3f4' : '#e9b48d'; c.beginPath(); c.arc(X(x), X(y), 4.5 * dpr2, 0, 7); c.fill(); });
    }
    if (P) S.segs.forEach(([x, y], g) => { const a = (P.t - P.last_seen[g]) / FPP.CFG.max_stale_s; c.fillStyle = a < .5 ? '#ecebe7' : a < 1 ? '#e9b48d' : '#ee4b0f'; c.beginPath(); c.arc(X(x), X(y), 4 * dpr2, 0, 7); c.fill(); });
    if (S && !P) { c.fillStyle = 'rgba(238,243,244,.25)'; S.nodeM.forEach(([x, y]) => { c.fillRect(X(x) - 1, X(y) - 1, 2, 2); }); }
    /* suggested routes */
    if (st.rec && (!P || chosen() === st.rec.recommended)) Object.entries(st.rec.routes).forEach(([id, wps]) => { const ci = (+id.split('-')[1] - 1) % RCOL.length; c.strokeStyle = RCOL[ci]; c.globalAlpha = st.routesOk[id] === false ? .2 : .65; c.lineWidth = 2 * dpr2; c.setLineDash([6 * dpr2, 6 * dpr2]); c.beginPath(); FPP.routePath(st.rec.site, wps).forEach((u, i) => { const [x, y] = st.rec.site.nodeM[u]; i ? c.lineTo(X(x), X(y)) : c.moveTo(X(x), X(y)); }); c.closePath(); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; });
    /* docks and key spots */
    const docks = S ? S.docks.map(d => S.nodeM[d]) : p.docks.map(d => [d.x_m, d.y_m]);
    docks.forEach(([x, y]) => { c.fillStyle = '#0c1418'; c.strokeStyle = '#e9b48d'; c.lineWidth = 2 * dpr2; c.fillRect(X(x) - 9 * dpr2, X(y) - 9 * dpr2, 18 * dpr2, 18 * dpr2); c.strokeRect(X(x) - 9 * dpr2, X(y) - 9 * dpr2, 18 * dpr2, 18 * dpr2); c.fillStyle = '#e9b48d'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('⚡', X(x), X(y) + 1); });
    const keys = S ? S.keys.map(q => ({ ...q, x_m: q.x, y_m: q.y })) : p.key_spots;
    keys.forEach((q, j) => { const col = PCOL[q.preset], x = X(q.x_m), y = X(q.y_m), r = (7 + q.importance * 2) * dpr2;
      if (P) { const late = (P.t - P.key_seen[j]) / q.revisit_s; c.strokeStyle = late > 1 ? '#ee4b0f' : 'rgba(238,243,244,.5)'; c.lineWidth = 2 * dpr2; c.beginPath(); c.arc(x, y, r + 5 * dpr2, -Math.PI / 2, -Math.PI / 2 + 6.283 * Math.min(1, late)); c.stroke(); }
      c.fillStyle = col; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.fill();
      c.fillStyle = '#0a1014'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(q.importance), x, y + 1);
      c.fillStyle = '#eef3f4'; c.textAlign = 'left'; c.fillText(`${q.id} · ${presetT(q.preset)}`, x + r + 4 * dpr2, y - r); });
    /* alerts and robots */
    if (P) {
      P.intr.forEach(it => { if (!it.found || it.confirmed) return; const [x, y] = S.segs[it.seg]; const pulse = reduceMotion ? 1 : 1 + .25 * Math.sin(performance.now() / 180); c.strokeStyle = '#ee4b0f'; c.lineWidth = 2.5 * dpr2; c.beginPath(); c.arc(X(x), X(y), 14 * dpr2 * pulse, 0, 7); c.stroke(); });
      if (st.prompt) { const a = st.prompt.rec.alert; c.strokeStyle = '#ee4b0f'; c.setLineDash([4 * dpr2, 4 * dpr2]); c.lineWidth = 2 * dpr2; c.beginPath(); c.arc(X(a.x_m), X(a.y_m), 22 * dpr2, 0, 7); c.stroke(); c.setLineDash([]); }
      P.robots.forEach((R, i) => { const [x, y] = robotXY(R), col = RCOL[i % RCOL.length], rr = 9 * dpr2;
        if (R.type !== 'drone') { const rg = (R.T.kit.includes('camera') ? FPP.CFG.sensors.camera.range : 15) * k; c.fillStyle = col + '14'; c.beginPath(); c.arc(x * k, y * k, rg, 0, 7); c.fill(); }
        c.fillStyle = R.stranded ? '#5d6562' : col; c.strokeStyle = i === st.sel ? '#ffffff' : '#0a1014'; c.lineWidth = (i === st.sel ? 3 : 2) * dpr2; c.beginPath();
        if (R.type === 'drone') { c.moveTo(x * k, y * k - rr * 1.2); c.lineTo(x * k + rr, y * k + rr * .8); c.lineTo(x * k - rr, y * k + rr * .8); c.closePath(); } else if (R.type === 'overwatch') c.rect(x * k - rr, y * k - rr, rr * 2, rr * 2); else c.arc(x * k, y * k, rr, 0, 7);
        c.fill(); c.stroke(); c.fillStyle = '#0a1014'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(i + 1), x * k, y * k + 1);
        c.strokeStyle = R.bat / R.cap < .3 ? '#ee4b0f' : '#ecebe7'; c.lineWidth = 3 * dpr2; c.beginPath(); c.arc(x * k, y * k, rr + 4 * dpr2, -Math.PI / 2, -Math.PI / 2 + 6.283 * Math.max(0, R.bat / R.cap)); c.stroke();
        if (st.takeover && st.takeover.i === i) { c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.fillText(tr(Lx('operator', 'operador')), x * k + rr + 8 * dpr2, y * k); const g = P.override[R.id]; if (g && g.goal != null) { const [gx, gy] = S.nodeM[g.goal]; c.strokeStyle = '#ffffff'; c.setLineDash([3 * dpr2, 4 * dpr2]); c.beginPath(); c.moveTo(x * k, y * k); c.lineTo(X(gx), X(gy)); c.stroke(); c.setLineDash([]); } }
      });
      const active = P.events.filter(e => P.on(e.kind, e.rover)).map(e => e.kind).filter((v, i, a) => a.indexOf(v) === i);
      c.textAlign = 'left'; c.textBaseline = 'top'; c.fillStyle = 'rgba(8,14,18,.78)'; c.fillRect(8 * dpr2, 8 * dpr2, Math.min(cv.width - 16 * dpr2, 420 * dpr2), 30 * dpr2); c.fillStyle = '#eef3f4';
      c.fillText(`SIM · ${fmt(P.t / 60)} / ${fmt(P.horizon / 60)} min · ${famT(st.family)}${active.length ? ' · ' + active.join(', ') : ''}`, 16 * dpr2, 15 * dpr2);
    }
    /* keyboard cross */
    if (document.activeElement === cv && !st.takeover) { const [x, y] = st.cursor; c.strokeStyle = '#ffffff'; c.lineWidth = 2 * dpr2; c.beginPath(); c.moveTo(X(x) - 12 * dpr2, X(y)); c.lineTo(X(x) + 12 * dpr2, X(y)); c.moveTo(X(x), X(y) - 12 * dpr2); c.lineTo(X(x), X(y) + 12 * dpr2); c.stroke(); }
    /* legend strip */
    c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillStyle = 'rgba(8,14,18,.8)'; c.fillRect(0, cv.height - 46 * dpr2, cv.width, 46 * dpr2); c.fillStyle = '#c9d4d7';
    c.fillText(`${W} m · ${st.base === 'grid' ? tr(Lx('blank grid', 'grelha vazia')) : tr(SCN[st.base].name) + ' (SIM twin)'} · ${tr(Lx('red cells: blocked', 'células vermelhas: bloqueadas'))}`, 8 * dpr2, cv.height - 26 * dpr2);
    c.fillText(tr(Lx('fence: mint seen recently, amber ageing, coral stale', 'vedação: verde recente, âmbar a envelhecer, coral velha')), 8 * dpr2, cv.height - 7 * dpr2);
  }
  function staticText() { if (root && st.open) { renderAll(); draw(); } }
  return { open, close, tick, staticText, get isOpen() { return st.open; }, _st: st };
})();
/* ---------- UI strings ---------- */
const UI = {
  sub: { en: 'Simulated patrol sites and an on-demand planner', pt: 'Locais de patrulha simulados e um planeador a pedido' },
  planner: { en: 'Plan a site', pt: 'Planear um local' },
  plan: { en: 'Stack', pt: 'Stack' }, film: { en: 'Cinematic view', pt: 'Vista cinematográfica' },
  night: { en: 'Night', pt: 'Noite' }, dusk: { en: 'Dusk', pt: 'Ocaso' }, day: { en: 'Day', pt: 'Dia' },
  clear: { en: 'Clear', pt: 'Limpo' }, fog: { en: 'Fog', pt: 'Nevoeiro' }, rain: { en: 'Rain', pt: 'Chuva' }, full: { en: 'Full screen', pt: 'Ecrã inteiro' }, nofull: { en: 'Full screen is not available here', pt: 'O ecrã inteiro não está disponível aqui' }, lost: { en: 'The 3D view stopped. Reload the page to continue.', pt: 'A vista 3D parou. Recarrega a página para continuar.' }, camera: { en: 'Visible', pt: 'Visível' }, thermal: { en: 'Thermal', pt: 'Térmica' }, lidar: { en: 'LiDAR', pt: 'LiDAR' },
  view: { en: 'View', pt: 'Vista' }, time: { en: 'Time of day', pt: 'Hora do dia' }, sensorL: { en: 'Sensor', pt: 'Sensor' },
  note: { en: 'Simulation built for this proposal. Figures are illustrative, not test results.', pt: 'Simulação feita para esta proposta. Os valores são ilustrativos, não resultados de testes.' },
  loading: { en: 'Building the scene…', pt: 'A construir o cenário…' },
  prev: { en: 'Previous', pt: 'Anterior' }, next: { en: 'Next', pt: 'Seguinte' }, close: { en: 'Back to the demo', pt: 'Voltar à demo' },
  hint: { en: 'Drag to orbit · pinch or scroll to zoom', pt: 'Arrasta para rodar · aperta ou usa a roda para aproximar' },
  ir: { en: 'Night IR', pt: 'IV noturno' }, sound: { en: 'Sound', pt: 'Som' }, map: { en: 'Site map', pt: 'Mapa do local' },
  take: { en: 'Take control', pt: 'Assumir o controlo' }, driveR1: { en: 'Drive UGV-1', pt: 'Conduzir o UGV-1' }, flyD1: { en: 'Fly UAV-1', pt: 'Pilotar o UAV-1' },
  nosound: { en: 'Sound is not available in this browser', pt: 'O som não está disponível neste navegador' },
  soundOn: { en: 'Sound on. Headphones give the best sense of direction.', pt: 'Som ligado. Com auscultadores percebe-se melhor a direção.' },
  mapT: { en: 'Station · live map', pt: 'Station · mapa ao vivo' }
};
const PLAN = {
  title: { en: 'How this plugs into a robot stack', pt: 'Como isto encaixa numa pilha de robô' },
  lede: { en: 'A patrol-intelligence layer that sits beside a robot\'s own brain. It adds scenarios, labelled data and evidence, and replaces nothing the robot already runs. This is a design proposal: no field results yet.', pt: 'Uma camada de inteligência de patrulha ao lado do cérebro do próprio robô. Acrescenta cenários, dados rotulados e provas, e não substitui nada do que o robô já corre. É uma proposta de desenho: ainda sem resultados de campo.' },
  stack: [['FSP twin', { en: 'Digital twins of these four sites, an anomaly library, a patrol benchmark, and red-team agents that learn (see Training).', pt: 'Gémeos digitais destes quatro locais, uma biblioteca de anomalias, um benchmark de patrulha e agentes de red team que aprendem (ver Treino).' }],
    ['Robot brain', { en: 'On the robot, offline, within a small edge-computer budget: detection, change detection, thermal and night-IR inspection, alert triage. FSP supplies a per-site trained detector as a drop-in engine; the robot keeps its own code.', pt: 'No robô, offline, dentro do orçamento de um computador de bordo pequeno: deteção, deteção de mudanças, inspeção térmica e IV noturna, triagem de alertas. O FSP fornece um detetor treinado por local como motor de substituição; o robô mantém o seu código.' }],
    ['Station', { en: 'One operator, many robots: sightings arrive through the alert channel the robot already has, with a clip and a confidence score. Planned: an adapter that maps FSP events onto that alert message, no new ports.', pt: 'Um operador, muitos robôs: os avistamentos chegam pelo canal de alertas que o robô já tem, com um clipe e um grau de confiança. Planeado: um adaptador que mapeia os eventos FSP para essa mensagem de alerta, sem portas novas.' }]],
  sec: [
    [{ en: 'Why now', pt: 'Porquê agora' }, 'ul', [
      { en: 'Judgement fits on the robot: small physical-AI models are now built to run on Jetson-class edge computers (NVIDIA Cosmos 3 Edge).', pt: 'O juízo cabe no robô: modelos pequenos de IA física são agora feitos para correr em computadores de bordo tipo Jetson (NVIDIA Cosmos 3 Edge).' },
      { en: 'Signals cannot be assumed: GNSS jamming and spoofing hit about 123,000 flights over the Baltic in January to April 2025.', pt: 'Os sinais já não são garantidos: interferência e falsificação GNSS afetaram cerca de 123 000 voos no Báltico entre janeiro e abril de 2025.' },
      { en: 'Infrastructure is a target: the BKA recorded 321 suspected sabotage cases in Germany in 2025.', pt: 'A infraestrutura é um alvo: a BKA registou 321 casos suspeitos de sabotagem na Alemanha em 2025.' },
      { en: 'Money is moving: NATO allies agreed up to 1.5% of GDP for critical infrastructure and resilience by 2035; EU states named their critical entities under the CER Directive by 17 July 2026.', pt: 'O investimento está a mudar: os aliados da NATO acordaram até 1,5% do PIB para infraestruturas críticas e resiliência até 2035; os Estados da UE designaram as entidades críticas da Diretiva CER até 17 de julho de 2026.' },
      { en: 'Bodies got cheap: humanoids now start around $16,000, and one has been announced at $5,900.', pt: 'Os corpos ficaram baratos: humanoides a partir de cerca de 16 000 dólares, e um anunciado a 5 900.' }]],
    [{ en: 'Where it pays', pt: 'Onde compensa' }, 'ul', [
      { en: 'Critical sites: substations, energy and water sites patrolled under GPS or radio jamming, with alerts that explain themselves.', pt: 'Locais críticos: subestações, locais de energia e água patrulhados sob interferência GPS ou rádio, com alertas que se explicam.' },
      { en: 'Security: ports, logistics and data centres; explained alerts, one operator per fleet.', pt: 'Segurança: portos, logística e centros de dados; alertas explicados, um operador por frota.' },
      { en: 'Prevention: dawn surveys find heat under smoke; substations read on every round.', pt: 'Prevenção: voos ao amanhecer encontram calor sob o fumo; subestações lidas em cada ronda.' },
      { en: 'Exploration: every survey rebuilds terrain, fuel and access maps.', pt: 'Exploração: cada levantamento refaz mapas de terreno, combustível e acessos.' }]],
    [{ en: 'How it learns', pt: 'Como aprende' }, 'ol', [
      { en: 'Closed loop first: train in the twin with deliberate pushes off course, and gate on collision rate, not on scores from recorded frames.', pt: 'Primeiro o ciclo fechado: treinar no gémeo com desvios propositados, e aprovar pela taxa de colisões, não por notas em imagens gravadas.' },
      { en: 'A red team that learns: intruder agents and the patrol train against each other until the breach rate stops falling.', pt: 'Um red team que aprende: agentes intrusos e a patrulha treinam uns contra os outros até a taxa de intrusão deixar de descer.' },
      { en: 'Thousands of nights: randomise light, weather, surfaces and people; a world model repaints the geometry while physics stays exact.', pt: 'Milhares de noites: variar luz, tempo, superfícies e pessoas; um modelo do mundo repinta a geometria e a física continua exata.' },
      { en: 'Planned: events an operator marks are rebuilt in the twin, multiplied, and added to a regression suite. Field clips would join it once real ones exist (none yet).', pt: 'Planeado: os eventos que o operador marca são reconstruídos no gémeo, multiplicados e juntos a um conjunto de regressão. Os clipes de campo juntam-se quando existirem (ainda nenhum).' },
      { en: 'A larger teacher labels and a small student runs on the robot\'s edge computer. Planned: federated learning, so only weights leave a site.', pt: 'Um professor maior rotula e um aluno pequeno corre no computador de bordo do robô. Planeado: aprendizagem federada, para que só os pesos saiam de um local.' }]],
    [{ en: 'Proof of concept', pt: 'Prova de conceito' }, 'ol', [
      { en: 'Build the coastal and energy sites as twins in the FSP twin, with a wheeled UGV and a UAV.', pt: 'Construir os locais costeiro e energético como gémeos no FSP twin, com um UGV de rodas e um UAV.' },
      { en: 'Inject intrusions by land and water, open gates, hot spots, fire, fog, rain, jamming and spoofing.', pt: 'Injetar intrusões por terra e por mar, portões abertos, pontos quentes, fogo, nevoeiro, chuva, interferência e falsificação.' },
      { en: 'Measure detection rate, false alarms per hour, time to alert, longest unwatched spot (also during battery handovers), position error without GPS and closed-loop collisions.', pt: 'Medir taxa de deteção, falsos alarmes por hora, tempo até ao alerta, maior tempo sem vigia (também nas trocas por bateria), erro de posição sem GPS e colisões em ciclo fechado.' },
      { en: 'Run it on a partner\'s own UGV and UAV on site, offline, and compare with the twin. Sim and field numbers are always reported separately.', pt: 'Correr no UGV e no UAV de um parceiro no local, offline, e comparar com o gémeo. Os números de simulação e de campo são sempre reportados em separado.' }]],
    [{ en: 'Rules of operation', pt: 'Regras de operação' }, 'ul', [
      { en: 'No face recognition: detect that someone is there, not who. Staff carry a badge beacon.', pt: 'Sem reconhecimento facial: deteta que está alguém, não quem. O pessoal usa um crachá com emissor.' },
      { en: 'Robots observe, light up and speak; any action towards people is decided by an operator.', pt: 'Os robôs observam, iluminam e falam; qualquer ação sobre pessoas é decidida por um operador.' },
      { en: 'Video is kept only for incidents, under the site\'s retention rules.', pt: 'O vídeo só é guardado em incidentes, segundo as regras de retenção do local.' },
      { en: 'Biometric identification is among the most tightly regulated uses under the EU AI Act.', pt: 'A identificação biométrica está entre os usos mais regulados pelo AI Act da UE.' }]],
    [{ en: 'Data stays on site (design)', pt: 'Os dados ficam no local (desenho)' }, 'ul', [
      { en: 'Encrypted on the robot, with the key held in hardware', pt: 'Cifrado no robô, com a chave guardada em hardware' },
      { en: 'Trained on the site\'s own server; only model updates leave (federated learning)', pt: 'Treinado no servidor da instalação; só saem atualizações do modelo (aprendizagem federada)' },
      { en: 'Signed models, and remote wipe for a lost robot', pt: 'Modelos assinados, e apagamento remoto de um robô perdido' },
      { en: 'Incident evidence kept, with an access log', pt: 'Provas de incidentes guardadas, com registo de acessos' }]],
    [{ en: 'Not enough on its own', pt: 'Não chega sozinho' }, 'ul', [
      { en: 'Stripping coordinates: overlapping clips rebuild the layout. That is what SLAM does.', pt: 'Tirar coordenadas: clipes sobrepostos voltam a montar a planta. É o que o SLAM faz.' },
      { en: 'JEPA-style vectors: they can be partly inverted back into images.', pt: 'Vetores tipo JEPA: podem ser parcialmente revertidos em imagens.' },
      { en: 'Deleting all video: incidents need evidence.', pt: 'Apagar todo o vídeo: os incidentes precisam de prova.' }]],
    [{ en: 'To ask a robot-maker partner first', pt: 'Perguntar primeiro a um fabricante parceiro' }, 'ul', [
      { en: 'Which interfaces does the robot brain expose, and which cameras and range sensors does a patrol UGV carry (model, height, tilt)?', pt: 'Que interfaces expõe o cérebro do robô, e que câmaras e sensores de distância leva um UGV de patrulha (modelo, altura, inclinação)?' },
      { en: 'Can the planned open closed-loop harness host these patrol scenarios and metrics?', pt: 'O harness aberto de ciclo fechado que está planeado pode receber estes cenários e métricas de patrulha?' },
      { en: 'Which patrol failures do customers report today?', pt: 'Que falhas de patrulha reportam hoje os clientes?' },
      { en: 'Which operating rules do customers require?', pt: 'Que regras de operação exigem os clientes?' }]],
    [{ en: 'Still open', pt: 'Ainda em aberto' }, 'ul', [
      { en: 'Robot cybersecurity beyond GPS: lasers blinding cameras, tampering, attacks on the model', pt: 'Cibersegurança além do GPS: lasers a cegar câmaras, adulteração, ataques ao modelo' },
      { en: 'Endurance over months of heat, rain and salt air', pt: 'Resistência a meses de calor, chuva e ar salino' },
      { en: 'Standards and certification for robots around people', pt: 'Normas e certificação para robôs perto de pessoas' }]]
  ]
};

/* ---------- state ---------- */
function campaignSector(range, half) {
  const shape = new T.Shape();
  shape.moveTo(0, 0);
  const n = 28;
  for (let i = 0; i <= n; i++) {
    const a = -half + (2 * half) * i / n;
    shape.lineTo(Math.cos(a) * range, Math.sin(a) * range);
  }
  const geo = new T.ShapeGeometry(shape);
  geo.rotateX(-Math.PI / 2);
  return geo;
}
function campaignSample(path, dist) {
  const d = path.total > 0 ? dist % path.total : 0;
  let i = 1;
  while (i < path.cum.length - 1 && path.cum[i] < d) i++;
  const i0 = Math.max(0, i - 1);
  const span = (path.cum[i] - path.cum[i0]) || 1;
  const k = Math.min(1, Math.max(0, (d - path.cum[i0]) / span));
  const a = path.xy[i0], b = path.xy[Math.min(path.xy.length - 1, i)];
  return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k, yaw: Math.atan2(-(b[1] - a[1]), b[0] - a[0]) };
}
let packMode = { on: false, pack: null, fleet: null };
SCN.campaign = {
  id: 'campaign', fog: .0022, shadow: [0, 0, 150], lamps: [],
  name: { en: 'Recorded patrol', pt: 'Patrulha gravada' },
  desc: { en: 'SIM. Three rovers follow the learned policy recorded on a development site. The rule shipped. The other tabs are an illustration: those robots follow a script.', pt: 'SIM. Três rovers seguem a política aprendida gravada num local de desenvolvimento. A regra é que segue. Os outros separadores são uma ilustração: esses robôs seguem um guião.' },
  build() {
    const parent = G;
    slab(asphM(), 280, 280, 0, 0, 0, .04, 16);
    const cone = new T.Mesh(campaignSector(30, 55 * Math.PI / 180), new T.MeshBasicMaterial({ color: 0xf4f0e6, transparent: true, opacity: .22, depthWrite: false, side: T.DoubleSide }));
    cone.position.y = .25; cone.renderOrder = 2; parent.add(cone);
    const ring = new T.Mesh(new T.RingGeometry(44.2, 45.6, 96), new T.MeshBasicMaterial({ color: 0x17a398, transparent: true, opacity: .7, depthWrite: false, side: T.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = .18; parent.add(ring);
    this.cone = cone; this.ring = ring; this.paths = null; this.t = 0; this.user = false; this.camReady = false;
    this.ready = fetch('/sim/v23-telemetry.json', { credentials: 'omit' }).then(r => r.ok ? r.json() : null).then(data => {
      const seed = data && data.seeds && data.seeds[0];
      const map = seed && seed.summary && seed.summary.map;
      const tracks = seed && seed.summary && seed.summary.tracks;
      if (!map || !parent.parent) return;
      const cell = map.cell_m || 5, grid = map.grid || (map.obst || []).length || 48;
      const world = (x, y) => [(x + .5) * cell - grid * cell / 2, (y + .5) * cell - grid * cell / 2];
      const prev = G; G = parent;
      const boxes = [];
      (map.obst || []).forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
          if (row[x] !== '#') continue;
          const h = 4 + ((x * 17 + y * 9) % 6) * 1.5;
          const [wx, wz] = world(x, y);
          boxes.push(new T.BoxGeometry(cell * .92, h, cell * .92).translate(wx, h / 2, wz));
        }
      });
      if (boxes.length) put(X.mergeGeometries(boxes), mat('campBld', { color: 0x3c4440, roughness: .88 }), 0, 0, 0, .15);
      const fencePts = (map.segs || []).map(p => world(p[0], p[1]));
      if (fencePts.length > 2) {
        const a = fencePts[0], b = fencePts[fencePts.length - 1];
        if (a[0] !== b[0] || a[1] !== b[1]) fencePts.push(a);
        fence(fencePts, 2.2, cell);
      }
      (map.docks || []).forEach(p => { const [x, z] = world(p[0], p[1]); put(new T.CylinderGeometry(1.6, 1.7, .12, 20), mat('campDock', { color: 0x17a398, roughness: .5 }), x, .08, z, .3); });
      (map.keys || []).forEach(p => { const [x, z] = world(p[0], p[1]); put(new T.CylinderGeometry(.45, .45, .18, 12), mat('campKey', { color: 0xe39b1b, roughness: .45 }), x, .12, z, .3); });
      const follow = pts => {
        if (!pts || pts.length < 2) return null;
        const xy = pts.map(p => world(p[0], p[1]));
        const cum = [0];
        for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
        return { xy, cum, total: cum[cum.length - 1] || 1 };
      };
      this.paths = [0, 1, 2].map(i => follow(tracks[String(i)]));
      this.map = map;
      G = prev;
    }).catch(() => {});
  },
  enter() {
    this.t = 0; this.user = false; this.camReady = false;
    R1.g.visible = false; R2.g.visible = false; R3.g.visible = false; D1.g.visible = false;
    if (!this.bound) {
      this.bound = true;
      controls.addEventListener('start', () => { if (cur && cur.sc === SCN.campaign) SCN.campaign.user = true; });
    }
    cam.position.set(36, 54, 78); controls.target.set(0, 1, 0); controls.update();
  },
  exit() { R2.g.visible = false; R3.g.visible = false; D1.g.visible = true; },
  ambient() {},
  tick(dt) {
    if (packMode.on) return;
    if (!this.paths) return;
    this.t += dt;
    [R1, R2, R3].forEach((r, i) => {
      const path = this.paths[i];
      if (!path) { r.g.visible = false; return; }
      r.g.visible = true;
      const s = campaignSample(path, this.t * .5);
      placeRover(r, s.x, s.z, s.yaw);
    });
    if (!R1.g.visible) return;
    const lead = R1.g.position, yaw = R1.g.rotation.y;
    this.cone.position.set(lead.x, .25, lead.z); this.cone.rotation.y = yaw;
    this.ring.position.set(lead.x, .18, lead.z);
    if (this.user || drive.on) return;
    const pack = [R1, R2, R3].filter(r => r.g.visible);
    let cx = 0, cz = 0;
    pack.forEach(r => { cx += r.g.position.x; cz += r.g.position.z; });
    cx /= pack.length; cz /= pack.length;
    let span = 24;
    pack.forEach(r => { span = Math.max(span, Math.hypot(r.g.position.x - cx, r.g.position.z - cz)); });
    const dist = Math.max(48, span * 1.8);
    const dest = this.dest || (this.dest = new T.Vector3());
    const look = this.look || (this.look = new T.Vector3());
    dest.set(cx + dist * .45, dist * .38, cz + dist * .72);
    look.set(cx, 1.2, cz);
    if (!this.camReady) { cam.position.copy(dest); controls.target.copy(look); this.camReady = true; }
    else { cam.position.lerp(dest, .06); controls.target.lerp(look, .08); }
    controls.update();
  },
  beats: [{
    title: { en: 'Recorded patrol', pt: 'Patrulha gravada' },
    text: { en: 'SIM. Rover 0, rover 1 and rover 2 follow the learned track at 0.5 m/s. The pale wedge is the camera. The teal ring is hearing. Sites 100 to 139 are a development panel, not a sealed result. The sealed patrol panel is 2600 to 2899 and has not been opened. The other tabs are an illustration. Those robots follow a script.', pt: 'SIM. O rover 0, o rover 1 e o rover 2 seguem a trilha aprendida a 0,5 m/s. A cunha clara é a câmara. O anel verde é a audição. Os locais 100 a 139 são um painel de desenvolvimento, não um resultado selado. O painel selado é 2600 a 2899 e não foi aberto. Os outros separadores são uma ilustração. Esses robôs seguem um guião.' },
    ctrl: true,
  }],
};
const ORDER = [], SC_ORDER = ['campaign', 'port', 'energy', 'forest', 'airbase', 'lab'];
SC_ORDER.forEach(k => SCN[k].beats.forEach((b, i) => { b.id = `${k}-${i + 1}`; b.sc = SCN[k]; b.i = i; ORDER.push(b); }));
let cur = null, beatT = 0, simT = 0, pipOn = false, decideReady = false, decided = null, logLines = [], planOpen = false, busy = false, userSensor = 'camera';
const capEl = $('#cap'), ctlEl = $('#cap-ctl'), readEl = $('#cap-read'), planEl = $('#plan'), loadEl = $('#loading');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function logLine(t, txt, bad) { logLines.push({ t, txt, bad }); busLog(t, txt, bad); if (bad) auChime(true); const ol = ctlEl.querySelector('.log'); if (ol) fillLog(ol); }
function fillLog(ol) { ol.textContent = ''; logLines.forEach(l => { const li = el('li', l.bad ? 'a' : '', `00:${String(Math.floor(l.t)).padStart(2, '0')} · ${tr(l.txt)}`); ol.appendChild(li); }); }
function renderControls() {
  ctlEl.textContent = '';
  const list = cur && cur.controls ? cur.controls() : [];
  list.forEach(c => {
    if (c.k === 'seg') {
      const g = el('div', 'seg'); g.setAttribute('role', 'group');
      c.items.forEach(it => { const b = el('button', '', tr(it.l)); b.setAttribute('aria-pressed', String(c.get() === it.v)); b.addEventListener('click', () => { c.set(it.v); renderControls(); }); g.appendChild(b); });
      ctlEl.appendChild(g);
    } else if (c.k === 'range') {
      const lab = el('label', 'rng'); lab.appendChild(el('span', '', tr(c.l)));
      const inp = el('input'); inp.type = 'range'; inp.min = 0; inp.max = 100; inp.value = Math.round(c.get() * 100);
      inp.addEventListener('input', () => c.set(+inp.value / 100));
      lab.appendChild(inp); const e = el('span', 'ends'); e.appendChild(el('span', '', tr(c.ends[0]))); e.appendChild(el('span', '', tr(c.ends[1]))); lab.appendChild(e); ctlEl.appendChild(lab);
    } else if (c.k === 'btn') {
      const b = el('button', 'btn', tr(c.l)); b.addEventListener('click', c.on); ctlEl.appendChild(b);
    } else if (c.k === 'legend') {
      const g = el('div', 'legend'); c.items.forEach(it => { const s = el('span'); const i = el('i'); i.style.background = it.c; s.appendChild(i); s.appendChild(document.createTextNode(tr(it.l))); g.appendChild(s); }); ctlEl.appendChild(g);
    } else if (c.k === 'funnel') {
      const g = el('div', 'funnel'), st = c.stage(), max = c.rows[0][1];
      c.rows.forEach(([l, n], i) => { const r = el('div', 'frow' + (i > st ? ' dim' : '') + (i === c.rows.length - 1 ? ' last' : '')); r.appendChild(el('span', '', tr(l))); r.appendChild(el('b', '', String(n))); const bar = el('div', 'bar'), f = el('span'); f.style.width = (n / max * 100) + '%'; bar.appendChild(f); r.appendChild(bar); g.appendChild(r); });
      ctlEl.appendChild(g);
    } else if (c.k === 'log') {
      const ol = el('ol', 'log'); fillLog(ol); ctlEl.appendChild(ol);
    } else if (c.k === 'decide') {
      if (!decideReady) return;
      const g = el('div', 'decide');
      c.items.forEach((it, i) => { const b = el('button', '', tr(it.l)); b.setAttribute('aria-pressed', String(decided === i)); b.addEventListener('click', () => { decided = i; busLabel(it.l); renderControls(); }); g.appendChild(b); });
      ctlEl.appendChild(g);
      if (decided != null) ctlEl.appendChild(el('p', 'out', tr(c.items[decided].out)));
    }
  });
  ctlEl.hidden = !ctlEl.childElementCount;
}
function renderRead() {
  const rows = cur && cur.read ? cur.read() : null;
  readEl.hidden = !rows;
  renderAnalytics(rows);
  if (!rows) return;
  if (readEl.childElementCount !== rows.length) { readEl.textContent = ''; rows.forEach(() => { const d = el('div'); d.appendChild(el('span', 'k')); d.appendChild(el('span', 'v')); readEl.appendChild(d); }); }
  rows.forEach(([k, v, bad], i) => { const d = readEl.children[i]; d.children[0].textContent = tr(k); d.children[1].textContent = tr(v); d.children[1].classList.toggle('bad', !!bad); });
}
/* ---------- live session analytics: only numbers the sim already computes ----------
   Session totals come from the sim's own event bus (BUS: events, alerts, operator
   labels, scenes run) and the sim clock. The stale-spot tile reuses the current
   scene's own read() row when that scene tracks one (port: "Longest unvisited",
   airbase: "Longest unwatched stretch of fence") and shows – elsewhere. The chart
   is a 2-minute sparkline of events/alerts per second, drawn with the same plain
   2D-canvas primitives (dpr-aware sizing, mint/coral palette) as the planner's
   draw(). Nothing here is invented or assumed. */
const anEl = $('#analytics'), anChart = $('#an-chart');
const AN = { hist: [], lastT: -1 };   /* one sample per sim-second: {t, events, alerts}, last 120 s */
function anSet(id, txt) { const e = document.getElementById(id); if (e && e.textContent !== txt) e.textContent = txt; }
function anSample() {
  if (simT - AN.lastT < 1) return;
  AN.lastT = simT;
  AN.hist.push({ t: simT, e: BUS.events, a: BUS.alerts });
  if (AN.hist.length > 120) AN.hist.splice(0, AN.hist.length - 120);
}
function anDraw() {
  if (!anChart || !anChart.clientWidth) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(anChart.clientWidth * dpr), H = Math.round(48 * dpr);
  if (anChart.width !== W || anChart.height !== H) { anChart.width = W; anChart.height = H; }
  const c = anChart.getContext('2d');
  c.clearRect(0, 0, W, H);
  const h = AN.hist;
  if (h.length < 2) return;
  const ev = [], al = [];
  for (let i = 1; i < h.length; i++) { const dt = Math.max(1e-9, h[i].t - h[i - 1].t); ev.push((h[i].e - h[i - 1].e) / dt); al.push((h[i].a - h[i - 1].a) / dt); }
  const mx = Math.max(1, ...ev, ...al), X = i => 2 * dpr + i / Math.max(1, ev.length - 1) * (W - 4 * dpr), Y = v => H - 4 * dpr - v / mx * (H - 10 * dpr);
  c.strokeStyle = 'rgba(238,243,244,.14)'; c.lineWidth = dpr; c.beginPath(); c.moveTo(0, H - 4 * dpr); c.lineTo(W, H - 4 * dpr); c.stroke();
  const line = (arr, col) => { c.strokeStyle = col; c.lineWidth = 1.6 * dpr; c.beginPath(); arr.forEach((v, i) => i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v))); c.stroke(); };
  line(ev, '#8fe3cf'); line(al, '#ee4b0f');
}
function renderAnalytics(rows) {
  if (!anEl) return;
  anSample();
  const mm = Math.floor(simT / 60), ss = Math.floor(simT % 60);
  anSet('an-title', tr({ en: 'Live analytics', pt: 'Análise ao vivo' }));
  anSet('an-time', mm + ':' + String(ss).padStart(2, '0'));
  anSet('an-time-lbl', tr({ en: 'sim time', pt: 'tempo sim' }));
  anSet('an-events', String(BUS.events));
  anSet('an-events-lbl', tr({ en: 'events', pt: 'eventos' }));
  anSet('an-alerts', String(BUS.alerts));
  anSet('an-alerts-lbl', tr({ en: 'alerts', pt: 'alertas' }));
  anSet('an-labels', String(BUS.labels));
  anSet('an-labels-lbl', tr({ en: 'labels', pt: 'rótulos' }));
  anSet('an-beats', String(BUS.beats));
  anSet('an-beats-lbl', tr({ en: 'scenes run', pt: 'cenas corridas' }));
  /* longest unwatched / unvisited: match on the scene's English key, so the tile
     works in either language and stays silent on scenes that do not track it */
  const stale = (rows || []).find(([k]) => /unvisited|unwatched/i.test(k && typeof k === 'object' ? (k.en || '') : String(k)));
  anSet('an-stale', stale ? tr(stale[1]) : '–');
  anSet('an-stale-lbl', stale ? tr(stale[0]) : tr({ en: 'Longest unwatched', pt: 'Mais tempo sem vigia' }));
  anSet('an-note', tr({ en: 'This session only. The posted route is on the record.', pt: 'Só esta sessão. A rota publicada está no registo.' }));
  anDraw();
}
function renderCaption() {
  if (!cur) return;
  $('#cap-sc').textContent = tr(cur.sc.name);
  const d = $('#cap-desc'); d.textContent = tr(cur.sc.desc); d.hidden = cur.i !== 0;
  $('#cap-title').textContent = tr(cur.title);
  $('#cap-text').textContent = tr(cur.text);
  $('#cap-note').textContent = tr(cur.note || UI.note);
  paintPack();
  const dots = $('#dots'); dots.textContent = '';
  cur.sc.beats.forEach((b, i) => { const x = el('button', 'dot'); x.setAttribute('aria-label', tr(b.title)); x.setAttribute('aria-current', String(b === cur)); x.addEventListener('click', () => nav(b.id)); dots.appendChild(x); });
  $$('#tabs button').forEach(b => b.setAttribute('aria-current', String(planOpen ? b.dataset.go === 'plan' : b.dataset.go === cur.sc.id)));
  { const tb = $('#tabs'), ct = tb.querySelector('[aria-current=true]'); if (ct && tb.scrollWidth > tb.clientWidth) tb.scrollLeft = ct.offsetLeft - (tb.clientWidth - ct.offsetWidth) / 2; }
  renderControls(); renderRead();
}
function renderStatic() {
  document.documentElement.lang = lang === 'pt' ? 'pt-PT' : 'en';
  $('#brand-sub').textContent = tr(UI.sub);
  $$('[data-i18n]').forEach(e => { e.textContent = tr(UI[e.dataset.i18n]); });
  $$('[data-i18n-l]').forEach(e => { const t = tr(UI[e.dataset.i18nL]); e.setAttribute('aria-label', t); e.title = t; });
  $('#map-t').textContent = tr(UI.mapT); driveUI();
  $('#hud-b').textContent = tr({ en: '✓ Offline · ✓ On-board AI', pt: '✓ Offline · ✓ IA a bordo' });
  $('#pip-t').textContent = tr({ en: 'UAV-1 · drone camera', pt: 'UAV-1 · câmara do drone' });
  $$('#tabs button').forEach(b => { b.textContent = b.dataset.go === 'plan' ? tr(UI.plan) : b.dataset.go === 'planner' ? tr(UI.planner) : tr(SCN[b.dataset.go].name); });
  $('#prev').setAttribute('aria-label', tr(UI.prev)); $('#next').setAttribute('aria-label', tr(UI.next));
  $$('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  LBL.forEach(L => { L.sp.textContent = tr(L.text); });
  const p = $('#plan-body'); p.textContent = '';
  p.appendChild(el('h1', '', tr(PLAN.title))); p.appendChild(el('p', 'lede', tr(PLAN.lede))); stackBuild(p);
  const st = el('div', 'stack'); PLAN.stack.forEach(([n, d]) => { const c = el('div', 'layer'); c.appendChild(el('h2', '', n)); c.appendChild(el('p', '', tr(d))); st.appendChild(c); }); p.appendChild(st);
  const gr = el('div', 'grid'); PLAN.sec.forEach(([h, kind, items]) => { const s = el('section'); s.appendChild(el('h2', '', tr(h))); const l = el(kind); items.forEach(it => l.appendChild(el('li', '', tr(it)))); s.appendChild(l); gr.appendChild(s); }); p.appendChild(gr);
  hudText();
  renderCaption();
  PLN.staticText();
}

/* ---------- navigation ---------- */
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
function buildScenario(sc) {
  sc.group = new T.Group(); scene.add(sc.group); G = sc.group; seed = sc.id.length * 977 + 13;
  sc.build(); G = null;
  terrainize(sc);
  if (sensor === 'thermal') swapThermal(sc.group, true);
}
function enterScenario(sc) {
  sc.group.visible = sensor !== 'lidar';
  scene.fog.density = sc.fog + wxFog(); setWet(weather === 'rain');
  shadowBounds(...sc.shadow);
  sceneLamps = sc.lamps || [];
  PER.g.visible = false; HOST.g.visible = false; D1.flying = false;
  sc.enter();
  applyTod();
  if (sensor === 'lidar') { lidarPrep(sc); lidarReset(); }
}
function openPlan(on) {
  if (on === planOpen) return;
  if (on && drive.on) driveExit();
  planOpen = on; planEl.hidden = !on; capEl.hidden = on; document.body.classList.toggle('planning', on);
  controls.autoRotate = on && !reduceMotion; pipOn = false;
  if (cur) {
    if (on) { if (active === pov) setPOV(false); detEl.style.display = 'none'; const o = cur.sc.overview; if (o) fly(o[0], o[1], 2.2); }
    else { if (cur.pov) setPOV(true); else if (cur.cam) fly(cur.cam[0], cur.cam[1], 1.8); }
  }
  $$('#tabs button').forEach(b => b.setAttribute('aria-current', String(on ? b.dataset.go === 'plan' : cur && b.dataset.go === cur.sc.id)));
  layout();
}
async function go(id) {
  if (busy) return;
  if (drive.on) driveExit();
  if (id.startsWith('planner')) {   /* on-demand planner over a twin site or a blank grid (q-planner.js) */
    const want = id.split('-')[1] || (cur ? cur.sc.id : 'port');
    if (planOpen) openPlan(false);
    if (want !== 'grid' && (!cur || cur.sc.id !== want)) { if (PLN.isOpen) PLN.close(); await go(want + '-1'); }
    if (location.hash.slice(1) === id) PLN.open(want); return;
  }
  if (PLN.isOpen) PLN.close();
  if (id === 'plan') { if (!cur) await go('port-1'); openPlan(true); return; }
  const b = ORDER.find(o => o.id === id) || ORDER.find(o => o.id === id + '-1') || ORDER[0];
  if (planOpen) openPlan(false);
  if (cur === b) return;
  busy = true;
  const change = !cur || cur.sc !== b.sc;
  if (cur) { cur.exit && cur.exit(); pipOn = false; spot.intensity = 0; beam.visible = false; detEl.style.display = 'none'; }
  if (change) {
    if (cur) { cur.sc.exit(); cur.sc.group.visible = false; }
    if (!b.sc.group) { loadEl.textContent = tr(UI.loading); loadEl.hidden = false; await nextFrame(); await nextFrame(); buildScenario(b.sc); loadEl.hidden = true; }
    cur = b; enterScenario(b.sc);
  }
  cur = b; beatT = 0; logLines = []; decideReady = false; decided = null; busBeat();
  setPOV(!!b.pov);
  b.enter && b.enter();
  setSensor(b.sensor || userSensor);
  if (b.pov) povUpdate(); else if (b.cam) fly(b.cam[0], b.cam[1], change ? 2.6 : 1.9);
  renderCaption(); layout();
  capEl.scrollTop = 0;
  busy = false;
  const want = location.hash.slice(1); if (want && want !== b.id && want !== b.sc.id) go(want);
}
function nav(id) { if (location.hash.slice(1) === id) go(id); else location.hash = id; }
function step(k) { if (!cur) return; const i = ORDER.indexOf(cur); nav(ORDER[(i + k + ORDER.length) % ORDER.length].id); }
function restartBeat() { if (!cur) return; cur.exit && cur.exit(); beatT = 0; logLines = []; decideReady = false; decided = null; pipOn = false; spot.intensity = 0; beam.visible = false; cur.enter && cur.enter(); renderCaption(); }
window.addEventListener('hashchange', () => go(location.hash.slice(1)));
$$('#tabs button').forEach(b => b.addEventListener('click', () => nav(b.dataset.go === 'plan' || b.dataset.go === 'planner' ? b.dataset.go : b.dataset.go + '-1')));
$('#prev').addEventListener('click', () => step(-1));
$('#next').addEventListener('click', () => step(1));
$('#plan-close').addEventListener('click', () => nav(cur ? cur.id : 'port-1'));
window.addEventListener('keydown', e => { if (PLN.isOpen || drive.on || (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) return; if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'Escape' && planOpen) nav(cur.id); });
$$('[data-tod]').forEach(b => b.addEventListener('click', () => { setTod(b.dataset.tod); $$('[data-tod]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
$$('[data-sensor]').forEach(b => b.addEventListener('click', () => { userSensor = b.dataset.sensor; setSensor(userSensor); renderControls(); }));
$$('[data-wx]').forEach(b => b.addEventListener('click', () => { weather = b.dataset.wx; $$('[data-wx]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); if (cur) scene.fog.density = cur.sc.fog + wxFog(); setWet(weather === 'rain'); rainLines.visible = weather === 'rain' && sensor !== 'lidar'; applyTod(); bakeEnv(); }));
$('#fullb').addEventListener('click', () => { const d = document; try { const p = d.fullscreenElement ? d.exitFullscreen() : d.documentElement.requestFullscreen(); if (p && p.catch) p.catch(() => toast(UI.nofull)); } catch (e) { toast(UI.nofull); } });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); loadEl.hidden = false; loadEl.textContent = tr(UI.lost); });
$$('[data-lang]').forEach(b => b.addEventListener('click', () => { lang = b.dataset.lang; try { localStorage.setItem('fsp-lang', lang); } catch (e) { /* storage unavailable */ } renderStatic(); }));
$('#viewb').addEventListener('click', () => { const v = $('#view'); const on = !v.classList.contains('open'); v.classList.toggle('open', on); $('#viewb').setAttribute('aria-expanded', String(on)); });
$('#cap-min').addEventListener('click', () => { const on = !capEl.classList.contains('min'); capEl.classList.toggle('min', on); $('#cap-min').setAttribute('aria-expanded', String(!on)); });

/* ---------- layout, render, loop ---------- */
function layout() {
  W = Math.max(1, stage.clientWidth); H = Math.max(1, stage.clientHeight);
  renderer.setSize(W, H, false); composer.setSize(W, H);
  let ox = 0, oy = 0;
  if (!planOpen && !capEl.hidden) {
    const r = capEl.getBoundingClientRect();
    if (mq.matches) { const top = $('#top').getBoundingClientRect().bottom; oy = H / 2 - (top + (H - r.height)) / 2; }
    else ox = -Math.min(200, (r.width + 20) / 2);
  }
  for (const c of [cam, pov]) { c.aspect = W / H; if (ox || oy) c.setViewOffset(W, H, ox, oy, W, H); else c.clearViewOffset(); c.updateProjectionMatrix(); }
  pov.fov = POVCFG.hfov ? 2 * Math.atan(Math.tan(POVCFG.hfov * Math.PI / 360) / (W / H)) * 180 / Math.PI : (W / H < 1 ? 70 : 56); pov.updateProjectionMatrix();
}
const layoutObserver = new ResizeObserver(() => layout());
layoutObserver.observe(stage); layoutObserver.observe(capEl);
function render() {
  if (MAPV.want && cur && !busy) mapSnap();
  rpass.camera = active; if (gtao) gtao.camera = active;
  lookBegin(); composer.render(); lookEnd();
  pipEl.style.display = pipOn ? 'block' : 'none';
  if (pipOn) {
    const r = pipEl.getBoundingClientRect(), s = stage.getBoundingClientRect();
    const x = r.left - s.left + 1, y = s.bottom - r.bottom + 1, w = r.width - 2, h = r.height - 2;
    if (w > 20 && h > 10) {
      dcam.aspect = w / h; dcam.updateProjectionMatrix();
      renderer.shadowMap.autoUpdate = false; renderer.setScissorTest(true); renderer.setScissor(x, y, w, h); renderer.setViewport(x, y, w, h);
      renderer.render(scene, dcam);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.shadowMap.autoUpdate = true;
    }
  }
}
function setDpr(v) { dpr = v; renderer.setPixelRatio(v); composer.setPixelRatio(v); layout(); }
function paintPack() {
  const btn = $('#pack-run'), tag = $('#pack-tag'), line = $('#pack-line'), sim = $('#sim-tag');
  if (line) line.textContent = (packMode.pack && packMode.pack.line) || (window.FSPPack ? FSPPack.standing : line.textContent);
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(!!packMode.on));
  const man = packMode.pack && packMode.pack.manifest;
  const sha = man && man.files ? (man.files['rule.json'] || '') : '';
  if (tag) tag.textContent = man ? (man.run_id + ' · ' + sha) : '';
  if (sim) sim.textContent = packMode.on && man ? ('SIM · ' + man.run_id + ' · ' + sha.slice(0, 12)) : 'SIM';
  if (packMode.on && cur && packMode.pack) {
    const playing = packMode.pack.ok ? 'Patrol with the shipped rule. The recorded tracks and the illustration script are the other position of this switch.' : packMode.pack.line;
    $('#cap-desc').hidden = false;
    $('#cap-desc').textContent = 'SIM. ' + playing;
    $('#cap-text').textContent = playing + ' ' + packMode.pack.line;
  }
}
function packGraph() {
  if (!packMode.pack || !packMode.pack.ok || !cur) return null;
  if (cur.sc.id === 'campaign' && cur.sc.map) {
    const map = cur.sc.map, cell = map.cell_m || 5, grid = map.grid || 48;
    const world = (x, y) => [(x + .5) * cell - grid * cell / 2, (y + .5) * cell - grid * cell / 2];
    const pts = [];
    (map.docks || []).forEach(p => pts.push(world(p[0], p[1])));
    if (!pts.length && map.segs && map.segs.length) pts.push(world(map.segs[0][0], map.segs[0][1]));
    (map.segs || []).forEach((p, i) => { if (i % 4 === 0) pts.push(world(p[0], p[1])); });
    return pts.length > 2 ? FSPPack.fromPoints(pts) : null;
  }
  const sites = packMode.pack.routes && packMode.pack.routes.sites;
  return sites ? sites[cur.sc.id] || null : null;
}
function packReset(graph) {
  const n = cur && cur.sc.id === 'campaign' ? 3 : 1;
  const robots = [R1, R2, R3].slice(0, n);
  const segs = graph.segs.length;
  packMode.fleet = robots.map((rover, i) => {
    const pos = Math.min(graph.nodes.length - 1, Math.floor(i * graph.nodes.length / n));
    const node = graph.nodes[pos];
    placeRover(rover, node.x, node.z, 0);
    rover.g.visible = true;
    return { rover: rover, pos: pos, goal: pos, bat_wh: 100, returning: [], target: null, last_seen: Array(segs).fill(0), t: i * 40, targets: {} };
  });
  [R2, R3].forEach((r, i) => { if (i + 1 >= n) r.g.visible = false; });
  D1.g.visible = false; PER.g.visible = false;
}
function packDrive(dt) {
  const graph = packGraph();
  if (!graph) return;
  if (!packMode.fleet || packMode.fleetSite !== cur.sc.id) { packMode.fleetSite = cur.sc.id; packReset(graph); }
  const shared = {};
  packMode.fleet.forEach((s, i) => { if (s.target != null) shared[i] = s.target; });
  packMode.fleet.forEach(s => {
    s.t += dt;
    const node = graph.nodes[s.goal];
    const dx = node.x - s.rover.g.position.x, dz = node.z - s.rover.g.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.8) {
      s.pos = s.goal;
      graph.segs.forEach(seg => { if (seg.seen_from.indexOf(s.pos) >= 0) s.last_seen[seg.id] = s.t; });
      const decision = FSPPack.decide(graph, { rover: packMode.fleet.indexOf(s), pos: s.pos, bat_wh: s.bat_wh, t: s.t, last_seen: s.last_seen, key_seen: [], returning: s.returning, targets: shared, cues: [], target: s.target });
      s.returning = decision.returning;
      s.target = decision.target;
      s.goal = decision.next;
      if (s.goal === s.pos && graph.nodes[s.pos].charger) s.bat_wh = Math.min(graph.battery_wh, s.bat_wh + 4 * dt);
    } else {
      const step = Math.min(dist, 0.5 * dt);
      const yaw = Math.atan2(-dz, dx);
      placeRover(s.rover, s.rover.g.position.x + dx / dist * step, s.rover.g.position.z + dz / dist * step, yaw);
      s.bat_wh = Math.max(0, s.bat_wh - step * 0.05);
    }
  });
  if (!packMode.held && !drive.on) {
    let cx = 0, cz = 0;
    packMode.fleet.forEach(s => { cx += s.rover.g.position.x; cz += s.rover.g.position.z; });
    cx /= packMode.fleet.length; cz /= packMode.fleet.length;
    let span = 18;
    packMode.fleet.forEach(s => { span = Math.max(span, Math.hypot(s.rover.g.position.x - cx, s.rover.g.position.z - cz)); });
    const dist = Math.max(28, span * 1.6);
    const dest = packMode.dest || (packMode.dest = new T.Vector3());
    const look = packMode.look || (packMode.look = new T.Vector3());
    dest.set(cx + dist * .45, dist * .42, cz + dist * .7);
    look.set(cx, 1, cz);
    cam.position.lerp(dest, .05);
    controls.target.lerp(look, .08);
    controls.update();
  }
}
const clock = new T.Clock();
let rt = 0, perfT = 0, perfN = 0, perfAcc = 0, started = false;
function loop() {
  requestAnimationFrame(loop);
  const raw = clock.getDelta(), dt = Math.min(raw, .05);
  if (PLN.isOpen) { PLN.tick(dt); return; }   /* the planner is 2D: the 3D view rests while it is open */
  simT += dt; beatT += dt;
  if (todK < 1) { todK = Math.min(1, todK + dt / 1.4); lerpTod(ease(todK)); if (todK >= 1) bakeEnv(); }
  tweenStep(dt);
  if (!tw.on && active === cam && !drive.on) controls.update(dt);
  if (cur && !busy) {
    if (sensor === 'thermal') thU.uFog.value = scene.fog.density * .45;
    if (packMode.on && packMode.pack && packMode.pack.ok && !drive.on && !planOpen) packDrive(dt);
    else {
      if ((!cur.ctrl || drive.on) && !(drive.on && drive.who === 'R1')) cur.sc.ambient(dt);
      if (cur.sc.tick) cur.sc.tick(dt);
      if (cur.update && !drive.on) cur.update(dt, beatT);
    }
    if (drive.on) driveStep(dt);
    if (cur.sc.seaU) { cur.sc.seaU.value = simT; cur.sc.seaMat.normalMap.offset.set(simT * .004, simT * .0025); }
  }
  if (active === pov) povUpdate();
  worldStep(dt); landStep(dt);
  R1.lidar.rotation.y += dt * 9; R2.lidar.rotation.y += dt * 9; R3.lidar.rotation.y += dt * 9;
  for (const d of [D1, HOST]) if (d.g.visible) d.blades.forEach((b, i) => { b.rotation.y += (d.flying || d === HOST ? 70 : 0) * dt * (i % 2 ? 1 : -1); });
  blinkers.forEach((b, i) => { b.visible = Math.sin(simT * 2.2 + i * 1.3) > .25; });
  ringsStep(dt);
  if (sensor === 'lidar' && cur && !busy) lidarStep(cur.sc === SCN.forest && cur.i === 0 ? SCN.forest.smokeK : weather === 'fog' ? .25 : 0);
  if (rainLines.visible) { rainU.uT.value = simT; rainU.uCam.value.copy(active.position); }
  skyG.position.copy(active.position);
  finish.uniforms.uTime.value = simT % 100;
  updateLabels(); audioStep(); mapStep(dt); busTick(dt); realStep(dt); reflectStep();
  if ((rt += dt) > .25) { rt = 0; renderRead(); driveTel(); }
  render();
  if (!started) { started = true; loadEl.hidden = true; }
  if (raw < .25) { perfAcc += raw; perfN++; perfT += raw; }
  if (perfT > 2.5) {
    const avg = perfAcc / perfN;
    if (avg > 1 / 38 && dpr > 1) setDpr(Math.max(1, dpr - .25));
    else if (avg > 1 / 34 && gtao && gtao.enabled) { aoKilled = true; gtao.enabled = false; }
    else if (avg < 1 / 57 && dpr < DPR_MAX) setDpr(Math.min(DPR_MAX, dpr + .25));
    perfT = perfAcc = perfN = 0;
  }
}

/* ---------- init ---------- */
setTod('dusk', true);
$$('[data-tod]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.tod === 'dusk')));
$$('[data-wx]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.wx === 'clear')));
const rl = (t, r, sc, notIn) => { const L = label(t, r.g, sc, 'small', r === D1 ? 1.4 : r === HUM ? 1.7 : 2.7); L.notPov = r === R1; L.notIn = notIn; L.robot = true; return L; };
rl('UGV-1', R1, ['port*', 'energy*', 'forest*', 'airbase*', 'lab*'], ['port-4', 'airbase-4', 'lab-1']); rl('Rover 0', R1, ['campaign*']); rl('UGV-2', R2, ['airbase*', 'lab-5'], ['airbase-4']); rl('Rover 1', R2, ['campaign*']); rl('Rover 2', R3, ['campaign*']); rl('G1', HUM, ['lab-5']); rl('UAV-1', D1, ['port*', 'energy*', 'forest*', 'airbase*', 'lab*']);
renderStatic(); layout();
const packBtn = $('#pack-run');
if (packBtn && window.FSPPack) {
  FSPPack.load(new URL('packs/v23/', location.href).href).then(pack => { packMode.pack = pack; paintPack(); }).catch(() => { paintPack(); });
  packBtn.addEventListener('click', () => {
    if (!packMode.pack || !packMode.pack.ok) { packMode.on = false; paintPack(); return; }
    packMode.on = !packMode.on;
    packMode.fleet = null;
    if (!packMode.on) restartBeat();
    paintPack();
  });
  controls.addEventListener('start', () => { packMode.held = true; });
}
go(location.hash.slice(1) || 'campaign-1').then(() => { loop(); });
/* ---------- batch API: lets a script (gym/make_dataset.py) capture labelled data without clicking ---------- */
window.fspBatch = {
  version: 2,
  beats: () => ORDER.map(b => ({ id: b.id, site: b.sc.id, pov: !!b.pov })),
  /* camera profiles: the camera is a per-robot parameter, never a constant. h = lens height (m), fwd = offset ahead of the rover (m), lookH = aim height (m), hfov = horizontal field of view (deg) or null for the default.
     All values are ASSUMED until a real robot publishes its own measured profile. */
  cams: { fsp: { fwd: .78, h: .52, lookH: .9, hfov: null },
          'low-019': { fwd: .86, h: .19, lookH: .19, hfov: 90 },
          'low-025-rgbd': { fwd: .86, h: .25, lookH: .2, hfov: 79.2 },
          'tall-060': { fwd: .78, h: .6, lookH: .9, hfov: 90 } },
  profile(cam) { const c = this.cams[cam]; if (!c) throw new Error('unknown camera profile "' + cam + '"; use one of ' + Object.keys(this.cams).join(', ')); return c; },
  async capture({ beat, seed = 1, frames = 4, pairs = true, robot = true, faults = true, cam = 'fsp', extras = false } = {}) {
    if (beat && (!cur || cur.id !== beat)) { await go(beat); await simWait(1.5); }
    while (busy || GT.busy) await frameWait();
    Object.assign(POVCFG, { jit: 0, roll: 0 }, this.profile(cam)); layout();
    if (robot) { setPOV(true); povUpdate(); }
    DR.faults = !!faults; DR.extras = !!extras; drApply(seed >>> 0); await simWait(1.0);
    GT.frames = Math.max(1, Math.min(24, frames | 0)); GT.pairs = !!pairs;
    await gtCapture();
    if (!GT.blob) throw new Error('capture failed');
    const b64 = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(GT.blob); });
    return { name: GT.name, b64, frames: GT.frames, seed: DR.seed, site: cur.sc.id, cam };
  },
  /* which planted changes each seed puts in front of the robot camera (cheap: no rendering), for tuning the generator */
  async probe({ beat, seeds = [1, 2, 3], cam = 'low-025-rgbd', extras = false } = {}) {
    if (beat && (!cur || cur.id !== beat)) { await go(beat); await simWait(1.2); }
    Object.assign(POVCFG, { jit: 0, roll: 0 }, this.profile(cam)); layout(); setPOV(true); povUpdate();
    const out = [];
    for (const s of seeds) {
      DR.faults = true; DR.extras = !!extras; drApply(s >>> 0); pov.updateMatrixWorld();
      const fr = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(pov.projectionMatrix, pov.matrixWorldInverse));
      for (const g of DR.dyn) { const k = g.userData.kind; if (!k) continue; const p = g.position.clone(); p.y += .3; out.push({ seed: s, thing: k, inView: fr.containsPoint(p), dist: +p.distanceTo(pov.position).toFixed(1) }); }
      for (const c of DR.changes) { const p = c.root.position.clone(); p.y += .6; out.push({ seed: s, kind: c.kind, inView: fr.containsPoint(p), dist: +p.distanceTo(pov.position).toFixed(1) }); }
    }
    return out;
  }
};

/* camera profile buttons: change the robot-camera lens height and field of view (all profiles are assumptions, shown as such) */
$$('[data-cam]').forEach(b => b.addEventListener('click', () => {
  Object.assign(POVCFG, { jit: 0, roll: 0 }, window.fspBatch.profile(b.dataset.cam)); layout();
  $$('[data-cam]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
  toast({ en: 'Robot camera: ' + b.textContent + ' (assumed profile). Open the robot view to see it.', pt: 'Câmara do robô: ' + b.textContent + ' (perfil assumido). Abre a vista do robô para ver.' });
}));
}
