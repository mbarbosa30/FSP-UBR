import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { Water } from 'three/addons/objects/Water.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';

const T = THREE, $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const small = matchMedia('(max-width: 760px)').matches, still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, sst = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const tv = new T.Vector3(), tv2 = new T.Vector3(), tq = new T.Quaternion(), tm = new T.Matrix4(), one = new T.Vector3(1, 1, 1), tc = new T.Color();
let seed = 11; const rnd = () => { seed = seed * 16807 % 2147483647; return seed / 2147483647; }, R = (a, b) => a + rnd() * (b - a);

/* ---------- chapters: where each sits on the recorder ---------- */
const CH = [0, .14, .28, .42, .57, .71, .86, 1];
const chOf = p => { for (let i = CH.length - 2; i >= 0; i--) if (p >= CH[i]) return i; return 0; };

/* ---------- renderer, post ---------- */
let renderer;
try { renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); }
catch (e) { $('#boot').textContent = 'This browser cannot show the simulations. The pages still read.'; throw e; }
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, small ? 1.3 : 1.75));
renderer.toneMapping = T.AgXToneMapping; /* AgX: no hue skew (ACES pushes blue-grey toward lavender) */ renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
$('#film').appendChild(renderer.domElement);
const scene = new T.Scene(); scene.fog = new T.FogExp2(0xbfcfd8, .0032);
const cam = new T.PerspectiveCamera(34, 1, .1, 6000);
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, cam));
let gtao = null;
if (!small) { try { gtao = new GTAOPass(scene, cam, 2, 2); gtao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.6, thickness: 3, scale: 1.1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false }); gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 }); gtao.blendIntensity = .8;
  gtao.overrideVisibility = function () { const c = this._visibilityCache; this.scene.traverse(o => { c.set(o, o.visible); if (o.isPoints || o.isLine || o.isLineSegments || o.isSprite || o.userData.noAO || (o.material && (o.material.transparent || o.material.isShaderMaterial))) o.visible = false; }); };
  const ss = gtao.setSize.bind(gtao); gtao.setSize = (w, h) => ss(Math.max(2, Math.round(w * .6)), Math.max(2, Math.round(h * .6))); composer.addPass(gtao); } catch (e) { gtao = null; } }
const bloom = new UnrealBloomPass(new T.Vector2(256, 256), .45, .6, .92); composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass({ uniforms: { tDiffuse: { value: null }, uT: { value: 0 }, uGrain: { value: .02 }, uVig: { value: .35 }, uCool: { value: 0 }, uSat: { value: 1.2 }, uCon: { value: .42 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: 'uniform sampler2D tDiffuse; uniform float uT, uGrain, uVig, uCool, uSat, uCon; varying vec2 vUv; float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uT) * 43758.5453); } void main(){ vec4 c = texture2D(tDiffuse, vUv); float l = dot(c.rgb, vec3(.2126, .7152, .0722)); c.rgb = max(mix(vec3(l), c.rgb, uSat), 0.); c.rgb = mix(c.rgb, c.rgb * c.rgb * (3. - 2. * c.rgb), uCon); vec2 d = vUv - .5; c.rgb *= 1. - uVig * dot(d, d) * 1.6; c.rgb = mix(c.rgb, c.rgb * vec3(.86, .95, 1.08), uCool); c.rgb += (h(vUv * 811.) - .5) * uGrain; gl_FragColor = c; }' });
composer.addPass(grade);

/* ---------- procedural textures ---------- */
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const vnoise = (x, y, P) => { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), m = n => ((n % P) + P) % P; return lerp(lerp(hash(m(xi), m(yi)), hash(m(xi + 1), m(yi)), u), lerp(hash(m(xi), m(yi + 1)), hash(m(xi + 1), m(yi + 1)), u), v); };
const fbm = (x, y, P, o = 4) => { let s = 0, a = .5, f = 1; for (let i = 0; i < o; i++) { s += a * vnoise(x * f, y * f, P * f); a *= .5; f *= 2; } return s; };
function canvasTex(n, fn, srgb = true, rep = 1) {
  const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d'), im = x.createImageData(n, n), o = [0, 0, 0, 255];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { fn(i / n, j / n, o); const k = (j * n + i) * 4; im.data[k] = o[0]; im.data[k + 1] = o[1]; im.data[k + 2] = o[2]; im.data[k + 3] = o[3]; }
  x.putImageData(im, 0, 0); const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(rep, rep); t.colorSpace = srgb ? T.SRGBColorSpace : T.NoColorSpace; t.anisotropy = 8; return t;
}
function normalTex(n, hf, k = 2, rep = 1) {
  const h = new Float32Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = hf(i / n, j / n);
  const at = (i, j) => h[((j + n) % n) * n + ((i + n) % n)];
  return canvasTex(n, (u, v, o) => { const i = Math.round(u * n), j = Math.round(v * n), dx = (at(i + 1, j) - at(i - 1, j)) * k, dy = (at(i, j + 1) - at(i, j - 1)) * k, l = Math.hypot(dx, dy, 1); o[0] = (-dx / l * .5 + .5) * 255; o[1] = (dy / l * .5 + .5) * 255; o[2] = (1 / l * .5 + .5) * 255; }, false, rep);
}
const concT = canvasTex(512, (u, v, o) => { const n = fbm(u * 8, v * 8, 8) * .6 + fbm(u * 40, v * 40, 40, 2) * .25 + Math.random() * .08, j = (u * 4 % 1 < .006 || v * 4 % 1 < .006) ? .55 : 1, k = (.55 + n * .5) * j; o[0] = 168 * k; o[1] = 164 * k; o[2] = 156 * k; }, true, 10);
const concN = normalTex(256, (u, v) => fbm(u * 24, v * 24, 24, 3) * .6 + Math.random() * .2, 1.4, 10);
const ribN = normalTex(256, u => Math.sin(u * Math.PI * 2 * 20) * .5, 3);
const grime = canvasTex(256, (u, v, o) => { const n = fbm(u * 6, v * 6, 6), s = Math.pow(fbm(u * 3, v * 20, 3), 2), k = .78 + n * .25 - s * .25; o[0] = o[1] = o[2] = clamp(255 * k, 0, 255); });
const waterN = normalTex(256, (u, v) => fbm(u * 8, v * 8, 8, 5) + fbm(u * 31, v * 31, 31, 3) * .35, 6);
const linkT = canvasTex(128, (u, v, o) => { const a = Math.abs(((u + v) * 8) % 1 - .5) < .06 || Math.abs(((u - v) * 8 + 8) % 1 - .5) < .06; o[0] = o[1] = o[2] = a ? 255 : 0; o[3] = 255; }, false);

/* ---------- light: sun, moon, sky, environment ---------- */
const sky = new Sky(); sky.scale.setScalar(4500); scene.add(sky);
const SU = sky.material.uniforms; SU.turbidity.value = 5; SU.rayleigh.value = 1.4; SU.mieCoefficient.value = .004; SU.mieDirectionalG.value = .82;
const sun = new T.DirectionalLight(0xfff1df, 3); sun.castShadow = true; sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 400 }); sun.shadow.bias = -.0003; sun.shadow.normalBias = .03;
scene.add(sun, sun.target);
const moon = new T.DirectionalLight(0x9db4e0, 0); moon.position.set(-60, 80, 40); scene.add(moon);
const hemi = new T.HemisphereLight(0xcfe0ff, 0x3a3428, .6); scene.add(hemi);
const stars = (() => { const n = 1600, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { const th = R(0, 6.28), ph = R(.06, 1.45); a.set([Math.cos(th) * Math.cos(ph) * 3000, Math.sin(ph) * 3000, Math.sin(th) * Math.cos(ph) * 3000], i * 3); } const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(a, 3)); const p = new T.Points(g, new T.PointsMaterial({ size: 1.4, sizeAttenuation: false, color: 0xdfe8ff, transparent: true, opacity: 0, fog: false, depthWrite: false })); scene.add(p); return p; })();
const pmrem = new T.PMREMGenerator(renderer), envScene = new T.Scene(), envSky = new Sky(); envSky.scale.setScalar(100); envScene.add(envSky);
/* real-world light: Poly Haven HDRIs (CC0) for reflections and ambient light; the sky shader stays as the visible sky */
const HDR = {}, ENVK = { night: .45, sunset: .75, park: .5, dawn: .7, city: .7 }; let envWant = 'sunset';
{ const ex = new EXRLoader(); ex.setDataType(T.HalfFloatType); /* EXR shipped as base64 text (the host serves text, not .exr) and decoded here */
  ['sunset', 'night', 'park', 'city'].forEach(n => fetch('hdr/' + n + '.txt').then(r => r.ok ? r.text() : Promise.reject(r.status)).then(b64 => { const bin = atob(b64.trim()), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const d = ex.parse(u.buffer), tx = new T.DataTexture(d.data, d.width, d.height, d.format, d.type); tx.colorSpace = d.colorSpace || T.LinearSRGBColorSpace; tx.minFilter = tx.magFilter = T.LinearFilter; tx.generateMipmaps = false; tx.flipY = false; tx.mapping = T.EquirectangularReflectionMapping; tx.needsUpdate = true;
    HDR[n] = pmrem.fromEquirectangular(tx).texture; tx.dispose(); envElev = 99; window.__hdr = (window.__hdr || 0) + 1; }).catch(() => {})); }
const SUNF = new T.Vector3(-6, 0, 18); let TMK = 1.6;
let envRT = null, envElev = 99, envAz = 0;
const sunDir = new T.Vector3();

/* ---------- the site: a working quay ---------- */
const MAT = {}; const mat = (k, o) => MAT[k] || (MAT[k] = new T.MeshStandardMaterial(Object.assign({ roughness: .8, metalness: 0 }, o)));
const rbox = (w, h, d, r = .05) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
function put(par, geo, m, x, y, z, o = {}) { const me = new T.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = o.cast !== false; me.receiveShadow = true; par.add(me); return me; }
const glow = (c, k = 2) => new T.MeshBasicMaterial({ color: new T.Color(c).multiplyScalar(k) });
const site = new T.Group(); scene.add(site);
const apron = mat('apron', { map: concT, normalMap: concN, normalScale: new T.Vector2(.6, .6), roughness: .92 });
put(site, new T.BoxGeometry(260, 2, 120), apron, 0, -1, 20, { cast: false });
const water = new Water(new T.PlaneGeometry(3000, 3000), { textureWidth: small ? 256 : 512, textureHeight: small ? 256 : 512, waterNormals: waterN, sunDirection: new T.Vector3(), sunColor: 0xffffff, waterColor: 0x16343e, distortionScale: 2.4, fog: true });
water.rotation.x = -Math.PI / 2; water.position.y = -1.6; scene.add(water);
water.material.uniforms.size.value = 3.2;
const quayM = mat('quay', { color: 0x6d6a64, map: concT, roughness: .9 });
put(site, new T.BoxGeometry(260, 3, 1.4), quayM, 0, -1.5, -40.7);
for (let x = -110; x <= 110; x += 14) { put(site, new T.CylinderGeometry(.35, .45, .7, 14), mat('bollard', { color: 0x2b2d2f, metalness: .5, roughness: .5 }), x, .35, -38.6); put(site, rbox(1.8, 1.6, .7, .25), mat('fender', { color: 0x141516, roughness: .85 }), x + 7, -1.2, -41.6); }
const mark = mat('mark', { color: 0xe9e4d6, roughness: .6 });
{ const g = []; for (let x = -100; x < 100; x += 6) g.push(new T.PlaneGeometry(3, .2).rotateX(-Math.PI / 2).translate(x, .02, 12)); g.push(new T.PlaneGeometry(200, .25).rotateX(-Math.PI / 2).translate(0, .02, -36.5)); g.forEach(x => put(site, x, mark, 0, 0, 0, { cast: false })); }
/* containers */
const CC = [0x2f5f86, 0x9b3b2d, 0x3e6e52, 0xc06a2c, 0x6b7175, 0xd7d0bf, 0x7a2f4a, 0x24496b];
const contG = new T.BoxGeometry(12.2, 2.6, 2.44);
{ const uv = contG.attributes.uv, nm = contG.attributes.normal; for (let i = 0; i < uv.count; i++) { const ax = Math.abs(nm.getX(i)) > .5, ay = Math.abs(nm.getY(i)) > .5; uv.setXY(i, uv.getX(i) * (ax ? 2.44 : 12.2) / 2.5, uv.getY(i) * (ay ? 2.44 : 2.6) / 2.5); } }
const contM = new T.MeshStandardMaterial({ map: grime, normalMap: ribN, normalScale: new T.Vector2(.9, .9), metalness: .45, roughness: .5 });
const conts = [];
for (const [bx, bz, rows, cols] of [[22, -20, 4, 3], [22, 4, 3, 3], [-58, -18, 3, 2]]) for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) { const n = 1 + Math.floor(rnd() * 3); for (let k = 0; k < n; k++) conts.push([bx + c * 12.8, k * 2.6 + 1.3, bz + r * 2.6]); }
const contI = new T.InstancedMesh(contG, contM, conts.length); conts.forEach(([x, y, z], i) => { tm.makeTranslation(x, y, z); contI.setMatrixAt(i, tm); contI.setColorAt(i, tc.set(CC[Math.floor(rnd() * CC.length)])); }); contI.castShadow = contI.receiveShadow = true; site.add(contI);
/* warehouse with lit windows */
const winT = (() => { const c = document.createElement('canvas'); c.width = 512; c.height = 128; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 512, 128); for (let i = 0; i < 16; i++) if (rnd() < .7) { x.fillStyle = `hsl(36,70%,${60 + rnd() * 15}%)`; x.fillRect(i * 32 + 6, 40, 20, 26); } const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t; })();
const wallM = mat('wall', { color: 0x8d9296, map: grime, normalMap: ribN, normalScale: new T.Vector2(.5, .5), metalness: .4, roughness: .55 });
put(site, new T.BoxGeometry(40, 11, 18), wallM, -22, 5.5, -16);
const winM = new T.MeshStandardMaterial({ color: 0x0b0d0e, emissive: 0xffffff, emissiveMap: winT, emissiveIntensity: 0, roughness: .3 });
put(site, new T.PlaneGeometry(38, 4.5), winM, -22, 7.5, -6.95, { cast: false });
put(site, new T.BoxGeometry(41, .6, 19), mat('roof', { color: 0x4a4f53, metalness: .5, roughness: .5 }), -22, 11.2, -16);
for (const x of [-34, -22, -10]) put(site, new T.PlaneGeometry(6, 6), mat('door', { color: 0x3d4347, normalMap: ribN, metalness: .5, roughness: .5 }), x, 3, -6.94, { cast: false }).rotation.y = 0;
/* ship-to-shore crane */
{ const cr = mat('crane', { color: 0xb8443a, metalness: .45, roughness: .45 }), g = new T.Group(); g.position.set(-62, 0, -34); site.add(g);
  for (const x of [-7, 7]) for (const z of [-6, 6]) put(g, new T.BoxGeometry(1.2, 32, 1.2), cr, x, 16, z);
  for (const z of [-6, 6]) put(g, new T.BoxGeometry(16, 1.4, 1.4), cr, 0, 30, z);
  put(g, new T.BoxGeometry(2.4, 2.4, 70), cr, 0, 33, -14); put(g, rbox(7, 4.5, 8, .3), mat('cab', { color: 0xdedbd2, roughness: .5 }), 0, 36.5, 6);
  put(g, new T.BoxGeometry(14, .7, 3), mat('spreader', { color: 0xd8a53a, metalness: .5, roughness: .4 }), 0, 14, -16);
  const l = new T.BufferGeometry().setFromPoints([tv.set(-1, 32, -16), tv2.set(-1, 14.4, -16), new T.Vector3(1, 32, -16), new T.Vector3(1, 14.4, -16)]); g.add(new T.LineSegments(l, new T.LineBasicMaterial({ color: 0x3b3f42 }))); }
