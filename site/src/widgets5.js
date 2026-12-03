(() => {
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
/* ---------- optical alignment: large light titles start their ink exactly on the column edge ---------- */
function optical() {
  const cv = document.createElement('canvas').getContext('2d');
  $$('.cap h1, .cap h2, .page h2, .wd h3, .pane h3, .lvd h3, .k').forEach(el => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode()) && !n.textContent.trim());
    if (!n) return; const st = getComputedStyle(n.parentElement), i = n.textContent.search(/\S/);
    let ch = n.textContent[i]; if (st.textTransform === 'uppercase') ch = ch.toUpperCase();
    cv.font = `${st.fontWeight} ${st.fontSize} ${st.fontFamily}`;
    const bear = -cv.measureText(ch).actualBoundingBoxLeft;   /* > 0 when the glyph's ink starts right of its origin */
    el.style.marginLeft = (-bear).toFixed(2) + 'px';
  });
}


/* ---------- header ink + the patrol loop ---------- */
const pages = $$('.page, .sim'), acts = $$('[data-act]').filter(e => e.tagName === 'SECTION');
const NAMES = ['Start', 'Watch', 'Patrol', 'Fuse', 'Understand', 'Learn', 'Protect', 'Why now', 'Market', 'Stack', 'Field notes', 'Contact'];
const loop = $('.loop'), dots = $$('.loop a'), nowB = $('.loop .now b'), nowS = $('.loop .now span');
function sectionAt(y) { return acts.find(s => { const r = s.getBoundingClientRect(); return r.top <= y && r.bottom > y; }); }
function lightAt(y) { const pg = pages.find(p => { const r = p.getBoundingClientRect(); return r.top <= y && r.bottom > y; }); return !!(pg && (pg.classList.contains('light') || pg.classList.contains('lite'))); }
const darkPageAt = y => !!pages.find(p => { const r = p.getBoundingClientRect(); return r.top <= y && r.bottom > y && p.classList.contains('dark'); });
let hoverAct = null;
function tick() {
  const H = innerHeight;
  document.body.classList.toggle('lt-top', lightAt(40)); document.body.classList.toggle('dk-top', darkPageAt(40));
  document.body.classList.toggle('lt-bot', lightAt(H - 20));
  document.body.classList.toggle('lt-mid', lightAt(H / 2));
  const s = sectionAt(H / 2); if (!s) return;
  const r = s.getBoundingClientRect(), f = Math.min(1, Math.max(0, (H / 2 - r.top) / r.height));
  let act = +s.dataset.act;
  if (s.id === 'port') { const u = Math.min(1, Math.max(0, -r.top / Math.max(1, r.height - H))); if (u >= .56) act = 3; }
  /* arc: progress through the six acts, including position inside the act */
  const spans = {}; acts.forEach(a => { const n = +a.dataset.act; (spans[n] = spans[n] || []).push(a); });
  let p = 0;
  if (act >= 7) p = 1; else if (act >= 1) { const list = spans[act] || [s]; const i = list.indexOf(s); p = (act - 1 + (i + f) / list.length) / 6; if (s.id === 'port') p = (act - 1 + .5 + f * .5) / 6; }
  loop.style.setProperty('--p', Math.min(1, p).toFixed(4));
  dots.forEach(d => d.setAttribute('aria-current', String(+d.dataset.act === act)));
  const show = hoverAct ?? act;
  nowB.textContent = show >= 1 && show <= 6 ? '0' + show : show === 0 ? '↻' : '+';
  nowS.textContent = NAMES[show];
}
dots.forEach(d => {
  d.addEventListener('mouseenter', () => { hoverAct = +d.dataset.act; tick(); });
  d.addEventListener('mouseleave', () => { hoverAct = null; tick(); });
  d.addEventListener('click', e => {
    const u = d.dataset.u; if (!u) return; e.preventDefault();
    const s = $(d.getAttribute('href')), top = s.getBoundingClientRect().top + scrollY;
    scrollTo({ top: top + +u * (s.offsetHeight - innerHeight), behavior: still ? 'auto' : 'smooth' });
  });
});
let queued = false; const req = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; tick(); }); } };
addEventListener('scroll', req, { passive: true }); addEventListener('resize', req); tick();

