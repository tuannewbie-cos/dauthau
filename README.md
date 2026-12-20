# BidGuard AI — Full-Stack Enterprise Bid Decision, National Radar & Audit Platform

Nền tảng **Radar Quét Gói thầu Quốc gia, Quyết định Go/No-Go, Mô phỏng Dòng tiền S-Curve P&L, Kiểm toán 3 chiều (E-HSMT ↔ BOQ ↔ Kho Năng lực) & Soạn nháp Hồ sơ Đấu thầu** chạy Full-Stack (FastAPI + Python Rule Engine + React/TypeScript/Vite), sẵn sàng triển khai lên **Railway (Backend)** và **Vercel (Frontend)**.

- **Radar Gói thầu Quốc gia (`muasamcong.mof.gov.vn`):** Tự động đồng bộ danh sách gói thầu công khai định kỳ (background poller), hỗ trợ tra cứu trực tiếp theo mã `E-TBMT` (`IB...`), chấm điểm hợp lý **0–100 hoàn toàn bằng Python (0 LLM cost)** kèm Cờ Đỏ / Cờ Vàng vi mô và mở Kiểm toán sâu chỉ với 1 lần nhấn.
- **Kiến trúc Lai Neuro-Symbolic:** LLM trích xuất cấu trúc kèm tọa độ `[TRANG X]` & trích dẫn nguyên văn; mọi phép toán tài chính (S-Curve P&L, Stress Test 3 kịch bản, Giá sàn hòa vốn, Chống Overtrading, Xung đột nhân sự & hạn chứng chỉ) chạy bằng **Code Python thuần (0% LLM Math)**.
- **OpenAI-Compatible Gateway & Bảo vệ PIN:** Hỗ trợ **OpenAI**, **VNPT AI Gateway**, Gemini, OpenRouter, Groq... Giữ `LLM_API_KEY` an toàn ở phía máy chủ Railway và tùy chọn bảo vệ bằng mã `APP_ACCESS_PIN`.

---

## Cấu trúc Thư mục

```text
.
├── backend/
│   ├── Dockerfile           # Đóng gói FastAPI cho Railway (Python 3.11-slim)
│   ├── .env                 # Biến môi trường cục bộ (KHÔNG commit, đã nằm trong .gitignore)
│   ├── .env.example
│   ├── requirements.txt
│   ├── main.py              # FastAPI server + Lifespan Radar Poller + PIN Guard + CORS
│   ├── radar_service.py     # MuasamcongAdapter + Pure Python 0-100 Scoring + 1-Click Deep Fetch
│   ├── finance_engine.py    # S-Curve P&L, 3-Scenario Stress Test, Break-Even Floor
│   ├── rule_engine.py       # Python Rule Engine thuần (0% LLM math)
│   ├── llm_pipeline.py      # Stage 1 (Fast Model) -> Stage 2 (Python) -> Stage 3 (Pro Model)
│   ├── vault_excel.py       # Tự động nhận diện & nhập Excel Hồ sơ Năng lực + Lương nhân sự
│   ├── parsers.py           # PyMuPDF (.pdf), python-docx (.docx), openpyxl (.xlsx)
│   ├── storage.py           # Lưu JSON (hỗ trợ DATA_DIR cho Railway Volume) & PII Masking
│   └── data/                # vault.json, radar_cache.json, runs/, uploads/
├── src/
│   ├── config/api.ts        # Dynamic API_BASE_URL (VITE_API_BASE_URL)
│   ├── views/RadarView.tsx  # Màn hình Radar Gói thầu Quốc gia & Cờ Đỏ/Vàng
│   └── ...
├── railway.json             # Cấu hình build & healthcheck /api/health cho Railway
├── vercel.json              # SPA rewrite fallback cho Vercel
├── .env.example             # Mẫu biến môi trường Frontend (VITE_API_BASE_URL)
└── .gitignore
```

---

## 1. Chạy cục bộ (Local Development)

### Cấu hình `./backend/.env`
Sao chép `./backend/.env.example` sang `./backend/.env` và điền `LLM_API_KEY`:

```env
LLM_BASE_URL=https://api.openai.com/v1
LLM_API_KEY=your_api_key_here
LLM_FAST_MODEL=gpt-4o-mini
LLM_PRO_MODEL=gpt-4o
```

### Khởi động đồng thời Backend & Frontend bằng 1 lệnh

```bash
python3 -m venv backend/.venv
./backend/.venv/bin/pip install -r backend/requirements.txt
npm install
npm run dev:all
```