/* ship at berth */
{ const g = new T.Group(); g.position.set(-40, 0, -56); site.add(g);
  put(g, rbox(120, 8, 20, .6), mat('hull', { color: 0x1d2a33, metalness: .3, roughness: .5 }), 0, -2, 0); put(g, rbox(120, 2, 20.4, .3), mat('hullR', { color: 0x6e2621, roughness: .6 }), 0, -5.4, 0);
  { const sup = mat('sup', { color: 0xe6e3dc, roughness: .55, map: grime }), sw = new T.MeshStandardMaterial({ color: 0x0b0d0e, emissive: 0xfff2d8, emissiveMap: winT, emissiveIntensity: 0, roughness: .25, metalness: .2 });
    put(g, rbox(14, 13, 18, .3), sup, 44, 8.5, 0); put(g, rbox(12, 3, 16, .2), sup, 44, 16.4, 0); put(g, new T.BoxGeometry(5, .5, 26), sup, 41.5, 17.6, 0);   /* house, bridge deck, bridge wings */
    for (const y of [5.2, 8, 10.8, 13.6]) for (const sd of [-1, 1]) { const w = put(g, new T.PlaneGeometry(13, .9), sw, 44, y, sd * 9.03, { cast: false }); if (sd < 0) w.rotation.y = Math.PI; }
    for (const sd of [-1, 1]) { const w = put(g, new T.PlaneGeometry(11, 1.4), sw, 44, 16.6, sd * 8.03, { cast: false }); if (sd < 0) w.rotation.y = Math.PI; }
    put(g, new T.PlaneGeometry(15, 1.4), sw, 37.98, 16.6, 0, { cast: false }).rotation.y = -Math.PI / 2;
    put(g, new T.CylinderGeometry(2, 2.4, 7, 20), mat('funnel', { color: 0x2a2f33, roughness: .55, metalness: .3 }), 50, 18.5, 0); put(g, new T.CylinderGeometry(2.05, 2.05, 1.4, 20), mat('funnelB', { color: 0xb8443a, roughness: .5 }), 50, 19.5, 0);
    put(g, new T.CylinderGeometry(.12, .16, 7, 8), mat('mastS', { color: 0xd9d6cf, metalness: .4, roughness: .5 }), 43, 21.5, 0); put(g, new T.BoxGeometry(.3, .25, 3.6), mat('radar', { color: 0x1d2124 }), 43, 23.6, 0);
    MAT.supWin = sw; }
  for (let x = -50; x < 34; x += 12.6) for (let k = 0; k < 2 + Math.floor(rnd() * 2); k++) for (const z of [-5.2, -2.6, 0, 2.6, 5.2]) { const m = put(g, contG, new T.MeshStandardMaterial({ color: CC[Math.floor(rnd() * CC.length)], map: grime, normalMap: ribN, metalness: .45, roughness: .5 }), x, 3.3 + k * 2.6, z); m.castShadow = false; } }
/* fence along the land side, with a gate */
const linkM = new T.MeshStandardMaterial({ color: 0xa7aeb2, metalness: .7, roughness: .35, alphaMap: linkT, alphaTest: .5, side: T.DoubleSide });
linkT.repeat.set(40, 4);
{ const f = put(site, new T.PlaneGeometry(120, 2.6), linkM, -64, 1.3, 40, { cast: false }); f.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, alphaMap: linkT, alphaTest: .5 }); f.castShadow = true;
  const f2 = f.clone(); f2.position.x = 68; site.add(f2);
  for (let x = -124; x <= 128; x += 4) if (Math.abs(x - 2) > 3) put(site, new T.CylinderGeometry(.05, .06, 2.9, 6), mat('post', { color: 0x7d868a, metalness: .6, roughness: .4 }), x, 1.45, 40); }
/* lamps */
const lamps = [], haloT = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32); g.addColorStop(0, 'rgba(255,215,160,1)'); g.addColorStop(.25, 'rgba(255,200,140,.3)'); g.addColorStop(1, 'rgba(255,190,120,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c); })();
const lampHead = new T.MeshStandardMaterial({ color: 0x222, emissive: 0xffcf96, emissiveIntensity: 0 });
for (const [x, z] of [[-30, 30], [-14, 31], [30, 30], [-30, -2], [12, -2], [50, 30], [-8, 14]]) {
  put(site, new T.CylinderGeometry(.09, .14, 10, 10), mat('post'), x, 5, z); put(site, rbox(1.2, .2, .5), lampHead, x + .5, 10, z, { cast: false });
  const l = new T.PointLight(0xffc68e, 0, 36, 2); l.position.set(x + .5, 9.5, z); site.add(l);
  const h = new T.Sprite(new T.SpriteMaterial({ map: haloT, transparent: true, depthWrite: false, blending: T.AdditiveBlending, opacity: 0, fog: false })); h.position.set(x + .5, 9.9, z); h.scale.setScalar(5); site.add(h); lamps.push({ l, h });
}
/* radio mast */
const MAST = new T.Vector3(58, 0, 24);
{ const m = mat('mast', { color: 0xc9ccce, metalness: .6, roughness: .4 }); for (let i = 0; i < 3; i++) { const a = i * 2.094; put(site, new T.CylinderGeometry(.07, .09, 30, 6), m, MAST.x + Math.cos(a) * .7, 15, MAST.z + Math.sin(a) * .7); } for (let y = 3; y < 30; y += 3) put(site, new T.TorusGeometry(.74, .04, 4, 12).rotateX(Math.PI / 2), m, MAST.x, y, MAST.z, { cast: false }); }
const mastLamp = put(site, new T.SphereGeometry(.3, 12, 8), glow(0xff2a1a, 6), MAST.x, 30.4, MAST.z, { cast: false });

/* ---------- the fleet ---------- */
const YEL = 0xf2c23a;
function trackPath(L = .96, r = .2) { return u => { const per = 2 * L + 2 * Math.PI * r; let d = ((u % per) + per) % per; if (d < L) return [L / 2 - d, -r, 0]; d -= L; if (d < Math.PI * r) { const a = d / r; return [-L / 2 - Math.sin(a) * r, -Math.cos(a) * r, a]; } d -= Math.PI * r; if (d < L) return [-L / 2 + d, r, Math.PI]; d -= L; const a = d / r; return [L / 2 + Math.sin(a) * r, Math.cos(a) * r, Math.PI + a]; }; }
function makeUGV() {
  /* UBR-001: four-wheel skid-steer rover, black chassis, yellow nose shell, depth camera in the nose, a round status puck on top */
  const g = new T.Group(), blk = mat('u1blk', { color: 0x16181a, metalness: .2, roughness: .62, map: grime }), shell = mat('u1yel', { color: 0xf0b43a, roughness: .55 }), rub = mat('rub', { color: 0x101112, roughness: .95 });
  put(g, rbox(.8, .2, .44, .03), blk, 0, .25, 0);
  put(g, rbox(.6, .05, .46, .02), blk, -.06, .375, 0);
  put(g, rbox(.32, .2, .5, .05), shell, .27, .29, 0);
  put(g, rbox(.24, .06, .5, .03), shell, .23, .39, 0).rotation.z = -.12;
  for (const z of [-.25, .25]) put(g, rbox(.22, .09, .1, .03), shell, .3, .37, z);
  put(g, rbox(.035, .055, .26, .012), mat('u1cam', { color: 0x0b0c0d, metalness: .6, roughness: .15 }), .435, .25, 0);
  for (const z of [-.08, 0, .08]) put(g, new T.CylinderGeometry(.014, .014, .01, 14).rotateZ(Math.PI / 2), mat('u1lens', { color: 0x223040, metalness: .9, roughness: .05 }), .455, .25, z, { cast: false });
  const lugs = []; for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; lugs.push(new T.BoxGeometry(.045, .03, .11).translate(0, .14, 0).rotateZ(a).toNonIndexed()); }
  const tyre = mergeGeometries([new T.CylinderGeometry(.13, .13, .11, 28).rotateX(Math.PI / 2).toNonIndexed(), ...lugs.map(l => l.rotateX(0))]); tyre.deleteAttribute('uv');
  const wheels = [];
  for (const x of [-.26, .26]) for (const z of [-.29, .29]) { const w = new T.Group(); w.position.set(x, .145, z); g.add(w); put(w, tyre, rub, 0, 0, 0); put(w, new T.CylinderGeometry(.07, .07, .115, 18).rotateX(Math.PI / 2), mat('hub', { color: 0x2b2f33, metalness: .6, roughness: .4 }), 0, 0, 0); wheels.push(w); }
  const hl = []; for (const z of [-.17, .17]) hl.push(put(g, new T.BoxGeometry(.012, .025, .06), new T.MeshBasicMaterial({ color: 0xeaf6ff }), .44, .31, z, { cast: false }));
  const lid = put(g, new T.CylinderGeometry(.045, .05, .035, 24), mat('lid', { color: 0x0c0e10, metalness: .3, roughness: .2 }), -.02, .415, 0);
  const ring = put(g, new T.TorusGeometry(.047, .006, 6, 32).rotateX(Math.PI / 2), new T.MeshBasicMaterial({ color: 0xffb000 }), -.02, .425, 0, { cast: false });
  put(g, new T.CylinderGeometry(.006, .006, .26, 6), blk, -.3, .5, .16);
  const head = new T.SpotLight(0xeef4ff, 0, 45, .5, .6, 1.4); head.position.set(.46, .3, 0); head.target.position.set(8, -.6, 0); g.add(head, head.target);
  g.scale.setScalar(1.6); g.rotation.order = 'YXZ'; scene.add(g);
  return { g, wheels, set() {}, lid, ring, head, hl, off: 0, last: new T.Vector3() };
}
function makeUAV() {
  const g = new T.Group(), cb = mat('carbon', { color: 0x16181a, metalness: .3, roughness: .35 }), blades = [];
  put(g, rbox(.42, .05, .3, .02), cb, 0, 0, 0); put(g, rbox(.3, .14, .24, .03), mat('ubrY'), -.02, .1, 0);
  for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * Math.PI / 2, x = Math.cos(a) * .52, z = Math.sin(a) * .52;
    put(g, new T.BoxGeometry(.56, .025, .04), cb, x / 2, 0, z / 2).rotation.y = -a; put(g, new T.CylinderGeometry(.05, .055, .04, 12), mat('mm', { color: 0x2f6fd6, metalness: .6, roughness: .35 }), x, .015, z);
    put(g, new T.TorusGeometry(.27, .016, 6, 36).rotateX(Math.PI / 2), x > 0 ? mat('ubrY') : mat('guardR', { color: 0xe0523e, roughness: .55 }), x, .11, z);
    put(g, new T.CircleGeometry(.25, 28).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: 0x9aa7ad, transparent: true, opacity: .1, depthWrite: false, side: T.DoubleSide }), x, .11, z, { cast: false });
    for (const r of [0, Math.PI / 2]) { const b = put(g, new T.BoxGeometry(.48, .006, .035), cb, x, .112, z, { cast: false }); b.rotation.y = r; blades.push(b); } }
  for (const z of [-.2, .2]) put(g, new T.CylinderGeometry(.014, .014, .5, 8).rotateZ(Math.PI / 2), cb, 0, -.27, z);
  put(g, new T.SphereGeometry(.05, 12, 8), mat('gim'), .2, -.08, 0);
  put(g, new T.SphereGeometry(.025, 8, 6), glow(0xff3322, 4), .26, .02, .26, { cast: false }); put(g, new T.SphereGeometry(.025, 8, 6), glow(0x33ff88, 4), .26, .02, -.26, { cast: false });
  const spot = new T.SpotLight(0xffffff, 0, 60, .28, .5, 1.1); spot.position.set(.1, -.2, 0); g.add(spot); scene.add(spot.target);
  g.scale.setScalar(2.2); g.rotation.order = 'YXZ'; scene.add(g);
  return { g, blades, spot };
}
function makeHumanoid() {
  const g = new T.Group(), sh = mat('shell', { color: 0xd6d9dc, metalness: .25, roughness: .36 }), dk = mat('dk', { color: 0x16181b, metalness: .45, roughness: .42 });
  const joint = (p, x, y, z) => { const j = new T.Group(); j.position.set(x, y, z); p.add(j); return j; };
  const leg = s => { const hip = joint(g, 0, .72, s * .1); put(hip, new T.CapsuleGeometry(.058, .24, 4, 12).translate(0, -.17, 0), sh, 0, 0, 0); const knee = joint(hip, 0, -.36, 0); put(knee, new T.CapsuleGeometry(.046, .25, 4, 12).translate(0, -.17, 0), sh, 0, 0, 0); put(knee, rbox(.21, .05, .095, .02), dk, .04, -.355, 0); return { hip, knee }; };
  const arm = s => { const s0 = joint(g, 0, 1.13, s * .2); put(s0, new T.CapsuleGeometry(.04, .19, 4, 10).translate(0, -.14, 0), sh, 0, 0, 0); const el = joint(s0, 0, -.28, 0); put(el, new T.CapsuleGeometry(.035, .19, 4, 10).translate(0, -.13, 0), dk, 0, 0, 0); return { s0, el }; };
  const L = leg(1), Rl = leg(-1);
  put(g, rbox(.19, .34, .31, .07), mat('shirt', { color: 0x0d0e0f, roughness: .95 }), 0, 1.0, 0); put(g, rbox(.15, .13, .27, .04), dk, 0, .77, 0);
  put(g, new T.SphereGeometry(.088, 20, 14).scale(.95, 1.12, 1), dk, 0, 1.3, 0); put(g, new T.BoxGeometry(.01, .035, .11), glow(0x9fd8ff, 1.5), .084, 1.31, 0, { cast: false });
  const AL = arm(1), AR = arm(-1); g.scale.setScalar(1.08); scene.add(g);
  return { g, L, R: Rl, AL, AR };
}
function pose(h, t, amp, wave = 0) { const s = Math.sin(t * 5.6) * amp; h.L.hip.rotation.z = s; h.R.hip.rotation.z = -s; h.L.knee.rotation.z = -Math.max(0, Math.sin(t * 5.6 + 1.3)) * amp * 1.4; h.R.knee.rotation.z = -Math.max(0, Math.sin(t * 5.6 + 4.44)) * amp * 1.4; h.AL.s0.rotation.z = -s * .8; h.AR.s0.rotation.z = lerp(s * .8, 2.7, wave); h.AR.el.rotation.z = lerp(.15, .6 + Math.sin(t * 7) * .25 * wave, wave); }
function makePerson() { const g = new T.Group(), m = mat('coat', { color: 0x2b2f35, roughness: .9 }); const limb = (r, l, z, y) => { const p = new T.Group(); p.position.set(0, y, z); g.add(p); put(p, new T.CapsuleGeometry(r, l, 4, 8).translate(0, -l / 2 - r * .5, 0), m, 0, 0, 0); return p; }; const a = limb(.085, .68, -.11, .9), b = limb(.085, .68, .11, .9); put(g, new T.CapsuleGeometry(.2, .42, 6, 12), m, 0, 1.25, 0).scale.set(.65, 1, 1); const c = limb(.065, .5, -.29, 1.5), d = limb(.065, .5, .29, 1.5); put(g, new T.SphereGeometry(.12, 16, 12), mat('skin', { color: 0x8a6a58, roughness: .7 }), 0, 1.74, 0); g.visible = false; scene.add(g); return { g, a, b, c, d }; }
const UGV = makeUGV(), UAV = makeUAV(), HUM = makeHumanoid(), PER = makePerson();

