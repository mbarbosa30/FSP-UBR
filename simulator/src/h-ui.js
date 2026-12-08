/* ---------- UI strings ---------- */
const UI = {
  sub: { en: 'Simulated patrol sites and an on-demand planner', pt: 'Locais de patrulha simulados e um planeador a pedido' },
  planner: { en: 'Plan a site', pt: 'Planear um local' },
  plan: { en: 'Stack', pt: 'Stack' }, film: { en: 'Cinematic view', pt: 'Vista cinematográfica' },
  night: { en: 'Night', pt: 'Noite' }, dusk: { en: 'Dusk', pt: 'Ocaso' }, day: { en: 'Day', pt: 'Dia' },
  clear: { en: 'Clear', pt: 'Limpo' }, fog: { en: 'Fog', pt: 'Nevoeiro' }, rain: { en: 'Rain', pt: 'Chuva' }, full: { en: 'Full screen', pt: 'Ecrã inteiro' }, nofull: { en: 'Full screen is not available here', pt: 'O ecrã inteiro não está disponível aqui' }, lost: { en: 'The 3D view stopped. Reload the page to continue.', pt: 'A vista 3D parou. Recarrega a página para continuar.' }, camera: { en: 'Visible', pt: 'Visível' }, thermal: { en: 'Thermal', pt: 'Térmica' }, lidar: { en: 'LiDAR', pt: 'LiDAR' },
  view: { en: 'View', pt: 'Vista' }, time: { en: 'Time of day', pt: 'Hora do dia' }, sensorL: { en: 'Sensor', pt: 'Sensor' },
  note: { en: 'Simulation built for this proposal. Figures are illustrative, not test results.', pt: 'Simulação feita para esta proposta. Os valores são ilustrativos, não resultados de testes.' },
  loading: { en: 'Building the scene…', pt: 'A construir o cenário…' },
  prev: { en: 'Previous', pt: 'Anterior' }, next: { en: 'Next', pt: 'Seguinte' }, close: { en: 'Back to the demo', pt: 'Voltar à demo' },
  hint: { en: 'Drag to orbit · pinch or scroll to zoom', pt: 'Arrasta para rodar · aperta ou usa a roda para aproximar' },
  ir: { en: 'Night IR', pt: 'IV noturno' }, sound: { en: 'Sound', pt: 'Som' }, map: { en: 'Site map', pt: 'Mapa do local' },
  take: { en: 'Take control', pt: 'Assumir o controlo' }, driveR1: { en: 'Drive UGV-1', pt: 'Conduzir o UGV-1' }, flyD1: { en: 'Fly UAV-1', pt: 'Pilotar o UAV-1' },
  nosound: { en: 'Sound is not available in this browser', pt: 'O som não está disponível neste navegador' },
  soundOn: { en: 'Sound on. Headphones give the best sense of direction.', pt: 'Som ligado. Com auscultadores percebe-se melhor a direção.' },
  mapT: { en: 'Station · live map', pt: 'Station · mapa ao vivo' }
};
const PLAN = {
  title: { en: 'How this plugs into a robot stack', pt: 'Como isto encaixa numa pilha de robô' },
  lede: { en: 'A patrol-intelligence layer that sits beside a robot\'s own brain. It adds scenarios, labelled data and evidence, and replaces nothing the robot already runs. This is a design proposal: no field results yet.', pt: 'Uma camada de inteligência de patrulha ao lado do cérebro do próprio robô. Acrescenta cenários, dados rotulados e provas, e não substitui nada do que o robô já corre. É uma proposta de desenho: ainda sem resultados de campo.' },
  stack: [['FSP twin', { en: 'Digital twins of these four sites, an anomaly library, a patrol benchmark, and red-team agents that learn (see Training).', pt: 'Gémeos digitais destes quatro locais, uma biblioteca de anomalias, um benchmark de patrulha e agentes de red team que aprendem (ver Treino).' }],
    ['Robot brain', { en: 'On the robot, offline, within a small edge-computer budget: detection, change detection, thermal and night-IR inspection, alert triage. FSP supplies a per-site trained detector as a drop-in engine; the robot keeps its own code.', pt: 'No robô, offline, dentro do orçamento de um computador de bordo pequeno: deteção, deteção de mudanças, inspeção térmica e IV noturna, triagem de alertas. O FSP fornece um detetor treinado por local como motor de substituição; o robô mantém o seu código.' }],
    ['Station', { en: 'One operator, many robots: sightings arrive through the alert channel the robot already has, with a clip and a confidence score. Planned: an adapter that maps FSP events onto that alert message, no new ports.', pt: 'Um operador, muitos robôs: os avistamentos chegam pelo canal de alertas que o robô já tem, com um clipe e um grau de confiança. Planeado: um adaptador que mapeia os eventos FSP para essa mensagem de alerta, sem portas novas.' }]],
  sec: [
    [{ en: 'Why now', pt: 'Porquê agora' }, 'ul', [
      { en: 'Judgement fits on the robot: small physical-AI models are now built to run on Jetson-class edge computers (NVIDIA Cosmos 3 Edge).', pt: 'O juízo cabe no robô: modelos pequenos de IA física são agora feitos para correr em computadores de bordo tipo Jetson (NVIDIA Cosmos 3 Edge).' },
      { en: 'Signals cannot be assumed: GNSS jamming and spoofing hit about 123,000 flights over the Baltic in January to April 2025.', pt: 'Os sinais já não são garantidos: interferência e falsificação GNSS afetaram cerca de 123 000 voos no Báltico entre janeiro e abril de 2025.' },
      { en: 'Infrastructure is a target: the BKA recorded 321 suspected sabotage cases in Germany in 2025.', pt: 'A infraestrutura é um alvo: a BKA registou 321 casos suspeitos de sabotagem na Alemanha em 2025.' },
      { en: 'Money is moving: NATO allies agreed up to 1.5% of GDP for critical infrastructure and resilience by 2035; EU states named their critical entities under the CER Directive by 17 July 2026.', pt: 'O investimento está a mudar: os aliados da NATO acordaram até 1,5% do PIB para infraestruturas críticas e resiliência até 2035; os Estados da UE designaram as entidades críticas da Diretiva CER até 17 de julho de 2026.' },
      { en: 'Bodies got cheap: humanoids now start around $16,000, and one has been announced at $5,900.', pt: 'Os corpos ficaram baratos: humanoides a partir de cerca de 16 000 dólares, e um anunciado a 5 900.' }]],
    [{ en: 'Where it pays', pt: 'Onde compensa' }, 'ul', [
      { en: 'Critical sites: substations, energy and water sites patrolled under GPS or radio jamming, with alerts that explain themselves.', pt: 'Locais críticos: subestações, locais de energia e água patrulhados sob interferência GPS ou rádio, com alertas que se explicam.' },
      { en: 'Security: ports, logistics and data centres; explained alerts, one operator per fleet.', pt: 'Segurança: portos, logística e centros de dados; alertas explicados, um operador por frota.' },
      { en: 'Prevention: dawn surveys find heat under smoke; substations read on every round.', pt: 'Prevenção: voos ao amanhecer encontram calor sob o fumo; subestações lidas em cada ronda.' },
      { en: 'Exploration: every survey rebuilds terrain, fuel and access maps.', pt: 'Exploração: cada levantamento refaz mapas de terreno, combustível e acessos.' }]],
    [{ en: 'How it learns', pt: 'Como aprende' }, 'ol', [
      { en: 'Closed loop first: train in the twin with deliberate pushes off course, and gate on collision rate, not on scores from recorded frames.', pt: 'Primeiro o ciclo fechado: treinar no gémeo com desvios propositados, e aprovar pela taxa de colisões, não por notas em imagens gravadas.' },
      { en: 'A red team that learns: intruder agents and the patrol train against each other until the breach rate stops falling.', pt: 'Um red team que aprende: agentes intrusos e a patrulha treinam uns contra os outros até a taxa de intrusão deixar de descer.' },
      { en: 'Thousands of nights: randomise light, weather, surfaces and people; a world model repaints the geometry while physics stays exact.', pt: 'Milhares de noites: variar luz, tempo, superfícies e pessoas; um modelo do mundo repinta a geometria e a física continua exata.' },
      { en: 'Planned: events an operator marks are rebuilt in the twin, multiplied, and added to a regression suite. Field clips would join it once real ones exist (none yet).', pt: 'Planeado: os eventos que o operador marca são reconstruídos no gémeo, multiplicados e juntos a um conjunto de regressão. Os clipes de campo juntam-se quando existirem (ainda nenhum).' },
      { en: 'A larger teacher labels and a small student runs on the robot\'s edge computer. Planned: federated learning, so only weights leave a site.', pt: 'Um professor maior rotula e um aluno pequeno corre no computador de bordo do robô. Planeado: aprendizagem federada, para que só os pesos saiam de um local.' }]],
    [{ en: 'Proof of concept', pt: 'Prova de conceito' }, 'ol', [
      { en: 'Build the coastal and energy sites as twins in the FSP twin, with a wheeled UGV and a UAV.', pt: 'Construir os locais costeiro e energético como gémeos no FSP twin, com um UGV de rodas e um UAV.' },
      { en: 'Inject intrusions by land and water, open gates, hot spots, fire, fog, rain, jamming and spoofing.', pt: 'Injetar intrusões por terra e por mar, portões abertos, pontos quentes, fogo, nevoeiro, chuva, interferência e falsificação.' },
      { en: 'Measure detection rate, false alarms per hour, time to alert, longest unwatched spot (also during battery handovers), position error without GPS and closed-loop collisions.', pt: 'Medir taxa de deteção, falsos alarmes por hora, tempo até ao alerta, maior tempo sem vigia (também nas trocas por bateria), erro de posição sem GPS e colisões em ciclo fechado.' },
      { en: 'Run it on a partner\'s own UGV and UAV on site, offline, and compare with the twin. Sim and field numbers are always reported separately.', pt: 'Correr no UGV e no UAV de um parceiro no local, offline, e comparar com o gémeo. Os números de simulação e de campo são sempre reportados em separado.' }]],
    [{ en: 'Rules of operation', pt: 'Regras de operação' }, 'ul', [
      { en: 'No face recognition: detect that someone is there, not who. Staff carry a badge beacon.', pt: 'Sem reconhecimento facial: deteta que está alguém, não quem. O pessoal usa um crachá com emissor.' },
      { en: 'Robots observe, light up and speak; any action towards people is decided by an operator.', pt: 'Os robôs observam, iluminam e falam; qualquer ação sobre pessoas é decidida por um operador.' },
      { en: 'Video is kept only for incidents, under the site\'s retention rules.', pt: 'O vídeo só é guardado em incidentes, segundo as regras de retenção do local.' },
      { en: 'Biometric identification is among the most tightly regulated uses under the EU AI Act.', pt: 'A identificação biométrica está entre os usos mais regulados pelo AI Act da UE.' }]],
    [{ en: 'Data stays on site (design)', pt: 'Os dados ficam no local (desenho)' }, 'ul', [
      { en: 'Encrypted on the robot, with the key held in hardware', pt: 'Cifrado no robô, com a chave guardada em hardware' },
      { en: 'Trained on the site\'s own server; only model updates leave (federated learning)', pt: 'Treinado no servidor da instalação; só saem atualizações do modelo (aprendizagem federada)' },
      { en: 'Signed models, and remote wipe for a lost robot', pt: 'Modelos assinados, e apagamento remoto de um robô perdido' },
      { en: 'Incident evidence kept, with an access log', pt: 'Provas de incidentes guardadas, com registo de acessos' }]],
    [{ en: 'Not enough on its own', pt: 'Não chega sozinho' }, 'ul', [
      { en: 'Stripping coordinates: overlapping clips rebuild the layout. That is what SLAM does.', pt: 'Tirar coordenadas: clipes sobrepostos voltam a montar a planta. É o que o SLAM faz.' },
      { en: 'JEPA-style vectors: they can be partly inverted back into images.', pt: 'Vetores tipo JEPA: podem ser parcialmente revertidos em imagens.' },
      { en: 'Deleting all video: incidents need evidence.', pt: 'Apagar todo o vídeo: os incidentes precisam de prova.' }]],
    [{ en: 'To ask a robot-maker partner first', pt: 'Perguntar primeiro a um fabricante parceiro' }, 'ul', [
      { en: 'Which interfaces does the robot brain expose, and which cameras and range sensors does a patrol UGV carry (model, height, tilt)?', pt: 'Que interfaces expõe o cérebro do robô, e que câmaras e sensores de distância leva um UGV de patrulha (modelo, altura, inclinação)?' },
      { en: 'Can the planned open closed-loop harness host these patrol scenarios and metrics?', pt: 'O harness aberto de ciclo fechado que está planeado pode receber estes cenários e métricas de patrulha?' },
      { en: 'Which patrol failures do customers report today?', pt: 'Que falhas de patrulha reportam hoje os clientes?' },
      { en: 'Which operating rules do customers require?', pt: 'Que regras de operação exigem os clientes?' }]],
    [{ en: 'Still open', pt: 'Ainda em aberto' }, 'ul', [
      { en: 'Robot cybersecurity beyond GPS: lasers blinding cameras, tampering, attacks on the model', pt: 'Cibersegurança além do GPS: lasers a cegar câmaras, adulteração, ataques ao modelo' },
      { en: 'Endurance over months of heat, rain and salt air', pt: 'Resistência a meses de calor, chuva e ar salino' },
      { en: 'Standards and certification for robots around people', pt: 'Normas e certificação para robôs perto de pessoas' }]]
  ]
};

