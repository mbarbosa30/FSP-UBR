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
  const els = document.querySelectorAll('.draw');
  els.forEach(el => el.querySelectorAll('.d').forEach(s => { try { s.style.setProperty('--len', Math.ceil(s.getTotalLength()) + 2); } catch (e) {} }));
  if ('IntersectionObserver' in window) { const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('on'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' }); els.forEach(e => io.observe(e)); }
  else els.forEach(e => e.classList.add('on'));
  window.FSP = { theme: now, css: v => getComputedStyle(root).getPropertyValue(v).trim() };
})();
