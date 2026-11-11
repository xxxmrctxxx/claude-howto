// Login gate for the Academy on Cloudflare Pages (called from functions/_middleware.ts).
//
// Flow: the learner asks for a code at /dang-nhap (their IP is recorded) →
// an administrator signs in at /quan-tri with ADMIN_KEY and issues a 6-digit
// one-time code bound to that IP → the learner enters it from the same IP and
// gets a session cookie that is also bound to that IP. Every other path needs
// a valid session. The layer fails closed: without AUTH_SECRET nothing is served.

import { hmac, randomOtp, randomToken, requestCode, safeEqual } from "./crypto";
import { adminLoginPage, adminPage, loginPage, logoutPage, messagePage, type IssuedCode } from "./html";
import { clientIp, ipKey } from "./ip";
import type { SessionKind, SessionRecord, Store } from "./store";

export interface AuthEnv {
  /** Random secret (≥ 32 characters) used to hash codes and session tokens. */
  AUTH_SECRET?: string;
  /** Administrator key (≥ 24 characters). Without it /quan-tri is disabled. */
  ADMIN_KEY?: string;
  /** Learner session length in hours (default 12). */
  SESSION_HOURS?: string;
}

const MIN = 60_000;
export const LIMITS = {
  otpMinutes: 10,
  maxFailures: 5,
  lockMinutes: 15,
  maxRequestsPerHour: 5,
  adminSessionHours: 2,
  maxBodyBytes: 8 * 1024,
};
export const COOKIE = { learner: "__Host-cha_session", admin: "__Host-cha_admin" } as const;

const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const COMMON_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "Cross-Origin-Opener-Policy": "same-origin",
};

function html(body: string, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      ...COMMON_HEADERS,
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": PAGE_CSP,
      // Not "no-referrer": with it browsers send "Origin: null" on form posts and the CSRF check would refuse them.
      "Referrer-Policy": "same-origin",
      "X-Frame-Options": "DENY",
      ...extra,
    },
  });
}

function redirect(location: string, cookies: string[] = [], status = 303): Response {
  const headers = new Headers({ ...COMMON_HEADERS, Location: location, "Cache-Control": "no-store" });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status, headers });
}

/** Adds real HTTP security headers to the static site's own responses. */
export function withSiteHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(COMMON_HEADERS)) out.headers.set(k, v);
  // The page's <meta> CSP covers scripts; only a header can stop other sites framing the Academy.
  out.headers.set("Content-Security-Policy", "frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
  out.headers.set("X-Frame-Options", "SAMEORIGIN");
  out.headers.set("Referrer-Policy", "same-origin");
  if (out.headers.get("Content-Type")?.includes("text/html")) out.headers.set("Cache-Control", "private, no-cache");
  return out;
}

