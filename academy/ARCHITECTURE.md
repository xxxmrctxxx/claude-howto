# Kiến trúc — Claude HowTo Academy

Tài liệu này mô tả cách website được tổ chức để có thể thêm bài học, câu hỏi và bài thực hành **chỉ bằng dữ liệu**, không phải sửa giao diện.

## Công nghệ đã chọn

| Thành phần | Lựa chọn | Lý do |
| --- | --- | --- |
| Framework | Next.js 16 (App Router) + TypeScript, `output: "export"` | Xuất ra site tĩnh, chạy trên mọi static host (GitHub Pages, Netlify, S3); không cần máy chủ Node.js |
| Giao diện | Tailwind CSS v4 + component kiểu shadcn/ui (Radix UI + cva) | shadcn/ui là mã nguồn copy-paste; registry bị chặn trong môi trường build nên các component được viết tay theo đúng mẫu shadcn |
| Icon | lucide-react | Bộ icon nhất quán, nhẹ |
| Animation | motion (Framer Motion) | Chỉ dùng cho thông báo XP/huy hiệu; tôn trọng `prefers-reduced-motion` |
| Kéo thả | @dnd-kit | Hỗ trợ chuột, cảm ứng và bàn phím; mọi thao tác kéo thả đều có nút thay thế |
| Code editor | Monaco (tự host trong `public/monaco`) | Không phụ thuộc CDN; có ô soạn thảo dự phòng nếu Monaco không tải được |
| Sơ đồ | Mermaid (render phía trình duyệt, nạp động) | Sơ đồ nguyên lý trong bài học, đổi màu theo dark mode |
| Lưu tiến độ | localStorage (có kiểm tra schema, sao lưu khi hỏng, xuất/nhập JSON) | Không cần đăng nhập, không gửi dữ liệu ra ngoài |
| Kiểm thử | Vitest (logic) + Playwright + axe-core (E2E, accessibility) | Kiểm thử engine độc lập với giao diện |

Chưa dùng: **MDX** (nội dung là dữ liệu có kiểu TypeScript để kiểm tra cấu trúc 12 phần, đánh chỉ mục tìm kiếm và tính fingerprint câu hỏi), **KaTeX** (chưa có bài cần công thức), **SQLite + Prisma** (chưa cần máy chủ — xem phần "Mở rộng").

## Sơ đồ các lớp

```mermaid
flowchart LR
  subgraph Content["Nội dung (src/content)"]
    C1["course.ts: 12 chương"]
    C2["lessons/*.ts"]
    C3["questions/*.ts"]
    C4["labs/*.ts"]
  end
  subgraph Engine["Logic (src/lib/engine)"]
    E1["question: fingerprint, validate, adaptive, evaluate"]
    E2["terminal: shell + git mô phỏng"]
    E3["prompt: rule-based evaluator"]
    E4["code: Web Worker test runner"]
    E5["tokens: ước tính token"]
  end
  subgraph Store["Lưu trữ (src/lib/progress)"]
    S1["schema + actions thuần"]
    S2["store: localStorage"]
  end
  subgraph UI["Giao diện (src/components, src/app)"]
    U1["Trang học 3 cột"]
    U2["Quiz runner"]
    U3["5 Practice Labs"]
    U4["Trang chủ, tiến độ"]
  end
  Content --> Engine
  Content --> UI
  Engine --> UI
  UI --> Store
  Store --> UI
```

## Cấu trúc thư mục

