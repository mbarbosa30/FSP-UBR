'use strict';
// huggingJorge, the run as a journey: the night replay (the patrol site at night, rover trails drawing themselves over the shift
// while every fence point glows from fresh to stale), the frame waffle, the frame-time budget ring. Data comes from the same
// summaries as the rest of the page; nothing new is posted. Loaded after illus.js, before story.js.

// ---- the night replay
const NR_COL = ['#ff6a2b', '#9fd8b8', '#eceee9', '#f2b04d', '#ff8a7a', '#949c97'];
function nightReplay(tel, { size = 560 } = {}) {
  const m = tel?.map, tr = tel?.tracks ? Object.entries(tel.tracks).filter(([, t]) => t.length > 3) : [];
  if (!m?.grid || !tr.length) return '';
  const G = m.grid, k = size / G, P = ([x, y]) => [+((x + .5) * k).toFixed(1), +((y + .5) * k).toFixed(1)];
  let g = `<rect width="${size}" height="${size}" rx="14" class="nr-bg"/>`;
  for (let i = 4; i < G; i += 4) g += `<path d="M${i * k} 0V${size}M0 ${i * k}H${size}" class="nr-grid"/>`;
  (m.obst || []).forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '#' && x > 1 && y > 1 && x < G - 2 && y < G - 2) g += `<rect x="${(x * k).toFixed(1)}" y="${(y * k).toFixed(1)}" width="${(k + .4).toFixed(1)}" height="${(k + .4).toFixed(1)}" class="nr-ob"/>`; });
  g += `<rect x="${1.5 * k}" y="${1.5 * k}" width="${(G - 3) * k}" height="${(G - 3) * k}" rx="6" class="nr-fence"/>`;
  (m.segs || []).forEach((s, i) => { const [x, y] = P(s); g += `<circle cx="${x}" cy="${y}" r="${Math.max(3.5, k * .62).toFixed(1)}" class="nr-seg" data-i="${i}"/>`; });
  (m.keys || []).forEach(s => { const [x, y] = P(s); g += `<path d="M${x} ${y - 7}l7 7l-7 7l-7-7z" class="nr-key"/>`; });
  (m.docks || []).forEach(s => { const [x, y] = P(s); g += `<rect x="${x - 6}" y="${y - 6}" width="12" height="12" rx="3" class="nr-dock"/>`; });
  tr.forEach(([r], i) => { g += `<polyline class="nr-trail" data-r="${esc(r)}" style="stroke:${NR_COL[i % NR_COL.length]}"/><circle r="8" class="nr-rov" data-r="${esc(r)}" style="fill:${NR_COL[i % NR_COL.length]}"/>`; });
  const data = { tracks: Object.fromEntries(tr.map(([r, t]) => [r, t.map(P)])), stale: (tel.stale_min || []).map(s => s[1]), hours: tel.stale_min?.at(-1)?.[0] || 6 };
  const legend = tr.map(([r], i) => `<span><i style="background:${NR_COL[i % NR_COL.length]}"></i>rover ${esc(r)}</span>`).join('');
  return `<div class="nr" data-hours="${data.hours}"><svg viewBox="0 0 ${size} ${size}" role="img" aria-label="Replay of one simulated night: rover trails and how long each fence point has gone unwatched">${g}</svg>
    <script type="application/json" class="nr-data">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>
    <div class="nr-ctl"><button type="button" class="nr-play" aria-label="Play the night">▶</button><input type="range" min="0" max="1000" value="1000" aria-label="Time in the shift"><output class="nr-t">end of shift</output></div>
    <div class="nr-leg"><span class="nr-scale"><i></i>fence point watched just now, then unwatched for 15 min</span>${legend}<span><i class="kd"></i>key spot</span><span><i class="dk"></i>dock</span></div>
    <p class="nr-note">Finished v21, SIM: the site was deaf by design. Only three robots had ears. The scheduler reached 3 of 185 events a camera could see.</p></div>`;
}
const NR = new WeakMap();
function nrDraw(el, f) {
  const st = NR.get(el); if (!st) return; const { d } = st;
  for (const [r, pts] of Object.entries(d.tracks)) {
    const n = Math.max(1, Math.round(f * (pts.length - 1))), a = Math.max(0, n - 26), seg = pts.slice(a, n + 1);
    const pl = el.querySelector(`.nr-trail[data-r="${CSS.escape(r)}"]`), c = el.querySelector(`.nr-rov[data-r="${CSS.escape(r)}"]`);
    if (pl) pl.setAttribute('points', seg.map(p => p.join(',')).join(' '));
    if (c) { c.setAttribute('cx', pts[n][0]); c.setAttribute('cy', pts[n][1]); }
  }
  if (d.stale.length) { const s = d.stale[Math.min(d.stale.length - 1, Math.round(f * (d.stale.length - 1)))];
    el.querySelectorAll('.nr-seg').forEach(c => { const v = Math.min(1, (s[+c.dataset.i] ?? 0) / 15); c.style.fill = nrHeat(v); }); }
  const h = f * d.hours, t = el.querySelector('.nr-t'); if (t) t.textContent = f >= .999 ? 'end of shift' : `${Math.floor(h)} h ${String(Math.round((h % 1) * 60)).padStart(2, '0')} into the shift`;
  const rg = el.querySelector('input[type=range]'); if (rg && document.activeElement !== rg) rg.value = Math.round(f * 1000);
}
function nrHeat(v) {   // fresh teal -> amber -> red, readable on the night background
  const a = [[94, 234, 212], [251, 191, 36], [248, 113, 113]], i = v < .5 ? 0 : 1, t = v < .5 ? v / .5 : (v - .5) / .5, c = a[i].map((x, j) => Math.round(x + (a[i + 1][j] - x) * t));
  return `rgb(${c.join(',')})`;
}
function nrPlay(el, from = 0) {
  const st = NR.get(el); if (!st) return; cancelAnimationFrame(st.raf); const D = 16000, t0 = performance.now() - from * D; st.playing = true; el.classList.add('playing'); el.querySelector('.nr-play').textContent = '❚❚';
  const step = t => { const f = Math.min(1, (t - t0) / D); nrDraw(el, f); if (f < 1 && st.playing) st.raf = requestAnimationFrame(step); else { st.playing = false; el.classList.remove('playing'); el.querySelector('.nr-play').textContent = '▶'; } };
  st.raf = requestAnimationFrame(step);
}
function nrInit(el) {
  if (NR.has(el)) return; let d; try { d = JSON.parse(el.querySelector('.nr-data').textContent); } catch { return; }
  NR.set(el, { d, raf: 0, playing: false }); nrDraw(el, 1);
  el.querySelector('.nr-play').addEventListener('click', () => { const st = NR.get(el); if (st.playing) { st.playing = false; el.classList.remove('playing'); el.querySelector('.nr-play').textContent = '▶'; } else nrPlay(el, +el.querySelector('input[type=range]').value >= 999 ? 0 : +el.querySelector('input[type=range]').value / 1000); });
  el.querySelector('input[type=range]').addEventListener('input', e => { const st = NR.get(el); st.playing = false; el.classList.remove('playing'); nrDraw(el, +e.target.value / 1000); });
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); nrPlay(el, 0); } }, { threshold: .45 }); io.observe(el);
  }
}
new MutationObserver(() => document.querySelectorAll('.nr').forEach(nrInit)).observe(document.documentElement, { childList: true, subtree: true });

