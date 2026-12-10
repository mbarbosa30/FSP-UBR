#!/usr/bin/env node
"use strict";
// Local, dependency-free packer. See docs/paired-replay.md for the evidence contract.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const readline = require("node:readline");
const {parseArgs} = require("node:util");
const replay = require("../web/paired-replay/model.js");
const MAX_BYTES = 8 * 1024 * 1024;
const read = p => JSON.parse(fs.readFileSync(p, "utf8"));
const usage = `Usage (Node 18+):
  node gym/paired_replay.cjs pack --shift SHIFT --baseline RUN --candidate RUN [--truth TRUTH] --out PAIR
  node gym/paired_replay.cjs field-fa --report FIELD_FA --manifest _MANIFEST_JSONL --name MODEL_NAME --header RUN_HEADER --out RUN
Creates a new private JSON file, never overwrites. See docs/paired-replay.md.`;

function writePrivate(name, data) {
  const dir = fs.realpathSync(path.dirname(name)), out = path.join(dir, path.basename(name));
  const publicDir = fs.realpathSync(path.join(__dirname, "../web"));
  if (dir === publicDir || dir.startsWith(publicDir + path.sep)) throw new Error("Never write private replay data under web/.");
  const text = JSON.stringify(data) + "\n";
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error("Replay exceeds the viewer's 8 MiB input limit.");
  const tmp = path.join(dir, ".paired-" + crypto.randomUUID());
  const fd = fs.openSync(tmp, "wx", 0o600);
  try {
    try { fs.writeFileSync(fd, text); } finally { fs.closeSync(fd); }
    fs.linkSync(tmp, out); // publish only the complete new file; fails if out already exists
  } finally { fs.unlinkSync(tmp); }
}

async function fieldFa({report, header, manifest, name}) {
  const r = read(report), h = read(header), shift = replay.anchor(h);
  if (r.schema !== "fsp.field-fa/0.1" || r.label !== "FIELD" || r.manifest_sha256 !== shift.source_sha256)
    throw new Error("Field report schema, source or input manifest does not match.");
  const selected = r.models?.filter(m => m.name === name);
  if (selected?.length !== 1 || !Array.isArray(selected[0].alerts)) throw new Error("Expected one named model with an explicit alert list.");
  const m = selected[0];
  if (m.file_sha256 && h.model_id !== m.file_sha256) throw new Error("Header model_id must match the model file digest in the report.");
  if (h.marker_basis !== "persistence_start") throw new Error("FIELD-FA records first contributing frames, not emission times.");
  if (h.alerts != null) throw new Error("Run header must not contain alerts.");
  const wanted = new Set(m.alerts.map(a => a.start)), times = new Map(), sha = crypto.createHash("sha256");
  const input = fs.createReadStream(manifest);
  input.on("data", chunk => sha.update(chunk));
  const rows = readline.createInterface({input, crlfDelay: Infinity});
  const origin = Date.parse(shift.start_utc);
  let count = 0;
  try {
    for await (const line of rows) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.session !== shift.shift_id) throw new Error("Manifest contains another shift; do not merge sessions.");
      // ingest_robot writes UTC text alongside its nanosecond integer. JS would round
      // the latter during JSON parsing. Never infer wall time from FPS or filenames.
      if (typeof row.t_iso !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3,6}Z$/.test(row.t_iso))
        throw new Error("Manifest needs timestamped frames on the shift UTC clock.");
      const epoch = Date.parse(row.t_iso);
      if (!Number.isFinite(epoch) || new Date(epoch).toISOString() !== row.t_iso.slice(0,23)+"Z")
        throw new Error("Manifest contains an invalid UTC timestamp.");
      const at = epoch - origin;
      if (!Number.isSafeInteger(at) || at < 0 || at >= shift.duration_ms) throw new Error("Frame timestamp outside the shift.");
      if (wanted.has(row.file)) {
        if (times.has(row.file)) throw new Error("Ambiguous frame name in manifest.");
        times.set(row.file, {at, clip: row.clip});
      }
      count++;
    }
  } finally { rows.close(); input.destroy(); }
  if (!count || count !== r.frames || sha.digest("hex") !== shift.source_sha256) throw new Error("Manifest bytes or processed frame count differ (partial/limited FIELD-FA run).");
  const alerts = m.alerts.map((a, i) => {
    const frame = times.get(a.start);
    if (!frame || !a.clip || frame.clip !== a.clip) throw new Error("Alert start does not resolve to a frame in its clip.");
    return {id: "a" + (i+1), at_ms: frame.at, review_ms: null};
  });
  return replay.run({...h, alerts}, shift);
}

async function main(args) {
  const [cmd, ...rest] = args;
  if (cmd === "--help" || cmd === "-h") { console.log(usage); return; }
  if (!["pack", "field-fa"].includes(cmd)) throw new Error(usage);
  const keys = cmd === "pack" ? ["shift", "baseline", "candidate", "truth", "out"] : ["report", "manifest", "name", "header", "out"];
  const {values: v} = parseArgs({args: rest, options: Object.fromEntries(keys.map(k => [k, {type:"string"}]))});
  if (keys.some(k => k !== "truth" && !v[k])) throw new Error(usage);
  const result = cmd === "pack"
    ? replay.validate({schema: replay.schema, shift: read(v.shift), baseline: read(v.baseline), candidate: read(v.candidate), truth: v.truth ? read(v.truth) : null})
    : await fieldFa(v);
  writePrivate(v.out, result);
  console.log("Wrote private local JSON. Keep it outside shared or synced directories.");
}
if (require.main === module) main(process.argv.slice(2)).catch(err => { console.error(err.message); process.exitCode = 1; });
module.exports = {main, fieldFa, writePrivate};
