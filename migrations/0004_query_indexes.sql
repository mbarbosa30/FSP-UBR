-- Query indexes for the run hub and rover analytics.
-- These are additive: no data rewrite and no application behavior change.

CREATE INDEX IF NOT EXISTS items_updated
  ON items (updated DESC);
CREATE INDEX IF NOT EXISTS items_type_updated
  ON items (type, updated DESC);

CREATE INDEX IF NOT EXISTS runs_started
  ON runs (started DESC);
CREATE INDEX IF NOT EXISTS runs_parent_started
  ON runs (parent_id, started DESC);
CREATE INDEX IF NOT EXISTS runs_model_started
  ON runs (model_id, started DESC);
CREATE INDEX IF NOT EXISTS runs_dataset_started
  ON runs (dataset_id, started DESC);
CREATE INDEX IF NOT EXISTS runs_suite_started
  ON runs (suite_id, started DESC);
CREATE INDEX IF NOT EXISTS runs_visibility_started
  ON runs (visibility, started DESC);

CREATE INDEX IF NOT EXISTS telemetry_t
  ON telemetry (t);
CREATE INDEX IF NOT EXISTS telemetry_run_t
  ON telemetry (run_id, t);

CREATE INDEX IF NOT EXISTS results_suite_scenario_model_t
  ON results (suite_id, scenario_id, model_id, t);
CREATE INDEX IF NOT EXISTS results_run_t
  ON results (run_id, t);

CREATE INDEX IF NOT EXISTS jobs_created
  ON jobs (created DESC);
CREATE INDEX IF NOT EXISTS jobs_status_created
  ON jobs (status, created);
CREATE INDEX IF NOT EXISTS jobs_node_status_created
  ON jobs (node, status, created);