/* ---------- 02: the patrol ladder ---------- */
const LV = [
  ['Recorded', 'Cameras record. People review the footage after something has happened.', 95, 'Nobody sees anything until the link is back.', 'bad'],
  ['Remote', 'A person drives each robot from a screen, one robot per person.', 85, 'The robot stops where it stands.', 'bad'],
  ['Scripted', 'Robots repeat fixed routes. Anything unexpected waits for a person.', 60, 'The route goes on, blind to anything new.', 'bad'],
  ['Supervised', 'Robots choose routes and judge events. A person approves every action.', 35, 'Robots wait for an approval that cannot arrive.', 'amb'],
  ['Full-self', 'The fleet patrols, fuses and decides on its own, signal or not. People set the rules and take every call that touches a person.', 10, 'Nothing changes. The patrol carries on and syncs when the link returns.', 'ok']
];
const steps = $('#ladder .steps'), lvd = $('#ladder .lvd');
if (steps) {
  LV.forEach((l, i) => { const b = document.createElement('button'); b.setAttribute('role', 'radio'); b.style.setProperty('--l', i); b.dataset.l = i; b.innerHTML = `<b>L${i}</b><span>${l[0]}</span>`; steps.appendChild(b); });
  const pick = i => {
    $$('button', steps).forEach((b, j) => { b.setAttribute('aria-checked', String(j === i)); b.tabIndex = j === i ? 0 : -1; });
    const [name, desc, human, cut, tone] = LV[i];
    setTimeout(() => optical(), 0); lvd.innerHTML = `<h3>L${i} · ${name}</h3><p>${desc}</p><div class="who"><span>Who carries the routine</span><div class="bar"><i class="h" style="width:${human}%"></i><i class="m" style="width:${100 - human}%"></i></div><small>people ${human}% · fleet ${100 - human}%</small></div><div class="cutx"><span>When the signal dies</span><span><i class="dot ${tone === 'bad' ? '' : tone}"></i>${cut}</span></div>`;
  };
  steps.addEventListener('click', e => { const b = e.target.closest('button'); if (b) pick(+b.dataset.l); });
  steps.addEventListener('keydown', e => { const cur = $$('button', steps).findIndex(b => b.getAttribute('aria-checked') === 'true'); const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0; if (!d) return; e.preventDefault(); const n = (cur + d + 5) % 5; pick(n); $$('button', steps)[n].focus(); });
  pick(4);
}

/* ---------- 04: context dial ---------- */
const ctx = $('#ctx');
if (ctx) {
  const st = { time: 2, sched: 2, hist: 1, rf: 1 };
  const WHY = { time: 'after hours', sched: 'nobody expected', hist: 'first time seen', rf: 'radio jammed nearby' };
  const render = () => {
    $$('.seg', ctx).forEach(seg => $$('button', seg).forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.v === st[seg.dataset.k]))));
    const score = Object.values(st).reduce((a, b) => a + b, 0), reasons = Object.keys(st).filter(k => st[k] > 0).map(k => WHY[k]);
    const v = $('.verdict', ctx), lvEl = $('.lv', v);
    let c, title, why;
    if (score <= 1) { c = 'var(--ok)'; title = 'Log it. Nobody is woken.'; why = reasons.length ? `Only ${reasons[0]}. Expected person, familiar pattern.` : 'Expected person, expected time, familiar route.'; }
    else if (score <= 3) { c = 'var(--amb)'; title = 'Take a second look. Ask the drone.'; why = `${cap(reasons.join(', '))}: worth a look, not a person's sleep.`; }
    else { c = 'var(--bad)'; title = 'Wake the operator, with one sentence and a photo.'; why = `${cap(reasons.join(', '))}: ${reasons.length} reasons, one call.`; }
    v.style.setProperty('--c', c); lvEl.textContent = score + '/6'; $('strong', v).textContent = title; $('em', v).textContent = why;
  };
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  ctx.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; st[b.closest('.seg').dataset.k] = +b.dataset.v; render(); });
  render();
}

