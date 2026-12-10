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
    if (r?.id) {
      const identity = node('p', 'Visible checks for ');
      const source = node('a', r.name || r.id);
      source.href = '/hub/#/run/' + encodeURIComponent(r.id);
      identity.append(source, node('span', ' · ' + (r.live_status || r.status || 'unreported')));
      box.append(identity);
    }
    const p = checks.photos || {}, row = p.rows?.find(x=>x.name==='FSP mAP50 (covered classes)');
    const paired = p.status==='done' && valid(row?.value) && valid(row?.before) && p.protocol_sha256 && p.test_set_sha256 && p.parent_checkpoint_sha256;
    const a=panel('Public photographs',paired ? `${p.images} held-out COCO photos · 4 of 7 FSP classes · mAP50` :
      `No matched result published${r ? ' for this pipeline' : ''}. This test covers four classes: person, vehicle, clutter and animal.`);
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
      'A measured pass or fail for held-out background noise is unpublished.');
    const stages = r?.summary?.stages || {};
    const status = label => ({done:'Complete',failed:'Failed',skipped:'Skipped',running:'Running',pending:'Pending',cancelled:'Cancelled'}[stages[label]?.status] || 'Unreported');
    panel('Runtime parity', status('export') + ' · export comparison on the frozen test.');
    panel('Shadow package', status('deploy') + ' · software intended for observation on the robot.');
    const target = panel('Target-device measurement', 'Look for a separate, device-specific qualification record.');
    const replay=node('a','Compare two models on a local shift →'); replay.href='/paired-replay/'; target.append(replay);
  }
  draw(null);
  document.addEventListener('fsp:evidence',e=>draw(e.detail));
})();
