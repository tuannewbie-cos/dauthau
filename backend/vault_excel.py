from __future__ import annotations

import csv
import io
import json
import re
import unicodedata
import uuid
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from openai import OpenAI
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

from .models import (
    VaultEngineer,
    VaultFinancialYear,
    VaultSimilarContract,
)


def norm_vn(text: object) -> str:
    if text is None:
        return ""
    s = unicodedata.normalize("NFD", str(text).strip().lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = s.replace("đ", "d")
    return re.sub(r"\s+", " ", s).strip()


# ------------------------------------------------------------------
# ACCENT-INSENSITIVE SYNONYM MAPS FOR REAL VIETNAMESE CORPORATE EXCELS
# ------------------------------------------------------------------
PERSONNEL_SYNONYMS: Dict[str, Tuple[str, ...]] = {
    "full_name": (
        "ho ten",
        "ho va ten",
        "nhan su",
        "ten nhan vien",
        "ten nhan su",
        "ten can bo",
        "full name",
        "employee name",
        "staff name",
        "name",
    ),
    "role": (
        "vi tri",
        "chuc danh",
        "chuc vu",
        "vai tro",
        "bo phan",
        "vi tri dam nhiem",
        "cong viec",
        "position",
        "role",
        "job title",
        "title",
    ),
    "salary_vnd": (
        "muc luong",
        "luong thang",
        "luong co ban",
        "luong gross",
        "luong net",
        "luong",
        "thu nhap",
        "don gia nhan su",
        "chi phi nhan su",
        "salary",
        "gross",
        "net",
    ),
    "certificate_name": (
        "ten chung chi",
        "chung chi chuyen mon",
        "chung chi hanh nghe",
        "chung chi",
        "chung nhan",
        "certificate name",
        "certificate",
        "certification",
        "cert",
    ),
    "degree": (
        "trinh do chuyen mon",
        "trinh do hoc van",
        "trinh do",
        "hoc van",
        "bang cap",
        "degree",
        "education",
    ),
    "cert_status": (
        "tinh trang chung chi",
        "trang thai chung chi",
        "tinh trang cc",
        "trang thai cc",
        "cert status",
        "certificate status",
    ),
    "expiry_date": (
        "han chung chi",
        "ngay het han",
        "het han",
        "hieu luc den",
        "thoi han",
        "han hieu luc",
        "expiry",
        "expired",
        "valid until",
        "expiration",
    ),
    "issue_date": (
        "ngay cap",
        "hieu luc tu",
        "issue date",
        "issued",
    ),
    "experience_years": (
        "nam kinh nghiem",
        "kinh nghiem",
        "so nam kn",
        "nam kn",
        "experience",
    ),
    "cert_code": (
        "ma chung chi",
        "so chung chi",
        "so hieu",
        "cert code",
    ),
    "current_project": (
        "du an dang thuc hien",
        "du an dang huy dong",
        "du an dang lam",
        "du an hien tai",
        "hien dang lam",
        "du an",
        "current project",
        "project",
    ),
    "project_code": (
        "ma du an",
        "ma goi thau",
        "project code",
    ),
    "busy_from": (
        "tu ngay",
        "ngay bat dau",
        "bat dau du an",
        "busy from",
        "start date",
    ),
    "busy_until": (
        "ban den ngay",
        "ngay ket thuc",
        "ket thuc du an",
        "het ban",
        "den ngay",
        "busy until",
        "end date",
    ),
    "allocation_pct": (
        "ty le phan bo",
        "phan bo",
        "allocation",
    ),
    "availability_status": (
        "trang thai nhan su",
        "trang thai",
        "tinh trang",
        "status",
    ),
    "notes": (
        "ghi chu vai tro",
        "ghi chu",
        "notes",
    ),
}

FINANCIAL_SYNONYMS: Dict[str, Tuple[str, ...]] = {
    "year": ("nam tai chinh", "nam bctc", "nam", "fiscal year", "year"),
    "revenue_vnd": ("doanh thu thuan", "doanh thu", "tong doanh thu", "revenue"),
    "net_worth_vnd": ("tai san rong", "von chu so huu", "gia tri tai san rong", "net worth", "equity"),
    "profit_after_tax_vnd": ("loi nhuan sau thue", "loi nhuan rong", "loi nhuan", "profit", "net income"),
    "audit_firm": ("don vi kiem toan", "cong ty kiem toan", "kiem toan", "audit firm", "auditor"),
}

CONTRACT_SYNONYMS: Dict[str, Tuple[str, ...]] = {
    "contract_code": ("ma hop dong", "so hop dong", "ma hd", "so hd", "contract code", "contract no"),
    "project_name": (
        "ten hop dong",
        "ten du an",
        "ten goi thau",
        "pham vi",
        "noi dung hop dong",
        "project name",
        "contract name",
    ),
    "client": ("chu dau tu", "ben moi thau", "khach hang", "doi tac", "client", "customer"),
    "value_vnd": ("gia tri hop dong", "gia tri hd", "gia tri", "tong gia tri", "value", "amount"),
    "completion_date": (
        "ngay nghiem thu",
        "nam thuc hien",
        "ngay hoan thanh",
        "thoi gian hoan thanh",
        "completion",
    ),
    "domain": ("linh vuc", "nhom du an", "domain", "category"),
    "certificate_status": ("trang thai", "tinh trang", "nghiem thu", "status"),
    "remaining_value_vnd": (
        "gia tri con lai",
        "khoi luong con lai",
        "con lai chua thuc hien",
        "remaining value",
    ),
}

COMPANY_KEYS: Dict[str, Tuple[str, ...]] = {
    "company_name": ("ten cong ty", "ten doanh nghiep", "ten don vi", "don vi du thau", "company name"),
    "tax_code": ("ma so thue", "mst", "tax code"),
    "credit_limit_vnd": ("han muc tin dung", "han muc", "credit limit"),
    "iso_certifications": ("chung nhan", "tieu chuan", "iso", "certifications"),
    "business_sectors": (
        "linh vuc kinh doanh cot loi",
        "linh vuc kinh doanh",
        "linh vuc hoat dong",
        "nganh nghe kinh doanh",
        "nganh nghe cot loi",
        "business sectors",
        "core sectors",
    ),
}

DASHBOARD_SHEET_TOKENS = (
    "dashboard",
    "tong quan",
    "tong_quan",
    "overview",
    "summary",
    "bieu do",
    "bieu_do",
    "chart",
    "bao cao",
    "bao_cao",
)

SUMMARY_NAME_EXACT = {
    "tong",
    "tong cong",
    "cong",
    "total",
    "binh quan",
    "trung binh",
    "khoi / phong ban",
    "khoi/phong ban",
    "phong ban",
    "du an dang thuc hien",
    "stt",
    "ho va ten",
    "ho ten",
}

SUMMARY_NAME_PREFIXES = (
    "tong ",
    "tong cong",
    "binh quan",
    "khoi /",
    "khoi/",
    "phong ban",
    "du an dang thuc hien",
    "bang tong hop",
)


def _is_dashboard_sheet_name(sheet_name: str) -> bool:
    norm = norm_vn(sheet_name).replace("_", " ").replace("-", " ")
    return any(tok.replace("_", " ") in norm for tok in DASHBOARD_SHEET_TOKENS)


def _is_summary_or_header_label(raw_text: str) -> bool:
    n = norm_vn(raw_text)
    if not n:
        return True
    if n in SUMMARY_NAME_EXACT:
        return True
    if any(n.startswith(p) for p in SUMMARY_NAME_PREFIXES):
        return True
    if re.match(r"^(tong|tong cong|cong|total|binh quan)\b", n):
        return True
    return False


def _parse_salary_vnd(val: object, header_norm: str = "") -> Optional[float]:
    """Strict salary parser: reject percentage strings (e.g. '15%') and tiny counts (< 1,000,000 without unit)."""
    if val is None or isinstance(val, bool):
        return None
    raw_str = str(val).strip()
    if not raw_str or "%" in raw_str:
        return None
    low = norm_vn(raw_str)
    has_unit = bool(
        re.search(r"\b(ty|ti|trieu|tr|nghin|ngan|k)\b", low)
        or re.search(r"\d\s*(tr|ty|k)\b", low)
    )
    parsed = parse_vn_currency(val)
    if parsed is None:
        return None
    # Support column headers explicitly denominated in millions (e.g., "Mức lương (triệu/tháng)")
    header_in_millions = bool(
        header_norm
        and re.search(r"\b(trieu|tr)\b|\(tr", header_norm)
        and "vnd" not in header_norm
    )
    if not has_unit and header_in_millions and 1 <= parsed < 10_000:
        return round(parsed * 1_000_000)
    # Ignore counts/percentages like 15 or 100 unless explicitly suffixed with triệu/tr/tỷ
    if parsed < 1_000_000 and not has_unit:
        return None
    return parsed


FIELD_LABELS_VI: Dict[str, str] = {
    "full_name": "Họ và tên",
    "role": "Vị trí / Chức danh",
    "salary_vnd": "Mức lương (VNĐ/tháng)",
    "certificate_name": "Chứng chỉ",
    "degree": "Trình độ (tham khảo)",
    "cert_status": "Tình trạng chứng chỉ",
    "expiry_date": "Ngày hết hạn",
    "issue_date": "Ngày cấp",
    "experience_years": "Năm kinh nghiệm",
    "cert_code": "Mã chứng chỉ",
    "year": "Năm tài chính",
    "revenue_vnd": "Doanh thu thuần",
    "net_worth_vnd": "Tài sản ròng",
    "profit_after_tax_vnd": "Lợi nhuận sau thuế",
    "audit_firm": "Đơn vị kiểm toán",
    "contract_code": "Mã hợp đồng",
    "project_name": "Tên dự án / Hợp đồng",
    "client": "Chủ đầu tư",
    "value_vnd": "Giá trị hợp đồng",
    "completion_date": "Ngày hoàn thành / Năm",
    "domain": "Lĩnh vực",
    "certificate_status": "Trạng thái hợp đồng",
    "remaining_value_vnd": "Giá trị còn lại (HĐ đang làm)",
    "current_project": "Dự án đang đảm nhận",
    "project_code": "Mã dự án",
    "busy_from": "Bắt đầu dự án",
    "busy_until": "Bận đến ngày",
    "allocation_pct": "Tỷ lệ phân bổ (%)",
    "availability_status": "Trạng thái",
    "notes": "Ghi chú vai trò",
    "company_name": "Tên doanh nghiệp",
    "tax_code": "Mã số thuế",
    "credit_limit_vnd": "Hạn mức tín dụng",
    "iso_certifications": "Chứng nhận tiêu chuẩn",
    "business_sectors": "Lĩnh vực kinh doanh cốt lõi",
}


def parse_vn_currency(val: object) -> Optional[float]:
    """Parse Vietnamese numbers & shorthand units: 25.000.000, 25,000,000, 25 triệu, 25tr, 35 tỷ."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val) if val >= 0 else None

    raw = str(val).strip()
    if not raw:
        return None

    low = norm_vn(raw)
    multiplier = 1.0
    if re.search(r"\b(ty|ti)\b", low) or low.endswith("ty"):
        multiplier = 1_000_000_000.0
    elif re.search(r"\b(trieu|tr)\b", low) or re.search(r"\d\s*tr\b", low):
        multiplier = 1_000_000.0
    elif re.search(r"\b(nghin|ngan|k)\b", low) or re.search(r"\d\s*k\b", low):
        multiplier = 1_000.0

    num_str = re.sub(r"[^\d,.\-]", "", raw)
    if not num_str:
        return None

    if multiplier > 1.0:
        # Handle decimal shorthand like "25,5 triệu" or "68.2 tỷ"
        if num_str.count(",") == 1 and "." not in num_str:
            num_str = num_str.replace(",", ".")
        elif num_str.count(".") > 1:
            num_str = num_str.replace(".", "")
        elif num_str.count(",") > 1:
            num_str = num_str.replace(",", "")
        try:
            return round(float(num_str) * multiplier)
        except ValueError:
            return None

    # Full VNĐ integer formatting
    if num_str.count(".") > 1 and "," not in num_str:
        num_str = num_str.replace(".", "")
    elif num_str.count(",") > 1 and "." not in num_str:
        num_str = num_str.replace(",", "")
    elif "." in num_str and "," in num_str:
        if num_str.rfind(",") > num_str.rfind("."):
            num_str = num_str.replace(".", "").replace(",", ".")
        else:
            num_str = num_str.replace(",", "")
    elif "." in num_str:
        parts = num_str.split(".")
        if len(parts[-1]) == 3:
            num_str = num_str.replace(".", "")
    elif "," in num_str:
        parts = num_str.split(",")
        if len(parts[-1]) == 3:
            num_str = num_str.replace(",", "")
        else:
            num_str = num_str.replace(",", ".")

    try:
        res = float(num_str)
        return round(res) if res >= 0 else None
    except ValueError:
        return None


def parse_vn_date(val: object) -> Tuple[str, Optional[str]]:
    """
    Normalize Excel date serials, datetime/date objects, dd/mm/yyyy, yyyy-mm-dd, mm/yyyy -> YYYY-MM-DD.
    Returns (normalized_date_str, optional_warning).
    """
    if val is None or isinstance(val, bool):
        return "", None
    if isinstance(val, datetime):
        return val.date().isoformat(), None
    if isinstance(val, date):
        return val.isoformat(), None
    if isinstance(val, (int, float)):
        # Excel serial number (days since 1899-12-30)
        if 20000 <= val <= 80000:
            d = date(1899, 12, 30) + timedelta(days=int(val))
            return d.isoformat(), None
        # Plain 4-digit year (e.g. 2025)
        if 1990 <= int(val) <= 2100:
            return f"{int(val)}-12-31", None
        return "", f"Không đọc được ngày từ số '{val}'"

    s = str(val).strip()
    if not s or norm_vn(s) in ("khong han", "vo thoi han", "vinh vien", "n/a", "-", "khong co", "none"):
        return "", None

    # ISO YYYY-MM-DD
    m_iso = re.search(r"\b(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})\b", s)
    if m_iso:
        try:
            return date(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))).isoformat(), None
        except ValueError:
            pass

    # Vietnamese DD/MM/YYYY or DD-MM-YYYY
    m_vn = re.search(r"\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})\b", s)
    if m_vn:
        try:
            return date(int(m_vn.group(3)), int(m_vn.group(2)), int(m_vn.group(1))).isoformat(), None
        except ValueError:
            pass

    # MM/YYYY
    m_my = re.search(r"\b(\d{1,2})[/\-.](\d{4})\b", s)
    if m_my:
        try:
            return date(int(m_my.group(2)), int(m_my.group(1)), 1).isoformat(), None
        except ValueError:
            pass

    # YYYY only
    if re.fullmatch(r"(19|20)\d{2}", s):
        return f"{s}-12-31", None

    return "", f"Định dạng ngày chưa chuẩn: '{s}'"


def _match_header_field(cell_norm: str, synonym_map: Dict[str, Tuple[str, ...]]) -> Optional[str]:
    if not cell_norm or len(cell_norm) > 65:
        return None
    # 1. Exact match first (always wins over substring match)
    for field, syns in synonym_map.items():
        if cell_norm in syns:
            return field
    # 2. Substring match (prefer longer synonym matches first)
    best_field: Optional[str] = None
    best_len = 0
    for field, syns in synonym_map.items():
        # Never match headcount columns (e.g. "so nhan su", "so luong nhan su") as full_name!
        if field == "full_name" and any(k in cell_norm for k in ("so luong", "so nhan", "tong so", "sl ")):
            continue
        # Never match status columns (e.g. "tinh trang chung chi") as certificate_name!
        if field == "certificate_name" and ("tinh trang" in cell_norm or "trang thai" in cell_norm):
            continue
        # Never match percentage / headcount columns as salary_vnd!
        if field == "salary_vnd" and ("ty le" in cell_norm or "%" in cell_norm or "so luong" in cell_norm):
            continue
        for syn in syns:
            if len(syn) >= 3 and syn in cell_norm and len(syn) > best_len:
                best_field = field
                best_len = len(syn)
    return best_field


def _score_row_against(
    row: List[object], synonym_map: Dict[str, Tuple[str, ...]]
) -> Dict[str, int]:
    """
    Two-pass column mapping:
    Pass 1 assigns EXACT header matches first so 'Chứng chỉ' / 'Tên chứng chỉ' always beats
    any earlier substring-matching column. Pass 2 fills remaining fields via best substring match.
    """
    mapping: Dict[str, int] = {}
    used_cols: set[int] = set()

    # Pass 1: Exact matches
    for col_idx, cell in enumerate(row):
        cn = norm_vn(cell)
        if not cn or len(cn) > 65:
            continue
        for field, syns in synonym_map.items():
            if field not in mapping and cn in syns:
                mapping[field] = col_idx
                used_cols.add(col_idx)
                break

    # Pass 2: Substring matches for unmapped fields
    for col_idx, cell in enumerate(row):
        if col_idx in used_cols:
            continue
        cn = norm_vn(cell)
        if not cn:
            continue
        field = _match_header_field(cn, synonym_map)
        if field and field not in mapping:
            mapping[field] = col_idx
            used_cols.add(col_idx)

    return mapping


def _infer_column_types(rows: List[List[object]], col_count: int) -> List[str]:
    """Infer synthetic column value types ONLY (never exposes actual cell data)."""
    types: List[str] = []
    sample_rows = rows[:10]
    for c in range(col_count):
        num_cnt = date_cnt = text_cnt = 0
        for r in sample_rows:
            if c >= len(r) or r[c] is None or str(r[c]).strip() == "":
                continue
            v = r[c]
            if isinstance(v, (date, datetime)):
                date_cnt += 1
            elif isinstance(v, (int, float)):
                if 20000 <= v <= 80000:
                    date_cnt += 1
                else:
                    num_cnt += 1
            else:
                s = str(v).strip()
                d_val, _ = parse_vn_date(s)
                if d_val and len(s) <= 14:
                    date_cnt += 1
                elif parse_vn_currency(s) is not None and re.search(r"\d", s):
                    num_cnt += 1
                else:
                    text_cnt += 1
        if date_cnt >= num_cnt and date_cnt >= text_cnt and date_cnt > 0:
            types.append("date")
        elif num_cnt >= text_cnt and num_cnt > 0:
            types.append("number")
        else:
            types.append("text")
    return types


def _llm_header_only_fallback(
    sheet_name: str,
    header_row: List[object],
    col_types: List[str],
    llm_config: Optional[Dict[str, str]],
) -> Optional[Tuple[str, Dict[str, int]]]:
    """
    Privacy-preserving LLM column mapper: sends ONLY sheet name, column header names,
    and synthetic data types ('text'|'number'|'date'). NEVER sends personal/salary row values.
    """
    if not llm_config or not llm_config.get("api_key"):
        return None
    headers = [str(c).strip() if c is not None else "" for c in header_row]
    non_empty = [(i, h, col_types[i] if i < len(col_types) else "text") for i, h in enumerate(headers) if h]
    if len(non_empty) < 2:
        return None

    try:
        client = OpenAI(
            api_key=llm_config["api_key"],
            base_url=llm_config["base_url"],
            timeout=25.0,
        )
        prompt = (
            "Phân loại bảng Excel hồ sơ năng lực công ty dựa CHỈ trên tên sheet, tên cột tiêu đề và kiểu dữ liệu.\n"
            f"Sheet: {sheet_name}\n"
            f"Các cột (index, header, type): {json.dumps(non_empty, ensure_ascii=False)}\n"
            "Trả về JSON duy nhất:\n"
            '{"sheet_type": "personnel"|"financials"|"contracts"|"unknown", "mapping": {"<field>": <col_index>}}\n'
            "Các field hợp lệ:\n"
            "- personnel: full_name, role, salary_vnd, certificate_name, expiry_date, issue_date, experience_years, cert_code\n"
            "- financials: year, revenue_vnd, net_worth_vnd, profit_after_tax_vnd, audit_firm\n"
            "- contracts: contract_code, project_name, client, value_vnd, completion_date, domain, certificate_status"
        )
        resp = client.chat.completions.create(
            model=llm_config["fast_model"],
            temperature=0,
            response_format={"type": "json_object"},
            messages=[{"role": "user", "content": prompt}],
        )
        content = resp.choices[0].message.content or "{}"
        parsed = json.loads(content)
        stype = parsed.get("sheet_type", "unknown")
        raw_map = parsed.get("mapping") or {}
        if stype in ("personnel", "financials", "contracts") and isinstance(raw_map, dict):
            clean_map = {
                str(k): int(v)
                for k, v in raw_map.items()
                if isinstance(v, int) and 0 <= v < len(headers)
            }
            if len(clean_map) >= 2:
                return stype, clean_map
    except Exception:
        return None
    return None


def _split_certificates_cell(raw_cert: str) -> List[str]:
    """Split multi-certificate cell (semicolon, newline, or clean comma list) without losing any."""
    text = raw_cert.strip()
    if not text:
        return []
    # Prefer newline or semicolon first
    if "\n" in text or ";" in text:
        parts = re.split(r"[\n;]+", text)
    elif "," in text and len(text) <= 220:
        parts = text.split(",")
    else:
        parts = [text]
    return [p.strip() for p in parts if p.strip()]


def _extract_sheet_matrix_xlsx(ws: Any) -> List[List[object]]:
    """Read an openpyxl worksheet into a 2D list while resolving merged cell values cleanly."""
    max_r = min(ws.max_row or 0, 1000)
    max_c = min(ws.max_column or 0, 40)
    if max_r == 0 or max_c == 0:
        return []

    matrix: List[List[object]] = []
    for r in range(1, max_r + 1):
        row_vals = [ws.cell(r, c).value for c in range(1, max_c + 1)]
        matrix.append(row_vals)

    # Propagate merged cell top-left values across merged ranges (crucial for 1 employee -> 3 cert rows!)
    for merged_range in ws.merged_cells.ranges:
        min_col, min_row, max_col, max_row = merged_range.bounds
        if min_row > max_r or min_col > max_c:
            continue
        top_left_val = matrix[min_row - 1][min_col - 1]
        if top_left_val is None:
            continue
        # Only fill vertical merges (same column) or small header merges, avoid filling full-width banner titles across data
        is_banner = (max_col - min_col + 1) >= 4 and (max_row - min_row + 1) == 1
        if is_banner:
            continue
        for rr in range(min_row, min(max_row, max_r) + 1):
            for cc in range(min_col, min(max_col, max_c) + 1):
                if matrix[rr - 1][cc - 1] is None:
                    matrix[rr - 1][cc - 1] = top_left_val

    return matrix


def _extract_matrix_csv(file_bytes: bytes) -> List[List[object]]:
    text = ""
    for enc in ("utf-8-sig", "utf-8", "cp1258", "latin-1"):
        try:
            text = file_bytes.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    reader = csv.reader(io.StringIO(text))
    return [list(row) for row in reader][:1000]


def _detect_company_kv_sheet(matrix: List[List[object]]) -> Optional[Dict[str, Any]]:
    """Detect a 2-column (Key|Value) or 3-column (STT|Key|Value) Company Info sheet."""
    found: Dict[str, Any] = {}
    for row in matrix[:35]:
        non_empty = [c for c in row if c is not None and str(c).strip() != ""]
        if len(non_empty) < 2:
            continue
        # Support both [Key, Value] and [STT, Key, Value]
        pairs: List[Tuple[object, object]] = [(non_empty[0], non_empty[1])]
        if len(non_empty) >= 3:
            pairs.append((non_empty[1], non_empty[2]))
        for k_raw, val in pairs:
            key_norm = norm_vn(k_raw)
            if not key_norm or len(key_norm) > 80:
                continue
            for field, syns in COMPANY_KEYS.items():
                if any(syn in key_norm for syn in syns) and field not in found:
                    if field == "credit_limit_vnd":
                        parsed_num = parse_vn_currency(val)
                        if parsed_num is not None:
                            found[field] = parsed_num
                    elif field == "business_sectors":
                        raw_sec = str(val).strip()
                        if raw_sec:
                            sec_list = [
                                s.strip()
                                for s in re.split(r"[,;\n/|]+", raw_sec)
                                if s.strip()
                            ]
                            if sec_list:
                                found[field] = sec_list
                    else:
                        found[field] = str(val).strip()
    return found if len(found) >= 2 else None


def parse_vault_spreadsheets(
    files: List[Tuple[str, bytes]],
    llm_config: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """
    Auto-detect sheet types, header rows, and Vietnamese column mappings across one or more
    .xlsx / .csv files. Returns dry-run preview without modifying vault.json.
    """
    detected_sheets: List[Dict[str, Any]] = []
    warnings: List[str] = []
    company_info: Dict[str, Any] = {}
    personnel_out: List[VaultEngineer] = []
    financials_out: List[VaultFinancialYear] = []
    contracts_out: List[VaultSimilarContract] = []

    # Pass 1: Collect & classify all candidate sheets across uploaded files
    classified_sheets: List[Dict[str, Any]] = []

    for filename, content in files:
        lower = filename.lower()
        sheets_to_process: List[Tuple[str, List[List[object]]]] = []

        if lower.endswith(".csv"):
            sheets_to_process.append((filename, _extract_matrix_csv(content)))
        elif lower.endswith(".xlsx"):
            wb = load_workbook(io.BytesIO(content), data_only=True)
            try:
                for sname in wb.sheetnames:
                    ws = wb[sname]
                    sheets_to_process.append((sname, _extract_sheet_matrix_xlsx(ws)))
            finally:
                wb.close()
        else:
            warnings.append(f"Bỏ qua tệp '{filename}': chỉ hỗ trợ định dạng .xlsx và .csv.")
            continue

        for sheet_name, matrix in sheets_to_process:
            if not matrix:
                continue

            # Strictly skip Dashboard / Summary / Overview / Chart sheets
            if _is_dashboard_sheet_name(sheet_name):
                continue

            # Check key-value Company Info sheet first
            kv = _detect_company_kv_sheet(matrix)
            if kv:
                company_info.update(kv)
                detected_sheets.append(
                    {
                        "file_name": filename,
                        "sheet_name": sheet_name,
                        "sheet_type": "company_info",
                        "sheet_type_label": "Thông tin Doanh nghiệp",
                        "header_row": 1,
                        "row_count": len(kv),
                        "column_mappings": [
                            {
                                "source_column": FIELD_LABELS_VI.get(k, k),
                                "target_field": k,
                                "target_label": FIELD_LABELS_VI.get(k, k),
                            }
                            for k in kv.keys()
                        ],
                    }
                )
                continue

            # Scan first 15 rows to locate best header row across all 3 structured schemas
            best_choice: Optional[Tuple[str, int, Dict[str, int], int]] = None
            scan_limit = min(15, len(matrix))
            schemas = [
                ("personnel", PERSONNEL_SYNONYMS),
                ("financials", FINANCIAL_SYNONYMS),
                ("contracts", CONTRACT_SYNONYMS),
            ]

            for r_idx in range(scan_limit):
                row = matrix[r_idx]
                for stype, smap in schemas:
                    found_map = _score_row_against(row, smap)
                    if stype == "personnel":
                        # Must have explicit full_name AND at least one core personnel attribute
                        if "full_name" not in found_map:
                            continue
                        core_hits = [
                            k
                            for k in (
                                "role",
                                "salary_vnd",
                                "certificate_name",
                                "expiry_date",
                                "experience_years",
                                "current_project",
                            )
                            if k in found_map
                        ]
                        if not core_hits:
                            continue
                    score = len(found_map)
                    if score >= 2:
                        if best_choice is None or score > best_choice[3]:
                            best_choice = (stype, r_idx, found_map, score)

            # Optional privacy-preserving LLM header-only fallback if deterministic mapper didn't find >=2 cols
            used_llm_fallback = False
            if best_choice is None:
                cand_idx = next(
                    (
                        i
                        for i in range(min(10, len(matrix)))
                        if sum(1 for c in matrix[i] if isinstance(c, str) and c.strip()) >= 2
                    ),
                    None,
                )
                if cand_idx is not None:
                    data_below = matrix[cand_idx + 1 :]
                    col_types = _infer_column_types(data_below, len(matrix[cand_idx]))
                    llm_res = _llm_header_only_fallback(
                        sheet_name, matrix[cand_idx], col_types, llm_config
                    )
                    if llm_res:
                        best_choice = (llm_res[0], cand_idx, llm_res[1], len(llm_res[1]))
                        used_llm_fallback = True

            if best_choice is None:
                warnings.append(
                    f"Sheet '{sheet_name}' ({filename}): không nhận diện được hàng tiêu đề phù hợp (Nhân sự / Tài chính / Hợp đồng)."
                )
                continue

            sheet_type, header_idx, col_map, _ = best_choice
            is_strong_personnel = sheet_type == "personnel" and (
                "full_name" in col_map
                and sum(1 for k in ("role", "salary_vnd", "certificate_name") if k in col_map) >= 2
            )
            classified_sheets.append(
                {
                    "filename": filename,
                    "sheet_name": sheet_name,
                    "matrix": matrix,
                    "sheet_type": sheet_type,
                    "header_idx": header_idx,
                    "col_map": col_map,
                    "used_llm_fallback": used_llm_fallback,
                    "is_strong_personnel": is_strong_personnel,
                }
            )

    has_strong_personnel_sheet = any(item["is_strong_personnel"] for item in classified_sheets)

    # Pass 2: Extract rows from verified structured sheets
    for item in classified_sheets:
        filename = item["filename"]
        sheet_name = item["sheet_name"]
        matrix = item["matrix"]
        sheet_type = item["sheet_type"]
        header_idx = item["header_idx"]
        col_map = item["col_map"]
        used_llm_fallback = item["used_llm_fallback"]

        # When a real explicit personnel sheet exists, never merge weaker summary tables into personnel
        if sheet_type == "personnel" and has_strong_personnel_sheet and not item["is_strong_personnel"]:
            continue

        header_row = matrix[header_idx]
        data_rows = matrix[header_idx + 1 :]

        # Report any unmapped non-empty header columns cleanly
        mapped_indices = set(col_map.values())
        unmapped_cols = [
            str(header_row[i]).strip()
            for i in range(len(header_row))
            if i not in mapped_indices
            and header_row[i] is not None
            and str(header_row[i]).strip()
            and norm_vn(header_row[i]) not in ("stt", "tt", "no", "ghi chu", "note")
        ]
        if unmapped_cols:
            warnings.append(
                f"Sheet '{sheet_name}': bỏ qua {len(unmapped_cols)} cột chưa khớp ({', '.join(unmapped_cols[:4])})."
            )

        col_mappings_display = [
            {
                "source_column": str(header_row[c_idx]).strip(),
                "target_field": field,
                "target_label": FIELD_LABELS_VI.get(field, field),
            }
            for field, c_idx in col_map.items()
        ]

        def _cell(row: List[object], field: str) -> object:
            idx = col_map.get(field)
            if idx is None or idx >= len(row):
                return None
            return row[idx]

        added_count = 0

        # ----------------------------------------------------------
        # PARSE PERSONNEL SHEET (with blank-row carry-forward & multi-cert split)
        # ----------------------------------------------------------
        if sheet_type == "personnel":
            salary_col_idx = col_map.get("salary_vnd")
            salary_header_norm = (
                norm_vn(header_row[salary_col_idx])
                if salary_col_idx is not None and salary_col_idx < len(header_row)
                else ""
            )
            last_name = ""
            last_role = ""
            last_salary: Optional[float] = None
            last_exp = 0

            for offset, row in enumerate(data_rows, start=header_idx + 2):
                if not row or all(c is None or str(c).strip() == "" for c in row):
                    continue

                raw_name = str(_cell(row, "full_name") or "").strip()
                raw_role = str(_cell(row, "role") or "").strip()
                raw_salary = _parse_salary_vnd(_cell(row, "salary_vnd"), salary_header_norm)
                raw_cert = str(_cell(row, "certificate_name") or "").strip()
                raw_code = str(_cell(row, "cert_code") or "").strip()
                raw_exp = _cell(row, "experience_years")

                # Skip summary, header, or subtotal rows
                if raw_name and _is_summary_or_header_label(raw_name):
                    continue

                # Skip department/center summary rows when position & salary are both empty
                norm_raw_name = norm_vn(raw_name)
                if (
                    raw_name
                    and not raw_role
                    and raw_salary is None
                    and any(
                        norm_raw_name.startswith(pref)
                        for pref in ("trung tam ", "phong ", "khoi ", "ban ", "bo phan ", "nhom ")
                    )
                ):
                    continue

                # Carry forward employee info if continuation row only has certificate/expiry
                if raw_name:
                    last_name = raw_name
                    last_role = raw_role or ""
                    last_salary = raw_salary
                    try:
                        last_exp = int(float(str(raw_exp).strip())) if raw_exp not in (None, "") else 0
                    except ValueError:
                        last_exp = 0
                elif last_name and (raw_cert or _cell(row, "expiry_date")):
                    raw_name = last_name
                    if not raw_role:
                        raw_role = last_role
                    if raw_salary is None:
                        raw_salary = last_salary
                else:
                    continue

                exp_date, exp_warn = parse_vn_date(_cell(row, "expiry_date"))
                iss_date, _ = parse_vn_date(_cell(row, "issue_date"))
                busy_from_dt, _ = parse_vn_date(_cell(row, "busy_from"))
                busy_until_dt, _ = parse_vn_date(_cell(row, "busy_until"))
                cur_proj = str(_cell(row, "current_project") or "").strip()
                proj_code = str(_cell(row, "project_code") or "").strip()
                raw_alloc = _cell(row, "allocation_pct")
                alloc_pct = 100
                if raw_alloc not in (None, ""):
                    m_alloc = re.search(r"(\d+(?:\.\d+)?)", str(raw_alloc).replace(",", "."))
                    if m_alloc:
                        val_a = float(m_alloc.group(1))
                        if 0 < val_a <= 1.0:
                            val_a *= 100.0
                        alloc_pct = max(0, min(100, int(round(val_a))))
                raw_status = norm_vn(_cell(row, "availability_status"))
                if not cur_proj and any(k in raw_status for k in ("ban", "du an", "busy")):
                    cur_proj = "Dự án đang thực hiện"
                notes_txt = str(_cell(row, "notes") or "").strip()
                if exp_warn:
                    warnings.append(f"Sheet '{sheet_name}' dòng {offset} ({raw_name}): {exp_warn}")

                cert_list = _split_certificates_cell(raw_cert) if raw_cert else [""]
                for c_i, cert_item in enumerate(cert_list):
                    personnel_out.append(
                        VaultEngineer(
                            id=f"imp-eng-{uuid.uuid4().hex[:8]}",
                            full_name=raw_name,
                            role=raw_role or last_role,
                            salary_vnd=raw_salary,
                            certificate_name=cert_item,
                            cert_code=raw_code if c_i == 0 else "",
                            issue_date=iss_date,
                            expiry_date=exp_date,
                            experience_years=last_exp,
                            current_project=cur_proj,
                            project_code=proj_code,
                            busy_from=busy_from_dt or None,
                            busy_until=busy_until_dt or None,
                            allocation_pct=alloc_pct,
                            notes=notes_txt,
                        )
                    )
                    added_count += 1

        # ----------------------------------------------------------
        # PARSE FINANCIALS SHEET
        # ----------------------------------------------------------
        elif sheet_type == "financials":
            for offset, row in enumerate(data_rows, start=header_idx + 2):
                if not row or all(c is None or str(c).strip() == "" for c in row):
                    continue
                raw_year = _cell(row, "year")
                year_int: Optional[int] = None
                if raw_year is not None:
                    m_y = re.search(r"(19|20)\d{2}", str(raw_year))
                    if m_y:
                        year_int = int(m_y.group(0))
                rev = parse_vn_currency(_cell(row, "revenue_vnd"))
                if year_int is None or rev is None:
                    continue
                net_w = parse_vn_currency(_cell(row, "net_worth_vnd")) or 0.0
                prof = parse_vn_currency(_cell(row, "profit_after_tax_vnd")) or 0.0
                audit = str(_cell(row, "audit_firm") or "").strip()
                financials_out.append(
                    VaultFinancialYear(
                        year=year_int,
                        revenue_vnd=rev,
                        net_worth_vnd=net_w,
                        profit_after_tax_vnd=prof,
                        audit_firm=audit,
                    )
                )
                added_count += 1

        # ----------------------------------------------------------
        # PARSE SIMILAR CONTRACTS SHEET
        # ----------------------------------------------------------
        elif sheet_type == "contracts":
            for offset, row in enumerate(data_rows, start=header_idx + 2):
                if not row or all(c is None or str(c).strip() == "" for c in row):
                    continue
                proj = str(_cell(row, "project_name") or "").strip()
                code = str(_cell(row, "contract_code") or "").strip()
                if not proj and not code:
                    continue
                if (proj and _is_summary_or_header_label(proj)) or (
                    code and _is_summary_or_header_label(code)
                ):
                    continue
                val_vnd = parse_vn_currency(_cell(row, "value_vnd")) or 0.0
                client = str(_cell(row, "client") or "").strip()
                comp_dt, dt_warn = parse_vn_date(_cell(row, "completion_date"))
                if dt_warn:
                    warnings.append(f"Sheet '{sheet_name}' dòng {offset}: {dt_warn}")
                domain = str(_cell(row, "domain") or "").strip()
                status_raw = str(_cell(row, "certificate_status") or "Đã nghiệm thu").strip()
                rem_vnd = parse_vn_currency(_cell(row, "remaining_value_vnd")) or 0.0
                is_ongoing = rem_vnd > 0 or any(
                    kw in norm_vn(status_raw) for kw in ("dang thuc hien", "do dang", "ongoing", "dang lam")
                )

                contracts_out.append(
                    VaultSimilarContract(
                        id=f"imp-ct-{uuid.uuid4().hex[:8]}",
                        contract_code=code or f"HĐ-{offset}",
                        project_name=proj or code,
                        client=client,
                        value_vnd=val_vnd,
                        completion_date=comp_dt,
                        domain=domain,
                        certificate_status=status_raw,
                        status="ongoing" if is_ongoing else "completed",
                        remaining_value_vnd=rem_vnd,
                    )
                )
                added_count += 1

        type_labels = {
            "personnel": "Nhân sự & Chứng chỉ",
            "financials": "Tài chính & BCTC",
            "contracts": "Hợp đồng Tương tự",
        }
        detected_sheets.append(
            {
                "file_name": filename,
                "sheet_name": sheet_name,
                "sheet_type": sheet_type,
                "sheet_type_label": type_labels.get(sheet_type, sheet_type),
                "header_row": header_idx + 1,
                "row_count": added_count,
                "used_llm_header_fallback": used_llm_fallback,
                "column_mappings": col_mappings_display,
            }
        )

    return {
        "detected_sheets": detected_sheets,
        "parsed_data": {
            "company_info": company_info,
            "personnel": [p.model_dump() for p in personnel_out],
            "financials": [f.model_dump() for f in financials_out],
            "contracts": [c.model_dump() for c in contracts_out],
        },
        "warnings": warnings,
    }


def generate_empty_vault_template_xlsx() -> bytes:
    """Generate a clean, neutral 3-sheet starter Excel workbook (ZERO hardcoded cert suggestions)."""
    wb = Workbook()
    header_fill = PatternFill(start_color="0B1F3A", end_color="0B1F3A", fill_type="solid")
    header_font = Font(name="Calibri", size=11, bold=True, color="FFFFFF")

    def _style_headers(ws: Any, headers: List[str], widths: List[int]) -> None:
        ws.append(headers)
        for col_idx, w in enumerate(widths, start=1):
            cell = ws.cell(row=1, column=col_idx)
            cell.fill = header_fill
            cell.font = header_font
            cell.alignment = Alignment(horizontal="left", vertical="center")
            col_letter = cell.column_letter
            ws.column_dimensions[col_letter].width = w
        ws.row_dimensions[1].height = 24

    # Sheet 1: Personnel
    ws1 = wb.active
    ws1.title = "Nhan_su_Chung_chi"
    _style_headers(
        ws1,
        ["Họ và tên", "Vị trí / Chức danh", "Mức lương (VNĐ/tháng)", "Chứng chỉ", "Ngày hết hạn (YYYY-MM-DD)", "Năm kinh nghiệm"],
        [26, 26, 24, 30, 24, 18],
    )

    # Sheet 2: Financials
    ws2 = wb.create_sheet(title="Tai_chinh_BCTC")
    _style_headers(
        ws2,
        ["Năm tài chính", "Doanh thu thuần (VNĐ)", "Tài sản ròng (VNĐ)", "Lợi nhuận sau thuế (VNĐ)", "Đơn vị kiểm toán"],
        [16, 24, 24, 24, 32],
    )

    # Sheet 3: Similar Contracts
    ws3 = wb.create_sheet(title="Hop_dong_Tuong_tu")
    _style_headers(
        ws3,
        ["Mã hợp đồng", "Tên dự án / Hợp đồng", "Chủ đầu tư", "Giá trị hợp đồng (VNĐ)", "Ngày nghiệm thu (YYYY-MM-DD)"],
        [18, 38, 28, 24, 26],
    )

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
