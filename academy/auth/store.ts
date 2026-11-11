// Storage for the auth layer. Production uses Cloudflare D1 (SQLite); unit
// tests use the in-memory implementation with the same behaviour.

export type RequestStatus = "pending" | "issued" | "rejected";
export type SessionKind = "learner" | "admin";
export type FailureKind = "otp" | "admin";

export interface AccessRequest {
  id: string;
  ip: string;
  ipKey: string;
  name: string;
  note: string;
  status: RequestStatus;
  createdAt: number;
}

export interface OtpRecord {
  id: string;
  requestId: string | null;
  ipKey: string;
  name: string;
  codeHash: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
}

export interface SessionRecord {
  id: string;
  kind: SessionKind;
  ip: string;
  ipKey: string;
  name: string;
  createdAt: number;
  expiresAt: number;
}

export interface AuditEvent {
  at: number;
  event: string;
  ip: string;
  detail: string;
}

export interface Store {
  addRequest(r: AccessRequest): Promise<void>;
  getRequest(id: string): Promise<AccessRequest | null>;
  pendingRequests(): Promise<AccessRequest[]>;
  countRequestsSince(ipKey: string, since: number): Promise<number>;
  setRequestStatus(id: string, status: RequestStatus): Promise<void>;
  addOtp(o: OtpRecord): Promise<void>;
  activeOtps(ipKey: string, now: number): Promise<OtpRecord[]>;
  /** Marks the code used; true only for the one caller that used it first. */
  consumeOtp(id: string, now: number): Promise<boolean>;
  addSession(s: SessionRecord): Promise<void>;
  getSession(id: string): Promise<SessionRecord | null>;
  deleteSession(id: string): Promise<void>;
  activeSessions(kind: SessionKind, now: number): Promise<SessionRecord[]>;
  deleteSessions(kind: SessionKind): Promise<number>;
  addFailure(ipKey: string, kind: FailureKind, at: number): Promise<void>;
  countFailuresSince(ipKey: string, kind: FailureKind, since: number): Promise<number>;
  log(e: AuditEvent): Promise<void>;
  recentLog(limit: number): Promise<AuditEvent[]>;
  /** Drops expired codes and sessions and old failures, requests and log lines. */
  cleanup(now: number): Promise<void>;
}

export class MemoryStore implements Store {
  requests: AccessRequest[] = [];
  otps: OtpRecord[] = [];
  sessions: SessionRecord[] = [];
  failures: { ipKey: string; kind: FailureKind; at: number }[] = [];
  events: AuditEvent[] = [];

  async addRequest(r: AccessRequest) { this.requests.push({ ...r }); }
  async getRequest(id: string) { return this.requests.find((r) => r.id === id) ?? null; }
  async pendingRequests() { return this.requests.filter((r) => r.status === "pending").sort((a, b) => b.createdAt - a.createdAt); }
  async countRequestsSince(ipKey: string, since: number) { return this.requests.filter((r) => r.ipKey === ipKey && r.createdAt >= since).length; }
  async setRequestStatus(id: string, status: RequestStatus) { const r = this.requests.find((x) => x.id === id); if (r) r.status = status; }
  async addOtp(o: OtpRecord) { this.otps.push({ ...o }); }
  async activeOtps(ipKey: string, now: number) { return this.otps.filter((o) => o.ipKey === ipKey && o.usedAt === null && o.expiresAt > now); }
  async consumeOtp(id: string, now: number) {
    const o = this.otps.find((x) => x.id === id && x.usedAt === null && x.expiresAt > now);
    if (!o) return false;
    o.usedAt = now;
    return true;
  }
  async addSession(s: SessionRecord) { this.sessions.push({ ...s }); }
  async getSession(id: string) { return this.sessions.find((s) => s.id === id) ?? null; }
  async deleteSession(id: string) { this.sessions = this.sessions.filter((s) => s.id !== id); }
  async activeSessions(kind: SessionKind, now: number) { return this.sessions.filter((s) => s.kind === kind && s.expiresAt > now).sort((a, b) => b.createdAt - a.createdAt); }
  async deleteSessions(kind: SessionKind) { const n = this.sessions.filter((s) => s.kind === kind).length; this.sessions = this.sessions.filter((s) => s.kind !== kind); return n; }
  async addFailure(ipKey: string, kind: FailureKind, at: number) { this.failures.push({ ipKey, kind, at }); }
  async countFailuresSince(ipKey: string, kind: FailureKind, since: number) { return this.failures.filter((f) => f.ipKey === ipKey && f.kind === kind && f.at >= since).length; }
  async log(e: AuditEvent) { this.events.push(e); }
  async recentLog(limit: number) { return [...this.events].reverse().slice(0, limit); }
  async cleanup(now: number) {
    this.otps = this.otps.filter((o) => o.expiresAt > now - 86_400_000);
    this.sessions = this.sessions.filter((s) => s.expiresAt > now);
    this.failures = this.failures.filter((f) => f.at > now - 86_400_000);
  }
}

/** The subset of the Cloudflare D1 API this layer uses. */
export interface D1Like {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
      run(): Promise<{ meta: { changes: number } }>;
    };
  };
}

