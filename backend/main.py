from __future__ import annotations

import asyncio
import hmac
import os
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response

from openai import OpenAI
from .finance_engine import simulate_finance
from .llm_pipeline import (
    LlmConfigurationError,
    execute_real_pipeline,
    format_llm_error,
    resolve_llm_config,
)
from .models import (
    AnalysisRun,
    CapabilityVault,
    FinanceAssumptions,
    RadarDeepAuditResponse,
    RadarFeedResponse,
    RadarLookupRequest,
    RunPatchRequest,
)
from .parsers import parse_boq_xlsx_bytes, parse_docx_bytes, parse_pdf_bytes
from .radar_service import (
    build_radar_feed_response,
    get_cached_or_bootstrap_radar_state,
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
    save_run,
    save_uploaded_file,
    save_vault,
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

    # Non-blocking initial sync shortly after startup (skipped if stopped quickly, e.g. unit tests)
    try:
        await asyncio.wait_for(stop_event.wait(), timeout=2.0)
        return
    except asyncio.TimeoutError:
        pass

    while not stop_event.is_set():
        try:
            await sync_radar_feed()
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
    return {
        "status": "ok",
        "env_configured": server_configured,
        "server_llm_configured": server_configured,
        "server_llm_provider": _detect_llm_provider(cfg["base_url"]) if server_configured else "",
        "pin_required": bool(_get_configured_access_pin()),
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
def api_get_radar_tenders(
    q: str = Query("", description="Từ khóa tìm kiếm (tên gói, chủ đầu tư, mã IB...)"),
    sector: str = Query("", description="Lĩnh vực (Hàng hóa, Phi tư vấn, Tư vấn, Xây lắp)"),
    min_price_ty: Optional[float] = Query(None, description="Giá tối thiểu (tỷ VNĐ)"),
    max_price_ty: Optional[float] = Query(None, description="Giá tối đa (tỷ VNĐ)"),
    status: str = Query("", description="Trạng thái mời thầu"),
    score_filter: str = Query("all", description="all | go | red_flags | consortium"),
):
    vault = load_vault()
    cache_state = get_cached_or_bootstrap_radar_state()
    return build_radar_feed_response(
        vault=vault,
        cache_state=cache_state,
        q=q,
        sector=sector,
        min_price_ty=min_price_ty,
        max_price_ty=max_price_ty,
        status=status,
        score_filter=score_filter,
    )


@app.post("/api/radar/sync", response_model=RadarFeedResponse)
async def api_sync_radar(
    keyword: str = Query("", description="Từ khóa quét e-GP"),
    sector: str = Query("", description="Lĩnh vực quét e-GP"),
):
    vault = load_vault()
    cache_state = await sync_radar_feed(keyword=keyword, sector=sector)
    return build_radar_feed_response(vault=vault, cache_state=cache_state)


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

    cache_state = get_cached_or_bootstrap_radar_state()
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
    return await open_radar_tender_deep_audit(
        bid_code=bid_code,
        vault=vault,
        llm_config=llm_cfg,
        execute_pipeline_fn=execute_real_pipeline,
    )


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