```text
academy/
├── src/
│   ├── app/                    # Các route (đều được prerender tĩnh)
│   │   ├── page.tsx            # Trang chủ
│   │   ├── hoc/                # Lộ trình + trang bài học /hoc/[chapter]/[lesson]
│   │   ├── thuc-hanh/          # 5 Practice Labs
│   │   ├── kiem-tra-dau-vao/   # Bài đánh giá năng lực
│   │   ├── tien-do/            # Bảng tiến độ, huy hiệu, ghi chú, lịch sử
│   │   └── tim-kiem/           # Tìm kiếm toàn bộ bài học
│   ├── content/                # NỘI DUNG — chỉ dữ liệu
│   │   ├── course.ts           # 12 chương và đề cương bài học
│   │   ├── catalog.ts          # Đề cương nhẹ cho client (id, tiêu đề, link) — không chứa nội dung
│   │   ├── lesson-registry.ts  # Đăng ký nội dung bài học (không có câu hỏi)
│   │   ├── registry.ts         # Đăng ký ngân hàng câu hỏi + hàm tra cứu (dùng ở server và test)
│   │   ├── lessons/            # Mỗi bài một file (12 phần bắt buộc)
│   │   ├── questions/          # Mỗi bài một ngân hàng câu hỏi
│   │   ├── labs/               # Dữ liệu cho 5 lab
│   │   ├── widgets/            # Dữ liệu cho mô phỏng trong bài
│   │   └── placement.ts        # Bài đánh giá đầu vào
│   ├── lib/
│   │   ├── types/content.ts    # Schema của toàn bộ nội dung
│   │   ├── engine/             # LOGIC ĐÁNH GIÁ — thuần, có unit test
│   │   ├── progress/           # LƯU TRỮ — schema, actions thuần, store
│   │   └── search/             # Chỉ mục và truy vấn tìm kiếm
│   └── components/             # UI COMPONENTS
├── tests/unit/                 # Vitest
├── e2e/                        # Playwright + axe
└── scripts/                    # copy-monaco, serve-static
```

## Mô hình dữ liệu

Schema nằm trong `src/lib/types/content.ts` (nội dung) và `src/lib/progress/schema.ts` (tiến độ).

| Thực thể | Nơi định nghĩa | Ghi chú |
| --- | --- | --- |
| Course, Chapter | `Course`, `Chapter` | Đề cương; bài có `lessonId` là đã phát hành |
| Lesson | `Lesson` | `blocks` gồm đủ 12 loại phần |
| LearningObjective | `Lesson.objectives` | Câu hỏi tham chiếu qua `learningObjective` |
| Question | `Question` (12 dạng) | Có `questionId`, `conceptId`, `difficulty`, `thinkingSkill`, đáp án hoặc rubric |
| QuestionAttempt | `AttemptRecord` | Lưu fingerprint và khoá ngữ nghĩa để chống trùng giữa các phiên |
| PracticeLab | `LabMeta` + dữ liệu từng lab | Ghi rõ phần nào là mô phỏng |
| Project | `PROJECT`, `PROJECT_STEPS` | Lab 4 |
| UserProgress | `ProgressState` | Có `version`, kiểm tra khi đọc |
| Achievement | `BADGES` + `ProgressState.badges` | Điều kiện là hàm thuần |
| Bookmark | `ProgressState.bookmarks` | Danh sách `lessonId` |

## Các quyết định quan trọng

