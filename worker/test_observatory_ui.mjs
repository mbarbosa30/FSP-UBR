// Real browser, loopback-only fixtures. Run: node --test worker/test_observatory_ui.mjs
// Set CHROME_BIN if Chrome/Chromium is not at the platform default.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../web/',import.meta.url));
const sha='a'.repeat(64), posted='2025-03-01T10:00:00Z';
const model={type:'model',id:'hj/patrol-det-b-full',name:'Test detector',updated:posted,card:{eval:{
  map50:.67,images:20,run_id:'fixture-detector',split:'test',test_set_sha256:sha,
  by_camera:{hbin:{low:{recall:.8,images:10}}}
}}};
const recorded={...model.card.eval,label:'SIM',role:'final',conf:.3,iou:.5,
  by_condition:{dusk:{passes:2,trials:5},missing:{passes:null,trials:7}},by_class:{person:{passes:0,trials:4}},resolution:640};
const dataset={type:'dataset',id:'fixture/corpus',visibility:'public',name:'Fixture mixed corpus',updated:posted,
  card:{splits:{source:'mixed',images:{train:14,valid:0,test:null}}}};

test('overview separates the schematic, simulation outcomes and source records across refreshes', {timeout:90000}, async t=>{
  let state='recorded', role='public';
  const unavailable = { type:'model', id:'fixture/missing', name:'Missing replay model', updated:'2025-03-02', card:{replay:'missing.json'} };
  const playable = { ...model, card:{ ...model.card, replay:'available.json' } };
  const frame = { key:'sample.jpg', gt:[['person',0,0,.2,.3,null,true]], pred:[], false_alarms:0 };

  const server=createServer(async(req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    if(path.startsWith('/api/')){
      res.setHeader('content-type','application/json');
      if(state==='failed'){res.writeHead(503);res.end('{}');return;}
      const demo=state==='demo', empty=state==='empty';
      if (path === '/api/blob/missing.json' || (path === '/api/field/status' && state === 'routes' && role === 'public')) {
        res.writeHead(404); res.end('{}'); return;
      }
      if (path === '/api/runs' && state === 'routes-unavailable') {
        res.writeHead(503); res.end('{}'); return;
      }

      const payload={
        '/api/items':{items:empty?[]:state.startsWith('routes')?[unavailable,playable]:[model,dataset]},
        '/api/items/model/fixture/missing':{item:unavailable},
        '/api/blob/available.json':{frames:[frame]},
        '/api/summary':{items:[],runs:[],role},
        '/api/evals':{evals:empty?[]:[{posted,run_id:recorded.run_id,eval:recorded}]},
        '/api/runs':{runs:empty||state==='routes'?[]:[{id:'fixture-pipeline',kind:'pipeline',name:'Test pipeline',status:'done',started:posted}]},
        '/api/analysis':{detectors:[],cells:{},patrol:null},
        '/api/field/status':empty?{}:{sessions_checked:3,verified_sessions:2,latest_report_at:posted},
        '/api/observatory':empty?{}:{items:[model],pipeline:{id:'fixture-pipeline',name:'Test pipeline',status:'done',started:posted,summary:{stages:{train:{status:'done'}}}},
          telemetry:[{t:new Date(Date.now()-600000).toISOString(),gpu_util:27,temp_c:30}]}
      }[path];
      res.end(JSON.stringify({...payload,demo}));return;
    }
    try {
      const filename=resolve(root,'.'+(path.endsWith('/')?path+'index.html':path));
      if(!filename.startsWith(resolve(root)+sep))throw Error();
      const type={html:'text/html',js:'application/javascript',css:'text/css',json:'application/json',svg:'image/svg+xml',woff2:'font/woff2'}[filename.split('.').pop()];
      let body=await readFile(filename);
      if(filename.endsWith('index.html'))body=body.toString().replace('<head>',`<head><script>
        window.refreshers=new Map();for(const name of ['setTimeout','setInterval']){
          const native=window[name];window[name]=(fn,ms,...a)=>{if(ms>=30000){refreshers.set(fn,ms);return 1}return native(fn,ms,...a)}
        }window.refreshAll=()=>Promise.all([...refreshers.keys()].map(fn=>fn()));</script>`);
      res.setHeader('content-type',type || 'application/octet-stream');res.end(body);
    }catch{res.writeHead(404);res.end();}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>server.close());
  const profile=await mkdtemp(join(tmpdir(),'fsp-observatory-ui-'));
  const chrome=process.env.CHROME_BIN || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':'chromium');
  const browser=spawn(chrome,['--headless','--disable-background-networking','--disable-component-update','--no-first-run',
    '--remote-debugging-pipe','--user-data-dir='+profile,'about:blank'],{stdio:['ignore','ignore','ignore','pipe','pipe']});
  try { await once(browser,'spawn'); }
  catch(e) { await rm(profile,{recursive:true,force:true}); throw Error(`Cannot start ${chrome}; set CHROME_BIN (${e.message})`); }
  const pending=new Map(), errors=[];
  let id=0, buf='', sessionId;
  const stopped=once(browser,'exit');
  browser.once('exit', code => {
    for (const p of pending.values()) p.reject(Error(`Chrome exited during ${p.method} (${code})`));
    pending.clear();
  });
  t.after(async()=>{browser.kill();await stopped.catch(()=>{});await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  browser.stdio[4].setEncoding('utf8').on('data',s=>{
    buf+=s;
    for(let i;(i=buf.indexOf('\0'))>=0;){
      const m=JSON.parse(buf.slice(0,i));buf=buf.slice(i+1);
      if(m.method==='Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result);}
    }
  });
  function cdp(method,params={},session=sessionId){return new Promise((resolve,reject)=>{
    pending.set(++id,{resolve,reject,method});browser.stdio[3].write(JSON.stringify({id,method,params,sessionId:session})+'\0');
  });}
  const {targetId}=await cdp('Target.createTarget',{url:'about:blank'});
  ({sessionId}=await cdp('Target.attachToTarget',{targetId,flatten:true}));
  const evaluate=async(expression)=>{
    const r=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    assert.ok(!r.exceptionDetails,r.exceptionDetails?.exception?.description);return r.result.value;
  };
  async function until(expression){for(let i=0;i<100;i++){if(await evaluate(expression))return;await delay(25);}assert.fail(`${expression}: ${errors.join('; ')}`);}
  const key=async(key,code,vk)=>{for(const type of ['keyDown','keyUp'])await cdp('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,...(type==='keyDown'&&key==='Enter'?{text:'\r'}:{})});};
  await cdp('Runtime.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:375,height:812,deviceScaleFactor:1,mobile:true});
  await cdp('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/#intel-workbench`});
  await until(`document.querySelector('#regime-readout')?.textContent.includes('2 / 5 objects') && document.querySelector('#wb-fleet-n') && window.refreshers.size>=5`);
  assert.ok(await evaluate(`document.querySelector('.brief-instruments').open`),'instrument deep link opens its disclosure');
  assert.match(await evaluate(`document.querySelector('.brief-case-hearing').innerText`),/6.125/);
  await evaluate(`document.querySelector('input[value="hearing"]').focus()`);
  await key('ArrowRight','ArrowRight',39);
  assert.ok(await evaluate(`document.querySelector('.brief-case-detection').getClientRects().length > 0 &&
    document.querySelector('.brief-case-hearing').getClientRects().length === 0`),'keyboard switches to the detection case');
  assert.ok(await evaluate(`document.documentElement.scrollWidth<=375`),'mobile overview fits viewport');
  assert.ok(await evaluate(`document.querySelector('#regime-source').innerText.includes('2025-03-01') && document.querySelector('#regime-source a').href.endsWith('fixture-detector')`));
  assert.match(await evaluate(`document.querySelector('#telemetry-fresh').innerText`),/Stale/);
  assert.match(await evaluate(`document.querySelector('#evidence-horizon').innerText`),/Hash-verified sessions: 2/);
  assert.match(await evaluate(`document.querySelector('#dataset-splits').innerText`),/0 images/);
  assert.equal(await evaluate(`document.querySelector('#dataset-splits').innerText.includes('test')`),false);
  await evaluate(`const group=document.querySelector('#regime-group');group.value='by_class';group.dispatchEvent(new Event('change'));`);
  assert.match(await evaluate(`document.querySelector('#regime-readout').innerText`),/0 \/ 4 objects/);
  await evaluate(`const pin=document.querySelector('[data-node="2"]');pin.focus()`);
  await key('Enter','Enter',13);
  assert.deepEqual(await evaluate(`[pin===document.activeElement,pin.getAttribute('aria-pressed'),document.querySelector('#node-inspection').innerText.split(' · ')[0],document.querySelector('#node-inspection').offsetHeight>0]`),[true,'true','Boundary',true]);
  for(const slider of ['tac-scrub-range','wb-fleet-n']){
    const rect=await evaluate(`(()=>{const e=document.getElementById('${slider}');e.scrollIntoView({block:'center'});e.focus({preventScroll:true});const r=e.getBoundingClientRect();return {x:r.x,y:r.y+r.height/2,w:r.width}})()`);
    await key('Home','Home',36);
    await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:rect.x+8,y:rect.y,button:'left',buttons:1,clickCount:1});
    for(const f of [.3,.6,.98])await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:rect.x+rect.w*f,y:rect.y,button:'left',buttons:1});
    await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:rect.x+rect.w*.98,y:rect.y,button:'left',clickCount:1});
    const afterDrag=await evaluate(`(()=>{const e=document.getElementById('${slider}');return {active:document.activeElement.id,value:e.valueAsNumber,max:+e.max,hit:document.elementFromPoint(${rect.x+10},${rect.y})?.outerHTML.slice(0,200),width:innerWidth,scale:visualViewport.scale}})()`);
    assert.ok(afterDrag.active===slider && afterDrag.value>=afterDrag.max*.98,`${slider}: continuous drag preserves element and focus: ${JSON.stringify({rect,afterDrag})}`);
    await key('Home','Home',36);
    assert.ok(await evaluate(`document.activeElement.value==='0'`),`${slider}: keyboard adjustment`);
  }
  await evaluate(`document.querySelector('[data-channel="thermal"]').click()`);
  assert.ok(await evaluate(`document.getElementById('hero-tactical-map').hidden && document.getElementById('world-image').alt.includes('Thermal')`));
  await evaluate(`location.hash='evidence'`);
  await until(`!document.querySelector('[data-workspace="evidence"]').hidden`);
  assert.equal(await evaluate(`document.querySelector('[data-workspace="evidence"] h2').textContent`),'Readiness');
  assert.match(await evaluate(`document.querySelector('#candidate-checks').textContent`),/Visible checks for Test pipeline/);
  assert.match(await evaluate(`document.querySelector('#candidate-checks').textContent`),/Operational approvalThis view has no approval record/);
  assert.equal(await evaluate(`document.querySelector('#registry-flow').closest('[data-workspace]').dataset.workspace`),'registry');
  await evaluate(`location.hash='calibration-plot'`);await until(`!document.querySelector('[data-workspace="perception"]').hidden`);
  await evaluate(`document.querySelector('#workspace-picker').value='fleet';document.querySelector('#workspace-picker').dispatchEvent(new Event('change'))`);
  await until(`location.hash==='#fleet' && !document.querySelector('[data-workspace="fleet"]').hidden`);
  assert.ok(await evaluate(`document.querySelector('a[href="/paired-replay/"]').textContent.includes('local-only')`));
  for (const width of [320,1280]) {
    await cdp('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:width<600});
    for (const view of ['learning','analysis','perception','fleet','registry','evidence','overview']) {
      await evaluate(`location.hash='${view}'`);await until(`!document.querySelector('[data-workspace="${view}"]').hidden`);
      assert.equal(await evaluate(`document.querySelectorAll('[data-workspace]:not([hidden])').length`),1);
      assert.equal(await evaluate(`document.querySelector('#workspace-picker').value`),view);
      if (!await evaluate(`document.documentElement.scrollWidth<=${width}`)) {
        const outside=await evaluate(`Array.from(document.querySelectorAll('body *')).filter(e=>e.getBoundingClientRect().right>${width} && !e.closest('.heat-wrap')).slice(0,12).map(e=>[e.tagName,e.id,e.className?.baseVal??e.className,Math.round(e.getBoundingClientRect().right)])`);
        assert.fail(`${view} overflows ${width}px: ${JSON.stringify(outside)}`);
      }
    }
  }
  for(const mode of ['failed','empty','demo','recorded']) {
    state=mode;await evaluate(`window.refreshAll()`);
    const has=mode==='recorded';
    assert.equal(await evaluate(`document.querySelector('#regime-readout').textContent.includes('0 / 4 objects')`),has);
    assert.equal(await evaluate(`document.querySelector('#hero-live-cta').href.endsWith('fixture-pipeline')`),has);
    assert.equal(await evaluate(`document.querySelector('#gpu-peak').textContent==='27%'`),has);
    assert.equal(await evaluate(`document.querySelector('#study-run').hasAttribute('href')`),has);
    assert.equal(await evaluate(`document.querySelector('#evidence-horizon').textContent.includes('Hash-verified sessions: 2')`),has);
    assert.equal(await evaluate(`document.querySelector('#pipeline-funnel').textContent.includes('1 / 1')`),has);
    assert.equal(await evaluate(`document.querySelector('#resource-list').textContent.includes('Test detector')`),has);
    assert.equal(await evaluate(`document.querySelector('#dataset-splits').textContent.includes('14 images')`),has);
  }
  state='routes';
  const url = `http://127.0.0.1:${server.address().port}`;
  await cdp('Page.navigate',{url:url+'/hub/#/evaluate/watch'});
  await until(`document.querySelector('#pn')?.textContent === '1 / 1'`);
  assert.ok(await evaluate(`document.querySelector('#app a[href*="hj%2Fpatrol-det-b-full"]').textContent.includes('Model card')`));
  await evaluate(`location.hash='#/evaluate/watch/fixture%2Fmissing'`);
  await until(`document.querySelector('#app h1')?.textContent === 'Replay unavailable'`);
  assert.ok(await evaluate(`document.querySelector('#app').textContent.includes('Missing replay model') &&
    document.querySelector('#app a[href$="watch/hj%2Fpatrol-det-b-full"]') && !document.querySelector('#pl')`));
  await evaluate(`location.hash='#/field'`);
  await until(`document.querySelector('#app h1')?.textContent === 'Field status is private'`);
  assert.ok(await evaluate(`!document.querySelector('#app').textContent.includes('No rover reports')`));
  role='member';
  await evaluate(`window.location.reload()`);
  await until(`document.querySelector('#app h1')?.textContent === 'No rover reports in this view.'`);
  state='routes-unavailable';
  await evaluate(`window.location.reload()`);
  await until(`document.querySelector('#app h1')?.textContent === 'Field status unavailable'`);
  state='routes'; role='public';
  await cdp('Page.navigate',{url:url+'/field/?lang=pt'});
  await until(`document.querySelector('#field-sync')?.textContent === 'Estado reservado à equipa'`);
  await cdp('Page.navigate',{url:url+'/hub/#/story'});
  await until(`location.pathname === '/story/' && document.querySelector('h1')?.textContent === 'Patrols that learn.'`);
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:850,deviceScaleFactor:1,mobile:true});
  assert.ok(await evaluate(`document.documentElement.scrollWidth <= 390`),'story fits mobile');
  assert.deepEqual(errors,[]);

});
