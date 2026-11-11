// Server-rendered pages of the auth layer: plain HTML forms, no JavaScript,
// inline CSS only (they are shown before login, so they cannot load the
// site's own assets). Every value that comes from a user is escaped.

import type { AccessRequest, AuditEvent, SessionRecord } from "./store";

export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const time = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
export const fmt = (ms: number) => time.format(new Date(ms));

const STYLE = `
:root{color-scheme:light dark;--bg:#fbf7f1;--card:#fff;--fg:#1c1a18;--muted:#6b6560;--line:#e7dfd4;--accent:#c2410c;--ok:#15803d;--bad:#b91c1c}
@media (prefers-color-scheme:dark){:root{--bg:#1c1a18;--card:#262320;--fg:#f4efe8;--muted:#b3aca4;--line:#3a3530;--accent:#fb923c;--ok:#4ade80;--bad:#f87171}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:860px;margin:0 auto;padding:32px 16px}h1{font-size:1.6rem;margin:0 0 4px}h2{font-size:1.15rem;margin:0 0 12px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px;margin:16px 0}
.muted{color:var(--muted)}label{display:block;font-weight:600;margin:12px 0 4px}
input{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);font:inherit}
button{margin-top:14px;padding:10px 18px;border:0;border-radius:10px;background:var(--accent);color:#fff;font:inherit;font-weight:600;cursor:pointer}
button.secondary{background:transparent;color:var(--fg);border:1px solid var(--line);margin-top:0;padding:6px 12px}
code,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.big{font-size:2.2rem;letter-spacing:.3em;font-weight:700}
.notice{border-left:4px solid var(--ok)}.error{border-left:4px solid var(--bad)}
table{width:100%;border-collapse:collapse;font-size:.92rem}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
form.inline{display:inline}.row{display:flex;gap:8px;flex-wrap:wrap}
`;