/* ---------- state ---------- */
const ORDER = [], SC_ORDER = ['port', 'energy', 'forest', 'airbase', 'lab'];
SC_ORDER.forEach(k => SCN[k].beats.forEach((b, i) => { b.id = `${k}-${i + 1}`; b.sc = SCN[k]; b.i = i; ORDER.push(b); }));
let cur = null, beatT = 0, simT = 0, pipOn = false, decideReady = false, decided = null, logLines = [], planOpen = false, busy = false, userSensor = 'camera';
const capEl = $('#cap'), ctlEl = $('#cap-ctl'), readEl = $('#cap-read'), planEl = $('#plan'), loadEl = $('#loading');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

function logLine(t, txt, bad) { logLines.push({ t, txt, bad }); busLog(t, txt, bad); if (bad) auChime(true); const ol = ctlEl.querySelector('.log'); if (ol) fillLog(ol); }
function fillLog(ol) { ol.textContent = ''; logLines.forEach(l => { const li = el('li', l.bad ? 'a' : '', `00:${String(Math.floor(l.t)).padStart(2, '0')} · ${tr(l.txt)}`); ol.appendChild(li); }); }
function renderControls() {
  ctlEl.textContent = '';
  const list = cur && cur.controls ? cur.controls() : [];
  list.forEach(c => {
    if (c.k === 'seg') {
      const g = el('div', 'seg'); g.setAttribute('role', 'group');
      c.items.forEach(it => { const b = el('button', '', tr(it.l)); b.setAttribute('aria-pressed', String(c.get() === it.v)); b.addEventListener('click', () => { c.set(it.v); renderControls(); }); g.appendChild(b); });
      ctlEl.appendChild(g);
    } else if (c.k === 'range') {
      const lab = el('label', 'rng'); lab.appendChild(el('span', '', tr(c.l)));
      const inp = el('input'); inp.type = 'range'; inp.min = 0; inp.max = 100; inp.value = Math.round(c.get() * 100);
      inp.addEventListener('input', () => c.set(+inp.value / 100));
      lab.appendChild(inp); const e = el('span', 'ends'); e.appendChild(el('span', '', tr(c.ends[0]))); e.appendChild(el('span', '', tr(c.ends[1]))); lab.appendChild(e); ctlEl.appendChild(lab);
    } else if (c.k === 'btn') {
      const b = el('button', 'btn', tr(c.l)); b.addEventListener('click', c.on); ctlEl.appendChild(b);
    } else if (c.k === 'legend') {
      const g = el('div', 'legend'); c.items.forEach(it => { const s = el('span'); const i = el('i'); i.style.background = it.c; s.appendChild(i); s.appendChild(document.createTextNode(tr(it.l))); g.appendChild(s); }); ctlEl.appendChild(g);
    } else if (c.k === 'funnel') {
      const g = el('div', 'funnel'), st = c.stage(), max = c.rows[0][1];
      c.rows.forEach(([l, n], i) => { const r = el('div', 'frow' + (i > st ? ' dim' : '') + (i === c.rows.length - 1 ? ' last' : '')); r.appendChild(el('span', '', tr(l))); r.appendChild(el('b', '', String(n))); const bar = el('div', 'bar'), f = el('span'); f.style.width = (n / max * 100) + '%'; bar.appendChild(f); r.appendChild(bar); g.appendChild(r); });
      ctlEl.appendChild(g);
    } else if (c.k === 'log') {
      const ol = el('ol', 'log'); fillLog(ol); ctlEl.appendChild(ol);
    } else if (c.k === 'decide') {
      if (!decideReady) return;
      const g = el('div', 'decide');
      c.items.forEach((it, i) => { const b = el('button', '', tr(it.l)); b.setAttribute('aria-pressed', String(decided === i)); b.addEventListener('click', () => { decided = i; busLabel(it.l); renderControls(); }); g.appendChild(b); });
      ctlEl.appendChild(g);
      if (decided != null) ctlEl.appendChild(el('p', 'out', tr(c.items[decided].out)));
    }
  });
  ctlEl.hidden = !ctlEl.childElementCount;
}
function renderRead() {
  const rows = cur && cur.read ? cur.read() : null;
  readEl.hidden = !rows;
  renderAnalytics(rows);
  if (!rows) return;
  if (readEl.childElementCount !== rows.length) { readEl.textContent = ''; rows.forEach(() => { const d = el('div'); d.appendChild(el('span', 'k')); d.appendChild(el('span', 'v')); readEl.appendChild(d); }); }
  rows.forEach(([k, v, bad], i) => { const d = readEl.children[i]; d.children[0].textContent = tr(k); d.children[1].textContent = tr(v); d.children[1].classList.toggle('bad', !!bad); });
}
/* ---------- live session analytics: only numbers the sim already computes ----------
   Session totals come from the sim's own event bus (BUS: events, alerts, operator
   labels, scenes run) and the sim clock. The stale-spot tile reuses the current
   scene's own read() row when that scene tracks one (port: "Longest unvisited",
   airbase: "Longest unwatched stretch of fence") and shows – elsewhere. The chart
   is a 2-minute sparkline of events/alerts per second, drawn with the same plain
   2D-canvas primitives (dpr-aware sizing, mint/coral palette) as the planner's
   draw(). Nothing here is invented or assumed. */
