// huggingJorge hub: the audio run page (fsp_audio/train.py). Additive: analytics.js vRun hands audio runs here.
// Every number on this page is SIM (simulated 4-microphone scenes) except latency, which carries its machine's label.
function hbarsCI(rows, { w = 640, max = 1, fmt = v => pct(v, 0), lw = 150 } = {}) {   // rows: [{label, v, lo, hi, note}]
  if (MOB()) w = Math.min(w, MW()); if (!rows.length) return '<div class="empty">No data</div>';
  const rowh = 26, X = v => lw + (w - lw - 70) * Math.max(0, Math.min(1, (v ?? 0) / max)); let g = '';
  rows.forEach((r, i) => { const y = i * rowh + 4;
    g += `<text x="${lw - 8}" y="${y + 13}" text-anchor="end" style="fill:var(--ink)">${esc(r.label)}</text><rect x="${lw}" y="${y + 3}" width="${Math.max(1, X(r.v) - lw)}" height="12" rx="3" fill="${r.col || C[2]}" opacity=".85"/>`;
    if (r.lo != null && r.hi != null) g += `<line x1="${X(r.lo)}" x2="${X(r.hi)}" y1="${y + 9}" y2="${y + 9}" stroke="var(--ink)" stroke-width="1.5" opacity=".6"/>`;
    g += `<text x="${X(Math.max(r.v ?? 0, r.hi ?? 0)) + 6}" y="${y + 13}" style="fill:var(--mut)">${esc(r.v == null ? '–' : fmt(r.v))}${r.note ? ' · ' + esc(r.note) : ''}</text>`; });
  return `<svg class="ch" viewBox="0 0 ${w} ${rows.length * rowh + 8}">${g}</svg>`;
}
const AUD_NOTE = 'Simulated outdoor scenes heard by a 4-microphone circular array (ReSpeaker XVF3800 class). The microphone positions, the rover\'s own noise, wind and mount are assumed until the field recording replaces them, so these numbers say how the method behaves, not how the rover will hear. Voice means only "a voice is present": nothing is transcribed. See docs/audio.md.';