/* ---------- 06: exposure ledger and the data map ---------- */
const prot = $('#protect'), map = $('#map');
if (prot && map) {
  let mode = 'fsp';
  const out = $('#out'), ids = $('#ids');
  const setMode = m => {
    mode = m; prot.classList.toggle('exposed', m === 'cloud');
    $$('#mode button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.v === m)));
    $$('.ledger dd').forEach(d => { d.textContent = d.dataset[m]; });
    if (still) draw(0);
  };
  $('#mode').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setMode(b.dataset.v); });
  const cv = $('canvas', map), g = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1;
  const size = () => { dpr = Math.min(2, devicePixelRatio || 1); W = map.clientWidth; H = map.clientHeight; cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); };
  /* layout in unit space */
  const FENCE = { x: .06, y: .1, w: .64, h: .7 };
  const CAMS = [[.08, .2], [.08, .6], [.3, .12], [.52, .12], [.3, .78], [.52, .78], [.68, .3], [.68, .62]];
  const BOTS = [{ x: .26, y: .42, n: 'UGV-1' }, { x: .46, y: .3, n: 'UAV-1' }, { x: .44, y: .6, n: 'HUM-1' }];
  const STATION = { x: .6, y: .46 }, CLOUD = { x: .89, y: .26 }, NET = { x: .89, y: .66 };
  const P = []; let acc = 0, bytes = 0, people = 0, pulses = [0, 0, 0], last = performance.now();
  const near = (x, y) => BOTS.reduce((a, b) => Math.hypot(b.x - x, b.y - y) < Math.hypot(a.x - x, a.y - y) ? b : a);
  function spawn() {
    CAMS.concat(BOTS.map(b => [b.x, b.y])).forEach(([x, y], i) => {
      if (Math.random() > (mode === 'cloud' ? .55 : .3)) return;
      if (mode === 'cloud') P.push({ x, y, tx: CLOUD.x + (Math.random() - .5) * .04, ty: CLOUD.y + (Math.random() - .5) * .04, k: 0, sp: .5 + Math.random() * .3, kind: 'raw' });
      else { const b = near(x, y); if (Math.hypot(b.x - x, b.y - y) < .01) return; P.push({ x, y, tx: b.x, ty: b.y, k: 0, sp: .9 + Math.random() * .4, kind: 'raw', bot: BOTS.indexOf(b) }); }
    });
  }
  function step(dt) {
    acc += dt; if (acc > .12) { acc = 0; spawn(); }
    if (mode === 'fsp' && Math.random() < dt * .7) { const i = Math.floor(Math.random() * 3), b = BOTS[i]; P.push({ x: b.x, y: b.y, tx: STATION.x, ty: STATION.y, k: 0, sp: .45, kind: 'event' }); }
    if (mode === 'cloud' && Math.random() < dt * .5) P.push({ x: NET.x, y: NET.y, tx: CLOUD.x, ty: CLOUD.y + .03, k: 0, sp: .6, kind: 'probe' });
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; p.k += dt * p.sp; if (p.k >= 1) { if (p.kind === 'raw' && p.bot != null) pulses[p.bot] = 1; P.splice(i, 1); } }
    pulses = pulses.map(v => Math.max(0, v - dt * 2.5));
    const target = mode === 'cloud' ? 12.4e6 : 0; bytes += (target - bytes) * Math.min(1, dt * 3);
    people += ((mode === 'cloud' ? 1 : 0) * dt * 3.1) - (mode === 'fsp' ? people : 0);
    out.textContent = bytes < 1e3 ? '0 B/s' : (bytes / 1e6).toFixed(1) + ' MB/s';
    ids.textContent = Math.floor(Math.max(0, people)).toLocaleString('en');
  }
  function draw() {
    const X = v => v * W, Y = v => v * H, amb = '#ffb000', red = '#ff5a4a', ink = 'rgba(241,237,229,';
    g.clearRect(0, 0, W, H);
    /* faint grid */
    g.strokeStyle = ink + '.04)'; g.lineWidth = 1; for (let x = 0; x < W; x += 24) { g.beginPath(); g.moveTo(x + .5, 0); g.lineTo(x + .5, H); g.stroke(); } for (let y = 0; y < H; y += 24) { g.beginPath(); g.moveTo(0, y + .5); g.lineTo(W, y + .5); g.stroke(); }
    /* fence */
    g.setLineDash([6, 6]); g.lineWidth = mode === 'fsp' ? 1.5 : 1; g.strokeStyle = mode === 'fsp' ? 'rgba(255,176,0,.75)' : ink + '.35)';
    g.beginPath(); if (g.roundRect) g.roundRect(X(FENCE.x), Y(FENCE.y), X(FENCE.w), Y(FENCE.h), 14); else g.rect(X(FENCE.x), Y(FENCE.y), X(FENCE.w), Y(FENCE.h)); g.stroke(); g.setLineDash([]);
    g.font = '12px "IBM Plex Mono", monospace'; g.fillStyle = mode === 'fsp' ? amb : ink + '.55)'; g.fillText('SITE BOUNDARY', X(FENCE.x) + 10, Y(FENCE.y) - 8);
    /* outside nodes */
    const cloudOn = mode === 'cloud';
    g.strokeStyle = cloudOn ? red : ink + '.22)'; g.fillStyle = cloudOn ? 'rgba(255,90,74,.12)' : 'transparent'; g.lineWidth = 1.2;
    g.beginPath(); g.arc(X(CLOUD.x), Y(CLOUD.y), 20, 0, 7); g.fill(); g.stroke();
    g.fillStyle = cloudOn ? red : ink + '.35)'; g.textAlign = 'center'; g.fillText('CLOUD', X(CLOUD.x), Y(CLOUD.y) + 38);
    g.strokeStyle = ink + (cloudOn ? '.4)' : '.15)'); g.beginPath(); g.arc(X(NET.x), Y(NET.y), 14, 0, 7); g.stroke();
    g.fillStyle = ink + (cloudOn ? '.55)' : '.3)'); g.fillText('INTERNET', X(NET.x), Y(NET.y) + 30);
    if (!cloudOn) { g.strokeStyle = 'rgba(79,208,127,.6)'; g.beginPath(); g.moveTo(X(CLOUD.x) - 10, Y(CLOUD.y) - 10); g.lineTo(X(CLOUD.x) + 10, Y(CLOUD.y) + 10); g.stroke(); }
    /* cameras */
    g.fillStyle = ink + '.75)'; CAMS.forEach(([x, y]) => g.fillRect(X(x) - 3.5, Y(y) - 3.5, 7, 7));
    /* station */
    g.strokeStyle = amb; g.lineWidth = 1.2; g.strokeRect(X(STATION.x) - 9, Y(STATION.y) - 9, 18, 18); g.fillStyle = amb; g.fillText('STATION', X(STATION.x), Y(STATION.y) + 26);
    /* peer mesh */
    g.strokeStyle = 'rgba(79,208,127,.35)'; g.setLineDash([2, 4]); g.beginPath(); BOTS.forEach((b, i) => { const c = BOTS[(i + 1) % 3]; g.moveTo(X(b.x), Y(b.y)); g.lineTo(X(c.x), Y(c.y)); }); g.stroke(); g.setLineDash([]);
    /* brains */
    BOTS.forEach((b, i) => {
      const pr = pulses[i];
      g.strokeStyle = mode === 'fsp' ? 'rgba(255,176,0,' + (.35 + pr * .6) + ')' : ink + '.35)'; g.lineWidth = 1.2; g.beginPath(); g.arc(X(b.x), Y(b.y), 12 + pr * 5, 0, 7); g.stroke();
      g.fillStyle = '#f1ede5'; g.beginPath(); g.arc(X(b.x), Y(b.y), 5, 0, 7); g.fill();
      g.fillStyle = ink + '.7)'; g.fillText(b.n, X(b.x), Y(b.y) - 20);
    });
    /* particles */
    for (const p of P) {
      const e = p.k < .5 ? 2 * p.k * p.k : 1 - Math.pow(-2 * p.k + 2, 2) / 2, x = X(p.x + (p.tx - p.x) * e), y = Y(p.y + (p.ty - p.y) * e);
      if (p.kind === 'event') { g.fillStyle = amb; g.save(); g.translate(x, y); g.rotate(Math.PI / 4); g.fillRect(-3.5, -3.5, 7, 7); g.restore(); }
      else if (p.kind === 'probe') { g.fillStyle = red; g.beginPath(); g.arc(x, y, 2.2, 0, 7); g.fill(); }
      else { g.fillStyle = mode === 'cloud' ? 'rgba(255,180,171,.85)' : 'rgba(241,237,229,.7)'; g.beginPath(); g.arc(x, y, 1.8, 0, 7); g.fill(); }
    }
    g.textAlign = 'left';
  }
  let vis = false, raf = 0;
  const run = now => { raf = 0; if (!vis) return; const dt = Math.min(.05, (now - last) / 1000); last = now; step(dt); draw(); raf = requestAnimationFrame(run); };
  new IntersectionObserver(es => { vis = es[0].isIntersecting; if (vis && !still && !raf) { last = performance.now(); raf = requestAnimationFrame(run); } }, { threshold: .05 }).observe(map);
  new ResizeObserver(() => { size(); draw(); }).observe(map);
  size(); setMode('fsp'); if (still) { for (let i = 0; i < 40; i++) step(.05); draw(); }
}

