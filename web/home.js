(()=>{
const $=s=>document.querySelector(s);
const nav=$('#nav'),L=[...document.querySelectorAll('.links a')].filter(a=>a.getAttribute('href').startsWith('#')),S=L.map(a=>document.querySelector(a.getAttribute('href')));
const f=()=>{nav.classList.toggle('s',scrollY>40);let i=-1;S.forEach((e,k)=>{if(e&&e.getBoundingClientRect().top<140)i=k});L.forEach((a,k)=>a.classList.toggle('on',k===i))};
addEventListener('scroll',f,{passive:true});f();
const sh=$('#sheet'),mb=$('#mb');mb.onclick=()=>mb.setAttribute('aria-expanded',String(sh.classList.toggle('o')));sh.querySelectorAll('a').forEach(a=>a.onclick=()=>{sh.classList.remove('o');mb.setAttribute('aria-expanded','false')});
const io='IntersectionObserver' in window?new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}}),{rootMargin:'0px 0px -8% 0px'}):null;
document.querySelectorAll('.rv').forEach(e=>io?io.observe(e):e.classList.add('in'));
/* live numbers: the static text above is the fallback if the API is not reachable */
const n=v=>Number(v).toLocaleString('en');
fetch('/api/home').then(r=>r.json()).then(d=>{
  const c=d.counts||{};
  if(c.model!=null)$('#g-models').textContent=c.model;
  if(c.dataset!=null){$('#g-data').textContent=c.dataset;$('#g-data').nextElementSibling.textContent=c.dataset===1?'dataset':'datasets'}
  if(c.suite!=null)$('#g-suites').textContent=c.suite;
  if(d.runs!=null)$('#g-runs').textContent=d.runs;
  if(d.last)$('#g-last').textContent='Latest: '+d.last.name+', '+d.last.status+'.';
}).catch(()=>{});
fetch('/api/items?type=model').then(r=>r.json()).then(d=>{
  const v2=e=>(e.scorer_version||(e.scorer&&e.scorer.version)||1)>=2;   // only scores from the corrected scorer count here
  const m=(d.items||[]).filter(i=>i.card&&i.card.eval&&i.card.eval.source==='synthetic'&&i.card.eval.map50!=null&&v2(i.card.eval)).sort((a,b)=>b.card.eval.map50-a.card.eval.map50)[0];
  if(!m)return;
  $('#p-map').textContent=m.card.eval.map50.toFixed(3);$('#p-img').textContent=n(m.card.eval.images);
  $('#p-model').href='/hub/#/item/model/'+m.id;
}).catch(()=>{});
})();
