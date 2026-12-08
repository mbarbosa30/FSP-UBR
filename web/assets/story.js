// The story page: the night map in the hero, the layer rings, the patrol bars, and the live see / hear numbers.
(() => {
const V = v => FSP.css(v), reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const hex = c => { c = (c || '').trim(); if (c.startsWith('#')) return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)); const m = c.match(/[\d.]+/g); return m ? m.slice(0, 3).map(Number) : [0, 0, 0]; };
const mix = (a, b, t) => { t = Math.max(0, Math.min(1, t)); return `rgb(${a.map((x, i) => Math.round(x + (b[i] - x) * t)).join(',')})`; };
let COL = {}; const cols = () => { COL = { fence: hex(V('--fence')), faint: hex(V('--faint')), sig: hex(V('--sig')), bg: hex(V('--bg')) }; };
cols();

// ---- the night map: seeded terrain, contours by marching squares, an irregular fence, rovers with sightlines, intruders
const map = document.getElementById('map'), narrow = matchMedia('(max-width: 820px)');
const frame = () => { if (narrow.matches) { map.setAttribute('viewBox', '700 160 780 620'); map.setAttribute('preserveAspectRatio', 'xMidYMid meet'); } else { map.setAttribute('viewBox', '0 0 1600 900'); map.setAttribute('preserveAspectRatio', 'xMidYMid slice'); } };
frame(); narrow.addEventListener?.('change', frame);
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const waves = [...Array(7)].map(() => ({ a: (rnd() - .5) * .012, b: (rnd() - .5) * .012, p: rnd() * 6.28, w: .4 + rnd() }));
const H = (x, y) => waves.reduce((s, q) => s + q.w * Math.sin(q.a * x + q.b * y + q.p), 0) + .9 * Math.exp(-(((x - 1080) / 420) ** 2 + ((y - 470) / 320) ** 2));
const G = 12, NX = Math.ceil(1600 / G) + 1, NY = Math.ceil(900 / G) + 1, F = [];
for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) F.push(H(i * G, j * G));
const CASES = { 1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 5: [[3, 0], [1, 2]], 6: [[0, 2]], 7: [[3, 2]], 8: [[2, 3]], 9: [[0, 2]], 10: [[0, 1], [2, 3]], 11: [[1, 2]], 12: [[1, 3]], 13: [[0, 1]], 14: [[0, 3]] };
const contour = lv => { let d = ''; const at = (i, j) => F[j * NX + i];
  for (let j = 0; j < NY - 1; j++) for (let i = 0; i < NX - 1; i++) {
    const v = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)], c = (v[0] > lv) | (v[1] > lv) << 1 | (v[2] > lv) << 2 | (v[3] > lv) << 3; if (c === 0 || c === 15) continue;
    const x = i * G, y = j * G, e = [[x + G * (lv - v[0]) / (v[1] - v[0]), y], [x + G, y + G * (lv - v[1]) / (v[2] - v[1])], [x + G * (lv - v[3]) / (v[2] - v[3]), y + G], [x, y + G * (lv - v[0]) / (v[3] - v[0])]];
    for (const [a, b] of CASES[c]) d += `M${e[a][0].toFixed(1)} ${e[a][1].toFixed(1)}L${e[b][0].toFixed(1)} ${e[b][1].toFixed(1)}`; }
  return d; };
