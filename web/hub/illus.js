'use strict';
// huggingJorge story: original line illustrations per chapter, the patrol mini-map, glossary tooltips and the first-view animations.
// Illustrations are generic drawings (no real robot, site or photo). Motion is SMIL or CSS and is left out entirely when the viewer
// asks for reduced motion. Loaded after viz.js and before story.js.

const ILL_S = 'fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"';
const illSvg = (k, inner, label) => `<svg class="ill ill-${k}" viewBox="6 4 150 116" role="img" aria-label="${esc(label)}"><g ${ILL_S}>${inner}</g></svg>`;
const ILL = {
  trust: () => illSvg('trust', `<path d="M80 14 L124 30 V62 C124 90 104 106 80 116 C56 106 36 90 36 62 V30 Z"/><path d="M80 26 L112 38 V62 C112 82 98 95 80 103 C62 95 48 82 48 62 V38 Z" class="ill-soft"/>
    <path d="M62 64 L75 77 L100 50" class="ill-acc" stroke-width="3"/><circle cx="132" cy="22" r="3" class="ill-acc ill-twinkle"/><path d="M18 96 h18 M14 104 h14" class="ill-soft"/>`, 'Illustration: a shield with a check mark'),
  world: () => illSvg('world', `<path d="M18 92 L80 62 L142 92 L80 118 Z" class="ill-ground"/><path d="M38 90 L38 76 L54 68 L54 82 Z M54 68 L66 74 L66 88 L54 82"/><path d="M98 80 L98 64 L116 56 L128 62 L128 78 L110 86 Z M98 64 L110 70 L128 62 M110 70 L110 86"/>
    <path d="M30 96 L80 72 L130 96" stroke-dasharray="2 4" class="ill-acc"/><g class="ill-acc"><rect x="70" y="92" width="14" height="8" rx="2"/><circle cx="73" cy="102" r="2"/><circle cx="81" cy="102" r="2"/></g>
    <g class="ill-frames"><rect x="14" y="14" width="30" height="22" rx="2"/><rect x="20" y="20" width="30" height="22" rx="2" class="ill-soft"/><rect x="26" y="26" width="30" height="22" rx="2"/><path d="M30 42 L38 34 L44 40 L48 36 L54 44"/></g>
    <path d="M118 18 v14 M111 25 h14" class="ill-twinkle ill-acc"/>`, 'Illustration: a simulated site drawn as stacked camera frames'),
  see: () => illSvg('see', `<rect x="12" y="50" width="22" height="16" rx="3"/><circle cx="23" cy="58" r="4"/><path d="M34 52 L120 22 M34 64 L120 96" class="ill-soft"/>
    <path class="ill-scan ill-acc" d="M34 58 L120 40 L120 76 Z" fill="currentColor" fill-opacity=".08" stroke="none"/>
    <rect x="88" y="44" width="26" height="34" rx="2" class="ill-acc ill-box"/><circle cx="101" cy="52" r="4"/><path d="M101 56 v12 M95 62 h12 M101 68 l-5 8 M101 68 l5 8"/>
    <text x="88" y="40" font-size="8" stroke="none" fill="currentColor" class="ill-acc ill-lbl">person 0.9</text><path d="M128 100 h20 M128 100 l6 -8 l6 4 l8 -12" class="ill-acc"/>`, 'Illustration: a camera view with a box drawn around a person'),
  weather: () => illSvg('weather', `<rect x="30" y="42" width="100" height="66" rx="4"/><path d="M40 98 L64 74 L80 88 L96 70 L120 98"/><path d="M52 30 a12 12 0 0 1 22 -6 a10 10 0 0 1 18 6 a8 8 0 0 1 -2 16 h-36 a8 8 0 0 1 -2 -16 z" class="ill-acc"/>
    <g class="ill-rain ill-acc">${[44, 58, 72, 86, 100, 114].map((x, i) => `<path d="M${x} ${52 + (i % 2) * 8} l-4 10" style="animation-delay:${(i * 0.17).toFixed(2)}s"/>`).join('')}</g>
    <path d="M34 60 h92 M34 70 h92" class="ill-fog ill-soft" stroke-width="5" stroke-opacity=".25"/><circle cx="130" cy="44" r="8" class="ill-soft"/><path d="M130 30 v-6 M144 44 h6 M140 34 l4 -4" class="ill-soft"/>`, 'Illustration: a camera frame with cloud, rain and fog over it'),
  speed: () => illSvg('speed', `<path d="M24 90 a56 56 0 0 1 112 0"/><path d="M34 90 a46 46 0 0 1 92 0" class="ill-soft" stroke-dasharray="2 5"/><path d="M118 62 a46 46 0 0 1 8 28" class="ill-acc" stroke-width="3"/>
    <g class="ill-needle"><path d="M80 90 L112 58" class="ill-acc" stroke-width="2.4"/></g><circle cx="80" cy="90" r="5"/>
    <rect x="56" y="98" width="48" height="16" rx="3"/><path d="M62 98 v-4 M70 98 v-4 M78 98 v-4 M86 98 v-4 M94 98 v-4 M62 114 v4 M70 114 v4 M78 114 v4 M86 114 v4 M94 114 v4"/><text x="80" y="109" font-size="7" text-anchor="middle" stroke="none" fill="currentColor">ms</text>`, 'Illustration: a speed gauge above a chip'),
  hear: () => illSvg('hear', `<circle cx="64" cy="64" r="18"/>${[0, 90, 180, 270].map(a => { const r = a * Math.PI / 180; return `<circle cx="${(64 + 12 * Math.cos(r)).toFixed(1)}" cy="${(64 + 12 * Math.sin(r)).toFixed(1)}" r="2.6" fill="currentColor"/>`; }).join('')}
    <g class="ill-rings ill-acc">${[0, 1, 2].map(i => `<circle cx="132" cy="28" r="8" style="animation-delay:${i * 0.8}s"/>`).join('')}</g><path d="M128 24 l4 -6 l4 6 l-4 8 z" class="ill-acc" fill="currentColor" fill-opacity=".15"/>
    <path d="M64 64 L118 38" class="ill-acc ill-doa" stroke-width="2.2" marker-end="url(#illArrow)"/><defs><marker id="illArrow" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L8 4 L0 8 Z" fill="currentColor" stroke="none"/></marker></defs>
    <path d="M30 104 h20 l-4 -10 h-12 z M100 70 v40 M108 70 v40" class="ill-soft"/><path d="M78 100 a20 20 0 0 1 0 -28" class="ill-soft" stroke-dasharray="2 4"/>`, 'Illustration: a four-microphone array hearing a sound and pointing to it'),
  patrol: () => illSvg('patrol', `<rect x="18" y="16" width="124" height="88" rx="14" stroke-dasharray="4 3"/><rect x="58" y="44" width="30" height="24" rx="2" class="ill-soft"/><path d="M106 70 l6 -6 l6 6 l-6 6 z" class="ill-acc"/>
    ${[['M18 40 v-10 a14 14 0 0 1 14 -14 h96 a14 14 0 0 1 14 14 v60 a14 14 0 0 1 -14 14 h-96 a14 14 0 0 1 -14 -14 z', 0], ['M142 80 v10 a14 14 0 0 1 -14 14 h-96 a14 14 0 0 1 -14 -14 v-60 a14 14 0 0 1 14 -14 h96 a14 14 0 0 1 14 14 z', 4]].map(([d, b]) => `<g class="ill-acc"${NOANIM() ? ` transform="${b ? 'translate(142 70) rotate(90)' : 'translate(60 16)'}"` : ''}><path d="M0 0 L22 -9 L22 9 Z" fill="currentColor" fill-opacity=".14" stroke="none"/><rect x="-5" y="-4" width="10" height="8" rx="2" fill="var(--p1)"/>${NOANIM() ? '' : `<animateMotion dur="9s" begin="-${b}s" repeatCount="indefinite" rotate="auto" path="${d}"/>`}</g>`).join('')}`, 'Illustration: two rovers driving around a fence loop with their camera cones'),
  proof: () => illSvg('proof', `<rect x="40" y="14" width="80" height="96" rx="6"/><rect x="62" y="8" width="36" height="12" rx="3"/>${[36, 56, 76].map((y, i) => `<path d="M52 ${y} l5 5 l9 -10" class="ill-acc ill-tick" style="animation-delay:${i * 0.4}s"/><path d="M74 ${y} h34" class="ill-soft"/>`).join('')}<path d="M52 96 h10 M74 96 h34" class="ill-soft" stroke-dasharray="2 4"/><circle cx="124" cy="92" r="12" class="ill-acc"/><path d="M118 92 l4 4 l8 -8" class="ill-acc"/>`, 'Illustration: a checklist with a seal')
};

