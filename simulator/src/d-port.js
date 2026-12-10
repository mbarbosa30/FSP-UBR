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
