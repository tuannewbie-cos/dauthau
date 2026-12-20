from __future__ import annotations

import asyncio
import hmac
import json
import os
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import Body, FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response

from openai import OpenAI
from . import storage as storage_mod
from .finance_engine import auto_optimize_bid, build_default_assumptions, simulate_finance
from .llm_pipeline import (
    LlmConfigurationError,
    execute_real_pipeline,
    format_llm_error,
    resolve_llm_config,
)
from .models import (
    AnalysisRun,
    AutoOptimizeResult,
    CapabilityVault,
    FinanceAssumptions,
    PersonnelAssignmentPatch,
    RadarDeepAuditResponse,
    RadarFeedResponse,
    RadarLookupRequest,
    RadarTenderReportResponse,
    RunPatchRequest,
)
from .parsers import parse_boq_xlsx_bytes, parse_docx_bytes, parse_pdf_bytes
from .radar_service import (
    MuasamcongUnavailableError,
    auto_optimize_radar_tender,
    build_instant_tender_report,
    build_radar_feed_response,
    get_cached_radar_state_only,
    import_real_tenders_from_file,
    lookup_radar_tender,
    open_radar_tender_deep_audit,
    sync_radar_feed,
)
from .rule_engine import enrich_run_with_enterprise_checks
from .vault_excel import generate_empty_vault_template_xlsx, parse_vault_spreadsheets
from .storage import (
    clear_vault,
    create_editable_test_vault,
    delete_run,
    ensure_data_dirs,
    get_uploaded_pdf_path,
    list_run_summaries,
    load_run,
    load_vault,
    mask_pii,
    reset_all_user_data,
    save_run,
    save_uploaded_file,
    save_vault,
    update_personnel_assignment,
)

# Load ./backend/.env strictly inside project directory
ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ENV_PATH)


def _detect_llm_provider(base_url: str) -> str:
    u = (base_url or "").lower()
    if "openai.com" in u:
        return "OpenAI"
    if "googleapis.com" in u:
        return "Gemini"
    if "vnpt" in u:
        return "VNPT AI Gateway"
    if "openrouter" in u:
        return "OpenRouter"
    if "groq" in u:
        return "Groq"
    return "AI Gateway"


def _get_configured_access_pin() -> str:
    return (os.getenv("APP_ACCESS_PIN") or "").strip()


def _verify_access_pin(x_access_pin: Optional[str]) -> None:
    expected = _get_configured_access_pin()
    if not expected:
        return
    provided = (x_access_pin or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=401,
            detail="Mã PIN truy cập không hợp lệ hoặc chưa được nhập. Vui lòng nhập mã PIN để sử dụng tính năng AI.",
        )


_QUOTA_LOCK = threading.Lock()


def _get_daily_llm_quota() -> int:
    raw = (os.getenv("DAILY_LLM_QUOTA") or "30").strip()
    try:
        return max(0, int(raw))
    except ValueError:
        return 30


def _quota_file_path() -> Path:
    ensure_data_dirs()
    return storage_mod.DATA_DIR / "usage_quota.json"


def _utc_today_str() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def _read_daily_llm_usage() -> Dict[str, Any]:
    today = _utc_today_str()
    path = _quota_file_path()
    try:
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("date_utc") == today:
                return {"date_utc": today, "count": max(0, int(data.get("count", 0)))}
    except Exception:
        pass
    return {"date_utc": today, "count": 0}


