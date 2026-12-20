from __future__ import annotations

import json
import os
import re
from datetime import date, datetime, timezone
from pathlib import Path
from typing import List, Optional, Tuple

from .models import (
    AnalysisRun,
    CapabilityVault,
    PersonnelAssignmentPatch,
    RunSummary,
    VaultEngineer,
    VaultFinancialYear,
    VaultKnowledgeBlock,
    VaultSimilarContract,
)

BACKEND_ROOT = Path(__file__).resolve().parent
_ENV_DATA_DIR = os.getenv("DATA_DIR", "").strip()
DATA_DIR = Path(_ENV_DATA_DIR).resolve() if _ENV_DATA_DIR else (BACKEND_ROOT / "data")
RUNS_DIR = DATA_DIR / "runs"
UPLOADS_DIR = DATA_DIR / "uploads"
VAULT_PATH = DATA_DIR / "vault.json"
RADAR_CACHE_PATH = DATA_DIR / "radar_cache.json"


def ensure_data_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)


def get_radar_cache_path() -> Path:
    """Resolve radar_cache.json relative to current DATA_DIR (respects test patches)."""
    return DATA_DIR / "radar_cache.json"


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def mask_pii(text: str) -> Tuple[str, int]:
    """Mask 12-digit Vietnamese CCCD, 10-13 digit MST/tax codes, and 10-digit mobile numbers."""
    if not text:
        return text, 0

    count = 0

    def _mask_cccd(m: re.Match[str]) -> str:
        nonlocal count
        count += 1
        return f"{m.group(1)}******"

    def _mask_mst(m: re.Match[str]) -> str:
        nonlocal count
        count += 1
        return f"{m.group(1)}{m.group(2)}****"

    def _mask_phone(m: re.Match[str]) -> str:
        nonlocal count
        count += 1
        return f"{m.group(1)}******"

    def _mask_salary(m: re.Match[str]) -> str:
        nonlocal count
        count += 1
        return f"{m.group(1)} [ĐÃ ẨN MỨC LƯƠNG]"

    masked = re.sub(r"\b(\d{6})\d{6}\b", _mask_cccd, text)
    masked = re.sub(r"(?i)(MST|Mã số thuế)([\s:]*\d{6})\d{4,7}\b", _mask_mst, masked)
    masked = re.sub(r"\b(0[35789]\d{2})\d{6}\b", _mask_phone, masked)
    masked = re.sub(
        r"(?i)(mức lương|lương tháng|lương cơ bản|thu nhập)[:\s]*[\d.,]+\s*(?:triệu|tr|tỷ|vnđ|vnd|đồng)?",
        _mask_salary,
        masked,
    )
    return masked, count


def compute_engineer_availability(eng: VaultEngineer, today_dt: Optional[date] = None) -> str:
    """Deterministic status: 'busy' | 'freeing_soon' (<=30 days) | 'available'."""
    today = today_dt or date.today()
    busy_until_raw = (eng.busy_until or "").strip()
    cur_proj = (eng.current_project or "").strip()
    busy_dt: Optional[date] = None
    if busy_until_raw:
        m = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", busy_until_raw)
        if m:
            try:
                busy_dt = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
            except ValueError:
                busy_dt = None

    if busy_dt is not None:
        days_left = (busy_dt - today).days
        if days_left < 0:
            return "available"
        if days_left <= 30:
            return "freeing_soon"
        return "busy"
    if cur_proj:
        return "busy"
    return "available"


def _enrich_vault_availability(vault: CapabilityVault) -> CapabilityVault:
    for eng in vault.engineers:
        eng.availability_status = compute_engineer_availability(eng)  # type: ignore[assignment]
    # Provide clean default IT sectors for legacy sample profile on read without mutating disk
    if not vault.business_sectors and vault.is_sample_profile:
        vault.business_sectors = ["CNTT & Phần mềm", "Chuyển đổi số", "Thiết bị mạng"]
    return vault


