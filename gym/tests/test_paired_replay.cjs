"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {validate, summarize, schema} = require("../../web/paired-replay/model.js");
const {main, fieldFa} = require("../paired_replay.cjs");

// Generated in memory, never published as a measured run.
function fixture() {
  const shared = {shift_id:"unit-test", start_utc:"2000-01-01T00:00:00.000Z", duration_ms:30000, source_sha256:"f".repeat(64)};
  const base = {...shared, marker_basis:"emitted", coverage_ms:[[10000,30000],[0,10000]]};
  return {schema, shift:{...shared, held_out:true},
    baseline:{...base,model_id:"model:A", alerts:[{id:"b",at_ms:1500,review_ms:3200},{id:"a",at_ms:1100,review_ms:4000},{id:"c",at_ms:25000}]},
    candidate:{...base,model_id:"model:B",alerts:[]},
    truth:{...shared,independent:true,coverage_ms:[[0,30000]],
      events:[{id:"e1",start_ms:1000,end_ms:2000},{id:"e2",start_ms:10000,end_ms:12000}],
      decisions:{baseline:{model_id:"model:A",rows:[{alert_id:"b",outcome:"event",event_id:"e1"},{alert_id:"a",outcome:"event",event_id:"e1"},{alert_id:"c",outcome:"false"}]}}}};
}
const lane = (p,role="baseline") => summarize(validate(p),role);
test("per-event matches, duplicate markers, independently judged false alarm, and missed event", () => {
  const p = fixture(), a = lane(p);
  assert.deepEqual(a.alerts.map(x => x.outcome),["event","duplicate","false"]);
  assert.deepEqual(a.events.map(x => [x.outcome,x.matched]),[["found",2],["missed",0]]);
  assert.deepEqual(a.totals,{alerts:3,false:1,duplicates:1,missed:1,review_ms:null});
  assert.equal(a.observedReviewMs,7200);
  p.baseline.alerts[2].review_ms = 0;
  assert.equal(lane(p).totals.review_ms,7200);
});
test("explicit complete zero-alert run can miss real events; no invented review time", () => {
  const a = lane(fixture(),"candidate");
  assert.deepEqual(a.totals,{alerts:0,false:0,duplicates:0,missed:2,review_ms:null});
});
test("missing stream, partial coverage and missing truth stay unknown, not zero", () => {
  const p = fixture();
  delete p.candidate.alerts;
  assert.throws(() => validate(p), /explicit alert list/);
  delete p.candidate.coverage_ms;
  assert.deepEqual(lane(p,"candidate").totals,{alerts:null,false:null,duplicates:null,missed:null,review_ms:null});
  p.candidate.alerts = []; p.candidate.coverage_ms = [[0,11000]];
  assert.deepEqual(lane(p,"candidate").events.map(x => x.outcome),["missed","unknown"]);
  assert.equal(lane(p,"candidate").totals.alerts,null);
  delete p.truth;
  assert.deepEqual(lane(p).totals,{alerts:3,false:null,duplicates:null,missed:null,review_ms:null});
  assert.deepEqual(lane(p).alerts.map(x => x.outcome),["unknown","unknown","unknown"]);
});
test("unknown adjudication inside the window prevents a false miss; interval ends are exclusive", () => {
  const p = fixture();
  p.candidate.alerts = [{id:"unreviewed",at_ms:11999}];
  assert.equal(lane(p,"candidate").events[1].outcome,"unknown");
  assert.equal(lane(p,"candidate").totals.missed,null);
  p.candidate.alerts[0].at_ms = 12000;
  assert.equal(lane(p,"candidate").events[1].outcome,"missed");
  assert.equal(lane(p,"candidate").totals.false,null);
  p.truth.coverage_ms = [[0,2000]];
  assert.equal(lane(p,"candidate").totals.missed,null);
});
test("reject mismatched shifts, clock, input, event references, swapped models and unsupported claims", () => {
  const cases = [
    p => {p.candidate.shift_id = "B";}, p => {p.truth.duration_ms++;},
    p => {p.candidate.source_sha256 = "0".repeat(64);}, p => {p.baseline.start_utc = "1999-01-01T00:00:00.000Z";},
    p => {p.candidate.model_id = p.baseline.model_id;}, p => {p.shift.held_out = false;}, p => {p.truth.independent = false;},
    p => {p.truth.decisions.baseline.model_id = p.candidate.model_id;}, p => {p.truth.decisions.baseline.rows[0].event_id = "e2";},
    p => {delete p.baseline;}, p => {p.baseline.alerts.push(p.baseline.alerts[0]);}, p => {p.truth.events = null;},
    p => {p.baseline.marker_basis = "persistence_start";}, p => {p.baseline.alerts[0].review_ms = -1;},
    p => {p.truth.decisions.baseline.rows[0].alert_id = "bad-id";}, p => {p.truth.coverage_ms = [[0,30001]];}
  ];
  for (const change of cases) { const p = fixture(); change(p); assert.throws(() => validate(p)); }
});
test("local packer omits extra private fields, sets owner-only mode and refuses to overwrite", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"fsp-pack-")); t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const p = fixture(), args = ["pack"];
  p.shift.private_note = "private-note"; p.baseline.alerts[0].image = "private-address";
  for (const k of ["shift","baseline","candidate","truth"]) {
    const f = path.join(dir,k); fs.writeFileSync(f,JSON.stringify(p[k])); args.push(`--${k}`,f);
  }
  const out = path.join(dir,"pair.json"); args.push("--out",out);
  await main(args);
  const text = fs.readFileSync(out,"utf8"); assert.doesNotMatch(text,/private-note|private-address/);
  assert.deepEqual(JSON.parse(text),validate(p));
  assert.equal(fs.statSync(out).mode & 0o777,0o600);
  await assert.rejects(main(args), /EEXIST/);
  await assert.rejects(main(["pack","--shift","bad"]), /Usage/);
});
test("FIELD-FA joins a hash-verified ingest manifest; never copies crops, guesses clock, or assumes coverage", async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"fsp-fa-")); t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const opts = Object.fromEntries(["header","manifest","report"].map(k => [k,path.join(dir,k)]));
  opts.name = "ours";
  const row = {file:"frame.jpg", clip:"clip",session:"unit-test",t_iso:"2000-01-01T00:00:01.123456Z"};
  const h = fixture().baseline; delete h.alerts; delete h.coverage_ms; h.marker_basis = "persistence_start";
  const r = {schema:"fsp.field-fa/0.1",label:"FIELD",frames:1,models:[{name:"ours",file_sha256:h.model_id,alerts:[{clip:"clip",start:"frame.jpg",crop:"private.jpg"}]}]};
  function write() {
    const line = JSON.stringify(row)+"\n";
    h.source_sha256 = r.manifest_sha256 = crypto.createHash("sha256").update(line).digest("hex");
    fs.writeFileSync(opts.manifest,line); fs.writeFileSync(opts.header,JSON.stringify(h)); fs.writeFileSync(opts.report,JSON.stringify(r));
  }
  write();
  const run = await fieldFa(opts);
  assert.deepEqual(run.alerts,[{id:"a1",at_ms:1123,review_ms:null}]);
  assert.deepEqual(run.coverage_ms,[]); assert.doesNotMatch(JSON.stringify(run),/\.jpg/);
  fs.appendFileSync(opts.manifest,"\n"); await assert.rejects(fieldFa(opts),/bytes/);
  row.session = "wrong"; write(); await assert.rejects(fieldFa(opts),/another shift/);
  row.session = "unit-test"; delete row.t_iso; write(); await assert.rejects(fieldFa(opts),/timestamped/);
  row.t_iso = "2000-01-01T00:00:01.000Z"; r.frames = 2; write(); await assert.rejects(fieldFa(opts),/partial/);
});
