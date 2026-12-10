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
    const num = drawTex(256, 384, (x, w, h) => { x.clearRect(0, 0, w, h); x.fillStyle = '#e8e4d4'; x.font = '600 300px Inter Tight, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('09', w / 2, h / 2 + 10); });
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
    const sg = drawTex(256, 128, (x, w, h) => { x.fillStyle = '#e1b43a'; x.fillRect(0, 0, w, h); x.fillStyle = '#111'; x.font = '700 96px Inter Tight, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('A2', w / 2, h / 2 + 4); });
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