/* ---------- links: GPS, cloud, peer radio ---------- */
const flowMat = (c, add = true) => new T.ShaderMaterial({ uniforms: { uT: { value: 0 }, uC: { value: new T.Color(c) }, uO: { value: 0 } }, transparent: true, depthWrite: false, blending: add ? T.AdditiveBlending : T.NormalBlending, fog: false,
  vertexShader: 'attribute float d; varying float vD; void main(){ vD = d; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: 'uniform float uT, uO; uniform vec3 uC; varying float vD; void main(){ float p = smoothstep(.6, 1., fract(vD * .08 - uT * 1.2)); gl_FragColor = vec4(uC * (.4 + 1.4 * p), uO); }' });
function links(n, c, add) { const pos = new Float32Array(n * 6), d = new Float32Array(n * 2), g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('d', new T.BufferAttribute(d, 1)); const l = new T.LineSegments(g, flowMat(c, add !== false)); l.frustumCulled = false; scene.add(l); return { l, set(i, a, b) { pos.set([a.x, a.y, a.z, b.x, b.y, b.z], i * 6); d[i * 2 + 1] = a.distanceTo(b); }, done() { g.attributes.position.needsUpdate = g.attributes.d.needsUpdate = true; } }; }
const SATS = [new T.Vector3(-300, 520, -200), new T.Vector3(260, 560, -320), new T.Vector3(80, 600, 380)];
const gps = links(9, 0xffffff), cloud = links(3, 0xffffff), peer = links(3, 0x5be38c), red = links(4, 0xe8432f, false);
const REDP = [[[-90, 0, 80], [-40, 0, 41]], [[-20, 0, 90], [2, 0, 41]], [[60, 0, 95], [30, 0, 41]], [[110, 0, 60], [70, 0, 41]]];
REDP.forEach(([a, b], i) => red.set(i, tv.set(...a), tv2.set(...b))); red.done();
const twin = new T.Group(); scene.add(twin);
{ const em = new T.LineBasicMaterial({ color: 0xffb000, transparent: true, opacity: 0, depthWrite: false }); site.traverse(o => { if (o.isMesh && !o.isInstancedMesh && o.geometry.type === 'BoxGeometry' && o.geometry.parameters.width > 8) { const e = new T.LineSegments(new T.EdgesGeometry(o.geometry), em); o.getWorldPosition(e.position); o.getWorldQuaternion(e.quaternion); twin.add(e); } }); twin.userData.m = em; }

/* ---------- the film: everything is a function of the playhead p ---------- */
const P_UGV = [[-48, 22], [-20, 22], [-3, 25], [2, 30], [2, 35.5]];
function along(pts, u) { const L = []; let tot = 0; for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); L.push(l); tot += l; } let d = clamp(u, 0, 1) * tot; for (let i = 0; i < L.length; i++) { if (d <= L[i] || i === L.length - 1) { const k = clamp(d / L[i], 0, 1), a = pts[i], b = pts[i + 1]; return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), Math.atan2(-(b[1] - a[1]), b[0] - a[0])]; } d -= L[i]; } }
function stage(p, t) {
  /* UGV: patrols the apron by day, holds when the link dies, then goes to the gate on its own */
  const u = sst(0, .13, p) * .45 + sst(.21, .31, p) * .5 + sst(.34, .44, p) * .05, [x, z, yaw] = along(P_UGV, u);
  const g = UGV.g, prev = g.position.x; g.position.set(x, 0, z); g.rotation.y = yaw;
  const d = Math.hypot(x - UGV.last.x, z - UGV.last.z); if (d > 1e-4 && d < 3) { UGV.off += d / 1.5; UGV.set(UGV.off); UGV.wheels.forEach(w => { w.rotation.z -= d / .3; }); } UGV.last.set(x, 0, z);
  UGV.lid.rotation.y = t * 9;
  /* intruder outside the gate at night */
  const night = sst(.2, .27, p) * (1 - sst(.56, .62, p));
  PER.g.visible = p > .3 && p < .58; const pu = sst(.3, .4, p) - sst(.5, .57, p) * .9;
  PER.g.position.set(lerp(-6, 1.5, sst(.3, .37, p)) - sst(.5, .57, p) * 26, 0, 45.5); PER.g.rotation.y = p > .5 ? Math.PI : 0;
  const walk = (p > .3 && p < .37) || (p > .5 && p < .57) ? Math.sin(t * 6.4) * .45 : 0; PER.a.rotation.z = walk; PER.b.rotation.z = -walk; PER.c.rotation.z = -walk * .8; PER.d.rotation.z = walk * .8;
  /* UAV: high by day, confirms over the gate at night, lands by dawn */
  const orbit = tv.set(Math.cos(t * .1) * 30 - 10, 24, Math.sin(t * .1) * 30), conf = tv2.set(4, 9, 41.5);
  const k = sst(.43, .5, p) * (1 - sst(.56, .62, p)); UAV.g.position.lerpVectors(orbit, conf, k); if (p > .6) UAV.g.position.lerp(tv.set(8, .55, 18), sst(.6, .7, p));
  UAV.g.rotation.y = k > .5 ? -1.2 : -t * .1 - 1.57; UAV.g.rotation.z = -.08 * (1 - k);
  UAV.blades.forEach((b, i) => { b.rotation.y += (i % 2 ? 1 : -1) * (p > .69 ? 0 : 1.1); });
  UAV.spot.intensity = k > .9 ? 1600 : 0; UAV.spot.target.position.set(PER.g.position.x, 0, PER.g.position.z);
  /* humanoid: walks from the shed to the gate in the fleet chapter */
  const hu = sst(.45, .53, p) * (1 - sst(.6, .68, p)), hx = lerp(14, 3.5, hu), hz = lerp(28, 37.5, hu);
  HUM.g.position.set(hx, 0, hz); HUM.g.rotation.y = hu > 0 && hu < 1 ? Math.atan2(-(37.5 - 28) * (p < .6 ? 1 : -1), (3.5 - 14) * (p < .6 ? 1 : -1)) : (hu >= .99 ? -Math.PI / 2 : Math.PI);
  const hw = (p > .45 && p < .53) || (p > .6 && p < .68); pose(HUM, t, hw ? .45 : 0, p > .53 && p < .58 ? 1 : 0);
  return night;
}

/* ---------- camera keyframes along the recorder ---------- */
const K = [
  [0, [96, 46, 118], [0, 4, 6]], [.07, [58, 22, 80], [-14, 3, 14]], [.14, [12, 7, 54], [-14, 2, 24]],
  [.2, [30, 26, 76], [8, 6, 20]], [.27, [16, 10, 58], [0, 3, 30]],
  [.28, [16, 10, 58], [0, 3, 30]], [.42, [10, 6, 52], [2, 2, 38]],
  [.44, [-26, 26, 82], [0, 2, 38]], [.56, [-8, 9, 58], [2, 2, 40]],
  [.6, [40, 120, 110], [0, 0, 8]], [.7, [30, 70, 96], [0, 0, 10]],
  [.73, [-96, 5, 60], [-10, 4, 20]], [.85, [-60, 3.2, 48], [4, 2.5, 22]],
  [.88, [80, 40, 140], [0, 6, 10]], [1, [150, 70, 230], [0, 8, 0]]
];
const kp = new T.Vector3(), kt = new T.Vector3();
function keyAt(p) {
  let i = 0; while (i < K.length - 2 && p > K[i + 1][0]) i++;
  const [p0, a0, b0] = K[i], [p1, a1, b1] = K[i + 1], u = sst(p0, p1, p);
  kp.set(lerp(a0[0], a1[0], u), lerp(a0[1], a1[1], u), lerp(a0[2], a1[2], u)); kt.set(lerp(b0[0], b1[0], u), lerp(b0[1], b1[1], u), lerp(b0[2], b1[2], u));
}

/* ---------- time of day along the recorder ---------- */
function skyAt(p) {
  /* sun elevation in degrees: day, dusk into night, night, dawn, day, dusk */
  const e = p < .14 ? 17 : p < .27 ? lerp(17, -14, sst(.14, .27, p)) : p < .55 ? -14 : p < .7 ? lerp(-14, 9, sst(.55, .63, p)) : p < .86 ? lerp(9, 24, sst(.7, .76, p)) : lerp(24, -2, sst(.86, 1, p));
  const az = p < .57 ? 235 : p < .86 ? 105 : 245;
  return { e, az };
}
function applyLight(e, az) {
  const el = T.MathUtils.degToRad(e), azr = T.MathUtils.degToRad(az);
  sunDir.setFromSphericalCoords(1, Math.PI / 2 - el, azr);
  SU.sunPosition.value.copy(sunDir); envSky.material.uniforms.sunPosition.value.copy(sunDir);
  for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) envSky.material.uniforms[k].value = SU[k].value;
  const day = sst(-6, 8, e), night = 1 - sst(-10, -2, e);
  sun.position.copy(sunDir).multiplyScalar(160).add(SUNF); sun.target.position.copy(SUNF);
  sun.intensity = 4.4 * sst(-2, 10, e); sun.color.setHSL(.08, lerp(.6, .1, sst(2, 25, e)), lerp(.62, .93, sst(0, 20, e)));
  moon.intensity = .8 * night; hemi.intensity = lerp(.2, .42, day); hemi.color.setHSL(.6, .4, lerp(.35, .85, day));
  stars.material.opacity = night * .9;
  renderer.toneMappingExposure = lerp(1.25, .55, day) * TMK;
  const warm = sst(-3, 3, e) * (1 - sst(4, 16, e)); scene.fog.color.setHSL(lerp(.57, .07, warm), lerp(.25, .42, warm), lerp(.05, .72, day) * lerp(1, .85, warm)); scene.fog.density = lerp(.004, .0013, day);
  water.material.uniforms.sunDirection.value.copy(sunDir).normalize(); water.material.uniforms.sunColor.value.setHSL(.08, .5, lerp(.25, .9, day));
  water.material.uniforms.waterColor.value.setHSL(.55, .45, lerp(.04, .14, day));
  const lampOn = 1 - sst(-4, 6, e); lamps.forEach(({ l, h }) => { l.intensity = 280 * lampOn; h.material.opacity = .55 * lampOn; }); lampHead.emissiveIntensity = 4 * lampOn; winM.emissiveIntensity = 1.6 * lampOn; if (MAT.supWin) MAT.supWin.emissiveIntensity = 1.3 * lampOn;
  UGV.head.intensity = 260 * lampOn;
  grade.uniforms.uCool.value = night * .6;
  if (envWant && HDR[envWant]) { if (scene.environment !== HDR[envWant]) scene.environment = HDR[envWant]; scene.environmentIntensity = ENVK[envWant]; }
  else if (Math.abs(e - envElev) > 1.5 || az !== envAz || !envRT || scene.environment !== envRT.texture) { envElev = e; envAz = az; if (envRT) envRT.dispose(); envRT = pmrem.fromScene(envScene); scene.environment = envRT.texture; scene.environmentIntensity = lerp(.15, .6, day); }
  return { day, night };
}

/* ---------- overlays: perception in the robot's own view ---------- */
const ovl = $('#ovl'), box = $('#pbox'), boxT = $('#pbox b'), think = $('#think');
const THINK = [[.31, 'Motion at the south gate. Not in my map of normal things here.'], [.34, 'Person? 0.62. Too dark to be sure from here.'], [.37, 'No link, no GPS. Holding position by what I see and the lidar.'], [.4, 'Asking UAV-1 over peer radio to look from above.']];
const bb = new T.Box3();
function overlays(on, p, W, H) {
  const pov = on ? 1 : 0;
  if (pov > .01 && PER.g.visible) {
    bb.setFromObject(PER.g); let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < 8; i++) { tv.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).project(cam); x0 = Math.min(x0, (tv.x * .5 + .5) * W); x1 = Math.max(x1, (tv.x * .5 + .5) * W); y0 = Math.min(y0, (-tv.y * .5 + .5) * H); y1 = Math.max(y1, (-tv.y * .5 + .5) * H); }
    box.classList.toggle('r', x0 > W - 170); Object.assign(box.style, { left: (x0 - 8) + 'px', top: (y0 - 8) + 'px', width: (x1 - x0 + 16) + 'px', height: (y1 - y0 + 16) + 'px', display: tv.z < 1 ? 'block' : 'none' });
    boxT.textContent = p < .34 ? 'motion · 0.41' : p < .4 ? 'person? · 0.62' : 'person · checking';
  } else box.style.display = 'none';
  const lines = THINK.filter(l => p >= l[0]).map(l => l[1]); const s = lines.join('\n');
  if (think.dataset.s !== s) { think.dataset.s = s; think.textContent = ''; lines.forEach((l, i) => { const d = document.createElement('p'); d.textContent = l; if (i === lines.length - 1) d.className = 'now'; think.appendChild(d); }); }
}

