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
const DR = { seed: 0, params: null, dyn: [], animals: [], changes: [], faults: true, sc: null, hold: null };
function drSample(seed) {
  const r = mulberry(seed >>> 0), pick = (a, w) => { let x = r() * w.reduce((s, v) => s + v, 0); for (let i = 0; i < a.length; i++) { x -= w[i]; if (x <= 0) return a[i]; } return a[a.length - 1]; }, f = (v, n = 2) => +v.toFixed(n);
  const hold = DR.hold, tod = hold && hold.tod ? hold.tod : pick(['night', 'dusk', 'day'], [.42, .23, .35]), weather = hold ? (hold.weather || 'clear') : pick(['clear', 'fog', 'rain'], [.55, .18, .27]);
  return { seed: seed >>> 0, tod, weather, hold: hold || null,
    camera: { lens_rain: weather === 'rain' ? f(.35 + r() * .65) : 0, lens_dirt: r() < .45 ? f(r() * .7) : 0, led_flicker: tod !== 'day' && r() < .55 ? f(.3 + r() * .6) : 0, rolling_shutter: f(.3 + r() * .7), grain: f(.012 + r() * .03, 3) },
    lidar: { range_sigma_m: f(.012 + r() * .022, 3), extra_dropout: f(r() * .07, 3), glass_pass_through: f(.6 + r() * .3), wet_reflectivity_k: f(.4 + r() * .3) },
    gnss: { sigma_m: f(.5 + r() * 1.5), multipath_m: f(r() * 5), outages: r() < .2 },
    imu: { gyro_bias_dps: f((r() - .5) * .8, 3), accel_bias_mps2: f((r() - .5) * .12, 3) },
    odom: { slip: f(.01 + r() * (weather === 'rain' ? .09 : .035), 3) },
    clutter: hold ? 0 : 6 + Math.floor(r() * 11), animals: hold ? 0 : Math.floor(r() * 4), changes: hold ? 0 : 1 + Math.floor(r() * 3), place: Math.floor(r() * 4294967295), people: hold ? 1 : (r() < .2 ? 0 : 1 + Math.floor(r() * 4)) };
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
  if (P.hold && P.hold.range_m) {   /* one person in the band: walk in the open, or crouch / sit half behind a fence */
    const d = +P.hold.range_m, pose = P.hold.pose || 'stand', partial = P.hold.occlusion === 'partial';
    const p = drPlace(sc, r, Math.max(2, d - 0.75), d + 0.75, 0.4);
    if (p) {
      const g = add(drPerson(r, pose === 'walk' ? 'walk' : pose === 'crouch' ? 'crouch' : pose === 'seated' ? 'seated' : 'stand'), p);
      g.userData.kind = 'person_' + pose; DR.people = 1;
      if (partial) {
        const dx = p.x - R1.g.position.x, dz = p.z - R1.g.position.z, L = Math.hypot(dx, dz) || 1;
        const fence = drGroup(3, .15), panel = put(new T.BoxGeometry(1.4, .95, .04), drMat('calFence', { color: 0x8a9298, roughness: .6, metalness: .35 }), 0, .48, 0, .15, { parent: fence });
        fence.position.set(p.x - dx / L * .55, p.y, p.z - dz / L * .55); fence.rotation.y = Math.atan2(dx, dz);
        sc.group.add(drFinish(fence)); DR.dyn.push(fence); void panel;
      }
    }
  } else for (let i = 0; i < (P.people || 0); i++) {   /* people: walking, standing, seated (near and far up to 55 m), crouched at the fence */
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