/* ---------- why now: seven layers ---------- */
const LAYERS = [
  { n: 'Bodies and actuators', chg: 'Capable bodies got cheap.', fact: 'A humanoid now starts around $16,000, and Unitree has announced one at $5,900. Its first humanoid listed at about $90,000.', src: ['The Robot Report', 'https://www.therobotreport.com/unitree-robotics-unveils-g1-humanoid-for-16k/'], ubr: 'UBR makes any body useful on a patrol: the same brain on UBR-001, a four-wheel rover, on Jorge, a humanoid, and on drones.', img: ['img/jorge.jpg', 'Jorge, UBR\'s humanoid, crossing the Web Summit hall, Lisbon'] },
  { n: 'Communication', chg: 'Robots can explain themselves.', fact: 'Reasoning vision-language models built for physical AI are now open and can be post-trained, so a robot can say what it sees and why it acts.', src: ['NVIDIA Cosmos Reason', 'https://developer.nvidia.com/blog/maximize-robotics-performance-by-post-training-nvidia-cosmos-reason/'], ubr: 'The brain narrates its own decisions. The humanoid speaks at the gate; the operator gets one sentence and a photo, not a stream.', img: ['img/demo.jpg', 'Narrating the brain live while UBR-001 searches a crowd, Berlin'] },
  { n: 'Context awareness', chg: 'Judgement fits on the robot.', fact: 'NVIDIA\'s Cosmos 3 Edge, a 4-billion-parameter world model, is built to reason in real time on Jetson edge computers.', src: ['NVIDIA newsroom', 'https://nvidianews.nvidia.com/news/japans-robotics-and-manufacturing-leaders-build-on-nvidia-cosmos-to-advance-physical-ai-frontier'], ubr: 'UBR runs a ≈4B vision-language model on board and weighs every detection against the site\'s own map of normal.' },
  { n: 'Energy efficiency', chg: 'Compute per watt jumped.', fact: 'Jetson Thor delivers 7.5× the AI compute and 3.5× the energy efficiency of Jetson AGX Orin, between 40 and 130 W.', src: ['NVIDIA Jetson Thor', 'https://www.nvidia.com/en-gb/autonomous-machines/embedded-systems/jetson-thor/'], ubr: 'Today\'s brain runs on an 8 GB Jetson Orin Nano. The simulator plans rounds against battery, so the fleet stays on station between charges.' },
  { n: 'Connectivity', chg: 'Signals can no longer be assumed.', fact: 'Jamming and spoofing hit about 123,000 flights over the Baltic in the first four months of 2025 alone.', src: ['GPS World', 'https://www.gpsworld.com/?p=111647'], ubr: 'Built for no GPS and no link: localisation by sight and landmarks, a signed peer mesh, and store-and-forward until the link returns.' },
  { n: 'Data pipeline', chg: 'Rare events can be generated, not waited for.', fact: 'World models such as NVIDIA Cosmos generate physically plausible video of rare edge cases for training.', src: ['NVIDIA developer blog', 'https://developer.nvidia.com/blog/?p=117480'], ubr: 'Real events stay on site, redacted. The twin and world models supply the rare ones, so learning never depends on exporting footage.' },
  { n: 'Intelligence', chg: 'Brains keep improving after deployment.', fact: 'Post-training a physical-AI reasoning model on robotics tasks lifted it by over 10%, and reinforcement learning added about 5% more.', src: ['NVIDIA developer blog', 'https://developer.nvidia.com/blog/maximize-robotics-performance-by-post-training-nvidia-cosmos-reason/'], ubr: 'Each night\'s events become lessons, rehearsed in the twin and proven before an update ships, signed, to the fleet.' }
];
const ws = $('#whyStack');
if (ws) {
  const wl = $('.wl', ws), pl = $('.iso .pl', ws), wd = $('.wd', ws);
  LAYERS.forEach((l, i) => {
    const li = document.createElement('li'), b = document.createElement('button'); b.setAttribute('role', 'tab'); b.innerHTML = `<span>0${i + 1}</span>${l.n}`; b.dataset.i = i; li.appendChild(b); wl.appendChild(li);
    const sl = document.createElement('div'); sl.className = 'slab'; sl.style.setProperty('--i', i); sl.textContent = '0' + (i + 1) + ' · ' + l.n.toUpperCase(); sl.dataset.i = i; pl.appendChild(sl);
  });
  const pick = i => {
    $$('button', wl).forEach((b, j) => { b.setAttribute('aria-selected', String(j === i)); b.tabIndex = j === i ? 0 : -1; });
    $$('.slab', pl).forEach((s, j) => { s.classList.toggle('on', j === i); s.classList.toggle('up', j > i); });
    const l = LAYERS[i];
    setTimeout(() => optical(), 0); wd.innerHTML = `<p class="k">Layer 0${i + 1} · ${l.n}</p><h3>${l.chg}</h3><p class="chg">${l.fact}</p><p class="src">Source: <a href="${l.src[1]}">${l.src[0]}</a></p><div class="ubr"><b>What UBR stacks here</b>${l.ubr}</div>` + (l.img ? `<figure><img src="${l.img[0]}" alt="${l.img[1]}" loading="lazy"><figcaption>${l.img[1]}</figcaption></figure>` : '');
  };
  wl.addEventListener('click', e => { const b = e.target.closest('button'); if (b) { pick(+b.dataset.i); auto = false; } });
  pl.addEventListener('click', e => { const s = e.target.closest('.slab'); if (s) { pick(+s.dataset.i); auto = false; } });
  wl.addEventListener('keydown', e => { const cur = $$('button', wl).findIndex(b => b.getAttribute('aria-selected') === 'true'), d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0; if (!d) return; e.preventDefault(); const n = (cur + d + 7) % 7; pick(n); $$('button', wl)[n].focus(); auto = false; });
  let auto = !still, k = 0; pick(0);
  const io = new IntersectionObserver(es => { ws.dataset.vis = es[0].isIntersecting ? '1' : ''; }, { threshold: .4 }); io.observe(ws);
  setInterval(() => { if (auto && ws.dataset.vis) { k = (k + 1) % 7; pick(k); } }, 5200);
}

