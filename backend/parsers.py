from __future__ import annotations

import io
import re
from typing import List, Optional, Tuple

import pymupdf
from docx import Document as DocxDocument
from openpyxl import load_workbook

from .models import ParsedBoqRow, ParsedPage


_STRUCTURAL_LINE_RE = re.compile(
    r"^(?:"
    r"(?:CHƯƠNG|MỤC|ĐIỀU|PHẦN|BẢNG|PHỤ\s+LỤC|GÓI\s+THẦU)\b"
    r"|(?:Chương|Mục|Điều|Phần|Bảng|Phụ\s+lục)\s+[\dIVXLCDM]+"
    r"|\d+(?:\.\d+)*\.?\s+"
    r"|[a-zA-ZđĐ]\)\s+"
    r"|[-•+▪◦]\s+"
    r")",
    flags=re.UNICODE,
)


def reflow_pdf_text(raw_text: str) -> str:
    """
    Merge accidental PyMuPDF mid-sentence single line breaks into readable paragraphs
    while preserving headings, clause numbers (19.1., 4.3., a), Điều, Mục, Chương),
    bullet lists, and table rows.
    """
    if not raw_text:
        return ""

    raw_lines = [line.rstrip() for line in raw_text.replace("\r\n", "\n").split("\n")]
    out_paragraphs: List[str] = []
    buf: List[str] = []

    def _flush() -> None:
        if buf:
            out_paragraphs.append(" ".join(buf))
            buf.clear()

    for line in raw_lines:
        stripped = line.strip()
        if not stripped:
            _flush()
            continue

        is_table_like = ("|" in stripped) or (re.search(r"\s{3,}", stripped) is not None)
        is_heading_caps = (
            len(stripped) >= 4
            and len(stripped) <= 90
            and stripped == stripped.upper()
            and any(ch.isalpha() for ch in stripped)
        )
        is_clause_start = bool(_STRUCTURAL_LINE_RE.match(stripped))

        if is_table_like or is_heading_caps or is_clause_start:
            _flush()
            if is_table_like or is_heading_caps:
                out_paragraphs.append(stripped)
            else:
                buf.append(stripped)
            continue

        if not buf:
            buf.append(stripped)
        else:
            prev = buf[-1]
            # Start new paragraph if previous line clearly ended a sentence/heading
            if prev.endswith((".", ":", ";", "?", "!")) and len(prev) < 110 and stripped[0].isupper():
                _flush()
                buf.append(stripped)
            else:
                buf.append(stripped)

    _flush()
    return "\n\n".join(out_paragraphs)


def parse_pdf_bytes(file_bytes: bytes) -> Tuple[List[ParsedPage], List[int]]:
    """Extract text page-by-page using PyMuPDF, reflow mid-sentence breaks, and flag scan pages."""
    doc = pymupdf.open(stream=file_bytes, filetype="pdf")
    pages: List[ParsedPage] = []
    ocr_warning_pages: List[int] = []

    try:
        for idx in range(len(doc)):
            page_obj = doc.load_page(idx)
            raw_text = (page_obj.get_text("text") or "").strip()
            clean_text = reflow_pdf_text(raw_text)
            char_count = len(re.sub(r"\s+", "", clean_text))
            images = page_obj.get_images(full=False)
            has_images = len(images) > 0
            needs_ocr = (char_count < 40 and has_images) or (char_count < 15 and len(doc) > 1)
            page_num = idx + 1
            if needs_ocr:
                ocr_warning_pages.append(page_num)
            pages.append(
                ParsedPage(
                    page=page_num,
                    text=clean_text,
                    char_count=char_count,
                    has_images=has_images,
                    needs_ocr=needs_ocr,
                )
            )
    finally:
        doc.close()

    return pages, ocr_warning_pages


def parse_docx_bytes(file_bytes: bytes) -> Tuple[List[ParsedPage], List[int]]:
    """Extract paragraphs and tables from .docx into logical pages (~2800 chars each)."""
    doc = DocxDocument(io.BytesIO(file_bytes))
    blocks: List[str] = []

    for para in doc.paragraphs:
        txt = para.text.strip()
        if txt:
            blocks.append(txt)

    for table in doc.tables:
        table_lines: List[str] = []
        for row in table.rows:
            cells = [re.sub(r"\s+", " ", cell.text.strip()) for cell in row.cells]
            if any(cells):
                table_lines.append(" | ".join(cells))
        if table_lines:
            blocks.append("[BẢNG DỮ LIỆU]\n" + "\n".join(table_lines))

    pages: List[ParsedPage] = []
    current_lines: List[str] = []
    current_len = 0
    page_num = 1

    for block in blocks:
        if current_len + len(block) > 2800 and current_lines:
            joined = "\n\n".join(current_lines)
            pages.append(
                ParsedPage(
                    page=page_num,
                    text=joined,
                    char_count=len(re.sub(r"\s+", "", joined)),
                    has_images=False,
                    needs_ocr=False,
                )
            )
            page_num += 1
            current_lines = [block]
            current_len = len(block)
        else:
            current_lines.append(block)
            current_len += len(block)

    if current_lines or not pages:
        joined = "\n\n".join(current_lines)
        pages.append(
            ParsedPage(
                page=page_num,
                text=joined,
                char_count=len(re.sub(r"\s+", "", joined)),
                has_images=False,
                needs_ocr=False,
            )
        )

    return pages, []


