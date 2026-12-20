from __future__ import annotations

import re
import time
import unicodedata
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple

from .models import (
    AnalysisRun,
    AuditFinding,
    CapabilityVault,
    FinanceSimulationResult,
    PythonRuleCheckSummary,
    RubricDeduction,
)
from .finance_engine import build_default_assumptions, simulate_finance


def parse_flexible_date(raw: Optional[str]) -> Optional[date]:
    if not raw:
        return None
    s = str(raw).strip()
    if not s:
        return None
    # Try ISO YYYY-MM-DD
    m_iso = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", s)
    if m_iso:
        try:
            return date(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)))
        except ValueError:
            pass
    # Try DD/MM/YYYY or DD-MM-YYYY
    m_vn = re.search(r"(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})", s)
    if m_vn:
        try:
            return date(int(m_vn.group(3)), int(m_vn.group(2)), int(m_vn.group(1)))
        except ValueError:
            pass
    return None


def fmt_vnd_dots(vnd: float) -> str:
    return f"{round(vnd):,}".replace(",", ".")


def fmt_vnd_words(vnd: float) -> str:
    sign = "-" if vnd < 0 else ""
    abs_val = round(abs(vnd))
    if abs_val == 0:
        return "0 đồng"
    if abs_val < 1_000:
        return f"{sign}{abs_val} đồng"
    ty = abs_val // 1_000_000_000
    trieu = (abs_val % 1_000_000_000) // 1_000_000
    nghin = (abs_val % 1_000_000) // 1_000
    parts: List[str] = []
    if ty > 0:
        parts.append(f"{fmt_vnd_dots(ty)} tỷ")
    if trieu > 0:
        parts.append(f"{trieu} triệu")
    if nghin > 0 and ty == 0:
        parts.append(f"{nghin} nghìn")
    return f"{sign}{' '.join(parts)}" if parts else f"{sign}{fmt_vnd_dots(abs_val)} đồng"


def fmt_bln(vnd: float) -> str:
    if abs(vnd) >= 1_000_000:
        return f"{fmt_vnd_dots(vnd)} VNĐ ({fmt_vnd_words(vnd)})"
    return f"{fmt_vnd_dots(vnd)} VNĐ"


