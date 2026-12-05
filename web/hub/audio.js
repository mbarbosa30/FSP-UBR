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
  const curves = curve('val/macro_f1', 'macro F1', C[2], v => v.toFixed(2)) + curve('val/doa_median_deg', 'direction error, median deg', C[1], v => v.toFixed(0)) + curve('val/recall', 'event recall', C[3], v => pct(v, 0)) + curve('train/loss', 'training loss', C[0], v => v.toFixed(3));
  let body = '';
  if (E) {
    const pc = Object.entries(E.per_class || {});
    const f1 = hbarsCI(pc.map(([c, v]) => ({ label: c.replace('_', ' '), v: v.f1, note: 'n=' + v.n })), { fmt: v => v.toFixed(2) });
    const rec = hbarsCI(pc.map(([c, v]) => ({ label: c.replace('_', ' '), v: v.recall, lo: v.recall_ci95?.[0], hi: v.recall_ci95?.[1], col: C[1] })));
    const dz = E.doa || {}, bz = E.baseline?.doa_oracle_frames || {};
    const maxDeg = Math.max(30, ...Object.values(dz.by_snr_db || {}).map(x => x.p90_deg || 0), ...Object.values(dz.by_range_m || {}).map(x => x.p90_deg || 0));
    const doaRows = o => Object.entries(o || {}).map(([k, v]) => ({ label: k, v: v.median_deg, hi: v.p90_deg, lo: v.median_deg, note: `p90 ${v.p90_deg}° · n=${v.n}`, col: C[4] }));
    const fa = E.false_alarms || {}, traps = Object.entries(E.false_alarms_by_trap || {});
    const faMax = Math.max(1, ...traps.map(([, v]) => v.hi || 0));
    const ops = E.operating_points || {}, bops = E.baseline?.operating_points || {};
    const opRow = b => { const a = ops.all_classes?.[b] || {}, i = ops.intrusion_cues?.[b] || {}, y = ops.any_event?.[b] || {}, z = bops[b] || {}; const f = o => o.recall != null ? `${pct(o.recall, 0)} <span class="dim">(${pct(o.recall_ci95?.[0], 0)} to ${pct(o.recall_ci95?.[1], 0)})</span>${o.resolvable === false ? ' <span class="lab warn" title="validation background too short for this budget">not resolvable</span>' : ''}` : `<span class="dim">${esc(o.note || '–')}</span>`;
      return `<tr><td class="mono">≤ ${esc(b)} / h</td><td class="mono">${f(a)}</td><td class="mono">${f(i)}</td><td class="mono">${f(y)}</td><td class="mono">${f(z)}</td><td class="mono">${y.test_false_alarms_per_h ?? '–'} <span class="dim">(${y.test_false_alarms_per_h_ci95?.[0] ?? '–'} to ${y.test_false_alarms_per_h_ci95?.[1] ?? '–'})</span></td></tr>`; };
    const m = E.model || {};
    const ex = (S.examples || []).map(x => `<figure class="aud-ex"><img src="/api/blob/${esc(x.key)}" alt="Simulated example: spectrogram of one microphone and the bearings over time, true (circles) and predicted (squares): ${esc(x.title)}" loading="lazy" style="width:100%;border-radius:8px"><figcaption class="dim" style="font-size:13px">${esc(x.title)} ${SIMB}</figcaption></figure>`).join('');
    body = `<div class="grid g12">
      ${panel('s6', 'Per class: event F1 ' + SIMB, `Held-out simulated scenes, ${fmtN(E.clips)} clips, working threshold ${esc(E.threshold)} (chosen on validation scenes). Macro F1 ${E.pooled?.macro_f1 ?? '–'}.`, alt(f1, 'Event F1 per class'))}
      ${panel('s6', 'Per class: events found, 95% CI ' + SIMB, `Exact Clopper-Pearson intervals. Pooled recall ${pct(E.pooled?.recall, 0)} (${pct(E.pooled?.recall_ci95?.[0], 0)} to ${pct(E.pooled?.recall_ci95?.[1], 0)}, n=${fmtN(E.pooled?.n)}).`, alt(rec, 'Recall per class with 95% intervals'))}
      ${panel('s6', 'Direction error by signal-to-background ratio ' + SIMB, `Median bar, p90 in the note, degrees. All matched events: median ${dz.median_deg ?? '–'}°, p90 ${dz.p90_deg ?? '–'}° (n=${dz.n ?? 0}). Reference, SRP-PHAT on the true event frames: median ${bz.median_deg ?? '–'}°, p90 ${bz.p90_deg ?? '–'}°.`, alt(hbarsCI(doaRows(dz.by_snr_db), { max: maxDeg, fmt: v => v.toFixed(0) + '°', lw: 90 }), 'Direction error by SNR'))}
      ${panel('s6', 'Direction error by range ' + SIMB, 'Same events, by the source\'s distance in metres.', alt(hbarsCI(doaRows(dz.by_range_m), { max: maxDeg, fmt: v => v.toFixed(0) + '°', lw: 90 }), 'Direction error by range'))}
      ${panel('s6', 'False alarms per hour on background-only audio ' + SIMB, `${fa.count ?? '–'} events in ${fa.hours ?? '–'} h of trap scenes with no target sound: <b>${fa.per_hour ?? '–'} per hour</b> (exact 95% CI ${fa.per_hour_ci95?.[0] ?? '–'} to ${fa.per_hour_ci95?.[1] ?? '–'}). By trap, with intervals:`, alt(hbarsCI(traps.map(([k, v]) => ({ label: k.replace(/_/g, ' '), v: v.per_hour, lo: v.lo, hi: v.hi, col: C[4], note: `${v.count} in ${v.hours} h` })), { max: faMax, fmt: v => (+v).toFixed(1) + ' /h' }), 'False alarms per hour by trap'))}
      ${panel('s6', 'Recall by signal-to-background ratio ' + SIMB, 'Every class pooled, exact intervals.', alt(hbarsCI(Object.entries(E.recall_by_snr_db || {}).map(([k, v]) => ({ label: k + ' dB', v: v.recall, lo: v.ci95?.[0], hi: v.ci95?.[1], note: 'n=' + v.n, col: C[1] })), { lw: 90 }), 'Recall by SNR'))}
      ${panel('s12', 'Recall at a fixed false-alarm budget ' + SIMB, 'Threshold: the lowest whose false alarms per hour on validation background audio fit the budget; recall and false alarms measured on the test audio. Intrusion cues: fence, cutting, footsteps, voice, glass, bang. The baseline (energy detector + SRP-PHAT, no learning) only says "something happened", so compare it with the any-event column. "Not resolvable": the validation background is shorter than 1 / budget hours, so that row does not really hold the budget.', `<div class="tw"><table><tr><th>budget</th><th>all classes</th><th>intrusion cues</th><th>any event (model)</th><th>any event (baseline)</th><th>test false alarms / h (model, any event)</th></tr>${(Object.keys(ops.any_event || {})).map(opRow).join('')}</table></div>`)}
      ${ex ? panel('s12', 'Examples ' + SIMB, 'One microphone\'s spectrogram, then the bearing of each sound over time: circles are the truth, squares are the model, one colour per class.', `<div class="grid g12">${ex.replace(/<figure/g, '<figure class="s6"')}</div>`) : ''}
      ${panel('s12', 'Size and speed', `${fmtN(m.params)} parameters, ${m.macs_per_s_audio != null ? (m.macs_per_s_audio / 1e6).toFixed(0) + ' M' : '–'} multiply-accumulates per second of audio. Latency per second of 4-channel audio at batch 1: p50 ${m.model_p50_ms_per_s_audio ?? '–'} ms, p95 ${m.model_p95_ms_per_s_audio ?? '–'} ms on ${esc(m.device || '–')} ${m.latency_label === 'DGX' ? DGXB : `<span class="lab warn">${esc(m.latency_label || 'HOST')}</span>`}. ${esc(m.note || '')}`, '')}
    </div>`;
  } else body = '<div class="empty">Scores appear when the run finishes (eval stage).</div>';
  return `<a class="back" href="#/gym">&larr; Runs</a><div class="eb">audio run · ${esc(r.id)}</div><h1>${esc(r.name)} ${SIMB} ${sig}</h1>
  <p class="sub">${statusEl(r.status)} · on <span class="mono">${esc(r.node || '–')}</span> · started ${ago(r.started)} · ${r.ended ? 'took' : 'running for'} ${dur(r.started, r.ended)}${LIVE ? ' · <span class="dim">refreshes every 20 s</span>' : ''}</p>
  <p class="hub-note">${esc(AUD_NOTE)}</p>
  ${curves ? `<div class="grid g12">${curves}</div>` : ''}
  ${body}`;
}