// ---- patrol mini-map: rovers on the fence loop with sensor cones. With posted telemetry it replays site 1's rover tracks (SIM);
// without it, an illustrative loop that says so. Rings mark moments a microphone bearing was logged.
function miniMap(tel, { w = 360, h = 250 } = {}) {
  const m = tel?.map, tr = tel?.tracks && Object.values(tel.tracks).filter(t => t.length > 3), anim = !NOANIM(), D = 28;
  let g = '', cap;
  if (m?.grid && tr?.length) {
    const G = m.grid, k = Math.min(w, h) / G, ox = (w - G * k) / 2, oy = (h - G * k) / 2, P = ([x, y]) => [(ox + (x + .5) * k).toFixed(1), (oy + (y + .5) * k).toFixed(1)];
    (m.obst || []).forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] === '#' && x > 1 && y > 1 && x < G - 2 && y < G - 2) g += `<rect x="${(ox + x * k).toFixed(1)}" y="${(oy + y * k).toFixed(1)}" width="${(k + .3).toFixed(1)}" height="${(k + .3).toFixed(1)}" class="mm-ob"/>`; });
    (m.segs || []).forEach(s => { const [x, y] = P(s); g += `<circle cx="${x}" cy="${y}" r="${(k * .45).toFixed(1)}" class="mm-fe"/>`; });
    (m.keys || []).forEach(s => { const [x, y] = P(s); g += `<path d="M${x} ${y - 5}l5 5l-5 5l-5 -5z" class="mm-key"/>`; });
    (m.docks || []).forEach(s => { const [x, y] = P(s); g += `<rect x="${x - 4}" y="${y - 4}" width="8" height="8" rx="1.5" class="mm-dock"/>`; });
    const doaT = (tel.doa || []).map(d => d[0]), hz = Math.max(1e-6, ...(tel.stale_min || []).map(s => s[0]), ...doaT, 8);
    tr.slice(0, 6).forEach((t, i) => { const d = t.map((p, j) => (j ? 'L' : 'M') + P(p).join(' ')).join(''), col = VC[i % VC.length], end = P(t.at(-1));
      g += `<path d="${d}" class="mm-tr" style="stroke:${col}"/>`;
      const rings = i === 0 && anim ? doaT.slice(0, 24).map(t0 => `<circle r="0" class="mm-ring"><animate attributeName="r" values="0;16;16" keyTimes="0;.06;1" dur="${D}s" begin="${(t0 / hz * D).toFixed(2)}s" repeatCount="indefinite"/><animate attributeName="opacity" values=".9;0;0" keyTimes="0;.06;1" dur="${D}s" begin="${(t0 / hz * D).toFixed(2)}s" repeatCount="indefinite"/></circle>`).join('') : '';
      g += `<g style="color:${col}"${anim ? '' : ` transform="translate(${end[0]} ${end[1]})"`}><path d="M0 0 L20 -8 L20 8 Z" class="mm-cone"/><circle r="4.2" class="mm-rov"/>${rings}${anim ? `<animateMotion dur="${D}s" repeatCount="indefinite" rotate="auto" path="${d}"/>` : ''}</g>`; });
    cap = `Replay of the rover tracks on simulated site 1 from the patrol telemetry ${tagFor('SIM')}. Rings: a microphone bearing was logged.`;
  } else {
    const d = `M40 40 H${w - 40} Q${w - 20} 40 ${w - 20} 60 V${h - 60} Q${w - 20} ${h - 40} ${w - 40} ${h - 40} H40 Q20 ${h - 40} 20 ${h - 60} V60 Q20 40 40 40 Z`;
    g += `<path d="${d}" class="mm-loop"/><rect x="${w * .38}" y="${h * .36}" width="${w * .22}" height="${h * .22}" rx="3" class="mm-ob"/><rect x="${w * .7}" y="${h * .55}" width="${w * .1}" height="${h * .14}" rx="3" class="mm-ob"/>`;
    [[w * .3, 40], [w - 20, h * .5], [w * .55, h - 40]].forEach(([x, y]) => { g += `<path d="M${x} ${y - 6}l6 6l-6 6l-6 -6z" class="mm-key"/>`; });
    g += `<rect x="16" y="${h / 2 - 5}" width="10" height="10" rx="2" class="mm-dock"/>`;
    const sounds = [[w * .62, h * .32, 0], [w * .25, h * .7, 2.4], [w * .82, h * .82, 4.6]];
    if (anim) sounds.forEach(([x, y, b]) => { g += `<circle cx="${x}" cy="${y}" r="3" class="mm-src"/>${[0, .5].map(o => `<circle cx="${x}" cy="${y}" r="0" class="mm-ring"><animate attributeName="r" values="0;26" dur="2.2s" begin="${b + o}s;${b + o + 7}s" fill="freeze"/><animate attributeName="opacity" values=".8;0" dur="2.2s" begin="${b + o}s;${b + o + 7}s" fill="freeze"/></circle>`).join('')}`; });
    [0, 1, 2].forEach(i => { g += `<g style="color:${VC[i]}"${anim ? '' : ` transform="translate(${[40, w - 20, 120][i]} ${[40, 120, h - 40][i]})"`}><path d="M0 0 L22 -9 L22 9 Z" class="mm-cone"/><circle r="4.6" class="mm-rov"/>${anim ? `<animateMotion dur="18s" begin="-${i * 6}s" repeatCount="indefinite" rotate="auto" path="${d}"/>` : ''}</g>`; });
    cap = 'Illustration, not data: three rovers share a fence loop, camera cones forward, sound rings where a microphone hears something. The real replay appears when the patrol stage posts its telemetry.';
  }
  return `<figure class="mm-f"><svg class="mm" viewBox="0 0 ${w} ${h}" role="img" aria-label="Patrol mini-map">${g}</svg><figcaption>${cap}</figcaption></figure>`;
}