const P = [...Array(15)].map((_, k) => { const a = 2 * Math.PI * k / 15, r = 1 + (rnd() - .5) * .22; return [1080 + 330 * r * Math.cos(a), 470 + 255 * r * Math.sin(a)]; });
const L = P.map((p, k) => Math.hypot(p[0] - P[(k + 1) % 15][0], p[1] - P[(k + 1) % 15][1])), TL = L.reduce((a, b) => a + b, 0);
const along = s => { s = ((s % 1) + 1) % 1 * TL; for (let k = 0; k < 15; k++) { if (s <= L[k]) { const t = s / L[k], q = P[(k + 1) % 15]; return [P[k][0] + (q[0] - P[k][0]) * t, P[k][1] + (q[1] - P[k][1]) * t, Math.atan2(q[1] - P[k][1], q[0] - P[k][0])]; } s -= L[k]; } return [P[0][0], P[0][1], 0]; };
const N = 160, STALE = 15, LAP = 72;
let g = '';
for (let k = 0; k < 9; k++) g += `<path class="d" d="${contour(-2.4 + k * .55)}" fill="none" stroke="var(${k % 3 ? '--terrain2' : '--terrain'})" stroke-width="${k % 3 ? 1 : 1.3}"/>`;
g += `<path class="d" d="M${P.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L')}Z" fill="none" stroke="var(--fence)" stroke-opacity=".25" stroke-width="1" stroke-dasharray="2 5"/>`;
g += `<defs><filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><g id="fz" filter="url(#glow)" style="opacity:0;transition:opacity 1.2s var(--ease) 1.1s">`;
for (let k = 0; k < N; k++) { const a = along(k / N), b = along((k + .78) / N); g += `<line id="f${k}" x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}" stroke-width="4" stroke-linecap="round"/>`; }
g += `</g>`;
const gate = along(.62), dock = [1090, 480];
g += `<g><circle cx="${gate[0]}" cy="${gate[1]}" r="10" fill="none" stroke="var(--fence)" stroke-opacity=".5"/><text x="${gate[0] + 16}" y="${gate[1] + 4}" style="font-size:12px;fill:var(--mut)">gate</text>`;
g += `<rect x="${dock[0] - 7}" y="${dock[1] - 7}" width="14" height="14" fill="none" stroke="var(--fence)" stroke-opacity=".6"/><text x="${dock[0] + 14}" y="${dock[1] + 4}" style="font-size:12px;fill:var(--mut)">dock</text></g>`;
g += `<defs><radialGradient id="cg"><stop offset="0" stop-color="var(--fence)" stop-opacity=".2"/><stop offset="1" stop-color="var(--fence)" stop-opacity="0"/></radialGradient></defs><g id="cones"></g><g id="intr"></g><g id="rov"></g>`;
map.innerHTML = g;
const fz = map.querySelector('#fz'), seg = [...Array(N)].map((_, k) => map.querySelector('#f' + k)), coneG = map.querySelector('#cones'), rovG = map.querySelector('#rov'), intG = map.querySelector('#intr');
requestAnimationFrame(() => { map.querySelectorAll('.d').forEach(s => { try { s.style.setProperty('--len', Math.ceil(s.getTotalLength()) + 2); } catch (e) {} });
  requestAnimationFrame(() => { map.classList.add('on'); fz.style.opacity = 1; }); });

