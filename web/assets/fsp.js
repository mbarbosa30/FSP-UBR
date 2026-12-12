// FSP shared page behaviour: theme switch (day / night, remembered; the device setting until someone picks one),
// the current nav item, and a one-time draw-in for instruments marked .draw when they first come into view.
//
// One navigation: Home, Twin, Evidence, Field, Method. Each page carries an empty
// <nav data-fsp-nav data-nav-active="…"> and this script fills it. On the hub,
// Evidence stays on the hub. Everywhere else, Evidence is the lab notebook.
// setNav(tab) highlights exactly one of those five ids.
(() => {
  const root = document.documentElement, KEY = 'fsp-theme';
  const FSP_NAV = [
    ['home', 'Home', '/', '/'],
    ['twin', 'Twin', '/sim/', '/sim/'],
    ['evidence', 'Evidence', '/hub/', '/evidence/'],
    ['field', 'Field', '/field/', '/field/'],
    ['method', 'Method', '/system/', '/system/'],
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
  document.querySelectorAll('footer.ff').forEach(f => {
    f.innerHTML = '<div class="in"><p>A number is SIM, DGX, ASSUMED, or PROPOSED, and it says which. This site is for protection. It does not publish field recordings.</p><nav aria-label="More"><a href="https://github.com/mbarbosa30/FSP-UBR">GitHub</a></nav></div>';
  });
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
  // The stage pill is the posted campaign. Text and href are written together.
  // A live public run sets data-run-pill and owns the pill until that run stops.
  const pills = document.querySelectorAll('.live-pill, #site-pill');
  const campaignHref = location.pathname.startsWith('/evidence') ? '#campaign' : '/evidence/';
  if (pills.length) {
    const paint = label => pills.forEach(a => {
      if (a.dataset.runPill === '1') return;
      a.classList.remove('live', 'stalled', 'failed', 'finished', 'cancelled');
      a.href = campaignHref;
      if (a.id === 'site-pill') a.textContent = label;
      else a.childNodes.forEach(n => { if (n.nodeType === 3 && n.textContent.trim()) n.textContent = label; });
    });
    fetch('/sim/site-v23-progress.json', { credentials: 'omit' }).then(r => r.ok ? r.json() : null).then(d => {
      if (!d || d.recipe !== 'fsp-wide-v23' || !d.stage || !d.total || typeof d.as_of !== 'string') return;
      const when = d.as_of.slice(0, 16).replace('T', ' ');
      paint(`v23 · stage ${d.stage} of ${d.total} · ${when} UTC`);
    }).catch(() => {});
  }
  const els = document.querySelectorAll('.draw');
  els.forEach(el => el.querySelectorAll('.d').forEach(s => { try { s.style.setProperty('--len', Math.ceil(s.getTotalLength()) + 2); } catch (e) {} }));
  if ('IntersectionObserver' in window) { const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' }); els.forEach(e => io.observe(e)); }
  else els.forEach(e => e.classList.add('on'));
  window.FSP = { theme: now, css: v => getComputedStyle(root).getPropertyValue(v).trim(), setNav, nav: FSP_NAV.map(e => [e[0], e[1]]) };
})();
