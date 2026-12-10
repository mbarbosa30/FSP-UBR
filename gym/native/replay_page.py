"""The replay page: one HTML file, no network, data inlined. Placeholders: __TITLE__ and __DATA__."""

PAGE = r'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>__TITLE__</title>
<style>
:root{--bg:#0d1117;--panel:#151b23;--line:#2a3340;--ink:#e6edf3;--dim:#8b98a8;--field:#3fb950;--sim:#58a6ff;--ass:#e3b341;--bad:#f85149}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.45 system-ui,Segoe UI,Roboto,sans-serif}
header{padding:18px 24px 8px;border-bottom:1px solid var(--line)}h1{margin:0 0 6px;font-size:20px;font-weight:600}h2{font-size:15px;margin:0 0 8px;font-weight:600}
.sub{color:var(--dim);margin:4px 0}.tag{display:inline-block;font-size:11px;font-weight:700;letter-spacing:.04em;padding:1px 7px;border-radius:9px;border:1px solid;vertical-align:middle;margin-right:4px}
.tag.field{color:var(--field);border-color:var(--field)}.tag.sim{color:var(--sim);border-color:var(--sim)}.tag.assumed{color:var(--ass);border-color:var(--ass)}
.banner{background:#3b2f0b;border:1px solid var(--ass);color:var(--ass);padding:6px 12px;border-radius:6px;margin:8px 0;font-weight:600}
main{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:16px;padding:16px 24px;max-width:1500px;margin:0 auto}
section{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:12px 14px}.wide{grid-column:1/-1}
canvas{display:block;width:100%;height:auto;background:#0a0e13;border-radius:6px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}.card{background:#0f141b;border:1px solid var(--line);border-radius:6px;padding:7px 10px}
.card b{display:block;font-size:17px;font-weight:600}.card span{color:var(--dim);font-size:12px}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}button{background:#21293a;color:var(--ink);border:1px solid var(--line);border-radius:5px;padding:4px 10px;cursor:pointer;font:inherit}
button:hover{background:#2b3650}input[type=range]{flex:1;min-width:200px}label.chk{color:var(--dim);font-size:12px;cursor:pointer}
.kv{display:grid;grid-template-columns:auto 1fr;gap:2px 12px}.kv div:nth-child(odd){color:var(--dim)}
.leg{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px;color:var(--dim);margin-top:6px}.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:4px;vertical-align:-1px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{border-bottom:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}th{color:var(--dim);font-weight:600}
td.n{color:var(--dim);font-size:12px}video{width:100%;max-height:260px;background:#000;border-radius:6px}.mute{color:var(--dim)}ul{margin:4px 0 4px 18px;padding:0}li{margin:2px 0}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:1000px){main{grid-template-columns:1fr}.grid2{grid-template-columns:1fr}}
.gradbar{height:8px;border-radius:4px;background:linear-gradient(90deg,#2b0f54,#8c2981,#de4968,#fe9f6d,#fcfdbf);margin:4px 0}
</style></head><body>
<header>
<h1 id="title"></h1>
<div class="sub"><span class="tag field">FIELD</span>real data from the rover export <span class="tag sim">SIM</span>simulator output <span class="tag assumed">ASSUMED</span>a format or model guess that is not confirmed</div>
<div class="sub">Odom frame only: no GPS and no map. The origin is this boot's first odom sample, so no absolute position is shown. Everything stays in this file; it makes no network calls.</div>
<div id="syn"></div>
</header>
<main>
<section class="wide"><h2><span class="tag field">FIELD</span>This session at a glance</h2><div class="cards" id="cards"></div></section>

<section><h2><span class="tag field">FIELD</span>Real path from odom, coloured by time <span class="tag assumed">ASSUMED</span><span class="mute" style="font-weight:400">odom keys guessed</span></h2>
<canvas id="map" width="900" height="640"></canvas>
<div class="gradbar"></div><div class="leg" style="justify-content:space-between"><span id="tStart"></span><span>time along the run</span><span id="tEnd"></span></div>
<div class="leg" id="mapLeg"></div>
<div class="row"><label class="chk"><input type="checkbox" id="optFence"> stand-in fence <span class="tag assumed">ASSUMED</span></label><label class="chk"><input type="checkbox" id="optSim"> sim route overlay <span class="tag sim">SIM</span></label><span class="mute">click the map to jump to the nearest time</span></div>
</section>

<section><h2>Scrubber</h2>
<div class="row"><button id="play">play</button><select id="rate"><option value="1">1x</option><option value="5" selected>5x</option><option value="20">20x</option></select>
<input type="range" id="scrub" min="0" max="1" step="0.05" value="0"><span id="clock" class="mute"></span></div>
<div class="kv" id="read"></div>
<h2 style="margin-top:10px">Nearest alert JPEG or review frame <span class="tag field">FIELD</span></h2>
<canvas id="img" width="360" height="270" style="max-width:360px"></canvas><div id="imgNote" class="mute"></div>
<h2 style="margin-top:10px">Review clip <span class="tag field">FIELD</span></h2><div id="clipBox"></div>
</section>

<section class="wide"><h2><span class="tag field">FIELD</span>Speed, battery and detections along the run</h2>
<canvas id="cSpeed" width="1400" height="150"></canvas><canvas id="cV" width="1400" height="120" style="margin-top:6px"></canvas><canvas id="cA" width="1400" height="120" style="margin-top:6px"></canvas><canvas id="cDet" width="1400" height="60" style="margin-top:6px"></canvas>
<div class="mute" id="chartNote"></div></section>

<section class="wide"><h2><span class="tag field">FIELD</span> vs <span class="tag sim" id="simTag">SIM</span> the same route</h2>
<div class="grid2"><div><canvas id="simMap" width="700" height="520"></canvas>
<div class="leg"><span><span class="dot" style="background:#9aa5b1"></span>real path <span class="tag field">FIELD</span></span><span><span class="dot" style="background:#58a6ff"></span>sim route, snapped to its 15 m node graph <span class="tag sim">SIM</span></span><span><span class="dot" style="background:#e3b341"></span>stand-in fence <span class="tag assumed">ASSUMED</span></span></div></div>
<div><div id="simHow" class="sub"></div><table id="cmp"></table></div></div>
<div class="grid2" style="margin-top:10px"><div><h2>What this comparison can do</h2><ul id="can"></ul></div><div><h2>What it cannot do</h2><ul id="cant"></ul></div></div>
</section>

<section class="wide"><h2><span class="tag assumed">ASSUMED</span>Format and model assumptions behind this page</h2><ul id="assume"></ul></section>
</main>
<script type="application/json" id="data">__DATA__</script>
<script>
"use strict";
const D = JSON.parse(document.getElementById('data').textContent);
const M = D.meta, O = D.odom, CL = M.classes;
const COL = ['#ff6b6b','#ff9f1c','#ffd93d','#6bcb77','#4d96ff','#c77dff','#00d1d1','#f15bb5','#b5e48c','#adb5bd'];
const MAG = [[0,0,4],[59,15,112],[140,41,129],[222,73,104],[254,159,109],[252,253,191]];
const $ = id => document.getElementById(id);
const fmt = (v, n=1, u='') => (v === null || v === undefined || Number.isNaN(v)) ? 'n/a' : v.toFixed(n) + u;
const mmss = s => { s = Math.max(0, s); const m = Math.floor(s/60); return m + ':' + (s - 60*m).toFixed(1).padStart(4,'0'); };
function magma(f){ f=(0.14+0.86*Math.min(1,Math.max(0,f)))*(MAG.length-1); const i=Math.min(MAG.length-2,Math.floor(f)), u=f-i; const a=MAG[i], b=MAG[i+1];
  return 'rgb('+[0,1,2].map(k=>Math.round(a[k]+(b[k]-a[k])*u)).join(',')+')'; }
function bsearch(arr, t, key){ let lo=0, hi=arr.length-1; if(!arr.length) return -1; while(lo<hi){ const m=(lo+hi)>>1; if((key?key(arr[m]):arr[m])<t) lo=m+1; else hi=m; } return lo; }
function nearestIdx(arr, t, key){ const i=bsearch(arr,t,key); if(i<0) return -1; if(i>0 && Math.abs((key?key(arr[i-1]):arr[i-1])-t) <= Math.abs((key?key(arr[i]):arr[i])-t)) return i-1; return i; }
function posAt(t){ const T=O.t; if(t<T[0]-2||t>T[T.length-1]+2) return null; const i=bsearch(T,t); if(i<=0) return [O.x[0],O.y[0]]; const f=(t-T[i-1])/((T[i]-T[i-1])||1);
  return [O.x[i-1]+(O.x[i]-O.x[i-1])*f, O.y[i-1]+(O.y[i]-O.y[i-1])*f]; }
function headingAt(t){ const a=posAt(t-1.5), b=posAt(t+1.5); if(!a||!b||(a[0]===b[0]&&a[1]===b[1])) return null; return Math.atan2(b[1]-a[1], b[0]-a[0]); }
function val(arr, T, t){ const i=nearestIdx(T,t); return i<0?null:arr[i]; }

// ---- header and cards
$('title').textContent = document.title;
if (M.synthetic) $('syn').innerHTML = '<div class="banner">SYNTHETIC TEST FIXTURE. This is generated data, not a real patrol.</div>';
const S = D.stats || {};
const cards = [
 ['Distance', fmt(S.distance_m,0,' m'), 'from odom'], ['Duration', fmt(S.duration_s,0,' s'), 'odom span'], ['Mean moving speed', fmt(S.mean_moving_speed_mps,2,' m/s'), 'derived from positions'],
 ['Stops', S.stop_count+' ('+fmt(S.stopped_s,0,' s')+')', 'speed < 0.05 m/s for 5 s'], ['Lap', S.lap_s?fmt(S.lap_s,0,' s'):'no lap closed', S.lap_length_m?fmt(S.lap_length_m,0,' m'):'return within 10 m of start'],
 ['Alert events', String(D.events.filter(e=>e.alert).length), 'events.jsonl'], ['Incidents', String(D.incidents.length), 'bundles'], ['Detection bursts', String(D.bursts.length), '3+ lines with boxes, gaps under 2 s'],
 ['Battery V', D.battery && D.battery.v.length ? fmt(D.battery.v.find(v=>v!==null),1)+' to '+fmt([...D.battery.v].reverse().find(v=>v!==null),1)+' V' : 'not in ring', D.energy&&D.energy.wh_signed!==null?fmt(D.energy.wh_signed,2,' Wh (sign assumed)'):''],
 ['Review frames inlined', String(D.images.length), 'alert JPEGs and video frames'], ['Clips', String(D.clips.length), D.clips.filter(c=>c.uri).length+' inlined']];
$('cards').innerHTML = cards.map(c=>'<div class="card"><b>'+c[1]+'</b><span>'+c[0]+(c[2]?' · '+c[2]:'')+'</span></div>').join('');
$('tStart').textContent = 'start ' + mmss(0); $('tEnd').textContent = 'end ' + mmss(M.t1-M.t0);
const usedCls = Object.keys(D.det_classes_used).map(Number).filter(k=>k>=0).sort((a,b)=>a-b);
$('mapLeg').innerHTML = '<span><span class="dot" style="background:#fff;border-radius:2px"></span>start (circle) / end (square)</span><span style="color:#ff7b72">&#9650; alert event</span><span style="color:#79c0ff">&#9670; incident</span>' +
  (usedCls.length ? usedCls.map(k=>'<span><span class="dot" style="background:'+COL[k%10]+'"></span>'+(CL[k]||'class '+k)+' burst</span>').join('') : '<span>no detection bursts</span>') + '<span class="mute">burst size = number of detector lines</span>';

// ---- map drawing, shared by the two canvases
function bounds(extra){ let x0=1e18,y0=1e18,x1=-1e18,y1=-1e18; const add=(x,y)=>{x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);};
  O.x.forEach((x,i)=>add(x,O.y[i])); (extra||[]).forEach(p=>add(p[0],p[1])); const dx=(x1-x0)||10, dy=(y1-y0)||10; return [x0-dx*.08,y0-dy*.08,x1+dx*.08,y1+dy*.08]; }
function makeView(cv, pts){ const b=bounds(pts), W=cv.width, H=cv.height, pad=34; const s=Math.min((W-2*pad)/(b[2]-b[0]), (H-2*pad)/(b[3]-b[1]));
  const ox=(W-s*(b[2]-b[0]))/2, oy=(H-s*(b[3]-b[1]))/2; return {s, X:x=>ox+(x-b[0])*s, Y:y=>H-(oy+(y-b[1])*s), inv:(px,py)=>[(px-ox)/s+b[0], (H-py-oy)/s+b[1]], b, W, H}; }
function grid(g, v){ const span=Math.max(v.b[2]-v.b[0], v.b[3]-v.b[1]); const steps=[1,2,5,10,20,50,100,200,500]; let st=steps.find(s=>span/s<=9)||500;
  g.font='11px system-ui'; g.fillStyle='#5c6877'; g.strokeStyle='#1b2430'; g.lineWidth=1;
  for(let x=Math.ceil(v.b[0]/st)*st; x<=v.b[2]; x+=st){ const px=v.X(x); g.beginPath(); g.moveTo(px,0); g.lineTo(px,v.H); g.stroke(); g.fillText(x+' m', px+2, v.H-4); }
  for(let y=Math.ceil(v.b[1]/st)*st; y<=v.b[3]; y+=st){ const py=v.Y(y); g.beginPath(); g.moveTo(0,py); g.lineTo(v.W,py); g.stroke(); g.fillText(y+' m', 3, py-2); }
  g.fillStyle='#8b98a8'; g.fillText('odom frame, metres, grid '+st+' m', v.W-190, 14); }
function drawPath(g, v, color){ const n=O.t.length, t0=M.t0, span=(M.t1-M.t0)||1; g.lineWidth=3; g.lineCap='round';
  for(let i=1;i<n;i++){ g.strokeStyle=color||magma((O.t[i]-t0)/span); g.beginPath(); g.moveTo(v.X(O.x[i-1]),v.Y(O.y[i-1])); g.lineTo(v.X(O.x[i]),v.Y(O.y[i])); g.stroke(); } }
function poly(g, v, pts, color, dash, close){ if(!pts||!pts.length) return; g.save(); g.strokeStyle=color; g.lineWidth=1.6; g.setLineDash(dash||[]); g.beginPath();
  pts.forEach((p,i)=>{ const x=v.X(p[0]), y=v.Y(p[1]); i?g.lineTo(x,y):g.moveTo(x,y); }); if(close) g.closePath(); g.stroke(); g.restore(); }
function marker(g, x, y, kind, color, r){ g.save(); g.fillStyle=color; g.strokeStyle='#0d1117'; g.lineWidth=1.5; g.beginPath();
  if(kind==='tri'){ g.moveTo(x,y-r); g.lineTo(x+r*.9,y+r*.8); g.lineTo(x-r*.9,y+r*.8); g.closePath(); }
  else if(kind==='dia'){ g.moveTo(x,y-r); g.lineTo(x+r,y); g.lineTo(x,y+r); g.lineTo(x-r,y); g.closePath(); }
  else if(kind==='sq'){ g.rect(x-r*.8,y-r*.8,r*1.6,r*1.6); } else { g.arc(x,y,r,0,7); }
  g.fill(); g.stroke(); g.restore(); }
function drawMarks(g, v){
  D.bursts.forEach(b=>{ if(b.x===null) return; const r=5+Math.min(9,Math.sqrt(b.lines)); g.save(); g.fillStyle=COL[b.cls%10]; g.globalAlpha=.9; g.strokeStyle='#fff'; g.lineWidth=1.5; g.beginPath(); g.arc(v.X(b.x),v.Y(b.y),r,0,7); g.fill(); g.stroke(); g.restore(); });
  D.events.filter(e=>e.alert).forEach(e=>{ const p=posAt(e.t); if(p) marker(g,v.X(p[0]),v.Y(p[1])-2,'tri','#ff7b72',8); });
  D.incidents.forEach(e=>{ const p=posAt(e.t); if(p) marker(g,v.X(p[0]),v.Y(p[1]),'dia','#79c0ff',9); });
  marker(g,v.X(O.x[0]),v.Y(O.y[0]),'dot','#fff',5); marker(g,v.X(O.x[O.x.length-1]),v.Y(O.y[O.y.length-1]),'sq','#fff',6); }
let T = M.t0, view = null;
function drawMain(){ const cv=$('map'), g=cv.getContext('2d'); const extra=($('optFence').checked?D.fence_polygon:[]).concat($('optSim').checked&&D.sim&&D.sim.route_m?D.sim.route_m:[]);
  view=makeView(cv, extra); g.clearRect(0,0,cv.width,cv.height); grid(g,view);
  if($('optFence').checked) poly(g,view,D.fence_polygon,'#e3b341',[7,5],true);
  if($('optSim').checked && D.sim && D.sim.route_m) { poly(g,view,D.sim.route_m,'#58a6ff',[2,5],true); D.sim.route_m.forEach(p=>marker(g,view.X(p[0]),view.Y(p[1]),'dot','#58a6ff',3)); }
  drawPath(g,view); drawMarks(g,view);
  const p=posAt(T); if(p){ const x=view.X(p[0]), y=view.Y(p[1]); g.save(); g.strokeStyle='#fff'; g.lineWidth=2; g.beginPath(); g.arc(x,y,11,0,7); g.stroke(); const h=headingAt(T);
    if(h!==null){ g.fillStyle='#fff'; g.translate(x,y); g.rotate(-h); g.beginPath(); g.moveTo(17,0); g.lineTo(9,-5); g.lineTo(9,5); g.closePath(); g.fill(); } g.restore(); } }
$('optFence').onchange=$('optSim').onchange=drawMain;
$('map').addEventListener('click', ev=>{ const r=$('map').getBoundingClientRect(); const px=(ev.clientX-r.left)*$('map').width/r.width, py=(ev.clientY-r.top)*$('map').height/r.height;
  const q=view.inv(px,py); let best=0,bd=1e18; for(let i=0;i<O.t.length;i++){ const d=(O.x[i]-q[0])**2+(O.y[i]-q[1])**2; if(d<bd){bd=d;best=i;} } setT(O.t[best]); });

// ---- charts
const chartDefs = [];
function chart(id, ts, vs, color, label, unit, opt){ chartDefs.push({id,ts,vs,color,label,unit,opt:opt||{}}); }
chart('cSpeed', O.t, O.v, '#58d68d', 'speed, derived from odom positions', 'm/s', {stops:true, rep: O.v_reported});
if (D.battery && D.battery.t.length) { chart('cV', D.battery.t, D.battery.v, '#f5b041', 'battery voltage', 'V'); chart('cA', D.battery.t, D.battery.a, '#af7ac5', 'battery current (sign ASSUMED: positive = discharge)', 'A'); }
function drawChart(c){ const cv=$(c.id), g=cv.getContext('2d'), W=cv.width, H=cv.height, L=62, R=10, Tp=18, B=14; g.clearRect(0,0,W,H);
  const pts=c.ts.map((t,i)=>[t,c.vs[i]]).filter(p=>p[1]!==null); g.font='12px system-ui';
  if(!pts.length){ g.fillStyle='#5c6877'; g.fillText(c.label+': not in the ring (key names are guessed)', 10, H/2); return; }
  let lo=Math.min(...pts.map(p=>p[1])), hi=Math.max(...pts.map(p=>p[1])); if(hi-lo<1e-6){ hi=lo+1; } const pad=(hi-lo)*.1; lo-=pad; hi+=pad;
  const X=t=>L+(t-M.t0)/((M.t1-M.t0)||1)*(W-L-R), Y=v=>Tp+(1-(v-lo)/(hi-lo))*(H-Tp-B);
  if(c.opt.stops&&S.odom_gaps){ g.fillStyle='rgba(139,152,168,.22)'; S.odom_gaps.forEach(s=>g.fillRect(X(s[0]),Tp,Math.max(2,X(s[1])-X(s[0])),H-Tp-B)); }
  if(c.opt.stops&&S.stops){ g.fillStyle='rgba(248,81,73,.18)'; S.stops.forEach(s=>g.fillRect(X(s[0]),Tp,Math.max(2,X(s[1])-X(s[0])),H-Tp-B)); }
  g.fillStyle='#8b98a8'; g.fillText(c.label+' ('+c.unit+')'+(c.opt.stops?'  red = stops, grey = no odom':''), L, 12); g.fillText(hi.toFixed(2), 4, Tp+8); g.fillText(lo.toFixed(2), 4, H-B);
  g.strokeStyle='#1b2430'; g.beginPath(); g.moveTo(L,Tp); g.lineTo(W-R,Tp); g.moveTo(L,H-B); g.lineTo(W-R,H-B); g.stroke();
  g.strokeStyle=c.color; g.lineWidth=1.6; g.beginPath(); pts.forEach((p,i)=>{ i?g.lineTo(X(p[0]),Y(p[1])):g.moveTo(X(p[0]),Y(p[1])); }); g.stroke();
  if(c.opt.rep){ g.strokeStyle='rgba(255,255,255,.35)'; g.setLineDash([3,3]); g.beginPath(); let f=true; c.ts.forEach((t,i)=>{ const v=c.opt.rep[i]; if(v===null) return; f?g.moveTo(X(t),Y(v)):g.lineTo(X(t),Y(v)); f=false; }); g.stroke(); g.setLineDash([]); }
  D.events.filter(e=>e.alert).forEach(e=>{ g.fillStyle='#ff7b72'; g.fillRect(X(e.t)-1,H-B-5,2,5); }); D.incidents.forEach(e=>{ g.fillStyle='#79c0ff'; g.fillRect(X(e.t)-1.5,H-B-9,3,9); });
  g.strokeStyle='#fff'; g.lineWidth=1.5; g.beginPath(); g.moveTo(X(T),Tp-4); g.lineTo(X(T),H-B); g.stroke();
  const v=val(c.vs,c.ts,T); if(v!==null){ g.fillStyle='#fff'; g.fillText(v.toFixed(2)+' '+c.unit, Math.min(W-90,X(T)+6), Tp+12); }
  cv._X=X; }
function drawDetStrip(){ const cv=$('cDet'), g=cv.getContext('2d'), W=cv.width, H=cv.height, L=62, R=10; g.clearRect(0,0,W,H); g.font='12px system-ui'; g.fillStyle='#8b98a8'; g.fillText('detector lines with boxes, coloured by class (FIELD)', L, 12);
  const X=t=>L+(t-M.t0)/((M.t1-M.t0)||1)*(W-L-R); D.dets.forEach(d=>{ const c=d[1][0][0]; g.fillStyle=COL[(c<0?9:c)%10]; g.fillRect(X(d[0]),20,Math.max(1.5,(W-L-R)/Math.max(1,(M.t1-M.t0))*.1),H-30); });
  g.strokeStyle='#fff'; g.lineWidth=1.5; g.beginPath(); g.moveTo(X(T),16); g.lineTo(X(T),H-6); g.stroke(); cv._X=X; }
['cSpeed','cV','cA','cDet'].forEach(id=>{ const cv=$(id); const h=ev=>{ if(!cv._X||(ev.buttons===0&&ev.type==='mousemove')) return; const r=cv.getBoundingClientRect(); const px=(ev.clientX-r.left)*cv.width/r.width;
  const t=M.t0+(px-62)/(cv.width-72)*(M.t1-M.t0); setT(Math.min(M.t1,Math.max(M.t0,t))); }; cv.addEventListener('mousedown',h); cv.addEventListener('mousemove',h); });
$('chartNote').textContent = D.battery && D.battery.t.length ? 'Red ticks = alert events, blue ticks = incidents. Battery sign convention is ASSUMED.' : 'No battery V or A could be read from the ring with the guessed key names, so those charts are empty.';

// ---- scrubber panels
const scr=$('scrub'); scr.min=M.t0; scr.max=M.t1; scr.value=M.t0;
function wallStr(t){ if(M.wall_offset_s===null||t<M.sync_mono_s) return 'no synced clock at this time'; return new Date((M.wall_offset_s+t)*1000).toISOString().replace('T',' ').replace('Z',' UTC'); }
let lastClip=-1, imgEl=new Image(), imgIdx=-1;
function nearestAlert(t){ let best=null; D.events.filter(e=>e.alert).map(e=>({t:e.t,k:'alert event'})).concat(D.incidents.map(e=>({t:e.t,k:'incident'}))).forEach(e=>{ if(!best||Math.abs(e.t-t)<Math.abs(best.t-t)) best=e; }); return best; }
function drawImage(){ const cv=$('img'), g=cv.getContext('2d'); g.fillStyle='#0a0e13'; g.fillRect(0,0,cv.width,cv.height); const note=$('imgNote');
  if(!D.images.length){ note.textContent='No review frame or alert JPEG for this boot.'; return; }
  const i=nearestIdx(D.images,T,im=>im.t); const im=D.images[i]; const dt=im.t-T;
  const draw=()=>{ g.fillStyle='#0a0e13'; g.fillRect(0,0,cv.width,cv.height); const s=Math.min(cv.width/imgEl.naturalWidth, cv.height/imgEl.naturalHeight); const w=imgEl.naturalWidth*s, h=imgEl.naturalHeight*s; g.drawImage(imgEl,0,0,w,h);
    let nb=0; if(!im.approx){ const di=nearestIdx(D.dets,im.t,d=>d[0]); if(di>=0&&Math.abs(D.dets[di][0]-im.t)<=0.3){ const d=D.dets[di]; const fs=d[2]; const sx=fs?w/fs[0]:1, sy=fs?h/fs[1]:1;
      d[1].forEach(b=>{ g.strokeStyle=COL[(b[0]<0?9:b[0])%10]; g.lineWidth=2; g.strokeRect(b[2]*sx,b[3]*sy,(b[4]-b[2])*sx,(b[5]-b[3])*sy); g.fillStyle=COL[(b[0]<0?9:b[0])%10]; g.font='11px system-ui'; g.fillText((CL[b[0]]||'?')+(b[1]!==null?' '+b[1].toFixed(2):''),b[2]*sx+2,b[3]*sy+11); nb++; }); } }
    note.textContent=(im.kind==='alert_jpeg'?'alert JPEG':'video frame')+' at '+mmss(im.t-M.t0)+' ('+(dt>=0?'+':'')+dt.toFixed(1)+' s from the scrubber), sha '+im.sha8+(im.approx?'. Time is APPROXIMATE (the JPEG has no capture time): no boxes drawn.':nb?'. Boxes: the detector lines at that frame time (FIELD).':'. No detector line within 0.3 s.')+' reasons: '+(im.reasons.join(', ')||'none'); };
  if(imgIdx!==i){ imgIdx=i; imgEl=new Image(); imgEl.onload=draw; imgEl.src=im.uri; } else draw(); }
function drawClip(){ const box=$('clipBox'); if(!D.clips.length){ box.innerHTML='<span class="mute">No clip was cut for this boot (ffmpeg missing, no anchored video, or nothing to review).</span>'; return; }
  let ci=D.clips.findIndex(c=>T>=c.start&&T<=c.end); const near=ci<0; if(near) ci=nearestIdx(D.clips,T,c=>(c.start+c.end)/2); const c=D.clips[ci];
  if(ci!==lastClip){ lastClip=ci; box.innerHTML=(c.uri?'<video id="vid" controls muted preload="metadata" src="'+c.uri+'"></video>':'<div class="mute">This clip is not inlined (size budget). Open <a href="'+c.rel+'" style="color:#79c0ff">'+c.name+'</a> next to this file.</div>')+'<div class="mute" id="clipNote"></div>'; }
  const v=$('vid'); if(v && !near && Math.abs(v.currentTime-(T-c.start))>0.4 && !playing) { try{ v.currentTime=Math.max(0,T-c.start); }catch(e){} }
  $('clipNote').textContent=(near?'nearest clip, '+Math.abs(((c.start+c.end)/2)-T).toFixed(0)+' s away: ':'clip covers this time: ')+c.name+' ['+mmss(c.start-M.t0)+' to '+mmss(c.end-M.t0)+'], reasons '+c.reasons.join(', ')+'. Video position basis (ASSUMED): '+c.anchor+' ('+c.confidence+' confidence).'; }
function setT(t){ T=Math.min(M.t1,Math.max(M.t0,t)); scr.value=T; render(); history.replaceState(null,'','#t='+T.toFixed(2)); }
function render(){ const p=posAt(T), sp=val(O.v,O.t,T), rp=O.v_reported?val(O.v_reported,O.t,T):null;
  $('clock').textContent=mmss(T-M.t0)+' / '+mmss(M.t1-M.t0);
  const bv=D.battery?val(D.battery.v,D.battery.t,T):null, ba=D.battery?val(D.battery.a,D.battery.t,T):null; const na=nearestAlert(T);
  const di=nearestIdx(D.dets,T,d=>d[0]); const dets=(di>=0&&Math.abs(D.dets[di][0]-T)<=0.3)?D.dets[di][1]:null;
  const rows=[['mono_s','<b>'+T.toFixed(2)+'</b> s <span class="tag field">FIELD</span>'],['wall time',wallStr(T)+' <span class="tag field">FIELD</span>'],
   ['position (odom)',p?p[0].toFixed(1)+', '+p[1].toFixed(1)+' m':'n/a'],['speed',fmt(sp,2,' m/s')+' derived'+(rp!==null?', ring says '+fmt(rp,2)+' <span class="tag assumed">ASSUMED</span>':'')],
   ['battery',bv!==null?fmt(bv,2,' V')+(ba!==null?', '+fmt(ba,2,' A'):''):'not in ring'],
   ['nearest alert',na?na.k+' '+(na.t-T>=0?'in ':'')+Math.abs(na.t-T).toFixed(1)+' s'+(na.t-T>=0?'':' ago'):'none'],
   ['detections now',dets?dets.map(b=>(CL[b[0]]||'class '+b[0])+(b[1]!==null?' '+b[1].toFixed(2):'')).join(', '):'none logged within 0.3 s <span class="mute">(if the log only writes frames with objects, that is expected: A10)</span>']];
  $('read').innerHTML=rows.map(r=>'<div>'+r[0]+'</div><div>'+r[1]+'</div>').join(''); drawMain(); chartDefs.forEach(drawChart); drawDetStrip(); drawImage(); drawClip(); drawSimMap(); }
let playing=false, timer=null; $('play').onclick=()=>{ playing=!playing; $('play').textContent=playing?'pause':'play'; if(playing){ if(T>=M.t1-0.1) T=M.t0; timer=setInterval(()=>{ setT(T+0.1*Number($('rate').value)); if(T>=M.t1){ playing=false; $('play').textContent='play'; clearInterval(timer);} },100);} else clearInterval(timer); };
scr.oninput=()=>setT(Number(scr.value)); document.addEventListener('keydown',e=>{ if(e.key==='ArrowRight') setT(T+(e.shiftKey?5:1)); if(e.key==='ArrowLeft') setT(T-(e.shiftKey?5:1)); });

// ---- sim panel
function drawSimMap(){ const cv=$('simMap'), g=cv.getContext('2d'); const sm=D.sim; const extra=D.fence_polygon.concat(sm&&sm.route_m?sm.route_m:[]); const v=makeView(cv,extra);
  g.clearRect(0,0,cv.width,cv.height); grid(g,v); poly(g,v,D.fence_polygon,'#e3b341',[7,5],true); drawPath(g,v,'#9aa5b1');
  if(sm&&sm.route_m){ poly(g,v,sm.route_m,'#58a6ff',[],true); sm.route_m.forEach(p=>marker(g,v.X(p[0]),v.Y(p[1]),'dot','#58a6ff',4)); }
  const p=posAt(T); if(p) marker(g,v.X(p[0]),v.Y(p[1]),'dot','#fff',6); }
(function sim(){ const sm=D.sim; if(!sm){ $('cmp').innerHTML='<tr><td>No sim comparison: the odom path is too short.</td></tr>'; return; }
  $('simTag').textContent = sm.kind==='sim' ? 'SIM' : 'SIM-ESTIMATE';
  $('simHow').innerHTML = sm.kind==='sim'
   ? '<span class="tag sim">SIM</span>the real odom track was snapped to the simulator\'s route graph and driven by a one-rover policy over '+sm.seeds+' seeds ('+sm.run_horizon_s.toFixed(0)+' s runs for lap, energy and stops; '+(sm.rates_horizon_s/3600).toFixed(0)+' h runs for alert and coverage rates). Ground: uniform '+sm.ground+' <span class="tag assumed">ASSUMED</span>. Kit: '+sm.kit.join(', ')+' <span class="tag assumed">ASSUMED</span>.'
   : '<span class="tag sim">SIM-ESTIMATE</span>the simulator itself did not run ('+(D.sim_note||'not available')+'). The SIM column is plain arithmetic on the simulator\'s assumed numbers.';
  $('cmp').innerHTML='<tr><th>Metric</th><th><span class="tag field">FIELD</span></th><th><span class="tag sim">'+(sm.kind==='sim'?'SIM':'SIM-ESTIMATE')+'</span></th><th>Like for like?</th><th>Note</th></tr>'+D.compare.map(r=>'<tr><td>'+r[0]+'</td><td>'+r[1]+'</td><td>'+r[2]+'</td><td>'+r[3]+'</td><td class="n">'+r[4]+'</td></tr>').join('');
  const can=['Run the real track through the simulator\'s own physics: speed, energy and stuck risk on an assumed uniform ground, sensor false alarms and intruder detections on a stand-in fence.',
   'Score the real track\'s coverage of the same stand-in fence with the same sight range (30 m), so FIELD and SIM coverage use one rule.','Compare lap time, route length, mean speed, stops and alert rates, each marked like for like or not.'];
  const cant=['Load an arbitrary route into the simulator. It takes a site (fence polygon, blocked cells, key spots, docks) and a policy, so the route is imposed through a custom policy on a route graph of 15 m nodes: the snapped route differs from the real one by up to about 10 m.',
   'Know the real fence, ground surface, buildings or slopes. Odom has none of them, so the stand-in fence and the uniform ground are ASSUMED and the coverage and energy comparisons are only as good as those guesses.',
   'Model camera frames. The sim has sensor hit probabilities, not images, so detector bursts have no SIM counterpart.','Say anything about safety or fitness for a task. The SIM numbers use assumed parameters until field data replaces them.'];
  if(sm.kind!=='sim') cant.unshift('Run the simulator on this machine: numpy or the fsp_patrol folder was not found, so the SIM column is an estimate. Point --sim-dir at fsp_patrol (or set FSP_PATROL_DIR) and run replay again.');
  $('can').innerHTML=can.map(s=>'<li>'+s+'</li>').join(''); $('cant').innerHTML=cant.map(s=>'<li>'+s+'</li>').join(''); })();

// ---- assumptions
(function(){ const k=M.keys_used||{}, items=[]; const used=Object.keys(k).map(n=>n+': '+Object.keys(k[n]).join(', ')).join('; ');
  items.push('Odom x, y, speed and battery V, A were found by guessing key names (A2, A3). Keys that matched: '+(used||'none')+'.');
  items.push('mono_s is one monotonic clock per boot_id shared by every stream (A4). Wall time shows only where a synced ts exists (spread '+(M.clock_spread_s===null?'n/a':M.clock_spread_s.toFixed(3)+' s')+').');
  items.push('Video position on the mono clock is a guess (A14); every clip above states its basis and confidence. Alert JPEGs without a capture time are placed at the trigger and marked APPROXIMATE (A12).');
  items.push('The stand-in fence is the route hull grown by 20 m; the sim ground is uniform; the sim kit is camera, radar and lidar. All ASSUMED.');
  items.push('Detection class numbers are read as 0-based indices into: '+CL.join(', ')+' (A8). Box coordinates are pixels of frame_size (A7).');
  items.push('Battery current sign: positive is taken as discharge. Energy figures change sign if that is wrong.');
  items.push('Nothing on this page is a safety claim. FIELD numbers here come from one run and carry no interval; SIM numbers are never mixed into them.');
  $('assume').innerHTML=items.map(s=>'<li>'+s+'</li>').join(''); })();
const h=/#t=([0-9.]+)/.exec(location.hash); setT(h?Number(h[1]):M.t0);
</script></body></html>'''