/* ---------- thermal view ---------- */
const STOPS = [0x07051a, 0x2a0f5c, 0x8a1c7c, 0xd9461f, 0xf7a92a, 0xfff6d8].map(c => new T.Color(c));
const thermU = { uStops: { value: STOPS } }, thermCache = {};
function thermMat(t) {
  const k = Math.round(clamp(t, 0, 1) * 40);
  return thermCache[k] || (thermCache[k] = new T.ShaderMaterial({ uniforms: { uT: { value: k / 40 }, uStops: thermU.uStops },
    vertexShader: 'varying vec3 vW, vN; void main(){ vec4 p = vec4(position, 1.); vec3 n = normal;\n#ifdef USE_INSTANCING\n p = instanceMatrix * p; n = mat3(instanceMatrix) * n;\n#endif\n vec4 w = modelMatrix * p; vW = w.xyz; vN = normalize(mat3(modelMatrix) * n); gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform float uT; uniform vec3 uStops[6]; varying vec3 vW, vN;
vec3 iron(float t){ t = clamp(t, 0., 1.); if (t < .22) return mix(uStops[0], uStops[1], t / .22); if (t < .45) return mix(uStops[1], uStops[2], (t - .22) / .23); if (t < .65) return mix(uStops[2], uStops[3], (t - .45) / .2); if (t < .82) return mix(uStops[3], uStops[4], (t - .65) / .17); return mix(uStops[4], uStops[5], (t - .82) / .18); }
float hs(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
void main(){ float fr = abs(dot(normalize(vN), normalize(cameraPosition - vW))); float t = uT - .08 * (1. - fr) + (hs(floor(vW * 2.)) - .5) * .02; float d = length(cameraPosition - vW); gl_FragColor = vec4(mix(iron(t), uStops[0], 1. - exp(-d * d * .00002)), 1.); }` }));
}
function swapThermal(root, on) {
  root.traverse(o => {
    if (!o.isMesh || o.userData.keepMat) return;
    if (on) { if (!o.userData.orig) { o.userData.orig = o.material; o.material = thermMat(o.userData.t ?? .16); } }
    else if (o.userData.orig) { o.material = o.userData.orig; o.userData.orig = null; }
  });
}

/* ---------- field two: a substation ---------- */
const energy = new T.Group(); energy.visible = false; scene.add(energy);
const gravT = canvasTex(512, (u, v, o) => { const n = Math.random(), f = fbm(u * 16, v * 16, 16, 3), k = .55 + f * .35 + n * .25; o[0] = 128 * k; o[1] = 124 * k; o[2] = 118 * k; }, true, 18);
const gravN = normalTex(256, () => Math.random(), .9, 18);
const grassT = canvasTex(512, (u, v, o) => { const n = fbm(u * 10, v * 10, 10), k = .7 + n * .45 + Math.random() * .12; o[0] = 74 * k; o[1] = 86 * k; o[2] = 52 * k; }, true, 60);
const tagT = (o, t) => { o.userData.t = t; return o; };
tagT(put(energy, new T.PlaneGeometry(1400, 1400).rotateX(-Math.PI / 2), mat('grass', { map: grassT, roughness: 1 }), 0, -.02, 0, { cast: false }), .12);
tagT(put(energy, new T.PlaneGeometry(90, 70).rotateX(-Math.PI / 2), mat('gravel', { map: gravT, normalMap: gravN, roughness: .95 }), 0, 0, 0, { cast: false }), .14);
const steel = mat('steel', { color: 0x9aa3a8, metalness: .8, roughness: .32 }), porc = mat('porc', { color: 0x6b3f2c, roughness: .18, metalness: .1 });
const insGeo = (h = 2.4, r0 = .13, r1 = .3, n = 9) => { const pts = [new T.Vector2(.001, 0)]; for (let i = 0; i < n; i++) { const y = i * h / n, s = h / n; pts.push(new T.Vector2(r0, y), new T.Vector2(r1, y + s * .3), new T.Vector2(r0, y + s * .6)); } pts.push(new T.Vector2(r0, h), new T.Vector2(.001, h)); return new T.LatheGeometry(pts, 22); };
const HOT = [];
function transformer(x, z, hot) {
  const tank = mat('tank', { color: 0x6f7c74, metalness: .55, roughness: .45, map: grime });
  tagT(put(energy, rbox(10, .5, 7.5, .1), mat('plinth', { color: 0x8a8781, map: concT, roughness: .9 }), x, .25, z), .2);
  tagT(put(energy, rbox(7, 4.6, 4.2, .25), tank, x, 2.8, z), .36);
  const fg = new T.BoxGeometry(.12, 3.6, 1.2), fins = new T.InstancedMesh(fg, tank, 22); for (let i = 0; i < 22; i++) { tm.makeTranslation(x - 3.2 + (i % 11) * .64, 2.7, z + (i < 11 ? -2.75 : 2.75)); fins.setMatrixAt(i, tm); } fins.castShadow = true; fins.userData.t = .34; energy.add(fins);
  tagT(put(energy, new T.CylinderGeometry(.6, .6, 5, 24).rotateZ(Math.PI / 2), tank, x, 5.9, z + 1.4), .4);
  [-2, 0, 2].forEach((dx, i) => { const t = hot === i ? .97 : .5; const b = tagT(put(energy, insGeo(2.6), porc, x + dx, 5.1, z - .8), t); tagT(put(energy, new T.CylinderGeometry(.22, .22, .3, 16), steel, x + dx, 7.85, z - .8), t); if (hot === i) HOT.push(b); });
}
transformer(-16, -4, -1); transformer(16, -4, 1);
/* gantry, busbars, disconnectors */
for (const x of [-30, -10, 10, 30]) { tagT(put(energy, new T.BoxGeometry(.5, 14, .5), steel, x, 7, 14), .15); tagT(put(energy, new T.BoxGeometry(.5, 14, .5), steel, x, 7, 18), .15); }
tagT(put(energy, new T.BoxGeometry(62, .6, .6), steel, 0, 13.6, 14), .15); tagT(put(energy, new T.BoxGeometry(62, .6, .6), steel, 0, 13.6, 18), .15);
const bus = []; for (const z of [13, 16, 19]) bus.push(-34, 11.2, z, 34, 11.2, z);
for (let x = -24; x <= 24; x += 8) for (const z of [13, 16, 19]) { tagT(put(energy, insGeo(1.8, .1, .22, 6), porc, x, 8.6, z), .5); bus.push(x, 10.4, z, x, 11.2, z); }
{ const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(bus, 3)); energy.add(new T.LineSegments(g, new T.LineBasicMaterial({ color: 0x8c8f8a }))); }
/* control building and fence */
tagT(put(energy, rbox(14, 5, 8, .1), mat('ctrl', { color: 0xc9c3b6, map: concT, roughness: .85 }), -26, 2.5, -24), .3);
const eWin = new T.MeshStandardMaterial({ color: 0x0b0d0e, emissive: 0xffe2b0, emissiveIntensity: 0, roughness: .3 }); tagT(put(energy, new T.PlaneGeometry(9, 1.2), eWin, -26, 3.2, -19.98, { cast: false }), .3);
for (const [a, b, c, d] of [[-45, -35, 45, -35], [-45, 35, 45, 35], [-45, -35, -45, 35], [45, -35, 45, 35]]) {
  const L = Math.hypot(c - a, d - b), f = put(energy, new T.PlaneGeometry(L, 2.6), linkM, (a + c) / 2, 1.3, (b + d) / 2, { cast: false }); f.rotation.y = -Math.atan2(d - b, c - a); f.userData.keepMat = true;
  for (let i = 0; i <= L / 3; i++) tagT(put(energy, new T.CylinderGeometry(.05, .06, 2.9, 6), steel, lerp(a, c, i * 3 / L), 1.45, lerp(b, d, i * 3 / L)), .12);
}
const eLamps = []; for (const [x, z] of [[-40, -30], [40, -30], [-40, 30], [40, 30], [0, 4]]) { tagT(put(energy, new T.CylinderGeometry(.08, .12, 9, 8), mat('post'), x, 4.5, z), .1); tagT(put(energy, rbox(1, .18, .4), lampHead, x, 9, z, { cast: false }), .8); const l = new T.PointLight(0xffc68e, 0, 34, 2); l.position.set(x, 8.6, z); energy.add(l); eLamps.push(l); }
/* pylons and lines leaving the yard */
for (const [x, z] of [[-80, 16], [-170, 16]]) { for (const sx of [-1.6, 1.6]) for (const sz of [-1.6, 1.6]) tagT(put(energy, new T.BoxGeometry(.3, 30, .3), steel, x + sx, 15, z + sz), .12); for (const y of [22, 27]) tagT(put(energy, new T.BoxGeometry(.4, .4, 18), steel, x, y, z), .12); }

/* ---------- field three: an airfield perimeter, by day ---------- */
const air = new T.Group(); air.visible = false; scene.add(air);
const asphT = canvasTex(512, (u, v, o) => { const n = fbm(u * 12, v * 12, 12) * .5 + Math.random() * .25, k = .55 + n * .5; o[0] = 92 * k; o[1] = 94 * k; o[2] = 96 * k; }, true, 30);
put(air, new T.PlaneGeometry(2400, 2400).rotateX(-Math.PI / 2), mat('grassA', { map: grassT, roughness: 1 }), 0, -.03, 0, { cast: false });
const asph = mat('asph', { map: asphT, normalMap: concN, normalScale: new T.Vector2(.4, .4), roughness: .9 });
put(air, new T.PlaneGeometry(5.5, 300).rotateX(-Math.PI / 2), asph, 0, .01, 0, { cast: false });
put(air, new T.PlaneGeometry(45, 900).rotateX(-Math.PI / 2).rotateY(Math.PI / 2), asph, 0, .012, -150, { cast: false });
{ const m = []; for (let x = -420; x < 420; x += 30) m.push(new T.PlaneGeometry(14, .8).rotateX(-Math.PI / 2).translate(x, .03, -150)); m.forEach(g => put(air, g, mark, 0, 0, 0, { cast: false })); }
/* fence with timber posts along the road */
const woodM = mat('wood', { color: 0x6b5a45, roughness: .95 });
{ const f = put(air, new T.PlaneGeometry(300, 2.2), linkM, 7.5, 1.3, 0, { cast: false }); f.rotation.y = Math.PI / 2; f.customDepthMaterial = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, alphaMap: linkT, alphaTest: .5 }); f.castShadow = true;
  for (let z = -150; z <= 150; z += 4) put(air, new T.CylinderGeometry(.09, .11, 2.6, 8), woodM, 7.5, 1.3, z); }
put(air, new T.CylinderGeometry(1.4, 1.4, 5, 32).rotateZ(Math.PI / 2), mat('rust', { color: 0x7a4428, metalness: .6, roughness: .7, map: grime }), 15, 1.45, 8);
/* the glass hangar */
const glassM = new T.MeshPhysicalMaterial({ color: 0x5f8c86, metalness: .85, roughness: .08, envMapIntensity: 1.2 });
{ const g = new T.Group(); g.position.set(-6, 0, -70); air.add(g);
  put(g, new T.BoxGeometry(80, 26, 44), glassM, 0, 13, 0);
  const mull = mat('mull', { color: 0x2c4a44, metalness: .6, roughness: .4 }); for (let x = -40; x <= 40; x += 8) put(g, new T.BoxGeometry(.5, 26, .5), mull, x, 13, 22.1); for (let y = 4; y < 26; y += 5.5) put(g, new T.BoxGeometry(80, .4, .5), mull, 0, y, 22.1);
  put(g, new T.BoxGeometry(84, 1.2, 46), mat('hroof', { color: 0x3d4448, metalness: .5, roughness: .5 }), 0, 26.6, 0);
  put(g, new T.BoxGeometry(70, 6, 12), mat('annex', { color: 0xe9e7e1, roughness: .7 }), 0, 3, 28);
  const wm = new T.MeshStandardMaterial({ color: 0x1b2328, metalness: .6, roughness: .15 }); for (let x = -32; x <= 32; x += 4) put(g, new T.PlaneGeometry(2.6, 1.6), wm, x, 3.4, 34.02, { cast: false });
  put(g, new T.BoxGeometry(3, 18, 3), mat('tower', { color: 0xe9e7e1, roughness: .7 }), 46, 9, 26); put(g, new T.BoxGeometry(10, 2, 3), mat('tower'), 51, 17, 26); }
/* pines: built later with the foliage cards (see the forest field) */
/* GPS ghost vs vision */
const ringG = new T.RingGeometry(1.6, 1.85, 64).rotateX(-Math.PI / 2);
const visRing = new T.Mesh(ringG, new T.MeshBasicMaterial({ color: 0xffb000, transparent: true, opacity: .9, depthWrite: false })), gpsRing = new T.Mesh(ringG, new T.MeshBasicMaterial({ color: 0xff5a4a, transparent: true, opacity: .85, depthWrite: false }));
visRing.userData.keepMat = gpsRing.userData.keepMat = true; air.add(visRing, gpsRing);
/* airfield twin: amber edges and attack paths */
const airTwin = new T.Group(); air.add(airTwin);
{ const em = new T.LineBasicMaterial({ color: 0xffb000, transparent: true, opacity: 0, depthWrite: false }); air.traverse(o => { if (o.isMesh && o.geometry.type === 'BoxGeometry' && o.geometry.parameters.width > 2) { const e = new T.LineSegments(new T.EdgesGeometry(o.geometry), em); o.getWorldPosition(e.position); e.position.sub(air.position); airTwin.add(e); } }); airTwin.userData.m = em; }
const gridU = { uO: { value: 0 } };
{ const gp = new T.Mesh(new T.PlaneGeometry(700, 700).rotateX(-Math.PI / 2), new T.ShaderMaterial({ uniforms: gridU, transparent: true, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: 'uniform float uO; varying vec3 vW; float ln(float x, float w){ return smoothstep(.5 - w, .5, abs(fract(x) - .5)); } void main(){ float g = max(ln(vW.x * .1, .03), ln(vW.z * .1, .03)), g2 = max(ln(vW.x * .5, .04), ln(vW.z * .5, .04)) * .35; float f = exp(-length(vW.xz) * .006); gl_FragColor = vec4(mix(vec3(.08, .09, .1), vec3(1., .69, 0.), g + g2), uO * (.35 + .65 * (g + g2)) * f); }' }));
  gp.position.y = .2; gp.userData.keepMat = true; air.add(gp); }
const airRed = links(5, 0xe8432f, false); [[[60, 0, 120], [7.5, 0, 40]], [[80, 0, 20], [7.5, 0, -10]], [[70, 0, -60], [7.5, 0, -60]], [[110, 0, 60], [7.5, 0, 70]], [[50, 0, -120], [7.5, 0, -110]]].forEach(([a, b], i) => airRed.set(i, tv.set(...a), tv2.set(...b))); airRed.done(); air.add(airRed.l);

[[UGV, .46], [UAV, .52], [HUM, .56]].forEach(([r, v]) => r.g.traverse(o => { if (o.isMesh) o.userData.t = v; }));
/* ---------- field four: a forest edge at dawn (prevention and exploration) ---------- */
const forest = new T.Group(); forest.visible = false; scene.add(forest);
const FU = { uTime: { value: 0 }, uWind: { value: 1 } };
/* terrain: domain-warped ridged noise, a valley along the fire track, mountains on the horizon */
const nh = (x, z) => { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s); };
const vn = (x, z) => { const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi, u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = zf * zf * zf * (zf * (zf * 6 - 15) + 10); return lerp(lerp(nh(xi, zi), nh(xi + 1, zi), u), lerp(nh(xi, zi + 1), nh(xi + 1, zi + 1), u), v); };
const fbm2 = (x, z, o = 5) => { let s = 0, a = .5, f = 1; for (let i = 0; i < o; i++) { s += a * vn(x * f + i * 17.3, z * f - i * 9.1); a *= .5; f *= 2.03; } return s; };
const ridged = (x, z, o = 5) => { let s = 0, a = .5, f = 1, w = 1; for (let i = 0; i < o; i++) { let n = 1 - Math.abs(vn(x * f + i * 31.7, z * f + i * 7.9) * 2 - 1); n *= n; n *= w; w = clamp(n * 1.6, 0, 1); s += a * n; a *= .5; f *= 2.1; } return s; };
const FH = (x, z) => {
  const wx = x + 46 * (fbm2(x / 230 + 3, z / 230) - .5), wz = z + 46 * (fbm2(x / 230, z / 230 + 7) - .5);
  const val = z + 10 - x * .35, valley = 11 * Math.exp(-(val * val) / 1800);
  const far = 85 * sst(300, 560, Math.hypot(x, z)) * (.35 + ridged(x / 520 + 5, z / 520));
  return 30 * ridged(wx / 300, wz / 300) + 9 * (fbm2(wx / 105, wz / 105) - .5) + 1.6 * (fbm2(x / 21, z / 21) - .5) - valley + far - 14;
};
const TRACK = []; for (let i = 0; i <= 80; i++) { const s = i / 80, x = lerp(-150, 120, s), z = 40 * Math.sin(s * 3.1) + lerp(70, -60, s); TRACK.push([x, z]); }
const HOTP = new T.Vector3(64, 0, -46); HOTP.y = FH(HOTP.x, HOTP.z);
const SURV = { x0: -40, x1: 140, z0: -120, z1: 40, n: 7 };
/* procedural ground layers (albedo detail), plus a macro noise texture to break repetition */
const layer = (base, spread, fn) => canvasTex(512, (u, v, o) => { const k = fn(u, v); o[0] = base[0] * k; o[1] = base[1] * k; o[2] = base[2] * k; }, true, 1);
const grassD = layer([62, 84, 40], 0, (u, v) => .52 + fbm(u * 26, v * 26, 26, 4) * .55 + (Math.random() - .5) * .3 + (fbm(u * 90, v * 7, 90, 2) > .62 ? .22 : 0));
const dryD = layer([150, 126, 76], 0, (u, v) => .55 + fbm(u * 22, v * 22, 22, 4) * .5 + (Math.random() - .5) * .28 + (fbm(u * 120, v * 9, 120, 2) > .6 ? .18 : 0));
const soilD = layer([98, 80, 60], 0, (u, v) => .5 + fbm(u * 18, v * 18, 18, 4) * .55 + (Math.random() < .03 ? .45 : 0) + (Math.random() - .5) * .15);
const rockD = layer([124, 120, 112], 0, (u, v) => { const n = fbm(u * 8, v * 8, 8, 5), c = Math.abs(fbm(u * 14 + 3, v * 14, 14, 3) - .5) < .025 ? .45 : 1; return (.5 + n * .65 + (Math.random() - .5) * .12) * c; });
const macroT = canvasTex(256, (u, v, o) => { o[0] = 255 * fbm(u * 6, v * 6, 6, 5); o[1] = 255 * fbm(u * 9 + 3, v * 9, 9, 4); o[2] = 255 * fbm(u * 4, v * 4 + 5, 4, 4); }, false, 1);
[grassD, dryD, soilD, rockD, macroT].forEach(t => { t.repeat.set(1, 1); });
const groundMat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: .95, metalness: 0 });
groundMat.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, { tG: { value: grassD }, tD: { value: dryD }, tS: { value: soilD }, tR: { value: rockD }, tM: { value: macroT } });
  sh.vertexShader = 'varying vec3 vWP; varying vec3 vWN;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n vWP = (modelMatrix * vec4(transformed, 1.)).xyz; vWN = normalize(mat3(modelMatrix) * objectNormal);');
  sh.fragmentShader = `uniform sampler2D tG, tD, tS, tR, tM; varying vec3 vWP; varying vec3 vWN;
vec3 perturbN(vec3 p, vec3 n, vec2 dH, float fd){ vec3 sx = normalize(dFdx(p)), sy = normalize(dFdy(p)); vec3 r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1) * fd; vec3 g = sign(det) * (dH.x * r1 + dH.y * r2); return normalize(abs(det) * n - g); }
` + sh.fragmentShader
    .replace('#include <map_fragment>', `vec2 wp = vWP.xz; vec3 mac = texture2D(tM, wp / 640.).rgb, mac2 = texture2D(tM, wp / 95. + .37).rgb;
  float slope = 1. - clamp(normalize(vWN).y, 0., 1.);
  vec3 cG = texture2D(tG, wp / 3.6).rgb * .6 + texture2D(tG, wp / 17.).rgb * .4, cD = texture2D(tD, wp / 4.3).rgb * .6 + texture2D(tD, wp / 21.).rgb * .4, cS = texture2D(tS, wp / 2.8).rgb;
  vec3 bw = pow(abs(normalize(vWN)), vec3(4.)); bw /= (bw.x + bw.y + bw.z);
  vec3 cR = texture2D(tR, vWP.zy / 7.).rgb * bw.x + texture2D(tR, vWP.xz / 7.).rgb * bw.y + texture2D(tR, vWP.xy / 7.).rgb * bw.z;
  float wDry = smoothstep(.42, .66, mac.r + vWP.y * .004 + (mac2.g - .5) * .25);
  vec3 col = mix(cG, cD, wDry);
  float wSoil = smoothstep(.62, .8, mac2.r) * .75; col = mix(col, cS, wSoil);
  float wRock = smoothstep(.3, .52, slope + (mac2.b - .5) * .22); col = mix(col, cR, wRock);
  col *= .7 + .6 * mac.b; col = mix(col, col * vec3(1.06, 1., .9), smoothstep(.45, .7, mac2.g));
  diffuseColor.rgb *= col; float hgt = dot(col, vec3(.333));`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(.97, .84, wRock);')
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n normal = perturbN(-vViewPosition, normal, vec2(dFdx(hgt), dFdy(hgt)) * (1.2 + 1.6 * wRock), faceDirection);');
};
{ const N = small ? 150 : 230, g = new T.PlaneGeometry(1200, 1200, N, N).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, FH(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const ground = put(forest, g, groundMat, 0, 0, 0, { cast: false }); ground.userData.t = .34; ground.receiveShadow = true;
  /* living-map overlay: contours, survey coverage, the hotspot */
  const MU = { uO: { value: 0 }, uCov: { value: 0 }, uHot: { value: new T.Vector2(HOTP.x, HOTP.z) }, uT: { value: 0 }, uS: { value: new T.Vector4(SURV.x0, SURV.x1, SURV.z0, SURV.z1) } };
  const ov = new T.Mesh(g, new T.ShaderMaterial({ uniforms: MU, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `uniform float uO, uCov, uT; uniform vec2 uHot; uniform vec4 uS; varying vec3 vW;
void main(){ float h = vW.y, c = abs(fract(h / 2.) - .5), c5 = abs(fract(h / 10.) - .5);
  float line = (1. - smoothstep(.0, .06, c)) * .45 + (1. - smoothstep(.0, .035, c5)) * .9;
  vec3 col = mix(vec3(.05, .07, .07), vec3(.16, .2, .18), smoothstep(-15., 30., h));
  col = mix(col, vec3(.95, .9, .8), line * .55);
  float inS = step(uS.x, vW.x) * step(vW.x, uS.y) * step(uS.z, vW.z) * step(vW.z, uS.w);
  float cov = uCov * 7., strip = floor((vW.z - uS.z) / (uS.w - uS.z) * 7.), full = step(strip + 1., cov), fx = (vW.x - uS.x) / (uS.y - uS.x); fx = mod(strip, 2.) > .5 ? 1. - fx : fx;
  float done = full + step(strip, cov) * (1. - full) * step(fx, fract(cov));
  col = mix(col, vec3(1., .69, 0.), inS * clamp(done, 0., 1.) * .16);
  float edge = inS * (1. - smoothstep(0., 1.2, min(min(vW.x - uS.x, uS.y - vW.x), min(vW.z - uS.z, uS.w - vW.z))));
  col = mix(col, vec3(1., .69, 0.), edge * .9);
  float d = length(vW.xz - uHot); col = mix(col, vec3(1., .35, .25), (1. - smoothstep(4., 7., d)) * .85 + (1. - smoothstep(.0, 1., abs(d - 10. - 4. * fract(uT * .5)))) * .7);
  gl_FragColor = vec4(col, uO * .92); }` }));
  ov.userData.keepMat = true; ov.renderOrder = 2; forest.add(ov); forest.userData.MU = MU; }
/* the fire track: a dirt ribbon draped on the hills, with ruts */
{ const pos = [], uv = [], idx = []; let L = 0;
  for (let i = 0; i < TRACK.length; i++) { const [x, z] = TRACK[i], [x2, z2] = TRACK[Math.min(i + 1, TRACK.length - 1)], [x0, z0] = TRACK[Math.max(i - 1, 0)], dx = x2 - x0, dz = z2 - z0, l = Math.hypot(dx, dz) || 1, nx = -dz / l * 2.4, nz = dx / l * 2.4;
    if (i) L += Math.hypot(x - TRACK[i - 1][0], z - TRACK[i - 1][1]);
    pos.push(x + nx, FH(x + nx, z + nz) + .32, z + nz, x - nx, FH(x - nx, z - nz) + .32, z - nz); uv.push(0, L / 4, 1, L / 4); if (i) { const a = i * 2; idx.push(a - 2, a - 1, a, a - 1, a + 1, a); } }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  const rutT = canvasTex(256, (u, v, o) => { const r = Math.exp(-((u - .3) ** 2) / .004) + Math.exp(-((u - .7) ** 2) / .004), n = fbm(u * 8, v * 8, 8, 4), k = (.55 + n * .45 + (Math.random() - .5) * .2) * (1 - r * .22), e = sst(0, .14, u) * sst(1, .86, u); o[0] = 120 * k; o[1] = 98 * k; o[2] = 72 * k; o[3] = 255 * e; }, true, 1);
  rutT.wrapS = T.ClampToEdgeWrapping;
  put(forest, g, new T.MeshStandardMaterial({ map: rutT, roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), 0, 0, 0, { cast: false }).userData.t = .33; }
const nearTrack = (x, z) => { let d = 1e9; for (let i = 0; i < TRACK.length; i += 2) { const [a, b] = TRACK[i]; d = Math.min(d, Math.hypot(a - x, b - z)); } return d; };
const slopeAt = (x, z) => { const e = 1.5, hx = FH(x + e, z) - FH(x - e, z), hz = FH(x, z + e) - FH(x, z - e); return Math.hypot(hx, hz) / (2 * e); };
/* foliage: soft spherical normals, colour per vertex, wind in the crowns */
const windify = m => { m.onBeforeCompile = sh => { sh.uniforms.uTime = FU.uTime; sh.uniforms.uWind = FU.uWind; sh.vertexShader = 'uniform float uTime, uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  #ifdef USE_INSTANCING
  float ph = instanceMatrix[3].x * .07 + instanceMatrix[3].z * .05;
  #else
  float ph = 0.;
  #endif
  float bend = max(0., position.y - 3.) * .018 * uWind; transformed.x += sin(uTime * 1.25 + ph) * bend; transformed.z += cos(uTime * .9 + ph * 1.3) * bend * .6;`); }; return m; };
function blobs(list, cols) {
  /* list: [x, y, z, rx, ry, rz]; each blob gets outward normals and a colour shading darker underneath */
  const gs = list.map(([x, y, z, rx, ry, rz], k) => { const g = new T.IcosahedronGeometry(1, 2).toNonIndexed(), p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { const j = 1 + (vn(p.getX(i) * 2.3 + k * 4, p.getY(i) * 2.3 + p.getZ(i) * 1.7) - .5) * .5; p.setXYZ(i, p.getX(i) * rx * j, p.getY(i) * ry * j, p.getZ(i) * rz * j); n.setXYZ(i, p.getX(i) / rx, p.getY(i) / ry * .8 + .25, p.getZ(i) / rz); const sh = .62 + .38 * clamp(p.getY(i) / ry * .5 + .5, 0, 1); c.set([cols[0] * sh, cols[1] * sh, cols[2] * sh], i * 3); }
    g.translate(x, y, z); g.normalizeNormals(); g.setAttribute('color', new T.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g; });
  return mergeGeometries(gs);
}
const barkCol = (g, col) => { const c = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < c.length; i += 3) c.set(col, i); g.setAttribute('color', new T.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g; };
/* trees built like game foliage: bark-textured trunks, crowns of needle and leaf cards with soft outward normals, a dark core for density */
const cardTex = (draw) => { const cv = document.createElement('canvas'); cv.width = cv.height = 512; const g = cv.getContext('2d'); g.clearRect(0, 0, 512, 512); draw(g); const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
const needleT = cardTex(g => { for (let c = 0; c < 14; c++) { const cx = 80 + Math.random() * 352, cy = 80 + Math.random() * 352; for (let k = 0; k < 210; k++) { const a = Math.random() * 6.283, l = 30 + Math.random() * 70, sh = Math.random(); g.strokeStyle = `rgb(${38 + sh * 52},${64 + sh * 62},${28 + sh * 24})`; g.lineWidth = 1.6 + Math.random() * 1.4; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l * .8); g.stroke(); } } });
const leafT = cardTex(g => { for (let k = 0; k < 1300; k++) { const x = 30 + Math.random() * 452, y = 30 + Math.random() * 452, r = Math.hypot(x - 256, y - 256); if (r > 230 && Math.random() < .8) continue; const sh = Math.random(); g.fillStyle = `rgb(${44 + sh * 54},${66 + sh * 58},${30 + sh * 24})`; g.save(); g.translate(x, y); g.rotate(Math.random() * 6.283); g.beginPath(); g.ellipse(0, 0, 9 + Math.random() * 6, 4 + Math.random() * 3, 0, 0, 6.283); g.fill(); g.restore(); } });
const barkT = (() => { const t = canvasTex(256, (u, v, o) => { const f = Math.abs(fbm(u * 10, v * 3, 10, 4) - .5), fiss = f < .05 ? .45 : 1, n = .6 + fbm(u * 24, v * 48, 24, 3) * .45; const k = n * fiss; o[0] = 96 * k; o[1] = 82 * k; o[2] = 70 * k; }, true, 1); t.repeat.set(2, 6); return t; })();
function cards(n, cx, cy, cz, rx, ry, rz, size, flat) {
  const pos = [], nor = [], uv = [], col = [], center = new T.Vector3(cx, cy, cz), m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), p = new T.Vector3(), d = new T.Vector3();
  for (let i = 0; i < n; i++) {
    let x, y, z; do { x = Math.random() * 2 - 1; y = Math.random() * 2 - 1; z = Math.random() * 2 - 1; } while (x * x + y * y + z * z > 1);
    p.set(cx + x * rx, cy + y * ry, cz + z * rz); const s = size * (.75 + Math.random() * .5);
    e.set(flat ? -Math.PI / 2 + (Math.random() - .5) * .9 : Math.random() * 6.28, Math.random() * 6.28, flat ? (Math.random() - .5) * .9 : Math.random() * 6.28); q.setFromEuler(e); m.compose(p, q, tv2.set(s, s, s));
    const shade = .7 + .3 * clamp((p.y - (cy - ry)) / (2 * ry), 0, 1);
    for (const [a, b] of [[-.5, -.5], [.5, -.5], [.5, .5], [-.5, -.5], [.5, .5], [-.5, .5]]) { const v = tv.set(a, b, 0).applyMatrix4(m); pos.push(v.x, v.y, v.z); d.copy(v).sub(center); d.y *= 1.4; d.normalize(); nor.push(d.x, d.y + .25, d.z); uv.push(a + .5, b + .5); col.push(shade, shade, shade); }
  }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.normalizeNormals(); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new T.Float32BufferAttribute(col, 3)); return g;
}
const foliageMat = map => { const m = windify(new T.MeshStandardMaterial({ map, alphaTest: .45, side: T.DoubleSide, vertexColors: true, roughness: .88 })); return m; };
const depthFor = map => new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map, alphaTest: .45 });
{ /* maritime pine: straight bole, crown of needle clumps on upturned branches in the top third */
  const pineVariant = seed => { const parts = [new T.CylinderGeometry(.2, .44, 15.5, 9, 8).translate(0, 7.75, 0)], crown = [], core = [];
    const nC = 8; for (let k = 0; k < nC; k++) { const a = k * 2.399 + seed * 1.7 + R(-.3, .3), r = k === nC - 1 ? 0 : R(1.6, 3.4) * (1 - k / (nC * 1.6)), y = 10.8 + k * .78 + R(-.3, .3), x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (r > .4) { const L = Math.hypot(r, 1.4), b = new T.CylinderGeometry(.05, .12, L, 6).translate(0, L / 2, 0); b.rotateZ(-Math.atan2(r, 1.4)); b.rotateY(-a); b.translate(0, y - 1.4, 0); parts.push(b); }
      const cr = k === nC - 1 ? 1.5 : R(1.4, 2), cy = .75 + R(0, .3); crown.push(cards(26, x, y + .2, z, cr, cy, cr, 2.3, false), cards(8, x, y + cy * .6, z, cr * .8, .3, cr * .8, 2, true)); core.push([x, y + .1, z, cr * .62, cy * .55, cr * .62]); }
    const tr = mergeGeometries(parts), p = tr.attributes.position; for (let i = 0; i < p.count; i++) { const yy = p.getY(i); p.setX(i, p.getX(i) + yy * yy * .003); } tr.computeVertexNormals();
    return [tr, mergeGeometries(crown), blobs(core, [.035, .055, .03])]; };
  /* cork oak: short thick trunk, broad rounded crown of leaf clumps */
  const oakVariant = seed => { const parts = [new T.CylinderGeometry(.36, .66, 3.2, 9).translate(0, 1.6, 0)], crown = [], core = [];
    for (let k = 0; k < 7; k++) { const a = k * 2.399 + seed * 2.1, r = k === 6 ? 0 : R(2, 3.6), y = k === 6 ? 6.6 : R(4.6, 6.2), x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (r > .4) { const L = Math.hypot(r, y - 2.6), b = new T.CylinderGeometry(.12, .26, L, 7).translate(0, L / 2, 0); b.rotateZ(-Math.atan2(r, y - 2.6)); b.rotateY(-a); b.translate(0, 2.6, 0); parts.push(b); }
      const cr = R(2, 2.6); crown.push(cards(30, x, y, z, cr, cr * .62, cr, 2.2, false)); core.push([x, y - .1, z, cr * .7, cr * .45, cr * .7]); }
    return [mergeGeometries(parts), mergeGeometries(crown), blobs(core, [.04, .055, .03])]; };
  const nP = small ? 520 : 1300, nO = small ? 170 : 380, bark = windify(new T.MeshStandardMaterial({ map: barkT, roughness: .95 })), coreM = windify(new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, envMapIntensity: .35 }));
  const pineF = foliageMat(needleT), oakF = foliageMat(leafT);
  const sets = [[nP, [pineVariant(0), pineVariant(1)], pineF, needleT, .43, .8, 1.25], [nO, [oakVariant(0), oakVariant(1)], oakF, leafT, .4, .8, 1.25]];
  for (const [n, variants, fm, tex, dense, sMin, sMax] of sets) {
    const ms = variants.map(([trunk, crown, core]) => { const mT = new T.InstancedMesh(trunk, bark, n), mC = new T.InstancedMesh(crown, fm, n), mK = new T.InstancedMesh(core, coreM, n); mC.customDepthMaterial = depthFor(tex); return [mT, mC, mK, 0]; });
    let i = 0, guard = 0;
    while (i < n && guard++ < n * 40) { const x = R(-430, 430), z = R(-430, 430), f = fbm2((x + 450) / 95, (z + 450) / 95, 3) + (vn(x / 14, z / 14) - .5) * .12, y = FH(x, z); if (f < dense || slopeAt(x, z) > .55 || nearTrack(x, z) < 7 || Math.hypot(x - HOTP.x, z - HOTP.z) < 11 || Math.hypot(x, z) > 440) continue; const s = R(sMin, sMax) * (.85 + (f - dense) * .9), v = ms[i % 2]; tm.compose(tv.set(x, y - .35, z), tq.setFromAxisAngle(tv2.set(0, 1, 0), R(0, 6.28)), tv2.set(s, s * R(.88, 1.14), s)); for (let j = 0; j < 3; j++) v[j].setMatrixAt(v[3], tm); v[1].setColorAt(v[3], tc.setRGB(R(.82, 1.08), R(.86, 1.1), R(.74, .98))); v[3]++; i++; }
    for (const v of ms) { v.slice(0, 3).forEach(m => { m.count = v[3]; m.castShadow = !small; m.receiveShadow = true; m.userData.t = .23; forest.add(m); }); v[0].userData.t = .26; }
  } }
