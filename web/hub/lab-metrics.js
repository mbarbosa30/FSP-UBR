'use strict';

// Pure comparison contracts for Model Lab. A chart must not imply comparability when
// the underlying test, preprocessing or runtime identity is unknown.
const REQUIRED_QUALITY = ['test_sha', 'fingerprint', 'scorer', 'classes', 'input_px'];
const REQUIRED_RUNTIME = ['hardware', 'backend', 'precision', 'batch_size', 'latency_metric'];

function identity(model) {
  const ev = model?.ev || {}, inf = ev.inference || {}, card = model?.card || {}, arch = model?.arch || {};
  const classes = (arch.classes || ev.classes || model?.classes || []).slice().map(String).sort().join('|');
  return {
    test_sha: ev.test_set_sha256 || model?.sha || null,
    fingerprint: ev.test_set_fingerprint || inf.test_set_fingerprint || model?.fingerprint || null,
    scorer: ev.scorer_version ?? model?.scorer ?? null,
    classes: classes || null,
    input_px: ev.resolution ?? inf.resolution ?? arch.input_px ?? arch.input_size ?? card.input_px ?? null,
    hardware: inf.hardware_id || inf.hardware || ev.hardware_id || ev.hardware || card.host_hardware || null,
    hardware_label: inf.hardware_label || inf.hardware || card.host_hardware || null,
    backend: inf.backend || ev.backend || card.backend || null,
    backend_label: inf.backend_label || inf.backend || card.backend || null,
    precision: inf.precision || ev.precision || card.precision || null,
    batch_size: inf.batch_size ?? ev.batch_size ?? card.batch_size ?? null,
    latency_metric: ev.latency_metric || (ev.latency_p95_ms != null ? 'p95' : ev.ms_per_image != null ? 'mean' : null)
  };
}

function keyFor(id, fields) {
  if (!id || fields.some(k => id[k] == null || id[k] === '')) return null;
  return JSON.stringify(fields.map(k => id[k]));
}

function qualityKey(model) {
  return keyFor(identity(model), REQUIRED_QUALITY);
}

function runtimeKey(model) {
  const id = identity(model);
  const q = keyFor(id, REQUIRED_QUALITY);
  const r = keyFor(id, REQUIRED_RUNTIME);
  return q && r ? JSON.stringify([q, r]) : null;
}

function mismatchFields(a, b, fields = [...REQUIRED_QUALITY, ...REQUIRED_RUNTIME]) {
  const x = identity(a), y = identity(b);
  return fields.filter(k => x[k] == null || y[k] == null || String(x[k]) !== String(y[k]));
}

function paretoFrontier(rows) {
  const valid = rows.filter(x => Number.isFinite(x.map50) && Number.isFinite(x.latency));
  return valid.filter(a => !valid.some(b => b !== a &&
    b.map50 >= a.map50 && b.latency <= a.latency &&
    (b.map50 > a.map50 || b.latency < a.latency)));
}

const labMetricsApi = { REQUIRED_QUALITY, REQUIRED_RUNTIME, identity, qualityKey, runtimeKey, mismatchFields, paretoFrontier };
if (typeof globalThis !== 'undefined') globalThis.FSP_LAB_METRICS = labMetricsApi;
if (typeof module !== 'undefined' && module.exports) module.exports = labMetricsApi;
