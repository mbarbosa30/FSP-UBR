'use strict';
(() => {
  const arms = ['learned', 'scheduler', 'surprise_rule', 'muted', 'deaf', 'vision_only',
    'no_memory', 'wrong_memory', 'no_vision'];
  const counts = ['both_selected', 'both_seen', 'both_delivered', 'timely_jobs', 'overlap_unmatched',
    'quiet_pages', 'quiet_windows_with_page', 'single_delivered', 'single_unmatched',
    'changed_order', 'changed_slots'];
  const pairedKeys = {delivered: 'both_delivered', seen: 'both_seen', selected: 'both_selected'};
  const primary = ['scheduler', 'muted', 'no_memory', 'vision_only', 'surprise_rule'];
  const burdenKeys = ['quiet_pages', 'overlap_unmatched', 'single_unmatched'];
  const bars = [
    ['both_selected', 'Both bays inspected'],
    ['both_seen', 'Both seen within 30 seconds'],
    ['both_delivered', 'Both notifications within 60 seconds'],
  ];

  const integer = (value, limit) => Number.isInteger(value) && value >= 0 && value <= limit;

  function validArm(arm, sites) {
    if (!arm || counts.some(key => !integer(arm[key], key === 'timely_jobs' ? sites * 2 : sites * 2))) return false;
    return arm.both_delivered <= arm.both_seen && arm.both_seen <= arm.both_selected
      && arm.both_selected <= sites && arm.single_delivered <= sites
      && arm.changed_order <= sites && arm.changed_slots <= sites
      && arm.quiet_windows_with_page <= sites && arm.quiet_windows_with_page <= arm.quiet_pages
      && arm.timely_jobs >= arm.both_delivered * 2
      && arm.timely_jobs - arm.both_delivered * 2 <= sites - arm.both_delivered;
  }

  function validGap(item, gap) {
    return item && Number.isFinite(item.pp) && item.pp === gap
      && Array.isArray(item.ci95_pp) && item.ci95_pp.length === 2
      && item.ci95_pp.every(Number.isFinite) && item.ci95_pp[0] <= item.pp && item.pp <= item.ci95_pp[1]
      && integer(item.wins, 100) && integer(item.losses, 100)
      && item.wins + item.losses <= 100 && item.wins - item.losses === item.pp;
  }

  function valid(data) {
    if (data?.benchmark !== 'site-v22' || data.label !== 'SIM' || data.scope !== 'development'
      || data.release !== false || data.sites !== 100 || data.train_sites !== 24 || data.slots !== 2
      || !data.arms || !data.paired) return false;
    if (Object.keys(data.arms).sort().join() !== arms.slice().sort().join()) return false;
    if (!arms.every(name => validArm(data.arms[name], data.sites))) return false;
    const learned = data.arms.learned;
    const contrasts = arms.filter(name => name !== 'learned');
    if (Object.keys(data.paired).sort().join() !== contrasts.slice().sort().join()) return false;
    for (const name of contrasts) {
      for (const [key, field] of Object.entries(pairedKeys)) {
        if (!validGap(data.paired[name][key], learned[field] - data.arms[name][field])) return false;
      }
    }
    const error = data.normal_error;
    if (!error || ['site', 'fleet', 'wrong_site'].some(key => !Array.isArray(error[key])
      || error[key].length !== 2 || error[key].some(value => !Number.isFinite(value) || value < 0))) return false;
    const advantage = primary.every(name => data.paired[name].delivered.ci95_pp[0] > 0);
    const burden = primary.every(name => burdenKeys.every(key => learned[key] <= data.arms[name][key]));
    return data.delivery_advantage === advantage && data.burden_no_higher === burden
      && data.improvement_shown === (advantage && burden);
  }

  function validPrevious(data) {
    const rows = [data?.controls?.scheduler, data?.controls?.no_audio];
    return data?.benchmark === 'site-v21' && data.label === 'SIM' && data.scope === 'development'
      && data.release === false && data.learned === null
      && rows.every(row => row?.sites === 100 && integer(row.both_delivered, 100) && integer(row.timely_jobs, 200));
  }

  const places = value => Number.isInteger(value) ? String(value) : value.toFixed(2);

  function show(data, doc, previous) {
    const node = id => doc.getElementById(id);
    const text = (id, value) => { node(id).textContent = value; };
    const panel = node('yard-panel');
    if (!valid(data)) {
      text('yard-pairs', '—');
      text('yard-verdict', 'Verified SIM results unavailable.');
      panel.hidden = true;
      text('yard-normal', '');
    } else {
      const learned = data.arms.learned;
      const muted = data.arms.muted;
      const hearingFree = data.arms.vision_only.both_delivered === learned.both_delivered
        && muted.both_delivered === learned.both_delivered;
      text('yard-pairs', `${learned.both_delivered}/${data.sites}`);
      text('yard-verdict', hearingFree && !data.improvement_shown
        ? `This run did not clear the predeclared delivery gain. The learned policy, muted live sound, and a hearing-free fit each delivered both notifications at ${learned.both_delivered} of ${data.sites} sites. The live sound changed the inspected pair at ${muted.changed_slots} ${muted.changed_slots === 1 ? 'site' : 'sites'}. With no local memory, both notifications arrived at ${data.arms.no_memory.both_delivered} sites.`
        : data.improvement_shown
          ? `The predeclared delivery gain cleared against every primary control, with no higher page burden. Both notifications arrived at ${learned.both_delivered} of ${data.sites} sites.`
          : `This run did not clear the predeclared delivery gain. Both notifications arrived at ${learned.both_delivered} of ${data.sites} sites.`);
      const error = data.normal_error;
      const figure = value => value.toFixed(2);
      text('yard-normal', `Quiet-window forecast error, in training-set standard deviations. Vision: site ${figure(error.site[1])}, fleet ${figure(error.fleet[1])}, another site ${figure(error.wrong_site[1])}. Sound: site ${figure(error.site[0])}, fleet ${figure(error.fleet[0])}, another site ${figure(error.wrong_site[0])}.`);
      const select = node('yard-compare');
      function draw() {
        const name = select.value;
        const other = data.arms[name];
        const host = node('yard-bars');
        host.replaceChildren();
        for (const [key, label] of bars) {
          const row = doc.createElement('div');
          const caption = doc.createElement('span');
          caption.textContent = label;
          const value = doc.createElement('b');
          value.textContent = `${learned[key]} versus ${other[key]}`;
          row.append(caption, value);
          for (const [count, tone] of [[learned[key], 'learned'], [other[key], 'compare']]) {
            const track = doc.createElement('div');
            track.className = 'track';
            track.setAttribute('data-arm', tone);
            const fill = doc.createElement('i');
            fill.style.width = `${100 * count / data.sites}%`;
            track.append(fill);
            row.append(track);
          }
          host.append(row);
        }
        const gap = data.paired[name].delivered;
        const lead = gap.pp === 0
          ? 'The two policies delivered both notifications at the same number of sites.'
          : `The learned policy was ${gap.pp > 0 ? 'ahead' : 'behind'} by ${places(Math.abs(gap.pp))} percentage points.`;
        text('yard-difference', `${lead} Paired 95% interval: ${places(gap.ci95_pp[0])} to ${places(gap.ci95_pp[1])}. Ahead on ${gap.wins} sites, behind on ${gap.losses}.`);
        text('yard-cost', `Quiet-window pages: ${learned.quiet_pages} versus ${other.quiet_pages}. Unmatched overlap pages: ${learned.overlap_unmatched} versus ${other.overlap_unmatched}. Single-job notifications: ${learned.single_delivered} versus ${other.single_delivered}, unmatched ${learned.single_unmatched} versus ${other.single_unmatched}.`);
      }
      select.onchange = draw;
      draw();
      panel.hidden = false;
    }
    const earlier = node('yard-previous');
    if (!validPrevious(previous)) {
      earlier.textContent = 'The separate v21 contested-night score is not available.';
      return;
    }
    const scheduler = previous.controls.scheduler;
    const silent = previous.controls.no_audio;
    earlier.textContent = `v21 contested nights are a separate family, and the learned policy has no finished result there. On the finished controls, the scheduler delivered both jobs at ${scheduler.both_delivered} of ${scheduler.sites} sites and the no-audio control at ${silent.both_delivered}.`;
  }

  if (typeof document === 'undefined') {
    globalThis.FSPLivingSite = {valid, validPrevious, show};
    return;
  }
  const read = path => fetch(path, {credentials: 'omit', redirect: 'error', cache: 'no-store'})
    .then(response => response.ok ? response.json() : null).catch(() => null);
  Promise.all(['/sim/site-v22-report.json', '/sim/site-v21-overlap.json'].map(read))
    .then(([report, previous]) => show(report, document, previous));
})();