async function vAudioRun(r) {
  LIVE = r.status === 'running';
  const S = r.summary || {}, E = S.audio || null, s = r.series || {};
  const sig = await signBadge(S.attestation, 'audio model and score');
  const curve = (k, name, col, f) => (s[k] || []).length ? panel('s6', name + ' ' + SIMB, 'Validation scenes (not the test scenes), per epoch.', alt(lineChart({ series: [{ name, color: col, pts: s[k] }], xfmt: v => 'ep ' + v, yfmt: f, h: 180 }), name + ' per epoch')) : '';
  const curves = curve('val/intrusion_recall_at_budget', 'intrusion recall at 1/h', C[2], v => pct(v, 0)) + curve('val/macro_f1', 'macro F1, classification', C[5] || C[2], v => v.toFixed(2)) + curve('val/doa_median_deg', 'direction error, median deg', C[1], v => v.toFixed(0)) + curve('val/recall', 'event recall, classification', C[3], v => pct(v, 0)) + curve('train/loss', 'training loss', C[0], v => v.toFixed(3));
  let body = '';
  if (E) {
    const ph = E.patrol_hearing || null;
    const phRows = ph && ph.by_class ? Object.entries(ph.by_class).map(([c, v]) => ({ label: c.replace(/_/g, ' '), v: v.recall, lo: v.recall_ci95?.[0], hi: v.recall_ci95?.[1], note: v.direction_median_deg == null ? 'n=' + v.n : 'n=' + v.n + ' · ' + v.direction_median_deg + '°' })) : [];
    const phPanel = phRows.length ? panel('s12', 'The patrol ear: each intrusion at 1 false alarm per hour ' + SIMB, `Threshold ${esc(ph.threshold)} keeps validation false alarms within 1 per hour. Pooled intrusion recall ${pct(ph.pooled_recall, 0)} (n=${fmtN(ph.pooled_n)}). Synthetic background at that threshold: ${ph.sim_background_false_alarms_per_h ?? '–'} per hour. This is the ear a patrol installs. The panels below are the classification threshold, a different question.`, alt(hbarsCI(phRows), 'Intrusion recall at 1 false alarm per hour')) : '';
    const pc = Object.entries(E.per_class || {});
    const f1 = hbarsCI(pc.map(([c, v]) => ({ label: c.replace('_', ' '), v: v.f1, note: 'n=' + v.n })), { fmt: v => v.toFixed(2) });
    const rec = hbarsCI(pc.map(([c, v]) => ({ label: c.replace('_', ' '), v: v.recall, lo: v.recall_ci95?.[0], hi: v.recall_ci95?.[1], col: C[1] })));
    const dz = E.doa || {}, bz = E.baseline?.doa_oracle_frames || {};
    const maxDeg = Math.max(30, ...Object.values(dz.by_snr_db || {}).map(x => x.p90_deg || 0), ...Object.values(dz.by_range_m || {}).map(x => x.p90_deg || 0));
    const doaRows = o => Object.entries(o || {}).map(([k, v]) => ({ label: k, v: v.median_deg, hi: v.p90_deg, lo: v.median_deg, note: `p90 ${v.p90_deg}° · n=${v.n}`, col: C[4] }));
    const fa = E.false_alarms || {}, traps = Object.entries(E.false_alarms_by_trap || {});
    const faMax = Math.max(1, ...traps.map(([, v]) => v.hi || 0));
    const ops = E.operating_points || {}, bops = E.baseline?.operating_points || {};
    const opBs = Object.keys(ops.any_event || {}).sort((a, b) => +a - +b);
    const opSer = (src, name, col, dash) => { const pts = opBs.map(b => { const o = src?.[b] || {}; return o.recall != null ? [Math.log10(+b), o.recall] : null; }).filter(Boolean); return pts.length ? { name, color: col, pts, dash } : null; };
    const opChart = opBs.length ? alt(lineChart({ series: [opSer(ops.all_classes, 'all classes', C[0]), opSer(ops.intrusion_cues, 'intrusion cues', C[1]), opSer(ops.any_event, 'any event (model)', C[2]), opSer(bops, 'any event (baseline)', C[4], true)].filter(Boolean), xfmt: v => (10 ** v) + ' /h', yfmt: v => pct(v, 0), ylo: 0, yhi: 1, h: 240 }), 'Recall vs false-alarm budget, model and baseline') : '';
    const opUnres = opBs.filter(b => (ops.any_event?.[b] || {}).resolvable === false);
    const opFA = opBs.map(b => { const y = ops.any_event?.[b] || {}; return y.test_false_alarms_per_h != null ? `≤ ${b}/h: ${y.test_false_alarms_per_h} (${y.test_false_alarms_per_h_ci95?.[0] ?? '–'} to ${y.test_false_alarms_per_h_ci95?.[1] ?? '–'})` : null; }).filter(Boolean).join(' · ');
    const opBody = opChart + (opFA ? `<p class="how" style="margin-top:8px">Test false alarms per hour (model, any event): ${esc(opFA)}.</p>` : '') + (opUnres.length ? `<p class="how"><b>Not resolvable at ${opUnres.map(b => '≤ ' + b + '/h').join(', ')}:</b> the validation background is shorter than 1 / budget hours, so those points do not really hold the budget.</p>` : '');
    const m = E.model || {};
    const ex = (S.examples || []).map(x => `<figure class="aud-ex"><img src="/api/blob/${esc(x.key)}" alt="Simulated example: spectrogram of one microphone and the bearings over time, true (circles) and predicted (squares): ${esc(x.title)}" loading="lazy" style="width:100%;border-radius:8px"><figcaption class="dim" style="font-size:12px">${esc(x.title)} ${SIMB}</figcaption></figure>`).join('');
    body = `<div class="grid g12">
      ${phPanel}
      ${panel('s6', 'Classification threshold: event F1 ' + SIMB, `Held-out simulated scenes, ${fmtN(E.clips)} clips, threshold ${esc(E.threshold)} chosen to maximise macro F1 (${E.pooled?.macro_f1 ?? '–'}). This is not the ear a patrol installs. A threshold that maximises F1 can alarm many times an hour.`, alt(f1, 'Event F1 per class at the classification threshold'))}
      ${panel('s6', 'Classification threshold: events found, 95% CI ' + SIMB, `Same classification threshold as the F1 panel, not the patrol ear. Pooled recall ${pct(E.pooled?.recall, 0)} (${pct(E.pooled?.recall_ci95?.[0], 0)} to ${pct(E.pooled?.recall_ci95?.[1], 0)}, n=${fmtN(E.pooled?.n)}).`, alt(rec, 'Recall per class at the classification threshold'))}
      ${panel('s6', 'Direction error by signal-to-background ratio ' + SIMB, `Median bar, p90 in the note, degrees. All matched events: median ${dz.median_deg ?? '–'}°, p90 ${dz.p90_deg ?? '–'}° (n=${dz.n ?? 0}). Reference, SRP-PHAT on the true event frames: median ${bz.median_deg ?? '–'}°, p90 ${bz.p90_deg ?? '–'}°.`, alt(hbarsCI(doaRows(dz.by_snr_db), { max: maxDeg, fmt: v => v.toFixed(0) + '°', lw: 90 }), 'Direction error by SNR'))}
      ${panel('s6', 'Direction error by range ' + SIMB, 'Same events, by the source\'s distance in metres.', alt(hbarsCI(doaRows(dz.by_range_m), { max: maxDeg, fmt: v => v.toFixed(0) + '°', lw: 90 }), 'Direction error by range'))}
      ${panel('s6', 'Classification threshold: false alarms per hour ' + SIMB, `Not the patrol ear. ${fa.count ?? '–'} events in ${fa.hours ?? '–'} h of synthetic trap scenes at the macro-F1 threshold: <b>${fa.per_hour ?? '–'} per hour</b> (exact 95% CI ${fa.per_hour_ci95?.[0] ?? '–'} to ${fa.per_hour_ci95?.[1] ?? '–'}). By trap:`, alt(hbarsCI(traps.map(([k, v]) => ({ label: k.replace(/_/g, ' '), v: v.per_hour, lo: v.lo, hi: v.hi, col: C[4], note: `${v.count} in ${v.hours} h` })), { max: faMax, fmt: v => (+v).toFixed(1) + ' /h' }), 'False alarms per hour by trap at the classification threshold'))}
      ${panel('s6', 'Recall by signal-to-background ratio ' + SIMB, 'Every class pooled, exact intervals.', alt(hbarsCI(Object.entries(E.recall_by_snr_db || {}).map(([k, v]) => ({ label: k + ' dB', v: v.recall, lo: v.ci95?.[0], hi: v.ci95?.[1], note: 'n=' + v.n, col: C[1] })), { lw: 90 }), 'Recall by SNR'))}
      ${panel('s12', 'Recall at a fixed false-alarm budget ' + SIMB, 'Threshold: the lowest whose false alarms per hour on validation background audio fit the budget; recall and false alarms measured on the test audio. Intrusion cues: fence, cutting, footsteps, voice, glass, bang. The baseline (energy detector + SRP-PHAT, no learning) only says "something happened", so compare it with the any-event line. Horizontal axis is logarithmic: each step is ten times the false alarms per hour.', opBody)}
      ${ex ? panel('s12', 'Examples ' + SIMB, 'One microphone\'s spectrogram, then the bearing of each sound over time: circles are the truth, squares are the model, one colour per class.', `<div class="grid g12">${ex.replace(/<figure/g, '<figure class="s6"')}</div>`) : ''}
      ${panel('s12', 'Size and speed', `${fmtN(m.params)} parameters, ${m.macs_per_s_audio != null ? (m.macs_per_s_audio / 1e6).toFixed(0) + ' M' : '–'} multiply-accumulates per second of audio. Latency per second of 4-channel audio at batch 1: p50 ${m.model_p50_ms_per_s_audio ?? '–'} ms, p95 ${m.model_p95_ms_per_s_audio ?? '–'} ms on ${esc(m.device || '–')} ${m.latency_label === 'DGX' ? DGXB : `<span class="lab warn">${esc(m.latency_label || 'HOST')}</span>`}. ${esc(m.note || '')}`, '')}
    </div>`;
  } else body = '<div class="empty">Scores appear when the run finishes (eval stage).</div>';
  const hearingCase = ['run-e23e959b', 'run-72d94799'].includes(r.id)
    ? '<a class="btn" href="/?case=hearing#comparison">Open matched hearing case</a>' : '';
  return `<a class="back" href="#/runs">&larr; Runs</a><div class="eb">audio run · ${esc(r.id)}</div><h1>${esc(r.name)} ${SIMB} ${sig}</h1>${hearingCase}
  <p class="sub">${statusEl(typeof runDisplayStatus === 'function' ? runDisplayStatus(r).key : r.status)} · on <span class="mono">${esc(r.node || '–')}</span> · started ${ago(r.started)} · ${r.ended ? 'took' : 'running for'} ${dur(r.started, r.ended)}${LIVE ? ' · <span class="dim">refreshes every 20 s</span>' : ''}</p>
  <p class="hub-note">${esc(AUD_NOTE)}</p>
  ${curves ? `<div class="grid g12">${curves}</div>` : ''}
  ${body}`;
}

