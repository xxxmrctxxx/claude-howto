# Đưa Academy lên Cloudflare với đăng nhập OTP theo IP

Academy chạy trên Cloudflare Pages. Mọi trang, kể cả file tĩnh, đi qua lớp đăng nhập trong `functions/_middleware.ts`, phần xử lý nằm ở `auth/`:

1. Người học mở trang, bị chuyển tới `/dang-nhap`, nhập họ tên và gửi yêu cầu. Hệ thống ghi lại IP và cho một **mã yêu cầu** (ví dụ `K7QM-P2XD`).
2. Người học báo mã yêu cầu cho quản trị viên.
3. Quản trị viên vào `/quan-tri` bằng **khoá quản trị**, bấm **Cấp mã** ở yêu cầu đó, rồi gửi mã OTP 6 số cho người học qua kênh riêng (gọi điện, tin nhắn).
4. Người học nhập mã ở `/dang-nhap`. Mã chỉ dùng được **một lần**, trong **10 phút**, và **chỉ từ IP đã xin mã**. Phiên đăng nhập (mặc định 12 giờ) cũng gắn với IP đó; đổi mạng phải xin mã mới.

## Bảo vệ đi kèm

- Mã OTP và token phiên chỉ được lưu dạng băm HMAC-SHA-256 (không lưu mã gốc).
- Nhập sai OTP hoặc khoá quản trị 5 lần thì IP đó bị khoá 15 phút. Mỗi IP gửi tối đa 5 yêu cầu mã mỗi giờ.
- Cookie `__Host-` với `HttpOnly`, `Secure`, `SameSite=Strict`; mọi form kiểm tra header `Origin` (chống CSRF).
- Header bảo mật thật: chặn trang khác nhúng Academy vào iframe (`frame-ancestors`, `X-Frame-Options`), `nosniff`, HSTS, `Permissions-Policy`, cộng Content Security Policy sẵn có trong từng trang.
- Thiếu `AUTH_SECRET` thì toàn bộ site đóng (lỗi 503), không bao giờ mở cửa khi cấu hình thiếu.
- Trang quản trị có nhật ký: ai xin mã, ai được cấp, đăng nhập đúng/sai, thu hồi phiên.

## Việc bạn cần làm một lần

Cần: tài khoản GitHub có quyền admin repo, tài khoản Cloudflare (Pages và D1 có gói miễn phí; hãy xem giới hạn hiện hành trên trang giá của Cloudflare), một máy có Node.js 22.

Tên menu trong dashboard Cloudflare ở dưới có thể khác đôi chút: tài liệu Cloudflare không mở được từ phiên làm việc tạo hướng dẫn này. Các lệnh `wrangler` đã được kiểm tra với wrangler 4.160.0 (phiên bản ghim trong `package.json`).

### 1. Chuyển repo sang riêng tư

GitHub → repo → **Settings** → **General** → **Danger Zone** → **Change repository visibility** → **Private**.

Lưu ý: trang tài liệu (docs) của repo trên GitHub Pages chỉ chạy được với repo riêng tư nếu tài khoản GitHub có gói trả phí. Academy không còn được đăng lên GitHub Pages nữa (workflow `pages.yml` đã bỏ phần Academy), nên không còn bản công khai nào bỏ qua được đăng nhập.

### 2. Tạo API token và lấy Account ID

Cloudflare dashboard → **My Profile** → **API Tokens** → **Create Token** → **Custom token**, cấp hai quyền cho tài khoản của bạn:

- Account → **Cloudflare Pages** → Edit
- Account → **D1** → Edit

Account ID nằm ở trang tổng quan của tài khoản trong dashboard.

### 3. Tạo project Pages, cơ sở dữ liệu và khoá bí mật

Chạy trong thư mục `academy/` (đặt token vào biến môi trường để `wrangler` dùng):

