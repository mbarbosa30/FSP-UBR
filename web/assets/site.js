(()=>{document.documentElement.classList.add('js');const p=location.pathname;document.querySelectorAll('.sb nav a').forEach(a=>{const h=a.getAttribute('href');if(h===p||(h!=='/'&&!h.includes('#')&&p.startsWith(h)))a.setAttribute('aria-current','page')});
const io='IntersectionObserver' in window?new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{rootMargin:'0px 0px -6% 0px'}):null;
document.querySelectorAll('.rv').forEach(e=>io?io.observe(e):e.classList.add('in'));})();