/* airfield conifers: needle cards stacked in a cone around a bark trunk */
{ const crown = mergeGeometries(Array.from({ length: 10 }, (_, k) => { const w = 3 * (1 - k / 10.5) + .3; return mergeGeometries([cards(16, 0, 2.2 + k * 1.1, 0, w, .7, w, 1.9 - k * .1, false), cards(8, 0, 2.5 + k * 1.1, 0, w * .9, .25, w * .9, 1.8 - k * .1, true)]); }));
  const core = blobs([[0, 4.6, 0, 1.7, 3, 1.7], [0, 8.4, 0, .9, 2.4, .9]], [.03, .045, .028]);
  const trunk = new T.CylinderGeometry(.16, .3, 12.5, 8).translate(0, 6.2, 0);
  const n = 140, mT = new T.InstancedMesh(trunk, windify(new T.MeshStandardMaterial({ map: barkT, roughness: .95 })), n), mC = new T.InstancedMesh(crown, foliageMat(needleT), n), mK = new T.InstancedMesh(core, windify(new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, envMapIntensity: .35 })), n);
  mC.customDepthMaterial = depthFor(needleT);
  for (let i = 0; i < n; i++) { const left = i < 70, x = left ? R(-140, -16) : R(30, 160), z = left ? R(-40, 150) : R(30, 150), s = R(.8, 1.4); tm.compose(tv.set(x, 0, z), tq.setFromAxisAngle(tv2.set(0, 1, 0), R(0, 6.28)), tv2.set(s, s * R(.9, 1.2), s)); [mT, mC, mK].forEach(m => m.setMatrixAt(i, tm)); mC.setColorAt(i, tc.setRGB(R(.78, 1.05), R(.85, 1.12), R(.75, 1))); }
  [mT, mC, mK].forEach(m => { m.castShadow = true; m.receiveShadow = true; air.add(m); }); }
