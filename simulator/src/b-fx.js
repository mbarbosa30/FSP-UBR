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
