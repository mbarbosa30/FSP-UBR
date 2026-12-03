/* ---------- take control: drive R1 or fly D1 ---------- */
const drive = { on: false, who: 'R1', view: 'chase', v: 0, vel: new T.Vector3(), keys: new Set(), joy: { x: 0, y: 0 }, alt: 0, drag: false, agl: 0, bumpT: 0 };
const DRV = { R1: { vmax: 6, vrev: 2.5, acc: 3.2, brake: 8, turn: 1.5 }, D1: { vmax: 14, climb: 5, turn: 1.4 } };
const BOX = { port: [-160, 160, -130, 29.4], energy: [-200, 220, -200, 200], forest: [-235, 235, -170, 170], airbase: [-330, 330, -180, 240], lab: [-120, 120, -120, 120] };
const DRV_T = {
  titleR: { en: 'Driving UGV-1', pt: 'A conduzir o UGV-1' }, titleD: { en: 'Flying UAV-1', pt: 'A pilotar o UAV-1' },
  keysR: { en: 'W A S D or the arrow keys to drive · C switches camera · Esc to finish', pt: 'W A S D ou as setas para conduzir · C muda a câmara · Esc para terminar' },
  keysD: { en: 'W S forward and back · A D turn · E Q up and down · C switches camera · Esc to finish', pt: 'W S frente e trás · A D rodar · E Q subir e descer · C muda a câmara · Esc para terminar' },
  touchR: { en: 'Drag the stick to drive. Walls, fences and trees stop the rover.', pt: 'Arrasta o joystick para conduzir. Paredes, vedações e árvores travam o rover.' },
  touchD: { en: 'Stick to fly, arrows for height. UAV-1 keeps its distance from the ground.', pt: 'Joystick para voar, setas para a altura. O UAV-1 mantém distância do chão.' },
  toRobot: { en: 'Robot camera', pt: 'Câmara do robô' }, toChase: { en: 'Follow camera', pt: 'Câmara de seguimento' }, exit: { en: 'Finish', pt: 'Terminar' },
  helloR: { en: 'You have UGV-1. The demo resumes when you finish.', pt: 'O UGV-1 é teu. A demonstração continua quando terminares.' },
  helloD: { en: 'You have UAV-1: climb with E or the up arrow button.', pt: 'O UAV-1 é teu: sobe com E ou com o botão de seta.' }
};
const driveEl = $('#drive'), joyEl = $('#joy'), knobEl = $('#joy i'), altEl = $('#alt');
const coarse = matchMedia('(pointer: coarse)');
const dsMat = new T.MeshBasicMaterial({ side: T.DoubleSide });
const dO = new T.Vector3(), dD = new T.Vector3(), dRc = new T.Raycaster(); dRc.firstHitOnly = true;
function driveHit(o, d, far) {
  const sc = cur.sc; let best = Infinity; dRc.set(o, d); dRc.far = far;
  for (const m of [sc.bvh, sc.bvhThin]) if (m) { const h = dRc.intersectObject(m, false)[0]; if (h && h.distance < best) best = h.distance; }
  return best;
}
const groundAt = (x, z) => cur && cur.sc.ground ? cur.sc.ground(x, z) : 0;
const drivenG = () => (drive.who === 'R1' ? R1 : D1).g;
function driveUI() {
  const r = drive.who === 'R1', touch = coarse.matches;
  $('#dv-title').textContent = tr(r ? DRV_T.titleR : DRV_T.titleD);
  $('#dv-keys').textContent = tr(touch ? (r ? DRV_T.touchR : DRV_T.touchD) : (r ? DRV_T.keysR : DRV_T.keysD));
  $('#dv-cam').textContent = tr(drive.view === 'chase' ? DRV_T.toRobot : DRV_T.toChase);
  $('#dv-exit').textContent = tr(DRV_T.exit);
  joyEl.hidden = !drive.on || !touch; altEl.hidden = !drive.on || !touch || r;
}
function driveTel() {
  if (!drive.on) return;
  const g = drivenG(), sp = drive.who === 'R1' ? Math.abs(drive.v) : Math.hypot(drive.vel.x, drive.vel.z), h = Math.round(compass(g.rotation.y));
  $('#dv-tel').textContent = drive.who === 'R1' ? `${Math.round(sp * 3.6)} km/h · ${h}°` : `${Math.round(sp * 3.6)} km/h · ${Math.max(0, Math.round(drive.agl))} m · ${h}°`;
}
function chaseCam(dur = 1.1) {
  const g = drivenG(), y = g.rotation.y, r = drive.who === 'R1';
  drive.r0 = drive.lastR = r ? 10 : 11.5; drive.blocked = false;
  const d = r ? 9 : 10, up = r ? 4.5 : 5.5, T0 = new T.Vector3(g.position.x, g.position.y + (r ? 1.4 : .2), g.position.z);
  let pick = 0, far = -1;
  for (const off of [0, .5, -.5, 1, -1, 1.6, -1.6, Math.PI]) {
    const a = y + off; tv.set(-Math.cos(a) * d, up - (r ? 1.4 : .2), Math.sin(a) * d); const len = tv.length(); tv.divideScalar(len);
    const h = driveHit(T0, tv, len); if (h >= len) { pick = off; break; } if (h > far) { far = h; pick = off; }
  }
  const a = y + pick;
  fly([g.position.x - Math.cos(a) * d, g.position.y + up, g.position.z + Math.sin(a) * d], [T0.x, T0.y, T0.z], dur);
}
function driveEnter(who) {
  if (!cur || busy || planOpen) return;
  if (drive.on) driveExit();
  const sc = cur.sc;
  lidarPrep(sc); [sc.bvh, sc.bvhThin].forEach(m => { if (m) m.material = dsMat; });
  cur.exit && cur.exit(); pipOn = false; spot.intensity = 0; beam.visible = false; detEl.style.display = 'none';
  if (who === 'D1') { sc.enter(); D1.flying = false; }
  Object.assign(drive, { on: true, who, view: 'chase', v: 0, agl: 0 }); drive.vel.set(0, 0, 0); drive.keys.clear();
  setPOV(false); hudText();
  Object.assign(controls, { enablePan: false, minDistance: 3.5, maxDistance: 80, maxPolarAngle: 1.5 });
  document.body.classList.add('driving'); capEl.hidden = true; driveEl.hidden = false;
  driveUI(); layout(); chaseCam(); canvas.focus({ preventScroll: true });
  toast(who === 'R1' ? DRV_T.helloR : DRV_T.helloD);
}
function driveExit() {
  if (!drive.on) return;
  drive.on = false; drive.keys.clear(); drive.joy.x = drive.joy.y = 0; drive.alt = 0; knobEl.style.transform = '';
  Object.assign(controls, { enablePan: true, minDistance: 5, maxDistance: 460, maxPolarAngle: 1.45 });
  document.body.classList.remove('driving'); driveEl.hidden = true; driveUI();
  if (active === pov) setPOV(false);
  capEl.hidden = planOpen;
  D1.flying = false; cur.sc.enter();
  restartBeat();
  if (cur.pov) { setPOV(true); povUpdate(); } else if (cur.cam) fly(cur.cam[0], cur.cam[1], 1.6);
  hudText(); layout();
}
function driveView() {
  drive.view = drive.view === 'chase' ? 'robot' : 'chase';
  if (drive.view === 'robot') { setPOV(true); hudText(); povUpdate(); } else { setPOV(false); chaseCam(.8); }
  driveUI();
}
function driveStep(dt) {
  const kd = c => drive.keys.has(c);
  const fw = clamp((kd('KeyW') || kd('ArrowUp') ? 1 : 0) - (kd('KeyS') || kd('ArrowDown') ? 1 : 0) + drive.joy.y, -1, 1);
  const tn = clamp((kd('KeyA') || kd('ArrowLeft') ? 1 : 0) - (kd('KeyD') || kd('ArrowRight') ? 1 : 0) - drive.joy.x, -1, 1);
  const cl = clamp((kd('KeyE') || kd('Space') || kd('PageUp') ? 1 : 0) - (kd('KeyQ') || kd('ShiftLeft') || kd('ShiftRight') || kd('PageDown') ? 1 : 0) + drive.alt, -1, 1);
  const B = BOX[cur.sc.id], g = drivenG();
  if (drive.who === 'R1') {
    const P = DRV.R1, tgt = fw >= 0 ? fw * P.vmax : fw * P.vrev;
    const slowing = Math.abs(tgt) < Math.abs(drive.v) || (tgt !== 0 && Math.sign(tgt) !== Math.sign(drive.v));
    const a = (slowing ? P.brake : P.acc) * dt;
    drive.v = Math.abs(tgt - drive.v) <= a ? tgt : drive.v + Math.sign(tgt - drive.v) * a;
    g.rotation.y += tn * P.turn * dt;
    const y = g.rotation.y, fx = Math.cos(y), fz = -Math.sin(y), step = drive.v * dt;
    if (Math.abs(step) > 1e-4) {
      const s = Math.sign(step), far = Math.abs(step) + 1.15; let blocked = false;
      dD.set(fx * s, 0, fz * s);
      for (const off of [-.8, 0, .8]) { dO.set(g.position.x - fz * off, g.position.y + .8, g.position.z + fx * off); if (driveHit(dO, dD, far) < far) { blocked = true; break; } }
      const nx = g.position.x + fx * step, nz = g.position.z + fz * step;
      if (!blocked && nx > B[0] && nx < B[1] && nz > B[2] && nz < B[3]) { g.position.x = nx; g.position.z = nz; }
      else { if (Math.abs(drive.v) > 1.5 && simT - drive.bumpT > .6) { auBump(); drive.bumpT = simT; } drive.v = 0; }
    }
    g.position.y = groundAt(g.position.x, g.position.z);
  } else {
    const P = DRV.D1;
    g.rotation.y += tn * P.turn * dt;
    const y = g.rotation.y, fx = Math.cos(y), fz = -Math.sin(y), kk = 1 - Math.exp(-dt * 2.2);
    drive.vel.x = lerp(drive.vel.x, fx * fw * P.vmax, kk); drive.vel.z = lerp(drive.vel.z, fz * fw * P.vmax, kk);
    drive.vel.y = lerp(drive.vel.y, cl * P.climb, 1 - Math.exp(-dt * 3));
    const hs = Math.hypot(drive.vel.x, drive.vel.z);
    if (hs > .05) { dD.set(drive.vel.x / hs, 0, drive.vel.z / hs); const far = hs * dt + 1.6; if (driveHit(g.position, dD, far) < far) { drive.vel.x = drive.vel.z = 0; } }
    const nx = clamp(g.position.x + drive.vel.x * dt, B[0] - 60, B[1] + 60), nz = clamp(g.position.z + drive.vel.z * dt, B[2] - 60, B[3] + 120);
    let ny = g.position.y + drive.vel.y * dt;
    dO.set(nx, ny + 2, nz); dD.set(0, -1, 0); const gd = driveHit(dO, dD, 400), floor = gd < 400 ? ny + 2 - gd : groundAt(nx, nz);
    if (ny < floor + .32) { ny = floor + .32; if (drive.vel.y < 0) drive.vel.y = 0; }
    if (drive.vel.y > 0) { dO.set(nx, ny, nz); dD.set(0, 1, 0); if (driveHit(dO, dD, .7) < .7) { ny = g.position.y; drive.vel.y = 0; } }
    g.position.set(nx, Math.min(ny, 90), nz);
    drive.agl = ny - floor; D1.flying = drive.agl > .45 || cl > 0;
  }
  if (drive.view === 'chase' && !tw.on) {
    const r = drive.who === 'R1';
    dO.set(g.position.x, g.position.y + (r ? 1.4 : .2), g.position.z);
    tv.copy(dO).sub(controls.target); cam.position.add(tv); controls.target.copy(dO);
    const sp = r ? Math.abs(drive.v) : Math.hypot(drive.vel.x, drive.vel.z);
    if (!drive.drag && sp > .4) {
      tv.copy(cam.position).sub(dO);
      const a = Math.atan2(tv.x, tv.z), want = Math.atan2(-Math.cos(g.rotation.y), Math.sin(g.rotation.y)), na = angLerp(a, want, 1 - Math.exp(-dt * 1.6)), rr = Math.hypot(tv.x, tv.z);
      cam.position.x = dO.x + Math.sin(na) * rr; cam.position.z = dO.z + Math.cos(na) * rr;
    }
    const gy = groundAt(cam.position.x, cam.position.z) + 1; if (cam.position.y < gy) cam.position.y = gy;
    controls.update(dt);
    /* keep the follow camera out of walls and trees, and remember the distance the user zoomed to */
    tv.copy(cam.position).sub(dO); const rr = tv.length(); tv.divideScalar(rr || 1);
    if (Math.abs(rr - drive.lastR) > .02 && !drive.blocked) drive.r0 = clamp(rr, 3.5, 80);
    const hit = driveHit(dO, tv, drive.r0 + .6), nr = Math.max(1.6, Math.min(drive.r0, hit - .6));
    drive.blocked = nr < drive.r0 - .01;
    cam.position.copy(dO).addScaledVector(tv, nr); drive.lastR = nr;
  }
}
controls.addEventListener('start', () => { drive.drag = true; });
controls.addEventListener('end', () => { drive.drag = false; });
const DRIVE_KEYS = /^(Key[WASDEQ]|Arrow\w+|Space|Shift\w+|Page\w+)$/;
window.addEventListener('keydown', e => {
  if (!drive.on || (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) return;
  if (e.key === 'Escape') { driveExit(); return; }
  if (e.code === 'KeyC' && !e.repeat) { driveView(); return; }
  if (DRIVE_KEYS.test(e.code)) { drive.keys.add(e.code); e.preventDefault(); }
});
window.addEventListener('keyup', e => { drive.keys.delete(e.code); });
window.addEventListener('blur', () => { drive.keys.clear(); });
function joyMove(e) {
  const r = joyEl.getBoundingClientRect(), R = r.width / 2 - 16;
  let x = e.clientX - (r.left + r.width / 2), y = e.clientY - (r.top + r.height / 2); const l = Math.hypot(x, y);
  if (l > R) { x *= R / l; y *= R / l; }
  drive.joy.x = x / R; drive.joy.y = -y / R; knobEl.style.transform = `translate(${x}px,${y}px)`;
}
const joyEnd = () => { drive.joy.x = drive.joy.y = 0; knobEl.style.transform = ''; };
joyEl.addEventListener('pointerdown', e => { joyEl.setPointerCapture(e.pointerId); joyMove(e); e.preventDefault(); });
joyEl.addEventListener('pointermove', e => { if (joyEl.hasPointerCapture(e.pointerId)) joyMove(e); });
joyEl.addEventListener('pointerup', joyEnd); joyEl.addEventListener('pointercancel', joyEnd);
$$('#alt button').forEach(b => {
  const v = +b.dataset.alt, off = () => { drive.alt = 0; };
  b.addEventListener('pointerdown', e => { b.setPointerCapture(e.pointerId); drive.alt = v; e.preventDefault(); });
  b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
});
$$('[data-drive]').forEach(b => b.addEventListener('click', () => driveEnter(b.dataset.drive)));
$('#dv-cam').addEventListener('click', driveView);
$('#dv-exit').addEventListener('click', driveExit);