/* ground cover: gorse and heather as leaf cards */
{ const shrub = mergeGeometries([cards(14, 0, .55, 0, .9, .45, .9, 1.1, false), cards(6, .6, .4, .3, .5, .3, .5, .9, false)]);
  const nS = small ? 1400 : 3600, mS = new T.InstancedMesh(shrub, foliageMat(leafT), nS); mS.customDepthMaterial = depthFor(leafT); let i = 0, guard = 0;
  while (i < nS && guard++ < nS * 40) { const x = R(-330, 330), z = R(-330, 330), pm = fbm2(x / 38 + 11, z / 38 - 4, 3); if (pm < .47 && Math.random() > .12) continue; if (slopeAt(x, z) > .45 || nearTrack(x, z) < 3.5 || Math.hypot(x - HOTP.x, z - HOTP.z) < 6) continue; const s = R(.6, 1.6); tm.compose(tv.set(x, FH(x, z) - .1, z), tq.setFromAxisAngle(tv2.set(0, 1, 0), R(0, 6.28)), tv2.set(s, s * R(.7, 1.2), s)); mS.setMatrixAt(i, tm); const sp = Math.random(); mS.setColorAt(i, sp < .07 ? tc.setRGB(2, 1.75, .5) : sp < .22 ? tc.setRGB(1.35, 1.02, .72) : sp < .4 ? tc.setRGB(1.05, 1.1, .95) : tc.setRGB(R(.8, 1.1), R(.85, 1.12), R(.7, .98))); i++; }
  mS.count = i; mS.receiveShadow = true; mS.castShadow = !small; mS.userData.t = .26; forest.add(mS);

  const rockG = (() => { const g = new T.DodecahedronGeometry(1, 1).toNonIndexed(), p = g.attributes.position; for (let k = 0; k < p.count; k++) { const j = .75 + vn(p.getX(k) * 2 + 9, p.getZ(k) * 2 + p.getY(k)) * .5; p.setXYZ(k, p.getX(k) * j, p.getY(k) * j * .7, p.getZ(k) * j); } g.computeVertexNormals(); g.deleteAttribute('uv'); return g; })();
  const nR = small ? 260 : 700, mR = new T.InstancedMesh(rockG, new T.MeshStandardMaterial({ color: 0x8a857c, roughness: .9, flatShading: true }), nR); i = 0; guard = 0;
  while (i < nR && guard++ < nR * 30) { const x = R(-380, 380), z = R(-380, 380), sl = slopeAt(x, z); if (sl < .28 && Math.random() > .08) continue; if (nearTrack(x, z) < 4) continue; const s = R(.4, 2.6); tm.compose(tv.set(x, FH(x, z) - s * .25, z), tq.setFromEuler(new T.Euler(R(-.3, .3), R(0, 6.28), R(-.3, .3))), tv2.set(s, s, s)); mR.setMatrixAt(i, tm); mR.setColorAt(i, tc.setHSL(.1, .06, R(.38, .6))); i++; }
  mR.count = i; mR.castShadow = !small; mR.receiveShadow = true; mR.userData.t = .3; forest.add(mR);
  const bladeT = (() => { const cv = document.createElement('canvas'); cv.width = 128; cv.height = 128; const g = cv.getContext('2d'); g.clearRect(0, 0, 128, 128); for (let k = 0; k < 34; k++) { const x = 8 + Math.random() * 112, h = 50 + Math.random() * 76, lean = (Math.random() - .5) * 46, w = 1.6 + Math.random() * 2.2, r = Math.random(), dry = r < .38; const gr = g.createLinearGradient(0, 128, 0, 128 - h); gr.addColorStop(0, dry ? 'rgb(70,62,40)' : 'rgb(38,52,26)'); gr.addColorStop(1, dry ? `rgb(${176 + r * 40},${156 + r * 30},${104 + r * 20})` : `rgb(${92 + r * 40},${116 + r * 30},${54 + r * 16})`); g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, 128); g.quadraticCurveTo(x + lean * .35 - w * .5, 128 - h * .55, x + lean, 128 - h); g.quadraticCurveTo(x + lean * .35 + w * .5, 128 - h * .55, x + w, 128); g.closePath(); g.fill(); } const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t; })();
  const tuft = mergeGeometries([0, 1.05, 2.1].map(a => new T.PlaneGeometry(.85, .6).translate(0, .3, 0).rotateY(a)));
  const nG = small ? 4000 : 15000, mG = new T.InstancedMesh(tuft, windify(new T.MeshStandardMaterial({ map: bladeT, alphaTest: .45, side: T.DoubleSide, roughness: 1 })), nG); i = 0; guard = 0;
  while (i < nG && guard++ < nG * 10) { const k = Math.floor(R(0, TRACK.length)), [tx, tz] = TRACK[k], x = tx + R(-26, 26), z = tz + R(-26, 26); if (nearTrack(x, z) < 2.8 || slopeAt(x, z) > .5) continue; const s = R(.55, 1.15); tm.compose(tv.set(x, FH(x, z) - .05, z), tq.setFromAxisAngle(tv2.set(0, 1, 0), R(0, 6.28)), tv2.set(s, s * R(.7, 1.25), s)); mG.setMatrixAt(i, tm); const b = R(.85, 1.08); mG.setColorAt(i, tc.setRGB(b, b * R(.97, 1.03), b * R(.9, 1))); i++; }
  mG.count = i; mG.userData.t = .28; mG.userData.foliage = true; forest.add(mG); }
/* ---------- land around the port, the substation and the airfield: level where things are built, rising into hills beyond ---------- */
const bladeT2 = (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d'); g.clearRect(0, 0, 128, 128);
  for (let k = 0; k < 34; k++) { const x = 8 + Math.random() * 112, h = 50 + Math.random() * 76, lean = (Math.random() - .5) * 46, w = 1.6 + Math.random() * 2.2, r = Math.random(), dry = r < .42; const gr = g.createLinearGradient(0, 128, 0, 128 - h); gr.addColorStop(0, dry ? 'rgb(66,60,40)' : 'rgb(34,48,24)'); gr.addColorStop(1, dry ? `rgb(${170 + r * 40},${150 + r * 30},${100 + r * 20})` : `rgb(${86 + r * 40},${112 + r * 30},${52 + r * 16})`); g.fillStyle = gr; g.beginPath(); g.moveTo(x - w, 128); g.quadraticCurveTo(x + lean * .35 - w * .5, 128 - h * .55, x + lean, 128 - h); g.quadraticCurveTo(x + lean * .35 + w * .5, 128 - h * .55, x + w, 128); g.closePath(); g.fill(); }
  const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; })();
