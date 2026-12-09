-- FSP v2 intelligence foundation: compact metadata only; raw sensor media stays on owner infrastructure.
-- FIELD and QUALIFIED records are private by default. This migration is additive.
CREATE TABLE IF NOT EXISTS world_snapshots (
  id TEXT PRIMARY KEY,
  site_ref TEXT NOT NULL,
  session_id TEXT,
  observed_at TEXT NOT NULL,
  event_time TEXT,
  evidence_class TEXT NOT NULL CHECK (evidence_class IN ('SIM','REPLAY','FIELD','QUALIFIED')),
  time_status TEXT NOT NULL CHECK (time_status IN ('calibrated','arrival_only','unknown','failed')),
  clock_domain TEXT NOT NULL,
  calibration_ref TEXT,
  frame_id TEXT NOT NULL,
  transform_version TEXT,
  confidence REAL CHECK (confidence IS NULL OR (confidence >= 0 AND confidence <= 1)),
  state TEXT NOT NULL,
  uncertainty TEXT NOT NULL DEFAULT '{}',
  provenance TEXT NOT NULL DEFAULT '{}',
  source_hash TEXT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS world_snapshots_site_time ON world_snapshots (site_ref, observed_at DESC);
CREATE INDEX IF NOT EXISTS world_snapshots_visibility_time ON world_snapshots (visibility, observed_at DESC);

CREATE TABLE IF NOT EXISTS engrams (
  id TEXT PRIMARY KEY,
  site_ref TEXT NOT NULL,
  memory_type TEXT NOT NULL CHECK (memory_type IN ('episodic','semantic','spatial','procedural','causal','capability')),
  subject_ref TEXT,
  event_at TEXT,
  valid_from TEXT,
  valid_to TEXT,
  status TEXT NOT NULL CHECK (status IN ('provisional','verified','disputed','superseded','retracted')),
  evidence_class TEXT NOT NULL CHECK (evidence_class IN ('SIM','REPLAY','FIELD','QUALIFIED')),
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 1),
  content TEXT NOT NULL,
  provenance TEXT NOT NULL DEFAULT '{}',
  supersedes TEXT,
  retention_until TEXT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS engrams_site_type_time ON engrams (site_ref, memory_type, created_at DESC);
CREATE INDEX IF NOT EXISTS engrams_visibility_status ON engrams (visibility, status, created_at DESC);

CREATE TABLE IF NOT EXISTS clock_calibrations (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  stream_id TEXT NOT NULL,
  clock_domain TEXT NOT NULL,
  offset_ms REAL,
  uncertainty_ms REAL CHECK (uncertainty_ms IS NULL OR uncertainty_ms >= 0),
  method TEXT NOT NULL,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('uncalibrated','candidate','calibrated','failed')),
  evidence_class TEXT NOT NULL CHECK (evidence_class IN ('SIM','REPLAY','FIELD','QUALIFIED')),
  evidence TEXT NOT NULL DEFAULT '{}',
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS clock_calibrations_session ON clock_calibrations (session_id, stream_id, created_at DESC);

CREATE TABLE IF NOT EXISTS robot_capabilities (
  robot_id TEXT NOT NULL,
  profile_version TEXT NOT NULL,
  hardware_fingerprint TEXT NOT NULL,
  capability TEXT NOT NULL,
  evidence_class TEXT NOT NULL CHECK (evidence_class IN ('SIM','REPLAY','FIELD','QUALIFIED')),
  measured_at TEXT,
  valid_until TEXT,
  source_run_id TEXT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (robot_id, profile_version)
);
CREATE INDEX IF NOT EXISTS robot_capabilities_robot_time ON robot_capabilities (robot_id, created_at DESC);

CREATE TABLE IF NOT EXISTS patrol_evaluations (
  id TEXT PRIMARY KEY,
  suite_id TEXT NOT NULL,
  scenario_id TEXT NOT NULL,
  policy_id TEXT NOT NULL,
  baseline_id TEXT NOT NULL,
  run_id TEXT,
  evidence_class TEXT NOT NULL CHECK (evidence_class IN ('SIM','REPLAY','FIELD','QUALIFIED')),
  scenario_fingerprint TEXT NOT NULL,
  evaluator_version TEXT NOT NULL,
  hardware_profile TEXT,
  metrics TEXT NOT NULL,
  intervals TEXT NOT NULL DEFAULT '{}',
  gate_verdict TEXT NOT NULL CHECK (gate_verdict IN ('not_evaluated','pass','fail','blocked')),
  gate_reasons TEXT NOT NULL DEFAULT '[]',
  paired_baseline_fingerprint TEXT,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS patrol_evaluations_suite_time ON patrol_evaluations (suite_id, created_at DESC);
CREATE INDEX IF NOT EXISTS patrol_evaluations_run ON patrol_evaluations (run_id, created_at DESC);
CREATE INDEX IF NOT EXISTS patrol_evaluations_visibility ON patrol_evaluations (visibility, evidence_class, created_at DESC);
