// FSP shared page behaviour: theme switch (day / night, remembered; the device setting until someone picks one),
// the current nav item, and a one-time draw-in for instruments marked .draw when they first come into view.
//
// One navigation, everywhere: a single table of five entries — Observatory,
// Intelligence, Runs, Field, System — in that order, the same as the observatory header. Each page carries an
// empty <nav data-fsp-nav data-nav-active="…"> and this script fills it from the
// table, so no page can drift its labels, order or destinations. On /hub/ the links
// are hash links (no reload); elsewhere they are absolute to the canonical home of
// each entry. Story points at / on the landing page, because the landing IS the
// story; everywhere else it points at the in-hub story. setNav(tab) highlights
// exactly one entry — the .on class for the hub's pill style and aria-current for
// the .fh underline style, both set together so the two headers agree.
(() => {
  const root = document.documentElement, KEY = 'fsp-theme';
  const FSP_NAV = [
    ['tonight', 'Tonight', '/', '/'],
    ['record', 'Record', '/#atlas', '/#atlas'],
    ['data', 'Data', '#/data', '/hub/#/data'],
    ['gym', 'Gym', '#/gym', '/hub/#/gym'],
    ['lab', 'Models', '#/lab', '/hub/#/lab'],
    ['runs', 'Runs', '#/runs', '/hub/#/runs'],
    ['sim', 'Twin', '/sim/', '/sim/'],
    ['system', 'System', '/system/', '/system/'],
  ];
  const inHub = location.pathname.startsWith('/hub');
  const navHref = e => inHub ? e[2] : e[3];
  const navHTML = () => FSP_NAV.map(e => `<a href="${navHref(e)}" data-nav="${e[0]}">${e[1]}</a>`).join('');
  const setNav = tab => document.querySelectorAll('[data-fsp-nav] a[data-nav]').forEach(a => {
    const on = a.dataset.nav === tab;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.querySelectorAll('[data-fsp-nav]').forEach(n => { n.innerHTML = navHTML(); setNav(n.dataset.navActive || ''); });
  const sun = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  const moon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1Z"/></svg>';
  const now = () => root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day');
  const paint = b => { if (!b) return; const t = now(); b.innerHTML = t === 'night' ? sun : moon; b.setAttribute('aria-label', t === 'night' ? 'Switch to day' : 'Switch to night'); };
  document.querySelectorAll('.theme').forEach(b => { paint(b); b.addEventListener('click', () => {
    const t = now() === 'night' ? 'day' : 'night'; root.dataset.theme = t; try { localStorage.setItem(KEY, t); } catch (e) {}
    document.querySelectorAll('.theme').forEach(paint); dispatchEvent(new CustomEvent('fsp-theme', { detail: t })); }); });
  // The nav above is filled before this runs, so the current item is the one
  // setNav marked from each page's data-nav-active (the hub router re-marks it
  // on every render); no per-page aria-current marking is needed here.
  // Header pill: it used to be hardcoded "Live" on every story page, so it claimed a
  // live run while v7 had failed and v6 was cancelled. It now reflects the latest
  // pipeline run's live_status (same 300 s staleness rule as the hub), and stays "Hub"
  // — a plain link, not a state claim — until the summary answers or if it cannot be reached.
  const pills = document.querySelectorAll('.live-pill');
  if (pills.length) {
    const paint = (label, cls, title) => pills.forEach(a => { a.classList.remove('live', 'stalled', 'failed', 'finished', 'cancelled'); if (cls) a.classList.add(cls); a.childNodes.forEach(n => { if (n.nodeType === 3) n.textContent = label; }); a.title = title || ''; });
    fetch('/api/summary').then(r => r.ok ? r.json() : null).then(d => {
      const runs = (d && d.runs) || [];
      const pipe = runs.filter(x => x.kind === 'pipeline').sort((a, b) => Date.parse(b.started) - Date.parse(a.started))[0];
      if (!pipe) return;
      const stalled = pipe.live_status === 'stalled' || (pipe.status === 'running' && ((pipe.heartbeat_age_s != null && pipe.heartbeat_age_s > 300) || (pipe.heartbeat_age_s == null && pipe.last_heartbeat_at == null && Date.parse(pipe.started) && Date.now() - Date.parse(pipe.started) > 300e3)));
      const ls = pipe.live_status || (pipe.status === 'done' ? 'finished' : pipe.status === 'failed' || pipe.status === 'cancelled' ? pipe.status : stalled ? 'stalled' : 'running');
      const label = { running: 'Live', stalled: 'Stalled', failed: 'Failed', finished: 'Finished', cancelled: 'Cancelled' }[ls] || 'Hub';
      paint(label, ls === 'running' ? 'live' : ls, 'Latest run: ' + (pipe.name || pipe.id) + ' — ' + label.toLowerCase());
    }).catch(() => {});
  }
  const els = document.querySelectorAll('.draw');
  els.forEach(el => el.querySelectorAll('.d').forEach(s => { try { s.style.setProperty('--len', Math.ceil(s.getTotalLength()) + 2); } catch (e) {} }));
  if ('IntersectionObserver' in window) { const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' }); els.forEach(e => io.observe(e)); }
  else els.forEach(e => e.classList.add('on'));
  window.FSP = { theme: now, css: v => getComputedStyle(root).getPropertyValue(v).trim(), setNav, nav: FSP_NAV.map(e => [e[0], e[1]]) };
})();