const tuftMat2 = windify(new T.MeshStandardMaterial({ map: bladeT2, alphaTest: .45, side: T.DoubleSide, roughness: 1 }));
function landFor(group, flats, ext, o = {}) {
  const dRect = (x, z) => { let d = 1e9; for (const [a, b, c, e] of flats) d = Math.min(d, Math.hypot(Math.max(a - x, 0, x - c), Math.max(b - z, 0, z - e))); return d; };
  const H = (x, z) => { const d = dRect(x, z), far = sst(o.near ?? 12, o.far ?? 130, d), near = sst(2, 10, d);
    const hills = (o.amp ?? 26) * ridged(x / 380 + 3, z / 380 - 5) + 8 * (fbm2(x / 140, z / 140) - .5) + 2 * (fbm2(x / 28, z / 28) - .5);
    let h = Math.max(0, hills - 4) * far + .4 * (fbm2(x / 7, z / 7) - .5) * near - .45 * Math.exp(-((d - 6) ** 2) / 6) * near;
    if (o.shore) h = o.shore(x, z, h); return h + (o.base ?? -.06); };
  const [X0, X1, Z0, Z1] = ext, N = small ? 150 : 260, cx = (X0 + X1) / 2, cz = (Z0 + Z1) / 2, g = new T.PlaneGeometry(X1 - X0, Z1 - Z0, N, N).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, H(p.getX(i) + cx, p.getZ(i) + cz));
  g.computeVertexNormals();
  const m = put(group, g, groundMat, cx, 0, cz, { cast: false }); m.userData.t = o.t ?? .12;
  /* grass tufts where the land meets what is built, thinning out into the fields */
  const nG = small ? 2500 : 7000, gi = new T.InstancedMesh(mergeGeometries([0, 1.05, 2.1].map(a => new T.PlaneGeometry(.85, .6).translate(0, .3, 0).rotateY(a))), tuftMat2, nG); let i = 0, guard = 0;
  const [ox, oz, RC] = o.cover || [0, 0, 160];
  while (i < nG && guard++ < nG * 12) { const a = R0() * 6.283, r = Math.sqrt(R0()) * RC, x = ox + Math.cos(a) * r, z = oz + Math.sin(a) * r, d = dRect(x, z); if (d < 1.2 || Math.random() > .3 + .7 * Math.exp(-d / 30)) continue; const y = H(x, z); if (y < -1.4) continue; const s = R(.55, 1.15); tm.compose(tv.set(x, y - .04, z), tq.setFromAxisAngle(tv2.set(0, 1, 0), R(0, 6.28)), tv2.set(s, s * R(.7, 1.25), s)); gi.setMatrixAt(i, tm); const k = R(.82, 1.08); gi.setColorAt(i, tc.setRGB(k, k * R(.96, 1.03), k * R(.88, 1))); i++; }
  gi.count = i; gi.receiveShadow = true; gi.userData.t = o.t ?? .12; gi.userData.foliage = true; group.add(gi);
  return { H, dRect, mesh: m };
}
const R0 = Math.random;
/* the port: hills inland, a beach where the land meets the sea beside the quay */
const PORTLAND = landFor(site, [[-130, -40, 130, 80]], [-900, 900, -48, 1000], { shore: (x, z, h) => lerp(-2.6, h, sst(-44, -16, z)), cover: [0, 60, 200], t: .14 });
/* the substation: its pad and the two pylons stay level */
const ENLAND = landFor(energy, [[-47, -37, 47, 37], [-84, 12, -76, 20], [-174, 12, -166, 20]], [-700, 700, -700, 700], { cover: [0, 0, 170], t: .12 });
energy.children.filter(o => o.isMesh && o.material === MAT.grass && o.geometry.type === 'PlaneGeometry' && o.geometry.parameters.width >= 1400).forEach(o => energy.remove(o));
/* the airfield: runway, road, fence, hangar and tank stay level; the conifers stand on the land */
const AIRLAND = landFor(air, [[-452, -174, 452, -126], [-4, -152, 9.5, 152], [-50, -94, 58, -34], [11, 4, 19, 12]], [-1100, 1100, -1100, 1100], { amp: 22, near: 16, far: 170, cover: [0, -20, 190], t: .12 });
air.children.filter(o => o.isMesh && o.material === MAT.grassA).forEach(o => air.remove(o));
air.children.forEach(o => { if (!o.isInstancedMesh || o.userData.foliage) return; for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, tm); tm.decompose(tv, tq, tv2); tv.y += AIRLAND.H(tv.x, tv.z) + .06; tm.compose(tv, tq, tv2); o.setMatrixAt(i, tm); } o.instanceMatrix.needsUpdate = true; o.boundingSphere = null; });
/* valley mist: soft layers that the hills cut through */
const mistU = { uTime: FU.uTime, uCol: { value: new T.Color(0xcfc6b8) }, uO: { value: .3 } };
const MIST = [-9, -6, -3].map((y, k) => { const m = new T.Mesh(new T.PlaneGeometry(1100, 1100).rotateX(-Math.PI / 2), new T.ShaderMaterial({ uniforms: mistU, transparent: true, depthWrite: false, fog: false,
  vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
  fragmentShader: `uniform float uTime, uO; uniform vec3 uCol; varying vec3 vW; float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main(){ vec2 p = vW.xz / 70. + vec2(uTime * .012, uTime * .004) + ${k}.7; float v = n(p) * .55 + n(p * 2.1) * .3 + n(p * 4.3) * .15; float d = length(vW.xz - cameraPosition.xz); float a = smoothstep(.35, .8, v) * uO * ${(.32 - k * .06).toFixed(2)} * (1. - smoothstep(380., 560., d)) * smoothstep(70., 190., d); gl_FragColor = vec4(uCol, a); }` }));
  m.position.y = y; m.renderOrder = 1; m.userData.keepMat = true; forest.add(m); return m; });
/* the smouldering patch: charred ground, embers, glow, smoke */
const ember = new T.MeshStandardMaterial({ color: 0x1a1210, emissive: 0xff5a1a, emissiveIntensity: 0, roughness: 1 }), EMB = [];
const fireGlow = new T.PointLight(0xff6a2a, 0, 26, 2); fireGlow.position.copy(HOTP).add(tv.set(0, 1.2, 0)); forest.add(fireGlow);
{ const c = put(forest, new T.CircleGeometry(4.6, 32).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ color: 0x15110e, roughness: 1, transparent: true, opacity: .92, polygonOffset: true, polygonOffsetFactor: -3 }), HOTP.x, HOTP.y + .15, HOTP.z, { cast: false }); c.userData.t = .7;
  for (let i = 0; i < 22; i++) { const a = R(0, 6.28), r = R(0, 3.4), x = HOTP.x + Math.cos(a) * r, z = HOTP.z + Math.sin(a) * r, e = put(forest, new T.SphereGeometry(R(.12, .3), 6, 4), ember, x, FH(x, z) + .12, z, { cast: false }); e.userData.keepMat = true; EMB.push(e); } }