export function layout(title: string, body: string): string {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · Claude HowTo Academy</title><style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

function box(kind: "notice" | "error", html: string) {
  return `<div class="card ${kind}" role="${kind === "error" ? "alert" : "status"}">${html}</div>`;
}

export function loginPage(o: { ip: string; next: string; requestId?: string; error?: string; info?: string }): string {
  const hidden = `<input type="hidden" name="tiep" value="${esc(o.next)}">`;
  return layout(
    "Đăng nhập",
    `<h1>Đăng nhập Claude HowTo Academy</h1>
<p class="muted">Trang chỉ dành cho người được cấp quyền. Mã đăng nhập do quản trị viên cấp và chỉ dùng được từ địa chỉ IP đã xin mã.</p>
<p>IP của bạn: <code data-testid="ip">${esc(o.ip)}</code></p>
${o.error ? box("error", esc(o.error)) : ""}${o.info ? box("notice", esc(o.info)) : ""}
${o.requestId ? box("notice", `Đã gửi yêu cầu. Mã yêu cầu của bạn: <strong class="mono" data-testid="request-id">${esc(o.requestId)}</strong>.<br>Báo mã này cho quản trị viên; họ sẽ gửi bạn mã OTP 6 số (hiệu lực 10 phút, chỉ dùng được từ IP này).`) : ""}
<section class="card"><h2>1. Xin mã đăng nhập</h2>
<form method="post" action="/dang-nhap/yeu-cau">${hidden}
<label for="name">Họ tên</label><input id="name" name="name" required maxlength="80" autocomplete="name">
<label for="note">Bộ phận / lý do (không bắt buộc)</label><input id="note" name="note" maxlength="200">
<button type="submit">Gửi yêu cầu</button></form></section>
<section class="card"><h2>2. Nhập mã OTP</h2>
<form method="post" action="/dang-nhap/xac-thuc">${hidden}
<label for="otp">Mã OTP 6 số</label><input id="otp" name="otp" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code">
<button type="submit">Đăng nhập</button></form></section>`,
  );
}

export function messagePage(title: string, text: string): string {
  return layout(title, `<h1>${esc(title)}</h1>${box("error", esc(text))}`);
}

export function logoutPage(): string {
  return layout(
    "Đăng xuất",
    `<h1>Đăng xuất</h1><div class="card"><p>Kết thúc phiên trên thiết bị này?</p><form method="post" action="/dang-xuat"><button type="submit">Đăng xuất</button></form></div>`,
  );
}

export function adminLoginPage(error?: string): string {
  return layout(
    "Quản trị",
    `<h1>Quản trị đăng nhập</h1>${error ? box("error", esc(error)) : ""}
<section class="card"><form method="post" action="/quan-tri/dang-nhap">
<label for="key">Khoá quản trị</label><input id="key" name="key" type="password" required autocomplete="current-password">
<button type="submit">Vào trang quản trị</button></form></section>`,
  );
}

export interface IssuedCode {
  code: string;
  name: string;
  ip: string;
  expiresAt: number;
}

export function adminPage(o: { requests: AccessRequest[]; sessions: SessionRecord[]; log: AuditEvent[]; issued?: IssuedCode; error?: string }): string {
  const issued = o.issued
    ? box(
        "notice",
        `<p>Mã OTP cho <strong>${esc(o.issued.name)}</strong> (IP <code>${esc(o.issued.ip)}</code>):</p><p class="big mono" data-testid="issued-otp">${esc(o.issued.code)}</p><p class="muted">Hết hạn lúc ${fmt(o.issued.expiresAt)}, dùng một lần, chỉ từ IP trên. Mã chỉ hiện ở đây một lần — gửi cho người học qua kênh riêng (điện thoại, tin nhắn), không dán vào nhóm chung.</p>`,
      )
    : "";
  const requests = o.requests.length
    ? `<table><thead><tr><th>Mã yêu cầu</th><th>Họ tên</th><th>Ghi chú</th><th>IP</th><th>Lúc</th><th></th></tr></thead><tbody>${o.requests
        .map(
          (r) => `<tr><td class="mono">${esc(r.id)}</td><td>${esc(r.name)}</td><td>${esc(r.note)}</td><td class="mono">${esc(r.ip)}</td><td>${fmt(r.createdAt)}</td><td><div class="row">
<form class="inline" method="post" action="/quan-tri/cap-ma"><input type="hidden" name="id" value="${esc(r.id)}"><button class="secondary" type="submit">Cấp mã</button></form>
<form class="inline" method="post" action="/quan-tri/tu-choi"><input type="hidden" name="id" value="${esc(r.id)}"><button class="secondary" type="submit">Từ chối</button></form></div></td></tr>`,
        )
        .join("")}</tbody></table>`
    : `<p class="muted">Không có yêu cầu nào đang chờ.</p>`;
  const sessions = o.sessions.length
    ? `<table><thead><tr><th>Họ tên</th><th>IP</th><th>Đăng nhập</th><th>Hết hạn</th><th></th></tr></thead><tbody>${o.sessions
        .map(
          (s) => `<tr><td>${esc(s.name)}</td><td class="mono">${esc(s.ip)}</td><td>${fmt(s.createdAt)}</td><td>${fmt(s.expiresAt)}</td><td><form class="inline" method="post" action="/quan-tri/thu-hoi"><input type="hidden" name="id" value="${esc(s.id)}"><button class="secondary" type="submit">Thu hồi</button></form></td></tr>`,
        )
        .join("")}</tbody></table><form method="post" action="/quan-tri/thu-hoi-tat-ca"><button class="secondary" type="submit">Thu hồi tất cả phiên người học</button></form>`
    : `<p class="muted">Chưa có ai đăng nhập.</p>`;
  const log = o.log.map((e) => `<tr><td>${fmt(e.at)}</td><td>${esc(e.event)}</td><td class="mono">${esc(e.ip)}</td><td>${esc(e.detail)}</td></tr>`).join("");
  return layout(
    "Quản trị",
    `<div class="row" style="justify-content:space-between;align-items:center"><h1>Quản trị đăng nhập</h1><form method="post" action="/quan-tri/dang-xuat"><button class="secondary" type="submit">Thoát quản trị</button></form></div>
${o.error ? box("error", esc(o.error)) : ""}${issued}
<section class="card"><h2>Yêu cầu đang chờ</h2>${requests}</section>
<section class="card"><h2>Cấp mã trực tiếp cho một IP</h2><form method="post" action="/quan-tri/cap-ma-ip">
<label for="ip">IP của người học (họ thấy ở trang đăng nhập)</label><input id="ip" name="ip" required maxlength="64">
<label for="name">Họ tên</label><input id="name" name="name" required maxlength="80">
<button type="submit">Cấp mã</button></form></section>
<section class="card"><h2>Phiên đang hoạt động</h2>${sessions}</section>
<section class="card"><h2>Nhật ký gần đây</h2><table><tbody>${log || `<tr><td class="muted">Chưa có.</td></tr>`}</tbody></table></section>`,
  );
}
