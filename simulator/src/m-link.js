/* ---------- radio link: a link budget per robot, ray-traced through the site ----------
   2.45 GHz mesh radio. Received power = transmit power + antenna gains - path loss - what the path passes through.
   Path loss is free space up to the two-ray breakpoint, then falls off at 40 dB per decade. Walls, containers,
   vehicles, foliage and the land itself take their share. A jammer adds interference. Each robot picks the best
   route: straight to the site's base station, or through UAV-1 or the other rover as a relay. What it sends
   follows what the link can carry, and anything it cannot send waits in an on-board queue. */
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const RADIO = { f_mhz: 2450, bw_mhz: 20, tx_dbm: 27, g_base_dbi: 6, g_robot_dbi: 3, loss_db: 2, nf_db: 6, jam_dbm: 33, fade_db: 3 };
const NOISE = -174 + 10 * Math.log10(RADIO.bw_mhz * 1e6) + RADIO.nf_db;            /* about -95 dBm */
const LAMBDA = 299.792458 / RADIO.f_mhz;                                            /* metres */
/* loss per surface crossed (dB); a closed object is crossed twice */
const PEN = { 1: 9, 2: 6, 3: .4, 4: .35, 5: 5, 6: 1.5, 7: 3, 8: 0, 9: 1.5, 10: 11, 11: 4, 12: 1.5, 13: .8, 14: 1 };
const TIERS = [[25, 65, 'video'], [18, 26, 'video'], [12, 13, 'clips'], [8, 6.5, 'clips'], [5, 2, 'thumbs'], [2, .4, 'telemetry'], [-99, 0, 'queue']];
const POLICY = { video: { en: 'live video, clips and events', pt: 'vídeo em direto, clips e eventos' }, clips: { en: 'clips on alert and events', pt: 'clips em alerta e eventos' }, thumbs: { en: 'thumbnails and events', pt: 'miniaturas e eventos' }, telemetry: { en: 'telemetry only; evidence waits on board', pt: 'só telemetria; as provas esperam a bordo' }, queue: { en: 'no link: store and forward', pt: 'sem ligação: guardar e enviar depois' } };
const LINK = { base: null, sc: null, t: 0, st: {}, show: false, cov: null, covSc: null, line: null, mast: null };
const lrc = new T.Raycaster(); lrc.firstHitOnly = false;
function linkBase(sc) {
  if (LINK.sc === sc && LINK.base) return LINK.base;
  lidarPrep(sc);
  const xz = { port: [-28, -20], energy: [26, 20], airbase: [85, 92], forest: [sc.HUT ? sc.HUT.x : 62, sc.HUT ? sc.HUT.z : 0], lab: [sc.shadow[0], sc.shadow[1]] }[sc.id] || [sc.shadow[0], sc.shadow[1]];
  let top = 0; if (sc.bvh) { lrc.set(tv.set(xz[0], 220, xz[1]), tv2.set(0, -1, 0)); lrc.far = 400; const h = lrc.intersectObject(sc.bvh, false)[0]; if (h) top = h.point.y; }
  const mastH = sc.id === 'airbase' ? 3 : sc.id === 'forest' ? 9 : 5, pos = new T.Vector3(xz[0], top + mastH, xz[1]);
  /* a real mast: pole, two omni antennas, a status light */
  if (LINK.mast) LINK.mast.parent && LINK.mast.parent.remove(LINK.mast);
  const g = new T.Group(); g.position.set(xz[0], top, xz[1]); const P = { parent: g };
  put(new T.CylinderGeometry(.06, .09, mastH, 10).translate(0, mastH / 2, 0), STEEL(), 0, 0, 0, .12, P);
  for (const x of [-.35, .35]) { put(new T.BoxGeometry(.7, .04, .04), STEEL(), x / 2, mastH - .5, 0, .12, P); put(new T.CylinderGeometry(.022, .022, 1.1, 8), mat('ant', { color: 0xe9ecea, roughness: .5 }), x, mastH - .05, 0, .14, P); }
  put(new T.SphereGeometry(.05, 10, 8), glow(0xff3322, 3), 0, mastH + .05, 0, .5, { parent: g, cast: false });
  g.userData.cls = 11; sc.group.add(g); LINK.mast = g;
  LINK.sc = sc; LINK.base = pos; LINK.cov = null; return pos;
}
/* everything a straight path between two antennas passes through, as dB */
function obstruct(sc, a, b) {
  const d = tv.copy(b).sub(a), L = d.length(); if (L < .5) return { db: 0, hits: {} };
  lrc.set(a, d.normalize()); lrc.far = L - .3; let db = 0; const hits = {};
  const take = (mesh, cap) => { if (!mesh) return; const hs = lrc.intersectObject(mesh, false); let veg = 0; for (const h of hs) { const c = mesh.geometry.attributes.cls.getX(h.face.a); if (c === 4) { veg += PEN[4]; continue; } db += PEN[c] ?? 5; hits[c] = (hits[c] || 0) + 1; } if (veg) { db += Math.min(veg, cap); hits[4] = (hits[4] || 0) + 1; } };
  take(sc.bvh, 18); take(sc.bvhThin, 4);
  return { db: Math.min(db, 80), hits };
}
function pathLoss(d, h1, h2) {
  const fs = 20 * Math.log10(Math.max(d, 1)) + 20 * Math.log10(RADIO.f_mhz * 1e6) - 147.55, db = 4 * Math.max(h1, .3) * Math.max(h2, .3) / LAMBDA;
  return d < db ? fs : Math.max(fs, 40 * Math.log10(d) - 20 * Math.log10(Math.max(h1, .3) * Math.max(h2, .3)));
}
const dbmToMw = x => Math.pow(10, x / 10);
function hop(sc, a, b, gA, gB, jam) {
  const d = a.distanceTo(b), ob = obstruct(sc, a, b), pl = pathLoss(d, a.y - (sc.ground ? sc.ground(a.x, a.z) : 0), b.y - (sc.ground ? sc.ground(b.x, b.z) : 0));
  const rssi = RADIO.tx_dbm + gA + gB - RADIO.loss_db - pl - ob.db + (Math.sin(simT * 2.3 + a.x) + Math.sin(simT * 3.7 + a.z)) * RADIO.fade_db * .5;
  const i = jam ? dbmToMw(RADIO.jam_dbm + 2 - pathLoss(jam.distanceTo(a), jam.y, a.y)) : 0, sinr = rssi - 10 * Math.log10(dbmToMw(NOISE) + i);
  const tier = TIERS.find(t => sinr >= t[0]);
  return { d, rssi, sinr, mbps: tier[1], tier: tier[2], ob: ob.hits, ob_db: ob.db, jammed: i > dbmToMw(NOISE) * 3 };
}
function linkRobot(sc, id, r) {
  const base = linkBase(sc), a = r.g.getWorldPosition(new T.Vector3()); a.y += .8;
  const J = sc === SCN.airbase && sc.jam && sc.jam.mode === 'jam' ? new T.Vector3(-45, 1.5, -47) : null;
  const direct = hop(sc, a, base, RADIO.g_robot_dbi, RADIO.g_base_dbi, J); let best = { ...direct, path: 'direct', via: null };
  for (const [rid, rr] of [['uav1', D1], ['ugv2', R2], ['ugv1', R1]]) {
    if (rr === r || !rr.g.visible || (rr === D1 && !D1.flying && D1.g.position.y < 2)) continue;
    const p = rr.g.getWorldPosition(new T.Vector3()); p.y += rr === D1 ? 0 : .8;
    const h1 = hop(sc, a, p, RADIO.g_robot_dbi, RADIO.g_robot_dbi, J), h2 = hop(sc, p, base, RADIO.g_robot_dbi, RADIO.g_base_dbi, J), mb = Math.min(h1.mbps, h2.mbps) / 2;
    if (mb > best.mbps * 1.25) { const tier = TIERS.find(t => mb >= t[1])[2]; best = { ...h1, sinr: Math.min(h1.sinr, h2.sinr), rssi: Math.min(h1.rssi, h2.rssi), mbps: mb, tier, path: 'relay', via: rid, relayPos: p, ob: { ...h1.ob }, ob_db: h1.ob_db + h2.ob_db, jammed: h1.jammed || h2.jammed }; }
  }
  best.pos = a; return best;
}
const RNAME = { uav1: 'UAV-1', ugv1: 'UGV-1', ugv2: 'UGV-2' };
const OBN = { 1: 'land', 2: 'building', 3: 'fence', 4: 'trees', 5: 'vehicle', 7: 'robot', 9: 'glass', 10: 'containers or steel', 11: 'equipment', 12: 'clutter', 14: 'object' };
function linkTick(dt) {
  if (!cur || busy) return;
  if (LINK.at !== cur.sc) { LINK.at = cur.sc; LINK.t = -1.5; }   /* let a new site settle before its first trace */
  if ((LINK.t += dt) < .5) return; const h = Math.min(LINK.t, 1); LINK.t = 0;
  const sc = cur.sc; if (!sc.group) return;
  for (const [id, r] of [['ugv1', R1], ['ugv2', R2]]) {
    if (!r.g.visible) { delete LINK.st[id]; continue; }
    const L = linkRobot(sc, id, r), prev = LINK.st[id], q = prev ? prev.queue_kb : 0;
    /* the queue: telemetry and evidence pile up when the link cannot carry them, and drain when it can */
    const gen = L.tier === 'video' ? 0 : L.tier === 'clips' ? 4 : L.tier === 'thumbs' ? 12 : 30, drain = L.mbps * 1000 / 8 * h * .5;
    L.queue_kb = Math.max(0, q + gen * h - drain);
    /* hysteresis: a change of tier has to hold for a second before it is reported */
    L.shown = prev ? prev.shown : L.tier; L.since = prev && prev.tier === L.tier ? prev.since : simT; L.lastEv = prev ? prev.lastEv : -99;
    LINK.st[id] = L;
    busLine({ schema: 'fsp.link/0.1', t: +simT.toFixed(2), robot: id, rssi_dbm: +L.rssi.toFixed(1), sinr_db: +L.sinr.toFixed(1), mbps: L.mbps, policy: L.tier, path: L.path, via: L.via, obstruction_db: +L.ob_db.toFixed(1), through: Object.keys(L.ob).map(c => OBN[c] || 'other'), jammed: L.jammed, queue_kb: +L.queue_kb.toFixed(1), distance_m: +L.d.toFixed(1) });
    if (prev && L.shown !== L.tier && simT - L.since >= 1 && simT - L.lastEv > 4) {
      L.shown = L.tier; L.lastEv = simT;
      const through = Object.keys(L.ob).map(c => OBN[c]).filter(Boolean).join(', '), nm = id === 'ugv1' ? 'UGV-1' : 'UGV-2';
      busEvent('link', L.tier === 'queue' ? { en: `${nm} lost its link${through ? ' behind ' + through : ''}${L.jammed ? ' under jamming' : ''}; storing evidence on board`, pt: `${nm} perdeu a ligação${L.jammed ? ' sob interferência' : ''}; a guardar provas a bordo` } : L.path === 'relay' ? { en: `${nm} relaying through ${RNAME[L.via]}: ${POLICY[L.tier].en}`, pt: `${nm} em retransmissão via ${RNAME[L.via]}: ${POLICY[L.tier].pt}` } : { en: `${nm} link ${L.sinr.toFixed(0)} dB SINR: ${POLICY[L.tier].en}`, pt: `${nm} ligação ${L.sinr.toFixed(0)} dB: ${POLICY[L.tier].pt}` }, { robot: id, sinr_db: +L.sinr.toFixed(1), policy: L.tier, path: L.path });
    }
    if (ROS.state === 'on') rosPub('/diagnostics', { header: { frame_id: '', stamp: rosStamp() }, status: [{ level: L.tier === 'queue' ? 2 : L.tier === 'telemetry' ? 1 : 0, name: id + '/radio', message: tr(POLICY[L.tier]), hardware_id: id + '-mesh-2g4', values: [['rssi_dbm', L.rssi.toFixed(1)], ['sinr_db', L.sinr.toFixed(1)], ['throughput_mbps', String(L.mbps)], ['path', L.path + (L.via ? ':' + L.via : '')], ['queue_kb', L.queue_kb.toFixed(0)], ['jammed', String(L.jammed)]].map(([key, value]) => ({ key, value })) }] });
  }
  linkDraw(); linkLive();
}
/* the link drawn in the scene: green to red by signal quality, through the relay when one is used */
function linkDraw() {
  if (!LINK.line) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(18), 3)); g.setAttribute('color', new T.BufferAttribute(new Float32Array(18), 3)); LINK.line = new T.LineSegments(g, new T.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .85, depthTest: false, fog: false })); LINK.line.renderOrder = 9; LINK.line.frustumCulled = false; LINK.line.userData.keep = true; fx.add(LINK.line); }
  const p = LINK.line.geometry.attributes.position, c = LINK.line.geometry.attributes.color; let n = 0;
  const col = s => s >= 18 ? [.2, 1, .55] : s >= 8 ? [1, .78, .2] : s >= 2 ? [1, .45, .2] : [1, .2, .25];
  const seg = (a, b, s) => { if (n > 4) return; p.setXYZ(n, a.x, a.y, a.z); p.setXYZ(n + 1, b.x, b.y, b.z); const k = col(s); c.setXYZ(n, ...k); c.setXYZ(n + 1, ...k); n += 2; };
  for (const L of Object.values(LINK.st)) { if (L.path === 'relay' && L.relayPos) { seg(L.pos, L.relayPos, L.sinr); seg(L.relayPos, LINK.base, L.sinr); } else seg(L.pos, LINK.base, L.sinr); }
  for (let i = n; i < 6; i++) p.setXYZ(i, 0, -9999, 0);
  p.needsUpdate = true; c.needsUpdate = true; LINK.line.visible = LINK.show && sensor !== 'thermal';
}
/* coverage: the SINR a rover would get at every point of the site, straight to the base */
function linkCoverage() {
  const sc = cur.sc, base = linkBase(sc), N = 56, R = sc.id === 'airbase' ? 170 : sc.id === 'forest' ? 130 : 95, cx = sc.shadow[0], cz = sc.shadow[1], out = new Float32Array(N * N);
  const J = sc === SCN.airbase && sc.jam && sc.jam.mode === 'jam' ? new T.Vector3(-45, 1.5, -47) : null, a = new T.Vector3();
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const x = cx - R + (i + .5) * 2 * R / N, z = cz - R + (j + .5) * 2 * R / N; a.set(x, (sc.ground ? sc.ground(x, z) : 0) + .8, z); const h = hop(sc, a, base, RADIO.g_robot_dbi, RADIO.g_base_dbi, J); out[j * N + i] = h.sinr; }
  LINK.cov = { N, R, cx, cz, v: out, jam: !!J }; LINK.covSc = sc;
}
const LT = {
  t: { en: 'Radio link', pt: 'Ligação rádio' },
  help: { en: 'A 2.45 GHz link budget, ray-traced through the site to its base station: containers, walls, vehicles, trees and the land each cost signal, and a jammer adds interference. Each rover picks the best route, direct or through UAV-1 or the other rover, and sends what the link can carry. The rest waits on board.', pt: 'Um balanço de ligação a 2,45 GHz, traçado através do local até à estação base: contentores, paredes, veículos, árvores e o terreno custam sinal, e um interferidor acrescenta ruído. Cada rover escolhe a melhor rota, direta ou através do UAV-1 ou do outro rover, e envia o que a ligação aguenta. O resto espera a bordo.' },
  map: { en: 'Map coverage', pt: 'Mapear cobertura' }, show: { en: 'Show the link in the scene', pt: 'Mostrar a ligação na cena' }
};
function linkBuild(g) {
  const c = el('div', 'cc lk'); c.appendChild(el('h3', '', tr(LT.t))); c.appendChild(el('p', 'help', tr(LT.help)));
  const kp = el('div', 'lkk'); c.appendChild(kp);
  const wrap = el('div', 'lkm'); const cv = el('canvas'); cv.width = 280; cv.height = 280; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', tr({ en: 'Coverage map: signal quality across the site, base station and rovers marked', pt: 'Mapa de cobertura: qualidade do sinal no local, com a estação base e os rovers' })); wrap.appendChild(cv);
  const lg = el('p', 'lkl'); lg.innerHTML = [['#33ff8c', { en: 'live video', pt: 'vídeo em direto' }], ['#ffc733', { en: 'clips', pt: 'clips' }], ['#ff7333', { en: 'thumbnails', pt: 'miniaturas' }], ['#ff3340', { en: 'no link', pt: 'sem ligação' }]].map(([c, t]) => `<span><i style="background:${c}"></i>${esc(tr(t))}</span>`).join(''); wrap.appendChild(lg); c.appendChild(wrap);
  const row = el('div', 'brow'); const bm = el('button', 'btn ghost', tr(LT.map)); row.appendChild(bm); const lb = el('label', 'chk'); const ck = el('input'); ck.type = 'checkbox'; ck.checked = LINK.show; lb.append(ck, el('span', '', tr(LT.show))); row.appendChild(lb); c.appendChild(row);
  bm.addEventListener('click', () => { if (!cur) return; bm.disabled = true; bm.textContent = tr({ en: 'Tracing…', pt: 'A traçar…' }); setTimeout(() => { linkCoverage(); bm.disabled = false; bm.textContent = tr(LT.map); linkLive(); }, 30); });
  ck.addEventListener('change', () => { LINK.show = ck.checked; linkDraw(); });
  g.appendChild(c); LINK.view = { kp, cv };
}
function linkLive() {
  const v = LINK.view; if (!v || !v.kp.isConnected) { LINK.view = null; return; }
  const rows = Object.entries(LINK.st).map(([id, L]) => `<div><b>${id === 'ugv1' ? 'UGV-1' : 'UGV-2'}</b><span>${L.rssi.toFixed(0)} dBm · ${L.sinr.toFixed(0)} dB SINR · ${L.mbps} Mbps${L.path === 'relay' ? ' · via ' + RNAME[L.via] : ''}${L.jammed ? ' · jammed' : ''}</span><span>${esc(tr(POLICY[L.tier]))}${L.queue_kb > 1 ? ' · queue ' + L.queue_kb.toFixed(0) + ' kB' : ''}</span></div>`).join('');
  const html = rows || `<div><span>${esc(tr({ en: 'No rover on patrol in this view.', pt: 'Nenhum rover em patrulha nesta vista.' }))}</span></div>`; if (v.kp.innerHTML !== html) v.kp.innerHTML = html;
  const x = v.cv.getContext('2d'), W2 = v.cv.width; x.fillStyle = '#0b1114'; x.fillRect(0, 0, W2, W2);
  const C = LINK.cov && LINK.covSc === (cur && cur.sc) ? LINK.cov : null;
  if (C) { const s = W2 / C.N; for (let j = 0; j < C.N; j++) for (let i = 0; i < C.N; i++) { const q = C.v[j * C.N + i]; x.fillStyle = q >= 18 ? 'rgba(51,255,140,.75)' : q >= 8 ? 'rgba(255,199,51,.75)' : q >= 2 ? 'rgba(255,115,51,.75)' : 'rgba(255,51,64,.7)'; x.fillRect(i * s, j * s, s + .5, s + .5); }
    const m = (px, pz) => [(px - C.cx + C.R) / (2 * C.R) * W2, (pz - C.cz + C.R) / (2 * C.R) * W2];
    if (LINK.base) { const [bx, bz] = m(LINK.base.x, LINK.base.z); x.fillStyle = '#fff'; x.beginPath(); x.arc(bx, bz, 5, 0, 6.283); x.fill(); x.font = '600 11px system-ui'; x.fillText('base', bx + 8, bz + 4); }
    for (const [id, L] of Object.entries(LINK.st)) { const [px, pz] = m(L.pos.x, L.pos.z); x.strokeStyle = '#0b1114'; x.lineWidth = 3; x.fillStyle = '#ffb000'; x.beginPath(); x.arc(px, pz, 5, 0, 6.283); x.stroke(); x.fill(); x.fillStyle = '#fff'; x.fillText(id === 'ugv1' ? 'UGV-1' : 'UGV-2', px + 8, pz + 4); }
    if (C.jam) { const [jx, jz] = m(-45, -47); x.strokeStyle = 'rgba(255,80,80,.9)'; x.setLineDash([4, 3]); x.beginPath(); x.arc(jx, jz, 30 / (2 * C.R) * W2, 0, 6.283); x.stroke(); x.setLineDash([]); x.fillStyle = '#fff'; x.fillText(tr({ en: 'jammer', pt: 'interferidor' }), jx + 30 / (2 * C.R) * W2 + 4, jz + 4); }
  } else { x.fillStyle = 'rgba(255,255,255,.6)'; x.font = '12px system-ui'; x.textAlign = 'center'; x.fillText(tr({ en: 'Map coverage to trace the site', pt: 'Mapear cobertura para traçar o local' }), W2 / 2, W2 / 2); x.textAlign = 'start'; }
}