// ---- glossary: plain-words tooltips on hover and keyboard focus
const GL = {
  'Pareto front': 'The strategies no other strategy beats on every measure at once (here: more intruders found, fewer attack windows, less energy). Moving along it trades one for another.',
  'exploitability': 'How often an attacker who watched the patrol first gets a free window at the spot it picked.',
  'mAP50': 'Mean average precision at 50% overlap: how well boxes match the right objects, averaged over classes. 1.0 is perfect.',
  'recall': 'The share of real objects or events that were found.',
  'DoA': 'Direction of arrival: the bearing a sound comes from, worked out from tiny time differences between the microphones.',
  'Wilson interval': 'A 95% range for a share, honest when the number of tries is small.',
  'Clopper-Pearson': 'An exact, conservative 95% range for a share.',
  'operating point': 'The threshold the system runs at, chosen so false alarms stay inside a budget.',
  'p95': 'The time that 95% of frames finish within. Slow outliers count.',
  'F1': 'One score that balances finding events (recall) and not crying wolf (precision). 1.0 is perfect.',
  'epoch': 'One full pass over the training images.',
  'SIM': 'Measured in simulation, not on a real robot.',
  'ablation': 'Run the same thing twice with one part switched off, to see what that part adds.'
};
const glq = t => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');   // runs at load, before hub.js defines esc
const gl = (term, text = term) => GL[term] ? `<abbr class="gl" tabindex="0" data-tip="${glq(GL[term])}">${text}</abbr>` : text;
document.addEventListener('focusin', e => { const t = e.target.closest?.('abbr.gl'); const tp = document.getElementById('tip'); if (!t || !tp) return; tp.innerHTML = t.getAttribute('data-tip'); const r = t.getBoundingClientRect(); tp.style.left = Math.min(r.left, innerWidth - 300) + 'px'; tp.style.top = (r.bottom + 6) + 'px'; tp.style.opacity = 1; });
document.addEventListener('focusout', e => { if (e.target.closest?.('abbr.gl')) { const tp = document.getElementById('tip'); if (tp) tp.style.opacity = 0; } });