/* ---------- market: the use-case atlas ---------- */
const CASES = [
  { t: 'Defence', h: 'Bases, depots and borders under jamming.', li: [['Patrol', 'Perimeter rounds with no GPS and no link'], ['Verify', 'A drone confirms from above before anyone is sent'], ['Free up', 'Soldiers leave static guard for work only people can do']], v: 'Sovereign by design: the judgement runs on the robot, in the country, under jamming.', img: ['img/army.jpg', 'A Portuguese Army officer with the UBR Brain at Dia do Exército 2026'] },
  { t: 'Security', h: 'Ports, logistics hubs and data centres.', li: [['Patrol', 'Full-self rounds on the ground, in the air and along the fence'], ['Verify', 'Fused, explained calls instead of raw alarms'], ['Decide', 'The operator decides anything that touches a person']], v: 'Fewer false alarms, every alert explained, one operator for a whole fleet.', img: ['img/vda.jpg', '“Critical infrastructure is a target”: UBR at Defense Tech Meetup #9, Lisbon'] },
  { t: 'Prevention', h: 'Wildfire, sabotage and theft, before they happen.', li: [['Forests', 'Dawn surveys find heat under smoke'], ['Substations', 'Anti-theft rounds that also read the equipment'], ['Cables', 'Fence and trench sensors fused with patrols']], v: 'Prevention is the cheapest response there is.', live: ['1.08M ha', 'burned in the EU in 2025. The forest field shows the patrol that looks for the first wisp.', '#forest', 'See the forest field'] },
  { t: 'Safety', h: 'Plants, tunnels and yards where people should not go first.', li: [['Inspect', 'Thermal and gauge readings on every round'], ['Detect', 'Leaks, smoke and heat before the alarm'], ['Guide', 'The humanoid speaks to people on site']], v: 'Machines find the hazard before people walk into it.', live: ['78 °C', 'one bushing, caught on a night round. The substation field shows how.', '#energy', 'See the substation field'] },
  { t: 'Exploration', h: 'Landscapes to understand, map and develop.', li: [['Survey', 'Drones fly survey lines; rovers take the tracks'], ['Map', 'Terrain, fuel and access rebuilt each round'], ['Learn', 'Every survey teaches the brain a new kind of place']], v: 'From guarding a site to understanding a territory.', live: ['Living map', 'Switch the forest field to Map to see a survey become terrain, fuel and access.', '#forest', 'Open the living map'] }
];
const atlas = $('#atlas');
if (atlas) {
  const tabs = $('.tabs', atlas), pane = $('.pane', atlas);
  CASES.forEach((c, i) => { const b = document.createElement('button'); b.setAttribute('role', 'tab'); b.textContent = c.t; b.dataset.i = i; tabs.appendChild(b); });
  const pick = i => {
    $$('button', tabs).forEach((b, j) => { b.setAttribute('aria-selected', String(j === i)); b.tabIndex = j === i ? 0 : -1; });
    const c = CASES[i];
    setTimeout(() => optical(), 0); pane.innerHTML = `<div><p class="k">${c.t}</p><h3>${c.h}</h3><ul>${c.li.map(([a, b]) => `<li><em>${a}</em><span>${b}</span></li>`).join('')}</ul><p class="val">${c.v}</p></div>` +
      (c.img ? `<figure><img src="${c.img[0]}" alt="${c.img[1]}" loading="lazy"><figcaption>${c.img[1]}</figcaption></figure>` : `<div class="live"><b>${c.live[0]}</b><span>${c.live[1]}</span><a class="go" href="${c.live[2]}">${c.live[3]} ↑</a></div>`);
  };
  tabs.addEventListener('click', e => { const b = e.target.closest('button'); if (b) pick(+b.dataset.i); });
  tabs.addEventListener('keydown', e => { const cur = $$('button', tabs).findIndex(b => b.getAttribute('aria-selected') === 'true'), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault(); const n = (cur + d + 5) % 5; pick(n); $$('button', tabs)[n].focus(); });
  pick(0);
}