// ---- the frames of the world: one square per block of frames, coloured by what they are for
function frameWaffle(im) {
  if (!im) return ''; const parts = [['learn from', im.train || 0, '#ff6a2b'], ['check progress on', im.valid ?? im.val ?? 0, '#9fd8b8'], ['final exam, locked away', im.test || 0, '#f2b04d']].filter(p => p[1]);
  const N = parts.reduce((a, p) => a + p[1], 0); if (!N) return ''; const per = Math.max(1, Math.ceil(N / 300)), cols = 30;
  let cells = []; parts.forEach(([n, v, c]) => { for (let i = 0; i < Math.ceil(v / per); i++) cells.push([n, c]); });
  const s = 14, gap = 3, rows = Math.ceil(cells.length / cols), W = cols * (s + gap), H = rows * (s + gap);
  const g = cells.map(([n, c], i) => `<rect x="${(i % cols) * (s + gap)}" y="${Math.floor(i / cols) * (s + gap)}" width="${s}" height="${s}" rx="3.5" fill="${c}"${i === 0 || cells[i - 1][0] !== n ? ` data-tip="${esc(n)}"` : ''}/>`).join('');
  return `<div class="waffle"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Frames per split, one square per ${per} frames">${g}</svg>
    <div class="wf-leg">${parts.map(([n, v, c]) => `<div><b>${fmtN(v)}</b><span><i style="background:${c}"></i>${esc(n)}</span></div>`).join('')}<p class="dim">one square = ${per} frame${per > 1 ? 's' : ''}</p></div></div>`;
}

// ---- the frame budget: how much of a 30 fps frame the detector uses
function budgetRing(edge) {
  const rows = []; for (const [res, row] of Object.entries(edge?.by_input || {})) for (const [k, v] of Object.entries(row)) if (v?.p95_ms != null) rows.push({ k, res, p95: v.p95_ms, p50: v.p50_ms });
  if (!rows.length) return ''; rows.sort((a, b) => a.p95 - b.p95); const best = rows[0], B = 1000 / 30, R0 = 92, S = 240, c = S / 2, NM = { pytorch: 'PyTorch', onnx: 'ONNX', trt_fp16: 'TensorRT FP16' };
  const arc = (r, f) => { const a = Math.min(.9999, Math.max(.006, f)) * 2 * Math.PI, x = c + r * Math.sin(a), y = c - r * Math.cos(a); return `M${c} ${c - r}A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${x.toFixed(1)} ${y.toFixed(1)}`; };
  const show = rows.slice(0, 3); let g = `<circle cx="${c}" cy="${c}" r="${R0}" class="br-track"/>`;
  show.forEach((r, i) => { const rr = R0 - i * 16; g += `<circle cx="${c}" cy="${c}" r="${rr}" class="br-track thin"/><path d="${arc(rr, r.p95 / B)}" class="br-arc a${i}" data-tip="${esc(NM[r.k] || r.k)} at ${esc(r.res)} px: p95 ${r.p95.toFixed(1)} ms of the ${B.toFixed(0)} ms a 30 fps frame allows"/>`; });
  g += `<text x="${c}" y="${c - 4}" text-anchor="middle" class="br-big">${best.p95 < 10 ? best.p95.toFixed(1) : Math.round(best.p95)}<tspan class="br-u"> ms</tspan></text><text x="${c}" y="${c + 20}" text-anchor="middle" class="br-sub">of 33 ms per frame</text>`;
  return `<div class="budget"><svg viewBox="0 0 ${S} ${S}" role="img" aria-label="Frame time against a 30 fps budget">${g}</svg><div class="br-leg">${show.map((r, i) => `<div><i class="a${i}"></i><b>${r.p95.toFixed(1)} ms</b><span>${esc(NM[r.k] || r.k)}, ${esc(r.res)} px</span></div>`).join('')}<p class="dim">p95 on the DGX GPU, not the robot. A full ring would use the whole frame.</p></div></div>`;
}
