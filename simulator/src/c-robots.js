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
const R1 = makeRover(), R2 = makeRover(); R2.g.visible = false;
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