def load_vault() -> CapabilityVault:
    ensure_data_dirs()
    if not VAULT_PATH.exists():
        return CapabilityVault()
    try:
        raw = json.loads(VAULT_PATH.read_text(encoding="utf-8"))
        return _enrich_vault_availability(CapabilityVault.model_validate(raw))
    except Exception:
        return CapabilityVault()


def save_vault(vault: CapabilityVault) -> CapabilityVault:
    ensure_data_dirs()
    vault.updated_at = now_iso()
    _enrich_vault_availability(vault)
    VAULT_PATH.write_text(
        vault.model_dump_json(indent=2),
        encoding="utf-8",
    )
    return vault


def update_personnel_assignment(
    person_id: str, patch: PersonnelAssignmentPatch
) -> Optional[CapabilityVault]:
    vault = load_vault()
    target = next((e for e in vault.engineers if e.id == person_id), None)
    if target is None:
        return None

    target_name_key = (target.full_name or "").strip().lower()
    for eng in vault.engineers:
        if eng.id == person_id or (
            target_name_key and (eng.full_name or "").strip().lower() == target_name_key
        ):
            if patch.release_to_available:
                eng.current_project = ""
                eng.project_code = ""
                eng.busy_from = None
                eng.busy_until = None
                eng.allocation_pct = 0
                eng.notes = ""
            else:
                eng.current_project = (patch.current_project or "").strip()
                eng.project_code = (patch.project_code or "").strip()
                eng.busy_from = (patch.busy_from or "").strip() or None
                eng.busy_until = (patch.busy_until or "").strip() or None
                eng.allocation_pct = max(0, min(100, int(patch.allocation_pct)))
                eng.notes = (patch.notes or "").strip()

    return save_vault(vault)


def clear_vault() -> CapabilityVault:
    ensure_data_dirs()
    empty = CapabilityVault(updated_at=now_iso())
    VAULT_PATH.write_text(empty.model_dump_json(indent=2), encoding="utf-8")
    return empty


def reset_all_user_data() -> dict:
    """
    Wipe all company/staff/run/upload data cleanly while preserving directory .gitkeep files
    and leaving live Radar cache untouched.
    """
    ensure_data_dirs()
    deleted_runs = 0
    deleted_uploads = 0
    vault_removed = False

    if VAULT_PATH.exists():
        VAULT_PATH.unlink()
        vault_removed = True

    for fp in RUNS_DIR.iterdir():
        if fp.name == ".gitkeep":
            continue
        if fp.is_file():
            fp.unlink()
            deleted_runs += 1

    for fp in UPLOADS_DIR.iterdir():
        if fp.name == ".gitkeep":
            continue
        if fp.is_file():
            fp.unlink()
            deleted_uploads += 1

    return {
        "ok": True,
        "vault_removed": vault_removed,
        "deleted_runs": deleted_runs,
        "deleted_uploads": deleted_uploads,
        "vault": CapabilityVault().model_dump(),
        "message": "Đã đặt lại toàn bộ Hồ sơ Doanh nghiệp, Nhân sự và Lịch sử thẩm định về trạng thái trống (giữ nguyên Radar gói thầu trực tiếp).",
    }


