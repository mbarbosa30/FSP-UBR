/* ---------- UBR Station map: top-down snapshot of the site plus live positions ---------- */
const MAPV = { on: false, snap: {}, want: false, t: 0, trail: [], trailT: 0, scId: '' };
const mapEl = $('#map'), mapC = $('#mapc'), mapX = mapC.getContext('2d');
const MAPR = { port: [0, -6, 140], energy: [48, 0, 240], forest: [-10, -4, 270], airbase: [0, 30, 440], lab: [0, -18, 120] };
const orthoCam = new T.OrthographicCamera(-1, 1, 1, -1, 1, 2000); orthoCam.up.set(0, 0, -1);
const mapKey = () => cur.sc.id + '-' + todName + '-' + weather;
function mapSnap() {
  MAPV.want = false;
  const sc = cur.sc, [cx, cz, s] = MAPR[sc.id], th = sensor === 'thermal';
  Object.assign(orthoCam, { left: -s / 2, right: s / 2, top: s / 2, bottom: -s / 2 }); orthoCam.position.set(cx, 600, cz); orthoCam.lookAt(cx, 0, cz); orthoCam.updateProjectionMatrix();
  if (th) swapThermal(sc.group, false);
  const vis = [skyG, fx, robots, actors, rainLines, lidarPts, sc.group].map(o => o.visible), keep = [scene.fog.density, hemi.intensity, renderer.toneMappingExposure, scene.background, scene.environmentIntensity];
  skyG.visible = fx.visible = robots.visible = actors.visible = rainLines.visible = lidarPts.visible = false; sc.group.visible = true;
  const hc = hemi.color.clone(), hg = hemi.groundColor.clone();
  scene.fog.density = 0; hemi.intensity = 4.2; hemi.color.set(0xdfe8ee); hemi.groundColor.set(0x6a6a60); renderer.toneMappingExposure = 1.15; scene.background = new T.Color(0x0c1418); scene.environmentIntensity = 1;
  renderer.shadowMap.autoUpdate = false; renderer.setScissorTest(false);
  renderer.setViewport(0, 0, 240, 240); renderer.render(scene, orthoCam);
  const px = Math.round(240 * dpr), oc = MAPV.snap[mapKey()] = document.createElement('canvas'); oc.width = oc.height = 480;
  const x = oc.getContext('2d');
  x.filter = 'saturate(.5) contrast(1.1) brightness(1.1)'; x.drawImage(canvas, 0, canvas.height - px, px, px, 0, 0, 480, 480); x.filter = 'none';
  x.fillStyle = 'rgba(8,14,18,.3)'; x.fillRect(0, 0, 480, 480);
  x.strokeStyle = 'rgba(238,243,244,.07)'; x.lineWidth = 1; x.beginPath();
  for (let g = Math.ceil((cx - s / 2) / 50) * 50; g < cx + s / 2; g += 50) { const p = (g - cx) / s * 480 + 240; x.moveTo(p, 0); x.lineTo(p, 480); }
  for (let g = Math.ceil((cz - s / 2) / 50) * 50; g < cz + s / 2; g += 50) { const p = (g - cz) / s * 480 + 240; x.moveTo(0, p); x.lineTo(480, p); }
  x.stroke();
  renderer.setViewport(0, 0, W, H); renderer.shadowMap.autoUpdate = true;
  [skyG, fx, robots, actors, rainLines, lidarPts, sc.group].forEach((o, i) => { o.visible = vis[i]; });
  [scene.fog.density, hemi.intensity, renderer.toneMappingExposure, scene.background, scene.environmentIntensity] = keep; hemi.color.copy(hc); hemi.groundColor.copy(hg);
  if (th) swapThermal(sc.group, true);
}
function setMap(on) {
  MAPV.on = on; mapEl.hidden = !on; MAPV.t = 1;
  $$('[data-map]').forEach(b => b.setAttribute('aria-pressed', String(on)));
}
function mapStep(dt) {
  if (!cur || busy) return;
  if (MAPV.scId !== cur.sc.id) { MAPV.scId = cur.sc.id; MAPV.trail = []; }
  if ((MAPV.trailT += dt) > .5) { MAPV.trailT = 0; MAPV.trail.push(R1.g.position.x, R1.g.position.z); if (MAPV.trail.length > 480) MAPV.trail.splice(0, 2); }
  if (!MAPV.on) return;
  if (!MAPV.snap[mapKey()]) { MAPV.want = true; return; }
  if ((MAPV.t += dt) < .1) return;
  MAPV.t = 0; mapDraw();
}
function mapDraw() {
  const sc = cur.sc, [cx, cz, s] = MAPR[sc.id], k = 480 / s, c = mapX, X = x => (x - cx) * k + 240, Z = z => (z - cz) * k + 240;
  c.clearRect(0, 0, 480, 480); c.drawImage(MAPV.snap[mapKey()], 0, 0);
  c.lineCap = c.lineJoin = 'round';
  /* patrol routes */
  c.strokeStyle = 'rgba(143,227,207,.32)'; c.lineWidth = 2; c.setLineDash([7, 7]); c.beginPath();
  for (const v of Object.values(sc)) if (v instanceof Graph) v.N.forEach((n, i) => v.A[i].forEach(j => { if (j > i) { c.moveTo(X(n.x), Z(n.z)); c.lineTo(X(v.N[j].x), Z(v.N[j].z)); } }));
  if (sc.id === 'forest') for (let x = -230; x <= 230; x += 10) c[x === -230 ? 'moveTo' : 'lineTo'](X(x), Z(rz(x)));
  c.stroke(); c.setLineDash([]);
  /* where R1 has been in the last few minutes */
  const tr2 = MAPV.trail;
  for (let i = 2; i < tr2.length; i += 2) { c.strokeStyle = `rgba(143,227,207,${(.08 + .6 * i / tr2.length).toFixed(3)})`; c.lineWidth = 3; c.beginPath(); c.moveTo(X(tr2[i - 2]), Z(tr2[i - 1])); c.lineTo(X(tr2[i]), Z(tr2[i + 1])); c.stroke(); }
  /* what the current view is looking at */
  active.getWorldDirection(tv); const hl = Math.hypot(tv.x, tv.z), p = active.position;
  if (hl > .15) { const a = Math.atan2(tv.z, tv.x), hf = Math.atan(Math.tan(active.fov * Math.PI / 360) * active.aspect); c.fillStyle = 'rgba(238,243,244,.1)'; c.beginPath(); c.moveTo(X(p.x), Z(p.z)); c.arc(X(p.x), Z(p.z), 80 * k + 30, a - hf, a + hf); c.closePath(); c.fill(); }
  c.fillStyle = '#eef3f4'; c.beginPath(); c.arc(X(p.x), Z(p.z), 4, 0, 7); c.fill();
  /* people, intruders, events */
  const dot = (x, z, col, r) => { c.fillStyle = col; c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 2; c.beginPath(); c.arc(X(x), Z(z), r, 0, 7); c.stroke(); c.fill(); };
  const pulse = (x, z, col) => { const u = (simT * .8) % 1; c.strokeStyle = col; c.globalAlpha = 1 - u; c.lineWidth = 2.5; c.beginPath(); c.arc(X(x), Z(z), 6 + u * 22, 0, 7); c.stroke(); c.globalAlpha = 1; };
  const lab = (t, x, z, col) => { c.font = '600 19px Inter, system-ui, sans-serif'; c.fillStyle = 'rgba(0,0,0,.6)'; const w = c.measureText(t).width; c.fillRect(X(x) + 10, Z(z) - 30, w + 12, 24); c.fillStyle = col; c.fillText(t, X(x) + 16, Z(z) - 12); };
  if (sc.F) { pulse(sc.F.x, sc.F.z, '#ff6b5b'); dot(sc.F.x, sc.F.z, '#ff6b5b', 6); }
  if (PER.g.visible) { pulse(PER.g.position.x, PER.g.position.z, '#ff6b5b'); dot(PER.g.position.x, PER.g.position.z, '#ff6b5b', 6); }
  if (TECH.g.visible) dot(TECH.g.position.x, TECH.g.position.z, '#e8d36a', 6);
  if (sc.boat && sc.boat.visible) { pulse(sc.boat.position.x, sc.boat.position.z, '#ff6b5b'); dot(sc.boat.position.x, sc.boat.position.z, '#ff6b5b', 7); }
  if (sc.plane) { const q = sc.plane.position; if (Math.abs(q.x - cx) < s && Math.abs(q.z - cz) < s) dot(q.x, q.z, '#b9c3c8', 5); }
  if (HOST.g.visible) { const q = HOST.g.position; pulse(q.x, q.z, '#ff6b5b'); c.fillStyle = '#ff6b5b'; c.beginPath(); c.moveTo(X(q.x), Z(q.z) - 8); c.lineTo(X(q.x) + 8, Z(q.z)); c.lineTo(X(q.x), Z(q.z) + 8); c.lineTo(X(q.x) - 8, Z(q.z)); c.closePath(); c.fill(); }
  /* robots */
  const arrow = (o, col, t) => { const q = o.g.position, y = o.g.rotation.y; c.save(); c.translate(X(q.x), Z(q.z)); c.rotate(Math.atan2(-Math.sin(y), Math.cos(y))); c.fillStyle = col; c.strokeStyle = 'rgba(0,0,0,.65)'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(13, 0); c.lineTo(-8, 8); c.lineTo(-3, 0); c.lineTo(-8, -8); c.closePath(); c.stroke(); c.fill(); c.restore(); lab(t, q.x, q.z, col); };
  if (R2.g.visible) arrow(R2, '#86aef0', 'UGV-2');
  arrow(R1, '#f2c23a', 'UGV-1');
  { const q = D1.g.position; c.fillStyle = '#eef3f4'; c.strokeStyle = 'rgba(0,0,0,.65)'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(X(q.x), Z(q.z) - 8); c.lineTo(X(q.x) + 8, Z(q.z)); c.lineTo(X(q.x), Z(q.z) + 8); c.lineTo(X(q.x) - 8, Z(q.z)); c.closePath(); c.stroke(); c.fill(); lab(D1.flying ? `UAV-1 · ${Math.round(q.y - groundAt(q.x, q.z))} m` : 'UAV-1', q.x, q.z, '#eef3f4'); }
  /* scale bar and north */
  const L = (s > 300 ? 100 : 50) * k; c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(12, 440, L + 70, 28); c.fillStyle = '#eef3f4'; c.fillRect(20, 452, L, 4); c.font = '500 17px Inter, system-ui, sans-serif'; c.fillText(`${s > 300 ? 100 : 50} m`, L + 28, 461);
  c.fillText('N ↑', 436, 32);
}
mapC.addEventListener('click', e => {
  if (drive.on || !cur || busy) return;
  const r = mapC.getBoundingClientRect(), [cx, cz, s] = MAPR[cur.sc.id];
  const x = cx + ((e.clientX - r.left) / r.width - .5) * s, z = cz + ((e.clientY - r.top) / r.height - .5) * s, y = groundAt(x, z);
  if (active === pov) setPOV(false);
  fly([x + 38, y + 46, z + 58], [x, y, z], 1.6);
});
$$('[data-map]').forEach(b => b.addEventListener('click', () => setMap(!MAPV.on)));
$$('[data-sound]').forEach(b => b.addEventListener('click', () => setSound(!AU.on)));