```bash
export CLOUDFLARE_API_TOKEN="<token ở bước 2>"
export CLOUDFLARE_ACCOUNT_ID="<account id>"
npm ci
npx wrangler pages project create claude-howto-academy --production-branch main
npx wrangler d1 create academy-auth
```

Lệnh `d1 create` in ra `database_id` — ghi lại để dùng ở bước 4.

Tạo hai khoá ngẫu nhiên và lưu vào Cloudflare (lệnh sẽ hỏi giá trị, dán vào):

```bash
openssl rand -base64 48   # dùng làm AUTH_SECRET
openssl rand -base64 32   # dùng làm ADMIN_KEY — đây là khoá quản trị, giữ kín
npx wrangler pages secret put AUTH_SECRET --project-name claude-howto-academy
npx wrangler pages secret put ADMIN_KEY --project-name claude-howto-academy
```

### 4. Khai báo cho GitHub Actions

GitHub → repo → **Settings** → **Secrets and variables** → **Actions**:

| Loại | Tên | Giá trị |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | Token ở bước 2 |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Account ID |
| Variable | `CLOUDFLARE_D1_DATABASE_ID` | `database_id` ở bước 3 |

Workflow `.github/workflows/academy-cloudflare.yml` chỉ chạy khi đã có biến `CLOUDFLARE_D1_DATABASE_ID`. Mỗi lần `academy/` thay đổi trên `main`, workflow chạy test, build, áp dụng migration cơ sở dữ liệu và deploy. Có thể chạy tay ở tab **Actions** → **Deploy Academy to Cloudflare Pages** → **Run workflow**.

Sau lần deploy đầu, Academy ở `https://claude-howto-academy.pages.dev` (Cloudflare hiện đúng địa chỉ ở trang project).

## Vận hành hằng ngày

- **Cấp mã**: mở `/quan-tri`, nhập `ADMIN_KEY`, bấm **Cấp mã** ở yêu cầu tương ứng. Mã chỉ hiện một lần. Có thể cấp thẳng cho một IP ở mục **Cấp mã trực tiếp cho một IP** (người học thấy IP của mình ở trang đăng nhập).
- **Thu hồi**: mục **Phiên đang hoạt động** → **Thu hồi** từng người hoặc **Thu hồi tất cả phiên người học**.
- **Đổi khoá quản trị**: chạy lại `npx wrangler pages secret put ADMIN_KEY ...` rồi deploy lại.
- **Đăng xuất mọi người và huỷ mọi mã**: đổi `AUTH_SECRET` rồi deploy lại.
- **Đổi thời lượng phiên**: sửa `SESSION_HOURS` trong `wrangler.toml` (1–720 giờ).

## Giới hạn cần biết

- IP thay đổi thì phải xin mã mới: mạng di động (4G/5G) và một số mạng gia đình đổi IP thường xuyên. Với IPv6, mã và phiên gắn với cả mạng `/64` thay vì từng địa chỉ, vì thiết bị tự đổi phần cuối địa chỉ vài giờ một lần.
- Nhiều người sau cùng một IP công cộng (mạng công ty, NAT) dùng chung IP: mã vẫn cần đúng, nhưng IP không phân biệt được họ với nhau.
- Mã OTP gửi bằng tay nên bảo mật phụ thuộc kênh bạn dùng để gửi; tránh dán mã vào nhóm chat chung.
- Tiến độ học vẫn lưu trong trình duyệt của người học (localStorage), không lưu trên máy chủ.

## Chạy thử trên máy

```bash
cd academy
printf 'AUTH_SECRET=%s\nADMIN_KEY=%s\n' "$(openssl rand -base64 48)" "$(openssl rand -base64 32)" > .dev.vars
npm run build
npx wrangler d1 migrations apply academy-auth --local
npx wrangler pages dev
```

Mở `http://127.0.0.1:8788`. File `.dev.vars` và thư mục `.wrangler/` đã nằm trong `.gitignore`.