const hotDisc = new T.Mesh(new T.CircleGeometry(11, 48).rotateX(-Math.PI / 2), new T.ShaderMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, uniforms: { uT: FU.uTime, uStops: thermU.uStops },
  vertexShader: 'varying vec2 vP; void main(){ vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `uniform float uT; uniform vec3 uStops[6]; varying vec2 vP;
vec3 iron(float t){ t = clamp(t, 0., 1.); if (t < .22) return mix(uStops[0], uStops[1], t / .22); if (t < .45) return mix(uStops[1], uStops[2], (t - .22) / .23); if (t < .65) return mix(uStops[2], uStops[3], (t - .45) / .2); if (t < .82) return mix(uStops[3], uStops[4], (t - .65) / .17); return mix(uStops[4], uStops[5], (t - .82) / .18); }
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){ float r = length(vP) / 11.; float n = h(floor(vP * 3.) + floor(uT * 6.)) * .06; float core = exp(-r * r * 9.) + .35 * exp(-pow((r - .18) * 6., 2.)) * (.8 + .2 * sin(atan(vP.y, vP.x) * 5. + uT)); float tt = .3 + .72 * core + n; gl_FragColor = vec4(iron(tt), smoothstep(1., .55, r)); }` }));
hotDisc.position.copy(HOTP).add(tv.set(0, .25, 0)); hotDisc.userData.keepMat = true; hotDisc.visible = false; forest.add(hotDisc);
const smokeT = (() => { const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d'), gr = g.createRadialGradient(64, 64, 4, 64, 64, 62); gr.addColorStop(0, 'rgba(255,255,255,.55)'); gr.addColorStop(.5, 'rgba(255,255,255,.2)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; return t; })();
const SMOKE = []; for (let i = 0; i < 56; i++) { const s = new T.Sprite(new T.SpriteMaterial({ map: smokeT, color: 0xb9b2a8, transparent: true, depthWrite: false, opacity: 0, rotation: R(0, 6.28) })); s.userData = { ph: i / 56, keepMat: true }; forest.add(s); SMOKE.push(s); }
function smoke(t, on) { for (const s of SMOKE) { const k = (s.userData.ph + t * .045) % 1, wind = k * k * 60; s.position.set(HOTP.x + wind * .8 + Math.sin(k * 9 + s.userData.ph * 20) * 2 * k, HOTP.y + 1 + k * 46, HOTP.z - wind * .35); s.scale.setScalar(3 + k * 26); s.material.opacity = on * .5 * Math.sin(Math.PI * Math.min(1, k * 1.4)) * (1 - k * .5); s.material.color.setHSL(.08, .05, lerp(.42, .78, k)); s.visible = on > .01; } }
/* the survey line flown by UAV-1 (lawnmower) */
function surveyAt(k) { const n = SURV.n, f = clamp(k, 0, 1) * n, i = Math.min(n - 1, Math.floor(f)), s = f - i, z = lerp(SURV.z0, SURV.z1, (i + .5) / n), x = i % 2 ? lerp(SURV.x1, SURV.x0, s) : lerp(SURV.x0, SURV.x1, s); return [x, z, i % 2 ? Math.PI : 0]; }
/* physics: a rover that sits on the terrain on four wheels, with suspension, pitch and roll */
const wheelOff = [[-.26, -.29], [-.26, .29], [.26, -.29], [.26, .29]].map(([x, z]) => [x * 1.6, z * 1.6]);
function placeRover(r, x, z, yaw, ground) {
  const c = Math.cos(yaw), s = Math.sin(yaw), hs = wheelOff.map(([lx, lz]) => ground(x + lx * c + lz * s, z - lx * s + lz * c));
  const front = (hs[2] + hs[3]) / 2, rear = (hs[0] + hs[1]) / 2, left = (hs[0] + hs[2]) / 2, right = (hs[1] + hs[3]) / 2;
  const pitch = Math.atan2(front - rear, .52 * 1.6), roll = Math.atan2(right - left, .58 * 1.6), y = (hs[0] + hs[1] + hs[2] + hs[3]) / 4;
  r.g.position.set(x, y, z); r.g.rotation.set(-roll, yaw, pitch, 'YXZ');
  const plane = i => y + (wheelOff[i][0] / (.52 * 1.6)) * (front - rear) + (wheelOff[i][1] / (.58 * 1.6)) * (right - left);
  r.wheels.forEach((w, i) => { w.position.y = .145 + clamp((hs[i] - plane(i)) / 1.6, -.05, .05); });
}

/* ---------- tags ---------- */
const TAGS = [];
function tag(text, src, dy, cls, ch) { const el = document.createElement('div'); el.className = 'tag ' + (cls || ''); el.textContent = text; $('#tags').appendChild(el); const o = { el, src, dy, ch, on: false }; TAGS.push(o); return o; }
const tHot = tag('Phase B · 78 °C · ticket raised', HOT[0], 3.2, 'bad', 'energy'), tCold = tag('Phases A, C · 41–43 °C', new T.Vector3(19, 6, -4.8), 0, '', 'energy');
const tVis = tag('Vision · here', visRing, 3.4, 'ok', 'air'), tGps = tag('GPS · 3.5 m off · ignored', gpsRing, 2.2, 'bad', 'air');
const tFire = tag('Hotspot · 61 °C under the smoke', HOTP, 3, 'bad', 'forest'), tCov = tag('UAV-1 · survey 0%', UAV.g, 3, '', 'forest'), tTrk = tag('Track passable · UGV-1 on its way', UGV.g, 2.4, 'ok', 'forest');

/* ---------- chapters ---------- */
const FIELDS = { port: site, energy, air, forest };
const CHS = $$('.sim').map(el => ({ el, id: el.dataset.ch, caps: [...el.querySelectorAll('.cap')], ctl: {}, u: 0 }));
const byId = Object.fromEntries(CHS.map(c => [c.id, c]));
CHS.forEach(c => c.el.querySelectorAll('.seg').forEach(seg => seg.querySelectorAll('button').forEach(b => b.addEventListener('click', () => { c.ctl[seg.dataset.ctl] = b.dataset.v; }))));
const AUTO = {
  hero: u => ({ signal: 'on' }),
  port: u => ({ view: u < .24 ? 'overview' : u < .56 ? 'robot' : u < .8 ? 'drone' : 'overview', signal: u < .06 ? 'on' : 'cut' }),
  energy: u => ({ sensor: u < .45 ? 'camera' : 'thermal', tod: 'night' }),
  air: u => ({ link: u < .1 ? 'on' : 'cut', twin: u < .5 ? 'off' : 'on' }),
  forest: u => ({ sensor: u >= .38 && u < .68 ? 'thermal' : 'camera', layer: u >= .68 ? 'map' : 'terrain' })
};
const val = (c, k) => c.ctl[k] ?? AUTO[c.id](c.u)[k];
const CAM = {
  hero: [[0, [118, 30, 150], [-6, 4, 10]], [1, [58, 13, 96], [-18, 3, 20]]],
  energy: [[0, [70, 34, 84], [0, 3, 0]], [.45, [34, 12, 26], [10, 4, -4]], [1, [30, 8.5, 6], [15, 6.4, -5]]],
  forest: [[0, [-158, FH(-158, 96) + 5, 96], [-70, FH(-70, 40) + 6, 40]], [.2, [-112, FH(-112, 66) + 7, 66], [-20, FH(-20, 8) + 8, 8]], [.38, [18, FH(18, -8) + 16, -8], [64, HOTP.y + 6, -46]], [.66, [46, FH(46, -26) + 9, -26], [64, HOTP.y + 2, -46]], [.76, [36, 230, 110], [34, 0, -36]], [1, [40, 300, 70], [36, 0, -40]]],
  air: [[0, [2.5, 1.9, 72], [-2, 6, -40]], [.45, [36, 22, 70], [0, 2, 0]], [.55, [40, 120, 90], [0, 0, -20]], [1, [30, 150, 70], [0, 0, -20]]]
};
function keysAt(K, u) { let i = 0; while (i < K.length - 2 && u > K[i + 1][0]) i++; const [p0, a0, b0] = K[i], [p1, a1, b1] = K[i + 1], k = sst(p0, p1, u); kp.set(lerp(a0[0], a1[0], k), lerp(a0[1], a1[1], k), lerp(a0[2], a1[2], k)); kt.set(lerp(b0[0], b1[0], k), lerp(b0[1], b1[1], k), lerp(b0[2], b1[2], k)); }
function activeChapter() {
  let best = null, area = 0; const H = innerHeight;
  for (const c of CHS) { const r = c.el.getBoundingClientRect(), vis = Math.max(0, Math.min(H, r.bottom) - Math.max(0, r.top)); c.u = clamp(-r.top / Math.max(1, r.height - H), 0, 1); c.rect = r; if (vis > area) { area = vis; best = c; } }
  return area > 2 ? best : null;
}
/* ---------- loop ---------- */
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); composer.setSize(w, h); cam.aspect = w / h; cam.fov = w / h < 1 ? 52 : 34; if (w > 980) cam.setViewOffset(w, h, -Math.min(w * .15, 260), 0, w, h); else cam.setViewOffset(w, h, 0, h * .14, w, h); cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
/* physics: the drone leans into its motion and trims against gusts */
const DD = { p: new T.Vector3(), v: new T.Vector3(), a: new T.Vector3(), init: false, qt: new T.Quaternion(), qy: new T.Quaternion(), ax: new T.Vector3(), up: new T.Vector3(0, 1, 0) };
function droneDyn(dt) {
  const g = UAV.g, p = g.position; if (!DD.init || dt <= 0) { DD.p.copy(p); DD.init = true; return; }
  const v = tv.copy(p).sub(DD.p).divideScalar(Math.max(dt, 1e-3)); if (v.length() > 60) v.set(0, 0, 0); DD.p.copy(p);
  DD.a.lerp(tv2.copy(v).sub(DD.v).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 20), .1); DD.v.lerp(v, .15);
  const lean = tv2.copy(DD.v).multiplyScalar(.022).add(DD.a.clone().multiplyScalar(.012)); lean.y = 0;
  const ang = Math.min(.32, lean.length()), yaw = g.rotation.y;
  DD.qy.setFromAxisAngle(DD.up, yaw);
  if (ang > 1e-4) { DD.ax.crossVectors(DD.up, lean).normalize(); DD.qt.setFromAxisAngle(DD.ax, ang); } else DD.qt.identity();
  const wob = Math.sin(t * 2.3) * .012 + Math.sin(t * 5.1) * .006;
  g.quaternion.copy(DD.qt).multiply(DD.qy).multiply(tq.setFromAxisAngle(tv.set(1, 0, 0), wob));
}
const FUSE = (() => { const el = document.querySelector('.fuse'); if (!el) return null; return { el, rows: [...el.querySelectorAll('.s')].map(r => ({ el: r, b: r.querySelector('b'), at: +r.dataset.at, v: +r.dataset.v })), out: el.querySelector('.out b'), lab: el.querySelector('.out span'), marks: [...el.querySelectorAll('.sig b')], lk: null }; })();
const clock = new T.Clock(); let t = 0, last = null, thermalOn = false, linkAlive = 1, booted = false;
const camP = new T.Vector3(), camT = new T.Vector3();
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), .05); t += dt; FU.uTime.value = t;
  const c = activeChapter();
  $('#film').style.visibility = c ? 'visible' : 'hidden';
  const setOvl = on => { if (ovl.dataset.on !== String(on)) { ovl.dataset.on = String(on); ovl.style.opacity = on ? 1 : 0; } };
  if (!c) setOvl(false);
  if (!c) { TAGS.forEach(g => { g.el.style.display = 'none'; }); return; }
  const u = c.u, id = c.id, field = id === 'hero' || id === 'port' ? 'port' : id;
  for (const [k, g] of Object.entries(FIELDS)) g.visible = k === field;
  water.visible = field === 'port'; stars.visible = field !== 'air';
  /* per-chapter state */
  const sens = id === 'energy' || id === 'forest' ? val(c, 'sensor') : 'camera', tod = id === 'energy' ? val(c, 'tod') : null;
  if ((sens === 'thermal') !== thermalOn) { thermalOn = sens === 'thermal'; [energy, forest, UGV.g, UAV.g, HUM.g].forEach(r => swapThermal(r, thermalOn)); }
  let e = 4, az = 250;
  if (id === 'port') e = lerp(1, -14, sst(0, .22, u)); else if (id === 'energy') { e = tod === 'day' ? 32 : -16; az = 120; } else if (id === 'air') { e = 34; az = 40; } else if (id === 'forest') { e = lerp(9, 17, u); az = 12; }
  envWant = id === 'hero' ? 'sunset' : id === 'port' ? (e > -4 ? 'sunset' : 'night') : id === 'energy' ? (tod === 'day' ? 'park' : 'night') : id === 'air' ? 'city' : null;
  /* grade per field, like a film: ACES for the sea at sunset and night, AgX (no hue skew) for daylight fields */
  const sea = id === 'hero' || id === 'port'; renderer.toneMapping = sea ? T.ACESFilmicToneMapping : T.AgXToneMapping; TMK = sea ? 1 : 1.6; grade.uniforms.uSat.value = sea ? 1.04 : 1.2; grade.uniforms.uCon.value = sea ? .08 : .42;
  if (id === 'forest') SUNF.copy(camT).setY(FH(camT.x, camT.z)); else SUNF.set(-6, 0, 18);
  const { day, night } = applyLight(e, az);
  if (id === 'forest') { scene.fog.density = thermalOn ? .0012 : .0012; scene.fog.color.setHSL(.075, .3, .72); }
  if (thermalOn) { scene.background = STOPS[0]; sky.visible = false; scene.fog.color.copy(STOPS[0]); } else { scene.background = null; sky.visible = true; }
  eLamps.forEach(l => { l.intensity = 260 * (1 - sst(-4, 6, e)); }); eWin.emissiveIntensity = 1.4 * (1 - sst(-4, 6, e));
  /* stories */
  const p = id === 'hero' ? .02 + u * .1 : id === 'port' ? lerp(.2, .58, u) : .1;
  if (field === 'port') stage(p, t); else PER.g.visible = false;
  if (id === 'energy') {
    const k = sst(0, .4, u), x = lerp(-34, 8, k), z = lerp(8, 4.5, k); UGV.g.position.set(x, 0, z); UGV.g.rotation.y = k < 1 ? 0 : lerp(0, -1.2, sst(.4, .5, u));
    UGV.off += Math.abs(x - UGV.last.x); UGV.set(UGV.off); UGV.last.set(x, 0, z); UGV.lid.rotation.y = t * 9;
    UAV.g.position.set(Math.cos(t * .15) * 24, 18, Math.sin(t * .15) * 24); UAV.g.rotation.y = -t * .15 - 1.57; UAV.blades.forEach((b, i) => { b.rotation.y += (i % 2 ? 1 : -1) * 1.1; }); UAV.spot.intensity = 0;
    HUM.g.position.set(-26, 0, -18); HUM.g.rotation.y = -Math.PI / 2; pose(HUM, t, 0);
  }
  if (id === 'air') {
    const ph = t * .14, z = 42 + 14 * Math.cos(ph), sp = Math.abs(14 * Math.sin(ph) * .14), x = 3; UGV.g.position.set(x, 0, z); UGV.g.rotation.y = Math.sin(ph) > 0 ? Math.PI / 2 : -Math.PI / 2; UGV.off += sp * dt / 1.5; UGV.set(UGV.off); UGV.wheels.forEach(w => { w.rotation.z -= sp * dt / .3; }); UGV.lid.rotation.y = t * 9; UGV.last.set(x, 0, z);
    UAV.g.position.set(-10 + Math.cos(t * .2) * 18, 22, z - 30 + Math.sin(t * .2) * 18); UAV.g.rotation.y = -t * .2 - 1.57; UAV.blades.forEach((b, i) => { b.rotation.y += (i % 2 ? 1 : -1) * 1.1; }); UAV.spot.intensity = 0;
    HUM.g.position.set(-14, 0, -40); HUM.g.rotation.y = -Math.PI / 2; pose(HUM, t, 0, (t % 6) < 2 ? 1 : 0);
    const jam = val(c, 'link') === 'cut'; linkAlive = lerp(linkAlive, jam ? 0 : 1, .08);
    visRing.position.set(x, .05, z); gpsRing.position.set(x + (1 - linkAlive) * 3.5 + Math.sin(t * 1.7) * .3 * (1 - linkAlive), .06, z - (1 - linkAlive) * 1.2); gpsRing.visible = tGps.on = linkAlive < .9; tVis.on = true;
    const tw = val(c, 'twin') === 'on' ? 1 : 0; gridU.uO.value = lerp(gridU.uO.value, .75 * tw, .08); airTwin.userData.m.opacity = lerp(airTwin.userData.m.opacity, .9 * tw, .08); airRed.l.material.uniforms.uO.value = lerp(airRed.l.material.uniforms.uO.value, .95 * tw, .08); airRed.l.material.uniforms.uT.value = t;
  } else { tVis.on = tGps.on = false; }
  if (id === 'forest') {
    const MU = forest.userData.MU, map = val(c, 'layer') === 'map' ? 1 : 0, cov = sst(.04, .62, u);
    MU.uO.value = lerp(MU.uO.value, map, .07); MU.uCov.value = cov; MU.uT.value = t;
    forest.children.forEach(o => { if (o.isInstancedMesh) o.visible = MU.uO.value < .6; });
    smoke(t, thermalOn || MU.uO.value > .6 ? 0 : 1); ember.emissiveIntensity = 2.2 + Math.sin(t * 7) * .6 + Math.sin(t * 13) * .4;
    let ux, uz, uy; if (u < .62) { const [x, z, yw] = surveyAt(cov); ux = x; uz = z; UAV.g.rotation.y = yw; } else { const k = sst(.62, .72, u), [x, z] = surveyAt(1); ux = lerp(x, HOTP.x - 6, k); uz = lerp(z, HOTP.z + 10, k); UAV.g.rotation.y = lerp(0, -1.2, k); }
    uy = Math.max(FH(ux, uz) + 38, 46) - sst(.62, .72, u) * 14; UAV.g.position.set(ux, uy, uz); UAV.g.rotation.z = 0; UAV.blades.forEach((b, i) => { b.rotation.y += (i % 2 ? 1 : -1) * 1.1; }); UAV.spot.intensity = 0;
    const [gx, gz, gy] = along(TRACK, lerp(.08, .66, sst(.05, .95, u))); placeRover(UGV, gx, gz, gy, FH); const dd = Math.hypot(gx - UGV.last.x, gz - UGV.last.z); if (dd < 3) UGV.wheels.forEach(w => { w.rotation.z -= dd / .21; }); UGV.last.set(gx, 0, gz); UGV.lid.rotation.y = t * 9;
    FU.uTime.value = t; mistU.uO.value = thermalOn || map ? 0 : .34 * (1 - sst(6, 16, e)) + .1; MIST.forEach(m => { m.visible = !thermalOn && MU.uO.value < .6; }); mistU.uCol.value.copy(scene.fog.color).lerp(tc.set(0xffffff), .25);
    fireGlow.intensity = thermalOn || map ? 0 : 140 + Math.sin(t * 9) * 25 + Math.sin(t * 23) * 15;
    hotDisc.visible = thermalOn && !map; EMB.forEach(e => { e.visible = !thermalOn; });
    HUM.g.position.set(0, -50, 0);
    tCov.on = !thermalOn && map < .5; if (tCov.on) { const s = 'UAV-1 · survey ' + Math.round(cov * 100) + '%'; if (tCov.el.textContent !== s) tCov.el.textContent = s; }
    tFire.on = thermalOn || map > .5; tTrk.on = map > .5;
  } else { tFire.on = tCov.on = tTrk.on = false; UGV.g.rotation.x = UGV.g.rotation.z = 0; UGV.wheels.forEach(w => { w.position.y = .145; }); }
  droneDyn(dt);
  tHot.on = id === 'energy' && sens === 'thermal'; tCold.on = tHot.on;
  /* links (port and hero) */
  const sig = (id === 'port' || id === 'hero') ? val(c, 'signal') : 'off';
  const alive = sig === 'on' ? 1 : 0; linkAlive = id === 'air' ? linkAlive : lerp(linkAlive, alive, sig === 'on' ? .06 : .12);
  const flick = id === 'air' ? 0 : (alive ? linkAlive : (linkAlive > .05 ? (Math.random() < .5 ? linkAlive : 0) : 0));
  const N = [UGV.g.position, UAV.g.position, HUM.g.position]; let j = 0;
  for (const s of SATS) for (const n of N) gps.set(j++, s, tv.copy(n).setY(n.y + 1.4)); gps.done();
  N.forEach((n, i) => cloud.set(i, tv2.set(MAST.x, 30, MAST.z), tv.copy(n).setY(n.y + 1.2))); cloud.done();
  peer.set(0, tv.copy(N[0]).setY(2), N[1]); peer.set(1, N[1], tv2.copy(N[2]).setY(1.6)); peer.set(2, tv.copy(N[0]).setY(2), tv2.copy(N[2]).setY(1.6)); peer.done();
  for (const L of [gps, cloud, peer]) L.l.material.uniforms.uT.value = t;
  gps.l.material.uniforms.uO.value = .32 * flick * (1 - night * .5); cloud.l.material.uniforms.uO.value = .38 * flick;
  peer.l.material.uniforms.uO.value = field === 'port' && sig === 'cut' ? .9 * clamp(1 - linkAlive, 0, 1) * (id === 'port' ? 1 : .7) : 0;
  red.l.material.uniforms.uO.value = 0; twin.userData.m.opacity = 0;
  mastLamp.visible = Math.sin(t * 3) > 0;
  /* camera */
  const view = id === 'port' ? val(c, 'view') : 'overview';
  if (id === 'port') keyAt(p); else keysAt(CAM[id], u);
  if (id === 'forest') kp.y = Math.max(kp.y, FH(kp.x, kp.z) + 8);
  if (view === 'robot') { const g = UGV.g, y = g.rotation.y; kp.set(g.position.x + Math.cos(y) * .8, .78, g.position.z - Math.sin(y) * .8); kt.set(g.position.x + Math.cos(y) * 30, 1.25, g.position.z - Math.sin(y) * 30); }
  else if (view === 'drone') { const q = UAV.g.position, tg = PER.g.visible ? PER.g.position : UGV.g.position; kp.set(q.x - 2, q.y - .6, q.z - 4); kt.set(tg.x, tg.y + .8, tg.z); }
  const jump = last !== c.id + view; last = c.id + view;
  const k = !booted || (jump && (view !== 'overview' || still)) ? 1 : 1 - Math.exp(-dt * (view === 'overview' ? 3 : 8)); booted = true;
  camP.lerp(kp, k); camT.lerp(kt, k);
  const br = still || view !== 'overview' ? 0 : 1; cam.position.copy(camP).add(tv.set(Math.sin(t * .23) * .4 * br, Math.sin(t * .31) * .25 * br, 0)); cam.lookAt(camT);
  water.material.uniforms.time.value += dt * .45;
  bloom.strength = thermalOn ? .5 : lerp(.55, .18, day);
  grade.uniforms.uT.value = t % 100; grade.uniforms.uGrain.value = lerp(.035, .016, day) + (view === 'robot' ? .03 : 0);
  composer.render();
  /* ui */
  const W = innerWidth, H = innerHeight;
  const ovOn = id === 'port' && view === 'robot'; setOvl(ovOn); overlays(ovOn, p, W, H);
  if (FUSE) { const on = id === 'port' && u >= .56; FUSE.el.classList.toggle('on', on);
    if (on) { let q = 1; FUSE.rows.forEach(r => { const inn = u >= r.at; r.el.classList.toggle('in', inn); r.b.style.setProperty('--v', inn ? r.v * 100 + '%' : '0%'); if (inn) q *= 1 - r.v; });
      const f = 1 - q, s = f.toFixed(2); if (FUSE.out.textContent !== s) FUSE.out.textContent = s;
      const lk = sig === 'on'; if (FUSE.lk !== lk) { FUSE.lk = lk; FUSE.marks.forEach((m, i) => { const ok = i === 2 || lk; m.textContent = ok ? '✓' : '✕'; m.className = ok ? 'y' : 'x'; }); }
      const lab = u >= .8 ? 'Confirmed · told the fleet' : u >= .69 ? 'Person at the south gate' : 'Person? still checking'; if (FUSE.lab.textContent !== lab) FUSE.lab.textContent = lab; } }
  c.caps.forEach(el => { const a = +el.dataset.a, b = +el.dataset.b, on = u >= a && u < b && c.rect.top < H * .5; el.classList.toggle('on', on); });
  c.el.querySelectorAll('.seg').forEach(seg => { const v = val(c, seg.dataset.ctl); seg.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === v))); });
  const capOn = c.el.querySelector('.cap.on'), cr = capOn ? capOn.getBoundingClientRect() : null, loopEl = $('.loop'), lr = loopEl ? loopEl.getBoundingClientRect() : null;
  for (const g of TAGS) {
    let vis = g.on && g.ch === id;
    if (vis) { if (g.src.isObject3D) g.src.getWorldPosition(tv); else tv.copy(g.src); tv.y += g.dy; tv.project(cam); vis = tv.z < 1 && Math.abs(tv.x) < 1 && Math.abs(tv.y) < 1 && (-tv.y * .5 + .5) * H < (W > 760 ? H - 140 : H * .5) && (-tv.y * .5 + .5) * H > 70; }
    if (vis && cr) { const tx = (tv.x * .5 + .5) * W, ty = (-tv.y * .5 + .5) * H; if (tx < cr.right + 12 && ty > cr.top - 28 && ty < cr.bottom + 8) vis = false; }
    g.el.style.display = vis ? 'block' : 'none';
    if (vis) { const gw = g.w || (g.w = g.el.offsetWidth), ty = (-tv.y * .5 + .5) * H; let x = Math.min((tv.x * .5 + .5) * W, W - (W > 760 ? 330 : gw + 12));
      if (lr && lr.width > 0 && ty > lr.top - 26 && ty < lr.bottom + 6 && x + gw > lr.left - 10 && x < lr.right) x = lr.left - 10 - gw; /* keep clear of the loop ring */
      g.el.style.transform = `translate(${x.toFixed(1)}px,${ty.toFixed(1)}px)`; }
  }
  const bt = $('#boot'); if (bt && !bt.classList.contains('done')) { bt.classList.add('done'); setTimeout(() => bt.remove(), 700); }
}
window.__site = 1;
frame();