def _norm_vn(text: str) -> str:
    """Accent-insensitive lowercase normalization for dynamic certificate matching."""
    s = unicodedata.normalize("NFD", (text or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return s.replace("đ", "d").strip()


def _iter_engineer_certs(eng: Any) -> List[Tuple[str, str]]:
    """Return list of (cert_name, expiry_date) across both flat field and certificates array."""
    out: List[Tuple[str, str]] = []
    if getattr(eng, "certificate_name", ""):
        out.append((eng.certificate_name, eng.expiry_date or ""))
    for c in getattr(eng, "certificates", []) or []:
        if c.cert_name and not any(
            _norm_vn(c.cert_name) == _norm_vn(existing[0]) and (c.expiry_date or "") == existing[1]
            for existing in out
        ):
            out.append((c.cert_name, c.expiry_date or ""))
    return out


def compute_quadrant(eligibility: int, safety: int) -> str:
    if eligibility >= 50 and safety >= 50:
        return "GO"
    if eligibility >= 50 and safety < 50:
        return "WARN_TRAP"
    if eligibility < 50 and safety >= 50:
        return "CONSORTIUM"
    return "NO_GO"


def run_deterministic_rules(
    extracted: Dict[str, Any],
    vault: CapabilityVault,
    closing_date_str: str,
    boq_gaps: List[Dict[str, Any]],
    has_boq: bool,
) -> Tuple[
    List[AuditFinding],
    List[PythonRuleCheckSummary],
    List[RubricDeduction],
    int,
    int,
    str,
    float,
    float,
]:
    """
    Pure Python deterministic rule engine (0% LLM math).
    Returns: (findings, python_checks, rubric_deductions, eligibility_score, safety_score, quadrant, hidden_risk_vnd, duration_ms)
    """
    t0 = time.perf_counter()

    findings: List[AuditFinding] = []
    python_checks: List[PythonRuleCheckSummary] = []
    rubric_deductions: List[RubricDeduction] = []

    eligibility = 100
    closing_dt = parse_flexible_date(closing_date_str) or date.today()

    elig_data = extracted.get("eligibility") or {}
    meta_data = extracted.get("metadata") or {}
    contract_data = extracted.get("contract_risks") or {}

    # ------------------------------------------------------------------
    # RULE 1: 3-Year Average Revenue Check
    # ------------------------------------------------------------------
    min_rev = elig_data.get("min_avg_revenue_3y_vnd")
    min_rev_page = elig_data.get("min_avg_revenue_page")
    min_rev_quote = elig_data.get("min_avg_revenue_quote") or ""
    if min_rev is not None:
        try:
            min_rev = float(min_rev)
        except (TypeError, ValueError):
            min_rev = None

    sorted_fin = sorted(vault.financials, key=lambda f: f.year, reverse=True)[:3]
    if min_rev and min_rev > 0:
        if sorted_fin:
            revs = [f.revenue_vnd for f in sorted_fin]
            avg_rev = sum(revs) / len(revs)
            revs_bln = ", ".join(f"{r / 1e9:.1f}" for r in reversed(revs))
            if avg_rev >= min_rev:
                formula = f"avg({revs_bln}) = {fmt_bln(avg_rev)} >= {fmt_bln(min_rev)} => PASS"
                f_id = "rule-revenue"
                findings.append(
                    AuditFinding(
                        id=f_id,
                        code="RULE-REV",
                        title=f"Doanh thu bình quân {len(revs)} năm đạt yêu cầu E-HSMT",
                        severity="pass",
                        engine="python-rule",
                        engine_label="Python Rule Engine • 0% LLM Math",
                        page_number=min_rev_page,
                        page_section=f"Trang {min_rev_page}" if min_rev_page else "Tiêu chuẩn Tài chính",
                        quote=min_rev_quote,
                        highlight_terms=["doanh thu", "bình quân", fmt_vnd_dots(min_rev)],
                        summary=f"Doanh thu bình quân trong Kho Năng lực đạt {fmt_bln(avg_rev)}, vượt yêu cầu tối thiểu {fmt_bln(min_rev)}.",
                        business_impact="Đạt điều kiện năng lực tài chính theo công thức tính toán tất định.",
                        formula=formula,
                        is_hitl_blocking=False,
                    )
                )
                python_checks.append(
                    PythonRuleCheckSummary(
                        id="chk-rev",
                        title="Doanh thu bình quân 3 năm",
                        status="PASS",
                        formula=formula,
                        source_note=f"Trang {min_rev_page} vs BCTC Kho Năng lực" if min_rev_page else "E-HSMT vs BCTC Kho Năng lực",
                        finding_id=f_id,
                    )
                )
            else:
                shortfall = min_rev - avg_rev
                eligibility -= 28
                formula = f"avg({revs_bln}) = {fmt_bln(avg_rev)} < {fmt_bln(min_rev)} => FAIL (Thiếu {fmt_bln(shortfall)})"
                f_id = "rule-revenue"
                findings.append(
                    AuditFinding(
                        id=f_id,
                        code="RULE-REV",
                        title=f"Không đạt yêu cầu doanh thu bình quân 3 năm (Thiếu {fmt_bln(shortfall)})",
                        severity="critical",
                        engine="python-rule",
                        engine_label="Python Rule Engine • 0% LLM Math",
                        page_number=min_rev_page,
                        page_section=f"Trang {min_rev_page}" if min_rev_page else "Tiêu chuẩn Tài chính",
                        quote=min_rev_quote,
                        highlight_terms=["doanh thu", "bình quân", fmt_vnd_dots(min_rev)],
                        summary=f"E-HSMT yêu cầu doanh thu bình quân tối thiểu {fmt_bln(min_rev)}, nhưng Kho Năng lực chỉ đạt {fmt_bln(avg_rev)}.",
                        business_impact="Rớt tư cách năng lực tài chính nếu dự thầu độc lập. Cần phương án Liên danh để cộng gộp doanh thu.",
                        formula=formula,
                        is_hitl_blocking=True,
                        clarification_question=None,
                    )
                )
                python_checks.append(
                    PythonRuleCheckSummary(
                        id="chk-rev",
                        title="Doanh thu bình quân 3 năm",
                        status="FAIL",
                        formula=formula,
                        source_note=f"Trang {min_rev_page} vs BCTC Kho Năng lực" if min_rev_page else "E-HSMT vs BCTC Kho Năng lực",
                        finding_id=f_id,
                    )
                )
        else:
            eligibility -= 18
            formula = f"vault.financials = [] vs min_required = {fmt_bln(min_rev)} => UNKNOWN (Chưa nhập BCTC)"
            f_id = "rule-revenue"
            findings.append(
                AuditFinding(
                    id=f_id,
                    code="RULE-REV",
                    title="Chưa có dữ liệu BCTC 3 năm trong Kho Năng lực để đối chiếu",
                    severity="warning",
                    engine="python-rule",
                    engine_label="Python Rule Engine • 0% LLM Math",
                    page_number=min_rev_page,
                    page_section=f"Trang {min_rev_page}" if min_rev_page else "Tiêu chuẩn Tài chính",
                    quote=min_rev_quote,
                    summary=f"E-HSMT yêu cầu doanh thu bình quân >= {fmt_bln(min_rev)}, nhưng Kho Năng lực hiện chưa có dữ liệu tài chính 3 năm.",
                    business_impact="Cần cập nhật BCTC vào Kho Năng lực để hệ thống xác nhận tự động.",
                    formula=formula,
                    is_hitl_blocking=False,
                )
            )
            python_checks.append(
                PythonRuleCheckSummary(
                    id="chk-rev",
                    title="Doanh thu bình quân 3 năm",
                    status="UNKNOWN",
                    formula=formula,
                    source_note="Cần bổ sung BCTC trong Kho Năng lực",
                    finding_id=f_id,
                )
            )
    else:
        python_checks.append(
            PythonRuleCheckSummary(
                id="chk-rev",
                title="Doanh thu bình quân 3 năm",
                status="UNKNOWN",
                formula="E-HSMT không nêu rõ ngưỡng doanh thu bằng số hoặc chưa trích xuất được",
                source_note="Kiểm tra thủ công Chương III",
            )
        )

    # ------------------------------------------------------------------
    # RULE 2: Similar Contracts Check
    # ------------------------------------------------------------------
    req_ct_val = elig_data.get("similar_contract_min_value_vnd")
    req_ct_count = elig_data.get("similar_contract_count")
    req_ct_page = elig_data.get("similar_contract_page")
    req_ct_quote = elig_data.get("similar_contract_quote") or ""
    if req_ct_val is not None:
        try:
            req_ct_val = float(req_ct_val)
        except (TypeError, ValueError):
            req_ct_val = None
    if req_ct_count is not None:
        try:
            req_ct_count = int(req_ct_count)
        except (TypeError, ValueError):
            req_ct_count = 1
    elif req_ct_val:
        req_ct_count = 1

    if req_ct_val and req_ct_val > 0:
        qualifying = [c for c in vault.similar_contracts if c.value_vnd >= req_ct_val]
        if len(qualifying) >= (req_ct_count or 1):
            max_val = max(c.value_vnd for c in qualifying)
            formula = f"count(contracts >= {fmt_bln(req_ct_val)}) = {len(qualifying)} >= {req_ct_count} (Max: {fmt_bln(max_val)}) => PASS"
            f_id = "rule-contracts"
            findings.append(
                AuditFinding(
                    id=f_id,
                    code="RULE-CT",
                    title=f"Đạt yêu cầu hợp đồng tương tự ({len(qualifying)}/{req_ct_count} HĐ đạt ngưỡng)",
                    severity="pass",
                    engine="python-rule",
                    engine_label="Python Rule Engine • 0% LLM Math",
                    page_number=req_ct_page,
                    page_section=f"Trang {req_ct_page}" if req_ct_page else "Kinh nghiệm HĐ tương tự",
                    quote=req_ct_quote,
                    highlight_terms=["hợp đồng tương tự", fmt_vnd_dots(req_ct_val)],
                    summary=f"Kho Năng lực có {len(qualifying)} hợp đồng >= {fmt_bln(req_ct_val)}, đáp ứng yêu cầu tối thiểu {req_ct_count} hợp đồng.",
                    business_impact="Đủ điều kiện kinh nghiệm hợp đồng tương tự.",
                    formula=formula,
                    is_hitl_blocking=False,
                )
            )
            python_checks.append(
                PythonRuleCheckSummary(
                    id="chk-ct",
                    title="Hợp đồng tương tự",
                    status="PASS",
                    formula=formula,
                    source_note=f"Trang {req_ct_page} vs Kho HĐ" if req_ct_page else "E-HSMT vs Kho HĐ",
                    finding_id=f_id,
                )
            )
        else:
            eligibility -= 25
            formula = f"count(contracts >= {fmt_bln(req_ct_val)}) = {len(qualifying)} < {req_ct_count} => FAIL"
            f_id = "rule-contracts"
            findings.append(
                AuditFinding(
                    id=f_id,
                    code="RULE-CT",
                    title=f"Thiếu hợp đồng tương tự đạt ngưỡng ({len(qualifying)}/{req_ct_count} HĐ >= {fmt_bln(req_ct_val)})",
                    severity="critical",
                    engine="python-rule",
                    engine_label="Python Rule Engine • 0% LLM Math",
                    page_number=req_ct_page,
                    page_section=f"Trang {req_ct_page}" if req_ct_page else "Kinh nghiệm HĐ tương tự",
                    quote=req_ct_quote,
                    highlight_terms=["hợp đồng tương tự", fmt_vnd_dots(req_ct_val)],
                    summary=f"E-HSMT yêu cầu tối thiểu {req_ct_count} HĐ giá trị >= {fmt_bln(req_ct_val)}, nhưng Kho Năng lực chỉ tìm thấy {len(qualifying)} HĐ đạt ngưỡng.",
                    business_impact="Nguy cơ không đạt năng lực kinh nghiệm nếu dự thầu độc lập — cần bổ sung HĐ vào Kho hoặc Liên danh.",
                    formula=formula,
                    is_hitl_blocking=True,
                )
            )
            python_checks.append(
                PythonRuleCheckSummary(
                    id="chk-ct",
                    title="Hợp đồng tương tự",
                    status="FAIL",
                    formula=formula,
                    source_note=f"Trang {req_ct_page} vs Kho HĐ" if req_ct_page else "E-HSMT vs Kho HĐ",
                    finding_id=f_id,
                )
            )
    else:
        python_checks.append(
            PythonRuleCheckSummary(
                id="chk-ct",
                title="Hợp đồng tương tự",
                status="UNKNOWN",
                formula="E-HSMT không nêu rõ ngưỡng giá trị HĐ tương tự hoặc chưa trích xuất được",
                source_note="Kiểm tra thủ công Chương III",
            )
        )

    # ------------------------------------------------------------------
    # RULE 3: Key Personnel Certificate Expiry vs Bid Closing Date
    # ------------------------------------------------------------------
    req_certs = elig_data.get("required_certs") or []
    cert_check_recorded = False

    if vault.engineers:
        expired_engineers = []
        valid_engineers = []
        for eng in vault.engineers:
            exp_dt = parse_flexible_date(eng.expiry_date)
            if exp_dt:
                delta = (exp_dt - closing_dt).days
                if delta < 0:
                    expired_engineers.append((eng, exp_dt, delta))
                else:
                    valid_engineers.append((eng, exp_dt, delta))

        # Match required certs first if extracted
        matched_any_req = False
        for idx, rc in enumerate(req_certs[:5]):
            cert_kw = str(rc.get("cert_name") or "").strip()
            rc_page = rc.get("page")
            rc_quote = rc.get("quote") or ""
            if not cert_kw:
                continue
            matched_any_req = True
            kw_tokens = [t for t in re.split(r"[/,\s;()]+", _norm_vn(cert_kw)) if len(t) >= 2]

            matching_engs = []
            for eng in vault.engineers:
                eng_certs = _iter_engineer_certs(eng)
                haystack = _norm_vn(f"{eng.role} " + " ".join(c[0] for c in eng_certs))
                if any(tok in haystack for tok in kw_tokens):
                    matching_engs.append(eng)
            if not matching_engs:
                eligibility -= 15
                f_id = f"rule-cert-{idx}"
                formula = f"vault.find('{cert_kw}') => 0 nhân sự phù hợp => FAIL"
                findings.append(
                    AuditFinding(
                        id=f_id,
                        code=f"RULE-HR{idx+1}",
                        title=f"Chưa tìm thấy nhân sự có chứng chỉ '{cert_kw}' trong Kho Năng lực",
                        severity="critical",
                        engine="python-rule",
                        engine_label="Python Rule Engine • 0% LLM Math",
                        page_number=rc_page,
                        page_section=f"Trang {rc_page}" if rc_page else "Nhân sự chủ chốt",
                        quote=rc_quote,
                        highlight_terms=[cert_kw, "nhân sự chủ chốt", "chứng chỉ"],
                        summary=f"E-HSMT yêu cầu nhân sự có chứng chỉ '{cert_kw}' nhưng Kho Năng lực hiện chưa có hồ sơ khớp.",
                        business_impact="Nguy cơ không đạt tiêu chuẩn nhân sự chủ chốt vòng kỹ thuật.",
                        formula=formula,
                        is_hitl_blocking=True,
                    )
                )
                if not cert_check_recorded:
                    python_checks.append(
                        PythonRuleCheckSummary(
                            id="chk-cert",
                            title=f"Chứng chỉ nhân sự ({cert_kw})",
                            status="FAIL",
                            formula=formula,
                            source_note=f"Trang {rc_page} vs Kho Nhân sự" if rc_page else "Kho Nhân sự",
                            finding_id=f_id,
                        )
                    )
                    cert_check_recorded = True
            else:
                # Check if primary matched engineer is expired before closing_dt
                first_eng = matching_engs[0]
                first_exp = parse_flexible_date(first_eng.expiry_date)
                valid_alt = next(
                    (
                        e
                        for e in matching_engs
                        if (parse_flexible_date(e.expiry_date) or date(2099, 1, 1)) >= closing_dt
                    ),
                    None,
                )
                if first_exp and first_exp < closing_dt:
                    delta = (first_exp - closing_dt).days
                    eligibility -= 14
                    f_id = f"rule-cert-{idx}"
                    formula = f"cert_expiry ({first_exp.isoformat()}) < bid_closing ({closing_dt.isoformat()}) => FAIL ({delta} ngày)"
                    findings.append(
                        AuditFinding(
                            id=f_id,
                            code=f"RULE-HR{idx+1}",
                            title=f"Chứng chỉ {first_eng.certificate_name} của {first_eng.full_name} hết hạn trước đóng thầu ({delta} ngày)",
                            severity="critical",
                            engine="python-rule",
                            engine_label="Python Rule Engine • 0% LLM Math",
                            page_number=rc_page,
                            page_section=f"Trang {rc_page}" if rc_page else "Nhân sự chủ chốt",
                            quote=rc_quote,
                            highlight_terms=[cert_kw, first_eng.certificate_name, "nhân sự chủ chốt", "chứng chỉ"],
                            summary=f"Nhân sự {first_eng.full_name} có chứng chỉ {first_eng.certificate_name} hết hạn ngày {first_exp.isoformat()}, trước hạn đóng thầu {closing_dt.isoformat()}.",
                            business_impact="Rớt tư cách nhân sự chủ chốt nếu không thay thế bằng nhân sự còn hạn.",
                            formula=formula,
                            is_hitl_blocking=True,
                            suggested_replacement_engineer_id=valid_alt.id if valid_alt else None,
                            suggested_replacement_label=(
                                f"Thay bằng {valid_alt.full_name} ({valid_alt.certificate_name}, hạn {valid_alt.expiry_date})"
                                if valid_alt
                                else None
                            ),
                        )
                    )
                    if not cert_check_recorded:
                        python_checks.append(
                            PythonRuleCheckSummary(
                                id="chk-cert",
                                title=f"Hạn chứng chỉ ({first_eng.certificate_name})",
                                status="FAIL",
                                formula=formula,
                                source_note=f"{first_eng.full_name} vs hạn {closing_dt.isoformat()}",
                                finding_id=f_id,
                            )
                        )
                        cert_check_recorded = True
                elif first_exp:
                    delta = (first_exp - closing_dt).days
                    f_id = f"rule-cert-{idx}"
                    formula = f"cert_expiry ({first_exp.isoformat()}) >= bid_closing ({closing_dt.isoformat()}) => PASS (+{delta} ngày)"
                    findings.append(
                        AuditFinding(
                            id=f_id,
                            code=f"RULE-HR{idx+1}",
                            title=f"Nhân sự {first_eng.full_name} ({first_eng.certificate_name}) còn hiệu lực (+{delta} ngày)",
                            severity="pass",
                            engine="python-rule",
                            engine_label="Python Rule Engine • 0% LLM Math",
                            page_number=rc_page,
                            page_section=f"Trang {rc_page}" if rc_page else "Nhân sự chủ chốt",
                            quote=rc_quote,
                            highlight_terms=[cert_kw, first_eng.certificate_name, "nhân sự chủ chốt"],
                            summary=f"Chứng chỉ {first_eng.certificate_name} còn hiệu lực đến {first_exp.isoformat()}, hợp lệ tại ngày đóng thầu {closing_dt.isoformat()}.",
                            business_impact="Đạt yêu cầu nhân sự chủ chốt.",
                            formula=formula,
                            is_hitl_blocking=False,
                        )
                    )
                    if not cert_check_recorded:
                        python_checks.append(
                            PythonRuleCheckSummary(
                                id="chk-cert",
                                title=f"Hạn chứng chỉ ({first_eng.certificate_name})",
                                status="PASS",
                                formula=formula,
                                source_note=f"{first_eng.full_name} vs hạn {closing_dt.isoformat()}",
                                finding_id=f_id,
                            )
                        )
                        cert_check_recorded = True

        # Even if E-HSMT did not list specific cert names, always audit expiring certs in Vault vs closing date!
        if not matched_any_req and expired_engineers:
            eng, exp_dt, delta = expired_engineers[0]
            valid_alt = next(
                (e for e, _, _ in valid_engineers if e.certificate_name.lower() == eng.certificate_name.lower()),
                None,
            )
            eligibility -= 12
            f_id = "rule-cert-vault"
            formula = f"cert_expiry ({exp_dt.isoformat()}) < bid_closing ({closing_dt.isoformat()}) => FAIL ({delta} ngày)"
            findings.append(
                AuditFinding(
                    id=f_id,
                    code="RULE-HR1",
                    title=f"Cảnh báo nhân sự Kho năng lực hết hạn chứng chỉ: {eng.full_name} ({eng.certificate_name})",
                    severity="critical",
                    engine="python-rule",
                    engine_label="Python Rule Engine • 0% LLM Math",
                    page_number=None,
                    page_section="Kiểm tra hạn chứng chỉ Kho Năng lực",
                    summary=f"Chứng chỉ {eng.certificate_name} của {eng.full_name} hết hạn ngày {exp_dt.isoformat()} (trước ngày đóng thầu {closing_dt.isoformat()} là {abs(delta)} ngày).",
                    business_impact="Không được đưa nhân sự này vào E-HSDT để tránh bị loại tư cách kỹ thuật.",
                    formula=formula,
                    is_hitl_blocking=True,
                    suggested_replacement_engineer_id=valid_alt.id if valid_alt else None,
                    suggested_replacement_label=(
                        f"Thay bằng {valid_alt.full_name} ({valid_alt.certificate_name}, hạn {valid_alt.expiry_date})"
                        if valid_alt
                        else None
                    ),
                )
            )
            python_checks.append(
                PythonRuleCheckSummary(
                    id="chk-cert",
                    title=f"Hạn chứng chỉ ({eng.certificate_name})",
                    status="FAIL",
                    formula=formula,
                    source_note=f"{eng.full_name} vs hạn {closing_dt.isoformat()}",
                    finding_id=f_id,
                )
            )
            cert_check_recorded = True

    if not cert_check_recorded:
        if vault.engineers:
            formula = f"Kiểm tra {len(vault.engineers)} nhân sự trong Kho vs hạn {closing_dt.isoformat()} => 0 chứng chỉ hết hạn"
            python_checks.append(
                PythonRuleCheckSummary(
                    id="chk-cert",
                    title="Hạn chứng chỉ nhân sự chủ chốt",
                    status="PASS",
                    formula=formula,
                    source_note="Kho Nhân sự nội bộ",
                )
            )
        else:
            python_checks.append(
                PythonRuleCheckSummary(
                    id="chk-cert",
                    title="Hạn chứng chỉ nhân sự chủ chốt",
                    status="UNKNOWN",
                    formula="vault.engineers = [] => Chưa có dữ liệu nhân sự trong Kho",
                    source_note="Cần bổ sung nhân sự trong Kho Năng lực",
                )
            )

    # ------------------------------------------------------------------
    # FINANCIAL SAFETY RUBRIC (Explainable Weighted Deductions from 100)
    # ------------------------------------------------------------------
    safety = 100
    hidden_risk_vnd = 0.0

    is_lump_sum_long = bool(contract_data.get("is_lump_sum_long_term"))
    duration_months = meta_data.get("duration_months")
    contract_type = str(meta_data.get("contract_type") or "").lower()
    if not is_lump_sum_long and ("trọn gói" in contract_type) and duration_months and int(duration_months) >= 12:
        is_lump_sum_long = True

    contract_page = contract_data.get("page")
    contract_quote = contract_data.get("quote") or ""

    if is_lump_sum_long:
        ded = 18
        safety -= ded
        rubric_deductions.append(
            RubricDeduction(
                id="rubric-lumpsum",
                label=f"Hợp đồng trọn gói dài hạn ({duration_months or '≥12'} tháng), rủi ro trượt giá thiết bị/nhân công",
                citation_page=contract_page,
                finding_id="risk-contract",
                base_deduction=ded,
                current_deduction=ded,
                mitigation_label="Kích hoạt phương án Liên danh / dự phòng trượt giá",
                mitigation_delta=12,
            )
        )

    adv_pct = contract_data.get("advance_payment_pct")
    if adv_pct is not None:
        try:
            adv_pct = float(adv_pct)
        except (TypeError, ValueError):
            adv_pct = None

    if adv_pct is not None and adv_pct == 0:
        ded = 20
        safety -= ded
        rubric_deductions.append(
            RubricDeduction(
                id="rubric-advance",
                label="Tỷ lệ tạm ứng 0% (rủi ro đứt gãy dòng tiền lưu động trong thời gian triển khai)",
                citation_page=contract_page,
                finding_id="risk-contract",
                base_deduction=ded,
                current_deduction=ded,
                mitigation_label="Đưa kiến nghị tạm ứng 20% vào Công văn làm rõ",
                mitigation_delta=16,
            )
        )
    elif adv_pct is not None and 0 < adv_pct < 15:
        ded = 10
        safety -= ded
        rubric_deductions.append(
            RubricDeduction(
                id="rubric-advance",
                label=f"Tỷ lệ tạm ứng thấp ({adv_pct:.0f}% < 15%), áp lực vốn lưu động",
                citation_page=contract_page,
                finding_id="risk-contract",
                base_deduction=ded,
                current_deduction=ded,
                mitigation_label="Kiến nghị điều chỉnh mốc thanh toán theo giai đoạn",
                mitigation_delta=8,
            )
        )

    penalty_desc = str(contract_data.get("penalty_rate_desc") or "").strip()
    if contract_data.get("high_penalty_risk") or (
        penalty_desc and any(tok in penalty_desc.lower() for tok in ("0,2%", "0.2%", "0,5%", "0.5%", "12%", "15%"))
    ):
        ded = 10
        safety -= ded
        rubric_deductions.append(
            RubricDeduction(
                id="rubric-penalty",
                label=f"Điều khoản phạt tiến độ/vi phạm cao ({penalty_desc or 'vượt mức thông lệ'})",
                citation_page=contract_page,
                finding_id="risk-contract",
                base_deduction=ded,
                current_deduction=ded,
                mitigation_label="Rà soát tiến độ & bổ sung điều khoản bất khả kháng",
                mitigation_delta=6,
            )
        )

    # Contract finding summary if any contract rubric deductions triggered
    if rubric_deductions:
        findings.append(
            AuditFinding(
                id="risk-contract",
                code="RISK-CT",
                title="Rủi ro điều khoản Hợp đồng & Dòng tiền phát hiện từ E-HSMT",
                severity="warning",
                engine="python-rule",
                engine_label="Python Rubric Engine • Định lượng",
                page_number=contract_page,
                page_section=f"Trang {contract_page}" if contract_page else "Điều kiện Hợp đồng",
                quote=contract_quote,
                highlight_terms=[
                    t
                    for t in [
                        "tạm ứng",
                        "trọn gói",
                        "phạt",
                        penalty_desc if penalty_desc else "",
                        "thanh toán",
                    ]
                    if t
                ],
                summary=(
                    f"Phát hiện {len(rubric_deductions)} yếu tố bất lợi dòng tiền/thương mại: "
                    + "; ".join(d.label for d in rubric_deductions)
                    + "."
                ),
                business_impact="Nguy cơ chi phí vốn vay & phạt tiến độ ăn mòn biên lợi nhuận ròng (Winner's Curse).",
                is_hitl_blocking=False,
                clarification_question="Đề nghị Bên mời thầu làm rõ tỷ lệ tạm ứng, tiến độ thanh toán từng giai đoạn và cơ chế điều chỉnh giá hợp đồng.",
                clarification_recommendation="Kiến nghị bổ sung tạm ứng tối thiểu 20% và thanh toán theo mốc nghiệm thu giai đoạn.",
            )
        )

    # BOQ Gaps / Warranty deductions
    if boq_gaps:
        for g_idx, gap in enumerate(boq_gaps):
            est = gap.get("estimated_risk_vnd")
            if est:
                try:
                    hidden_risk_vnd += float(est)
                except (TypeError, ValueError):
                    pass
        ded = min(24, 14 + 4 * max(0, len(boq_gaps) - 1))
        safety -= ded
        first_gap_page = boq_gaps[0].get("page")
        rubric_deductions.append(
            RubricDeduction(
                id="rubric-boq-gap",
                label=f"Lệch phạm vi E-HSMT ↔ BOQ ({len(boq_gaps)} hạng mục có nguy cơ bỏ sót dự toán)",
                citation_page=first_gap_page,
                finding_id="boq-gap-0",
                base_deduction=ded,
                current_deduction=ded,
                mitigation_label="Đưa vào Công văn làm rõ & cộng dự phòng vào phương án giá",
                mitigation_delta=ded,
            )
        )
    else:
        warranty_m = contract_data.get("warranty_months")
        if warranty_m is not None:
            try:
                warranty_m = int(warranty_m)
            except (TypeError, ValueError):
                warranty_m = None
        if warranty_m and warranty_m >= 24 and not has_boq:
            ded = 10
            safety -= ded
            rubric_deductions.append(
                RubricDeduction(
                    id="rubric-warranty-noboq",
                    label=f"Yêu cầu bảo hành dài ({warranty_m} tháng) nhưng chưa tải BOQ (.xlsx) để đối chiếu chi phí",
                    citation_page=contract_page,
                    finding_id="risk-contract" if rubric_deductions else None,
                    base_deduction=ded,
                    current_deduction=ded,
                    mitigation_label="Đã kiểm tra đủ chi phí bảo hành trong dự toán nội bộ",
                    mitigation_delta=8,
                )
            )

    eligibility = max(0, min(100, eligibility))
    safety = max(0, min(100, safety))
    quadrant = compute_quadrant(eligibility, safety)
    duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return (
        findings,
        python_checks,
        rubric_deductions,
        eligibility,
        safety,
        quadrant,
        hidden_risk_vnd,
        duration_ms,
    )


def enrich_run_with_enterprise_checks(
    run: AnalysisRun,
    vault: CapabilityVault,
    other_active_project_names: Optional[List[str]] = None,
) -> AnalysisRun:
    """
    Backwards-compatible deterministic Python enrichment for BOTH new and existing saved runs:
    1. Ensures finance_simulation is computed (P&L, S-Curve, 3-Scenario Stress Test, Break-even Floor).
    2. Computes Net Financial Capacity (Anti-Overtrading): Credit Limit - 15% Ongoing Remaining Value
       vs Peak Cash Deficit.
    3. Detects Cross-Bid Key Personnel Conflict (busy_until > bid_closing_date or active project overlap).
    """
    # 1. Compute / refresh Finance Simulation
    if run.finance_simulation is None:
        default_assumptions = build_default_assumptions(run, vault)
        sim = simulate_finance(default_assumptions, vault)
        run.finance_simulation = sim
    else:
        sim = run.finance_simulation

    peak_deficit = float(sim.peak_cash_deficit_vnd or 0)
    est_price = float(run.metadata.estimated_price_vnd or sim.assumptions.revenue_vnd or 0)
    ehsmt_fin_req = round(est_price * 0.15)  # standard 15% liquid financial resource benchmark
    required_liquidity = max(ehsmt_fin_req, peak_deficit)

    # 2. Net Financial Capacity (Anti-Overtrading)
    ongoing_contracts = [c for c in vault.similar_contracts if c.status == "ongoing" and c.remaining_value_vnd > 0]
    ongoing_remaining_sum = sum(float(c.remaining_value_vnd or 0) for c in ongoing_contracts)
    ongoing_commitment = round(ongoing_remaining_sum * 0.15)
    credit_limit = float(vault.credit_limit_vnd or 0)
    net_finance = round(credit_limit - ongoing_commitment)

    overtrading_check: PythonRuleCheckSummary
    overtrading_finding: Optional[AuditFinding] = None

    if credit_limit <= 0:
        overtrading_check = PythonRuleCheckSummary(
            id="chk-overtrading",
            title="Năng lực Tài chính Ròng (Chống Overtrading)",
            status="UNKNOWN",
            formula=(
                f"Chưa khai báo Hạn mức tín dụng vs Đỉnh âm dòng tiền {fmt_bln(peak_deficit)} "
                f"(Tháng {sim.peak_deficit_month})"
            ),
            source_note="Bổ sung Hạn mức tín dụng trong Hồ sơ Năng lực",
        )
    elif net_finance < required_liquidity:
        shortfall = required_liquidity - net_finance
        formula = (
            f"NetFinance ({fmt_bln(credit_limit)} - {fmt_bln(ongoing_commitment)} "
            f"[15%×{fmt_bln(ongoing_remaining_sum)}] = {fmt_bln(net_finance)}) "
            f"< Cần thiết ({fmt_bln(required_liquidity)}) => OVERTRADING (Thiếu {fmt_bln(shortfall)})"
        )
        overtrading_check = PythonRuleCheckSummary(
            id="chk-overtrading",
            title="Năng lực Tài chính Ròng (Chống Overtrading)",
            status="FAIL",
            formula=formula,
            source_note=f"Hạn mức trừ {len(ongoing_contracts)} HĐ đang làm vs Đỉnh âm Tháng {sim.peak_deficit_month}",
            finding_id="rule-overtrading",
        )
        overtrading_finding = AuditFinding(
            id="rule-overtrading",
            code="OVT-01",
            title=f"Cảnh báo Overtrading: Năng lực Tài chính Ròng thiếu {fmt_bln(shortfall)} so với Đỉnh âm dòng tiền",
            severity="critical",
            category="overtrading",
            engine="python-rule",
            engine_label="Python Rule Engine • Chống Overtrading",
            page_number=None,
            page_section="Đối chiếu Năng lực Tài chính Ròng (Hồ sơ Năng lực ↔ Dòng tiền S-Curve)",
            summary=(
                f"Hạn mức tín dụng khả dụng ({fmt_bln(credit_limit)}) sau khi trừ nghĩa vụ tài chính "
                f"15% cho {len(ongoing_contracts)} hợp đồng đang thực hiện dở dang ({fmt_bln(ongoing_commitment)}) "
                f"chỉ còn {fmt_bln(net_finance)}, nhỏ hơn Đỉnh âm dòng tiền dự kiến ({fmt_bln(peak_deficit)} tại Tháng {sim.peak_deficit_month})."
            ),
            business_impact="Nguy cơ mất thanh khoản cục bộ (Overtrading) khi triển khai song song nhiều dự án. Khuyến nghị: LIÊN DANH CHIA SẺ VỐN hoặc bổ sung hạn mức ngân hàng.",
            formula=formula,
            financial_risk_vnd=shortfall,
            is_hitl_blocking=True,
            clarification_question="Đề nghị Bên mời thầu xem xét bổ sung điều khoản tạm ứng hoặc chia đợt thanh toán theo tiến độ để giảm áp lực dòng tiền.",
            clarification_recommendation="Kích hoạt phương án Liên danh chia sẻ vốn hoặc nâng hạn mức tín dụng bảo lãnh trước khi nộp thầu.",
        )
    else:
        formula = (
            f"NetFinance ({fmt_bln(credit_limit)} - {fmt_bln(ongoing_commitment)} = {fmt_bln(net_finance)}) "
            f">= Yêu cầu ({fmt_bln(required_liquidity)}) => PASS"
        )
        overtrading_check = PythonRuleCheckSummary(
            id="chk-overtrading",
            title="Năng lực Tài chính Ròng (Chống Overtrading)",
            status="PASS",
            formula=formula,
            source_note=f"Đủ thanh khoản phủ Đỉnh âm Tháng {sim.peak_deficit_month} ({fmt_bln(peak_deficit)})",
        )

    # 3. Cross-Bid Key Personnel Conflict Detection
    closing_dt = parse_flexible_date(run.metadata.closing_date)
    busy_conflicts = []
    available_pool = []
    for eng in vault.engineers:
        busy_dt = parse_flexible_date(eng.busy_until)
        exp_dt = parse_flexible_date(eng.expiry_date)
        is_cert_valid = not (exp_dt and closing_dt and exp_dt < closing_dt)
        is_busy = False
        if busy_dt and closing_dt and busy_dt > closing_dt:
            is_busy = True
        elif busy_dt and not closing_dt and busy_dt > date.today():
            is_busy = True
        elif eng.current_project.strip() and not busy_dt:
            is_busy = True

        if is_busy:
            busy_conflicts.append((eng, busy_dt))
        elif is_cert_valid:
            available_pool.append(eng)

    conflict_finding: Optional[AuditFinding] = None
    if busy_conflicts:
        eng, busy_dt = busy_conflicts[0]
        alt = next(
            (
                a
                for a in available_pool
                if _norm_vn(a.role) == _norm_vn(eng.role)
                or (_norm_vn(a.certificate_name) and _norm_vn(a.certificate_name) == _norm_vn(eng.certificate_name))
            ),
            available_pool[0] if available_pool else None,
        )
        closing_label = closing_dt.isoformat() if closing_dt else date.today().isoformat()
        busy_label = busy_dt.isoformat() if busy_dt else "Đang huy động"
        c_formula = f"busy_until ({busy_label}) > bid_closing ({closing_label}) => CONFLICT ({eng.current_project or 'Dự án đang triển khai'})"
        conflict_finding = AuditFinding(
            id="rule-personnel-conflict",
            code="HR-CONF",
            title=f"Trùng lặp Nhân sự Chủ chốt: {eng.full_name} đang huy động tại '{eng.current_project or 'dự án khác'}'",
            severity="critical",
            category="personnel_conflict",
            engine="python-rule",
            engine_label="Python Rule Engine • Kiểm tra Trùng lặp Chéo",
            page_number=None,
            page_section="Đối chiếu Lịch huy động Nhân sự trong Hồ sơ Năng lực",
            summary=(
                f"Nhân sự {eng.full_name} ({eng.role or 'Nhân sự chủ chốt'}) đang được huy động tại "
                f"'{eng.current_project or 'dự án đang thực hiện'}' đến ngày {busy_label}, chồng lấn thời gian "
                f"với gói thầu hiện tại (đóng thầu {closing_label})."
            ),
            business_impact="Nguy cơ bị loại thầu do kê khai trùng lặp nhân sự chủ chốt đang thực hiện hợp đồng khác theo Luật Đấu thầu.",
            formula=c_formula,
            is_hitl_blocking=True,
            suggested_replacement_engineer_id=alt.id if alt else None,
            suggested_replacement_label=(
                f"Đổi sang nhân sự trống lịch: {alt.full_name} ({alt.role or alt.certificate_name})"
                if alt
                else None
            ),
        )

    # Merge dynamic checks cleanly into run.python_checks (keep 4-item deterministic strip!)
    existing_checks = [c for c in run.python_checks if c.id != "chk-overtrading"]
    # Update cert check title if conflict detected
    if conflict_finding:
        cert_idx = next((i for i, c in enumerate(existing_checks) if c.id == "chk-cert"), None)
        if cert_idx is not None and existing_checks[cert_idx].status == "PASS":
            existing_checks[cert_idx] = PythonRuleCheckSummary(
                id="chk-cert",
                title="Nhân sự chủ chốt (Chứng chỉ & Trùng lịch)",
                status="FAIL",
                formula=conflict_finding.formula or "",
                source_note=f"Trùng lịch: {busy_conflicts[0][0].full_name}",
                finding_id="rule-personnel-conflict",
            )
    # Insert Overtrading as item #3 (right after Revenue & Similar Contracts)
    insert_pos = min(2, len(existing_checks))
    existing_checks.insert(insert_pos, overtrading_check)
    run.python_checks = existing_checks[:4]

    # Merge dynamic findings without overwriting user's resolved state if already present
    existing_by_id = {f.id: f for f in run.findings}
    next_findings = [
        f
        for f in run.findings
        if f.id not in ("rule-overtrading", "rule-personnel-conflict")
    ]
    if overtrading_finding:
        prev = existing_by_id.get("rule-overtrading")
        if prev and prev.resolved:
            overtrading_finding.resolved = True
            overtrading_finding.resolved_at = prev.resolved_at
            overtrading_finding.resolved_by = prev.resolved_by
            overtrading_finding.resolution_note = prev.resolution_note
            overtrading_finding.in_clarification = prev.in_clarification
        elif run.quadrant != "NO_GO":
            # Shift Decision Command quadrant to CONSORTIUM (LIÊN DANH) when unresolved Overtrading exists
            run.quadrant = "CONSORTIUM"
        next_findings.insert(0, overtrading_finding)
    if conflict_finding:
        prev = existing_by_id.get("rule-personnel-conflict")
        if prev and prev.resolved:
            conflict_finding.resolved = True
            conflict_finding.resolved_at = prev.resolved_at
            conflict_finding.resolved_by = prev.resolved_by
            conflict_finding.resolution_note = prev.resolution_note
        next_findings.insert(0, conflict_finding)

    run.findings = next_findings
    _ = other_active_project_names  # reserved for future multi-run assignment tracking
    return run