/* ---------- under the hood: the self-improving loop ---------- */
const fly = $('#fly');
if (fly) {
  const N = [['Patrol', 'rounds on site'], ['Notice', 'events, not streams'], ['Curate', 'redacted, on site'], ['Rehearse', 'the twin + rare events'], ['Train', 'post-train the brain'], ['Prove', 'in the twin first'], ['Ship', 'signed, to the fleet']];
  const C = 200, Rr = 150; let svg = `<svg viewBox="-150 -22 700 470" role="img" aria-label="The self-improving loop: ${N.map(n => n[0]).join(', ')}, and back to patrol">`;
  svg += `<circle cx="${C}" cy="${C}" r="${Rr}" fill="none" stroke="rgba(18,20,21,.16)"/><circle cx="${C}" cy="${C}" r="${Rr}" fill="none" stroke="#ffb000" stroke-width="1.5" stroke-dasharray="40 902" pathLength="942"><animate attributeName="stroke-dashoffset" from="942" to="0" dur="9s" repeatCount="indefinite"/></circle>`;
  for (let i = 0; i < N.length; i++) { const am = -Math.PI / 2 + (i + .5) / N.length * Math.PI * 2, ax = C + Math.cos(am) * Rr, ay = C + Math.sin(am) * Rr, deg = am * 180 / Math.PI + 90; svg += `<path d="M-4 -4.5L3 0L-4 4.5" transform="translate(${ax.toFixed(1)} ${ay.toFixed(1)}) rotate(${deg.toFixed(1)})" fill="none" stroke="#50565b" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`; }
  N.forEach(([a, b], i) => { const ang = -Math.PI / 2 + i / N.length * Math.PI * 2, x = C + Math.cos(ang) * Rr, y = C + Math.sin(ang) * Rr, lx = C + Math.cos(ang) * (Rr + 22), ly = C + Math.sin(ang) * (Rr + 36), an = Math.abs(Math.cos(ang)) < .3 ? 'middle' : Math.cos(ang) > 0 ? 'start' : 'end';
    svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5.5" fill="${i === 0 ? '#ffb000' : '#f3f0ea'}" stroke="#121415" stroke-width="1.2"/><text class="lbl" x="${lx.toFixed(1)}" y="${(ly - 2).toFixed(1)}" text-anchor="${an}">${a}</text><text class="sub" x="${lx.toFixed(1)}" y="${(ly + 18).toFixed(1)}" text-anchor="${an}">${b}</text>`; });
  svg += `<text class="ctr" x="${C}" y="${C - 8}" text-anchor="middle">Every night,</text><text class="ctr" x="${C}" y="${C + 24}" text-anchor="middle">a better brain.</text></svg>`;
  fly.innerHTML = svg + '<p class="metrow">false alerts ↓ · time to verify ↓ · coverage ↑ · Wh per km ↓</p>';
}

const fl = $('#fspLink'); if (fl) { fl.href = 'https://claude.ai/artifact/L3kTsYWJxHGAMNJLuQgVyT'; fl.target = '_blank'; fl.rel = 'noopener'; }



(document.fonts ? Promise.all(['300 56px "IBM Plex Sans"', '400 17px "IBM Plex Sans"', '500 12px "IBM Plex Mono"'].map(f => document.fonts.load(f))).catch(() => {}) : Promise.resolve()).then(optical);
if (document.fonts) document.fonts.addEventListener('loadingdone', () => optical());
addEventListener('resize', () => { clearTimeout(optical.t); optical.t = setTimeout(optical, 150); });
})();