def create_editable_test_vault() -> CapabilityVault:
    """Explicitly labeled editable test profile created ONLY when user clicks the test-profile button."""
    vault = CapabilityVault(
        company_name="Doanh nghiệp Công nghệ Số (Hồ sơ giả định để test)",
        tax_code="0106829104",
        credit_limit_vnd=35_000_000_000,
        iso_certifications="Chứng nhận Hệ thống Quản lý Chất lượng & Bảo mật (Mẫu test)",
        business_sectors=["CNTT & Phần mềm", "Chuyển đổi số", "Thiết bị mạng"],
        is_sample_profile=True,
        updated_at=now_iso(),
        engineers=[
            VaultEngineer(
                id="eng-test-1",
                full_name="Nguyễn Văn A (Mẫu test)",
                role="Kỹ sư trưởng An toàn thông tin",
                cccd="001088******",
                salary_vnd=45_000_000,
                certificate_name="Chứng chỉ Bảo mật Hệ thống (Mẫu 1)",
                cert_code="CERT-TEST-01",
                issue_date="2023-12-18",
                expiry_date="2026-12-18",
                experience_years=10,
            ),
            VaultEngineer(
                id="eng-test-2",
                full_name="Trần Minh B (Mẫu test — Dự phòng)",
                role="Kỹ sư trưởng An toàn thông tin",
                cccd="001092******",
                salary_vnd=42_000_000,
                certificate_name="Chứng chỉ Bảo mật Hệ thống (Mẫu 1)",
                cert_code="CERT-TEST-02",
                issue_date="2025-11-30",
                expiry_date="2028-11-30",
                experience_years=9,
            ),
            VaultEngineer(
                id="eng-test-3",
                full_name="Phạm Thị C (Mẫu test)",
                role="Giám đốc Dự án",
                cccd="034187******",
                salary_vnd=52_000_000,
                certificate_name="Chứng chỉ Quản lý Dự án (Mẫu 2)",
                cert_code="CERT-TEST-03",
                issue_date="2024-05-14",
                expiry_date="2027-05-14",
                experience_years=12,
                current_project="Dự án Nền tảng Dữ liệu Tỉnh X (Mẫu test)",
                busy_until="2027-06-30",
            ),
        ],
        financials=[
            VaultFinancialYear(
                year=2023,
                revenue_vnd=68_200_000_000,
                net_worth_vnd=41_500_000_000,
                profit_after_tax_vnd=5_800_000_000,
                audit_firm="Đơn vị kiểm toán độc lập (Mẫu test)",
            ),
            VaultFinancialYear(
                year=2024,
                revenue_vnd=71_500_000_000,
                net_worth_vnd=46_200_000_000,
                profit_after_tax_vnd=6_400_000_000,
                audit_firm="Đơn vị kiểm toán độc lập (Mẫu test)",
            ),
            VaultFinancialYear(
                year=2025,
                revenue_vnd=76_300_000_000,
                net_worth_vnd=52_800_000_000,
                profit_after_tax_vnd=7_200_000_000,
                audit_firm="Đơn vị kiểm toán độc lập (Mẫu test)",
            ),
        ],
        similar_contracts=[
            VaultSimilarContract(
                id="ct-test-1",
                contract_code="HĐ-TEST-2024/01",
                project_name="Triển khai Hệ thống CNTT & Nền tảng Dữ liệu dùng chung (Hồ sơ test)",
                client="Cơ quan Nhà nước cấp Tỉnh (Mẫu test)",
                value_vnd=26_400_000_000,
                completion_date="2024-11-15",
                domain="CNTT / Chuyển đổi số / Y tế số",
                certificate_status="Đã nghiệm thu hoàn thành",
            ),
            VaultSimilarContract(
                id="ct-test-2",
                contract_code="HĐ-TEST-2025/02",
                project_name="Cung cấp Phần mềm Chuyên ngành & Tích hợp Liên thông (Hồ sơ test)",
                client="Đơn vị Sự nghiệp Công lập (Mẫu test)",
                value_vnd=28_100_000_000,
                completion_date="2025-08-20",
                domain="CNTT / Phần mềm / Hạ tầng",
                certificate_status="Đã nghiệm thu đưa vào sử dụng",
                status="completed",
                remaining_value_vnd=0,
            ),
            VaultSimilarContract(
                id="ct-test-3",
                contract_code="HĐ-TEST-2026/03",
                project_name="Triển khai Hạ tầng Hệ thống đang thực hiện dở dang (Hồ sơ test)",
                client="Ban Quản lý Dự án Tỉnh Y (Mẫu test)",
                value_vnd=52_000_000_000,
                completion_date="2027-09-30",
                domain="Hạ tầng / Tích hợp hệ thống",
                certificate_status="Đang thực hiện dở dang",
                status="ongoing",
                remaining_value_vnd=38_000_000_000,
            ),
        ],
        knowledge_blocks=[
            VaultKnowledgeBlock(
                id="kb-test-1",
                title="Cam kết An toàn thông tin Cấp độ 3 & Tuân thủ NĐ 13/2023/NĐ-CP",
                category="Bảo mật & Tuân thủ",
                excerpt="Mã hóa dữ liệu AES-256, truyền tải TLS 1.3, tách vùng mạng DMZ/DB và che giấu PII tự động cho nhật ký kiểm toán.",
                last_updated="2026-12-01",
            )
        ],
    )
    return save_vault(vault)