// ---- first view: headline numbers count up from zero, then the 20 s refresh glides them (story.js glide)
function storyIntro(app) {
  if (!app.querySelector('.story') || NOANIM()) return;
  app.querySelectorAll('.story [data-num]').forEach(el => { const to = +el.dataset.num, dec = +el.dataset.dec || 0, unit = el.dataset.unit || ''; el.dataset.num = 0; el.textContent = (0).toFixed(dec) + unit; setTimeout(() => glide(el, to, dec, unit), 120); });
}

// ---- v4: the same synthetic test frame scored by our detectors over time (real replay frames the eval already posts; nothing invented)
const FS = { items: null, t: 0, man: new Map(), smp: new Map() };
const fsBlob = k => { if (!FS.man.has(k)) FS.man.set(k, fetch('/api/blob/' + k).then(r => r.ok ? r.json() : null).catch(() => null)); return FS.man.get(k); };
async function filmData() {
  if (!FS.items || Date.now() - FS.t > 300e3) { try { FS.items = (await api('/items')).items.filter(i => i.type === 'model' && i.card?.replay); FS.t = Date.now(); } catch { FS.items = FS.items || []; } }
  const mans = (await Promise.all(FS.items.map(async m => { const man = await fsBlob(m.card.replay); return man?.frames?.length ? { m, man } : null; }))).filter(Boolean);
  const key = f => JSON.stringify([f.cond?.site, f.cond?.seed, f.cond?.tod, f.cond?.weather, (f.gt || []).map(g => g.slice(1, 5).map(x => Math.round(x * 100)))]);
  const by = new Map();
  for (const x of mans) for (const f of x.man.frames) { const k = key(f); if (!by.has(k)) by.set(k, []); const l = by.get(k); if (!l.some(y => y.x === x)) l.push({ x, f }); }
  let best = null, bs = -1;
  for (const l of by.values()) { if (l.length < 2) continue; const fd = l.map(y => y.f.gt.filter(g => g[6]).length); const s = l.length * 100 + (Math.max(...fd) - Math.min(...fd)) * 10 + Math.min(8, l[0].f.gt.length); if (s > bs) { bs = s; best = l; } }
  if (!best) return null;
  return best.sort((a, b) => Date.parse(a.x.man.made) - Date.parse(b.x.man.made)).slice(-4).map(({ x, f }) => ({ name: x.m.name || x.m.id, made: x.man.made, run: x.man.run_id, f }));
}
// per-epoch samples of one run, only when the detector run says it posts them (config.samples_key -> {frames:[{epoch,key,w,h,gt,pred}]}); refetched every minute
async function epochSamples(key) {
  if (!key) return null; const c = FS.smp.get(key); if (c && Date.now() - c.t < 60e3) return c.v;
  const v = await fetch('/api/blob/' + key).then(r => r.ok ? r.json() : null).catch(() => null);
  FS.smp.set(key, { v: v?.frames?.length ? v : null, t: Date.now() }); return FS.smp.get(key).v;
}
const fsDay = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Lisbon' }); };
function filmCrop(tiles) {   // one shared zoom on where the objects are (same crop on every tile): a box when they cluster, a horizon strip when they spread wide
  const bs = tiles.flatMap(x => [...(x.f.gt || []).map(g => g.slice(1, 5)), ...(x.f.pred || []).map(p => p.slice(1, 5))]); if (!bs.length) return null;
  const x0 = Math.min(...bs.map(b => b[0])), y0 = Math.min(...bs.map(b => b[1])), x1 = Math.max(...bs.map(b => b[2])), y1 = Math.max(...bs.map(b => b[3]));
  const pad = 0.07, fit = (a, b, min) => { const c = Math.min(1, Math.max(min, b - a + 2 * pad)); return [Math.max(0, Math.min(1 - c, (a + b) / 2 - c / 2)), c]; };
  let [x, cw] = fit(x0, x1, 0.4), [y, ch] = fit(y0, y1, 0.3);
  if (cw < 0.75) { const c = Math.max(cw, ch); [x, cw] = fit(x0, x1, c); [y, ch] = fit(y0, y1, c); }   // clustered: keep the frame's shape
  else { x = 0; cw = 1; }
  return ch > 0.85 && cw > 0.85 ? null : { x, y, cw, ch };
}
function filmTiles(tiles, { ghost = '' } = {}) {
  // Only zoom when the frame's real dimensions are known: the crop math scales the image
  // by w/h, so guessing 16:9 for a frame of another shape leaves an empty band below it
  // (the black void on the run page). Without w/h, show the frame unzoomed at its own shape.
  const hasWH = tiles[0].f.w && tiles[0].f.h, z = hasWH ? filmCrop(tiles) : null, ar = hasWH ? tiles[0].f.w / tiles[0].f.h : 16 / 9, strip = z && z.cw / z.ch * ar > 2.4;
  const zs = z ? ` style="position:absolute;width:${(100 / z.cw).toFixed(2)}%;left:${(-z.x / z.cw * 100).toFixed(2)}%;top:${(-z.y / z.ch * 100).toFixed(2)}%"` : '', boxAr = z ? ` style="aspect-ratio:${(z.cw / z.ch * ar).toFixed(3)}"` : '';
  const t = tiles.map((x, i) => { const g = x.f.gt.length, fd = x.f.gt.filter(y => y[6]).length, fa = x.f.false_alarms || 0;
    return `<figure class="fr" style="--i:${i}"><div class="thumb${z ? ' zoom' : ''}"${boxAr}><div class="zi"${zs}><img src="/api/blob/${esc(x.f.key)}" alt="Simulated camera frame, ${esc(x.cap)}: ${fd} of ${g} objects found, ${fa} false alarms" loading="lazy">${overlay(x.f)}</div></div><figcaption><b>${fd}<small> / ${g}</small></b><span>${esc(x.cap)}${fa ? ` · ${fa} false alarm${fa > 1 ? 's' : ''}` : ''}</span></figcaption></figure>`; }).join('');
  return `<div class="film${strip ? ' rows' : ''}${ghost ? ' has-ghost' : ''}">${t}${ghost ? `<figure class="fr ghost" style="--i:${tiles.length}"><div class="gbox"><span>${ghost}</span></div></figure>` : ''}</div><p class="flegend"><i class="k ok"></i>found <i class="k miss"></i>missed <i class="k fa"></i>false alarm</p>`;
}
function twinLive(btn) {   // swap the still for the live three.js twin, only on request (heavy, and never under reduced motion by default)
  const h = btn.closest('.hero4'); if (!h) return; const m = h.querySelector('.tw-media'); const on = !h.classList.contains('live');
  h.classList.toggle('live', on); btn.textContent = on ? 'Back to the story' : 'Explore the 3D twin';
  m.innerHTML = on ? '<iframe src="/sim/#airbase-1" title="Simulated airbase twin, interactive 3D" allow="fullscreen"></iframe>' : TWIN_STILL;
}
const TWIN_STILL = '<img src="twin-airbase.jpg" alt="Our simulated airbase twin at night: runway, apron, hangars and a tower, rendered by the FSP browser simulator. Not a real site." fetchpriority="high">';