def _parse_number(val: object) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip()
    if not s:
        return None
    # Remove currency symbols and spaces
    s = re.sub(r"[^\d,.\-]", "", s)
    if not s:
        return None
    # Heuristic for Vietnamese number formatting (e.g. 14.200.000.000 or 14,200,000)
    if s.count(".") > 1 and "," not in s:
        s = s.replace(".", "")
    elif s.count(",") > 1 and "." not in s:
        s = s.replace(",", "")
    elif "." in s and "," in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        parts = s.split(",")
        if len(parts[-1]) == 3:
            s = s.replace(",", "")
        else:
            s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return None


def parse_boq_xlsx_bytes(file_bytes: bytes) -> List[ParsedBoqRow]:
    """Parse real BOQ Excel sheets cleanly using openpyxl (zero LLM math)."""
    wb = load_workbook(io.BytesIO(file_bytes), data_only=True, read_only=True)
    rows_out: List[ParsedBoqRow] = []

    header_keywords = (
        "hạng mục",
        "nội dung",
        "tên hàng",
        "tên thiết bị",
        "mô tả",
        "danh mục",
        "description",
        "item",
        "đơn vị",
        "đvt",
        "số lượng",
        "khối lượng",
        "đơn giá",
        "thành tiền",
    )

    try:
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            raw_rows = list(ws.iter_rows(values_only=True))
            if not raw_rows:
                continue

            header_idx: Optional[int] = None
            col_map = {
                "code": -1,
                "desc": -1,
                "unit": -1,
                "qty": -1,
                "unit_price": -1,
                "total": -1,
                "note": -1,
            }

            # Locate header row in first 25 rows
            for r_idx, row in enumerate(raw_rows[:25]):
                cells_lower = [str(c).strip().lower() if c is not None else "" for c in row]
                matches = sum(
                    1
                    for cell in cells_lower
                    if any(kw in cell for kw in header_keywords)
                )
                if matches >= 2:
                    header_idx = r_idx
                    for c_idx, cell in enumerate(cells_lower):
                        if not cell:
                            continue
                        if col_map["code"] == -1 and any(k in cell for k in ("mã", "code", "stt")):
                            col_map["code"] = c_idx
                        elif col_map["desc"] == -1 and any(
                            k in cell
                            for k in ("hạng mục", "nội dung", "tên hàng", "tên thiết bị", "mô tả", "danh mục", "description", "item")
                        ):
                            col_map["desc"] = c_idx
                        elif col_map["unit"] == -1 and any(k in cell for k in ("đvt", "đơn vị", "unit")):
                            col_map["unit"] = c_idx
                        elif col_map["qty"] == -1 and any(k in cell for k in ("số lượng", "khối lượng", "qty", "quantity", "sl")):
                            col_map["qty"] = c_idx
                        elif col_map["unit_price"] == -1 and any(k in cell for k in ("đơn giá", "unit price")):
                            col_map["unit_price"] = c_idx
                        elif col_map["total"] == -1 and any(k in cell for k in ("thành tiền", "tổng tiền", "tổng cộng", "total", "amount")):
                            col_map["total"] = c_idx
                        elif col_map["note"] == -1 and any(k in cell for k in ("ghi chú", "note", "xuất xứ")):
                            col_map["note"] = c_idx
                    break

            start_row = (header_idx + 1) if header_idx is not None else 0

            for offset, row in enumerate(raw_rows[start_row:], start=start_row + 1):
                if not row or all(c is None or str(c).strip() == "" for c in row):
                    continue

                def _get(idx: int) -> object:
                    return row[idx] if 0 <= idx < len(row) else None

                desc_val = _get(col_map["desc"])
                if desc_val is None:
                    # Fallback: pick longest non-numeric string in row
                    text_candidates = [
                        str(c).strip()
                        for c in row
                        if isinstance(c, str) and len(c.strip()) > 3
                    ]
                    desc_str = max(text_candidates, key=len) if text_candidates else ""
                else:
                    desc_str = str(desc_val).strip()

                if not desc_str:
                    continue

                # Skip summary total rows from being counted as regular line items unless useful
                lower_desc = desc_str.lower()
                if lower_desc in ("cộng", "tổng cộng", "tổng giá trị", "total"):
                    continue

                code_val = _get(col_map["code"])
                unit_val = _get(col_map["unit"])
                qty = _parse_number(_get(col_map["qty"]))
                unit_price = _parse_number(_get(col_map["unit_price"]))
                total = _parse_number(_get(col_map["total"]))
                if total is None and qty is not None and unit_price is not None:
                    total = qty * unit_price
                note_val = _get(col_map["note"])

                rows_out.append(
                    ParsedBoqRow(
                        line_no=offset,
                        sheet_name=sheet_name,
                        item_code=str(code_val).strip() if code_val is not None else "",
                        description=desc_str,
                        unit=str(unit_val).strip() if unit_val is not None else "",
                        quantity=qty,
                        unit_price_vnd=unit_price,
                        total_vnd=total,
                        note=str(note_val).strip() if note_val is not None else "",
                    )
                )

                if len(rows_out) >= 300:
                    break
    finally:
        wb.close()

    return rows_out