def _check_and_consume_daily_llm_quota() -> Dict[str, int]:
    """Enforce DAILY_LLM_QUOTA per UTC day on paid LLM calls (never blocks free Python endpoints)."""
    limit = _get_daily_llm_quota()
    if limit <= 0:
        return {"used": 0, "limit": 0}
    with _QUOTA_LOCK:
        usage = _read_daily_llm_usage()
        used = int(usage["count"])
        if used >= limit:
            raise HTTPException(
                status_code=429,
                detail=(
                    f"Hệ thống đã chạm hạn mức bảo vệ chi phí AI trong ngày ({used}/{limit} lượt phân tích LLM theo ngày UTC). "
                    "Các tính năng Radar Quốc gia, Báo cáo Tương thích, S-Curve & Tối ưu Phương án Python vẫn hoạt động bình thường không giới hạn; "
                    "vui lòng thử lại vào ngày mai (UTC) hoặc liên hệ quản trị viên."
                ),
            )
        next_count = used + 1
        path = _quota_file_path()
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(
                {
                    "date_utc": usage["date_utc"],
                    "count": next_count,
                    "updated_at": datetime.now(timezone.utc).isoformat(),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
        tmp.replace(path)
        return {"used": next_count, "limit": limit}


def _parse_allowed_origins() -> List[str]:
    raw = (os.getenv("ALLOWED_ORIGINS") or "").strip()
    if not raw:
        return []
    return [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]


async def _radar_background_poller(stop_event: asyncio.Event) -> None:
    try:
        poll_minutes = float(os.getenv("RADAR_POLL_MINUTES", "10") or "10")
    except ValueError:
        poll_minutes = 10.0
    interval_sec = max(60.0, poll_minutes * 60.0)

    # Non-blocking initial live sync shortly after cold start so fresh cloud volumes populate immediately
    try:
        await asyncio.wait_for(stop_event.wait(), timeout=1.5)
        return
    except asyncio.TimeoutError:
        pass

    while not stop_event.is_set():
        try:
            await sync_radar_feed(max_pages=8)
        except Exception:
            pass
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval_sec)
        except asyncio.TimeoutError:
            continue


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_data_dirs()
    stop_event = asyncio.Event()
    poller_task: Optional[asyncio.Task] = None
    if os.getenv("DISABLE_RADAR_POLLER", "").strip().lower() not in ("1", "true", "yes"):
        poller_task = asyncio.create_task(_radar_background_poller(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        if poller_task is not None:
            poller_task.cancel()
            try:
                await poller_task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="BidGuard AI Backend", version="2.2.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_parse_allowed_origins(),
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$|^https://.*\.vercel\.app$",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def get_health():
    cfg = resolve_llm_config()
    server_configured = bool(cfg["api_key"])
    usage = _read_daily_llm_usage()
    return {
        "status": "ok",
        "env_configured": server_configured,
        "server_llm_configured": server_configured,
        "server_llm_provider": _detect_llm_provider(cfg["base_url"]) if server_configured else "",
        "pin_required": bool(_get_configured_access_pin()),
        "daily_llm_quota": _get_daily_llm_quota(),
        "daily_llm_used": usage["count"],
        "default_base_url": cfg["base_url"],
        "default_fast_model": cfg["fast_model"],
        "default_pro_model": cfg["pro_model"],
    }


@app.post("/api/verify-pin")
def api_verify_pin(x_access_pin: Optional[str] = Header(None)):
    _verify_access_pin(x_access_pin)
    return {"ok": True, "pin_required": bool(_get_configured_access_pin())}


@app.post("/api/test-llm")
def api_test_llm(
    x_llm_base_url: Optional[str] = Header(None),
    x_llm_api_key: Optional[str] = Header(None),
    x_llm_fast_model: Optional[str] = Header(None),
    x_llm_pro_model: Optional[str] = Header(None),
    x_access_pin: Optional[str] = Header(None),
):
    _verify_access_pin(x_access_pin)
    cfg = resolve_llm_config(
        override_base_url=x_llm_base_url,
        override_api_key=x_llm_api_key,
        override_fast_model=x_llm_fast_model,
        override_pro_model=x_llm_pro_model,
    )
    if not cfg["api_key"]:
        raise HTTPException(
            status_code=400,
            detail="Vui lòng nhập API Key trước khi kiểm tra kết nối.",
        )

    t0 = time.perf_counter()
    try:
        client = OpenAI(
            api_key=cfg["api_key"],
            base_url=cfg["base_url"],
            timeout=25.0,
        )
        resp = client.chat.completions.create(
            model=cfg["fast_model"],
            max_tokens=8,
            temperature=0,
            messages=[{"role": "user", "content": "Trả lời ngắn gọn: OK"}],
        )
        latency_ms = round((time.perf_counter() - t0) * 1000.0)
        reply = (resp.choices[0].message.content or "OK").strip()
        return {
            "ok": True,
            "model": cfg["fast_model"],
            "base_url": cfg["base_url"],
            "latency_ms": latency_ms,
            "reply": reply,
        }
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=format_llm_error(exc, cfg["base_url"], cfg["fast_model"]),
        ) from exc


# ------------------------------------------------------------------
# NATIONAL PROCUREMENT RADAR (muasamcong.mof.gov.vn)
# ------------------------------------------------------------------
@app.get("/api/radar/tenders", response_model=RadarFeedResponse)
async def api_get_radar_tenders(
    page: int = Query(1, ge=1, description="Số trang (bắt đầu từ 1)"),
    page_size: int = Query(15, ge=1, le=100, description="Số gói mỗi trang (10 | 15 | 25 | 50)"),
    q: str = Query("", description="Từ khóa tìm kiếm (tên gói, chủ đầu tư, mã IB...)"),
    sector: str = Query("", description="Lĩnh vực (Hàng hóa, Phi tư vấn, Tư vấn, Xây lắp)"),
    verdict: str = Query("all", description="all | GO | CẢNH BÁO | LIÊN DANH | NO-GO"),
    flag_filter: str = Query("all", description="all | red_flags | yellow_flags | no_red_flags"),
    sort_by: str = Query("score_desc", description="score_desc | closing_asc | price_desc | newest"),
    match_company_sector: bool = Query(False, description="Chỉ hiện gói đúng lĩnh vực kinh doanh cốt lõi của công ty"),
    min_price_ty: Optional[float] = Query(None, description="Giá tối thiểu (tỷ VNĐ)"),
    max_price_ty: Optional[float] = Query(None, description="Giá tối đa (tỷ VNĐ)"),
    status: str = Query("", description="Trạng thái mời thầu"),
    score_filter: str = Query("all", description="Legacy filter: all | go | red_flags | consortium"),
):
    vault = load_vault()
    cache_state = get_cached_radar_state_only()
    # Auto-sync once on cold start when no real tenders are cached yet (never creates fake data!)
    if not cache_state.get("tenders") and os.getenv("DISABLE_RADAR_AUTO_SYNC", "").strip() != "1":
        cache_state = await sync_radar_feed(max_pages=6)
    return build_radar_feed_response(
        vault=vault,
        cache_state=cache_state,
        q=q,
        sector=sector,
        min_price_ty=min_price_ty,
        max_price_ty=max_price_ty,
        status=status,
        score_filter=score_filter,
        verdict=verdict,
        flag_filter=flag_filter,
        sort_by=sort_by,
        match_company_sector=match_company_sector,
        page=page,
        page_size=page_size,
    )


@app.post("/api/radar/sync", response_model=RadarFeedResponse)
async def api_sync_radar(
    keyword: str = Query("", description="Từ khóa quét e-GP"),
    sector: str = Query("", description="Lĩnh vực quét e-GP"),
    max_pages: int = Query(8, ge=1, le=20, description="Số trang quét e-GP (6=nhanh ~60, 12=mở rộng ~120, 20=sâu ~200)"),
    page_size: int = Query(15, ge=1, le=100),
):
    vault = load_vault()
    cache_state = await sync_radar_feed(keyword=keyword, sector=sector, max_pages=max_pages)
    return build_radar_feed_response(vault=vault, cache_state=cache_state, page=1, page_size=page_size)


@app.post("/api/radar/import-file", response_model=RadarFeedResponse)
async def api_import_radar_file(file: UploadFile = File(...)):
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Tệp danh sách gói thầu rỗng.")
    try:
        _, cache_state = import_real_tenders_from_file(file.filename or "egp_export.xlsx", raw)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    vault = load_vault()
    return build_radar_feed_response(vault=vault, cache_state=cache_state, page=1, page_size=15)


@app.get("/api/radar/tenders/{bid_code}/report", response_model=RadarTenderReportResponse)
def api_get_radar_tender_report(bid_code: str):
    vault = load_vault()
    report = build_instant_tender_report(bid_code=bid_code, vault=vault)
    if report is None:
        raise HTTPException(
            status_code=404,
            detail=f"Không tìm thấy gói thầu '{bid_code}' trong bộ nhớ Radar.",
        )
    return report


@app.post("/api/radar/tenders/{bid_code}/simulate", response_model=RadarTenderReportResponse)
def api_simulate_radar_tender(bid_code: str, assumptions: FinanceAssumptions):
    vault = load_vault()
    report = build_instant_tender_report(
        bid_code=bid_code,
        vault=vault,
        custom_assumptions=assumptions,
    )
    if report is None:
        raise HTTPException(
            status_code=404,
            detail=f"Không tìm thấy gói thầu '{bid_code}' trong bộ nhớ Radar.",
        )
    return report


@app.post("/api/radar/tenders/{bid_code}/auto-optimize", response_model=AutoOptimizeResult)
def api_auto_optimize_radar_tender(
    bid_code: str,
    assumptions: Optional[FinanceAssumptions] = Body(default=None),
):
    """1-click pure-Python auto-optimizer (0 LLM tokens, never consumes DAILY_LLM_QUOTA)."""
    vault = load_vault()
    result = auto_optimize_radar_tender(
        bid_code=bid_code,
        vault=vault,
        custom_assumptions=assumptions,
    )
    if result is None:
        raise HTTPException(
            status_code=404,
            detail=f"Không tìm thấy gói thầu '{bid_code}' trong bộ nhớ Radar.",
        )
    return result


@app.post("/api/radar/lookup")
async def api_lookup_radar(payload: RadarLookupRequest):
    vault = load_vault()
    try:
        tender, sync_source, sync_message = await lookup_radar_tender(
            query=payload.query,
            vault=vault,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    cache_state = get_cached_radar_state_only()
    feed = build_radar_feed_response(vault=vault, cache_state=cache_state)
    return {
        "tender": tender,
        "sync_source": sync_source,
        "sync_message": sync_message,
        "feed": feed,
    }


@app.post("/api/radar/tenders/{bid_code}/open-deep-audit", response_model=RadarDeepAuditResponse)
async def api_open_radar_deep_audit(
    bid_code: str,
    x_llm_base_url: Optional[str] = Header(None),
    x_llm_api_key: Optional[str] = Header(None),
    x_llm_fast_model: Optional[str] = Header(None),
    x_llm_pro_model: Optional[str] = Header(None),
    x_access_pin: Optional[str] = Header(None),
):
    _verify_access_pin(x_access_pin)
    vault = load_vault()
    llm_cfg = resolve_llm_config(
        override_base_url=x_llm_base_url,
        override_api_key=x_llm_api_key,
        override_fast_model=x_llm_fast_model,
        override_pro_model=x_llm_pro_model,
    )
    def _quota_guarded_pipeline(*args: Any, **kwargs: Any):
        _check_and_consume_daily_llm_quota()
        return execute_real_pipeline(*args, **kwargs)

    try:
        return await open_radar_tender_deep_audit(
            bid_code=bid_code,
            vault=vault,
            llm_config=llm_cfg,
            execute_pipeline_fn=_quota_guarded_pipeline,
        )
    except MuasamcongUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


# ------------------------------------------------------------------
# CAPABILITY VAULT CRUD (./backend/data/vault.json)
# ------------------------------------------------------------------
@app.get("/api/vault", response_model=CapabilityVault)
def api_get_vault():
    return load_vault()


@app.put("/api/vault", response_model=CapabilityVault)
def api_put_vault(vault: CapabilityVault):
    return save_vault(vault)


@app.post("/api/vault/seed-test", response_model=CapabilityVault)
def api_seed_test_vault():
    return create_editable_test_vault()


@app.delete("/api/vault", response_model=CapabilityVault)
def api_clear_vault():
    return clear_vault()


@app.post("/api/admin/reset-data")
def api_admin_reset_data(x_access_pin: Optional[str] = Header(None)):
    """Protected admin utility to reset vault.json, runs/*, and uploads/* without touching live Radar."""
    _verify_access_pin(x_access_pin)
    return reset_all_user_data()


@app.patch("/api/vault/personnel/{person_id}/assignment", response_model=CapabilityVault)
def api_patch_personnel_assignment(person_id: str, patch: PersonnelAssignmentPatch):
    updated = update_personnel_assignment(person_id, patch)
    if updated is None:
        raise HTTPException(
            status_code=404,
            detail=f"Không tìm thấy nhân sự mã '{person_id}' trong Kho Năng lực.",
        )
    return updated


@app.post("/api/vault/import-excel")
async def api_import_vault_excel(
    files: List[UploadFile] = File(...),
    x_llm_base_url: Optional[str] = Header(None),
    x_llm_api_key: Optional[str] = Header(None),
    x_llm_fast_model: Optional[str] = Header(None),
    x_llm_pro_model: Optional[str] = Header(None),
):
    if not files:
        raise HTTPException(status_code=400, detail="Vui lòng chọn ít nhất một tệp .xlsx hoặc .csv.")

    file_payloads = []
    for f in files:
        fname = f.filename or "upload.xlsx"
        raw = await f.read()
        if raw:
            file_payloads.append((fname, raw))

    if not file_payloads:
        raise HTTPException(status_code=400, detail="Tệp tải lên không có dữ liệu.")

    llm_cfg = resolve_llm_config(
        override_base_url=x_llm_base_url,
        override_api_key=x_llm_api_key,
        override_fast_model=x_llm_fast_model,
        override_pro_model=x_llm_pro_model,
    )

    try:
        return parse_vault_spreadsheets(file_payloads, llm_config=llm_cfg)
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Không thể phân tích tệp Excel: {exc}",
        ) from exc


@app.get("/api/vault/excel-template")
def api_vault_excel_template():
    xlsx_bytes = generate_empty_vault_template_xlsx()
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": 'attachment; filename="Mau_Ho_So_Nang_Luc_Cong_Ty.xlsx"'
        },
    )


