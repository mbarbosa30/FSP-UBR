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
  const hold = P && P.hold;
  return JSON.stringify({ schema: 'fsp.scenario/0.2', site: sc ? sc.id : null, name: sc ? tr(sc.name) : null, seed: P ? P.seed : null, conditions: { tod: todName, weather, sensor, ...(hold && hold.pose ? { pose: hold.pose, occlusion: hold.occlusion || 'none', calibration: true } : {}) },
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