- **Backend FastAPI:** `http://localhost:8000`
- **Frontend Vite + React:** `http://localhost:5173/`

---

## 2. Deploy lên Railway + Vercel trong 5 phút

### Bước 1 — Đẩy mã nguồn lên GitHub
Kiểm tra `git status` để chắc chắn `.env` và `backend/.env` **không** được commit (đã được chặn sẵn trong `.gitignore`), sau đó push repo lên GitHub.

### Bước 2 — Triển khai Backend FastAPI lên Railway (2 phút)
1. Truy cập [railway.app](https://railway.app) → **New Project** → **Deploy from GitHub repo** → chọn repo này.
2. Railway sẽ tự động đọc file `./railway.json` và build từ `./backend/Dockerfile` kèm healthcheck `/api/health`.
3. Vào tab **Volumes** của service → **Add Volume** → Mount Path: `/data` (giúp không mất `vault.json`, `radar_cache.json` và các phiên kiểm toán khi redeploy).
4. Vào tab **Variables** và thêm các biến môi trường:
   ```env
   LLM_BASE_URL=https://api.openai.com/v1
   LLM_API_KEY=your_openai_api_key_here
   LLM_FAST_MODEL=gpt-4o-mini
   LLM_PRO_MODEL=gpt-4o
   APP_ACCESS_PIN=202688
   DATA_DIR=/data
   ALLOWED_ORIGINS=https://ten-du-an-cua-ban.vercel.app
   RADAR_POLL_MINUTES=10
   ```
   > **Mẹo bảo mật:** Đặt `APP_ACCESS_PIN` (VD: `202688`) để người ngoài truy cập link Vercel công khai không thể tiêu tốn hạn mức OpenAI API của bạn.
5. Vào tab **Settings → Networking → Generate Domain** để lấy URL Backend (ví dụ: `https://bidguard-api.up.railway.app`).
6. Mở `https://bidguard-api.up.railway.app/api/health` trên trình duyệt — xác nhận thấy `"status": "ok"` và `"server_llm_configured": true`.

### Bước 3 — Triển khai Frontend React lên Vercel (2 phút)
1. Truy cập [vercel.com](https://vercel.com) → **Add New → Project** → chọn cùng repo GitHub đó.
2. Giữ nguyên cấu hình mặc định của Vite (`Build Command: npm run build`, `Output Directory: dist`). File `./vercel.json` đã cấu hình sẵn SPA rewrite.
3. Trong mục **Environment Variables**, thêm đúng 1 biến:
   ```env
   VITE_API_BASE_URL=https://bidguard-api.up.railway.app
   ```
   *(Thay bằng URL Railway bạn vừa tạo ở Bước 2, không có dấu `/` ở cuối).*
4. Bấm **Deploy**. Sau ~1 phút, mở URL Vercel và kiểm tra:
   - Góc dưới Sidebar hiển thị đèn xanh **`Sẵn sàng (Máy chủ OpenAI)`** (không cần nhập API Key trên trình duyệt).
   - Màn hình **Radar Gói thầu** tự động chấm điểm 0–100 đối chiếu với Kho Năng lực của bạn.
   - Cập nhật lại biến `ALLOWED_ORIGINS` trên Railway khớp với tên miền Vercel chính thức (nếu dùng custom domain).

---

## 3. Lưu ý về Cổng Đấu thầu Quốc gia (`muasamcong.mof.gov.vn`) trên Cloud
- Một số IP datacenter cloud (Railway/AWS) có thể bị tường lửa `muasamcong.mof.gov.vn` giới hạn truy cập hoặc các gói thầu yêu cầu tải tệp E-HSMT/BOQ thông qua **VNeGP Client Agent** trên máy tính Windows/macOS.
- BidGuard AI xử lý trung thực 100%:
  1. Không bao giờ báo giả trạng thái "live" khi bị chặn IP — hiển thị rõ thẻ trạng thái bộ nhớ đồng bộ gần nhất và hỗ trợ **+ Tra cứu theo Mã E-TBMT**.
  2. Khi mở Kiểm toán sâu cho gói yêu cầu VNeGP, hệ thống tự động tạo ngay phiên **Kiểm toán Sơ bộ + S-Curve Tài chính + Stress Test + Chống Overtrading** kèm thanh kéo thả 1-click và liên kết trực tiếp tới trang gói thầu trên `muasamcong.mof.gov.vn`.
