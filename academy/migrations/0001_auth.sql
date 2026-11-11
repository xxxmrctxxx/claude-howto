-- Auth layer for the Academy on Cloudflare (see auth/ and functions/_middleware.ts).
-- Codes and session tokens are stored only as HMAC hashes; times are Unix milliseconds.

CREATE TABLE access_requests (
  id TEXT PRIMARY KEY,          -- request code shown to the learner, e.g. K7QM-P2XD
  ip TEXT NOT NULL,
  ip_key TEXT NOT NULL,         -- IPv4 address or IPv6 /64
  name TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending', 'issued', 'rejected')),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_requests_status ON access_requests (status, created_at);
CREATE INDEX idx_requests_ip ON access_requests (ip_key, created_at);

CREATE TABLE otps (
  id TEXT PRIMARY KEY,
  request_id TEXT,
  ip_key TEXT NOT NULL,         -- the code only works from this IP
  name TEXT NOT NULL DEFAULT '',
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE INDEX idx_otps_ip ON otps (ip_key, expires_at);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,          -- HMAC of the cookie token
  kind TEXT NOT NULL CHECK (kind IN ('learner', 'admin')),
  ip TEXT NOT NULL,
  ip_key TEXT NOT NULL,         -- the session only works from this IP
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_sessions_kind ON sessions (kind, expires_at);

CREATE TABLE failures (
  ip_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('otp', 'admin')),
  at INTEGER NOT NULL
);
CREATE INDEX idx_failures ON failures (ip_key, kind, at);

CREATE TABLE audit_log (
  at INTEGER NOT NULL,
  event TEXT NOT NULL,
  ip TEXT,
  detail TEXT
);
CREATE INDEX idx_audit_at ON audit_log (at);
