import { describe, expect, it } from "vitest";
import { randomOtp, requestCode } from "../../auth/crypto";
import { esc } from "../../auth/html";
import { COOKIE, handle, LIMITS, safeNext, type AuthEnv } from "../../auth/handler";
import { ipKey } from "../../auth/ip";
import { MemoryStore } from "../../auth/store";

const ORIGIN = "https://academy.example";
const ENV: AuthEnv = { AUTH_SECRET: "s".repeat(40), ADMIN_KEY: "k".repeat(30) };
const LEARNER_IP = "203.0.113.7";
const OTHER_IP = "198.51.100.20";
const ADMIN_IP = "192.0.2.1";
const T0 = Date.UTC(2026, 10, 11, 2, 0, 0);

interface Opts { method?: string; ip?: string; form?: Record<string, string>; cookie?: string; origin?: string | null; accept?: string }

function request(path: string, o: Opts = {}): Request {
  const headers = new Headers({ "CF-Connecting-IP": o.ip ?? LEARNER_IP, Accept: o.accept ?? "text/html" });
  if (o.cookie) headers.set("Cookie", o.cookie);
  const method = o.method ?? (o.form ? "POST" : "GET");
  if (method === "POST") {
    if (o.origin !== null) headers.set("Origin", o.origin ?? ORIGIN);
    headers.set("Content-Type", "application/x-www-form-urlencoded");
  }
  return new Request(ORIGIN + path, { method, headers, body: o.form ? new URLSearchParams(o.form).toString() : undefined });
}

