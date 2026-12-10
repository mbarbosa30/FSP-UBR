// One validator and counting rule for the offline viewer and the local packer.
const PairedReplay = (() => {
  "use strict";
  const schema = "fsp.paired-replay/1";
  const roles = ["baseline", "candidate"];
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const obj = x => x !== null && typeof x === "object" && !Array.isArray(x);
  const id = x => typeof x === "string" && x.trim() === x && x.length > 0 && x.length <= 160;
  const ms = x => Number.isSafeInteger(x) && x >= 0;
  const indexed = (items, key, name) => {
    const map = new Map(items.map(item => [item[key], item]));
    check(map.size === items.length, `Repeated ${name} identifier.`);
    return map;
  };
  function anchor(x) {
    check(obj(x) && id(x.shift_id), "Supply a shift identifier.");
    check(typeof x.source_sha256 === "string" && /^[a-f0-9]{64}$/.test(x.source_sha256), "Supply the frozen input manifest SHA-256.");
    check(typeof x.start_utc === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x.start_utc)
      && Number.isFinite(Date.parse(x.start_utc)) && new Date(x.start_utc).toISOString() === x.start_utc, "Supply the UTC clock origin at millisecond precision.");
    check(ms(x.duration_ms) && x.duration_ms > 0, "Shift duration must be positive integer milliseconds.");
    const {shift_id, source_sha256, start_utc, duration_ms} = x;
    return {shift_id, source_sha256, start_utc, duration_ms};
  }
  function aligned(x, shift) {
    const a = anchor(x);
    check(Object.keys(a).every(k => a[k] === shift[k]), "Shift, input manifest, clock origin or duration does not match.");
    return a;
  }
  // Half-open intervals; adjacent pieces are continuous. Never infer coverage from records.
  function coverage(value, duration) {
    if (value == null) return [];
    check(Array.isArray(value), "Coverage must be a list of intervals.");
    const rows = value.map(v => {
      check(Array.isArray(v) && v.length === 2 && v.every(ms) && v[0] < v[1] && v[1] <= duration, "Invalid coverage interval.");
      return [...v];
    }).sort((a,b) => a[0]-b[0]);
    const out = [];
    for (const [a,b] of rows) {
      const last = out[out.length-1];
      if (last && last[1] >= a) last[1] = Math.max(last[1], b);
      else out.push([a,b]);
    }
    return out;
  }
  function run(x, shift) {
    const a = aligned(x, shift);
    check(id(x.model_id), "Both runs need a separately identified model version.");
    check(["emitted", "persistence_start"].includes(x.marker_basis), "Specify the alert marker basis.");
    const ranges = coverage(x.coverage_ms, a.duration_ms);
    check(Array.isArray(x.alerts) || (x.alerts == null && !ranges.length), "An observed run interval requires an explicit alert list (possibly empty).");
    const alerts = x.alerts == null ? null : x.alerts.map(row => {
      check(obj(row) && id(row.id) && ms(row.at_ms) && row.at_ms < a.duration_ms, "Invalid alert identifier or time.");
      check(row.review_ms == null || ms(row.review_ms), "Review time must be measured nonnegative integer milliseconds or null.");
      return {id: row.id, at_ms: row.at_ms, review_ms: row.review_ms ?? null};
    }).sort((p,q) => p.at_ms - q.at_ms);
    indexed(alerts || [], "id", "alert");
    return {...a, model_id: x.model_id, marker_basis: x.marker_basis, coverage_ms: ranges, alerts};
  }
  function validate(input) {
    check(obj(input) && input.schema === schema, `Expected ${schema} JSON.`);
    const shift = anchor(input.shift);
    check(input.shift.held_out === true, "The shift must be independently reserved from training and tuning.");
    shift.held_out = true;
    const out = {schema, shift, truth: null};
    for (const role of roles) out[role] = run(input[role], shift);
    check(out.baseline.model_id !== out.candidate.model_id, "The two model identifiers must differ.");
    check(out.baseline.marker_basis === out.candidate.marker_basis, "The two alert marker bases must match.");
    const t = input.truth;
    if (t == null) return out;
    const a = aligned(t, shift);
    check(t.independent === true, "Truth must come from independent adjudication, not model agreement.");
    const ranges = coverage(t.coverage_ms, a.duration_ms);
    check(Array.isArray(t.events) || (t.events == null && !ranges.length), "An adjudicated interval requires an explicit event list.");
    const events = (t.events ?? []).map(e => {
      check(obj(e) && id(e.id) && ms(e.start_ms) && ms(e.end_ms) && e.start_ms < e.end_ms && e.end_ms <= a.duration_ms, "Invalid adjudicated event window.");
      return {id: e.id, start_ms: e.start_ms, end_ms: e.end_ms};
    }).sort((p,q) => p.start_ms - q.start_ms);
    const byEvent = indexed(events, "id", "event");
    const decisions = {};
    check(t.decisions == null || (obj(t.decisions) && Object.keys(t.decisions).every(k => roles.includes(k))), "Invalid decision lanes.");
    for (const role of roles) {
      const d = t.decisions?.[role];
      if (d == null) continue;
      check(obj(d) && d.model_id === out[role].model_id && Array.isArray(d.rows), "Decision lane must name its matching model and list its decisions.");
      const byAlert = indexed(out[role].alerts || [], "id", "alert");
      const rows = d.rows.map(row => {
        check(obj(row) && byAlert.has(row.alert_id), "Decision refers to an unknown alert.");
        if (row.outcome === "false" || row.outcome === "unknown") {
          check(row.event_id == null, "Only matched alerts may reference an event.");
          return {alert_id: row.alert_id, outcome: row.outcome};
        }
        const event = byEvent.get(row.event_id), at = byAlert.get(row.alert_id).at_ms;
        check(row.outcome === "event" && event && at >= event.start_ms && at < event.end_ms, "A match must reference an adjudicated event containing that marker.");
        return {alert_id: row.alert_id, outcome: "event", event_id: row.event_id};
      });
      indexed(rows, "alert_id", "decision");
      decisions[role] = {model_id: d.model_id, rows};
    }
    out.truth = {...a, independent: true, coverage_ms: ranges, events, decisions};
    return out;
  }
  function lowerBound(rows, value, key) {
    let a = 0, b = rows.length;
    while (a < b) {
      const m = Math.floor((a+b)/2);
      if (key(rows[m]) < value) a = m + 1; else b = m;
    }
    return a;
  }
  function covers(ranges, start, end) {
    const i = lowerBound(ranges, end, r => r[1]);
    return i < ranges.length && ranges[i][0] <= start;
  }
  function summarize(pair, role) {
    const {truth, shift} = pair, model = pair[role];
    const decisions = indexed(truth?.decisions[role]?.rows || [], "alert_id", "decision");
    const matched = new Map(), unresolved = [];
    let falseCount = 0, duplicates = 0, timed = 0, reviewMs = 0;
    const alerts = (model.alerts || []).map(alert => {
      const d = decisions.get(alert.id);
      let outcome = d?.outcome ?? "unknown";
      if (outcome === "event") {
        const prior = matched.get(d.event_id) || 0;
        if (prior) { outcome = "duplicate"; duplicates++; }
        matched.set(d.event_id, prior + 1);
      } else if (outcome === "false") falseCount++;
      else unresolved.push(alert.at_ms);
      if (alert.review_ms !== null) { reviewMs += alert.review_ms; timed++; }
      return {...alert, outcome, event_id: d?.event_id ?? null};
    });
    const events = (truth?.events || []).map(e => {
      const count = matched.get(e.id) || 0;
      const i = lowerBound(unresolved, e.start_ms, t => t);
      const possible = i < unresolved.length && unresolved[i] < e.end_ms;
      const known = covers(model.coverage_ms, e.start_ms, e.end_ms) && !possible;
      return {...e, matched: count, outcome: count ? "found" : known ? "missed" : "unknown"};
    });
    const full = covers(model.coverage_ms, 0, shift.duration_ms);
    const fullTruth = covers(truth?.coverage_ms || [], 0, shift.duration_ms);
    const classified = full && fullTruth && !unresolved.length;
    const missed = events.filter(e => e.outcome === "missed").length;
    return {alerts, events, full, fullTruth, timed, observedReviewMs: reviewMs,
      totals: {
        alerts: full ? alerts.length : null,
        false: classified ? falseCount : null,
        duplicates: classified ? duplicates : null,
        missed: full && fullTruth && events.every(e => e.outcome !== "unknown") ? missed : null,
        review_ms: full && timed > 0 && timed === alerts.length ? reviewMs : null
      }};
  }
  return {schema, roles, anchor, run, validate, summarize, covers, lowerBound};
})();
if (typeof module !== "undefined" && module.exports) module.exports = PairedReplay;