# ------------------------------------------------------------------
# SAVED ANALYSIS RUNS (./backend/data/runs/<run_id>.json)
# ------------------------------------------------------------------
@app.get("/api/runs")
def api_list_runs():
    return list_run_summaries()


@app.get("/api/runs/{run_id}", response_model=AnalysisRun)
def api_get_run(run_id: str):
    run = load_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên phân tích.")
    vault = load_vault()
    return enrich_run_with_enterprise_checks(run, vault)


@app.post("/api/runs/{run_id}/simulate-finance", response_model=AnalysisRun)
def api_simulate_run_finance(run_id: str, assumptions: FinanceAssumptions):
    run = load_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên phân tích.")
    vault = load_vault()
    sim = simulate_finance(assumptions, vault)
    run.finance_simulation = sim
    run = enrich_run_with_enterprise_checks(run, vault)
    return save_run(run)


@app.post("/api/runs/{run_id}/auto-optimize", response_model=AutoOptimizeResult)
def api_auto_optimize_run(
    run_id: str,
    assumptions: Optional[FinanceAssumptions] = Body(default=None),
):
    run = load_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên phân tích.")
    vault = load_vault()
    base_assumptions = assumptions or (
        run.finance_simulation.assumptions
        if run.finance_simulation is not None
        else build_default_assumptions(run, vault)
    )
    opt = auto_optimize_bid(
        assumptions=base_assumptions,
        vault=vault,
        tender_title=run.metadata.package_name or "",
        closing_date=run.metadata.closing_date or None,
    )
    run.finance_simulation = opt.simulation
    save_run(run)
    return opt