function harness(env: AuthEnv = ENV) {
  const store = new MemoryStore();
  let served = 0;
  const next = async () => {
    served++;
    return new Response("<html>Academy</html>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
  };
  const send = (path: string, o: Opts = {}, now = T0) => handle(request(path, o), env, store, next, now);
  return { store, send, served: () => served };
}

/** "name=value" for the Cookie header, from a response's Set-Cookie. */
function cookieOf(res: Response, name: string): string {
  const raw = res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
  if (!raw) throw new Error(`no ${name} cookie`);
  return raw.split(";")[0];
}

async function adminCookie(h: ReturnType<typeof harness>, now = T0): Promise<string> {
  const res = await h.send("/quan-tri/dang-nhap", { ip: ADMIN_IP, form: { key: ENV.ADMIN_KEY! } }, now);
  expect(res.status).toBe(303);
  return cookieOf(res, COOKIE.admin);
}

/** Learner asks for a code; admin issues it. Returns the 6-digit code. */
async function codeFor(h: ReturnType<typeof harness>, now = T0, ip = LEARNER_IP, name = "Nguyễn An"): Promise<string> {
  const asked = await h.send("/dang-nhap/yeu-cau", { ip, form: { name, note: "QA xưởng 2", tiep: "/hoc/" } }, now);
  expect(asked.status).toBe(303);
  const id = new URL(asked.headers.get("Location")!, ORIGIN).searchParams.get("yeu-cau")!;
  const issued = await h.send("/quan-tri/cap-ma", { ip: ADMIN_IP, cookie: await adminCookie(h, now), form: { id } }, now);
  expect(issued.status).toBe(200);
  return (await issued.text()).match(/data-testid="issued-otp">(\d{6})</)![1];
}

describe("IP binding keys", () => {
  it("uses the exact IPv4 address and the IPv6 /64 network", () => {
    expect(ipKey("203.0.113.7")).toBe("203.0.113.7");
    expect(ipKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
    expect(ipKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(ipKey("2001:0db8:0001:0002:bbbb:cccc:dddd:eeee")).toBe("2001:db8:1:2::/64");
    for (const bad of ["999.1.1.1", "1.2.3", "abc", "", "1::2::3", "2001:db8:zz::1"]) expect(ipKey(bad), bad).toBeNull();
  });
});

describe("codes", () => {
  it("makes 6-digit OTPs and readable request codes", () => {
    for (let i = 0; i < 200; i++) {
      expect(randomOtp()).toMatch(/^\d{6}$/);
      expect(requestCode()).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    }
  });
});

describe("login gate", () => {
  it("fails closed without AUTH_SECRET", async () => {
    const h = harness({ ADMIN_KEY: ENV.ADMIN_KEY });
    const res = await h.send("/");
    expect(res.status).toBe(503);
    expect(h.served()).toBe(0);
  });

  it("sends visitors without a session to the login page and never serves the site", async () => {
    const h = harness();
    const page = await h.send("/hoc/prompt-engineering/");
    expect(page.status).toBe(302);
    expect(page.headers.get("Location")).toBe("/dang-nhap?tiep=%2Fhoc%2Fprompt-engineering%2F");
    const asset = await h.send("/_next/static/chunks/app.js", { accept: "*/*" });
    expect(asset.status).toBe(401);
    const login = await h.send("/dang-nhap");
    expect(await login.text()).toContain(LEARNER_IP);
    expect(login.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    // "no-referrer" would make browsers send Origin: null on the page's own forms.
    expect(login.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(h.served()).toBe(0);
  });

  it("admin-issued code works once, only from the IP that asked, and the session stays bound to it", async () => {
    const h = harness();
    const code = await codeFor(h);
    expect(h.store.otps[0].codeHash).not.toContain(code);

    const elsewhere = await h.send("/dang-nhap/xac-thuc", { ip: OTHER_IP, form: { otp: code } });
    expect(elsewhere.status).toBe(401);

    const ok = await h.send("/dang-nhap/xac-thuc", { form: { otp: code, tiep: "/hoc/" } });
    expect(ok.status).toBe(303);
    expect(ok.headers.get("Location")).toBe("/hoc/");
    const raw = ok.headers.getSetCookie()[0];
    expect(raw).toMatch(/^__Host-cha_session=.+; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Strict$/);
    const cookie = cookieOf(ok, COOKIE.learner);

    const site = await h.send("/hoc/", { cookie });
    expect(site.status).toBe(200);
    expect(site.headers.get("Content-Security-Policy")).toBe("frame-ancestors 'self'; object-src 'none'; base-uri 'self'");
    expect(site.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(h.served()).toBe(1);

    expect((await h.send("/dang-nhap/xac-thuc", { form: { otp: code } })).status).toBe(401);
    expect((await h.send("/hoc/", { cookie, ip: OTHER_IP })).status).toBe(302);
    expect(h.served()).toBe(1);
  });

  it("rejects a code after 10 minutes", async () => {
    const h = harness();
    const code = await codeFor(h);
    const late = await h.send("/dang-nhap/xac-thuc", { form: { otp: code } }, T0 + (LIMITS.otpMinutes * 60 + 1) * 1000);
    expect(late.status).toBe(401);
  });

  it(`locks an IP for ${LIMITS.lockMinutes} minutes after ${LIMITS.maxFailures} wrong codes`, async () => {
    const h = harness();
    const code = await codeFor(h);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < LIMITS.maxFailures; i++) expect((await h.send("/dang-nhap/xac-thuc", { form: { otp: wrong } })).status).toBe(401);
    expect((await h.send("/dang-nhap/xac-thuc", { form: { otp: code } })).status).toBe(429);
    expect((await h.send("/dang-nhap/xac-thuc", { form: { otp: code } }, T0 + (LIMITS.lockMinutes * 60 + 1) * 1000)).status).toBe(401);
  });

  it("limits how many codes one IP can ask for per hour", async () => {
    const h = harness();
    for (let i = 0; i < LIMITS.maxRequestsPerHour; i++) expect((await h.send("/dang-nhap/yeu-cau", { form: { name: `A${i}` } })).status).toBe(303);
    expect((await h.send("/dang-nhap/yeu-cau", { form: { name: "A" } })).status).toBe(429);
  });

  it("refuses form posts from other sites (CSRF)", async () => {
    const h = harness();
    expect((await h.send("/dang-nhap/yeu-cau", { form: { name: "A" }, origin: "https://evil.example" })).status).toBe(403);
    expect((await h.send("/dang-nhap/yeu-cau", { form: { name: "A" }, origin: null })).status).toBe(403);
    expect(h.store.requests).toHaveLength(0);
  });

  it("logs out and lets the administrator revoke sessions", async () => {
    const h = harness();
    const cookie = cookieOf(await h.send("/dang-nhap/xac-thuc", { form: { otp: await codeFor(h) } }), COOKIE.learner);
    expect((await h.send("/", { cookie })).status).toBe(200);
    await h.send("/quan-tri/thu-hoi-tat-ca", { ip: ADMIN_IP, cookie: await adminCookie(h), form: {} });
    expect((await h.send("/", { cookie })).status).toBe(302);

    const second = cookieOf(await h.send("/dang-nhap/xac-thuc", { form: { otp: await codeFor(h, T0 + 60_000) } }, T0 + 60_000), COOKIE.learner);
    const out = await h.send("/dang-xuat", { cookie: second, form: {} }, T0 + 60_000);
    expect(out.headers.getSetCookie()[0]).toContain("Max-Age=0");
    expect((await h.send("/", { cookie: second }, T0 + 60_000)).status).toBe(302);
  });
});

describe("administration", () => {
  it("is disabled without a long ADMIN_KEY", async () => {
    const h = harness({ AUTH_SECRET: ENV.AUTH_SECRET, ADMIN_KEY: "short" });
    expect((await h.send("/quan-tri")).status).toBe(503);
  });

  it("locks the admin login after repeated wrong keys", async () => {
    const h = harness();
    for (let i = 0; i < LIMITS.maxFailures; i++) expect((await h.send("/quan-tri/dang-nhap", { ip: ADMIN_IP, form: { key: "sai" } })).status).toBe(401);
    expect((await h.send("/quan-tri/dang-nhap", { ip: ADMIN_IP, form: { key: ENV.ADMIN_KEY! } })).status).toBe(429);
  });

  it("needs an admin session for every action, bound to the admin's IP", async () => {
    const h = harness();
    expect((await h.send("/quan-tri/cap-ma-ip", { ip: ADMIN_IP, form: { ip: LEARNER_IP, name: "A" } })).status).toBe(403);
    const cookie = await adminCookie(h);
    expect((await h.send("/quan-tri", { ip: OTHER_IP, cookie })).status).toBe(200);
    expect(await (await h.send("/quan-tri", { ip: OTHER_IP, cookie })).text()).toContain("Khoá quản trị");
    const direct = await h.send("/quan-tri/cap-ma-ip", { ip: ADMIN_IP, cookie, form: { ip: LEARNER_IP, name: "Trần Bình" } });
    const code = (await direct.text()).match(/data-testid="issued-otp">(\d{6})</)![1];
    expect((await h.send("/dang-nhap/xac-thuc", { form: { otp: code } })).status).toBe(303);
  });

  it("escapes learner-supplied text on the admin page", async () => {
    const h = harness();
    await h.send("/dang-nhap/yeu-cau", { form: { name: `<img src=x onerror=alert(1)>`, note: `"><script>alert(2)</script>` } });
    const page = await (await h.send("/quan-tri", { ip: ADMIN_IP, cookie: await adminCookie(h) })).text();
    expect(page).not.toContain("<img src=x");
    expect(page).not.toContain("<script>alert");
    expect(page).toContain(esc("<img src=x onerror=alert(1)>"));
  });

  it("only redirects to paths on this site after login", () => {
    expect(safeNext("/hoc/")).toBe("/hoc/");
    for (const bad of ["//evil.example", "https://evil.example", "/\\evil", "/dang-nhap", null, ""]) expect(safeNext(bad)).toBe("/");
  });
});