const anEl = $('#analytics'), anChart = $('#an-chart');
const AN = { hist: [], lastT: -1 };   /* one sample per sim-second: {t, events, alerts}, last 120 s */
function anSet(id, txt) { const e = document.getElementById(id); if (e && e.textContent !== txt) e.textContent = txt; }
function anSample() {
  if (simT - AN.lastT < 1) return;
  AN.lastT = simT;
  AN.hist.push({ t: simT, e: BUS.events, a: BUS.alerts });
  if (AN.hist.length > 120) AN.hist.splice(0, AN.hist.length - 120);
}
function anDraw() {
  if (!anChart || !anChart.clientWidth) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(anChart.clientWidth * dpr), H = Math.round(48 * dpr);
  if (anChart.width !== W || anChart.height !== H) { anChart.width = W; anChart.height = H; }
  const c = anChart.getContext('2d');
  c.clearRect(0, 0, W, H);
  const h = AN.hist;
  if (h.length < 2) return;
  const ev = [], al = [];
  for (let i = 1; i < h.length; i++) { const dt = Math.max(1e-9, h[i].t - h[i - 1].t); ev.push((h[i].e - h[i - 1].e) / dt); al.push((h[i].a - h[i - 1].a) / dt); }
  const mx = Math.max(1, ...ev, ...al), X = i => 2 * dpr + i / Math.max(1, ev.length - 1) * (W - 4 * dpr), Y = v => H - 4 * dpr - v / mx * (H - 10 * dpr);
  c.strokeStyle = 'rgba(238,243,244,.14)'; c.lineWidth = dpr; c.beginPath(); c.moveTo(0, H - 4 * dpr); c.lineTo(W, H - 4 * dpr); c.stroke();
  const line = (arr, col) => { c.strokeStyle = col; c.lineWidth = 1.6 * dpr; c.beginPath(); arr.forEach((v, i) => i ? c.lineTo(X(i), Y(v)) : c.moveTo(X(i), Y(v))); c.stroke(); };
  line(ev, '#8fe3cf'); line(al, '#ee4b0f');
}
function renderAnalytics(rows) {
  if (!anEl) return;
  anSample();
  const mm = Math.floor(simT / 60), ss = Math.floor(simT % 60);
  anSet('an-title', tr({ en: 'Live analytics', pt: 'Análise ao vivo' }));
  anSet('an-time', mm + ':' + String(ss).padStart(2, '0'));
  anSet('an-time-lbl', tr({ en: 'sim time', pt: 'tempo sim' }));
  anSet('an-events', String(BUS.events));
  anSet('an-events-lbl', tr({ en: 'events', pt: 'eventos' }));
  anSet('an-alerts', String(BUS.alerts));
  anSet('an-alerts-lbl', tr({ en: 'alerts', pt: 'alertas' }));
  anSet('an-labels', String(BUS.labels));
  anSet('an-labels-lbl', tr({ en: 'labels', pt: 'rótulos' }));
  anSet('an-beats', String(BUS.beats));
  anSet('an-beats-lbl', tr({ en: 'scenes run', pt: 'cenas corridas' }));
  /* longest unwatched / unvisited: match on the scene's English key, so the tile
     works in either language and stays silent on scenes that do not track it */
  const stale = (rows || []).find(([k]) => /unvisited|unwatched/i.test(k && typeof k === 'object' ? (k.en || '') : String(k)));
  anSet('an-stale', stale ? tr(stale[1]) : '–');
  anSet('an-stale-lbl', stale ? tr(stale[0]) : tr({ en: 'Longest unwatched', pt: 'Mais tempo sem vigia' }));
  anSet('an-note', tr({ en: 'Simulated session totals from the sim’s own event bus. Chart: events (mint) and alerts (coral) per second, last 2 minutes. Longest unwatched appears only on scenes that track it.', pt: 'Totais simulados da sessão, do próprio bus de eventos do simulador. Gráfico: eventos (verde) e alertas (coral) por segundo, últimos 2 minutos. O tempo sem vigia só aparece nas cenas que o medem.' }));
  anDraw();
}
function renderCaption() {
  if (!cur) return;
  $('#cap-sc').textContent = tr(cur.sc.name);
  const d = $('#cap-desc'); d.textContent = tr(cur.sc.desc); d.hidden = cur.i !== 0;
  $('#cap-title').textContent = tr(cur.title);
  $('#cap-text').textContent = tr(cur.text);
  $('#cap-note').textContent = tr(cur.note || UI.note);
  const dots = $('#dots'); dots.textContent = '';
  cur.sc.beats.forEach((b, i) => { const x = el('button', 'dot'); x.setAttribute('aria-label', tr(b.title)); x.setAttribute('aria-current', String(b === cur)); x.addEventListener('click', () => nav(b.id)); dots.appendChild(x); });
  $$('#tabs button').forEach(b => b.setAttribute('aria-current', String(planOpen ? b.dataset.go === 'plan' : b.dataset.go === cur.sc.id)));
  { const tb = $('#tabs'), ct = tb.querySelector('[aria-current=true]'); if (ct && tb.scrollWidth > tb.clientWidth) tb.scrollLeft = ct.offsetLeft - (tb.clientWidth - ct.offsetWidth) / 2; }
  renderControls(); renderRead();
}
function renderStatic() {
  document.documentElement.lang = lang === 'pt' ? 'pt-PT' : 'en';
  $('#brand-sub').textContent = tr(UI.sub);
  $$('[data-i18n]').forEach(e => { e.textContent = tr(UI[e.dataset.i18n]); });
  $$('[data-i18n-l]').forEach(e => { const t = tr(UI[e.dataset.i18nL]); e.setAttribute('aria-label', t); e.title = t; });
  $('#map-t').textContent = tr(UI.mapT); driveUI();
  $('#hud-b').textContent = tr({ en: '✓ Offline · ✓ On-board AI', pt: '✓ Offline · ✓ IA a bordo' });
  $('#pip-t').textContent = tr({ en: 'UAV-1 · drone camera', pt: 'UAV-1 · câmara do drone' });
  $$('#tabs button').forEach(b => { b.textContent = b.dataset.go === 'plan' ? tr(UI.plan) : b.dataset.go === 'planner' ? tr(UI.planner) : tr(SCN[b.dataset.go].name); });
  $('#prev').setAttribute('aria-label', tr(UI.prev)); $('#next').setAttribute('aria-label', tr(UI.next));
  $$('[data-lang]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  LBL.forEach(L => { L.sp.textContent = tr(L.text); });
  const p = $('#plan-body'); p.textContent = '';
  p.appendChild(el('h1', '', tr(PLAN.title))); p.appendChild(el('p', 'lede', tr(PLAN.lede))); stackBuild(p);
  const st = el('div', 'stack'); PLAN.stack.forEach(([n, d]) => { const c = el('div', 'layer'); c.appendChild(el('h2', '', n)); c.appendChild(el('p', '', tr(d))); st.appendChild(c); }); p.appendChild(st);
  const gr = el('div', 'grid'); PLAN.sec.forEach(([h, kind, items]) => { const s = el('section'); s.appendChild(el('h2', '', tr(h))); const l = el(kind); items.forEach(it => l.appendChild(el('li', '', tr(it)))); s.appendChild(l); gr.appendChild(s); }); p.appendChild(gr);
  hudText();
  renderCaption();
  PLN.staticText();
}

/* ---------- navigation ---------- */
const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
function buildScenario(sc) {
  sc.group = new T.Group(); scene.add(sc.group); G = sc.group; seed = sc.id.length * 977 + 13;
  sc.build(); G = null;
  terrainize(sc);
  if (sensor === 'thermal') swapThermal(sc.group, true);
}
function enterScenario(sc) {
  sc.group.visible = sensor !== 'lidar';
  scene.fog.density = sc.fog + wxFog(); setWet(weather === 'rain');
  shadowBounds(...sc.shadow);
  sceneLamps = sc.lamps || [];
  PER.g.visible = false; HOST.g.visible = false; D1.flying = false;
  sc.enter();
  applyTod();
  if (sensor === 'lidar') { lidarPrep(sc); lidarReset(); }
}
function openPlan(on) {
  if (on === planOpen) return;
  if (on && drive.on) driveExit();
  planOpen = on; planEl.hidden = !on; capEl.hidden = on; document.body.classList.toggle('planning', on);
  controls.autoRotate = on && !reduceMotion; pipOn = false;
  if (cur) {
    if (on) { if (active === pov) setPOV(false); detEl.style.display = 'none'; const o = cur.sc.overview; if (o) fly(o[0], o[1], 2.2); }
    else { if (cur.pov) setPOV(true); else if (cur.cam) fly(cur.cam[0], cur.cam[1], 1.8); }
  }
  $$('#tabs button').forEach(b => b.setAttribute('aria-current', String(on ? b.dataset.go === 'plan' : cur && b.dataset.go === cur.sc.id)));
  layout();
}
async function go(id) {
  if (busy) return;
  if (drive.on) driveExit();
  if (id.startsWith('planner')) {   /* on-demand planner over a twin site or a blank grid (q-planner.js) */
    const want = id.split('-')[1] || (cur ? cur.sc.id : 'port');
    if (planOpen) openPlan(false);
    if (want !== 'grid' && (!cur || cur.sc.id !== want)) { if (PLN.isOpen) PLN.close(); await go(want + '-1'); }
    if (location.hash.slice(1) === id) PLN.open(want); return;
  }
  if (PLN.isOpen) PLN.close();
  if (id === 'plan') { if (!cur) await go('port-1'); openPlan(true); return; }
  const b = ORDER.find(o => o.id === id) || ORDER.find(o => o.id === id + '-1') || ORDER[0];
  if (planOpen) openPlan(false);
  if (cur === b) return;
  busy = true;
  const change = !cur || cur.sc !== b.sc;
  if (cur) { cur.exit && cur.exit(); pipOn = false; spot.intensity = 0; beam.visible = false; detEl.style.display = 'none'; }
  if (change) {
    if (cur) { cur.sc.exit(); cur.sc.group.visible = false; }
    if (!b.sc.group) { loadEl.textContent = tr(UI.loading); loadEl.hidden = false; await nextFrame(); await nextFrame(); buildScenario(b.sc); loadEl.hidden = true; }
    cur = b; enterScenario(b.sc);
  }
  cur = b; beatT = 0; logLines = []; decideReady = false; decided = null; busBeat();
  setPOV(!!b.pov);
  b.enter && b.enter();
  setSensor(b.sensor || userSensor);
  if (b.pov) povUpdate(); else if (b.cam) fly(b.cam[0], b.cam[1], change ? 2.6 : 1.9);
  renderCaption(); layout();
  capEl.scrollTop = 0;
  busy = false;
  const want = location.hash.slice(1); if (want && want !== b.id && want !== b.sc.id) go(want);
}
function nav(id) { if (location.hash.slice(1) === id) go(id); else location.hash = id; }
function step(k) { if (!cur) return; const i = ORDER.indexOf(cur); nav(ORDER[(i + k + ORDER.length) % ORDER.length].id); }
function restartBeat() { if (!cur) return; cur.exit && cur.exit(); beatT = 0; logLines = []; decideReady = false; decided = null; pipOn = false; spot.intensity = 0; beam.visible = false; cur.enter && cur.enter(); renderCaption(); }
window.addEventListener('hashchange', () => go(location.hash.slice(1)));
$$('#tabs button').forEach(b => b.addEventListener('click', () => nav(b.dataset.go === 'plan' || b.dataset.go === 'planner' ? b.dataset.go : b.dataset.go + '-1')));
$('#prev').addEventListener('click', () => step(-1));
$('#next').addEventListener('click', () => step(1));
$('#plan-close').addEventListener('click', () => nav(cur ? cur.id : 'port-1'));
window.addEventListener('keydown', e => { if (PLN.isOpen || drive.on || (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) return; if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'Escape' && planOpen) nav(cur.id); });
$$('[data-tod]').forEach(b => b.addEventListener('click', () => { setTod(b.dataset.tod); $$('[data-tod]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
$$('[data-sensor]').forEach(b => b.addEventListener('click', () => { userSensor = b.dataset.sensor; setSensor(userSensor); renderControls(); }));
$$('[data-wx]').forEach(b => b.addEventListener('click', () => { weather = b.dataset.wx; $$('[data-wx]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); if (cur) scene.fog.density = cur.sc.fog + wxFog(); setWet(weather === 'rain'); rainLines.visible = weather === 'rain' && sensor !== 'lidar'; applyTod(); bakeEnv(); }));
$('#fullb').addEventListener('click', () => { const d = document; try { const p = d.fullscreenElement ? d.exitFullscreen() : d.documentElement.requestFullscreen(); if (p && p.catch) p.catch(() => toast(UI.nofull)); } catch (e) { toast(UI.nofull); } });
canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); loadEl.hidden = false; loadEl.textContent = tr(UI.lost); });
$$('[data-lang]').forEach(b => b.addEventListener('click', () => { lang = b.dataset.lang; try { localStorage.setItem('fsp-lang', lang); } catch (e) { /* storage unavailable */ } renderStatic(); }));
$('#viewb').addEventListener('click', () => { const v = $('#view'); const on = !v.classList.contains('open'); v.classList.toggle('open', on); $('#viewb').setAttribute('aria-expanded', String(on)); });
$('#cap-min').addEventListener('click', () => { const on = !capEl.classList.contains('min'); capEl.classList.toggle('min', on); $('#cap-min').setAttribute('aria-expanded', String(!on)); });

/* ---------- layout, render, loop ---------- */
function layout() {
  W = Math.max(1, stage.clientWidth); H = Math.max(1, stage.clientHeight);
  renderer.setSize(W, H, false); composer.setSize(W, H);
  let ox = 0, oy = 0;
  if (!planOpen && !capEl.hidden) {
    const r = capEl.getBoundingClientRect();
    if (mq.matches) { const top = $('#top').getBoundingClientRect().bottom; oy = H / 2 - (top + (H - r.height)) / 2; }
    else ox = -Math.min(200, (r.width + 20) / 2);
  }
  for (const c of [cam, pov]) { c.aspect = W / H; if (ox || oy) c.setViewOffset(W, H, ox, oy, W, H); else c.clearViewOffset(); c.updateProjectionMatrix(); }
  pov.fov = POVCFG.hfov ? 2 * Math.atan(Math.tan(POVCFG.hfov * Math.PI / 360) / (W / H)) * 180 / Math.PI : (W / H < 1 ? 70 : 56); pov.updateProjectionMatrix();
}
const layoutObserver = new ResizeObserver(() => layout());
layoutObserver.observe(stage); layoutObserver.observe(capEl);
function render() {
  if (MAPV.want && cur && !busy) mapSnap();
  rpass.camera = active; if (gtao) gtao.camera = active;
  lookBegin(); composer.render(); lookEnd();
  pipEl.style.display = pipOn ? 'block' : 'none';
  if (pipOn) {
    const r = pipEl.getBoundingClientRect(), s = stage.getBoundingClientRect();
    const x = r.left - s.left + 1, y = s.bottom - r.bottom + 1, w = r.width - 2, h = r.height - 2;
    if (w > 20 && h > 10) {
      dcam.aspect = w / h; dcam.updateProjectionMatrix();
      renderer.shadowMap.autoUpdate = false; renderer.setScissorTest(true); renderer.setScissor(x, y, w, h); renderer.setViewport(x, y, w, h);
      renderer.render(scene, dcam);
      renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H); renderer.shadowMap.autoUpdate = true;
    }
  }
}
function setDpr(v) { dpr = v; renderer.setPixelRatio(v); composer.setPixelRatio(v); layout(); }
const clock = new T.Clock();
let rt = 0, perfT = 0, perfN = 0, perfAcc = 0, started = false;
function loop() {
  requestAnimationFrame(loop);
  const raw = clock.getDelta(), dt = Math.min(raw, .05);
  if (PLN.isOpen) { PLN.tick(dt); return; }   /* the planner is 2D: the 3D view rests while it is open */
  simT += dt; beatT += dt;
  if (todK < 1) { todK = Math.min(1, todK + dt / 1.4); lerpTod(ease(todK)); if (todK >= 1) bakeEnv(); }
  tweenStep(dt);
  if (!tw.on && active === cam && !drive.on) controls.update(dt);
  if (cur && !busy) {
    if (sensor === 'thermal') thU.uFog.value = scene.fog.density * .45;
    if ((!cur.ctrl || drive.on) && !(drive.on && drive.who === 'R1')) cur.sc.ambient(dt);
    if (cur.sc.tick) cur.sc.tick(dt);
    if (cur.update && !drive.on) cur.update(dt, beatT);
    if (drive.on) driveStep(dt);
    if (cur.sc.seaU) { cur.sc.seaU.value = simT; cur.sc.seaMat.normalMap.offset.set(simT * .004, simT * .0025); }
  }
  if (active === pov) povUpdate();
  worldStep(dt); landStep(dt);
  R1.lidar.rotation.y += dt * 9; R2.lidar.rotation.y += dt * 9;
  for (const d of [D1, HOST]) if (d.g.visible) d.blades.forEach((b, i) => { b.rotation.y += (d.flying || d === HOST ? 70 : 0) * dt * (i % 2 ? 1 : -1); });
  blinkers.forEach((b, i) => { b.visible = Math.sin(simT * 2.2 + i * 1.3) > .25; });
  ringsStep(dt);
  if (sensor === 'lidar' && cur && !busy) lidarStep(cur.sc === SCN.forest && cur.i === 0 ? SCN.forest.smokeK : weather === 'fog' ? .25 : 0);
  if (rainLines.visible) { rainU.uT.value = simT; rainU.uCam.value.copy(active.position); }
  skyG.position.copy(active.position);
  finish.uniforms.uTime.value = simT % 100;
  updateLabels(); audioStep(); mapStep(dt); busTick(dt); realStep(dt); reflectStep();
  if ((rt += dt) > .25) { rt = 0; renderRead(); driveTel(); }
  render();
  if (!started) { started = true; loadEl.hidden = true; }
  if (raw < .25) { perfAcc += raw; perfN++; perfT += raw; }
  if (perfT > 2.5) {
    const avg = perfAcc / perfN;
    if (avg > 1 / 38 && dpr > 1) setDpr(Math.max(1, dpr - .25));
    else if (avg > 1 / 34 && gtao && gtao.enabled) { aoKilled = true; gtao.enabled = false; }
    else if (avg < 1 / 57 && dpr < DPR_MAX) setDpr(Math.min(DPR_MAX, dpr + .25));
    perfT = perfAcc = perfN = 0;
  }
}

/* ---------- init ---------- */
setTod('night', true);
$$('[data-tod]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.tod === 'night')));
$$('[data-wx]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.wx === 'clear')));
const rl = (t, r, sc, notIn) => { const L = label(t, r.g, sc, 'small', r === D1 ? 1.4 : r === HUM ? 1.7 : 2.7); L.notPov = r === R1; L.notIn = notIn; L.robot = true; return L; };
rl('UGV-1', R1, ['port*', 'energy*', 'forest*', 'airbase*', 'lab*'], ['port-4', 'airbase-4', 'lab-1']); rl('UGV-2', R2, ['airbase*', 'lab-5'], ['airbase-4']); rl('G1', HUM, ['lab-5']); rl('UAV-1', D1, ['port*', 'energy*', 'forest*', 'airbase*', 'lab*']);
renderStatic(); layout();
go(location.hash.slice(1) || 'port-1').then(() => { loop(); });
