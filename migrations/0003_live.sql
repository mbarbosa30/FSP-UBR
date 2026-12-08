-- Live run heartbeats (v7 reporting): the last heartbeat plus a bounded recent series, on the run row.
-- A runner posts POST /api/runs/<id>/heartbeat while a run is going; the Worker derives
-- live_status (running | stalled | finished | failed) from the run's stored status plus the age
-- of the last heartbeat. No unbounded rows: the series is a compact JSON array capped at the
-- last 200 points (worker/index.js LIVE_SERIES_MAX).
ALTER TABLE runs ADD COLUMN last_heartbeat_at TEXT;
ALTER TABLE runs ADD COLUMN live_stage TEXT;
ALTER TABLE runs ADD COLUMN live_iter INTEGER;
ALTER TABLE runs ADD COLUMN live_iters_total INTEGER;
ALTER TABLE runs ADD COLUMN live_epoch INTEGER;
ALTER TABLE runs ADD COLUMN live_progress REAL;
ALTER TABLE runs ADD COLUMN live_metrics TEXT NOT NULL DEFAULT '{}';
ALTER TABLE runs ADD COLUMN live_log_tail TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD COLUMN live_series TEXT NOT NULL DEFAULT '[]';
