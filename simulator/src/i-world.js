/* ---------- living world: motion cues, lights, wind, clouds ---------- */
const ROVERS = [R1, R2];
SCN.forest.ground = (x, z) => Math.abs(z - rz(x)) < 4.6 ? hr(x) : hF(x, z);
const kinD = new T.Vector3();
function kin(o, dt) {
  kinD.copy(o.g.position).sub(o.last); o.last.copy(o.g.position);
  const jump = kinD.lengthSq() > 9;
  if (jump || dt <= 0) { o.vel.set(0, 0, 0); o.spd = 0; return 0; }
  o.vel.lerp(kinD.divideScalar(dt), 1 - Math.exp(-dt * 6)); o.spd = o.vel.length();
  const y = o.g.rotation.y; return (kinD.x * Math.cos(y) - kinD.z * Math.sin(y)) * dt;
}
function worldStep(dt) {
  const k = 1 - Math.exp(-dt * 5), gf = cur && cur.sc.ground;
  for (const r of ROVERS) {
    const sd = kin(r, dt), a = r.spd0 == null ? 0 : (r.spd - r.spd0) / Math.max(dt, 1e-3); r.spd0 = r.spd;
    if (Math.abs(sd) < 3 && sd !== 0) { r.wheels.forEach(w => { w.rotation.z -= sd / .21; }); r.trackOff += sd / 1.45; if (r.g.visible) r.setCleats(r.trackOff); }
    let px = 0, rx = 0;
    if (gf && r.g.visible) {
      const p = r.g.position, y = r.g.rotation.y, c = Math.cos(y), s = Math.sin(y);
      px = Math.atan2(gf(p.x + c * 1.1, p.z - s * 1.1) - gf(p.x - c * 1.1, p.z + s * 1.1), 2.2);
      rx = -Math.atan2(gf(p.x + s * .8, p.z + c * .8) - gf(p.x - s * .8, p.z - c * .8), 1.6);
    }
    px += clamp(a * .01, -.04, .04);
    r.g.rotation.z = lerp(r.g.rotation.z, px, k); r.g.rotation.x = lerp(r.g.rotation.x, rx, k);
  }
  for (const d of [D1, HOST]) {
    kin(d, dt);
    if (!d.g.visible) continue;
    const y = d.g.rotation.y, vf = d.vel.x * Math.cos(y) - d.vel.z * Math.sin(y), vs = d.vel.x * Math.sin(y) + d.vel.z * Math.cos(y);
    const kk = 1 - Math.exp(-dt * 4);
    d.g.rotation.z = lerp(d.g.rotation.z, d.flying || d === HOST ? -clamp(vf * .03, -.32, .32) : 0, kk);
    d.g.rotation.x = lerp(d.g.rotation.x, d.flying || d === HOST ? clamp(vs * .03, -.32, .32) : 0, kk);
  }
  /* headlights: on at night; in night IR they act as the infrared illuminator */
  const lam = todNow.lamps, ir = sensor === 'ir', see = sensor === 'camera' || ir;
  for (const r of ROVERS) {
    r.head.intensity = see ? (ir ? 780 * Math.max(lam, .3) : 150 * lam) : 0; r.head.angle = ir ? .8 : .52;
    r.cone.visible = see && !ir && lam > .05 && !(r === R1 && active === pov);
  }
  coneMat.uniforms.uO.value = lam * (weather === 'fog' ? .1 : weather === 'rain' ? .06 : .04);
  if (MAT.halo) MAT.halo.opacity = see ? lam * (weather === 'fog' ? .75 : weather === 'rain' ? .5 : .22) * (ir ? .5 : 1) : 0;
  windU.uWT.value = simT; windU.uWind.value = weather === 'rain' ? 1.9 : weather === 'fog' ? .45 : 1;
  skyU.uTime.value = simT;
}
