// FSP shared page behaviour: theme switch (day / night, remembered; the device setting until someone picks one),
// the current nav item, and a one-time draw-in for instruments marked .draw when they first come into view.
(() => {
  const root = document.documentElement, KEY = 'fsp-theme';
  const sun = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  const moon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M19.5 14.6A8 8 0 0 1 9.4 4.5a8 8 0 1 0 10.1 10.1Z"/></svg>';
  const now = () => root.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day');
  const paint = b => { if (!b) return; const t = now(); b.innerHTML = t === 'night' ? sun : moon; b.setAttribute('aria-label', t === 'night' ? 'Switch to day' : 'Switch to night'); };
  document.querySelectorAll('.theme').forEach(b => { paint(b); b.addEventListener('click', () => {
    const t = now() === 'night' ? 'day' : 'night'; root.dataset.theme = t; try { localStorage.setItem(KEY, t); } catch (e) {}
    document.querySelectorAll('.theme').forEach(paint); dispatchEvent(new CustomEvent('fsp-theme', { detail: t })); }); });
  const p = location.pathname; document.querySelectorAll('.fh nav a').forEach(a => { const h = a.getAttribute('href'); if (h === p || (h !== '/' && p.startsWith(h))) a.setAttribute('aria-current', 'page'); });
  // Header pill: it used to be hardcoded "Live" on every story page, so it claimed a
  // live run while v7 had failed and v6 was cancelled. It now reflects the latest
  // pipeline run's live_status (same 300 s staleness rule as the hub), and stays "Hub"
  // — a plain link, not a state claim — until the summary answers or if it cannot be reached.
  const pills = document.querySelectorAll('.live-pill');
  if (pills.length) {
    const paint = (label, cls, title) => pills.forEach(a => { a.classList.remove('live', 'stalled', 'failed', 'finished'); if (cls) a.classList.add(cls); a.childNodes.forEach(n => { if (n.nodeType === 3) n.textContent = label; }); a.title = title || ''; });
    fetch('/api/summary').then(r => r.ok ? r.json() : null).then(d => {
      const runs = (d && d.runs) || [];
      const pipe = runs.filter(x => x.kind === 'pipeline').sort((a, b) => Date.parse(b.started) - Date.parse(a.started))[0];
      if (!pipe) return;
      const stalled = pipe.live_status === 'stalled' || (pipe.status === 'running' && ((pipe.heartbeat_age_s != null && pipe.heartbeat_age_s > 300) || (pipe.heartbeat_age_s == null && pipe.last_heartbeat_at == null && Date.parse(pipe.started) && Date.now() - Date.parse(pipe.started) > 300e3)));
      const ls = pipe.live_status || (pipe.status === 'done' ? 'finished' : pipe.status === 'failed' || pipe.status === 'cancelled' ? 'failed' : stalled ? 'stalled' : 'running');
      const label = { running: 'Live', stalled: 'Stalled', failed: 'Failed', finished: 'Finished' }[ls] || 'Hub';
      paint(label, ls === 'running' ? 'live' : ls, 'Latest run: ' + (pipe.name || pipe.id) + ' — ' + label.toLowerCase());
    }).catch(() => {});
  }
  const els = document.querySelectorAll('.draw');
  els.forEach(el => el.querySelectorAll('.d').forEach(s => { try { s.style.setProperty('--len', Math.ceil(s.getTotalLength()) + 2); } catch (e) {} }));
  if ('IntersectionObserver' in window) { const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' }); els.forEach(e => io.observe(e)); }
  else els.forEach(e => e.classList.add('on'));
  window.FSP = { theme: now, css: v => getComputedStyle(root).getPropertyValue(v).trim() };
})();
