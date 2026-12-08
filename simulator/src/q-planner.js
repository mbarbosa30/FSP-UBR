/* ---------- On-demand planner: draw a site, ask for a recommendation, rehearse it, assist it ----------
   UI over FPP (p-plan.js). Base maps are the twin's own sites (a top-down render plus an occupancy grid cast from the
   3D geometry) or a blank generic grid. No map tiles, no uploads: plans and operator logs are downloaded as files. */
const PLN = (() => {
  const Lx = (en, pt) => ({ en, pt });
  const SITES = ['port', 'energy', 'forest', 'airbase', 'lab'];
  const PCOL = { protect: '#ff8f7f', watch: '#e9b48d', prevent: '#86aef0', care: '#ecebe7' };
  const PT = { protect: 'Proteger', watch: 'Vigiar', prevent: 'Prevenir', care: 'Cuidar' };
  const RCOL = ['#ecebe7', '#e9b48d', '#86aef0', '#e59cf0', '#ffb36b', '#b8e986', '#7fd6ff', '#ff8f7f'];
  const FAM_PT = { unseen_layout: 'O teu traçado', weather: 'Degradação por tempo', sensor_fault: 'Falha de sensor', comms_loss: 'Perda de comunicações', distraction: 'Distração', low_battery: 'Troca com bateria baixa' };
  const st = {
    open: false, base: 'grid', mode: 'quick', tool: 'perimeter', preset: 'protect', importance: 4, closed: false,
    plan: null, cursor: [120, 120], hover: null, rec: null, mine: null, chosen: 'recommended', busy: false,
    horizon: 120, recent: 15, family: 'unseen_layout', speed: 60, playing: false, P: null, logSeen: 0, assisted: true,
    prompt: null, records: [], pending: [], sel: -1, takeover: null, routesOk: {}, live: [], snap: null, mapImg: null, status: ''
  };
  let root, cv, cx, panel, live;
  const fmt = (x, d = 0) => x == null ? '–' : (+x).toFixed(d);
  const pct = x => x == null ? '–' : Math.round(x * 100) + '%';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const t_ = o => esc(tr(o));
  const famT = f => lang === 'pt' ? FAM_PT[f] : FPP.FAMILIES[f].title;
  const presetT = p => lang === 'pt' ? PT[p] : FPP.PRESETS[p].name;

  function blankPlan(base, W) { return { map: { base, width_m: W, height_m: W, blocked: [] }, ground: 'paving', perimeter: [], key_spots: [], docks: [], fleet: [{ type: 'rover', count: 2 }, { type: 'overwatch', count: 0 }, { type: 'drone', count: 0 }] }; }
  function say(msg) { st.status = tr(msg); if (live) { live.textContent = ''; setTimeout(() => { live.textContent = st.status; }, 30); } const s = root && root.querySelector('.pl-status'); if (s) s.textContent = st.status; }

  /* ---------- base maps ---------- */
  function twinBase(id) {
    const [cxm, czm, s] = MAPR[id]; const plan = blankPlan(id, s);
    try {   /* occupancy from the twin's own geometry: a downward ray per 5 m cell; buildings, containers, tanks, glass and water block */
      lidarPrep(cur.sc); const sc = cur.sc, G = Math.ceil(s / FPP.CFG.cell_m), o = new T.Vector3(), d = new T.Vector3(0, -1, 0), ray = new T.Raycaster(); ray.firstHitOnly = true; ray.far = 200;
      if (sc.bvh) for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
        o.set(cxm - s / 2 + (x + .5) * FPP.CFG.cell_m, 120, czm - s / 2 + (y + .5) * FPP.CFG.cell_m); ray.set(o, d);
        const h = ray.intersectObject(sc.bvh, false)[0]; if (!h) continue; const cls = sc.bvh.geometry.attributes.cls.getX(h.face.a);
        if (cls === 8 || ([2, 9, 10, 11].includes(cls) && h.point.y > 1.6)) plan.map.blocked.push(y * G + x);
      }
    } catch (e) { /* geometry not ready: plan on an open map */ }
    try { if (!MAPV.snap[mapKey()]) mapSnap(); st.mapImg = MAPV.snap[mapKey()] || null; } catch (e) { st.mapImg = null; }
    return plan;
  }
  function setBase(id) {
    stopLive(); st.base = id; st.rec = null; st.mine = null; st.closed = false; st.prompt = null;
    st.plan = id === 'grid' ? blankPlan('grid', 240) : twinBase(id); if (id === 'grid') st.mapImg = null;
    st.cursor = [st.plan.map.width_m / 2, st.plan.map.width_m / 2]; st.snap = null; renderAll(); draw();
    say(id === 'grid' ? Lx('Base map: blank grid, 240 m, nothing blocked.', 'Mapa base: grelha vazia, 240 m, nada bloqueado.') : Lx(`Base map: ${tr(SCN[id].name)}, ${st.plan.map.width_m} m. ${st.plan.map.blocked.length} blocked cells taken from the twin.`, `Mapa base: ${tr(SCN[id].name)}, ${st.plan.map.width_m} m. ${st.plan.map.blocked.length} células bloqueadas tiradas do twin.`));
  }

  /* ---------- open / close ---------- */
  function open(id) {
    build(); st.open = true; root.hidden = false; document.body.classList.add('planner');
    $$('#tabs button').forEach(b => b.setAttribute('aria-current', String(b.dataset.go === 'planner')));
    const want = SITES.includes(id) ? id : id === 'grid' ? 'grid' : st.plan ? st.base : 'grid';
    if (!st.plan || want !== st.base) setBase(want); else { renderAll(); draw(); }
    setTimeout(() => { const h = root.querySelector('h1'); if (h) h.focus({ preventScroll: true }); }, 50);
  }
  function close() { if (!st.open) return; st.open = false; st.playing = false; root.hidden = true; document.body.classList.remove('planner'); }

  /* ---------- DOM ---------- */
  function build() {
    if (root) return;
    root = document.createElement('section'); root.id = 'planner'; root.hidden = true; root.setAttribute('aria-labelledby', 'pl-h');
    root.innerHTML = `<div class="pl-map"><canvas id="pl-c" tabindex="0" role="application"></canvas><p class="pl-hint" id="pl-hint"></p></div><div class="pl-side glass" id="pl-side"></div><div class="sr" aria-live="polite" id="pl-live"></div>`;
    document.body.appendChild(root); cv = root.querySelector('#pl-c'); cx = cv.getContext('2d'); panel = root.querySelector('#pl-side'); live = root.querySelector('#pl-live');
    cv.addEventListener('click', e => { const p = toMap(e); if (p) act(p, e); });
    cv.addEventListener('mousemove', e => { st.hover = toMap(e); if (!st.playing) draw(); });
    cv.addEventListener('keydown', onKey);
    panel.addEventListener('click', onPanel); panel.addEventListener('change', onPanel);
    new ResizeObserver(() => draw()).observe(root.querySelector('.pl-map'));
  }
  function toMap(e) { const r = cv.getBoundingClientRect(), W = st.plan.map.width_m; const x = (e.clientX - r.left) / r.width * W, y = (e.clientY - r.top) / r.height * W; return x >= 0 && y >= 0 && x <= W && y <= W ? [x, y] : null; }
  function keepFocus(fn) { const a = document.activeElement, k = a && a.dataset ? a.dataset.k : null; fn(); if (k) { const b = panel.querySelector(`[data-k="${k}"]`); if (b) b.focus({ preventScroll: true }); } }

  function renderAll() { keepFocus(() => { panel.innerHTML = head() + setup() + results() + rehearsal() + ops() + notes(); }); hint(); }
  const btn = (k, label, o = {}) => `<button data-k="${k}" data-act="${o.act || k}"${o.v != null ? ` data-v="${esc(o.v)}"` : ''}${o.pressed != null ? ` aria-pressed="${o.pressed}"` : ''}${o.dis ? ' disabled' : ''}${o.cls ? ` class="${o.cls}"` : ''}${o.title ? ` title="${esc(o.title)}"` : ''}>${label}</button>`;
  function head() {
    return `<h1 id="pl-h" tabindex="-1">${t_(Lx('Plan a site on demand', 'Planear um local a pedido'))} <span class="tag sim">SIM</span></h1>
<p class="lede">${t_(Lx('Drop a point, pick what it needs (protect, watch, prevent, care) and how much it matters, then Recommend. Or draw the perimeter, key spots, docks and robots yourself. The planner proposes a fleet, docks and routes, rehearses them in simulation across the same scenario families the patrol trainer uses, and lets an operator step in. Everything here is simulated; parameters marked assumed wait for field data.',
      'Põe um ponto, escolhe o que precisa (proteger, vigiar, prevenir, cuidar) e a importância, e carrega em Recomendar. Ou desenha tu o perímetro, os pontos-chave, as bases de carga e os robôs. O planeador propõe frota, bases e rotas, ensaia-os em simulação com as mesmas famílias de cenários do treino de patrulha e deixa um operador intervir. Tudo aqui é simulado; os parâmetros marcados como assumidos esperam dados de campo.'))}</p>
<p class="pl-status" role="status">${esc(st.status)}</p>`;
  }
  function setup() {
    const p = st.plan, quick = st.mode === 'quick';
    const bases = ['grid', ...SITES].map(id => btn('base-' + id, id === 'grid' ? t_(Lx('Blank grid', 'Grelha vazia')) : t_(SCN[id].name), { act: 'base', v: id, pressed: st.base === id })).join('');
    const presets = Object.keys(FPP.PRESETS).map(k => btn('pre-' + k, `<i style="background:${PCOL[k]}"></i>${esc(presetT(k))}`, { act: 'preset', v: k, pressed: st.preset === k, title: FPP.PRESETS[k].what })).join('');
    const imps = [1, 2, 3, 4, 5].map(i => btn('imp-' + i, String(i), { act: 'imp', v: i, pressed: st.importance === i })).join('');
    const tools = [['perimeter', Lx('Perimeter', 'Perímetro')], ['key', Lx('Key spot', 'Ponto-chave')], ['dock', Lx('Dock', 'Base de carga')], ['erase', Lx('Erase', 'Apagar')]].map(([k, l]) => btn('tool-' + k, t_(l), { act: 'tool', v: k, pressed: st.tool === k })).join('');
    const fleet = Object.entries(FPP.TYPES).map(([k, T0]) => { const f = p.fleet.find(x => x.type === k) || { count: 0 }; return `<label class="pl-fl"><span><b>${esc(T0.name)}</b>${T0.trainer ? '' : ' <span class="tag asm">' + t_(Lx('planner only', 'só planeador')) + '</span>'}<small>${esc(T0.what)}</small></span><input type="number" min="0" max="6" value="${f.count}" data-k="n-${k}" data-act="count" data-v="${k}" aria-label="${esc(T0.name)} count"></label>`; }).join('');
    const keys = p.key_spots.map((k, i) => `<li><i style="background:${PCOL[k.preset]}"></i>${esc(k.id)} · <select data-k="kp-${i}" data-act="kpreset" data-v="${i}" aria-label="${esc(k.id)} preset">${Object.keys(FPP.PRESETS).map(q => `<option value="${q}"${q === k.preset ? ' selected' : ''}>${esc(presetT(q))}</option>`).join('')}</select> <select data-k="ki-${i}" data-act="kimp" data-v="${i}" aria-label="${esc(k.id)} importance">${[1, 2, 3, 4, 5].map(q => `<option${q === k.importance ? ' selected' : ''}>${q}</option>`).join('')}</select> ${btn('kdel-' + i, '×', { act: 'kdel', v: i, title: 'Remove ' + k.id })}</li>`).join('');
    return `<section class="pl-sec"><h2>1 · ${t_(Lx('Base map', 'Mapa base'))}</h2><div class="pl-seg wrap" role="group" aria-label="Base map">${bases}</div>
<p class="note">${t_(Lx('Twin maps are the simulated sites seen from above; buildings, containers and water are blocked automatically. No real places.', 'Os mapas do twin são os locais simulados vistos de cima; edifícios, contentores e água ficam bloqueados automaticamente. Nenhum local real.'))}</p></section>
<section class="pl-sec"><h2>2 · ${t_(Lx('What to look after', 'O que guardar'))}</h2>
<div class="pl-seg" role="group" aria-label="Mode">${btn('m-quick', t_(Lx('Quick: one point', 'Rápido: um ponto')), { act: 'mode', v: 'quick', pressed: quick })}${btn('m-full', t_(Lx('Draw it all', 'Desenhar tudo')), { act: 'mode', v: 'full', pressed: !quick })}</div>
<div class="pl-lab">${t_(Lx('Preset', 'Predefinição'))}</div><div class="pl-seg wrap" role="group" aria-label="Preset">${presets}</div><p class="note">${esc(FPP.PRESETS[st.preset].what)}</p>
<div class="pl-lab">${t_(Lx('Importance', 'Importância'))}</div><div class="pl-seg" role="group" aria-label="Importance 1 to 5">${imps}</div>
${quick ? `<p class="note">${t_(Lx('Click the map (or move the cross with the arrow keys and press Enter) to drop the point. A perimeter is drawn around it, larger for higher importance.', 'Clica no mapa (ou move a cruz com as setas e carrega Enter) para pôr o ponto. É desenhado um perímetro à volta, maior para importância mais alta.'))}</p>` :
      `<div class="pl-lab">${t_(Lx('Tool', 'Ferramenta'))}</div><div class="pl-seg wrap" role="group" aria-label="Drawing tool">${tools}</div>
${st.tool === 'perimeter' ? `<div class="pl-row">${btn('pclose', t_(Lx('Close perimeter', 'Fechar perímetro')), { act: 'pclose', dis: p.perimeter.length < 3 || st.closed })}${btn('pundo', t_(Lx('Undo point', 'Desfazer ponto')), { act: 'pundo', dis: !p.perimeter.length })}${btn('pclear', t_(Lx('Clear', 'Limpar')), { act: 'pclear' })}</div>` : ''}
<ul class="pl-keys">${keys || `<li class="note">${t_(Lx('No key spots yet.', 'Ainda sem pontos-chave.'))}</li>`}</ul>
<p class="note">${p.docks.length} ${t_(Lx('docks placed', 'bases colocadas'))}. ${t_(Lx('Leave docks empty and Recommend places them.', 'Sem bases, o Recomendar coloca-as.'))}</p>
<div class="pl-lab">${t_(Lx('Robots (for Rehearse my fleet)', 'Robôs (para Ensaiar a minha frota)'))}</div>${fleet}
<label class="pl-inl">${t_(Lx('Ground', 'Piso'))} <select data-k="ground" data-act="ground">${Object.keys(FPP.CFG.surfaces).map(g => `<option${g === p.ground ? ' selected' : ''}>${g}</option>`).join('')}</select> <span class="tag asm">${t_(Lx('assumed', 'assumido'))}</span></label>`}
<div class="pl-row">
<label class="pl-inl">${t_(Lx('Rehearse', 'Ensaiar'))} <select data-k="hz" data-act="horizon">${[60, 120, 240].map(m => `<option value="${m}"${m === st.horizon ? ' selected' : ''}>${m} min</option>`).join('')}</select></label>
<label class="pl-inl">${t_(Lx('Seen within', 'Visto nos últimos'))} <select data-k="rw" data-act="recent">${[5, 10, 15, 30].map(m => `<option value="${m}"${m === st.recent ? ' selected' : ''}>${m} min</option>`).join('')}</select></label></div>
<div class="pl-row">${btn('rec', t_(Lx('Recommend', 'Recomendar')), { act: 'recommend', cls: 'pri', dis: st.busy || !ready() })}${st.mode === 'full' ? btn('mine', t_(Lx('Rehearse my fleet', 'Ensaiar a minha frota')), { act: 'mine', dis: st.busy || !ready() || !p.fleet.some(f => f.count) }) : ''}${btn('exp', t_(Lx('Download plan (JSON)', 'Descarregar plano (JSON)')), { act: 'export', dis: !ready() })}</div></section>`;
  }
  const ready = () => st.plan && st.plan.key_spots.length + (st.closed ? 1 : 0) > 0;
  function options() { const o = st.rec ? st.rec.options.slice() : []; if (st.mine) o.push(st.mine); return o; }
  function chosen() { return options().find(o => o.tag === st.chosen) || options()[0] || null; }
  function results() {
    if (!st.rec && !st.mine) return '';
    const O = options(), C = chosen(), tg = FPP.TARGETS;
    const rows = O.map(o => `<tr${o === C ? ' class="on"' : ''}><th scope="row">${btn('opt-' + o.tag, esc(o.tag), { act: 'choose', v: o.tag, pressed: o === C })}</th><td>${esc(o.label)}</td><td>${pct(o.overall.perimeter_recent_share)}</td><td>${pct(o.overall.key_over_share)}</td><td>${pct(o.overall.detect_rate)}</td><td>${fmt(o.overall.wh_per_h)}</td><td>${fmt(o.overall.false_alerts_per_h, 1)}</td></tr>`).join('');
    const fam = C ? FPP.FAMILY_NAMES.map(f => { const v = C.families[f]; if (!v) return ''; const ci = v.detect_ci95 ? ` <small>[${pct(v.detect_ci95[0])}–${pct(v.detect_ci95[1])}]</small>` : ''; const extra = f === 'distraction' && v.key_caught_share != null ? `<br><small>${t_(Lx('key-spot approach caught', 'aproximação ao ponto apanhada'))} ${pct(v.key_caught_share)}</small>` : '';
      return `<tr><th scope="row" title="${esc(FPP.FAMILIES[f].what)}">${esc(famT(f))}</th><td>${pct(v.detect_rate)}${ci}${extra}</td><td>${v.ttd_median_s == null ? '–' : fmt(v.ttd_median_s / 60, 1) + ' min'}</td><td>${pct(v.perimeter_recent_share)}</td><td>${pct(v.key_over_share)}<br><small>max ${fmt(v.key_gap_max_s / 60)} min</small></td><td>${fmt(v.wh_per_h)}</td><td>${fmt(v.false_alerts_per_h, 1)}</td><td>${v.stranded}</td></tr>`; }).join('') : '';
    const rt = st.rec && C && C.tag === st.rec.recommended.tag ? Object.keys(st.rec.routes).map(id => `<li><i style="background:${RCOL[(+id.split('-')[1] - 1) % RCOL.length]}"></i>${esc(id)}: ${st.rec.routes[id].length} ${t_(Lx('waypoints', 'pontos'))} ${btn('ra-' + id, t_(Lx('Approve', 'Aprovar')), { act: 'route', v: id + '|1', pressed: st.routesOk[id] === true })}${btn('rr-' + id, t_(Lx('Reject', 'Rejeitar')), { act: 'route', v: id + '|0', pressed: st.routesOk[id] === false })}</li>`).join('') : '';
    return `<section class="pl-sec"><h2>3 · ${t_(Lx('Recommendation', 'Recomendação'))} <span class="tag sim">SIM</span></h2>
${st.rec ? `<p class="note">${t_(Lx(`Screened ${st.rec.screened.length} fleets on your layout, then rehearsed the best three across all six scenario families (${st.rec.options[0].families.unseen_layout.episodes} runs each, ${st.horizon} min, night from 90 min in where the rehearsal runs that long) in ${(st.rec.ms / 1000).toFixed(1)} s.${st.rec.docks_placed ? ' Docks were placed by the planner.' : ''}`, `Testou ${st.rec.screened.length} frotas no teu traçado e ensaiou as três melhores nas seis famílias de cenários (${st.rec.options[0].families.unseen_layout.episodes} corridas cada, ${st.horizon} min, noite a partir dos 90 min quando o ensaio chega lá) em ${(st.rec.ms / 1000).toFixed(1)} s.${st.rec.docks_placed ? ' As bases foram colocadas pelo planeador.' : ''}`))}</p>` : ''}
${chart(O, C)}
<div class="pl-tw"><table class="pl-t"><caption class="sr">Fleet options</caption><thead><tr><th scope="col">${t_(Lx('Option', 'Opção'))}</th><th scope="col">${t_(Lx('Fleet', 'Frota'))}</th><th scope="col">${t_(Lx(`Fence seen ≤${st.recent} min`, `Vedação vista ≤${st.recent} min`))}</th><th scope="col">${t_(Lx('Key spots over target', 'Pontos-chave acima do alvo'))}</th><th scope="col">${t_(Lx('Detected', 'Detetados'))}</th><th scope="col">Wh/h</th><th scope="col" title="false alerts per hour">FA/h</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="note">${t_(Lx(`Targets (assumed, not claims): fence seen ≥${pct(tg.perimeter_recent_share)}, key spots over their revisit target ≤${pct(tg.key_over_share)} of the time, ≥${pct(tg.detect_rate)} of intruders detected, nobody stranded.`, `Alvos (assumidos, não afirmações): vedação vista ≥${pct(tg.perimeter_recent_share)}, pontos-chave acima do alvo ≤${pct(tg.key_over_share)} do tempo, ≥${pct(tg.detect_rate)} dos intrusos detetados, nenhum robô parado sem bateria.`))}</p>
${C ? `<h3>${esc(C.label)}: ${t_(Lx('by scenario family', 'por família de cenário'))} <span class="tag sim">SIM</span></h3><div class="pl-tw"><table class="pl-t"><caption class="sr">Indicators by scenario family</caption><thead><tr><th scope="col">${t_(Lx('Family', 'Família'))}</th><th scope="col">${t_(Lx('Detected [95%]', 'Detetados [95%]'))}</th><th scope="col">${t_(Lx('Time to detect', 'Tempo até detetar'))}</th><th scope="col">${t_(Lx('Fence seen', 'Vedação vista'))}</th><th scope="col">${t_(Lx('Key gaps', 'Falhas nos pontos'))}</th><th scope="col">Wh/h</th><th scope="col">FA/h</th><th scope="col">${t_(Lx('Stranded', 'Sem bateria'))}</th></tr></thead><tbody>${fam}</tbody></table></div>` : ''}
${rt ? `<h3>${t_(Lx('Suggested patrol loops', 'Rotas de patrulha sugeridas'))}</h3><p class="note">${t_(Lx('Approve a loop and that rover follows it in the rehearsal; rejected or undecided rovers keep the adaptive patrol. Each choice is logged.', 'Aprova uma rota e esse rover segue-a no ensaio; os rejeitados ou por decidir mantêm a patrulha adaptativa. Cada escolha fica registada.'))}</p><ul class="pl-keys">${rt}</ul>` : ''}</section>`;
  }
  /* efficiency vs coverage: energy per hour (x) against fence seen recently (y); every screened fleet faint, the options labelled */
  function chart(O, C) {
    const all = (st.rec ? st.rec.screened.map(x => x.overall) : []).concat(O.map(o => o.overall)); if (!all.length) return '';
    const W = 400, H = 230, m = { l: 46, r: 14, t: 14, b: 40 }, xs = all.map(o => o.wh_per_h || 0), xmax = Math.max(50, ...xs) * 1.1;
    const X = v => m.l + (v / xmax) * (W - m.l - m.r), Y = v => H - m.b - v * (H - m.t - m.b);
    const faint = st.rec ? st.rec.screened.map(x => `<circle cx="${X(x.overall.wh_per_h).toFixed(1)}" cy="${Y(x.overall.perimeter_recent_share).toFixed(1)}" r="3.2" class="dim"><title>${esc(x.label)}</title></circle>`).join('') : '';
    const pts = O.map((o, i) => { const x = X(o.overall.wh_per_h), y = Y(o.overall.perimeter_recent_share), r = 5 + 9 * (o.overall.detect_rate || 0); return `<g class="opt${o === C ? ' on' : ''}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}"/><text x="${(x + r + 4).toFixed(1)}" y="${(y + 4 - (i % 2) * 2).toFixed(1)}">${esc(o.tag)}</text></g>`; }).join('');
    const ticks = [0, .25, .5, .75, 1].map(v => `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${v * 100}%</text>`).join('');
    const xt = [0, .5, 1].map(f => `<text x="${X(xmax * f / 1.1)}" y="${H - m.b + 16}" text-anchor="middle">${Math.round(xmax * f / 1.1)}</text>`).join('');
    const tgt = `<line x1="${m.l}" x2="${W - m.r}" y1="${Y(FPP.TARGETS.perimeter_recent_share)}" y2="${Y(FPP.TARGETS.perimeter_recent_share)}" class="tgt"/><text x="${W - m.r}" y="${Y(FPP.TARGETS.perimeter_recent_share) - 5}" text-anchor="end" class="tt">target (assumed)</text>`;
    return `<figure class="pl-ch"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t_(Lx('Efficiency against coverage for each fleet: energy per hour across, share of fence seen recently up, dot size is the share of intruders detected.', 'Eficiência contra cobertura de cada frota: energia por hora na horizontal, parte da vedação vista recentemente na vertical, o tamanho do ponto é a parte dos intrusos detetados.'))}">${ticks}${xt}${tgt}${faint}${pts}<text x="${(W + m.l) / 2}" y="${H - 6}" text-anchor="middle">${t_(Lx('energy, Wh per hour (lower is leaner)', 'energia, Wh por hora (menos é mais leve)'))}</text><text transform="translate(12 ${(H - m.b) / 2}) rotate(-90)" text-anchor="middle">${t_(Lx('fence seen', 'vedação vista'))}</text></svg>
<figcaption>${t_(Lx(`Efficiency vs coverage, SIM. Up and left is better; bigger dots detect more. Grey dots are every fleet the planner screened.`, `Eficiência vs cobertura, SIM. Para cima e para a esquerda é melhor; pontos maiores detetam mais. Os cinzentos são todas as frotas testadas.`))}</figcaption></figure>`;
  }
  function rehearsal() {
    if (!st.rec && !st.mine) return '';
    const P = st.P, C = chosen(), fams = FPP.FAMILY_NAMES.map(f => `<option value="${f}"${f === st.family ? ' selected' : ''}>${esc(famT(f))}</option>`).join('');
    const liveBtns = Object.keys(FPP.LIVE).map(k => btn('ev-' + k, t_({ rain: Lx('Rain', 'Chuva'), wind: Lx('Wind', 'Vento'), camera_blind: Lx('Sensor fault', 'Falha de sensor'), comms_loss: Lx('Comms loss', 'Perda de comunicações'), decoy: Lx('Distraction cue', 'Pista de distração'), low_battery: Lx('Low battery', 'Bateria baixa') }[k]), { act: 'live', v: k, dis: !P, title: FPP.LIVE[k] })).join('');
    return `<section class="pl-sec"><h2>4 · ${t_(Lx('Rehearse it live', 'Ensaiar ao vivo'))} <span class="tag sim">SIM</span></h2>
<p class="note">${t_(Lx(`Runs ${C ? esc(C.label) : ''} on your map, minute by minute. Pick a scenario family to script its events, or trigger them yourself while it runs.`, `Corre ${C ? esc(C.label) : ''} no teu mapa, minuto a minuto. Escolhe uma família de cenário para programar os eventos, ou dispara-os tu durante o ensaio.`))}</p>
<div class="pl-row"><label class="pl-inl">${t_(Lx('Scenario', 'Cenário'))} <select data-k="fam" data-act="family">${fams}</select></label>
<label class="pl-inl">${t_(Lx('Speed', 'Velocidade'))} <select data-k="spd" data-act="speed">${[10, 30, 60, 120, 300].map(v => `<option value="${v}"${v === st.speed ? ' selected' : ''}>${v}x</option>`).join('')}</select></label></div>
<p class="note">${esc(FPP.FAMILIES[st.family].what)}</p>
<div class="pl-row">${btn('play', P && st.playing ? t_(Lx('Pause', 'Pausa')) : P && !P.done() ? t_(Lx('Resume', 'Retomar')) : t_(Lx('Start rehearsal', 'Começar ensaio')), { act: 'play', cls: 'pri' })}${btn('reset', t_(Lx('Restart', 'Recomeçar')), { act: 'restart', dis: !P })}${btn('stop', t_(Lx('Stop and edit the plan', 'Parar e editar o plano')), { act: 'stop', dis: !P })}</div>
<div class="pl-lab">${t_(Lx('Trigger now', 'Disparar agora'))}</div><div class="pl-seg wrap" role="group" aria-label="Trigger a scenario event">${liveBtns}</div>
<ul class="pl-evs">${st.live.slice(-4).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
${kpiHTML()}
${P ? `<ul class="pl-robots">${robotsHTML()}</ul>` : ''}</section>`;
  }
  function kpiHTML() {
    const P = st.P; if (!P) return ''; const sm = P.summary();
    return `<div class="pl-kpi"><div><b>${fmt(P.t / 60)}</b><span>${t_(Lx('sim minutes', 'minutos sim'))}</span></div><div><b>${pct(sm.perimeter_recent_share)}</b><span>${t_(Lx('fence seen', 'vedação vista'))}</span></div><div><b>${sm.detected}/${sm.intruders}</b><span>${t_(Lx('detected', 'detetados'))}</span></div><div><b>${fmt(sm.wh_per_h)}</b><span>Wh/h</span></div><div><b>${fmt(sm.false_alerts_per_h, 1)}</b><span>${t_(Lx('false alerts/h', 'falsos alertas/h'))}</span></div></div>`;
  }
  function robotsHTML() {
    const P = st.P; return P.robots.map((R, i) => `<li>${btn('sel-' + i, `<i style="background:${RCOL[i % RCOL.length]}"></i>${i + 1} · ${esc(R.id)}`, { act: 'select', v: i, pressed: st.sel === i })} <span>${R.stranded ? t_(Lx('stranded', 'sem bateria')) : esc(R.why || '')} · ${Math.round(R.bat / R.cap * 100)}%${st.takeover && st.takeover.i === i ? ' · <b>' + t_(Lx('operator', 'operador')) + '</b>' : ''}</span></li>`).join('');
  }
  function ops() {
    if (!st.rec && !st.mine) return '';
    const pr = st.prompt, sel = st.P && st.sel >= 0 ? st.P.robots[st.sel] : null;
    return `<section class="pl-sec" aria-labelledby="pl-ops"><h2 id="pl-ops">5 · ${t_(Lx('Assisted surveillance', 'Vigilância assistida'))}</h2>
<label class="pl-inl"><input type="checkbox" data-k="asst" data-act="assisted"${st.assisted ? ' checked' : ''}> ${t_(Lx('Ask me when the robots are unsure', 'Perguntar-me quando os robôs têm dúvidas'))}</label>
${pr ? `<div class="pl-prompt" role="alertdialog" aria-labelledby="pl-q"><p id="pl-q"><b>${t_(Lx('Uncertain', 'Incerto'))} · ${fmt(pr.t / 60)} min.</b> ${esc(pr.text)}</p><p>${t_(Lx('Suggested', 'Sugerido'))}: ${esc(pr.suggestText)}</p><div class="pl-row">${btn('ok', t_(Lx('Approve', 'Aprovar')), { act: 'answer', v: 'approve', cls: 'pri' })}${btn('no', t_(Lx('Dismiss', 'Ignorar')), { act: 'answer', v: 'dismiss' })}${btn('tk', t_(Lx('Take over a robot', 'Assumir um robô')), { act: 'answer', v: 'takeover' })}</div></div>` : ''}
<div class="pl-row">${btn('take', st.takeover ? t_(Lx('Hand back', 'Devolver')) : t_(Lx('Take over selected robot', 'Assumir o robô selecionado')), { act: 'takeover', dis: !sel || (sel && sel.stranded) })}</div>
<p class="note">${t_(Lx('Select a robot with its button or number key, take over, then click the map or steer with the arrow keys on the map. Esc hands it back.', 'Seleciona um robô pelo botão ou pela tecla do número, assume-o e clica no mapa ou guia-o com as setas no mapa. Esc devolve-o.'))}</p>
<p>${t_(Lx(`${st.records.length} interventions logged.`, `${st.records.length} intervenções registadas.`))} ${btn('dl', t_(Lx('Download log (jsonl)', 'Descarregar registo (jsonl)')), { act: 'download', dis: !st.records.length })}</p>
<p class="note">${t_(Lx('This is how per-client training data would be gathered: each time an operator approves, dismisses or steers, the moment is saved with what the robots knew, what the planner suggested, what the operator did and what happened next. Here it stays in your browser; nothing is uploaded.', 'É assim que se juntariam dados de treino por cliente: cada vez que um operador aprova, ignora ou guia, o momento fica guardado com o que os robôs sabiam, o que o planeador sugeriu, o que o operador fez e o que aconteceu a seguir. Aqui fica no teu navegador; nada é enviado.'))}</p></section>`;
  }
  function notes() {
    return `<section class="pl-sec"><details><summary>${t_(Lx('What Recommend computes, and what is assumed', 'O que o Recomendar calcula e o que é assumido'))}</summary>
<ul class="note"><li>${t_(Lx('A browser port of the patrol trainer\'s simulator (fsp_patrol/env.py): robots on a route graph, sensors with range, line of sight and a detection chance per look, batteries and docks, fence segments that go stale until seen, false alarms per hour, and a second sensor or the camera to confirm.', 'Uma versão para o navegador do simulador do treino de patrulha (fsp_patrol/env.py): robôs num grafo de rotas, sensores com alcance, linha de vista e probabilidade de deteção por olhar, baterias e bases, troços de vedação que envelhecem até serem vistos, falsos alarmes por hora, e um segundo sensor ou a câmara para confirmar.'))}</li>
<li>${t_(Lx('Same parameter values and source tags as the trainer: sensor ranges, detection chances, false-alarm rates, battery, speeds and weather effects are assumed until field data replaces them.', 'Os mesmos valores e etiquetas de origem do treino: alcances, probabilidades de deteção, falsos alarmes, bateria, velocidades e efeitos do tempo são assumidos até haver dados de campo.'))}</li>
<li>${t_(Lx('Presets set a revisit target per key spot (assumed planner defaults): Protect 2 to 6 min, Watch 5 to 25, Prevent 10 to 40 with the nearby fence weighted up, Care 15 to 75. Higher importance means shorter.', 'As predefinições dão um alvo de revisita por ponto (valores do planeador, assumidos): Proteger 2 a 6 min, Vigiar 5 a 25, Prevenir 10 a 40 com a vedação próxima a pesar mais, Cuidar 15 a 75. Mais importância, menos tempo.'))}</li>
<li>${t_(Lx('The drone is planner only: the trainer has no aerial model yet. Its speed, 30-minute flights, recharge time and camera range are assumed.', 'O drone é só do planeador: o treino ainda não tem modelo aéreo. A velocidade, os voos de 30 minutos, o tempo de carga e o alcance da câmara são assumidos.'))}</li>
<li>${t_(Lx('Scores are simulation, not field results. Intervals are 95% Wilson intervals over the rehearsed intruders.', 'Os valores são de simulação, não de campo. Os intervalos são de Wilson a 95% sobre os intrusos ensaiados.'))}</li></ul></details></section>`;
  }
  function hint() {
    const h = root.querySelector('#pl-hint'); if (!h) return;
    const m = st.P ? (st.takeover ? Lx('Operator control: click the map or use the arrow keys here. Esc hands back.', 'Controlo do operador: clica no mapa ou usa as setas aqui. Esc devolve.') : Lx('Rehearsal map. Number keys select a robot.', 'Mapa do ensaio. As teclas numéricas selecionam um robô.'))
      : st.mode === 'quick' ? Lx('Click to drop a point. Arrow keys move the cross, Enter places.', 'Clica para pôr um ponto. As setas movem a cruz, Enter coloca.')
      : { perimeter: Lx('Click to add perimeter corners; click the first corner or press C to close. Backspace undoes.', 'Clica para juntar cantos; clica no primeiro ou carrega C para fechar. Backspace desfaz.'), key: Lx('Click to place a key spot with the chosen preset and importance.', 'Clica para pôr um ponto-chave com a predefinição e a importância escolhidas.'), dock: Lx('Click to place a charging dock.', 'Clica para pôr uma base de carga.'), erase: Lx('Click near a key spot, dock or corner to remove it.', 'Clica perto de um ponto, base ou canto para o tirar.') }[st.tool];
    h.textContent = tr(m); cv.setAttribute('aria-label', tr(Lx('Site plan map, ', 'Mapa do plano, ')) + tr(m));
  }

  /* ---------- actions ---------- */
  function invalidate() { st.rec = null; st.mine = null; st.chosen = 'recommended'; stopLive(); }
  function act([x, y]) {
    st.cursor = [x, y]; const p = st.plan;
    if (st.P) {   /* rehearsal: pick a robot, or send the one under operator control */
      const near = nearestRobot(x, y);
      if (st.takeover) { steerTo(x, y); return; }
      if (near >= 0) { st.sel = near; renderAll(); draw(); say(Lx(`Selected ${st.P.robots[near].id}.`, `Selecionado ${st.P.robots[near].id}.`)); }
      return;
    }
    if (st.mode === 'quick') {
      const q = FPP.quickPlan(p.map, x, y, st.preset, st.importance); st.plan = { ...q, map: p.map, fleet: p.fleet }; st.closed = true; invalidate(); renderAll(); draw();
      say(Lx(`Point placed: ${FPP.PRESETS[st.preset].name}, importance ${st.importance}. Press Recommend.`, `Ponto colocado: ${PT[st.preset]}, importância ${st.importance}. Carrega em Recomendar.`)); return;
    }
    if (st.tool === 'perimeter') {
      if (st.closed) { p.perimeter = []; st.closed = false; }
      if (p.perimeter.length >= 3 && Math.hypot(p.perimeter[0][0] - x, p.perimeter[0][1] - y) < p.map.width_m * .03) { st.closed = true; say(Lx('Perimeter closed.', 'Perímetro fechado.')); }
      else { p.perimeter.push([Math.round(x), Math.round(y)]); say(Lx(`Corner ${p.perimeter.length} added.`, `Canto ${p.perimeter.length} juntado.`)); }
    } else if (st.tool === 'key') {
      const id = 'k' + (p.key_spots.reduce((m, k) => Math.max(m, +k.id.slice(1) || 0), 0) + 1);
      p.key_spots.push({ id, x_m: Math.round(x), y_m: Math.round(y), preset: st.preset, importance: st.importance }); say(Lx(`Key spot ${id} placed.`, `Ponto-chave ${id} colocado.`));
    } else if (st.tool === 'dock') { p.docks.push({ x_m: Math.round(x), y_m: Math.round(y) }); say(Lx(`Dock ${p.docks.length} placed.`, `Base ${p.docks.length} colocada.`)); }
    else if (st.tool === 'erase') {
      const d = (a, b) => Math.hypot(a - x, b - y), lim = p.map.width_m * .04;
      let i = p.key_spots.findIndex(k => d(k.x_m, k.y_m) < lim); if (i >= 0) p.key_spots.splice(i, 1);
      else if ((i = p.docks.findIndex(k => d(k.x_m, k.y_m) < lim)) >= 0) p.docks.splice(i, 1);
      else if ((i = p.perimeter.findIndex(k => d(k[0], k[1]) < lim)) >= 0) { p.perimeter.splice(i, 1); if (p.perimeter.length < 3) st.closed = false; }
    }
    invalidate(); renderAll(); draw();
  }
  function planForRun() { const p = st.plan; return { ...p, perimeter: st.closed ? p.perimeter : p.perimeter.length >= 3 ? p.perimeter : [] }; }
  function onPanel(e) {
    const b = e.target.closest('[data-act]'); if (!b || (e.type === 'click' && (b.tagName === 'SELECT' || b.tagName === 'INPUT'))) return;
    const a = b.dataset.act, v = b.dataset.v, p = st.plan;
    if (a === 'base') setBase(v);
    else if (a === 'mode') { st.mode = v; renderAll(); draw(); }
    else if (a === 'preset') { st.preset = v; renderAll(); }
    else if (a === 'imp') { st.importance = +v; renderAll(); }
    else if (a === 'tool') { st.tool = v; renderAll(); }
    else if (a === 'pclose') { st.closed = true; invalidate(); renderAll(); draw(); }
    else if (a === 'pundo') { p.perimeter.pop(); st.closed = false; invalidate(); renderAll(); draw(); }
    else if (a === 'pclear') { p.perimeter = []; st.closed = false; invalidate(); renderAll(); draw(); }
    else if (a === 'kdel') { p.key_spots.splice(+v, 1); invalidate(); renderAll(); draw(); }
    else if (a === 'kpreset') { p.key_spots[+v].preset = b.value; invalidate(); renderAll(); draw(); }
    else if (a === 'kimp') { p.key_spots[+v].importance = +b.value; invalidate(); renderAll(); draw(); }
    else if (a === 'count') { const f = p.fleet.find(x => x.type === v); f.count = Math.max(0, Math.min(6, +b.value || 0)); st.mine = null; }
    else if (a === 'ground') { p.ground = b.value; invalidate(); renderAll(); }
    else if (a === 'horizon') { st.horizon = +b.value; invalidate(); renderAll(); }
    else if (a === 'recent') { st.recent = +b.value; invalidate(); renderAll(); }
    else if (a === 'recommend') runRecommend();
    else if (a === 'mine') runMine();
    else if (a === 'export') exportJSON();
    else if (a === 'choose') { st.chosen = v; stopLive(); renderAll(); draw(); }
    else if (a === 'route') { const [id, ok] = v.split('|'); setRoute(id, ok === '1'); }
    else if (a === 'family') { st.family = b.value; stopLive(); renderAll(); }
    else if (a === 'speed') { st.speed = +b.value; }
    else if (a === 'play') togglePlay();
    else if (a === 'restart') { stopLive(); startLive(); }
    else if (a === 'stop') { stopLive(); renderAll(); draw(); hint(); }
    else if (a === 'live') liveEvent(v);
    else if (a === 'select') { st.sel = +v; renderAll(); draw(); }
    else if (a === 'takeover') toggleTakeover();
    else if (a === 'assisted') { st.assisted = b.checked; }
    else if (a === 'answer') answer(v);
    else if (a === 'download') downloadLog();
  }
  function runRecommend() {
    st.busy = true; renderAll(); say(Lx('Rehearsing fleets across the scenario families…', 'A ensaiar frotas nas famílias de cenários…'));
    setTimeout(() => {
      try { st.rec = FPP.recommend(planForRun(), { horizon: st.horizon * 60, recent_s: st.recent * 60 }); st.chosen = 'recommended'; st.routesOk = {};
        const r = st.rec.recommended; say(Lx(`Recommended: ${r.label}. Fence seen ${pct(r.overall.perimeter_recent_share)}, ${pct(r.overall.detect_rate)} of intruders detected (SIM).`, `Recomendado: ${r.label}. Vedação vista ${pct(r.overall.perimeter_recent_share)}, ${pct(r.overall.detect_rate)} dos intrusos detetados (SIM).`));
      } catch (e) { say(Lx('The planner could not build a route graph inside that perimeter. Try a larger area or fewer blocked cells.', 'O planeador não conseguiu montar um grafo de rotas nesse perímetro. Tenta uma área maior.')); console.error(e); }
      st.busy = false; renderAll(); draw();
    }, 40);
  }
  function runMine() {
    st.busy = true; renderAll(); say(Lx('Rehearsing your fleet…', 'A ensaiar a tua frota…'));
    setTimeout(() => {
      try { const S = FPP.buildSite(planForRun()); const F = st.plan.fleet.filter(f => f.count).map(f => ({ ...f })); const r = FPP.rehearse(S, F, { horizon: st.horizon * 60, recent_s: st.recent * 60 });
        st.mine = { tag: 'your fleet', label: FPP.fleetLabel(F), fleet: F, families: r.families, overall: r.overall, site: S }; st.chosen = 'your fleet'; say(Lx(`Your fleet: fence seen ${pct(r.overall.perimeter_recent_share)} (SIM).`, `A tua frota: vedação vista ${pct(r.overall.perimeter_recent_share)} (SIM).`));
      } catch (e) { say(Lx('Could not rehearse this layout.', 'Não foi possível ensaiar este traçado.')); console.error(e); }
      st.busy = false; renderAll(); draw();
    }, 40);
  }
  function exportJSON() {
    const out = FPP.exportPlan(planForRun(), st.rec, { created: new Date().toISOString() });
    save(`fsp-plan-${out.sha256.slice(0, 8)}.json`, JSON.stringify(out, null, 1), 'application/json');
    say(Lx(`Plan saved, sha256 ${out.sha256.slice(0, 12)}…`, `Plano guardado, sha256 ${out.sha256.slice(0, 12)}…`));
  }
  function save(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

  /* ---------- live rehearsal ---------- */
  function startLive() {
    const C = chosen(); if (!C) return; const S = C.tag === 'your fleet' ? C.site : withDocksFor(C);
    const seed = FPP.hashSeed('live', Date.now() % 100000), ev = FPP.familyEvents(S, st.family, seed, st.horizon * 60, C.fleet.reduce((a, f) => a + f.count, 0));
    const routes = {}; if (st.rec && C === st.rec.recommended) Object.entries(st.routesOk).forEach(([id, ok]) => { if (ok) routes[id] = st.rec.routes[id]; });
    st.P = new FPP.Patrol(S, C.fleet, { seed, horizon: st.horizon * 60, events: ev.events, start_bat: ev.start_bat, docks: ev.docks || undefined, recent_s: st.recent * 60, routes });
    st.logSeen = 0; st.prompt = null; st.pending = []; st.takeover = null; st.sel = -1; st.live = [famT(st.family) + ': ' + FPP.FAMILIES[st.family].what]; st.playing = true; st.lastUi = 0;
    st.records.filter(r => r.kind === 'route' && !r.outcome).forEach(r => { r.rehearsal_seed = seed; });
    renderAll(); draw(); cv.focus({ preventScroll: true });
  }
  function withDocksFor(C) { const S = st.rec.site; if (!C.docks || !st.rec.docks_placed) return S; const S2 = Object.assign(Object.create(Object.getPrototypeOf(S)), S); S2.docks = C.docks.slice(); return S2; }
  function stopLive() { st.playing = false; if (st.P) finishRoutes(); st.P = null; st.prompt = null; st.takeover = null; }
  function togglePlay() { if (!st.P || st.P.done()) { startLive(); return; } st.playing = !st.playing; renderAll(); }
  function liveEvent(k) {
    const P = st.P; if (!P) return; const t = P.t;
    if (k === 'rain' || k === 'wind') P.addEvent({ kind: k, t0: t, t1: t + 1200 });
    else if (k === 'camera_blind') P.addEvent({ kind: 'camera_blind', t0: t, rover: Math.max(0, st.sel) });
    else if (k === 'comms_loss') P.addEvent({ kind: 'comms_loss', t0: t, t1: t + 1200, packet_loss: .5 });
    else if (k === 'decoy') FPP.distraction(P.S, t, 90).forEach(e => P.addEvent(e));
    else if (k === 'low_battery') P.robots.forEach(R => { if (!R.stranded) R.bat = Math.min(R.bat, R.cap * .3); });
    st.live.push(`${fmt(t / 60)} min · ${FPP.LIVE[k]}`); say(FPP.LIVE[k]); renderAll(); draw();
  }
  function tick(dt) {
    if (!st.open) return;
    const P = st.P;
    if (P && st.playing && !st.prompt) {
      P.runUntil(Math.min(P.horizon, P.t + dt * st.speed)); scanLog(); resolvePending();
      if (P.done()) { st.playing = false; finishRoutes(); say(Lx('Rehearsal finished.', 'Ensaio terminado.')); renderAll(); }
      if ((st.lastUi = (st.lastUi || 0) + dt) > .5) { st.lastUi = 0; keepFocus(() => { const s = panel.querySelector('.pl-kpi'); if (s) s.outerHTML = kpiHTML(); const r = panel.querySelector('.pl-robots'); if (r) r.innerHTML = robotsHTML(); }); }
    }
    if (P) draw();
  }
  /* uncertain moments: an alert from one non-camera sensor, a decoy cue, or a false alarm. Ask the operator. */
  function scanLog() {
    const P = st.P; while (st.logSeen < P.log.length) {
      const L0 = P.log[st.logSeen++]; if (L0.kind !== 'uncertain' && L0.kind !== 'false_alert') continue;
      if (L0.kind === 'false_alert' && P.r() > .35) continue;   /* only some false alarms reach the operator (A) */
      const seg = L0.seg, sp = P.S.segs[seg], best = nearestFree(sp[0], sp[1]);
      const rec = { schema: 'fsp.intervention/v1', label: 'SIM', kind: 'uncertain', t_s: Math.round(P.t), family: st.family, state: snapshot(),
        alert: { seg, x_m: Math.round(sp[0]), y_m: Math.round(sp[1]), sensors: L0.by || ['mics'], confidence: +(0.25 + P.re() * 0.35).toFixed(2) },
        truth: L0.kind === 'false_alert' ? 'false alarm' : L0.decoy ? 'decoy cue (nothing there)' : 'intruder',
        suggested: best >= 0 ? { action: 'send_to_look', robot: P.robots[best].id } : { action: 'wait' }, operator: null, outcome: null };
      if (!st.assisted) { rec.operator = { action: 'auto', note: 'operator assist off' }; continue; }
      st.prompt = { rec, best, t: P.t, text: tr(Lx(`${(L0.by || ['a sensor']).join(' + ')} reported something at the fence (${Math.round(sp[0])}, ${Math.round(sp[1])} m), confidence ${rec.alert.confidence}. No camera confirmation yet.`, `${(L0.by || ['um sensor']).join(' + ')} reportou algo na vedação (${Math.round(sp[0])}, ${Math.round(sp[1])} m), confiança ${rec.alert.confidence}. Ainda sem confirmação da câmara.`)),
        suggestText: best >= 0 ? tr(Lx(`send ${P.robots[best].id} to look`, `enviar ${P.robots[best].id} para ver`)) : tr(Lx('wait', 'esperar')) };
      st.playing = true; renderAll(); say(st.prompt.text); break;
    }
  }
  function nearestFree(x, y) { const P = st.P; let b = -1, bd = Infinity; P.robots.forEach((R, i) => { if (R.stranded || (st.takeover && st.takeover.i === i)) return; const m = P.S.nodeM[R.pos], d = Math.hypot(m[0] - x, m[1] - y) * (R.type === 'drone' ? .3 : 1); if (d < bd) { bd = d; b = i; } }); return b; }
  function snapshot() { const P = st.P; return { t_s: Math.round(P.t), robots: P.robots.map(R => ({ id: R.id, type: R.type, x_m: Math.round(P.S.nodeM[R.pos][0]), y_m: Math.round(P.S.nodeM[R.pos][1]), battery: +(R.bat / R.cap).toFixed(2), doing: R.why || '', stranded: R.stranded })), fence_seen_share: P.summary().perimeter_recent_share, active_events: P.events.filter(e => P.on(e.kind, e.rover)).map(e => e.kind) }; }
  function answer(v) {
    const pr = st.prompt, P = st.P; if (!pr || !P) return; const rec = pr.rec; st.prompt = null;
    if (v === 'approve' && pr.best >= 0) { const R = P.robots[pr.best], goal = lookNode(rec.alert.seg, R); P.override[R.id] = { goal, once: true }; rec.operator = { action: 'approve', robot: R.id }; }
    else if (v === 'dismiss') { rec.operator = { action: 'dismiss' }; P.intr.forEach(it => { if (it.seg === rec.alert.seg && it.found && !it.confirmed) it.shared = false; }); }
    else { rec.operator = { action: 'take_over' }; if (pr.best >= 0) { st.sel = pr.best; toggleTakeover(true); } }
    rec.t_answer_s = Math.round(P.t); st.records.push(rec); st.pending.push({ rec, until: P.t + 900 });
    renderAll(); draw(); say(Lx(`Logged: ${rec.operator.action}.`, `Registado: ${rec.operator.action}.`));
  }
  function lookNode(seg, R) { const S = st.P.S, u = R.pos; let b = u, bd = Infinity; for (let k = 0; k < S.n; k++) { const ok = R.type === 'drone' ? S.air_seg[k][seg] : S.cover.camera[k][seg]; if (!ok) continue; const d = Math.hypot(S.nodeM[k][0] - S.nodeM[u][0], S.nodeM[k][1] - S.nodeM[u][1]); if (d < bd) { bd = d; b = k; } } return b; }
  function resolvePending() {
    const P = st.P; st.pending = st.pending.filter(x => {
      const r = x.rec, seg = r.alert.seg, it = P.intr.find(q => q.seg === seg && !q.decoy && q.found);
      if (r.truth === 'intruder' && P.log.some(l => l.kind === 'confirmed' && l.seg === seg && l.t >= r.t_s)) { r.outcome = { result: 'intruder confirmed', after_s: Math.round(P.t - r.t_s) }; return false; }
      if (r.truth !== 'intruder' && r.operator.action === 'approve' && P.log.some(l => (l.kind === 'decoy_cleared' && l.seg === seg) || false) ) { r.outcome = { result: 'checked, nothing there', after_s: Math.round(P.t - r.t_s) }; return false; }
      if (P.t >= x.until || P.done()) { r.outcome = { result: r.truth === 'intruder' ? (it && it.confirmed ? 'intruder confirmed' : 'intruder not confirmed in 15 min') : r.operator.action === 'dismiss' ? 'dismissed, nothing there' : 'robot sent, nothing there', after_s: Math.round(P.t - r.t_s) }; return false; }
      return true;
    });
  }
  function setRoute(id, ok) {
    st.routesOk[id] = ok; const rt = st.rec.routes[id], S = st.rec.site;
    st.records.push({ schema: 'fsp.intervention/v1', label: 'SIM', kind: 'route', t_s: st.P ? Math.round(st.P.t) : 0, robot: id, state: st.P ? snapshot() : null,
      suggested: { action: 'patrol_loop', waypoints: rt.map(u => [Math.round(S.nodeM[u][0]), Math.round(S.nodeM[u][1])]) }, operator: { action: ok ? 'approve' : 'reject' }, outcome: null });
    if (st.P) { if (ok) st.P.routes[id] = rt; else delete st.P.routes[id]; }
    renderAll(); draw(); say(Lx(`${id} route ${ok ? 'approved' : 'rejected'}.`, `Rota do ${id} ${ok ? 'aprovada' : 'rejeitada'}.`));
  }
  function finishRoutes() { const P = st.P; if (!P) return; const s = P.summary(); st.records.forEach(r => { if (r.kind === 'route' && !r.outcome) r.outcome = { result: 'rehearsal summary', fence_seen_share: s.perimeter_recent_share, detected: s.detected, intruders: s.intruders, wh_per_h: s.wh_per_h }; });
    if (st.takeover) toggleTakeover(false); st.pending.forEach(x => { if (!x.rec.outcome) x.rec.outcome = { result: 'rehearsal ended' }; }); st.pending = []; }
  function toggleTakeover(force) {
    const P = st.P; if (!P) return; const on = force == null ? !st.takeover : force;
    if (on && st.sel >= 0) {
      const R = P.robots[st.sel], pick = P.policy(st.sel); P.override[R.id] = { goal: null };
      st.takeover = { i: st.sel, rec: { schema: 'fsp.intervention/v1', label: 'SIM', kind: 'takeover', t_s: Math.round(P.t), robot: R.id, state: snapshot(), suggested: { action: 'policy_next', why: pick.why, to: [Math.round(P.S.nodeM[pick.v][0]), Math.round(P.S.nodeM[pick.v][1])] }, operator: { action: 'take_over', waypoints: [] }, outcome: null }, s0: P.summary() };
      say(Lx(`You control ${R.id}. Click the map or use the arrow keys on the map.`, `Controlas o ${R.id}. Clica no mapa ou usa as setas no mapa.`)); cv.focus({ preventScroll: true });
    } else if (st.takeover) {
      const tk = st.takeover, R = P.robots[tk.i], s1 = P.summary(); delete P.override[R.id];
      tk.rec.outcome = { result: 'handed back', after_s: Math.round(P.t - tk.rec.t_s), detected_during: s1.detected - tk.s0.detected, fence_seen_share_change: +((s1.perimeter_recent_share || 0) - (tk.s0.perimeter_recent_share || 0)).toFixed(3) };
      st.records.push(tk.rec); st.takeover = null; say(Lx(`${R.id} is back on its own.`, `O ${R.id} voltou a patrulhar sozinho.`));
    }
    renderAll(); draw();
  }
  function steerTo(x, y) { const P = st.P, tk = st.takeover; if (!P || !tk) return; const R = P.robots[tk.i]; const g = P.S.nearestNode(x, y); P.override[R.id] = { goal: g }; tk.rec.operator.waypoints.push([Math.round(P.S.nodeM[g][0]), Math.round(P.S.nodeM[g][1]), Math.round(P.t)]); draw(); }
  function steerDir(dx, dy) {
    const P = st.P, tk = st.takeover; if (!P || !tk) return; const R = P.robots[tk.i], S = P.S, ov = P.override[R.id], u = ov && ov.goal != null ? ov.goal : R.pos;
    let b = -1, bs = .3; for (const v of S.nbr[u]) { const mx = S.nodeM[v][0] - S.nodeM[u][0], my = S.nodeM[v][1] - S.nodeM[u][1], s = (mx * dx + my * dy) / Math.hypot(mx, my); if (s > bs) { bs = s; b = v; } }
    if (b >= 0) steerTo(S.nodeM[b][0], S.nodeM[b][1]);
  }
  function downloadLog() { save(`fsp-interventions-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '')}.jsonl`, st.records.map(r => JSON.stringify(r)).join('\n') + '\n', 'application/x-ndjson'); say(Lx(`${st.records.length} records saved to your computer.`, `${st.records.length} registos guardados no teu computador.`)); }
  function nearestRobot(x, y) { const P = st.P; let b = -1, bd = P.S.W * .05; P.robots.forEach((R, i) => { const [a, c] = robotXY(R); const d = Math.hypot(a - x, c - y); if (d < bd) { bd = d; b = i; } }); return b; }
  function onKey(e) {
    const W = st.plan.map.width_m, k = e.key, stp = e.shiftKey ? 20 : 5;
    if (st.P && /^[1-9]$/.test(k) && +k <= st.P.robots.length) { st.sel = +k - 1; renderAll(); draw(); say(Lx(`Selected ${st.P.robots[st.sel].id}.`, `Selecionado ${st.P.robots[st.sel].id}.`)); e.preventDefault(); return; }
    if (st.takeover) { const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0], w: [0, -1], s: [0, 1], a: [-1, 0], d: [1, 0] }[k]; if (d) { steerDir(...d); e.preventDefault(); e.stopPropagation(); return; } if (k === 'Escape') { toggleTakeover(false); e.preventDefault(); e.stopPropagation(); return; } }
    const mv = { ArrowUp: [0, -stp], ArrowDown: [0, stp], ArrowLeft: [-stp, 0], ArrowRight: [stp, 0] }[k];
    if (mv) { st.cursor = [Math.max(0, Math.min(W, st.cursor[0] + mv[0])), Math.max(0, Math.min(W, st.cursor[1] + mv[1]))]; draw(); e.preventDefault(); e.stopPropagation(); return; }
    if (k === 'Enter' || k === ' ') { act(st.cursor); e.preventDefault(); return; }
    if (!st.P && st.mode === 'full' && st.tool === 'perimeter') { if (k === 'Backspace') { st.plan.perimeter.pop(); st.closed = false; invalidate(); renderAll(); draw(); e.preventDefault(); } else if ((k === 'c' || k === 'C') && st.plan.perimeter.length >= 3) { st.closed = true; invalidate(); renderAll(); draw(); } }
    e.stopPropagation();
  }

  /* ---------- drawing ---------- */
  function robotXY(R) {
    const S = st.P.S, a = S.nodeM[R.prev], b = S.nodeM[R.pos]; if (reduceMotion || R.free_at <= R.dep_at) return b;
    const k = Math.max(0, Math.min(1, (st.P.t - R.dep_at) / (R.free_at - R.dep_at))); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  }
  function draw() {
    if (!st.open || !cv || !st.plan) return;
    const box = cv.parentElement.getBoundingClientRect(), side = Math.max(200, Math.floor(Math.min(box.width - 8, box.height - 44))), dpr2 = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(side * dpr2)) { cv.width = cv.height = Math.round(side * dpr2); cv.style.width = cv.style.height = side + 'px'; }
    const c = cx, W = st.plan.map.width_m, k = cv.width / W, X = x => x * k, p = st.plan;
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#0c1418'; c.fillRect(0, 0, cv.width, cv.height);
    if (st.mapImg) { c.globalAlpha = .9; c.drawImage(st.mapImg, 0, 0, cv.width, cv.height); c.globalAlpha = 1; }
    c.strokeStyle = 'rgba(238,243,244,.08)'; c.lineWidth = 1; c.beginPath(); for (let g = 0; g <= W; g += 20) { c.moveTo(X(g), 0); c.lineTo(X(g), cv.height); c.moveTo(0, X(g)); c.lineTo(cv.width, X(g)); } c.stroke();
    const G = Math.ceil(W / FPP.CFG.cell_m), cs = FPP.CFG.cell_m * k; c.fillStyle = 'rgba(255,107,91,.22)'; p.map.blocked.forEach(i => c.fillRect((i % G) * cs, Math.floor(i / G) * cs, cs + .5, cs + .5));
    const fs = Math.max(13, Math.round(13 * dpr2)); c.font = `600 ${fs}px Inter, system-ui, sans-serif`;
    const P = st.P, S = P ? P.S : st.rec ? st.rec.site : null;
    /* perimeter: segments coloured by how long since a robot saw them */
    const poly = S ? S.poly : p.perimeter;
    if (poly.length) {
      c.lineWidth = 3 * dpr2; c.strokeStyle = 'rgba(143,227,207,.85)'; c.setLineDash(st.closed || S ? [] : [8 * dpr2, 6 * dpr2]); c.beginPath(); poly.forEach(([x, y], i) => i ? c.lineTo(X(x), X(y)) : c.moveTo(X(x), X(y))); if (st.closed || S) c.closePath(); c.stroke(); c.setLineDash([]);
      if (!S) poly.forEach(([x, y], i) => { c.fillStyle = i ? '#eef3f4' : '#e9b48d'; c.beginPath(); c.arc(X(x), X(y), 4.5 * dpr2, 0, 7); c.fill(); });
    }
    if (P) S.segs.forEach(([x, y], g) => { const a = (P.t - P.last_seen[g]) / FPP.CFG.max_stale_s; c.fillStyle = a < .5 ? '#ecebe7' : a < 1 ? '#e9b48d' : '#ee4b0f'; c.beginPath(); c.arc(X(x), X(y), 4 * dpr2, 0, 7); c.fill(); });
    if (S && !P) { c.fillStyle = 'rgba(238,243,244,.25)'; S.nodeM.forEach(([x, y]) => { c.fillRect(X(x) - 1, X(y) - 1, 2, 2); }); }
    /* suggested routes */
    if (st.rec && (!P || chosen() === st.rec.recommended)) Object.entries(st.rec.routes).forEach(([id, wps]) => { const ci = (+id.split('-')[1] - 1) % RCOL.length; c.strokeStyle = RCOL[ci]; c.globalAlpha = st.routesOk[id] === false ? .2 : .65; c.lineWidth = 2 * dpr2; c.setLineDash([6 * dpr2, 6 * dpr2]); c.beginPath(); FPP.routePath(st.rec.site, wps).forEach((u, i) => { const [x, y] = st.rec.site.nodeM[u]; i ? c.lineTo(X(x), X(y)) : c.moveTo(X(x), X(y)); }); c.closePath(); c.stroke(); c.setLineDash([]); c.globalAlpha = 1; });
    /* docks and key spots */
    const docks = S ? S.docks.map(d => S.nodeM[d]) : p.docks.map(d => [d.x_m, d.y_m]);
    docks.forEach(([x, y]) => { c.fillStyle = '#0c1418'; c.strokeStyle = '#e9b48d'; c.lineWidth = 2 * dpr2; c.fillRect(X(x) - 9 * dpr2, X(y) - 9 * dpr2, 18 * dpr2, 18 * dpr2); c.strokeRect(X(x) - 9 * dpr2, X(y) - 9 * dpr2, 18 * dpr2, 18 * dpr2); c.fillStyle = '#e9b48d'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('⚡', X(x), X(y) + 1); });
    const keys = S ? S.keys.map(q => ({ ...q, x_m: q.x, y_m: q.y })) : p.key_spots;
    keys.forEach((q, j) => { const col = PCOL[q.preset], x = X(q.x_m), y = X(q.y_m), r = (7 + q.importance * 2) * dpr2;
      if (P) { const late = (P.t - P.key_seen[j]) / q.revisit_s; c.strokeStyle = late > 1 ? '#ee4b0f' : 'rgba(238,243,244,.5)'; c.lineWidth = 2 * dpr2; c.beginPath(); c.arc(x, y, r + 5 * dpr2, -Math.PI / 2, -Math.PI / 2 + 6.283 * Math.min(1, late)); c.stroke(); }
      c.fillStyle = col; c.beginPath(); c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath(); c.fill();
      c.fillStyle = '#0a1014'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(q.importance), x, y + 1);
      c.fillStyle = '#eef3f4'; c.textAlign = 'left'; c.fillText(`${q.id} · ${presetT(q.preset)}`, x + r + 4 * dpr2, y - r); });
    /* alerts and robots */
    if (P) {
      P.intr.forEach(it => { if (!it.found || it.confirmed) return; const [x, y] = S.segs[it.seg]; const pulse = reduceMotion ? 1 : 1 + .25 * Math.sin(performance.now() / 180); c.strokeStyle = '#ee4b0f'; c.lineWidth = 2.5 * dpr2; c.beginPath(); c.arc(X(x), X(y), 14 * dpr2 * pulse, 0, 7); c.stroke(); });
      if (st.prompt) { const a = st.prompt.rec.alert; c.strokeStyle = '#ee4b0f'; c.setLineDash([4 * dpr2, 4 * dpr2]); c.lineWidth = 2 * dpr2; c.beginPath(); c.arc(X(a.x_m), X(a.y_m), 22 * dpr2, 0, 7); c.stroke(); c.setLineDash([]); }
      P.robots.forEach((R, i) => { const [x, y] = robotXY(R), col = RCOL[i % RCOL.length], rr = 9 * dpr2;
        if (R.type !== 'drone') { const rg = (R.T.kit.includes('camera') ? FPP.CFG.sensors.camera.range : 15) * k; c.fillStyle = col + '14'; c.beginPath(); c.arc(x * k, y * k, rg, 0, 7); c.fill(); }
        c.fillStyle = R.stranded ? '#5d6562' : col; c.strokeStyle = i === st.sel ? '#ffffff' : '#0a1014'; c.lineWidth = (i === st.sel ? 3 : 2) * dpr2; c.beginPath();
        if (R.type === 'drone') { c.moveTo(x * k, y * k - rr * 1.2); c.lineTo(x * k + rr, y * k + rr * .8); c.lineTo(x * k - rr, y * k + rr * .8); c.closePath(); } else if (R.type === 'overwatch') c.rect(x * k - rr, y * k - rr, rr * 2, rr * 2); else c.arc(x * k, y * k, rr, 0, 7);
        c.fill(); c.stroke(); c.fillStyle = '#0a1014'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(i + 1), x * k, y * k + 1);
        c.strokeStyle = R.bat / R.cap < .3 ? '#ee4b0f' : '#ecebe7'; c.lineWidth = 3 * dpr2; c.beginPath(); c.arc(x * k, y * k, rr + 4 * dpr2, -Math.PI / 2, -Math.PI / 2 + 6.283 * Math.max(0, R.bat / R.cap)); c.stroke();
        if (st.takeover && st.takeover.i === i) { c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.fillText(tr(Lx('operator', 'operador')), x * k + rr + 8 * dpr2, y * k); const g = P.override[R.id]; if (g && g.goal != null) { const [gx, gy] = S.nodeM[g.goal]; c.strokeStyle = '#ffffff'; c.setLineDash([3 * dpr2, 4 * dpr2]); c.beginPath(); c.moveTo(x * k, y * k); c.lineTo(X(gx), X(gy)); c.stroke(); c.setLineDash([]); } }
      });
      const active = P.events.filter(e => P.on(e.kind, e.rover)).map(e => e.kind).filter((v, i, a) => a.indexOf(v) === i);
      c.textAlign = 'left'; c.textBaseline = 'top'; c.fillStyle = 'rgba(8,14,18,.78)'; c.fillRect(8 * dpr2, 8 * dpr2, Math.min(cv.width - 16 * dpr2, 420 * dpr2), 30 * dpr2); c.fillStyle = '#eef3f4';
      c.fillText(`SIM · ${fmt(P.t / 60)} / ${fmt(P.horizon / 60)} min · ${famT(st.family)}${active.length ? ' · ' + active.join(', ') : ''}`, 16 * dpr2, 15 * dpr2);
    }
    /* keyboard cross */
    if (document.activeElement === cv && !st.takeover) { const [x, y] = st.cursor; c.strokeStyle = '#ffffff'; c.lineWidth = 2 * dpr2; c.beginPath(); c.moveTo(X(x) - 12 * dpr2, X(y)); c.lineTo(X(x) + 12 * dpr2, X(y)); c.moveTo(X(x), X(y) - 12 * dpr2); c.lineTo(X(x), X(y) + 12 * dpr2); c.stroke(); }
    /* legend strip */
    c.textAlign = 'left'; c.textBaseline = 'bottom'; c.fillStyle = 'rgba(8,14,18,.8)'; c.fillRect(0, cv.height - 46 * dpr2, cv.width, 46 * dpr2); c.fillStyle = '#c9d4d7';
    c.fillText(`${W} m · ${st.base === 'grid' ? tr(Lx('blank grid', 'grelha vazia')) : tr(SCN[st.base].name) + ' (SIM twin)'} · ${tr(Lx('red cells: blocked', 'células vermelhas: bloqueadas'))}`, 8 * dpr2, cv.height - 26 * dpr2);
    c.fillText(tr(Lx('fence: mint seen recently, amber ageing, coral stale', 'vedação: verde recente, âmbar a envelhecer, coral velha')), 8 * dpr2, cv.height - 7 * dpr2);
  }
  function staticText() { if (root && st.open) { renderAll(); draw(); } }
  return { open, close, tick, staticText, get isOpen() { return st.open; }, _st: st };
})();
