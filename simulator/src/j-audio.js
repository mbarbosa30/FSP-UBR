/* ---------- spatial sound: all synthesised, off until the user turns it on ---------- */
const AU = { on: false, C: null, s: null, chimeT: 0 };
function auInit() {
  const C = new (window.AudioContext || window.webkitAudioContext)(); AU.C = C;
  const master = C.createGain(); master.gain.value = 0;
  const comp = C.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 4;
  master.connect(comp); comp.connect(C.destination); AU.master = master;
  const buf = (sec, fill) => { const n = Math.floor(C.sampleRate * sec), b = C.createBuffer(1, n, C.sampleRate); fill(b.getChannelData(0), n, C.sampleRate); return b; };
  const white = buf(2, d => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; });
  const brown = buf(4, (d, n) => { let l = 0; for (let i = 0; i < n; i++) { l = (l + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } const e = d[n - 1] - d[0]; for (let i = 0; i < n; i++) d[i] -= e * i / (n - 1); });
  const crackle = buf(3, (d, n, sr) => { let i = 0; while (i < n) { i += Math.floor(sr * (.004 + Math.random() * .07)); const L = Math.floor(sr * (.002 + Math.random() * .012)), A = Math.random() ** 2; for (let k = 0; k < L && i + k < n; k++) d[i + k] += (Math.random() * 2 - 1) * A * Math.exp(-k / (L * .25)); } });
  const loop = b => { const s = C.createBufferSource(); s.buffer = b; s.loop = true; s.start(0, Math.random() * b.duration); return s; };
  const filt = (type, f, q = .7) => { const b = C.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
  const gain = v => { const g = C.createGain(); g.gain.value = v; return g; };
  const osc = (type, f, g, to) => { const o = C.createOscillator(); o.type = type; o.frequency.value = f; const gg = gain(g); o.connect(gg); gg.connect(to); o.start(); return o; };
  const pan = (ref, hrtf, roll = 1) => { const p = C.createPanner(); p.panningModel = hrtf ? 'HRTF' : 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = 6000; p.connect(master); return p; };
  const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; };
  const S = AU.s = {};
  /* ambience */
  S.wind = gain(0); chain(loop(brown), filt('lowpass', 520), S.wind, master);
  S.gust = filt('bandpass', 900, .5); S.windHi = gain(0); chain(loop(white), S.gust, S.windHi, master);
  S.rain = gain(0); chain(loop(white), filt('highpass', 900), filt('lowpass', 7000), S.rain, master);
  S.drops = gain(0); chain(loop(crackle), filt('highpass', 2500), S.drops, master);
  S.rumble = gain(0); chain(loop(brown), filt('lowpass', 140), S.rumble, master);
  S.surfP = pan(30, false); S.surf = gain(0); chain(loop(brown), filt('lowpass', 900), S.surf, S.surfP);
  S.humP = pan(10, false, 1.3); S.hum = gain(0); [[100, 1], [200, .5], [300, .22], [400, .1]].forEach(([f, a]) => osc('sine', f, a, S.hum)); S.hum.connect(S.humP);
  S.fireP = pan(14, false); S.fire = gain(0); chain(loop(crackle), filt('bandpass', 1800, .6), S.fire); chain(loop(brown), filt('lowpass', 260), gain(.5), S.fire); S.fire.connect(S.fireP);
  /* robots */
  const motor = f0 => { const g = gain(0), lp = filt('lowpass', 600, 1.2), o = osc('sawtooth', f0, 1, lp), o2 = osc('square', f0 * 2.01, .25, lp), tire = gain(0); lp.connect(g); chain(loop(white), filt('bandpass', 500, .8), tire, g); return { g, lp, o, o2, tire }; };
  S.r1 = motor(58); S.r1P = pan(5, true); S.r1.g.connect(S.r1P);
  S.r2 = motor(63); S.r2P = pan(5, true); S.r2.g.connect(S.r2P);
  const rotor = f => { const g = gain(0), lp = filt('lowpass', 2200, .8), os = [0, 1, 2, 3].map(i => osc('sawtooth', f * (1 + i * .037), .18, lp)); lp.connect(g); chain(loop(white), filt('bandpass', 1100, .6), gain(.6), g); return { g, os, f }; };
  S.d1 = rotor(168); S.d1P = pan(7, true); S.d1.g.connect(S.d1P);
  S.host = rotor(236); S.hostP = pan(7, true); S.host.g.connect(S.hostP);
  /* events */
  S.grind = gain(0); S.grindP = pan(8, true); chain(loop(white), filt('bandpass', 3600, 4), S.grind); osc('sawtooth', 142, .15, S.grind); S.grind.connect(S.grindP);
  S.boat = gain(0); S.boatP = pan(10, true); { const lp = filt('lowpass', 420, 2); osc('sawtooth', 52, 1, lp); osc('square', 104.5, .3, lp); lp.connect(S.boat); } chain(loop(white), filt('bandpass', 400, 1), gain(.3), S.boat); S.boat.connect(S.boatP);
  S.jet = gain(0); S.jetP = pan(30, false); chain(loop(white), filt('bandpass', 2600, 3), gain(.4), S.jet); chain(loop(brown), filt('lowpass', 380), S.jet); S.jetO = osc('triangle', 3150, .05, S.jet); S.jet.connect(S.jetP);
  S.crane = gain(0); S.craneP = pan(12, false); { const lp = filt('lowpass', 500, 3); osc('sawtooth', 88, 1, lp); lp.connect(S.crane); } S.crane.connect(S.craneP);
  document.addEventListener('visibilitychange', () => { if (!AU.C) return; if (document.hidden) AU.C.suspend(); else if (AU.on) AU.C.resume(); });
}
const auT = () => AU.C.currentTime;
function auSet(p, v, tc = .15) { p.setTargetAtTime(v, auT(), tc); }
function auPos(P, x, y, z) { if (P.positionX) { const t = auT(); P.positionX.setTargetAtTime(x, t, .03); P.positionY.setTargetAtTime(y, t, .03); P.positionZ.setTargetAtTime(z, t, .03); } else P.setPosition(x, y, z); }
function setSound(on) {
  if (on && !AU.C) { try { auInit(); } catch (e) { toast(UI.nosound); return; } }
  AU.on = on;
  if (AU.C) { if (on) { AU.C.resume(); toast(UI.soundOn); } auSet(AU.master.gain, on ? .9 : 0, .2); if (!on) setTimeout(() => { if (!AU.on) AU.C.suspend(); }, 600); }
  $$('[data-sound]').forEach(b => b.setAttribute('aria-pressed', String(on)));
}
function auChime(bad) {
  if (!AU.on || simT - AU.chimeT < 1) return; AU.chimeT = simT;
  const C = AU.C, t = auT();
  [[bad ? 880 : 660, 0], [bad ? 660 : 990, .14]].forEach(([f, d]) => {
    const o = C.createOscillator(), g = C.createGain(); o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(.16, t + d + .01); g.gain.exponentialRampToValueAtTime(.0005, t + d + .5);
    o.connect(g); g.connect(AU.master); o.start(t + d); o.stop(t + d + .55);
  });
}
function auBump() { if (!AU.on) return; const C = AU.C, t = auT(), o = C.createOscillator(), g = C.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(40, t + .15); g.gain.setValueAtTime(.3, t); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.connect(g); g.connect(AU.master); o.start(t); o.stop(t + .22); }
const AMB = { port: [.14, .25], energy: [.18, .06], forest: [.26, .03], airbase: [.22, .2], lab: [.05, .05] };
function audioStep() {
  if (!AU.on || !AU.C || !cur || AU.C.state !== 'running') return;
  const C = AU.C, S = AU.s, L = C.listener, t = auT(), p = active.position, id = cur.sc.id;
  active.getWorldDirection(tv); tv2.set(0, 1, 0).applyQuaternion(active.quaternion);
  if (L.positionX) { L.positionX.setTargetAtTime(p.x, t, .02); L.positionY.setTargetAtTime(p.y, t, .02); L.positionZ.setTargetAtTime(p.z, t, .02); L.forwardX.setTargetAtTime(tv.x, t, .02); L.forwardY.setTargetAtTime(tv.y, t, .02); L.forwardZ.setTargetAtTime(tv.z, t, .02); L.upX.setTargetAtTime(tv2.x, t, .02); L.upY.setTargetAtTime(tv2.y, t, .02); L.upZ.setTargetAtTime(tv2.z, t, .02); }
  else { L.setPosition(p.x, p.y, p.z); L.setOrientation(tv.x, tv.y, tv.z, tv2.x, tv2.y, tv2.z); }
  const [wb, rb] = AMB[id], gs = .6 + .4 * Math.sin(simT * .31) * Math.sin(simT * .13 + 1), wx = weather === 'rain' ? 1.3 : weather === 'fog' ? .6 : 1;
  auSet(S.wind.gain, wb * wx * gs, .5); auSet(S.windHi.gain, wb * .25 * wx * gs * (id === 'forest' ? 1.6 : 1), .5); S.gust.frequency.setTargetAtTime(700 + 500 * gs, t, .5);
  auSet(S.rain.gain, weather === 'rain' ? .2 : 0, .6); auSet(S.drops.gain, weather === 'rain' ? .45 : 0, .6); auSet(S.rumble.gain, rb, .6);
  auSet(S.surf.gain, id === 'port' ? .55 * (.72 + .28 * Math.sin(simT * .45)) : 0, .4); auPos(S.surfP, clamp(p.x, -300, 300), 0, 34);
  auSet(S.hum.gain, id === 'energy' ? .5 : 0, .4); auPos(S.humP, 0, 3, -4);
  const F = SCN.forest.F; auSet(S.fire.gain, id === 'forest' ? .9 : 0, .4); if (F) auPos(S.fireP, F.x, F.y + 1, F.z);
  const mot = (m, P, r) => { const v = r.g.visible ? clamp(r.spd / 6, 0, 1) : 0; auSet(m.g.gain, r.g.visible ? .03 + v * .32 : 0, .1); auSet(m.tire.gain, v * .5, .1); m.o.frequency.setTargetAtTime(52 + r.spd * 20, t, .1); m.o2.frequency.setTargetAtTime((52 + r.spd * 20) * 2.01, t, .1); m.lp.frequency.setTargetAtTime(380 + r.spd * 170, t, .1); const q = r.g.position; auPos(P, q.x, q.y + 1, q.z); };
  mot(S.r1, S.r1P, R1); mot(S.r2, S.r2P, R2);
  const rot = (m, P, d, on) => { auSet(m.g.gain, on ? .45 : 0, .25); const k = 1 + d.vel.y * .025 + d.spd * .007; m.os.forEach((o, i) => o.frequency.setTargetAtTime(m.f * (1 + i * .037) * k, t, .15)); const q = d.g.position; auPos(P, q.x, q.y, q.z); };
  rot(S.d1, S.d1P, D1, D1.g.visible && D1.flying); rot(S.host, S.hostP, HOST, HOST.g.visible);
  const E = SCN.energy; auSet(S.grind.gain, id === 'energy' && E.sparks && E.sparks.visible ? .45 : 0, .08); auPos(S.grindP, PER.g.position.x, 1.2, PER.g.position.z);
  const Pt = SCN.port; auSet(S.boat.gain, id === 'port' && Pt.boat && Pt.boat.visible ? .6 : 0, .3); if (Pt.boat) auPos(S.boatP, Pt.boat.position.x, 1, Pt.boat.position.z);
  auSet(S.crane.gain, id === 'port' && Pt.craneMove ? .22 : 0, .4); if (Pt.trolley) auPos(S.craneP, -23, Pt.craneY || 14, Pt.craneZ || 44);
  const A = SCN.airbase; if (A.plane) { const sp = A.fp.spd; auSet(S.jet.gain, id === 'airbase' ? .3 + .7 * clamp(sp / 60, 0, 1) : 0, .3); S.jetO.frequency.setTargetAtTime(2800 + sp * 9, t, .3); auPos(S.jetP, A.plane.position.x, A.plane.position.y + 3, A.plane.position.z); }
}
