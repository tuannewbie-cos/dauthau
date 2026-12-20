from __future__ import annotations

import json
import os
import re
import time
import uuid
from typing import Any, Dict, List, Optional, Tuple

from openai import APIStatusError, AuthenticationError, NotFoundError, OpenAI, RateLimitError

from .models import (
    AnalysisRun,
    AuditFinding,
    AuditLogEntry,
    CapabilityVault,
    ChecklistItem,
    ComplianceMatrixRow,
    PackageMetadata,
    ParsedBoqRow,
    ParsedPage,
    RunTelemetry,
    StepTelemetry,
)
from .rule_engine import enrich_run_with_enterprise_checks, run_deterministic_rules
from .storage import mask_pii, now_iso


class LlmConfigurationError(RuntimeError):
    pass


def format_llm_error(exc: Exception, base_url: str = "", model: str = "") -> str:
    """Translate OpenAI / OpenAI-compatible SDK errors into clear Vietnamese messages."""
    err_str = str(exc)
    err_lower = err_str.lower()
    status_code = getattr(exc, "status_code", None)

    if (
        isinstance(exc, AuthenticationError)
        or status_code == 401
        or "401" in err_lower
        or "invalid_api_key" in err_lower
        or "unauthorized" in err_lower
    ):
        return "API Key không hợp lệ hoặc đã bị thu hồi."

    if (
        "insufficient_quota" in err_lower
        or (
            (isinstance(exc, RateLimitError) or status_code == 429 or "429" in err_lower)
            and ("quota" in err_lower or "billing" in err_lower or "openai.com" in base_url.lower())
        )
    ):
        return "Tài khoản OpenAI API chưa nạp credit hoặc đã hết hạn mức (lưu ý: gói ChatGPT Plus không bao gồm API credit)."

    if isinstance(exc, RateLimitError) or status_code == 429 or "429" in err_lower:
        return "Đã vượt quá giới hạn tần suất gọi API (429). Vui lòng thử lại sau giây lát hoặc kiểm tra hạn mức tài khoản."

    if (
        isinstance(exc, NotFoundError)
        or status_code == 404
        or "model_not_found" in err_lower
        or ("404" in err_lower and "model" in err_lower)
    ):
        return "Tên mô hình không khả dụng với API Key hiện tại."

    if isinstance(exc, APIStatusError):
        return f"Máy chủ AI trả về lỗi (HTTP {exc.status_code}) với mô hình '{model}': {err_str}"

    return f"Không thể kết nối tới {base_url or 'máy chủ AI'} (mô hình {model}): {err_str}"


def resolve_llm_config(
    override_base_url: Optional[str] = None,
    override_api_key: Optional[str] = None,
    override_fast_model: Optional[str] = None,
    override_pro_model: Optional[str] = None,
) -> Dict[str, str]:
    base_url = (override_base_url or os.getenv("LLM_BASE_URL") or "https://api.openai.com/v1").strip()
    api_key = (override_api_key or os.getenv("LLM_API_KEY") or "").strip()
    fast_model = (override_fast_model or os.getenv("LLM_FAST_MODEL") or "gpt-4o-mini").strip()
    pro_model = (override_pro_model or os.getenv("LLM_PRO_MODEL") or "gpt-4o").strip()
    return {
        "base_url": base_url,
        "api_key": api_key,
        "fast_model": fast_model,
        "pro_model": pro_model,
    }


def _extract_json_object(raw_text: str) -> Dict[str, Any]:
    text = (raw_text or "").strip()
    # Strip markdown code fences if present
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, flags=re.DOTALL)
    if fence:
        text = fence.group(1).strip()
    else:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]
    return json.loads(text)


