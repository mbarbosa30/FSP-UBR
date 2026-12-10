'use strict';
(() => {
  const box = document.getElementById('candidate-checks');
  if (!box) return;
  const node = (tag, text) => Object.assign(document.createElement(tag), {textContent:text});
  const valid = n => Number.isFinite(n) && n >= 0 && n <= 1;
  function draw(payload) {
    box.replaceChildren();
    const r = payload && !payload.demo ? payload.pipeline : null, checks = r?.checks || {};
    function panel(title, text) {
      const a = node('article',''); a.append(node('h3',title),node('p',text)); box.append(a); return a;
    }
    const p = checks.photos || {}, row = p.rows?.find(x=>x.name==='FSP mAP50 (covered classes)');
    const paired = p.status==='done' && valid(row?.value) && valid(row?.before) && p.protocol_sha256 && p.test_set_sha256 && p.parent_checkpoint_sha256;
    const a=panel('Public photographs',paired ? `${p.images} held-out COCO photos · 4 of 7 FSP classes · mAP50` :
      `No matched result published${r ? ' for this pipeline' : ''}. The test covers person, vehicle, clutter and animal; it does not test robot, anomaly or fence damage.`);
    if (paired) {
      for (const [label,value] of [['Starting model',row.before],['Candidate',row.value]]) {
        const line=node('p',''), meter=node('meter','');
        meter.min=0; meter.max=1; meter.value=value; meter.setAttribute('aria-label',label+' mAP50');
        line.append(node('span',label+' '),meter,node('b',' '+(100*value).toFixed(1)+'%')); a.append(line);
      }
      const link=node('a','Source run →'); link.href='/hub/#/run/'+encodeURIComponent(p.run_id || r.id); a.append(link);
    }
    const noise=checks.noise;
    panel('Noise-only audio',noise && ['pass','fail'].includes(noise.outcome) && Number.isFinite(noise.false_alarms_per_h) && noise.hours>0 ?
      `${noise.false_alarms_per_h} false alarms/hour over ${noise.hours} h of held-out MUSAN noise · ${noise.outcome}.` :
      'No measured pass or fail published for this candidate. Completing audio training is not a noise test.');
    const target=panel('On the robot','No target-specific qualification is asserted by this training record. Host speed is not robot latency.');
    const replay=node('a','Compare two models on a local shift →'); replay.href='/paired-replay/'; target.append(replay);
  }
  draw(null);
  document.addEventListener('fsp:evidence',e=>draw(e.detail));
})();