let n = 3, t = 0, seen = new Array(N).fill(-99), intr = [], found = 0, arrived = 0, fh = [];
const setN = v => { n = Math.max(1, Math.min(6, v)); document.getElementById('rn').textContent = n; found = arrived = 0; intr = []; fh = []; };
document.getElementById('rm').onclick = () => setN(n - 1); document.getElementById('ra').onclick = () => setN(n + 1);
const pos = i => (t / LAP + i / n) % 1;
function step(dt) {
  t += dt;
  for (let i = 0; i < n; i++) { const k = Math.floor(pos(i) * N); for (let d = -4; d <= 4; d++) seen[(k + d + N) % N] = t; }
  if (Math.random() < dt / 6) { intr.push({ k: Math.floor(Math.random() * N), t0: t, dwell: 8 + Math.random() * 12, f: false }); arrived++; }
  intr.forEach(x => { if (!x.f && t - seen[x.k] < .01) { x.f = true; x.tf = t; found++; } });
  intr = intr.filter(x => t - x.t0 < x.dwell || (x.f && t - x.tf < 4));
  fh.push(seen.filter(s => t - s < STALE).length / N); if (fh.length > 600) fh.shift();
}
function paintFence() { seg.forEach((s, k) => { const age = t - seen[k]; s.setAttribute('stroke', age < STALE ? mix(COL.fence, COL.faint, age / STALE) : mix(COL.faint, COL.sig, (age - STALE) / 20)); }); }
function draw() {
  paintFence();
  let rv = '', cn = '';
  for (let i = 0; i < n; i++) { const [x, y, a] = along(pos(i)), o = a + Math.PI / 2, r = 120, w = .5;
    cn += `<path d="M${x.toFixed(1)} ${y.toFixed(1)}L${(x + r * Math.cos(o - w)).toFixed(1)} ${(y + r * Math.sin(o - w)).toFixed(1)}A${r} ${r} 0 0 1 ${(x + r * Math.cos(o + w)).toFixed(1)} ${(y + r * Math.sin(o + w)).toFixed(1)}Z" fill="url(#cg)"/>`;
    rv += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="var(--fence)" stroke="var(--bg)" stroke-width="3"/>`; }
  coneG.innerHTML = cn; rovG.innerHTML = rv;
  intG.innerHTML = intr.map(x => { const [px, py, a] = along((x.k + .4) / N), o = a + Math.PI / 2, cx = px + 26 * Math.cos(o), cy = py + 26 * Math.sin(o);
    return x.f ? `<circle cx="${cx}" cy="${cy}" r="${10 + 3 * Math.min(4, t - x.tf)}" fill="none" stroke="var(--sig)" stroke-width="1.6" opacity="${Math.max(0, 1 - (t - x.tf) / 4)}"/><circle cx="${cx}" cy="${cy}" r="4" fill="var(--sig)"/>`
      : `<circle cx="${cx}" cy="${cy}" r="4.5" fill="var(--sig)" opacity="${.55 + .45 * Math.sin(t * 4 + x.k)}"/>`; }).join('');
  const fr = fh.length ? fh.reduce((a, b) => a + b, 0) / fh.length : 0;
  document.getElementById('r-fresh').textContent = Math.round(fr * 100) + '%';
  document.getElementById('r-found').textContent = arrived ? `${found} of ${arrived}` : '–';
}
for (let k = 0; k < 1400; k++) step(.1); found = arrived = 0; intr = [];
addEventListener('fsp-theme', () => { cols(); draw(); });
if (reduce) { for (let k = 0; k < 3000; k++) step(.1); draw(); }
else { let last = performance.now(), vis = true; new IntersectionObserver(e => { vis = e[0].isIntersecting; }).observe(map);
  (function loop(now) { const dt = Math.min(1.5, 3 * (now - last) / 1000); last = now; if (vis && !document.hidden) { step(dt); draw(); } requestAnimationFrame(loop); })(last); }

// ---- layers: five isometric planes, people on top, drawing apart when they come into view
(() => { const s = document.getElementById('iso'); if (!s) return;
  const L = [['People', 'decide anything that matters'], ['Drones', 'short sorties over the whole ring'], ['Quadrupeds', 'behind buildings, through scrub'], ['Rovers', 'rounds just inside the fence'], ['Fixed cameras', 'gates and long straight stretches']];
  const cx = 230, w = 170, h = 64, y0 = 86, gap = 82;
  let g = `<defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10" fill="none" stroke="var(--mut)" stroke-width="1.4"/></marker></defs>`;
  L.slice().reverse().forEach(([nm, sub], ri) => { const k = L.length - 1 - ri, y = y0 + k * gap, top = k === 0;
    const pts = `${cx},${y - h} ${cx + w},${y} ${cx},${y + h} ${cx - w},${y}`;
    g += `<g class="pl" style="--k:${k}"><polygon points="${pts}" fill="${top ? 'var(--ink)' : 'var(--bg)'}" fill-opacity="${top ? 1 : .86}" stroke="var(--ink)" stroke-opacity="${top ? 1 : .55}" stroke-width="1.2"/>`;
    if (k === 0) g += `<circle cx="${cx}" cy="${y}" r="7" fill="var(--sig)"/>`;
    g += `<line x1="${cx + w + 10}" y1="${y}" x2="${cx + w + 34}" y2="${y}" stroke="var(--mut)" stroke-dasharray="2 3"/><text x="${cx + w + 42}" y="${y - 3}" class="t" style="font-size:14px">${nm}</text><text x="${cx + w + 42}" y="${y + 15}" style="font-size:11.5px">${sub}</text></g>`; });
  g += `<path d="M30 ${y0 + 4 * gap} C 4 ${y0 + 2 * gap}, 4 ${y0 + gap}, 40 ${y0 - 20}" fill="none" stroke="var(--mut)" stroke-width="1.2" marker-end="url(#ah)"/><text x="16" y="${y0 + 2 * gap}" transform="rotate(-90 16 ${y0 + 2 * gap})" text-anchor="middle" style="font-size:11px;letter-spacing:.08em">anything uncertain goes up</text>`;
  s.innerHTML = g;
  const io = new IntersectionObserver(e => { if (e[0].isIntersecting) { s.classList.add('on'); io.disconnect(); } }, { rootMargin: '0px 0px -15% 0px' }); io.observe(s); })();

