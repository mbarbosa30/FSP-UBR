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
    const stages = r?.summary?.stages || {};
    const states = {done:'Complete',failed:'Failed',skipped:'Skipped',running:'Running',pending:'Pending',cancelled:'Cancelled'};
    const status = label => states[stages[label]?.status] || 'Unreported';
    const stamp = (parent, label, value) => {
      if (!Number.isFinite(Date.parse(value))) return;
      const time = node('time', value);
      time.dateTime = value;
      parent.append(' · ' + label + ' ', time);
    };
    if (r?.id) {
      const identity = node('p', 'Visible checks for ');
      const source = node('a', r.name || r.id);
      source.href = '/hub/#/run/' + encodeURIComponent(r.id);
      identity.append(source, node('span', ' · ' + (r.live_status || r.status || 'unreported')));
      if (r.live_stage) identity.append(' · Stage ' + r.live_stage);
      stamp(identity, 'Last heartbeat', r.last_heartbeat_at);
      box.append(identity);
    } else {
      box.append(node('p','No recorded pipeline is visible.'));
    }
    function stagePanel(title, key, description) {
      const a = panel(title, status(key) + ' · ' + description);
      const stage = stages[key];
      if (stage?.ended || stage?.started) stamp(a.querySelector('p'), stage.ended ? 'Ended' : 'Started', stage.ended || stage.started);
      return a;
    }
    const p = checks.photos || {}, row = p.rows?.find(x=>x.name==='FSP mAP50 (covered classes)');
    const paired = p.status==='done' && Number.isInteger(p.images) && p.images > 0 && valid(row?.value) && valid(row?.before) && p.protocol_sha256 && p.test_set_sha256 && p.parent_checkpoint_sha256;
    const a=panel('Public photographs',paired ? `${p.images} held-out COCO photos · 4 of 7 FSP classes · mAP50` :
      `${status('real_photo')} · No matched result published for the visible pipeline. This protocol covers person, vehicle, clutter and animal.`);
    if (paired) {
      for (const [label,value] of [['Starting model',row.before],['Candidate',row.value]]) {
        const line=node('p',''), meter=node('meter','');
        meter.min=0; meter.max=1; meter.value=value; meter.setAttribute('aria-label',label+' mAP50');
        line.append(node('span',label+' '),meter,node('b',' '+(100*value).toFixed(1)+'%')); a.append(line);
      }
      const delta = 100 * (row.value - row.before);
      a.append(node('p', `Candidate − starting model · ${delta > 0 ? '+' : ''}${delta.toFixed(1)} percentage points`));
      const link=node('a','Source run →'); link.href='/hub/#/run/'+encodeURIComponent(p.run_id || r.id); a.append(link);
    }
    const noise=checks.noise;
    const audio = panel('Noise-only audio',noise && ['pass','fail'].includes(noise.outcome) && Number.isFinite(noise.false_alarms_per_h) && noise.hours>0 ?
      `${noise.false_alarms_per_h} false alarms/hour over ${noise.hours} h of held-out MUSAN noise · ${noise.outcome}.` :
      `${status('musan')} · A measured outcome for held-out background noise is unpublished.`);
    const audioId = r?.summary?.links?.audio_run;
    if (audioId) {
      const source = node('a', 'Audio run →');
      source.href = '/hub/#/run/' + encodeURIComponent(audioId);
      audio.append(source);
    }
    stagePanel('Held-out evaluation', 'eval', 'Check the run for conditions and metrics.');
    stagePanel('Runtime parity', 'export', 'Export comparison on the frozen test.');
    stagePanel('Shadow package', 'deploy', 'Software intended for observation on the robot.');
    stagePanel('Field alert check', 'field_fa', 'Check the run for the field test scope and results.');
    const target = panel('Target-device measurement', 'Look for a separate, device-specific qualification record.');
    panel('Operational approval', 'This view has no approval record. Review the target-device and field evidence before authorizing operation.');
    const replay=node('a','Compare two models on a local shift →'); replay.href='/paired-replay/'; target.append(replay);
  }
  draw(null);
  document.addEventListener('fsp:evidence',e=>draw(e.detail));
})();