function setCookie(name: string, value: string, maxAgeSeconds: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=Strict`;
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** Only a same-site path, never a login page or another host. */
export function safeNext(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\") || value.startsWith("/dang-nhap")) return "/";
  return value;
}

async function readForm(request: Request): Promise<URLSearchParams | null> {
  const length = Number(request.headers.get("Content-Length") ?? "0");
  if (length > LIMITS.maxBodyBytes) return null;
  const text = await request.text();
  if (text.length > LIMITS.maxBodyBytes) return null;
  return new URLSearchParams(text);
}

const field = (form: URLSearchParams, name: string, max: number) => (form.get(name) ?? "").trim().slice(0, max);

interface Ctx {
  request: Request;
  url: URL;
  env: Required<Pick<AuthEnv, "AUTH_SECRET">> & AuthEnv;
  store: Store;
  ip: string;
  key: string;
  now: number;
}

async function session(c: Ctx, kind: SessionKind): Promise<SessionRecord | null> {
  const token = readCookie(c.request, COOKIE[kind]);
  if (!token) return null;
  const s = await c.store.getSession(await hmac(c.env.AUTH_SECRET, `session:${token}`));
  // Bound to the IP that signed in: from another IP the session does not count.
  return s && s.kind === kind && s.expiresAt > c.now && s.ipKey === c.key ? s : null;
}

async function startSession(c: Ctx, kind: SessionKind, name: string, hours: number): Promise<string> {
  const token = randomToken();
  await c.store.addSession({ id: await hmac(c.env.AUTH_SECRET, `session:${token}`), kind, ip: c.ip, ipKey: c.key, name, createdAt: c.now, expiresAt: c.now + hours * 60 * MIN });
  return setCookie(COOKIE[kind], token, Math.round(hours * 3600));
}

async function locked(c: Ctx, kind: "otp" | "admin"): Promise<boolean> {
  return (await c.store.countFailuresSince(c.key, kind, c.now - LIMITS.lockMinutes * MIN)) >= LIMITS.maxFailures;
}

const log = (c: Ctx, event: string, detail = "") => c.store.log({ at: c.now, event, ip: c.ip, detail });

// ---------------------------------------------------------------- learner

async function requestCodeRoute(c: Ctx): Promise<Response> {
  const form = await readForm(c.request);
  if (!form) return html(messagePage("Yêu cầu quá lớn", "Dữ liệu gửi lên quá dài."), 413);
  const next = safeNext(form.get("tiep"));
  const name = field(form, "name", 80);
  if (!name) return html(loginPage({ ip: c.ip, next, error: "Hãy nhập họ tên." }), 400);
  if ((await c.store.countRequestsSince(c.key, c.now - 60 * MIN)) >= LIMITS.maxRequestsPerHour) {
    return html(loginPage({ ip: c.ip, next, error: "Bạn đã gửi quá nhiều yêu cầu trong một giờ. Hãy liên hệ trực tiếp quản trị viên." }), 429);
  }
  const id = requestCode();
  await c.store.addRequest({ id, ip: c.ip, ipKey: c.key, name, note: field(form, "note", 200), status: "pending", createdAt: c.now });
  await log(c, "request_created", `${id} ${name}`);
  return redirect(`/dang-nhap?yeu-cau=${encodeURIComponent(id)}&tiep=${encodeURIComponent(next)}`);
}

async function verifyRoute(c: Ctx): Promise<Response> {
  const form = await readForm(c.request);
  if (!form) return html(messagePage("Yêu cầu quá lớn", "Dữ liệu gửi lên quá dài."), 413);
  const next = safeNext(form.get("tiep"));
  if (await locked(c, "otp")) {
    return html(loginPage({ ip: c.ip, next, error: `Nhập sai quá ${LIMITS.maxFailures} lần. Hãy thử lại sau ${LIMITS.lockMinutes} phút.` }), 429);
  }
  const otp = (form.get("otp") ?? "").replace(/\s/g, "");
  if (/^\d{6}$/.test(otp)) {
    const hash = await hmac(c.env.AUTH_SECRET, `otp:${c.key}:${otp}`);
    const match = (await c.store.activeOtps(c.key, c.now)).find((o) => safeEqual(o.codeHash, hash));
    if (match && (await c.store.consumeOtp(match.id, c.now))) {
      const hours = Math.min(Math.max(Number(c.env.SESSION_HOURS) || 12, 1), 24 * 30);
      const cookie = await startSession(c, "learner", match.name, hours);
      await log(c, "login_ok", match.name);
      return redirect(next, [cookie]);
    }
  }
  await c.store.addFailure(c.key, "otp", c.now);
  const left = LIMITS.maxFailures - (await c.store.countFailuresSince(c.key, "otp", c.now - LIMITS.lockMinutes * MIN));
  await log(c, left > 0 ? "login_fail" : "login_locked");
  return html(
    loginPage({ ip: c.ip, next, error: left > 0 ? `Mã không đúng, đã hết hạn, đã dùng, hoặc không cấp cho IP này. Còn ${left} lần thử.` : `Nhập sai quá ${LIMITS.maxFailures} lần. Hãy thử lại sau ${LIMITS.lockMinutes} phút.` }),
    401,
  );
}

async function logoutRoute(c: Ctx): Promise<Response> {
  const token = readCookie(c.request, COOKIE.learner);
  if (token) await c.store.deleteSession(await hmac(c.env.AUTH_SECRET, `session:${token}`));
  await log(c, "logout");
  return redirect("/dang-nhap", [setCookie(COOKIE.learner, "", 0)]);
}

// ---------------------------------------------------------------- admin

async function issue(c: Ctx, target: { ip: string; ipKey: string; name: string; requestId: string | null }): Promise<IssuedCode> {
  const code = randomOtp();
  const expiresAt = c.now + LIMITS.otpMinutes * MIN;
  await c.store.addOtp({ id: randomToken(16), requestId: target.requestId, ipKey: target.ipKey, name: target.name, codeHash: await hmac(c.env.AUTH_SECRET, `otp:${target.ipKey}:${code}`), createdAt: c.now, expiresAt, usedAt: null });
  await log(c, "otp_issued", `${target.requestId ?? "trực tiếp"} → ${target.name} @ ${target.ip}`);
  return { code, name: target.name, ip: target.ip, expiresAt };
}

async function dashboard(c: Ctx, extra: { issued?: IssuedCode; error?: string } = {}, status = 200): Promise<Response> {
  await c.store.cleanup(c.now);
  const [requests, sessions, recent] = await Promise.all([c.store.pendingRequests(), c.store.activeSessions("learner", c.now), c.store.recentLog(20)]);
  return html(adminPage({ requests, sessions, log: recent, ...extra }), status);
}

async function adminRoute(c: Ctx, path: string): Promise<Response> {
  const adminKey = c.env.ADMIN_KEY ?? "";
  if (adminKey.length < 24) return html(messagePage("Chưa cấu hình", "Trang quản trị chưa bật: cần đặt ADMIN_KEY (ít nhất 24 ký tự) trong cấu hình Cloudflare."), 503);
  const post = c.request.method === "POST";

  if (path === "/quan-tri/dang-nhap" && post) {
    if (await locked(c, "admin")) return html(adminLoginPage(`Sai khoá quá ${LIMITS.maxFailures} lần. Thử lại sau ${LIMITS.lockMinutes} phút.`), 429);
    const form = await readForm(c.request);
    const given = await hmac(c.env.AUTH_SECRET, `admin:${form?.get("key") ?? ""}`);
    if (safeEqual(given, await hmac(c.env.AUTH_SECRET, `admin:${adminKey}`))) {
      const cookie = await startSession(c, "admin", "Quản trị viên", LIMITS.adminSessionHours);
      await log(c, "admin_login_ok");
      return redirect("/quan-tri", [cookie]);
    }
    await c.store.addFailure(c.key, "admin", c.now);
    await log(c, "admin_login_fail");
    return html(adminLoginPage("Khoá quản trị không đúng."), 401);
  }

  const admin = await session(c, "admin");
  if (!admin) return post ? html(messagePage("Cần đăng nhập", "Phiên quản trị đã hết hạn."), 403) : html(adminLoginPage());
  if (!post) return dashboard(c);

  const form = await readForm(c.request);
  if (!form) return html(messagePage("Yêu cầu quá lớn", "Dữ liệu gửi lên quá dài."), 413);
  switch (path) {
    case "/quan-tri/cap-ma": {
      const r = await c.store.getRequest(field(form, "id", 20));
      if (!r || r.status !== "pending") return dashboard(c, { error: "Yêu cầu không còn chờ xử lý." }, 409);
      await c.store.setRequestStatus(r.id, "issued");
      return dashboard(c, { issued: await issue(c, { ip: r.ip, ipKey: r.ipKey, name: r.name, requestId: r.id }) });
    }
    case "/quan-tri/cap-ma-ip": {
      const ip = field(form, "ip", 64);
      const name = field(form, "name", 80);
      const k = ipKey(ip);
      if (!k || !name) return dashboard(c, { error: "IP không hợp lệ hoặc thiếu họ tên." }, 400);
      return dashboard(c, { issued: await issue(c, { ip, ipKey: k, name, requestId: null }) });
    }
    case "/quan-tri/tu-choi": {
      const id = field(form, "id", 20);
      await c.store.setRequestStatus(id, "rejected");
      await log(c, "request_rejected", id);
      return redirect("/quan-tri");
    }
    case "/quan-tri/thu-hoi": {
      const s = await c.store.getSession(field(form, "id", 100));
      if (s && s.kind === "learner") {
        await c.store.deleteSession(s.id);
        await log(c, "session_revoked", `${s.name} @ ${s.ip}`);
      }
      return redirect("/quan-tri");
    }
    case "/quan-tri/thu-hoi-tat-ca": {
      await log(c, "sessions_revoked_all", String(await c.store.deleteSessions("learner")));
      return redirect("/quan-tri");
    }
    case "/quan-tri/dang-xuat": {
      await c.store.deleteSession(admin.id);
      await log(c, "admin_logout");
      return redirect("/quan-tri", [setCookie(COOKIE.admin, "", 0)]);
    }
    default:
      return html(messagePage("Không tìm thấy", "Không có thao tác này."), 404);
  }
}

// ---------------------------------------------------------------- entry

export async function handle(request: Request, env: AuthEnv, store: Store, next: () => Promise<Response>, now = Date.now()): Promise<Response> {
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) {
    return html(messagePage("Chưa cấu hình", "Trang tạm khoá: cần đặt AUTH_SECRET (ít nhất 32 ký tự) trong cấu hình Cloudflare."), 503);
  }
  const ip = clientIp(request);
  const key = ip ? ipKey(ip) : null;
  if (!ip || !key) return html(messagePage("Không xác định được IP", "Không đọc được địa chỉ IP của bạn nên không thể đăng nhập."), 403);

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const c: Ctx = { request, url, env: env as Ctx["env"], store, ip, key, now };
  const post = request.method === "POST";

  // Every form posts to this site: refuse cross-site submissions (CSRF).
  if (post && request.headers.get("Origin") !== url.origin) return html(messagePage("Bị từ chối", "Yêu cầu không đến từ trang này."), 403);

  if (path === "/dang-nhap") {
    if (post) return html(messagePage("Không hỗ trợ", "Dùng các biểu mẫu trên trang đăng nhập."), 405);
    const target = safeNext(url.searchParams.get("tiep"));
    if (await session(c, "learner")) return redirect(target, [], 302);
    const rid = url.searchParams.get("yeu-cau") ?? "";
    return html(loginPage({ ip, next: target, requestId: /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(rid) ? rid : undefined }));
  }
  if (path === "/dang-nhap/yeu-cau" && post) return requestCodeRoute(c);
  if (path === "/dang-nhap/xac-thuc" && post) return verifyRoute(c);
  if (path === "/dang-xuat") return post ? logoutRoute(c) : html(logoutPage());
  if (path === "/quan-tri" || path.startsWith("/quan-tri/")) return adminRoute(c, path);

  // The site itself: learners and administrators with a session for this IP.
  if ((await session(c, "learner")) || (await session(c, "admin"))) return withSiteHeaders(await next());
  if ((request.method === "GET" || request.method === "HEAD") && (request.headers.get("Accept") ?? "").includes("text/html")) {
    return redirect(`/dang-nhap?tiep=${encodeURIComponent(url.pathname + url.search)}`, [], 302);
  }
  return new Response("Cần đăng nhập.", { status: 401, headers: { ...COMMON_HEADERS, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