// ---- patrol bars grow when they come into view
const pat = document.getElementById('pat');
const grow = () => { if (pat.getBoundingClientRect().top < innerHeight * .9) { pat.classList.remove('off'); removeEventListener('scroll', grow); } }; addEventListener('scroll', grow, { passive: true }); grow();
if ('IntersectionObserver' in window) new IntersectionObserver((e, o) => e.forEach(x => { if (x.isIntersecting) { pat.classList.remove('off'); o.disconnect(); } }), { rootMargin: '0px 0px -15% 0px' }).observe(pat); else pat.classList.remove('off');

// ---- see and hear, from the hub
const ramp = v => mix(COL.bg.map((x, i) => x + (COL.fence[i] - x) * .12), COL.sig, v);
(() => { const cx = 170, cy = 180; let g = ''; for (let j = 0; j < 4; j++) { const r = 56 + j * 34; g += `<path d="M${cx - r} ${cy}A${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="var(--fence)" stroke-opacity=".22" stroke-dasharray="1 5" stroke-linecap="round"/>`; }
  g += `<line x1="${cx - 166}" x2="${cx + 166}" y1="${cy}" y2="${cy}" stroke="var(--fence)" stroke-opacity=".45"/><circle cx="${cx}" cy="${cy}" r="4" fill="var(--fence)"/><text x="${cx}" y="${cy - 70}" text-anchor="middle">fills in after the next exam</text>`;
  document.getElementById('fan').innerHTML = g; })();
let lastBy = null;
function fan(by) {
  const Q = (by || []).filter(x => x.class === 'person' && x.band !== '?' && x.trials); if (!Q.length) return false; lastBy = by;
  const bands = [...new Set(Q.map(x => x.band))].sort((a, b) => parseFloat(a) - parseFloat(b)), tods = ['day', 'dusk', 'night'].filter(t => Q.some(x => x.tod === t));
  const cx = 170, cy = 180, r0 = 24, rw = Math.min(34, 132 / bands.length), pt = (a, r) => [cx + r * Math.cos(a), cy - r * Math.sin(a)]; let g = '';
  tods.forEach((t, i) => { const a0 = Math.PI - Math.PI / tods.length * i, a1 = Math.PI - Math.PI / tods.length * (i + 1);
    bands.forEach((b, j) => { const c = Q.find(x => x.band === b && x.tod === t); if (!c) return; const v = c.passes / c.trials, ri = r0 + j * rw, ro = ri + rw - 2;
      const [x0, y0] = pt(a0, ro), [x1, y1] = pt(a1, ro), [x2, y2] = pt(a1, ri), [x3, y3] = pt(a0, ri);
      g += `<path d="M${x0} ${y0}A${ro} ${ro} 0 0 1 ${x1} ${y1}L${x2} ${y2}A${ri} ${ri} 0 0 0 ${x3} ${y3}Z" fill="${ramp(v)}" stroke="var(--bg)" stroke-width="1.5"><title>${t}, ${b}: ${Math.round(v * 100)}% found</title></path>`; });
    const [lx, ly] = pt((a0 + a1) / 2, r0 + bands.length * rw + 12); g += `<text x="${lx}" y="${ly}" text-anchor="${i === 0 ? 'end' : i === tods.length - 1 ? 'start' : 'middle'}" class="t">${t}</text>`; });
  g += `<line x1="${cx - r0 - bands.length * rw}" x2="${cx + r0 + bands.length * rw}" y1="${cy}" y2="${cy}" stroke="var(--fence)" stroke-opacity=".45"/><circle cx="${cx}" cy="${cy}" r="4" fill="var(--fence)"/><text x="${cx}" y="${cy + 16}" text-anchor="middle">camera</text><text x="${cx - r0 - bands.length * rw}" y="${cy + 16}">${bands.at(-1)}</text>`;
  document.getElementById('fan').innerHTML = g; return true;
}
addEventListener('fsp-theme', () => { if (lastBy) fan(lastBy); });
function hear(pc) {
  const rows = Object.entries(pc || {}).filter(([, v]) => v && v.recall != null).sort((a, b) => b[1].recall - a[1].recall).slice(0, 6); if (!rows.length) return false;
  const X = v => 100 + 226 * v; let g = `<line x1="${X(0)}" x2="${X(0)}" y1="4" y2="${rows.length * 29 + 4}" stroke="var(--fence)" stroke-opacity=".15"/><line x1="${X(1)}" x2="${X(1)}" y1="4" y2="${rows.length * 29 + 4}" stroke="var(--fence)" stroke-opacity=".15"/>`;
  rows.forEach(([k, v], i) => { const y = 18 + i * 29, r = v.recall, p = v.precision ?? r;
    g += `<text x="90" y="${y + 4}" text-anchor="end">${k.replace(/_/g, ' ')}</text><line x1="${X(Math.min(r, p))}" x2="${X(Math.max(r, p))}" y1="${y}" y2="${y}" stroke="var(--fence)" stroke-opacity=".3" stroke-width="3"/>`;
    g += `<circle cx="${X(p)}" cy="${y}" r="5" fill="var(--bg)" stroke="var(--sig)" stroke-width="2"><title>${k}: ${Math.round(p * 100)}% of alerts real</title></circle><circle cx="${X(r)}" cy="${y}" r="5" fill="var(--sig)"><title>${k}: ${Math.round(r * 100)}% found</title></circle>`; });
  g += `<text x="${X(0)}" y="${rows.length * 29 + 20}" text-anchor="middle">0%</text><text x="${X(1)}" y="${rows.length * 29 + 20}" text-anchor="middle">100%</text>`;
  document.getElementById('hear').innerHTML = g; return true;
}
const J = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
J('/api/home').then(h => { if (!h) return; const c = h.counts || {}; document.getElementById('l-runs').textContent = h.runs ?? '–'; document.getElementById('l-models').textContent = c.model ?? '–'; document.getElementById('l-data').textContent = c.dataset ?? '–'; });
J('/api/summary').then(async d => {
  if (!d) return; const models = (d.items || []).filter(i => i.type === 'model');
  const det = models.filter(m => m.card?.eval?.map50 != null).sort((a, b) => Date.parse(b.updated || 0) - Date.parse(a.updated || 0))[0];
  if (det?.card?.eval?.run_id) { const ev = await J('/api/evals?run=' + encodeURIComponent(det.card.eval.run_id) + '&full=1'); const E = ((ev?.evals || []).filter(x => !x.eval?.superseded_by).at(-1) || {}).eval || {};
    if (fan(E.by_range)) document.getElementById('see-f').textContent = 'Simulated test images · deeper orange is more found'; }
  const runs = (await J('/api/runs'))?.runs || [], aud = runs.filter(x => x.summary?.audio?.per_class).sort((a, b) => Date.parse(b.started) - Date.parse(a.started))[0];
  if (aud && hear(aud.summary.audio.per_class)) { const p = aud.summary.audio.pooled; if (p?.recall != null) document.getElementById('hear-t').textContent = `Finds ${Math.round(p.recall * 100)}% of sound events in test audio, without crying wolf.`; }
});
})();

