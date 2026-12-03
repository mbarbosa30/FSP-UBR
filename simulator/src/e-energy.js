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