def _call_json_llm(
    client: OpenAI,
    model: str,
    system_prompt: str,
    user_prompt: str,
) -> Tuple[Dict[str, Any], int, int, int, float]:
    t0 = time.perf_counter()
    try:
        resp = client.chat.completions.create(
            model=model,
            temperature=0.1,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        )
    except Exception as first_err:
        # Fallback if a custom OpenAI-compatible gateway does not support response_format
        err_str = str(first_err).lower()
        if "response_format" in err_str or "json_object" in err_str:
            resp = client.chat.completions.create(
                model=model,
                temperature=0.1,
                messages=[
                    {"role": "system", "content": system_prompt + "\nCHỈ trả về JSON hợp lệ, không giải thích thêm."},
                    {"role": "user", "content": user_prompt},
                ],
            )
        else:
            raise

    elapsed = round(time.perf_counter() - t0, 2)
    content = resp.choices[0].message.content or "{}"
    usage = getattr(resp, "usage", None)
    p_tok = int(getattr(usage, "prompt_tokens", 0) or 0)
    c_tok = int(getattr(usage, "completion_tokens", 0) or 0)
    t_tok = int(getattr(usage, "total_tokens", 0) or (p_tok + c_tok))
    parsed = _extract_json_object(content)
    return parsed, p_tok, c_tok, t_tok, elapsed


def _build_page_chunks(pages: List[ParsedPage], max_chars: int = 34000, max_chunks: int = 4) -> List[str]:
    chunks: List[str] = []
    buf: List[str] = []
    cur_len = 0

    for p in pages:
        if p.needs_ocr and p.char_count < 10:
            block = f"[TRANG {p.page}]\n(TRANG ẢNH SCAN KHÔNG CÓ TEXT — CẦN OCR)\n"
        else:
            block = f"[TRANG {p.page}]\n{p.text}\n"
        if cur_len + len(block) > max_chars and buf:
            chunks.append("\n".join(buf))
            if len(chunks) >= max_chunks:
                break
            buf = [block]
            cur_len = len(block)
        else:
            buf.append(block)
            cur_len += len(block)

    if buf and len(chunks) < max_chunks:
        chunks.append("\n".join(buf))

    return chunks


def _merge_stage1_results(results: List[Dict[str, Any]]) -> Dict[str, Any]:
    merged: Dict[str, Any] = {
        "metadata": {},
        "eligibility": {"required_certs": []},
        "technical_requirements": [],
        "contract_risks": {},
    }

    for r in results:
        meta = r.get("metadata") or {}
        for k, v in meta.items():
            if v not in (None, "", 0) and not merged["metadata"].get(k):
                merged["metadata"][k] = v

        elig = r.get("eligibility") or {}
        for k, v in elig.items():
            if k == "required_certs" and isinstance(v, list):
                merged["eligibility"]["required_certs"].extend(v)
            elif v not in (None, "", 0) and not merged["eligibility"].get(k):
                merged["eligibility"][k] = v

        tech = r.get("technical_requirements") or []
        if isinstance(tech, list):
            merged["technical_requirements"].extend(tech)

        cr = r.get("contract_risks") or {}
        for k, v in cr.items():
            if v not in (None, "") and merged["contract_risks"].get(k) in (None, "", False):
                merged["contract_risks"][k] = v

    # Deduplicate certs and cap technical reqs cleanly
    seen_certs = set()
    dedup_certs = []
    for c in merged["eligibility"]["required_certs"]:
        name = str(c.get("cert_name") or "").strip().lower()
        if name and name not in seen_certs:
            seen_certs.add(name)
            dedup_certs.append(c)
    merged["eligibility"]["required_certs"] = dedup_certs[:10]
    merged["technical_requirements"] = merged["technical_requirements"][:25]
    return merged


