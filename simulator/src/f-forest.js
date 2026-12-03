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
