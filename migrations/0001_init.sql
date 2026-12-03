-- huggingJorge registry, runs and measurements (Cloudflare D1)

CREATE TABLE IF NOT EXISTS items (
  type        TEXT NOT NULL,              -- robot | twin | scenario | dataset | model | suite
  id          TEXT NOT NULL,              -- namespace/name, e.g. fsp/w1-fence-cut
  name        TEXT NOT NULL,
  visibility  TEXT NOT NULL DEFAULT 'public',   -- public | private
  summary     TEXT,
  card        TEXT NOT NULL DEFAULT '{}', -- JSON card (schema per type, docs/huggingjorge.md)
  updated     TEXT NOT NULL,
  PRIMARY KEY (type, id)
);

CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL,              -- train | eval | render | bench
  visibility  TEXT NOT NULL DEFAULT 'private',
  model_id    TEXT, dataset_id TEXT, suite_id TEXT, parent_id TEXT,
  node        TEXT,
  status      TEXT NOT NULL DEFAULT 'running',  -- queued | running | done | failed | cancelled
  config      TEXT NOT NULL DEFAULT '{}',
  summary     TEXT NOT NULL DEFAULT '{}',
  started     TEXT NOT NULL,
  ended       TEXT
);

CREATE TABLE IF NOT EXISTS metrics (
  run_id TEXT NOT NULL, step INTEGER NOT NULL, t REAL, key TEXT NOT NULL, value REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS metrics_run_key ON metrics (run_id, key, step);

CREATE TABLE IF NOT EXISTS telemetry (
  node TEXT NOT NULL, t TEXT NOT NULL, run_id TEXT,
  gpu_util REAL, mem_gb REAL, power_w REAL, temp_c REAL, disk_used_pct REAL
);
CREATE INDEX IF NOT EXISTS telemetry_node_t ON telemetry (node, t);

CREATE TABLE IF NOT EXISTS results (       -- one row per (suite, scenario, model) evaluation
  suite_id TEXT NOT NULL, scenario_id TEXT NOT NULL, model_id TEXT NOT NULL, run_id TEXT,
  trials INTEGER NOT NULL, passes INTEGER NOT NULL, extra TEXT NOT NULL DEFAULT '{}', t TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS results_suite ON results (suite_id, model_id);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, params TEXT NOT NULL DEFAULT '{}', node TEXT,
  status TEXT NOT NULL DEFAULT 'queued',    -- queued | claimed | running | done | failed | cancelled
  created TEXT NOT NULL, updated TEXT NOT NULL, run_id TEXT, note TEXT
);