type Row = Record<string, unknown>;
const toRequest = (r: Row): AccessRequest => ({ id: String(r.id), ip: String(r.ip), ipKey: String(r.ip_key), name: String(r.name), note: String(r.note ?? ""), status: r.status as RequestStatus, createdAt: Number(r.created_at) });
const toOtp = (r: Row): OtpRecord => ({ id: String(r.id), requestId: r.request_id === null ? null : String(r.request_id), ipKey: String(r.ip_key), name: String(r.name ?? ""), codeHash: String(r.code_hash), createdAt: Number(r.created_at), expiresAt: Number(r.expires_at), usedAt: r.used_at === null ? null : Number(r.used_at) });
const toSession = (r: Row): SessionRecord => ({ id: String(r.id), kind: r.kind as SessionKind, ip: String(r.ip), ipKey: String(r.ip_key), name: String(r.name ?? ""), createdAt: Number(r.created_at), expiresAt: Number(r.expires_at) });

/** D1 implementation. Schema: migrations/0001_auth.sql. */
export class D1Store implements Store {
  constructor(private db: D1Like) {}
  private q(sql: string, ...v: unknown[]) { return this.db.prepare(sql).bind(...v); }

  async addRequest(r: AccessRequest) {
    await this.q("INSERT INTO access_requests (id, ip, ip_key, name, note, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", r.id, r.ip, r.ipKey, r.name, r.note, r.status, r.createdAt).run();
  }
  async getRequest(id: string) { const r = await this.q("SELECT * FROM access_requests WHERE id = ?", id).first<Row>(); return r ? toRequest(r) : null; }
  async pendingRequests() { return (await this.q("SELECT * FROM access_requests WHERE status = 'pending' ORDER BY created_at DESC LIMIT 100").all<Row>()).results.map(toRequest); }
  async countRequestsSince(ipKey: string, since: number) { return Number((await this.q("SELECT COUNT(*) AS n FROM access_requests WHERE ip_key = ? AND created_at >= ?", ipKey, since).first<Row>())?.n ?? 0); }
  async setRequestStatus(id: string, status: RequestStatus) { await this.q("UPDATE access_requests SET status = ? WHERE id = ?", status, id).run(); }
  async addOtp(o: OtpRecord) {
    await this.q("INSERT INTO otps (id, request_id, ip_key, name, code_hash, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)", o.id, o.requestId, o.ipKey, o.name, o.codeHash, o.createdAt, o.expiresAt).run();
  }
  async activeOtps(ipKey: string, now: number) { return (await this.q("SELECT * FROM otps WHERE ip_key = ? AND used_at IS NULL AND expires_at > ?", ipKey, now).all<Row>()).results.map(toOtp); }
  async consumeOtp(id: string, now: number) { return (await this.q("UPDATE otps SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?", now, id, now).run()).meta.changes === 1; }
  async addSession(s: SessionRecord) {
    await this.q("INSERT INTO sessions (id, kind, ip, ip_key, name, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)", s.id, s.kind, s.ip, s.ipKey, s.name, s.createdAt, s.expiresAt).run();
  }
  async getSession(id: string) { const r = await this.q("SELECT * FROM sessions WHERE id = ?", id).first<Row>(); return r ? toSession(r) : null; }
  async deleteSession(id: string) { await this.q("DELETE FROM sessions WHERE id = ?", id).run(); }
  async activeSessions(kind: SessionKind, now: number) { return (await this.q("SELECT * FROM sessions WHERE kind = ? AND expires_at > ? ORDER BY created_at DESC LIMIT 200", kind, now).all<Row>()).results.map(toSession); }
  async deleteSessions(kind: SessionKind) { return (await this.q("DELETE FROM sessions WHERE kind = ?", kind).run()).meta.changes; }
  async addFailure(ipKey: string, kind: FailureKind, at: number) { await this.q("INSERT INTO failures (ip_key, kind, at) VALUES (?, ?, ?)", ipKey, kind, at).run(); }
  async countFailuresSince(ipKey: string, kind: FailureKind, since: number) { return Number((await this.q("SELECT COUNT(*) AS n FROM failures WHERE ip_key = ? AND kind = ? AND at >= ?", ipKey, kind, since).first<Row>())?.n ?? 0); }
  async log(e: AuditEvent) { await this.q("INSERT INTO audit_log (at, event, ip, detail) VALUES (?, ?, ?, ?)", e.at, e.event, e.ip, e.detail).run(); }
  async recentLog(limit: number) { return (await this.q("SELECT * FROM audit_log ORDER BY at DESC LIMIT ?", limit).all<Row>()).results.map((r) => ({ at: Number(r.at), event: String(r.event), ip: String(r.ip ?? ""), detail: String(r.detail ?? "") })); }
  async cleanup(now: number) {
    const day = 86_400_000;
    await this.q("DELETE FROM otps WHERE expires_at < ?", now - day).run();
    await this.q("DELETE FROM sessions WHERE expires_at < ?", now).run();
    await this.q("DELETE FROM failures WHERE at < ?", now - day).run();
    await this.q("DELETE FROM access_requests WHERE created_at < ?", now - 30 * day).run();
    await this.q("DELETE FROM audit_log WHERE at < ?", now - 90 * day).run();
  }
}
