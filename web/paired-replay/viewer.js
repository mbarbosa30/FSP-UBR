(() => {
  "use strict";
  const {roles, validate, summarize, covers, lowerBound} = PairedReplay;
  const $ = id => document.getElementById(id);
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svgEl = (tag, attrs) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [k,v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };
  const clock = t => {
    const pad = (v, n=2) => String(Math.floor(v)).padStart(n, "0");
    return `${pad(t/3600000)}:${pad(t/60000%60)}:${pad(t/1000%60)}.${pad(t%1000,3)}`;
  };
  const fmt = n => n !== 0 && Math.abs(n) < .001 ? (n < 0 ? "> −0.001" : "< 0.001") : n.toLocaleString("en", {maximumFractionDigits:3});
  const roleName = role => role[0].toUpperCase()+role.slice(1);
  let state = null, generation = 0;
  function reset(status) {
    generation++;
    state = null;
    $("workspace").hidden = true;
    for (const k of ["shift","tracks","metrics","coverage","alerts","events","inspector","elapsed"]) $(k).replaceChildren();
    $("file").value = "";
    $("unit").value = "actual";
    $("scrub").max = "1";
    $("scrub").value = "0";
    $("scrub").removeAttribute("aria-valuetext");
    $("clear").disabled = true;
    $("status").textContent = status;
  }
  function track(role, name, ranges, markers) {
    const box = el("div", name);
    box.className = "track " + role;
    const svg = svgEl("svg", {viewBox:"0 0 1000 24", preserveAspectRatio:"none", "aria-hidden":"true"});
    const pos = n => (1000*n/state.pair.shift.duration_ms).toFixed(4);
    const draw = (kind, d) => svg.append(svgEl("path", {class:kind, d}));
    draw("band", ranges.map(([a,b]) => `M${pos(a)} 19H${pos(b)}`).join(""));
    draw("tick", markers.map(r => role === "truth" ? `M${pos(r.start_ms)} 10H${pos(r.end_ms)}` : `M${pos(r.at_ms)} 3V16`).join(""));
    svg.append(svgEl("line", {class:"cursor", x1:0, x2:0, y1:0, y2:24}));
    box.append(svg); $("tracks").append(box);
  }
  function tableRow(parent, values, heading=false) {
    const row = el("tr");
    for (const value of values) {
      const cell = el(heading ? "th" : "td");
      if (value instanceof Node) cell.append(value); else cell.textContent = value;
      if (heading) cell.scope = "col";
      row.append(cell);
    }
    parent.append(row);
  }
  function ledger(key, headers, records, values, empty) {
    const root = $(key);
    if (!records.length) { root.append(el("p", empty)); return; }
    const wrap = el("div"), table = el("table"), body = table.createTBody(), pager = el("div");
    wrap.className = "table-wrap"; wrap.tabIndex = 0; wrap.setAttribute("aria-label", `${roleName(key)} ledger`);
    tableRow(table.createTHead(), headers, true);
    wrap.append(table); root.append(wrap, pager);
    pager.className = "page";
    const prev = el("button","Previous page"), next = el("button","Next page"), info = el("span");
    prev.setAttribute("aria-label", `Previous ${key} page`); next.setAttribute("aria-label", `Next ${key} page`);
    info.setAttribute("role","status"); pager.append(prev, info, next);
    let offset = 0;
    function render() {
      const limit = Math.min(offset+50, records.length);
      body.replaceChildren();
      for (let i=offset; i<limit; i++) tableRow(body, values(records[i], i));
      info.textContent = `${offset+1}–${limit} of ${records.length}`;
      prev.disabled = !offset; next.disabled = limit === records.length;
    }
    prev.onclick = () => { offset -= 50; render(); };
    next.onclick = () => { offset += 50; render(); };
    render();
  }
  function metrics() {
    if (!state) return;
    const {pair, lanes} = state;
    const scale = $("unit").value === "standard" ? 28800000/pair.shift.duration_ms : 1;
    $("metrics").replaceChildren();
    for (const [key,label] of [["alerts","Alerts"],["false","False alerts"],["duplicates","Duplicate alerts"],["missed","Missed events"],["review_ms","Operator review (min)"]]) {
      const nums = roles.map(r => lanes[r].totals[key]);
      const unit = key === "review_ms" ? 1/60000 : 1;
      const cells = nums.map((n,i) => n !== null ? fmt(n*unit*scale)
        : key === "review_ms" && !lanes[roles[i]].timed ? "Not measured"
        : key === "review_ms" && lanes[roles[i]].timed < lanes[roles[i]].alerts.length ? "Not measured for all alerts" : "Unknown");
      tableRow($("metrics"), [label, ...cells, nums.includes(null) ? "—" : fmt((nums[1]-nums[0])*unit*scale)]);
    }
    const coverageTime = ranges => clock(ranges.reduce((a,[x,y]) => a+y-x,0));
    const details = roles.map(role => {
      const m = pair[role], lane = lanes[role];
      return `${roleName(role)}: covered ${coverageTime(m.coverage_ms)}; ${m.alerts === null ? "alert log missing" : `${lane.alerts.length} recorded markers`}; ${
        lane.timed ? `measured review ${fmt(lane.observedReviewMs/1000)} s across ${lane.timed} alerts` : "review not measured"}.`;
    });
    $("coverage").textContent = [...details, `Independent truth coverage: ${coverageTime(pair.truth?.coverage_ms || [])} of ${clock(pair.shift.duration_ms)}.`].join(" ");
  }
  function position(time) {
    if (!state) return;
    const {pair, lanes, markers} = state, end = pair.shift.duration_ms;
    const t = Math.max(0, Math.min(time, end));
    $("scrub").value = String(t); $("scrub").setAttribute("aria-valuetext", clock(t));
    $("elapsed").textContent = clock(t);
    for (const line of $("tracks").querySelectorAll(".cursor")) {
      line.setAttribute("x1",1000*t/end); line.setAttribute("x2",1000*t/end);
    }
    $("prev").disabled = !markers.length || t <= markers[0];
    $("next").disabled = !markers.length || t >= markers[markers.length-1];
    $("inspector").replaceChildren();
    if (t === end) { $("inspector").append(el("p","End of shift.")); return; }
    const describe = (ids, none) => ids.length ? ids.slice(0,5).join(", ")+(ids.length>5 ? ` (+${ids.length-5} more)` : "") : none;
    for (const role of roles) {
      const rows = lanes[role].alerts, i = lowerBound(rows, t, a => a.at_ms), ids = [];
      for (let j=i; j<rows.length && rows[j].at_ms === t; j++) ids.push(`${rows[j].id} (${rows[j].outcome})`);
      const known = covers(pair[role].coverage_ms, t, t+1);
      $("inspector").append(el("p", `${roleName(role)}: ${describe(ids, known ? "no alert marker" : "coverage unknown")}.`));
    }
    const ids = [];
    (pair.truth?.events || []).forEach((e,i) => {
      if (e.start_ms <= t && t < e.end_ms) ids.push(`${e.id} (baseline ${lanes.baseline.events[i].outcome}; candidate ${lanes.candidate.events[i].outcome})`);
    });
    $("inspector").append(el("p", "Truth: "+describe(ids, covers(pair.truth?.coverage_ms || [], t, t+1) ? "no adjudicated event" : "coverage unknown")+"."));
  }
  function clockButton(t, label) {
    const button = el("button", clock(t));
    button.setAttribute("aria-label", `Scrub to ${label} at ${clock(t)}`);
    button.onclick = () => { position(t); $("scrub").focus(); };
    return button;
  }
  function jump(direction) {
    const t = Number($("scrub").value), marks = state.markers;
    const i = lowerBound(marks, t + (direction > 0 ? 1 : 0), x => x) - (direction < 0 ? 1 : 0);
    if (i >= 0 && i < marks.length) position(marks[i]);
  }
  function render(pair) {
    const lanes = Object.fromEntries(roles.map(role => [role, summarize(pair, role)]));
    const events = pair.truth?.events || [];
    const records = roles.flatMap(role => lanes[role].alerts.map(a => ({...a, role}))).sort((a,b) => a.at_ms-b.at_ms);
    const markers = [...new Set([...records.map(a => a.at_ms), ...events.flatMap(e => [e.start_ms,e.end_ms])])].sort((a,b) => a-b);
    state = {pair, lanes, markers};
    $("shift").textContent = `${pair.shift.shift_id} · ${pair.shift.start_utc} · ${clock(pair.shift.duration_ms)} duration · ${
      pair.baseline.marker_basis === "emitted" ? "emitted alerts" : "first contributing persistence frames (not emission times)"}`;
    $("scrub").max = String(pair.shift.duration_ms);
    for (const role of roles) track(role, `${roleName(role)} / ${pair[role].model_id}`, pair[role].coverage_ms, lanes[role].alerts);
    track("truth", "Independent event record", pair.truth?.coverage_ms || [], events);
    metrics(); position(0);
    ledger("events", ["Event","Start","End (exclusive)","Baseline","Candidate"], events,
      (e,i) => [e.id, clockButton(e.start_ms, `event ${e.id}`), clock(e.end_ms), ...roles.map(r => {
        const row = lanes[r].events[i];
        return row.matched ? `Found · ${row.matched} confirmed alert${row.matched===1?"":"s"}` : roleName(row.outcome);
      })], lanes.baseline.fullTruth ? "No events in the independently reviewed shift." : "No event rows supplied. Shift truth is unknown.");
    ledger("alerts", ["Shift marker","Run","Alert","Decision","Event","Operator time"], records, a =>
      [clockButton(a.at_ms, `${a.role} alert ${a.id}`),roleName(a.role),a.id,a.outcome === "event" ? "Matched" : roleName(a.outcome),a.event_id ?? "—",
        a.review_ms === null ? "Not measured" : `${fmt(a.review_ms/1000)} s`],
      lanes.baseline.full && lanes.candidate.full ? "Both complete logs contain zero alerts." : "No alert markers supplied. Missing coverage is not zero alerts.");
    $("workspace").hidden = false;
  }
  $("scrub").addEventListener("input", () => position(Number($("scrub").value)));
  $("scrub").addEventListener("keydown", e => {
    if (!state || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? 10000 : 1000, t = Number($("scrub").value);
    const keys = new Map([["ArrowLeft",t-step],["ArrowDown",t-step],["ArrowRight",t+step],["ArrowUp",t+step],["Home",0],["End",state.pair.shift.duration_ms]]);
    if (keys.has(e.key)) { e.preventDefault(); position(keys.get(e.key)); }
  });
  $("prev").onclick = () => jump(-1); $("next").onclick = () => jump(1);
  $("unit").onchange = metrics;
  $("clear").onclick = () => { reset("Replay cleared from this page. Source files are unchanged."); $("file").focus(); };
  window.addEventListener("pagehide", () => reset("No shift loaded."));
  $("file").addEventListener("change", async () => {
    const file = $("file").files[0];
    if (!file) return;
    reset("Reading local bundle…");
    $("clear").disabled = false;
    const ticket = generation;
    try {
      if (file.size > 8*1024*1024) throw new Error("Bundle exceeds 8 MiB.");
      const text = await file.text();
      if (ticket !== generation) return;
      let raw;
      try { raw = JSON.parse(text); } catch { throw new Error("File is not valid JSON."); }
      render(validate(raw)); $("status").textContent = "Local bundle loaded. Data stays in this tab.";
    } catch (e) {
      if (ticket === generation) reset(`Cannot load replay: ${e.message}`);
    }
  });
})();