def save_run(run: AnalysisRun) -> AnalysisRun:
    ensure_data_dirs()
    path = RUNS_DIR / f"{run.run_id}.json"
    path.write_text(run.model_dump_json(indent=2), encoding="utf-8")
    return run


def load_run(run_id: str) -> Optional[AnalysisRun]:
    ensure_data_dirs()
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", run_id)
    path = RUNS_DIR / f"{safe_id}.json"
    if not path.exists():
        return None
    raw = json.loads(path.read_text(encoding="utf-8"))
    return AnalysisRun.model_validate(raw)


def delete_run(run_id: str) -> bool:
    ensure_data_dirs()
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", run_id)
    run_path = RUNS_DIR / f"{safe_id}.json"
    existed = False
    if run_path.exists():
        run_path.unlink()
        existed = True
    for ext in ("pdf", "docx", "xlsx"):
        up = UPLOADS_DIR / f"{safe_id}.{ext}"
        if up.exists():
            up.unlink()
    return existed


def save_uploaded_file(run_id: str, ext: str, content: bytes) -> Path:
    ensure_data_dirs()
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", run_id)
    safe_ext = re.sub(r"[^a-zA-Z0-9]", "", ext.lower())
    target = UPLOADS_DIR / f"{safe_id}.{safe_ext}"
    target.write_bytes(content)
    return target


def get_uploaded_pdf_path(run_id: str) -> Optional[Path]:
    ensure_data_dirs()
    safe_id = re.sub(r"[^a-zA-Z0-9_-]", "", run_id)
    path = UPLOADS_DIR / f"{safe_id}.pdf"
    return path if path.exists() else None


def find_run_by_bid_code(bid_code: str) -> Optional[AnalysisRun]:
    """Find the most recent saved AnalysisRun matching a bid_code (case-insensitive)."""
    ensure_data_dirs()
    target = (bid_code or "").strip().upper()
    if not target:
        return None
    for path in sorted(RUNS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            run_code = str((raw.get("metadata") or {}).get("bid_code") or "").strip().upper()
            if run_code == target:
                return AnalysisRun.model_validate(raw)
        except Exception:
            continue
    return None


def list_run_summaries() -> List[RunSummary]:
    ensure_data_dirs()
    summaries: List[RunSummary] = []
    for path in sorted(RUNS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            run = AnalysisRun.model_validate(json.loads(path.read_text(encoding="utf-8")))
            blocking = [f for f in run.findings if f.is_hitl_blocking]
            resolved = [f for f in blocking if f.resolved]
            summaries.append(
                RunSummary(
                    run_id=run.run_id,
                    created_at=run.created_at,
                    ehsmt_filename=run.ehsmt_filename,
                    boq_filename=run.boq_filename,
                    package_name=run.metadata.package_name,
                    bid_code=run.metadata.bid_code,
                    procuring_entity=run.metadata.procuring_entity,
                    estimated_price_vnd=run.metadata.estimated_price_vnd,
                    closing_date=run.metadata.closing_date,
                    eligibility_score=run.eligibility_score,
                    safety_score=run.safety_score,
                    quadrant=run.quadrant,
                    hitl_resolved=len(resolved),
                    hitl_total=len(blocking),
                    total_pages=run.total_pages,
                    total_tokens=run.telemetry.total_tokens,
                    total_duration_seconds=run.telemetry.total_duration_seconds,
                    executive_summary=run.executive_summary,
                )
            )
        except Exception:
            continue
    return summaries
