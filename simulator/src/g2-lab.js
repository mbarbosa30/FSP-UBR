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
        if (t > 16.5) once('g', () => logLine(16, { en: 'Passed. Signed update sent to UGV-1, UGV-2 and UAV-1. Only weights left the site', pt: 'Passou. Atualização assinada enviada para UGV-1, UGV-2 e UAV-1. Só os pesos saíram do local' }));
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
