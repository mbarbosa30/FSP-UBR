-- small files the runners publish on purpose (synthetic sample frames, replay manifests); base64 text, a few MB per run
CREATE TABLE IF NOT EXISTS blobs (key TEXT PRIMARY KEY, ctype TEXT NOT NULL, b64 TEXT NOT NULL, size INTEGER NOT NULL, t TEXT NOT NULL);