// ---- B: the chapter word in the margin follows the section in view
(() => {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const w = document.querySelector('#chw span'), dots = document.querySelector('.chdots'), secs = [...document.querySelectorAll('[data-ch]')];
  if (!w || !secs.length) return;
  dots.innerHTML = secs.map(() => '<i></i>').join('');
  let cur = null;
  const show = (s) => { const name = s.dataset.ch.toUpperCase(); if (name === cur) return; cur = name;
    secs.forEach((x, i) => dots.children[i].classList.toggle('on', x === s));
    w.classList.add('out'); setTimeout(() => { w.textContent = name; w.classList.remove('out'); }, reduce ? 0 : 260); };
  const pick = () => { const mid = innerHeight * .45; let best = secs[0]; for (const s of secs) if (s.getBoundingClientRect().top < mid) best = s; show(best); };
  addEventListener('scroll', pick, { passive: true }); pick();
})();

// ---- C: tonight as a console, from the live run
(() => {
  const sun = window.FSP_SUN || null, now = Date.now(), DAY = 864e5;
  const clk = t => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' });
  const nameOf = { render: 'render', train: 'eyes', eval: 'exam', export: 'export', audio: 'ears', patrol: 'patrol' };
  const arc = (run) => {
    const s = document.getElementById('tn-arc'); if (!s) return;
    // tonight: from the last sunset to the next sunrise (FSP_SUN gives today's; shift by a day where needed)
    let set = sun ? sun.set : now - 6 * 36e5, rise = sun ? sun.rise + DAY : now + 8 * 36e5;
    if (sun && now < sun.rise) { set = sun.set - DAY; rise = sun.rise; }
    const L = 40, R = 520, B = 210, Hh = 160, X = t => L + (R - L) * Math.max(0, Math.min(1, (t - set) / (rise - set))), Y = t => { const u = (t - set) / (rise - set); return B - Hh * Math.sin(Math.PI * Math.max(0, Math.min(1, u))); };
    let g = `<line x1="${L - 20}" x2="${R + 20}" y1="${B}" y2="${B}" stroke="var(--fence)" stroke-opacity=".35"/>`;
    let d = ''; for (let k = 0; k <= 60; k++) { const t = set + (rise - set) * k / 60; d += `${k ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(t).toFixed(1)}`; }
    g += `<path class="d" d="${d}" fill="none" stroke="var(--fence)" stroke-opacity=".5" stroke-dasharray="2 5" stroke-linecap="round"/>`;
    g += `<circle cx="${L}" cy="${B}" r="5" fill="var(--fence)"/><circle cx="${R}" cy="${B}" r="5" fill="var(--fence)"/><text x="${L}" y="${B + 26}" text-anchor="middle">sunset ${clk(set)}</text><text x="${R}" y="${B + 26}" text-anchor="middle">sunrise ${clk(rise)}</text>`;
    if (run?.t0 && run.t0 > set - DAY / 2) g += `<line x1="${X(run.t0)}" x2="${X(run.t0)}" y1="${Y(run.t0)}" y2="${B}" stroke="var(--fence)" stroke-opacity=".4"/><text x="${X(run.t0)}" y="${B - 8}" text-anchor="middle" style="font-size:11px">start ${clk(run.t0)}</text>`;
    if (run?.eta) g += `<circle cx="${X(run.eta)}" cy="${Y(run.eta)}" r="6" fill="var(--bg)" stroke="var(--fence)" stroke-width="1.5"/><text x="${X(run.eta)}" y="${Y(run.eta) - 14}" text-anchor="middle">done ~${clk(run.eta)}</text>`;
    if (now > set && now < rise) g += `<circle cx="${X(now)}" cy="${Y(now)}" r="9" fill="var(--sig)"/><circle cx="${X(now)}" cy="${Y(now)}" r="16" fill="none" stroke="var(--sig)" stroke-opacity=".4"/><text x="${X(now)}" y="${Y(now) - 24}" text-anchor="middle" class="t" style="font-size:14px">now ${clk(now)}</text>`;
    else g += `<text x="${(L + R) / 2}" y="${B - Hh / 2}" text-anchor="middle">daytime in Lisbon: the next night starts at ${clk(sun ? sun.set : set)}</text>`;
    s.innerHTML = g;
  };
  const curve = (cur, prev, total) => {
    const s = document.getElementById('tn-curve'); if (!s) return; const all = cur.concat(prev); if (!all.length) { s.innerHTML = ''; return; }
    const W = 1160, Hh = 260, m = { l: 48, r: 60, t: 34, b: 30 }, n = Math.max(total || 0, ...all.map(p => p[0] + 1), 2);
    let lo = Math.min(...all.map(p => p[1])), hi = Math.max(...all.map(p => p[1])); const pad = Math.max(.01, (hi - lo) * .25); lo -= pad; hi += pad;
    const X = e => m.l + (W - m.l - m.r) * e / (n - 1), Y = v => Hh - m.b - (Hh - m.t - m.b) * (v - lo) / (hi - lo);
    let g = `<defs><pattern id="hp" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="var(--hatch)" stroke-width="1"/></pattern></defs>`;
    for (const v of [lo + (hi - lo) * .2, (lo + hi) / 2, hi - (hi - lo) * .2]) g += `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--fence)" stroke-opacity=".08"/><text x="${m.l - 10}" y="${Y(v) + 4}" text-anchor="end">${v.toFixed(2)}</text>`;
    if (prev.length > 1) { const top = prev.map(p => `${X(p[0])} ${Y(p[1]) - 4}`), bot = prev.slice().reverse().map(p => `${X(p[0])} ${Y(p[1]) + 4}`); g += `<path d="M${top.join('L')}L${bot.join('L')}Z" fill="url(#hp)" opacity=".9"/>`; }
    if (cur.length) { g += `<path class="d" d="M${cur.map(p => `${X(p[0]).toFixed(1)} ${Y(p[1]).toFixed(1)}`).join('L')}" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
      cur.forEach((p, i) => { const last = i === cur.length - 1; g += `<circle cx="${X(p[0])}" cy="${Y(p[1])}" r="${last ? 6 : 3.5}" fill="${last ? 'var(--sig)' : 'var(--ink)'}"/><text x="${X(p[0])}" y="${Y(p[1]) - 12}" text-anchor="middle" style="font-size:11.5px;fill:var(--${last ? 'ink' : 'mut'})">${p[1].toFixed(3)}</text>`; }); }
    g += `<text x="${m.l}" y="${Hh - 6}">epoch 1</text><text x="${W - m.r}" y="${Hh - 6}" text-anchor="end">${n}</text>`;
    s.innerHTML = g;
  };
  const ser = (r, ...k) => { const s = r?.series || {}; for (const x of k) if ((s[x] || []).length) return s[x]; return []; };
  const J = u => fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
  arc(null);
  J('/api/summary').then(async d => {
    const pipes = (d?.runs || []).filter(r => r.kind === 'pipeline'); const cur = pipes.find(r => r.status === 'running') || pipes[0]; if (!cur) return;
    const r = (await J('/api/runs/' + cur.id))?.run; if (!r) return; const st = r.summary?.stages || {}, L = r.summary?.links || {};
    // The API derives live_status from the run's stored status plus the age of the last heartbeat: a run still
    // marked 'running' with no heartbeat for >300 s is stalled (v6: patrol finished, the hub still said 'running').
    // Fall back to the same 300 s rule on heartbeat_age_s / start time when live_status is absent.
    const ageTxt = s => s == null ? '' : s < 3600 ? Math.max(1, Math.round(s / 60)) + ' min' : (s / 3600).toFixed(1) + ' h';
    const stalled = r.live_status === 'stalled' || (r.status === 'running' && ((r.heartbeat_age_s != null && r.heartbeat_age_s > 300) || (r.heartbeat_age_s == null && r.last_heartbeat_at == null && Date.parse(r.started) && Date.now() - Date.parse(r.started) > 300e3)));
    const live = r.status === 'running' && !stalled, running = Object.keys(nameOf).find(k => st[k]?.status === 'running');
    let stages = Object.entries(nameOf).map(([k, nm]) => `<span class="${st[k]?.status || ''}"><i></i>${nm}</span>`).join('');
    if (stalled) stages = stages.replace('class="running"', 'class="stalled"');   // the stage it died in is not still running
    document.getElementById('tn-st').innerHTML = stages;
    const det = L.detector_run ? (await J('/api/runs/' + L.detector_run))?.run : null, v = ser(det, 'val/map50', 'val/ema_mAP_50'), eps = det?.config?.epochs;
    const prev = pipes.filter(p => p.id !== cur.id && Date.parse(p.started) < Date.parse(cur.started)).sort((a, b) => Date.parse(b.started) - Date.parse(a.started));
    let pv = []; for (const p of prev.slice(0, 4)) { const pr = (await J('/api/runs/' + p.id))?.run; const pd = pr?.summary?.links?.detector_run ? (await J('/api/runs/' + pr.summary.links.detector_run))?.run : null; pv = ser(pd, 'val/map50', 'val/ema_mAP_50'); if (pv.length > 2) break; }
    const N = document.getElementById('tn-n'), U = document.getElementById('tn-u'), Hd = document.getElementById('tn-h');
    if (stalled) { N.firstChild.textContent = '✕'; N.classList.add('stalled'); U.textContent = 'stalled'; Hd.textContent = `Stalled — no heartbeat for ${ageTxt(r.heartbeat_age_s) || 'over 5 min'}. The numbers below are the last thing it reported; check the DGX before starting another run.`; }
    else if (!live) { N.firstChild.textContent = '✓'; U.textContent = r.status === 'done' ? 'finished' : 'stopped'; Hd.textContent = r.name; }
    else if (running === 'train') { N.firstChild.textContent = String(v.length || 1); U.textContent = `of up to ${eps || '?'} epochs`; Hd.textContent = `Training the eyes. Best so far ${v.length ? Math.max(...v.map(p => p[1])).toFixed(3) : '–'}; it stops once it stops improving.`; }
    else { N.firstChild.textContent = nameOf[running] ? nameOf[running] : '·'; U.textContent = ''; Hd.textContent = running ? `Now: ${nameOf[running] || running}.` : 'Between stages.'; }
    document.getElementById('tn-k').textContent = `${r.name}, started ${new Date(Date.parse(r.started)).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' })}`;
    arc({ t0: Date.parse(r.started) });
    curve(v, pv, eps);
  });
})();