@app.patch("/api/runs/{run_id}", response_model=AnalysisRun)
def api_patch_run(run_id: str, patch: RunPatchRequest):
    run = load_run(run_id)
    if not run:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên phân tích.")

    if patch.findings is not None:
        run.findings = patch.findings
    if patch.rubric_deductions is not None:
        run.rubric_deductions = patch.rubric_deductions
    if patch.compliance_rows is not None:
        run.compliance_rows = patch.compliance_rows
    if patch.checklist is not None:
        run.checklist = patch.checklist
    if patch.audit_logs is not None:
        # Ensure PII masking on every persisted human audit log entry
        masked_logs = []
        extra_pii = 0
        for log in patch.audit_logs:
            masked_detail, c1 = mask_pii(log.detail)
            masked_target, c2 = mask_pii(log.target_item)
            extra_pii += c1 + c2
            log.detail = masked_detail
            log.target_item = masked_target
            masked_logs.append(log)
        run.audit_logs = masked_logs
        if extra_pii > 0:
            run.telemetry.pii_masked_count += extra_pii
    if patch.eligibility_score is not None:
        run.eligibility_score = patch.eligibility_score
    if patch.safety_score is not None:
        run.safety_score = patch.safety_score
    if patch.quadrant is not None:
        run.quadrant = patch.quadrant
    if patch.estimated_hidden_risk_vnd is not None:
        run.estimated_hidden_risk_vnd = patch.estimated_hidden_risk_vnd
    if patch.python_checks is not None:
        run.python_checks = patch.python_checks

    return save_run(run)