// ---------- what listening unlocks (fsp_patrol/listening.py): the same patrol policy with microphones on vs off, same seeds.
// Every number SIM; the audio parameters are ASSUMED unless the patrol run says they came from the SIM audio run.
function vListening(L) {
  if (!L || !L.benefits) return '<div class="empty">Appears when a listening patrol run posts.</div>';
  const ASS = typeof ASSB === 'string' ? ASSB : 'ASSUMED', on = C[2], off = C[4];
  const f0 = v => v == null ? '–' : pct(v, 0), s0 = v => v == null ? '–' : `${Math.round(v)} s`;
  const pair = (h, n) => hbarsCI([{ label: 'microphones on', v: h.detect_on, col: on }, { label: 'microphones off', v: h.detect_off, col: off }], { w: 420, lw: 120 }) + `<p class="dim" style="font-size:12px">intruders detected, ${n} episodes per arm</p>`;
  const lines = { sentinel: h => `Parked share ${f0(h.parked_share)} · coverage by ear ${f0(h.ear_coverage)} · ${h.parked_w ?? '–'} W parked vs ${h.moving_w ?? '–'} W driving · detections while parked ${h.parked_detections ?? '–'} · parked cue to mobile confirmation ${s0(h.parked_handoff_median_s)} · stranded ${h.stranded_on ?? '–'} (on) vs ${h.stranded_off ?? '–'} (off)`,
    behind_wall: h => `Audio-led detections ${h.audio_led ?? '–'} (behind cover ${h.audio_led_occluded ?? '–'}, outside the camera's view ${h.audio_led_out_of_fov ?? '–'}) · time to cue, median ${s0(h.time_to_cue_median_s)}`,
    far_hearing: h => `Audio-led beyond camera range ${h.audio_led_beyond_camera ?? '–'} · time to cue, median ${s0(h.time_to_cue_median_s)}`,
    noisy_night: h => `Audio led, vision confirmed at night ${h.audio_led_night ?? '–'} · camera slewed and confirmed ${h.slew_confirms ?? '–'} · false investigations ${h.false_investigations_per_h ?? '–'} per hour` };
  const what = Object.fromEntries(Object.entries(L.families || {}).map(([k, v]) => [k, v.what]));
  const cards = L.benefits.filter(b => b.key !== 'fleet').map(b => `<div class="card s6"><h3 style="margin:0 0 4px">${esc(b.title)} ${SIMB}</h3><p class="dim" style="margin:0 0 8px">${esc(what[b.family] || '')}</p>${pair(b.headline || {}, L.episodes_per_family)}<p style="font-size:12.5px">${esc((lines[b.key] || (() => ''))(b.headline || {}))}</p></div>`).join('');
  const F = L.fleet || {}, fl = F.on && F.off ? alt(lineChart({ series: [{ name: 'microphones on', color: on, pts: F.on.map(x => [x.rovers, x.detect_rate]) }, { name: 'microphones off', color: off, pts: F.off.map(x => [x.rovers, x.detect_rate]) }], xfmt: v => Number.isInteger(v) ? v + ' rovers' : '', yfmt: v => pct(v, 0), ylo: 0, yhi: 1, h: 220 }), 'Intruders detected vs number of rovers, microphones on and off') : '';
  const fleetTxt = F.rovers_with_ears_to_match != null ? `${F.rovers_with_ears_to_match} rover(s) with ears match the detection share of ${L.rovers} without (${f0(F.reference_value)}), development sites ${esc(F.sites || '')}.` : `With ears, no tested fleet size matched ${L.rovers} rovers without (${f0(F.reference_value)}) on these sites.`;
  const R = L.range_curves || {}, d = R.distance_m || [], ser = (o, k, name, col) => o?.[k] ? [{ name, color: col, pts: d.map((x, i) => [x, o[k][i]]) }] : [];
  const rc = d.length ? alt(lineChart({ series: [...ser(R.camera, 'day', 'camera, day', C[0]), ...ser(R.camera, 'night', 'camera, night', C[1]), ...ser(R.camera, 'fog_day', 'camera, fog', C[5 % C.length]), ...ser(R.hearing, 'loud_clear', 'hearing, loud event', C[2]), ...ser(R.hearing, 'normal_clear', 'hearing, normal (voices, rattle)', C[3]), ...ser(R.hearing, 'loud_wind', 'hearing, loud, in wind', C[4]), ...ser(R.fused_normal_voice, 'night', 'fused, night', C[6 % C.length])], xfmt: v => v + ' m', yfmt: v => pct(v, 0), ylo: 0, yhi: 1, h: 240 }), 'Per-look detection probability vs distance, camera vs hearing vs fused (assumed models)') : '';
  const rate = value => Number.isFinite(value) ? String(value) : '–';
  const budget = L.raw_audio_cue_budget;
  const budgetNote = budget ? `<p class="hub-note"><b>Audio model on background-only test clips:</b> ${rate(budget.heldout_raw_cues_per_h)} raw false cues/h against a requested ${rate(budget.requested_raw_cues_per_h)}/h. ${budget.status === 'over_budget' ? 'Above target.' : budget.status === 'within_budget' ? 'Within target on this SIM test.' : 'Budget unverified.'}</p>` : '';
  const famTxt = Object.entries(L.learned || {}).map(([key, {on, off, paired_detect: paired}]) => {
    const delta = paired?.ci95 ? ` · paired detection change ${(100 * paired.mean).toFixed(1)} pp (95% interval ${paired.ci95.map(bound => (100 * bound).toFixed(1)).join(' to ')} pp)` : '';
    return `<p style="font-size:12.5px;margin:6px 0"><b>${esc(L.families?.[key]?.title || key)}:</b> confirmed ${f0(on.confirmed_share)} on vs ${f0(off.confirmed_share)} off${delta} · raw false cues ${rate(on.audio?.false_cues_per_h)} vs ${rate(off.audio?.false_cues_per_h)} per rover-hour · false investigations ${rate(on.audio?.false_investigations_per_h)} vs ${rate(off.audio?.false_investigations_per_h)} per fleet-hour · false confirmed alerts ${rate(on.false_confirmed_per_fleet_h)} vs ${rate(off.false_confirmed_per_fleet_h)} per fleet-hour · stranded ${on.stranded} on vs ${off.stranded} off</p>`;
  }).join('');
  return `<p class="hub-note">The same learned patrol policy on the same seeds, once with its 4-microphone array and once without. Same layouts, intruders, arrival times, camera field of view and parking power; only the ears differ. Simulated sites; hearing range, wall loss, wind and the sentinel's power are ${ASS}, and hearing recall, false alarms and bearing error come from the SIM audio model when the run says so.</p>${budgetNote}
  <div class="grid g12">${cards}
  ${panel('s6', 'Fewer rovers for the same detection ' + SIMB, fleetTxt, fl)}
  ${panel('s6', 'Hearing beyond camera range ' + ASS, 'The sim\'s per-look models: a loud event is heard further than the camera sees, wind and rain shrink it, and at night the fused curve is what the rover gets.', rc)}
  ${panel('s12', 'Every listening family, microphones on vs off ' + SIMB, 'Detection share with 95% intervals; confirmed share (camera or two sensors); false investigations per hour with ears; stranded rovers on / off.', (typeof pairedBars === 'function' ? pairedBars(L, L.families) : '') + famTxt)}</div>`;
}