- **Engine thuần, UI mỏng.** Mọi phép chấm điểm, chọn câu hỏi, mô phỏng terminal và tính XP là hàm thuần (đầu vào → đầu ra), nên kiểm thử được bằng Vitest mà không cần trình duyệt.
- **Không giả vờ có AI.** Chưa kết nối AI API: chấm bài tự luận bằng rubric quy tắc và luôn ghi rõ giới hạn; panel “Gợi ý” cung cấp prompt để người học tự hỏi Claude.
- **Mô phỏng được gắn nhãn.** Terminal ghi “MÔ PHỎNG”, số token ghi “ước tính”. Code trong Debug Challenge chạy thật trong Web Worker có giới hạn 3 giây.
- **Tiến độ an toàn.** Dữ liệu hỏng được sao lưu sang khoá `cha:progress:v1:backup:<thời gian>` thay vì bị xoá; người học có thể xuất/nhập file JSON.
- **Nội dung không đi vào bundle chung.** Component phía client chỉ import `content/catalog.ts` (dựng từ đề cương). Trang bài học truyền ngân hàng câu hỏi của đúng bài đó qua `LessonDataProvider`; trang tiến độ nhận bản tóm tắt từ server; chỉ mục tìm kiếm chỉ tải khi người dùng gõ từ khoá. Test `content.test.ts` chặn mọi file `"use client"` import `registry`, `lesson-registry` hoặc `lib/search`. Nhờ vậy JS trang chủ không tăng theo số bài (đo 03/11/2026: 691 KB với 31 bài, trước đó 1.291 KB với 23 bài).
- **XP chỉ tính một lần** cho mỗi câu hỏi, bài học, lab (khoá idempotent) — không khuyến khích làm lại câu cũ để lấy điểm.
- **Content Security Policy cho trang tĩnh.** Bản build tĩnh không tự gửi được header, nên `scripts/add-csp.mjs` (chạy sau `next build`) gắn `<meta http-equiv="Content-Security-Policy">` ngay sau `<meta charset>` của mọi trang: `script-src 'self'` cộng mã băm SHA-256 của từng script nội tuyến (dữ liệu khởi động Next.js, script chọn giao diện) — không có `'unsafe-inline'` hay `'unsafe-eval'`, nên script bị chèn vào trang sẽ không chạy; `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, chỉ tải tài nguyên từ chính trang (Monaco tự host, không CDN). Trang thiếu `<meta charset>` làm build thất bại. Thêm `referrer: same-origin` để liên kết ra tài liệu ngoài không lộ trang đang học. `e2e/security.spec.ts` kiểm tra chính sách trên các trang, không có vi phạm CSP ở bài học, sơ đồ, quiz và lab, và script chèn vào bị chặn.
- **Đăng nhập OTP do quản trị viên cấp, gắn IP (Cloudflare Pages).** `functions/_middleware.ts` chạy trước mọi yêu cầu, kể cả file tĩnh, và gọi `auth/handler.ts`. Người học xin mã ở `/dang-nhap` (ghi IP); quản trị viên vào `/quan-tri` bằng `ADMIN_KEY` và cấp OTP 6 số gắn với IP của yêu cầu (10 phút, một lần); phiên cookie `__Host-` cũng gắn IP (IPv4 chính xác, IPv6 theo mạng /64). Mã và token chỉ lưu dạng HMAC trong D1 (`migrations/0001_auth.sql`); sai 5 lần khoá IP 15 phút; form kiểm tra `Origin`; thiếu `AUTH_SECRET` thì site đóng (503). Ở đây có header thật: `frame-ancestors 'self'`, `X-Frame-Options`, HSTS, `nosniff`, `Permissions-Policy`. Trang đăng nhập/quản trị là HTML thuần không JavaScript, mọi dữ liệu người dùng được escape. Logic tách khỏi D1 qua interface `Store` nên `tests/unit/auth.test.ts` chạy toàn bộ luồng bằng `MemoryStore`. Thiết lập: `CLOUDFLARE_SETUP.md`.
- **Code của người học chạy tách biệt.** Debug Challenge chạy code trong worker `public/sandbox/code-runner.js` (file cùng nguồn gốc, không phải blob, nên có chính sách riêng và được dùng `new Function`, trong khi trang chính cấm eval; không truy cập DOM; tối đa 3 giây). Bản xem trước của Project Builder là iframe `sandbox="allow-scripts allow-forms"` (nguồn gốc mờ — không đọc được localStorage hay DOM của Academy) tải `public/sandbox/preview.html`, nhận HTML qua `postMessage`; trang này từ chối hiển thị nếu không nằm trong iframe sandbox, để không trang nào khác dùng nó chạy code dưới tên miền của Academy. Hai thư mục `sandbox/` và `monaco/` không gắn CSP của trang.

## Mở rộng sau này

- Lưu phía máy chủ: thêm một adapter cho `store.ts` (ví dụ API + SQLite/Prisma) mà không đổi `actions.ts`.
- Chấm bằng AI: thêm evaluator mới bên cạnh `rubric.ts`, giữ rubric quy tắc làm phương án dự phòng.
- Triển khai dưới đường dẫn con (GitHub Pages): đặt `basePath` trong `next.config.ts` và biến `NEXT_PUBLIC_BASE_PATH` (Monaco đã đọc biến này).