@app.delete("/api/runs/{run_id}")
def api_delete_run(run_id: str):
    deleted = delete_run(run_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Không tìm thấy phiên phân tích để xóa.")
    return {"deleted": True, "run_id": run_id}


@app.get("/api/runs/{run_id}/pdf")
def api_get_run_pdf(run_id: str):
    pdf_path = get_uploaded_pdf_path(run_id)
    if not pdf_path:
        raise HTTPException(status_code=404, detail="Không có file PDF gốc cho phiên này.")
    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{pdf_path.name}"'},
    )


# ------------------------------------------------------------------
# REAL END-TO-END ANALYSIS PIPELINE (POST /api/analyze)
# ------------------------------------------------------------------
@app.post("/api/analyze", response_model=AnalysisRun)
async def api_analyze(
    ehsmt_file: UploadFile = File(...),
    boq_file: Optional[UploadFile] = File(None),
    bid_closing_date: Optional[str] = Form(None),
    package_name: Optional[str] = Form(None),
    bid_code: Optional[str] = Form(None),
    x_llm_base_url: Optional[str] = Header(None),
    x_llm_api_key: Optional[str] = Header(None),
    x_llm_fast_model: Optional[str] = Header(None),
    x_llm_pro_model: Optional[str] = Header(None),
    x_access_pin: Optional[str] = Header(None),
):
    _verify_access_pin(x_access_pin)
    llm_config = resolve_llm_config(
        override_base_url=x_llm_base_url,
        override_api_key=x_llm_api_key,
        override_fast_model=x_llm_fast_model,
        override_pro_model=x_llm_pro_model,
    )

    if not llm_config["api_key"]:
        raise HTTPException(
            status_code=400,
            detail=(
                "Chưa cấu hình API Key LLM. Vui lòng mở nút 'Cấu hình API' ở góc trên cùng để nhập "
                "API Key (OpenAI / Gemini / OpenRouter / Groq / VNPT AI Gateway) hoặc cấu hình trong ./backend/.env."
            ),
        )

    filename = ehsmt_file.filename or "ehsmt.pdf"
    lower_name = filename.lower()
    if not (lower_name.endswith(".pdf") or lower_name.endswith(".docx")):
        raise HTTPException(
            status_code=400,
            detail="Định dạng E-HSMT không hỗ trợ. Vui lòng tải lên file .pdf hoặc .docx.",
        )

    run_id = f"run_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    ehsmt_bytes = await ehsmt_file.read()
    if not ehsmt_bytes:
        raise HTTPException(status_code=400, detail="File E-HSMT rỗng.")

    t_parse0 = time.perf_counter()
    try:
        if lower_name.endswith(".pdf"):
            pages, ocr_warning_pages = parse_pdf_bytes(ehsmt_bytes)
            ehsmt_file_type = "pdf"
            save_uploaded_file(run_id, "pdf", ehsmt_bytes)
            has_pdf_preview = True
        else:
            pages, ocr_warning_pages = parse_docx_bytes(ehsmt_bytes)
            ehsmt_file_type = "docx"
            save_uploaded_file(run_id, "docx", ehsmt_bytes)
            has_pdf_preview = False
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Không thể đọc file E-HSMT '{filename}': {exc}",
        ) from exc

    boq_rows = []
    boq_filename: Optional[str] = None
    if boq_file is not None and boq_file.filename:
        boq_filename = boq_file.filename
        if not boq_filename.lower().endswith(".xlsx"):
            raise HTTPException(
                status_code=400,
                detail="File BOQ chỉ hỗ trợ định dạng .xlsx.",
            )
        boq_bytes = await boq_file.read()
        if boq_bytes:
            try:
                boq_rows = parse_boq_xlsx_bytes(boq_bytes)
                save_uploaded_file(run_id, "xlsx", boq_bytes)
            except Exception as exc:
                raise HTTPException(
                    status_code=400,
                    detail=f"Không thể đọc bảng Excel BOQ '{boq_filename}': {exc}",
                ) from exc

    parse_seconds = time.perf_counter() - t_parse0
    vault = load_vault()
    _check_and_consume_daily_llm_quota()

    try:
        run = execute_real_pipeline(
            run_id=run_id,
            ehsmt_filename=filename,
            ehsmt_file_type=ehsmt_file_type,
            has_pdf_preview=has_pdf_preview,
            pages=pages,
            ocr_warning_pages=ocr_warning_pages,
            parse_seconds=parse_seconds,
            boq_filename=boq_filename,
            boq_rows=boq_rows,
            vault=vault,
            override_package_name=package_name,
            override_closing_date=bid_closing_date,
            llm_config=llm_config,
        )
    except LlmConfigurationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502,
            detail=format_llm_error(exc, llm_config["base_url"], llm_config["pro_model"]),
        ) from exc

    if bid_code and bid_code.strip() and not run.metadata.bid_code:
        run.metadata.bid_code = bid_code.strip().upper()
    run.attachment_status = "downloaded_and_audited"

    return save_run(run)