def execute_real_pipeline(
    run_id: str,
    ehsmt_filename: str,
    ehsmt_file_type: str,
    has_pdf_preview: bool,
    pages: List[ParsedPage],
    ocr_warning_pages: List[int],
    parse_seconds: float,
    boq_filename: Optional[str],
    boq_rows: List[ParsedBoqRow],
    vault: CapabilityVault,
    override_package_name: Optional[str],
    override_closing_date: Optional[str],
    llm_config: Dict[str, str],
) -> AnalysisRun:
    total_t0 = time.perf_counter()

    if not llm_config.get("api_key"):
        raise LlmConfigurationError(
            "Chưa cấu hình API Key LLM. Vui lòng nhấn nút 'Cấu hình API' ở thanh trên cùng (hoặc điền LLM_API_KEY vào ./backend/.env) để chạy phân tích thật."
        )

    client = OpenAI(
        api_key=llm_config["api_key"],
        base_url=llm_config["base_url"],
        timeout=120.0,
    )

    steps_telemetry: List[StepTelemetry] = [
        StepTelemetry(
            step_name="Bước 1: Đọc & bóc tách tài liệu (Python Parser)",
            engine="PyMuPDF / python-docx / openpyxl",
            model_name="Deterministic Local Parser",
            duration_seconds=round(parse_seconds, 2),
            note=f"{len(pages)} trang E-HSMT"
            + (f", {len(ocr_warning_pages)} trang scan ít chữ" if ocr_warning_pages else "")
            + (f", {len(boq_rows)} dòng BOQ" if boq_rows else ""),
        )
    ]

    # ------------------------------------------------------------------
    # STAGE 1: Structured Extraction via LLM_FAST_MODEL
    # ------------------------------------------------------------------
    chunks = _build_page_chunks(pages)
    stage1_system = (
        "Bạn là chuyên gia phân tích Hồ sơ Mời thầu (E-HSMT) tại Việt Nam. "
        "CHỈ trích xuất thông tin CÓ THẬT trong văn bản được cung cấp. KHÔNG BỊA ĐẶT số liệu hay điều khoản không tồn tại. "
        "Nếu không tìm thấy trường nào trong đoạn văn bản này, trả về null.\n"
        "Trả về ĐÚNG JSON theo cấu trúc:\n"
        "{\n"
        '  "metadata": {\n'
        '    "package_name": string|null,\n'
        '    "bid_code": string|null,\n'
        '    "procuring_entity": string|null,\n'
        '    "estimated_price_vnd": number|null,\n'
        '    "contract_type": string|null,\n'
        '    "duration_months": number|null,\n'
        '    "closing_date": "YYYY-MM-DD"|null,\n'
        '    "legal_basis": string|null\n'
        "  },\n"
        '  "eligibility": {\n'
        '    "min_avg_revenue_3y_vnd": number|null,\n'
        '    "min_avg_revenue_page": number|null,\n'
        '    "min_avg_revenue_quote": string|null,\n'
        '    "similar_contract_min_value_vnd": number|null,\n'
        '    "similar_contract_count": number|null,\n'
        '    "similar_contract_page": number|null,\n'
        '    "similar_contract_quote": string|null,\n'
        '    "required_certs": [{"role": string, "cert_name": string, "page": number, "quote": string}]\n'
        "  },\n"
        '  "technical_requirements": [{"item": string, "requirement": string, "page": number, "quote": string}],\n'
        '  "contract_risks": {\n'
        '    "advance_payment_pct": number|null,\n'
        '    "is_lump_sum_long_term": boolean,\n'
        '    "penalty_rate_desc": string|null,\n'
        '    "high_penalty_risk": boolean,\n'
        '    "warranty_months": number|null,\n'
        '    "page": number|null,\n'
        '    "quote": string|null\n'
        "  }\n"
        "}"
    )

    s1_results: List[Dict[str, Any]] = []
    s1_p_tok = s1_c_tok = s1_t_tok = 0
    s1_elapsed = 0.0

    for c_idx, chunk_text in enumerate(chunks, start=1):
        user_prompt = (
            f"Trích xuất JSON từ phần {c_idx}/{len(chunks)} của hồ sơ '{ehsmt_filename}'. "
            f"Ghi đúng số trang nguyên từ thẻ [TRANG X] và chép nguyên văn 10–25 từ (quote) đúng y hệt từ trang đó để hệ thống tô sáng.\n\n"
            f"{chunk_text}"
        )
        res, p_t, c_t, t_t, dt = _call_json_llm(
            client, llm_config["fast_model"], stage1_system, user_prompt
        )
        s1_results.append(res)
        s1_p_tok += p_t
        s1_c_tok += c_t
        s1_t_tok += t_t
        s1_elapsed += dt

    extracted = _merge_stage1_results(s1_results)
    steps_telemetry.append(
        StepTelemetry(
            step_name="Bước 2: Trích xuất cấu trúc toàn văn (Stage 1)",
            engine="LLM Fast Model",
            model_name=llm_config["fast_model"],
            duration_seconds=round(s1_elapsed, 2),
            prompt_tokens=s1_p_tok,
            completion_tokens=s1_c_tok,
            total_tokens=s1_t_tok,
            note=f"Xử lý {len(chunks)} phân đoạn văn bản có tọa độ [TRANG X]",
        )
    )

    meta_raw = extracted.get("metadata") or {}
    closing_date_final = (
        (override_closing_date or "").strip()
        or str(meta_raw.get("closing_date") or "").strip()
    )
    package_name_final = (
        (override_package_name or "").strip()
        or str(meta_raw.get("package_name") or "").strip()
        or ehsmt_filename
    )

    metadata = PackageMetadata(
        package_name=package_name_final,
        bid_code=str(meta_raw.get("bid_code") or "").strip(),
        procuring_entity=str(meta_raw.get("procuring_entity") or "").strip(),
        estimated_price_vnd=meta_raw.get("estimated_price_vnd"),
        contract_type=str(meta_raw.get("contract_type") or "").strip(),
        duration_months=meta_raw.get("duration_months"),
        closing_date=closing_date_final,
        legal_basis=str(meta_raw.get("legal_basis") or "").strip(),
    )

    # ------------------------------------------------------------------
    # STAGE 3 (Cross-check & Drafting via LLM_PRO_MODEL)
    # Run Pro cross-check before finalizing Rubric so BOQ gaps feed into Python Rubric!
    # ------------------------------------------------------------------
    boq_summary_lines = [
        f"Dòng {r.line_no} | {r.item_code} | {r.description} | SL: {r.quantity} {r.unit} | Thành tiền: {r.total_vnd}"
        for r in boq_rows[:120]
    ]
    vault_brief = {
        "company_name": vault.company_name or "(Chưa khai báo)",
        "iso_certifications": vault.iso_certifications,
        "financial_years": [
            {"year": f.year, "revenue_vnd": f.revenue_vnd} for f in vault.financials
        ],
        "similar_contracts": [
            {"code": c.contract_code, "name": c.project_name, "value_vnd": c.value_vnd}
            for c in vault.similar_contracts
        ],
        "engineers": [
            {"name": e.full_name, "role": e.role, "cert": e.certificate_name, "expiry": e.expiry_date}
            for e in vault.engineers
        ],
    }

    stage3_system = (
        "Bạn là Giám đốc Đấu thầu & Kiểm toán Kỹ thuật cao cấp tại Việt Nam. "
        "Dựa trên dữ liệu trích xuất thật từ E-HSMT, bảng BOQ (nếu có) và Kho Năng lực công ty:\n"
        "1. Đối chiếu các yêu cầu kỹ thuật/bảo hành/bản quyền trong E-HSMT với các dòng BOQ để phát hiện hạng mục bị bỏ sót hoặc lệch phạm vi (nếu không có file BOQ, trả mảng boq_gaps rỗng).\n"
        "2. Đề xuất các phát hiện rủi ro kỹ thuật/pháp lý nổi bật cần đưa vào Công văn Làm rõ E-HSMT.\n"
        "3. ĐẶC BIỆT: Thực hiện quét 'Soi Điều khoản Cài cắm / Hạn chế Cạnh tranh' (anti_lockin_findings) theo Luật Đấu thầu số 60/2026/QH16 — phát hiện:\n"
        "   - Chỉ định nhãn hiệu, xuất xứ, mã hiệu cụ thể mà không kèm cụm từ 'hoặc tương đương'.\n"
        "   - Yêu cầu Giấy phép bán hàng của nhà sản xuất (MAF) hoặc cam kết hỗ trợ kỹ thuật đặc thù cho hàng hóa thông dụng.\n"
        "   - Yêu cầu hợp đồng tương tự quá hẹp hoặc chứng chỉ nhân sự đặc thù vượt khung nhằm giới hạn nhà thầu.\n"
        "   - Thời gian giao hàng / triển khai phi thực tế nhằm ưu ái nhà thầu có sẵn hàng.\n"
        "4. Lập Bảng Đáp ứng Kỹ thuật (compliance_rows) đối chiếu yêu cầu E-HSMT với bằng chứng thật từ Kho Năng lực.\n"
        "5. Viết executive_summary ngắn gọn 2-3 câu bằng tiếng Việt nghiệp vụ.\n"
        "TUYỆT ĐỐI KHÔNG BỊA ĐẶT số liệu không có trong đầu vào. "
        "Với MỖI phát hiện (boq_gaps, pro_findings, anti_lockin_findings), BẮT BUỘC trả về:\n"
        "- page: số trang nguyên chính xác nơi điều khoản xuất hiện (hoặc null nếu là lỗi tổng thể).\n"
        "- quote: trích dẫn nguyên văn 10–25 từ chép trực tiếp từ trang đó.\n"
        "- highlight_terms: mảng 2–5 cụm từ khóa/con số ngắn chính xác trên trang đó.\n"
        "Trả về JSON:\n"
        "{\n"
        '  "executive_summary": string,\n'
        '  "boq_gaps": [{"title": string, "page": number|null, "quote": string, "highlight_terms": string[], "summary": string, "business_impact": string, "estimated_risk_vnd": number|null, "clarification_question": string, "clarification_recommendation": string}],\n'
        '  "pro_findings": [{"title": string, "severity": "critical"|"warning"|"pass", "page": number|null, "quote": string, "highlight_terms": string[], "summary": string, "business_impact": string, "clarification_question": string|null, "clarification_recommendation": string|null}],\n'
        '  "anti_lockin_findings": [{"title": string, "severity": "critical"|"warning", "lockin_type": string, "legal_basis": string, "page": number|null, "quote": string, "highlight_terms": string[], "summary": string, "business_impact": string, "clarification_question": string, "clarification_recommendation": string}],\n'
        '  "compliance_rows": [{"category": string, "page_ref": string, "requirement": string, "contractor_response": string, "vault_evidence": string, "status": "Đạt"|"Cần làm rõ"|"Không đạt"}]\n'
        "}"
    )

    stage3_user = json.dumps(
        {
            "metadata": metadata.model_dump(),
            "extracted_eligibility": extracted.get("eligibility"),
            "extracted_technical_requirements": extracted.get("technical_requirements"),
            "extracted_contract_risks": extracted.get("contract_risks"),
            "boq_uploaded": bool(boq_rows),
            "boq_rows": boq_summary_lines,
            "company_vault": vault_brief,
            "ocr_warning_pages": ocr_warning_pages,
        },
        ensure_ascii=False,
    )

    s3_res, s3_p_tok, s3_c_tok, s3_t_tok, s3_elapsed = _call_json_llm(
        client, llm_config["pro_model"], stage3_system, stage3_user
    )

    boq_gaps_raw = s3_res.get("boq_gaps") or []
    pro_findings_raw = s3_res.get("pro_findings") or []
    anti_lockin_raw = s3_res.get("anti_lockin_findings") or []

    # ------------------------------------------------------------------
    # STAGE 2: Pure Python Deterministic Rule Engine (0% LLM Math)
    # ------------------------------------------------------------------
    (
        rule_findings,
        python_checks,
        rubric_deductions,
        eligibility_score,
        safety_score,
        quadrant,
        hidden_risk_vnd,
        py_ms,
    ) = run_deterministic_rules(
        extracted=extracted,
        vault=vault,
        closing_date_str=closing_date_final,
        boq_gaps=boq_gaps_raw if isinstance(boq_gaps_raw, list) else [],
        has_boq=bool(boq_rows),
    )

    steps_telemetry.append(
        StepTelemetry(
            step_name="Bước 3: Kiểm toán Lai Neuro-Symbolic (Stage 2)",
            engine="Python Rule Engine (0% LLM Math)",
            model_name="Deterministic Python 3",
            duration_seconds=round(py_ms / 1000.0, 4),
            prompt_tokens=0,
            completion_tokens=0,
            total_tokens=0,
            note=f"Chạy trong {py_ms:.2f} ms • {len(python_checks)} phép kiểm định tất định",
        )
    )
    steps_telemetry.append(
        StepTelemetry(
            step_name="Bước 4: Đối chiếu BOQ, Soi bẫy & Soạn Ma trận (Stage 3)",
            engine="LLM Pro Model",
            model_name=llm_config["pro_model"],
            duration_seconds=round(s3_elapsed, 2),
            prompt_tokens=s3_p_tok,
            completion_tokens=s3_c_tok,
            total_tokens=s3_t_tok,
            note=f"Phát hiện {len(boq_gaps_raw)} lệch BOQ, {len(pro_findings_raw)} nhận định chuyên sâu",
        )
    )

    # Combine all findings cleanly
    all_findings: List[AuditFinding] = list(rule_findings)

    # Add real BOQ gap findings (blocking HITL)
    for g_idx, gap in enumerate(boq_gaps_raw):
        if not isinstance(gap, dict):
            continue
        p_num = gap.get("page")
        all_findings.append(
            AuditFinding(
                id=f"boq-gap-{g_idx}",
                code=f"BOQ-{g_idx + 1:02d}",
                title=str(gap.get("title") or "Lệch phạm vi giữa E-HSMT và BOQ"),
                severity="critical",
                engine="llm-pro",
                engine_label=f"{llm_config['pro_model']} • Đối chiếu E-HSMT ↔ BOQ",
                page_number=p_num if isinstance(p_num, int) else None,
                page_section=f"Trang {p_num} vs {boq_filename}" if p_num else f"E-HSMT vs {boq_filename}",
                quote=str(gap.get("quote") or ""),
                highlight_terms=[str(t).strip() for t in (gap.get("highlight_terms") or []) if str(t).strip()][:5],
                summary=str(gap.get("summary") or ""),
                business_impact=str(gap.get("business_impact") or "Nguy cơ phát sinh chi phí ngoài dự toán BOQ."),
                financial_risk_vnd=gap.get("estimated_risk_vnd"),
                is_hitl_blocking=True,
                clarification_question=gap.get("clarification_question"),
                clarification_recommendation=gap.get("clarification_recommendation"),
            )
        )

    # Add real Pro findings
    for p_idx, pf in enumerate(pro_findings_raw[:8]):
        if not isinstance(pf, dict):
            continue
        sev = str(pf.get("severity") or "warning")
        if sev not in ("critical", "warning", "pass"):
            sev = "warning"
        p_num = pf.get("page")
        all_findings.append(
            AuditFinding(
                id=f"pro-finding-{p_idx}",
                code=f"AUD-{p_idx + 1:02d}",
                title=str(pf.get("title") or "Phát hiện kiểm toán kỹ thuật"),
                severity=sev,  # type: ignore[arg-type]
                engine="llm-pro",
                engine_label=f"{llm_config['pro_model']} • Kiểm toán Chuyên sâu",
                page_number=p_num if isinstance(p_num, int) else None,
                page_section=f"Trang {p_num}" if p_num else "Phân tích E-HSMT",
                quote=str(pf.get("quote") or ""),
                highlight_terms=[str(t).strip() for t in (pf.get("highlight_terms") or []) if str(t).strip()][:5],
                summary=str(pf.get("summary") or ""),
                business_impact=str(pf.get("business_impact") or ""),
                is_hitl_blocking=(sev == "critical"),
                clarification_question=pf.get("clarification_question"),
                clarification_recommendation=pf.get("clarification_recommendation"),
            )
        )

    # Add Anti-Lock-in / Restrictive Clause Radar findings (Luật Đấu thầu 60/2026/QH16)
    for l_idx, lf in enumerate(anti_lockin_raw[:6]):
        if not isinstance(lf, dict):
            continue
        sev = str(lf.get("severity") or "warning")
        if sev not in ("critical", "warning"):
            sev = "warning"
        p_num = lf.get("page")
        all_findings.append(
            AuditFinding(
                id=f"lockin-{l_idx}",
                code=f"LCK-{l_idx + 1:02d}",
                title=str(lf.get("title") or "Dấu hiệu điều khoản hạn chế cạnh tranh / cài cắm"),
                severity=sev,  # type: ignore[arg-type]
                category="anti_lockin",
                engine="llm-pro",
                engine_label="Cờ Cài cắm • Luật Đấu thầu 60/2026",
                page_number=p_num if isinstance(p_num, int) else None,
                page_section=f"Trang {p_num} • Soi Cài cắm" if p_num else "Soi Điều khoản Cài cắm",
                quote=str(lf.get("quote") or ""),
                highlight_terms=[str(t).strip() for t in (lf.get("highlight_terms") or []) if str(t).strip()][:5],
                summary=str(lf.get("summary") or ""),
                business_impact=str(lf.get("business_impact") or "Có dấu hiệu hạn chế sự tham gia của nhà thầu theo Luật Đấu thầu 60/2026/QH16."),
                lockin_type=str(lf.get("lockin_type") or "Hạn chế cạnh tranh"),
                legal_basis=str(lf.get("legal_basis") or "Khoản 3 Điều 44 Luật Đấu thầu số 60/2026/QH16"),
                is_hitl_blocking=(sev == "critical"),
                clarification_question=lf.get("clarification_question"),
                clarification_recommendation=lf.get("clarification_recommendation"),
            )
        )

    # Add transparent OCR / Low-text Scan Guardrail findings (NEVER hallucinate!)
    if ocr_warning_pages:
        pages_preview = ", ".join(str(p) for p in ocr_warning_pages[:8])
        if len(ocr_warning_pages) > 8:
            pages_preview += f" (+{len(ocr_warning_pages) - 8} trang khác)"
        first_scan_page = ocr_warning_pages[0]
        all_findings.append(
            AuditFinding(
                id="ocr-guardrail-0",
                code="OCR-HITL",
                title=f"Phát hiện {len(ocr_warning_pages)} trang ảnh scan ít chữ (<40 ký tự) — Cần OCR / Kiểm tra mắt thường",
                severity="critical",
                engine="ocr-guardrail",
                engine_label="PyMuPDF Guardrail • Cần VNPT SmartReader OCR",
                page_number=first_scan_page,
                page_section=f"Trang scan: {pages_preview}",
                quote="",
                summary=(
                    f"Hệ thống trích xuất PDF phát hiện {len(ocr_warning_pages)} trang chứa ảnh nhưng có rất ít văn bản số hóa "
                    f"(Trang {pages_preview}). BidGuard AI từ chối tự suy đoán số liệu trên trang scan và yêu cầu kỹ sư kiểm tra trực tiếp trên PDF gốc."
                ),
                business_impact="Tránh bỏ sót bảng thông số kỹ thuật, phụ lục đóng dấu đỏ hoặc yêu cầu bắt buộc nằm trong ảnh scan.",
                is_hitl_blocking=True,
                clarification_question=f"Đề nghị Bên mời thầu cung cấp bản rõ nét hoặc xác nhận thông số kỹ thuật tại trang ảnh scan ({pages_preview}).",
                clarification_recommendation="Kỹ sư kiểm tra trực tiếp file PDF gốc và nhập xác nhận HITL trước khi xuất hồ sơ.",
            )
        )

    # Compliance matrix rows
    compliance_rows: List[ComplianceMatrixRow] = []
    for idx, cr in enumerate(s3_res.get("compliance_rows") or [], start=1):
        if not isinstance(cr, dict):
            continue
        st = str(cr.get("status") or "Cần làm rõ")
        if st not in ("Đạt", "Cần làm rõ", "Không đạt", "Chờ xác nhận OCR"):
            st = "Cần làm rõ"
        compliance_rows.append(
            ComplianceMatrixRow(
                stt=idx,
                category=str(cr.get("category") or f"Hạng mục {idx}"),
                page_ref=str(cr.get("page_ref") or "E-HSMT"),
                requirement=str(cr.get("requirement") or ""),
                contractor_response=str(cr.get("contractor_response") or ""),
                vault_evidence=str(cr.get("vault_evidence") or "Kho Năng lực nội bộ"),
                status=st,  # type: ignore[arg-type]
            )
        )

    # Dynamic Pre-Submission Checklist
    blocking_count = sum(1 for f in all_findings if f.is_hitl_blocking)
    checklist: List[ChecklistItem] = [
        ChecklistItem(
            id="CHK-01",
            title=f"Xử lý toàn bộ {blocking_count} mục Cờ Đỏ bắt buộc duyệt (HITL)",
            owner="Kỹ sư Presales / Chủ trì gói thầu",
            done=(blocking_count == 0),
            note="Mở khóa xuất Công văn làm rõ & Ma trận đáp ứng khi hoàn tất.",
        ),
        ChecklistItem(
            id="CHK-02",
            title="Rà soát & phát hành Công văn Yêu cầu Làm rõ E-HSMT (nếu có mâu thuẫn)",
            owner="Ban Pháp chế & Đấu thầu",
            done=False,
            note="Gửi lên Hệ thống mạng đấu thầu quốc gia trước hạn làm rõ E-HSMT.",
        ),
        ChecklistItem(
            id="CHK-03",
            title="Chuẩn bị Bảo lãnh dự thầu & Kiểm tra số liệu BCTC/Nhân sự trong Kho Năng lực",
            owner="Phòng Tài chính & Nhân sự",
            done=False,
            note="Đối chiếu chứng chỉ gốc còn hiệu lực tại ngày đóng thầu.",
        ),
        ChecklistItem(
            id="CHK-04",
            title="Trình Đại diện hợp pháp duyệt giá dự thầu cuối cùng & ký số VNPT-CA ngoài hệ thống",
            owner="Ban Giám đốc (Ngoài hệ thống AI)",
            done=False,
            note="BidGuard AI không tự chốt giá, không tự ký số và không tự nộp thầu.",
        ),
    ]

    # Real PII-masked initial audit logs
    raw_log_detail = (
        f"Tài liệu: {ehsmt_filename} ({len(pages)} trang)"
        + (f", BOQ: {boq_filename} ({len(boq_rows)} dòng)" if boq_filename else "")
        + f". Hồ sơ công ty: {vault.company_name or 'Chưa khai báo'}"
        + (f" (MST: {vault.tax_code})" if vault.tax_code else "")
        + "."
    )
    masked_detail, pii_count = mask_pii(raw_log_detail)

    # Also count PII masked in engineer list summary for telemetry transparency
    eng_pii_sample = " ".join(f"{e.full_name} {e.cccd}" for e in vault.engineers)
    _, extra_pii = mask_pii(eng_pii_sample)
    total_pii_masked = pii_count + extra_pii

    audit_logs = [
        AuditLogEntry(
            id=f"log-{uuid.uuid4().hex[:8]}",
            timestamp=now_iso(),
            actor="BidGuard Pipeline",
            role="Backend FastAPI + Python Rule Engine",
            action="Hoàn tất phân tích hồ sơ E-HSMT thật",
            target_item=metadata.bid_code or ehsmt_filename,
            detail=masked_detail,
        )
    ]

    total_prompt = s1_p_tok + s3_p_tok
    total_completion = s1_c_tok + s3_c_tok
    total_tokens = s1_t_tok + s3_t_tok
    total_duration = round(time.perf_counter() - total_t0 + parse_seconds, 2)

    telemetry = RunTelemetry(
        endpoint_url=llm_config["base_url"],
        fast_model=llm_config["fast_model"],
        pro_model=llm_config["pro_model"],
        total_duration_seconds=total_duration,
        total_prompt_tokens=total_prompt,
        total_completion_tokens=total_completion,
        total_tokens=total_tokens,
        python_rule_duration_ms=py_ms,
        pii_masked_count=total_pii_masked,
        steps=steps_telemetry,
    )

    executive_summary = str(s3_res.get("executive_summary") or "").strip()
    if not executive_summary:
        executive_summary = (
            f"Đã phân tích {len(pages)} trang của '{metadata.package_name}'. "
            f"Điểm Năng lực Thắng đạt {eligibility_score}/100, Điểm An toàn Lợi nhuận đạt {safety_score}/100 "
            f"với {blocking_count} mục Cờ Đỏ cần kỹ sư xác nhận HITL."
        )

    run = AnalysisRun(
        run_id=run_id,
        created_at=now_iso(),
        ehsmt_filename=ehsmt_filename,
        ehsmt_file_type="pdf" if ehsmt_file_type == "pdf" else "docx",
        has_pdf_preview=has_pdf_preview,
        boq_filename=boq_filename,
        metadata=metadata,
        executive_summary=executive_summary,
        eligibility_score=eligibility_score,
        safety_score=safety_score,
        base_eligibility_score=eligibility_score,
        quadrant=quadrant,  # type: ignore[arg-type]
        estimated_hidden_risk_vnd=hidden_risk_vnd,
        total_pages=len(pages),
        ocr_warning_pages=ocr_warning_pages,
        pages=pages,
        boq_rows=boq_rows,
        findings=all_findings,
        rubric_deductions=rubric_deductions,
        python_checks=python_checks,
        compliance_rows=compliance_rows,
        checklist=checklist,
        audit_logs=audit_logs,
        telemetry=telemetry,
    )
    return enrich_run_with_enterprise_checks(run, vault)
