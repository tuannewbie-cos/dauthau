from __future__ import annotations

import asyncio
import csv
import io
import json
import logging
import math
import os
import re
import ssl
import time
import unicodedata
import uuid
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

import httpx
from openpyxl import load_workbook

from .finance_engine import auto_optimize_bid, estimate_required_team_size, simulate_finance
from .models import (
    AnalysisRun,
    AuditLogEntry,
    AutoOptimizeResult,
    CapabilityVault,
    ChecklistItem,
    FinanceAssumptions,
    PackageMetadata,
    ParsedPage,
    RadarAttachment,
    RadarCriteriaItem,
    RadarDeepAuditResponse,
    RadarFeedResponse,
    RadarFlag,
    RadarReportPersonnelItem,
    RadarScoredTender,
    RadarSummaryCounts,
    RadarSyncMeta,
    RadarTender,
    RadarTenderReportResponse,
    RunTelemetry,
    StepTelemetry,
)
from .rule_engine import (
    enrich_run_with_enterprise_checks,
    fmt_vnd_words,
    parse_flexible_date,
    run_deterministic_rules,
)
from .storage import (
    compute_engineer_availability,
    ensure_data_dirs,
    find_run_by_bid_code,
    get_radar_cache_path,
    list_run_summaries,
    mask_pii,
    now_iso,
    save_run,
)
from .vault_excel import parse_vn_currency, parse_vn_date

logger = logging.getLogger("bidguard.radar")

DEFAULT_MSC_SEARCH_URL = (
    "https://muasamcong.mof.gov.vn/o/egp-portal-home/services/smart/search"
)
FALLBACK_MSC_SEARCH_URL = (
    "https://muasamcong.mpi.gov.vn/o/egp-portal-home/services/smart/search"
)

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "vi-VN,vi;q=0.9,en-US;q=0.8,en;q=0.7",
    "Content-Type": "application/json",
    "Origin": "https://muasamcong.mof.gov.vn",
    "Referer": "https://muasamcong.mof.gov.vn/vi/home",
}

SECTOR_CODE_MAP = {
    "HH": "Hàng hóa",
    "PTV": "Phi tư vấn",
    "TV": "Tư vấn",
    "XL": "Xây lắp",
    "HON_HOP": "Hỗn hợp",
    "HÀNG HÓA": "Hàng hóa",
    "PHI TƯ VẤN": "Phi tư vấn",
    "TƯ VẤN": "Tư vấn",
    "XÂY LẮP": "Xây lắp",
}

BID_FORM_MAP = {
    "DTRR": "Đấu thầu rộng rãi",
    "CHCT": "Chào hàng cạnh tranh",
    "DTHC": "Đấu thầu hạn chế",
    "CDT": "Chỉ định thầu",
    "MSTT": "Mua sắm trực tiếp",
    "TTH": "Tự thực hiện",
    "LCNT_DB": "Lựa chọn nhà thầu trong trường hợp đặc biệt",
}


class MuasamcongUnavailableError(RuntimeError):
    """Raised when muasamcong.mof.gov.vn is unreachable, times out, or returns an HTTP/SSL error."""


def _make_egp_ssl_context(verify_ssl: bool = True) -> ssl.SSLContext:
    """
    Build SSL context compatible with Vietnam government portal (.gov.vn) legacy DH parameters
    (OpenSSL 3 otherwise raises [SSL: DH_KEY_TOO_SMALL]).
    """
    ctx = ssl.create_default_context()
    try:
        ctx.set_ciphers("DEFAULT:@SECLEVEL=1")
    except ssl.SSLError:
        pass
    if not verify_ssl:
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
    return ctx


def _norm_vn(text: str) -> str:
    s = unicodedata.normalize("NFD", (text or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    return s.replace("đ", "d").strip()


def _first_scalar(val: Any) -> Any:
    """e-GP Elasticsearch returns bidName, bidPrice, investField as 1-element lists."""
    if isinstance(val, list):
        for item in val:
            if item not in (None, ""):
                return item
        return None
    return val


def _extract_bid_code(raw: str) -> str:
    s = (raw or "").strip()
    if not s:
        return ""
    m = re.search(r"notifyNo=([A-Za-z0-9_-]+)", s, flags=re.IGNORECASE)
    if m:
        return m.group(1).upper()
    m2 = re.search(r"\b((?:IB|TB)\d{6,14}(?:-\d{2})?)\b", s, flags=re.IGNORECASE)
    if m2:
        return m2.group(1).upper()
    if re.fullmatch(r"[A-Za-z0-9_-]{6,26}", s):
        return s.upper()
    return ""


def _base_notify_no(bid_code: str) -> str:
    """Strip trailing version suffix '-00' when querying e-GP by notifyNo."""
    c = (bid_code or "").strip().upper()
    return re.sub(r"-\d{2}$", "", c)


def _build_official_portal_url(
    bid_code: str,
    notify_id: str = "",
    step_code: str = "notify-contractor-step-1-tbmt",
    process_apply: str = "LDT",
    bid_mode: str = "1_MTHS",
    plan_no: str = "",
    bid_form: str = "",
) -> str:
    base_no = _base_notify_no(bid_code)
    if notify_id:
        return (
            "https://muasamcong.mof.gov.vn/web/guest/contractor-selection"
            "?p_p_id=egpportalcontractorselectionv2_WAR_egpportalcontractorselectionv2"
            "&p_p_lifecycle=0&p_p_state=normal&p_p_mode=view"
            "&_egpportalcontractorselectionv2_WAR_egpportalcontractorselectionv2_render=detail-v2"
            f"&type=es-notify-contractor&stepCode={step_code or 'notify-contractor-step-1-tbmt'}"
            f"&id={notify_id}&notifyId={notify_id}"
            f"&inputResultId=undefined&bidOpenId=undefined&techReqId=undefined"
            f"&bidPreNotifyResultId=undefined&bidPreOpenId=undefined"
            f"&processApply={process_apply or 'LDT'}&bidMode={bid_mode or '1_MTHS'}"
            f"&notifyNo={base_no}&planNo={plan_no}&pno=undefined&step=tbmt&isInternet=1"
            f"&caseKHKQ=undefined"
            + (f"&bidForm={bid_form}" if bid_form else "")
        )
    if base_no:
        return (
            "https://muasamcong.mof.gov.vn/web/guest/contractor-selection"
            f"?keyword={base_no}"
        )
    return "https://muasamcong.mof.gov.vn/web/guest/contractor-selection"


def _parse_iso_datetime(raw: Any) -> Tuple[str, str]:
    """Return (YYYY-MM-DD, HH:MM) from ISO string, epoch ms, or dd/mm/yyyy."""
    if raw is None or raw == "":
        return "", ""
    if isinstance(raw, (int, float)):
        ts = float(raw)
        if ts > 1e12:
            ts /= 1000.0
        try:
            dt = datetime.fromtimestamp(ts)
            return dt.strftime("%Y-%m-%d"), dt.strftime("%H:%M")
        except Exception:
            return "", ""
    s = str(raw).strip()
    m_iso = re.search(r"(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{2}:\d{2}))?", s)
    if m_iso:
        return f"{m_iso.group(1)}-{m_iso.group(2)}-{m_iso.group(3)}", m_iso.group(4) or ""
    dt_only = parse_flexible_date(s)
    m_time = re.search(r"\b(\d{1,2}:\d{2})\b", s)
    if dt_only:
        return dt_only.isoformat(), m_time.group(1) if m_time else ""
    return "", ""


def _parse_duration_months(raw: Any) -> Optional[int]:
    if raw is None or raw == "":
        return None
    if isinstance(raw, (int, float)):
        val = int(raw)
        return val if 0 < val <= 120 else None
    s = _norm_vn(str(raw))
    m_month = re.search(r"(\d+)\s*thang", s)
    if m_month:
        return int(m_month.group(1))
    m_year = re.search(r"(\d+)\s*nam", s)
    if m_year:
        return int(m_year.group(1)) * 12
    m_day = re.search(r"(\d+)\s*ngay", s)
    if m_day:
        days = int(m_day.group(1))
        return max(1, round(days / 30.0))
    return None


class MuasamcongAdapter:
    """
    100% Real live adapter for Vietnam's National E-Procurement Portal (muasamcong.mof.gov.vn).
    ZERO synthetic/fake tender generation.
    """

    def __init__(self) -> None:
        env_url = (os.getenv("MSC_SEARCH_URL") or "").strip()
        self.search_urls = [u for u in (env_url, DEFAULT_MSC_SEARCH_URL, FALLBACK_MSC_SEARCH_URL) if u]
        # Deduplicate preserving order
        seen_u: set[str] = set()
        dedup_urls: List[str] = []
        for u in self.search_urls:
            if u not in seen_u:
                seen_u.add(u)
                dedup_urls.append(u)
        self.search_urls = dedup_urls
        self.timeout_seconds = 15.0
        env_ssl = (os.getenv("MSC_VERIFY_SSL") or "true").strip().lower()
        self.verify_ssl = env_ssl not in ("0", "false", "no")

    def _map_egp_item(self, item: Dict[str, Any]) -> Optional[RadarTender]:
        notify_no_stand = str(item.get("notifyNoStand") or "").strip().upper()
        notify_no = str(
            item.get("notifyNo") or item.get("bidNo") or item.get("code") or ""
        ).strip().upper()
        notify_ver = str(item.get("notifyVersion") or "").strip()
        if notify_no_stand:
            bid_code = notify_no_stand
        elif notify_no and notify_ver:
            bid_code = f"{notify_no}-{notify_ver}"
        else:
            bid_code = notify_no

        pkg_name_val = _first_scalar(
            item.get("bidName") or item.get("packageName") or item.get("name")
        )
        pkg_name = str(pkg_name_val or "").strip()
        if not bid_code or not pkg_name:
            return None

        notify_id = str(item.get("notifyId") or item.get("id") or "").strip()
        raw_sector_val = _first_scalar(
            item.get("investField") or item.get("field") or item.get("sector") or "HH"
        )
        raw_sector = str(raw_sector_val or "HH").strip().upper()
        sector = SECTOR_CODE_MAP.get(raw_sector, raw_sector if raw_sector else "Hàng hóa")

        raw_price_val = _first_scalar(
            item.get("bidPrice")
            if item.get("bidPrice") not in (None, "", [])
            else (item.get("price") or item.get("estimatedPrice") or item.get("packagePrice"))
        )
        est_price: Optional[float] = None
        if raw_price_val is not None and raw_price_val != "":
            try:
                est_price = float(str(raw_price_val).replace(",", "").strip())
                if est_price <= 0:
                    est_price = None
            except ValueError:
                est_price = None

        pub_date, _ = _parse_iso_datetime(item.get("publicDate") or item.get("publishedDate"))
        close_date, close_time = _parse_iso_datetime(
            item.get("bidCloseDate") or item.get("closingDate")
        )

        bid_form_code = str(item.get("bidForm") or "").strip().upper()
        bid_form_label = BID_FORM_MAP.get(bid_form_code, bid_form_code or "Đấu thầu rộng rãi")
        is_internet = item.get("isInternet")
        selection_method = (
            f"{bid_form_label} qua mạng" if str(is_internet) == "1" else bid_form_label
        )

        contract_type = str(
            item.get("contractTypeName")
            or item.get("contractType")
            or item.get("typeContract")
            or ""
        ).strip()
        duration_months = _parse_duration_months(
            item.get("contractPeriod")
            or item.get("duration")
            or item.get("durationMonths")
        )

        raw_attachments = item.get("attachments") or item.get("fileList") or []
        attachments: List[RadarAttachment] = []
        has_boq = False
        if isinstance(raw_attachments, list):
            for att in raw_attachments:
                if not isinstance(att, dict):
                    continue
                fname = str(att.get("fileName") or att.get("name") or "").strip()
                furl = str(att.get("fileUrl") or att.get("url") or "").strip()
                ftype = fname.rsplit(".", 1)[-1].lower() if "." in fname else ""
                if ftype in ("xlsx", "xls") or "boq" in fname.lower() or "khoi luong" in _norm_vn(fname):
                    has_boq = True
                attachments.append(
                    RadarAttachment(
                        name=fname or "Tài liệu E-HSMT",
                        url=furl,
                        file_type=ftype,
                        requires_vnegp=not bool(furl.startswith("http")),
                    )
                )

        location = ""
        locs = item.get("locations")
        if isinstance(locs, list) and locs:
            parts: List[str] = []
            for loc_entry in locs[:2]:
                if isinstance(loc_entry, dict):
                    prov = str(loc_entry.get("provName") or "").strip()
                    dist = str(loc_entry.get("districtName") or "").strip()
                    if dist and prov:
                        parts.append(f"{dist}, {prov}")
                    elif prov:
                        parts.append(prov)
                elif loc_entry:
                    parts.append(str(loc_entry))
            location = "; ".join(p for p in parts if p)
        elif item.get("location"):
            location = str(item.get("location"))

        investor = str(item.get("investorName") or "").strip()
        procuring = str(
            item.get("procuringEntityName") or investor or item.get("benMoiThau") or ""
        ).strip()
        plan_no = str(item.get("planNo") or "").strip()
        step_code = str(item.get("stepCode") or "notify-contractor-step-1-tbmt").strip()
        process_apply = str(item.get("processApply") or "LDT").strip()
        bid_mode = str(item.get("bidMode") or "1_MTHS").strip()

        summary_bits = [f"Hình thức: {selection_method}"]
        if plan_no:
            summary_bits.append(f"Mã KHLCNT: {plan_no}")
        if location:
            summary_bits.append(f"Địa điểm: {location}")

        return RadarTender(
            bid_code=bid_code,
            notify_id=notify_id,
            package_name=pkg_name,
            procuring_entity=procuring,
            investor=investor or procuring,
            sector=sector,
            selection_method=selection_method,
            estimated_price_vnd=est_price,
            contract_type=contract_type,
            duration_months=duration_months,
            published_date=pub_date,
            closing_date=close_date,
            closing_time=close_time,
            location=location,
            status="Đang mời thầu",
            official_portal_url=_build_official_portal_url(
                bid_code=bid_code,
                notify_id=notify_id,
                step_code=step_code,
                process_apply=process_apply,
                bid_mode=bid_mode,
                plan_no=plan_no,
                bid_form=bid_form_code,
            ),
            attachments=attachments,
            has_boq_attachment=has_boq,
            webform_summary=" • ".join(summary_bits),
            source_tag="muasamcong.mof.gov.vn",
        )

    def _build_egp_search_payload(
        self,
        keyword: str = "",
        sector: str = "",
        page_size: int = 20,
        page_number: int = 0,
    ) -> List[Dict[str, Any]]:
        """Exact official array payload accepted by egp-portal-home/services/smart/search."""
        filters: List[Dict[str, Any]] = [
            {"fieldName": "type", "searchType": "in", "fieldValues": ["es-notify-contractor"]},
            {"fieldName": "isInternet", "searchType": "in", "fieldValues": ["1"]},
        ]
        sector_reverse = {
            "Hàng hóa": "HH",
            "Phi tư vấn": "PTV",
            "Tư vấn": "TV",
            "Xây lắp": "XL",
        }
        if sector and sector in sector_reverse:
            filters.append(
                {
                    "fieldName": "investField",
                    "searchType": "in",
                    "fieldValues": [sector_reverse[sector]],
                }
            )
        return [
            {
                "pageSize": page_size,
                "pageNumber": page_number,
                "query": [
                    {
                        "index": "es-contractor-selection",
                        "keyWord": keyword.strip() if keyword else "",
                        "matchType": "all-1",
                        "matchFields": ["notifyNo", "bidName"],
                        "filters": filters,
                    }
                ],
            }
        ]

    async def _post_search_with_ssl_resilience(
        self,
        url: str,
        payload: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        ssl_attempts = [True, False] if self.verify_ssl else [False]
        last_err: Optional[Exception] = None

        for idx, verify_flag in enumerate(ssl_attempts):
            if idx > 0:
                logger.warning(
                    "Cảnh báo SSL: CA cục bộ không xác thực được chuỗi chứng chỉ .gov.vn cho %s — thử kết nối dự phòng không kiểm tra chuỗi CA (MSC_VERIFY_SSL).",
                    url,
                )
            ctx = _make_egp_ssl_context(verify_ssl=verify_flag)
            try:
                async with httpx.AsyncClient(
                    timeout=self.timeout_seconds,
                    headers=BROWSER_HEADERS,
                    verify=ctx,
                    follow_redirects=True,
                ) as client:
                    resp = await client.post(url, json=payload)
                    if resp.status_code != 200:
                        raise MuasamcongUnavailableError(
                            f"HTTP {resp.status_code} từ {url}"
                        )
                    body = resp.json()
                    if not isinstance(body, dict):
                        raise MuasamcongUnavailableError(
                            f"Phản hồi không phải JSON object từ {url}"
                        )
                    return body
            except ssl.SSLError as exc:
                last_err = exc
                continue
            except httpx.ConnectError as exc:
                last_err = exc
                if "SSL" in str(exc).upper() or "CERTIFICATE" in str(exc).upper():
                    continue
                raise MuasamcongUnavailableError(f"Lỗi kết nối tới {url}: {exc}") from exc
            except MuasamcongUnavailableError:
                raise
            except Exception as exc:
                raise MuasamcongUnavailableError(f"Lỗi gọi {url}: {exc}") from exc

        raise MuasamcongUnavailableError(f"Lỗi SSL khi kết nối {url}: {last_err}")

    async def fetch_public_tenders_async(
        self,
        keyword: str = "",
        sector: str = "",
        page_size: int = 10,
        max_pages: int = 8,
    ) -> List[RadarTender]:
        """Multi-page live scanner against muasamcong.mof.gov.vn (pageSize <= 10 enforced by e-GP)."""
        pages_to_scan = max(1, min(25, int(max_pages)))
        per_page = max(5, min(10, int(page_size)))
        tenders: List[RadarTender] = []
        seen: set[str] = set()
        errors: List[str] = []

        active_url: Optional[str] = None
        for candidate_url in self.search_urls:
            try:
                first_payload = self._build_egp_search_payload(
                    keyword=keyword, sector=sector, page_size=per_page, page_number=0
                )
                first_body = await self._post_search_with_ssl_resilience(candidate_url, first_payload)
                raw_first = (first_body.get("page") or {}).get("content") or first_body.get("content") or []
                if not isinstance(raw_first, list):
                    errors.append(f"{candidate_url}: cấu trúc page.content không hợp lệ")
                    continue
                active_url = candidate_url
                for item in raw_first:
                    if isinstance(item, dict):
                        mapped = self._map_egp_item(item)
                        if mapped and mapped.bid_code not in seen:
                            seen.add(mapped.bid_code)
                            tenders.append(mapped)
                break
            except MuasamcongUnavailableError as exc:
                errors.append(str(exc))
                continue

        if active_url is None:
            raise MuasamcongUnavailableError(
                "Không thể đồng bộ trực tiếp từ cổng e-GP (" + " | ".join(errors[:2]) + ")."
            )

        # Fetch remaining pages cleanly from the working host
        if len(tenders) >= per_page and pages_to_scan > 1:
            for page_idx in range(1, pages_to_scan):
                await asyncio.sleep(0.28)
                try:
                    payload = self._build_egp_search_payload(
                        keyword=keyword,
                        sector=sector,
                        page_size=per_page,
                        page_number=page_idx,
                    )
                    body = await self._post_search_with_ssl_resilience(active_url, payload)
                    raw_list = (body.get("page") or {}).get("content") or body.get("content") or []
                    if not isinstance(raw_list, list) or not raw_list:
                        break
                    added = 0
                    for item in raw_list:
                        if isinstance(item, dict):
                            mapped = self._map_egp_item(item)
                            if mapped and mapped.bid_code not in seen:
                                seen.add(mapped.bid_code)
                                tenders.append(mapped)
                                added += 1
                    if len(raw_list) < per_page or added == 0:
                        break
                except Exception as exc:
                    logger.warning("Dừng quét trang %s của e-GP: %s", page_idx, exc)
                    break

        return tenders

    async def fetch_tender_detail_and_files(
        self,
        bid_code: str,
        cached_tender: Optional[RadarTender] = None,
    ) -> Tuple[RadarTender, Optional[Tuple[str, bytes]], Optional[Tuple[str, bytes]], str]:
        clean_code = _extract_bid_code(bid_code) or bid_code.strip().upper()
        base_no = _base_notify_no(clean_code)
        tender = cached_tender

        try:
            found = await self.fetch_public_tenders_async(
                keyword=base_no, page_size=5, max_pages=1
            )
            exact = next(
                (t for t in found if _base_notify_no(t.bid_code) == base_no),
                found[0] if found else None,
            )
            if exact:
                tender = exact
        except Exception:
            pass

        if tender is None:
            raise MuasamcongUnavailableError(
                f"Không tìm thấy gói thầu '{clean_code}' trên cổng muasamcong.mof.gov.vn."
            )

        return tender, None, None, "requires_vnegp_or_manual_upload"


# ------------------------------------------------------------------
# RADAR CACHE PERSISTENCE, DEDUPLICATION, PRUNING & REAL FILE IMPORT
# ------------------------------------------------------------------
def _prune_expired_tenders(
    tenders: List[RadarTender], today_dt: Optional[date] = None
) -> List[RadarTender]:
    """Prune expired tenders (closing_date < today) and strictly discard any legacy fallback_snapshot."""
    today = today_dt or date.today()
    kept: List[RadarTender] = []
    for t in tenders:
        if t.source_tag == "fallback_snapshot":
            continue
        close_dt = parse_flexible_date(t.closing_date)
        if close_dt is not None and close_dt < today:
            continue
        kept.append(t)
    return kept


def _merge_and_dedupe_tenders(
    incoming: List[RadarTender],
    existing: List[RadarTender],
    today_dt: Optional[date] = None,
    max_items: int = 400,
) -> List[RadarTender]:
    by_code: Dict[str, RadarTender] = {}
    for t in incoming:
        if t.source_tag == "fallback_snapshot":
            continue
        code = (t.bid_code or "").strip().upper()
        if code and code not in by_code:
            by_code[code] = t
    for t in existing:
        if t.source_tag == "fallback_snapshot":
            continue
        code = (t.bid_code or "").strip().upper()
        if code and code not in by_code:
            by_code[code] = t

    merged = _prune_expired_tenders(list(by_code.values()), today_dt=today_dt)
    return merged[:max_items]


def load_radar_cache() -> Dict[str, Any]:
    ensure_data_dirs()
    cache_path = get_radar_cache_path()
    if cache_path.exists():
        try:
            raw = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("tenders"), list):
                return raw
        except Exception:
            pass
    return {}


def save_radar_cache(
    tenders: List[RadarTender],
    sync_source: str,
    sync_message: str,
    last_synced_at: Optional[str] = None,
) -> Dict[str, Any]:
    ensure_data_dirs()
    clean_tenders = [t for t in tenders if t.source_tag != "fallback_snapshot"]
    payload = {
        "last_synced_at": last_synced_at or now_iso(),
        "sync_source": sync_source,
        "sync_message": sync_message,
        "tenders": [t.model_dump() for t in clean_tenders],
    }
    get_radar_cache_path().write_text(
        json.dumps(payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return payload


def _parse_cached_tenders(cache: Dict[str, Any]) -> List[RadarTender]:
    out: List[RadarTender] = []
    for item in cache.get("tenders") or []:
        try:
            t = RadarTender.model_validate(item)
            if t.source_tag != "fallback_snapshot":
                out.append(t)
        except Exception:
            continue
    return out


def _upsert_tender_in_cache(
    tender: RadarTender,
    sync_source: str,
    sync_message: str,
) -> Dict[str, Any]:
    cache = load_radar_cache()
    existing = _parse_cached_tenders(cache)
    merged = _merge_and_dedupe_tenders([tender], existing)
    return save_radar_cache(
        tenders=merged,
        sync_source=sync_source,
        sync_message=sync_message,
    )


async def sync_radar_feed(
    keyword: str = "",
    sector: str = "",
    max_pages: int = 8,
    adapter: Optional[MuasamcongAdapter] = None,
) -> Dict[str, Any]:
    """
    Sync REAL live tenders from muasamcong.mof.gov.vn.
    STRICT HONESTY: NEVER fabricate fake tenders on failure. Return previously synced real tenders
    only (if any) or an empty list with exact diagnostic error message.
    """
    adp = adapter or MuasamcongAdapter()
    cache = load_radar_cache()
    existing_real = _prune_expired_tenders(_parse_cached_tenders(cache))

    try:
        live_tenders = await adp.fetch_public_tenders_async(
            keyword=keyword, sector=sector, page_size=10, max_pages=max_pages
        )
        open_live = _prune_expired_tenders(live_tenders)
        merged = _merge_and_dedupe_tenders(open_live, existing_real)
        if not merged:
            return save_radar_cache(
                tenders=[],
                sync_source="live_egp",
                sync_message="Kết nối thành công tới muasamcong.mof.gov.vn nhưng không tìm thấy gói thầu nào đang mở khớp bộ lọc.",
            )
        return save_radar_cache(
            tenders=merged,
            sync_source="live_egp",
            sync_message=(
                f"Đồng bộ trực tiếp thành công {len(open_live)} gói thầu đang mở "
                f"(tổng {len(merged)} gói thật trong Radar) từ muasamcong.mof.gov.vn."
            ),
        )
    except MuasamcongUnavailableError as exc:
        err_detail = str(exc)
        if existing_real:
            prev_ts = str(cache.get("last_synced_at") or now_iso())
            return {
                "last_synced_at": prev_ts,
                "sync_source": "cached_sync",
                "sync_message": (
                    f"Tạm thời không đồng bộ mới được từ muasamcong.mof.gov.vn ({err_detail}) — "
                    f"đang hiển thị {len(existing_real)} gói thật đã đồng bộ trước đó."
                ),
                "tenders": [t.model_dump() for t in existing_real],
            }

        return {
            "last_synced_at": now_iso(),
            "sync_source": "sync_error",
            "sync_message": (
                f"Không thể kết nối trực tiếp tới cổng muasamcong.mof.gov.vn ({err_detail}). "
                "Hệ thống không tạo dữ liệu giả — hãy bấm 'Thử quét lại' hoặc nhập danh sách gói thật (.xlsx / .csv) từ e-GP."
            ),
            "tenders": [],
        }


def get_cached_radar_state_only() -> Dict[str, Any]:
    """Read ONLY real previously synced or imported tenders. Never generates fake tenders."""
    cache = load_radar_cache()
    existing_real = _prune_expired_tenders(_parse_cached_tenders(cache))
    if existing_real:
        src = cache.get("sync_source")
        if src not in ("live_egp", "cached_sync", "imported_real"):
            src = "cached_sync"
        return {
            "last_synced_at": str(cache.get("last_synced_at") or now_iso()),
            "sync_source": src,
            "sync_message": str(cache.get("sync_message") or f"Đang hiển thị {len(existing_real)} gói thầu thật đã đồng bộ."),
            "tenders": [t.model_dump() for t in existing_real],
        }
    return {
        "last_synced_at": now_iso(),
        "sync_source": "sync_error",
        "sync_message": "Chưa có dữ liệu đồng bộ từ muasamcong.mof.gov.vn. Bấm 'Quét Radar ngay' để tải gói thầu thật trực tiếp.",
        "tenders": [],
    }


def import_real_tenders_from_file(filename: str, content: bytes) -> Tuple[int, Dict[str, Any]]:
    """
    Parse real tender list exported from muasamcong.mof.gov.vn (.xlsx or .csv)
    and merge into radar_cache.json tagged as imported_real.
    """
    lower = (filename or "").lower()
    rows: List[List[Any]] = []
    if lower.endswith(".csv"):
        text = ""
        for enc in ("utf-8-sig", "utf-8", "cp1258", "latin-1"):
            try:
                text = content.decode(enc)
                break
            except UnicodeDecodeError:
                continue
        rows = [list(r) for r in csv.reader(io.StringIO(text))]
    elif lower.endswith(".xlsx"):
        wb = load_workbook(io.BytesIO(content), data_only=True)
        try:
            ws = wb.active
            for r in ws.iter_rows(values_only=True):
                rows.append(list(r))
        finally:
            wb.close()
    else:
        raise ValueError("Chỉ hỗ trợ tệp .xlsx hoặc .csv xuất từ cổng muasamcong.mof.gov.vn.")

    if not rows:
        raise ValueError("Tệp tải lên không có dữ liệu.")

    col_syns = {
        "bid_code": ("ma tbmt", "so tbmt", "ma e-tbmt", "e-tbmt", "notifyno", "ma goi thau"),
        "package_name": ("ten goi thau", "goi thau", "bidname", "noi dung goi"),
        "procuring_entity": ("chu dau tu", "ben moi thau", "don vi moi thau", "investorname"),
        "sector": ("linh vuc", "investfield"),
        "estimated_price_vnd": ("gia goi thau", "gia du toan", "gia goi", "bidprice"),
        "closing_date": ("thoi diem dong thau", "ngay dong thau", "han nop", "bidclosedate"),
        "published_date": ("ngay dang tai", "publicdate"),
        "location": ("dia diem", "tinh thanh", "location"),
        "contract_type": ("loai hop dong", "hinh thuc hop dong"),
        "url": ("link", "url", "duong dan"),
    }

    header_idx = -1
    col_map: Dict[str, int] = {}
    for idx, row in enumerate(rows[:15]):
        found: Dict[str, int] = {}
        for c_i, cell in enumerate(row):
            n = _norm_vn(str(cell or ""))
            if not n:
                continue
            for field, syns in col_syns.items():
                if field not in found and any(s in n for s in syns):
                    found[field] = c_i
        if "bid_code" in found and "package_name" in found:
            header_idx = idx
            col_map = found
            break

    if header_idx < 0:
        raise ValueError(
            "Không tìm thấy cột 'Mã TBMT / E-TBMT' và 'Tên gói thầu' trong tệp tải lên."
        )

    def _get(r: List[Any], key: str) -> Any:
        i = col_map.get(key)
        return r[i] if i is not None and i < len(r) else None

    imported: List[RadarTender] = []
    for row in rows[header_idx + 1 :]:
        raw_code = str(_get(row, "bid_code") or "").strip().upper()
        raw_name = str(_get(row, "package_name") or "").strip()
        if not raw_code or not raw_name:
            continue
        est_price = parse_vn_currency(_get(row, "estimated_price_vnd"))
        close_d, _ = parse_vn_date(_get(row, "closing_date"))
        pub_d, _ = parse_vn_date(_get(row, "published_date"))
        raw_sec = str(_get(row, "sector") or "Hàng hóa").strip()
        sec = SECTOR_CODE_MAP.get(raw_sec.upper(), raw_sec or "Hàng hóa")
        portal_url = str(_get(row, "url") or "").strip() or _build_official_portal_url(raw_code)
        imported.append(
            RadarTender(
                bid_code=raw_code,
                package_name=raw_name,
                procuring_entity=str(_get(row, "procuring_entity") or "").strip(),
                investor=str(_get(row, "procuring_entity") or "").strip(),
                sector=sec,
                estimated_price_vnd=est_price,
                contract_type=str(_get(row, "contract_type") or "").strip(),
                published_date=pub_d,
                closing_date=close_d,
                location=str(_get(row, "location") or "").strip(),
                status="Đang mời thầu",
                official_portal_url=portal_url,
                webform_summary=f"Nhập từ danh sách e-GP thật ({filename})",
                source_tag="imported_egp_file",
            )
        )

    if not imported:
        raise ValueError("Không trích xuất được dòng gói thầu hợp lệ nào từ tệp.")

    cache = load_radar_cache()
    existing = _parse_cached_tenders(cache)
    merged = _merge_and_dedupe_tenders(imported, existing)
    saved = save_radar_cache(
        tenders=merged,
        sync_source="imported_real",
        sync_message=f"Đã nhập thành công {len(imported)} gói thầu thật từ tệp '{filename}'.",
    )
    return len(imported), saved


# ------------------------------------------------------------------
# PURE PYTHON 0-100 SUITABILITY SCORING & MICRO-FLAGS (0 LLM COST)
# ------------------------------------------------------------------
def is_vault_empty(vault: CapabilityVault) -> bool:
    return (
        not (vault.company_name or "").strip()
        and len(vault.engineers) == 0
        and len(vault.financials) == 0
        and len(vault.similar_contracts) == 0
        and float(vault.credit_limit_vnd or 0) <= 0
    )


DOMAIN_TAXONOMY: Dict[str, Tuple[str, ...]] = {
    "cntt_pm": (
        "cntt", "cong nghe thong tin", "phan mem", "chuyen doi so", "co so du lieu", "csdl",
        "he thong thong tin", "cong thong tin", "ioc", "erp", "emr", "his", "pacs", "so hoa",
        "ky so", "ai", "tri tue nhan tao", "cloud", "dam may", "ung dung", "website", "du lieu",
        "an toan thong tin", "an ninh mang", "bao mat", "soc", "tich hop he thong", "dich vu cong",
    ),
    "vien_thong_mang": (
        "vien thong", "ha tang mang", "thiet bi mang", "mang loi", "switch", "router",
        "tuong lua", "firewall", "waf", "wifi", "cap quang", "truyen dan", "tong dai",
        "hoi nghi truyen hinh", "may chu", "server", "san", "trung tam du lieu", "may tinh",
        "camera", "giam sat giao thong", "thiet bi cntt",
    ),
    "y_te": (
        "thiet bi y te", "vat tu y te", "hoa chat xet nghiem", "thuoc", "duoc pham",
        "benh vien", "y te", "sieu am", "chan doan hinh anh", "phau thuat", "xet nghiem",
    ),
    "xay_lap": (
        "xay lap", "xay dung", "cong trinh", "giao thong", "cau duong", "cai tao",
        "sua chua", "nha lop hoc", "thuy loi", "de dieu", "thoat nuoc", "tram bien ap",
        "co dien", "duong bo", "mat duong", "kenh muong", "tru so",
    ),
    "tu_van": (
        "tu van", "khao sat", "thiet ke", "giam sat thi cong", "tham tra", "kiem toan",
        "lap quy hoach", "bao cao nghien cuu kha thi", "dinh gia",
    ),
    "canh_quan_cong_ich": (
        "canh quan", "chieu sang", "dich vu cong ich", "cay xanh", "thu gom rac",
        "chat thai", "quet duong", "tuoi nuoc", "rua duong", "ve sinh moi truong",
        "cong vien", "xu ly nuoc thai", "van chuyen rac", "duy tri cay xanh",
    ),
    "van_phong_giao_duc": (
        "van phong pham", "ban ghe", "sach giao khoa", "dong phuc", "in an",
        "suat an", "bep an", "thuc pham", "giao duc", "truong hoc",
    ),
}

DOMAIN_LABELS_VI: Dict[str, str] = {
    "cntt_pm": "CNTT & Phần mềm",
    "vien_thong_mang": "Viễn thông & Hạ tầng mạng",
    "y_te": "Thiết bị Y tế & Dược",
    "xay_lap": "Xây lắp & Công trình",
    "tu_van": "Tư vấn",
    "canh_quan_cong_ich": "Cảnh quan, Chiếu sáng & Dịch vụ công ích",
    "van_phong_giao_duc": "Văn phòng & Giáo dục",
}


def _has_word_phrase(norm_text: str, phrase: str) -> bool:
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(phrase)}(?![a-z0-9])", norm_text))


def _extract_domain_keywords(text: str) -> List[str]:
    norm = _norm_vn(text)
    matched: List[str] = []
    for grp, kws in DOMAIN_TAXONOMY.items():
        if any(_has_word_phrase(norm, kw) for kw in kws):
            matched.append(grp)
    return matched


def _evaluate_company_domain_fit(
    tender: RadarTender,
    vault: CapabilityVault,
) -> Tuple[Optional[bool], str, str]:
    """
    Compare tender title/sector against vault.business_sectors (or contract domains if sectors unset).
    Returns (is_match: bool | None, detail, formula).
    """
    declared = [s.strip() for s in (vault.business_sectors or []) if s.strip()]
    company_groups: set[str] = set()
    custom_tokens: List[str] = []

    if declared:
        for s in declared:
            grps = _extract_domain_keywords(s)
            company_groups.update(grps)
            norm_s = _norm_vn(s)
            if norm_s:
                custom_tokens.append(norm_s)
    else:
        for ct in vault.similar_contracts:
            company_groups.update(_extract_domain_keywords(f"{ct.domain} {ct.project_name}"))

    if not company_groups and not custom_tokens:
        return None, "", ""

    tender_hay = f"{tender.package_name} {tender.sector} {tender.webform_summary}"
    tender_norm = _norm_vn(tender_hay)
    tender_groups = set(_extract_domain_keywords(tender_hay))

    # Direct overlap on taxonomy groups or custom sector phrases
    overlap = company_groups.intersection(tender_groups)
    direct_kw_hit = any(tok in tender_norm for tok in custom_tokens if len(tok) >= 3)

    # Guard against IT/Tech sector falsely matching pure civil/urban-maintenance tenders
    if overlap or direct_kw_hit:
        comp_label = ", ".join(declared) if declared else ", ".join(DOMAIN_LABELS_VI.get(g, g) for g in sorted(company_groups))
        return True, f"Khớp lĩnh vực kinh doanh cốt lõi ({comp_label}).", f"domain_fit = MATCH ({comp_label})"

    # If tender clearly falls into a different domain (or declared sectors didn't match at all)
    if tender_groups or declared:
        t_labels = ", ".join(DOMAIN_LABELS_VI.get(g, g) for g in sorted(tender_groups)) if tender_groups else tender.sector
        c_labels = ", ".join(declared) if declared else ", ".join(DOMAIN_LABELS_VI.get(g, g) for g in sorted(company_groups))
        return (
            False,
            f"Gói thầu thuộc nhóm '{t_labels}', không nằm trong lĩnh vực kinh doanh cốt lõi của công ty ({c_labels}).",
            f"tender_domain ({t_labels}) ∩ company_sectors ({c_labels}) = ∅ => DOMAIN MISMATCH (NO-GO)",
        )
    return None, "", ""


def _evaluate_tender_detailed(
    tender: RadarTender,
    vault: CapabilityVault,
    existing_runs_by_code: Optional[Dict[str, str]] = None,
    today_override: Optional[date] = None,
) -> Tuple[RadarScoredTender, List[RadarCriteriaItem]]:
    today_dt = today_override or date.today()
    closing_dt = parse_flexible_date(tender.closing_date)
    days_remaining = (closing_dt - today_dt).days if closing_dt else None
    existing_run_id = (existing_runs_by_code or {}).get(tender.bid_code.upper())

    if is_vault_empty(vault):
        scored = RadarScoredTender(
            **tender.model_dump(),
            suitability_score=None,
            recommendation=None,
            red_flags=[],
            yellow_flags=[],
            days_remaining=days_remaining,
            existing_run_id=existing_run_id,
            score_breakdown={},
        )
        empty_criteria = [
            RadarCriteriaItem(
                id="rev", title="Năng lực Doanh thu 3 năm", score=0, max_score=30, status="WARN",
                formula="Chưa có dữ liệu Kho Năng lực", detail="Vui lòng nhập Hồ sơ Năng lực / Excel để hệ thống chấm điểm tự động.",
            ),
            RadarCriteriaItem(
                id="fin", title="Năng lực Tài chính Ròng & Chống Overtrading", score=0, max_score=25, status="WARN",
                formula="Chưa khai báo hạn mức tín dụng", detail="Nhập hạn mức tín dụng & HĐ dở dang để kiểm tra Overtrading.",
            ),
            RadarCriteriaItem(
                id="ct", title="Hợp đồng Tương tự & Lĩnh vực", score=0, max_score=20, status="WARN",
                formula="Chưa có danh sách HĐ tương tự", detail="Nhập hợp đồng đã nghiệm thu để kiểm tra ngưỡng ≥ 50% giá gói.",
            ),
            RadarCriteriaItem(
                id="hr", title="Nhân sự Sẵn sàng & Hạn chứng chỉ", score=0, max_score=15, status="WARN",
                formula="Chưa có danh sách nhân sự", detail="Nhập danh sách nhân sự & hạn chứng chỉ trong Kho Năng lực.",
            ),
            RadarCriteriaItem(
                id="time", title="Tiến độ chuẩn bị & Điều kiện hợp đồng", score=0, max_score=10, status="WARN",
                formula=f"Đóng thầu: {tender.closing_date or 'Chưa rõ'}", detail="Kiểm tra tiến độ đóng thầu và loại hợp đồng.",
            ),
        ]
        return scored, empty_criteria

    red_flags: List[RadarFlag] = []
    yellow_flags: List[RadarFlag] = []
    criteria: List[RadarCriteriaItem] = []

    price = float(tender.estimated_price_vnd or 0)

    # 1. Năng lực Doanh thu (30đ)
    score_rev = 30
    sorted_fin = sorted(vault.financials, key=lambda f: f.year, reverse=True)[:3]
    if not sorted_fin:
        score_rev = 15
        rev_formula = "vault.financials = [] => cần bổ sung BCTC 3 năm"
        rev_detail = "Kho Năng lực chưa nhập doanh thu 3 năm gần nhất để đối chiếu tự động với giá gói thầu."
        yellow_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-rev-empty",
                short_label="Chưa có BCTC 3 năm",
                detail=rev_detail,
                formula=rev_formula,
                category="revenue",
            )
        )
        criteria.append(RadarCriteriaItem(id="rev", title="Năng lực Doanh thu 3 năm", score=score_rev, max_score=30, status="WARN", formula=rev_formula, detail=rev_detail))
    elif price > 0:
        avg_rev = sum(float(f.revenue_vnd or 0) for f in sorted_fin) / len(sorted_fin)
        if avg_rev < 1.0 * price:
            score_rev = 0
            shortfall = price - avg_rev
            rev_formula = f"avg_rev ({fmt_vnd_words(avg_rev)}) < 1.0 × Giá gói ({fmt_vnd_words(price)}) => FAIL"
            rev_detail = f"Doanh thu bình quân {len(sorted_fin)} năm đạt {fmt_vnd_words(avg_rev)}, thấp hơn giá gói {fmt_vnd_words(price)} (thiếu {fmt_vnd_words(shortfall)}). Cần cân nhắc Liên danh."
            red_flags.append(
                RadarFlag(
                    id=f"{tender.bid_code}-rev-fail",
                    short_label="Thiếu doanh thu 3 năm",
                    detail=rev_detail,
                    formula=rev_formula,
                    category="revenue",
                )
            )
            criteria.append(RadarCriteriaItem(id="rev", title="Năng lực Doanh thu 3 năm", score=score_rev, max_score=30, status="FAIL", formula=rev_formula, detail=rev_detail))
        elif avg_rev < 1.5 * price:
            score_rev = 18
            target_15 = price * 1.5
            rev_formula = f"1.0 × Giá gói <= avg_rev ({fmt_vnd_words(avg_rev)}) < 1.5 × Giá gói ({fmt_vnd_words(target_15)})"
            rev_detail = f"Doanh thu bình quân đạt {fmt_vnd_words(avg_rev)}, đạt ≥ 1,0× nhưng thấp hơn ngưỡng an toàn 1,5× ({fmt_vnd_words(target_15)})."
            yellow_flags.append(
                RadarFlag(
                    id=f"{tender.bid_code}-rev-warn",
                    short_label="Doanh thu cận ngưỡng 1,5×",
                    detail=rev_detail,
                    formula=rev_formula,
                    category="revenue",
                )
            )
            criteria.append(RadarCriteriaItem(id="rev", title="Năng lực Doanh thu 3 năm", score=score_rev, max_score=30, status="WARN", formula=rev_formula, detail=rev_detail))
        else:
            rev_formula = f"avg_rev ({fmt_vnd_words(avg_rev)}) >= 1.5 × Giá gói ({fmt_vnd_words(price * 1.5)}) => PASS"
            rev_detail = f"Doanh thu bình quân {len(sorted_fin)} năm đạt {fmt_vnd_words(avg_rev)}, vượt xa ngưỡng an toàn 1,5× giá gói."
            criteria.append(RadarCriteriaItem(id="rev", title="Năng lực Doanh thu 3 năm", score=score_rev, max_score=30, status="PASS", formula=rev_formula, detail=rev_detail))
    else:
        score_rev = 24
        criteria.append(RadarCriteriaItem(id="rev", title="Năng lực Doanh thu 3 năm", score=score_rev, max_score=30, status="PASS", formula="Chưa công bố giá gói dự toán trên E-TBMT", detail="Đã có BCTC 3 năm trong Kho Năng lực."))

    # 2. Năng lực Tài chính Ròng / Chống Overtrading (25đ)
    score_fin = 25
    ongoing_contracts = [
        c for c in vault.similar_contracts if c.status == "ongoing" and float(c.remaining_value_vnd or 0) > 0
    ]
    ongoing_remaining_sum = sum(float(c.remaining_value_vnd or 0) for c in ongoing_contracts)
    ongoing_obligation = round(ongoing_remaining_sum * 0.15)
    credit_limit = float(vault.credit_limit_vnd or 0)
    net_finance = credit_limit - ongoing_obligation
    working_capital_need = round(price * 0.25) if price > 0 else 0

    if credit_limit <= 0:
        score_fin = 10
        fin_formula = "credit_limit_vnd = 0 => không thể tính NetFinance"
        fin_detail = "Chưa khai báo hạn mức tín dụng ngân hàng trong Kho Năng lực để đánh giá rủi ro Overtrading."
        yellow_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-fin-empty",
                short_label="Chưa nhập hạn mức tín dụng",
                detail=fin_detail,
                formula=fin_formula,
                category="overtrading",
            )
        )
        criteria.append(RadarCriteriaItem(id="fin", title="Năng lực Tài chính Ròng & Chống Overtrading", score=score_fin, max_score=25, status="WARN", formula=fin_formula, detail=fin_detail))
    elif price > 0 and net_finance < working_capital_need:
        score_fin = 0
        gap = working_capital_need - net_finance
        fin_formula = (
            f"NetFinance = {fmt_vnd_words(credit_limit)} - {fmt_vnd_words(ongoing_obligation)} "
            f"= {fmt_vnd_words(net_finance)} < 25% × Giá gói ({fmt_vnd_words(working_capital_need)}) => OVERTRADING"
        )
        fin_detail = (
            f"Năng lực tài chính ròng ({fmt_vnd_words(net_finance)}) sau khi trừ nghĩa vụ {len(ongoing_contracts)} "
            f"HĐ dở dang ({fmt_vnd_words(ongoing_obligation)}) không đủ vốn lưu động ước tính 25% giá gói "
            f"({fmt_vnd_words(working_capital_need)}, thiếu {fmt_vnd_words(gap)})."
        )
        red_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-overtrading",
                short_label="Nguy cơ Overtrading",
                detail=fin_detail,
                formula=fin_formula,
                category="overtrading",
            )
        )
        criteria.append(RadarCriteriaItem(id="fin", title="Năng lực Tài chính Ròng & Chống Overtrading", score=score_fin, max_score=25, status="FAIL", formula=fin_formula, detail=fin_detail))
    elif price > 0 and net_finance < working_capital_need * 1.25:
        score_fin = 16
        fin_formula = f"NetFinance ({fmt_vnd_words(net_finance)}) < 1.25 × Vốn lưu động ({fmt_vnd_words(working_capital_need * 1.25)})"
        fin_detail = f"Năng lực tài chính ròng đạt {fmt_vnd_words(net_finance)}, chỉ cao hơn nhẹ so với nhu cầu vốn lưu động ước tính 25% giá gói ({fmt_vnd_words(working_capital_need)})."
        yellow_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-fin-tight",
                short_label="Vốn lưu động sát ngưỡng",
                detail=fin_detail,
                formula=fin_formula,
                category="overtrading",
            )
        )
        criteria.append(RadarCriteriaItem(id="fin", title="Năng lực Tài chính Ròng & Chống Overtrading", score=score_fin, max_score=25, status="WARN", formula=fin_formula, detail=fin_detail))
    else:
        fin_formula = (
            f"NetFinance = {fmt_vnd_words(credit_limit)} - {fmt_vnd_words(ongoing_obligation)} "
            f"= {fmt_vnd_words(net_finance)} >= 25% × Giá gói ({fmt_vnd_words(working_capital_need)}) => PASS"
        )
        fin_detail = f"Dư địa hạn mức tín dụng ròng ({fmt_vnd_words(net_finance)}) đáp ứng an toàn vốn lưu động dự kiến."
        criteria.append(RadarCriteriaItem(id="fin", title="Năng lực Tài chính Ròng & Chống Overtrading", score=score_fin, max_score=25, status="PASS", formula=fin_formula, detail=fin_detail))

    # 3. Hợp đồng Tương tự & Lĩnh vực cốt lõi (20đ)
    domain_match, dom_detail, dom_formula = _evaluate_company_domain_fit(tender, vault)
    score_ct = 20
    completed_cts = [c for c in vault.similar_contracts if c.status != "ongoing"]
    req_ct_val = round(price * 0.50) if price > 0 else 0

    if domain_match is False:
        score_ct = 0
        red_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-domain-mismatch",
                short_label="Lệch lĩnh vực kinh doanh cốt lõi",
                detail=dom_detail,
                formula=dom_formula,
                category="domain_mismatch",
            )
        )
        criteria.append(
            RadarCriteriaItem(
                id="ct",
                title="Hợp đồng Tương tự & Lĩnh vực cốt lõi",
                score=0,
                max_score=20,
                status="FAIL",
                formula=dom_formula,
                detail=dom_detail,
            )
        )
    elif not vault.similar_contracts:
        score_ct = 5
        ct_formula = "vault.similar_contracts = []"
        ct_detail = "Kho Năng lực chưa có danh sách hợp đồng đã hoàn thành để kiểm tra tiêu chuẩn ≥ 50% giá gói."
        yellow_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-ct-empty",
                short_label="Chưa có HĐ tương tự",
                detail=ct_detail,
                formula=ct_formula,
                category="similar_contract",
            )
        )
        criteria.append(RadarCriteriaItem(id="ct", title="Hợp đồng Tương tự & Lĩnh vực cốt lõi", score=score_ct, max_score=20, status="WARN", formula=ct_formula, detail=ct_detail))
    elif price > 0:
        qualifying_cts = [c for c in completed_cts if float(c.value_vnd or 0) >= req_ct_val]
        if not qualifying_cts:
            score_ct = 0
            max_ct = max((float(c.value_vnd or 0) for c in completed_cts), default=0.0)
            ct_formula = f"max(HĐ hoàn thành) = {fmt_vnd_words(max_ct)} < 50% × Giá gói ({fmt_vnd_words(req_ct_val)}) => FAIL"
            ct_detail = f"Không có hợp đồng hoàn thành nào đạt tối thiểu 50% giá gói ({fmt_vnd_words(req_ct_val)}). HĐ lớn nhất hiện đạt {fmt_vnd_words(max_ct)}."
            red_flags.append(
                RadarFlag(
                    id=f"{tender.bid_code}-ct-fail",
                    short_label="Thiếu HĐ tương tự ≥ 50%",
                    detail=ct_detail,
                    formula=ct_formula,
                    category="similar_contract",
                )
            )
            criteria.append(RadarCriteriaItem(id="ct", title="Hợp đồng Tương tự & Lĩnh vực cốt lõi", score=score_ct, max_score=20, status="FAIL", formula=ct_formula, detail=ct_detail))
        else:
            tender_domains = set(_extract_domain_keywords(f"{tender.package_name} {tender.sector}"))
            matched_domain = domain_match is True
            if not matched_domain:
                if not tender_domains:
                    matched_domain = True
                else:
                    for c in qualifying_cts:
                        ct_domains = set(_extract_domain_keywords(f"{c.domain} {c.project_name}"))
                        if tender_domains.intersection(ct_domains):
                            matched_domain = True
                            break
            if not matched_domain:
                score_ct = 12
                ct_formula = f"count(HĐ >= 50%) = {len(qualifying_cts)}, domain_match = False"
                ct_detail = f"Có {len(qualifying_cts)} HĐ đạt giá trị ≥ {fmt_vnd_words(req_ct_val)}, nhưng từ khóa lĩnh vực chưa khớp trực tiếp với '{tender.sector}' / tên gói thầu."
                yellow_flags.append(
                    RadarFlag(
                        id=f"{tender.bid_code}-ct-domain",
                        short_label="HĐ tương tự khác lĩnh vực",
                        detail=ct_detail,
                        formula=ct_formula,
                        category="similar_contract",
                    )
                )
                criteria.append(RadarCriteriaItem(id="ct", title="Hợp đồng Tương tự & Lĩnh vực cốt lõi", score=score_ct, max_score=20, status="WARN", formula=ct_formula, detail=ct_detail))
            else:
                max_ct = max(float(c.value_vnd or 0) for c in qualifying_cts)
                ct_formula = f"count(HĐ >= {fmt_vnd_words(req_ct_val)}) = {len(qualifying_cts)} (Max: {fmt_vnd_words(max_ct)}) & domain_match = True => PASS"
                ct_detail = f"Có {len(qualifying_cts)} hợp đồng hoàn thành đạt ngưỡng ≥ 50% giá gói và trùng khớp lĩnh vực cốt lõi."
                criteria.append(RadarCriteriaItem(id="ct", title="Hợp đồng Tương tự & Lĩnh vực cốt lõi", score=score_ct, max_score=20, status="PASS", formula=ct_formula, detail=ct_detail))
    else:
        criteria.append(RadarCriteriaItem(id="ct", title="Hợp đồng Tương tự & Lĩnh vực cốt lõi", score=score_ct, max_score=20, status="PASS", formula=f"Có {len(completed_cts)} HĐ hoàn thành trong Kho", detail="Chờ công bố giá gói để đối chiếu ngưỡng 50%."))

    # 4. Nhân sự & Chứng chỉ tại ngày đóng thầu (15đ)
    score_hr = 15
    ref_close = closing_dt or (today_dt + timedelta(days=14))
    if not vault.engineers:
        score_hr = 6
        hr_formula = "vault.engineers = []"
        hr_detail = "Chưa nhập danh sách nhân sự chủ chốt & hạn chứng chỉ trong Kho Năng lực."
        yellow_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-hr-empty",
                short_label="Chưa có hồ sơ nhân sự",
                detail=hr_detail,
                formula=hr_formula,
                category="personnel_cert",
            )
        )
        criteria.append(
            RadarCriteriaItem(
                id="hr",
                title="Nhân sự Sẵn sàng & Hạn chứng chỉ",
                score=score_hr,
                max_score=15,
                status="WARN",
                formula=hr_formula,
                detail=hr_detail,
            )
        )
    else:
        # Deduplicate personnel by full_name so 1 employee with multiple cert rows counts once
        staff_map: Dict[str, Dict[str, Any]] = {}
        for eng in vault.engineers:
            key = (eng.full_name or eng.id).strip().lower()
            entry = staff_map.get(key)
            if entry is None:
                entry = {
                    "name": eng.full_name or eng.id,
                    "role": eng.role or "",
                    "is_busy": False,
                    "busy_label": "",
                    "busy_formula": "",
                    "is_expired": False,
                    "expired_label": "",
                    "expired_formula": "",
                }
                staff_map[key] = entry

            # Check certificate expiry against closing date (< ref_close => expired)
            exp_dt = parse_flexible_date(eng.expiry_date)
            if exp_dt and exp_dt < ref_close and not entry["is_expired"]:
                entry["is_expired"] = True
                entry["expired_label"] = f"{eng.full_name} ({eng.certificate_name or eng.role})"
                entry["expired_formula"] = (
                    f"{eng.full_name}: expiry {exp_dt.isoformat()} < closing {ref_close.isoformat()}"
                )
            elif not entry["is_expired"]:
                for cert in eng.certificates or []:
                    c_exp = parse_flexible_date(cert.expiry_date)
                    if c_exp and c_exp < ref_close:
                        entry["is_expired"] = True
                        entry["expired_label"] = f"{eng.full_name} ({cert.cert_name})"
                        entry["expired_formula"] = (
                            f"{eng.full_name} [{cert.cert_name}]: expiry {c_exp.isoformat()} < closing {ref_close.isoformat()}"
                        )
                        break

            # Inclusive busy check against closing date (busy_until >= ref_close or active project without end date)
            busy_dt = parse_flexible_date(eng.busy_until)
            is_busy_here = bool(busy_dt and busy_dt >= ref_close) or (
                bool((eng.current_project or "").strip()) and busy_dt is None
            )
            if is_busy_here and not entry["is_busy"]:
                entry["is_busy"] = True
                proj_suffix = f" — {eng.current_project}" if eng.current_project else ""
                if busy_dt:
                    entry["busy_label"] = f"{eng.full_name} (bận đến {busy_dt.isoformat()}{proj_suffix})"
                    entry["busy_formula"] = (
                        f"{eng.full_name}: busy_until {busy_dt.isoformat()} >= closing {ref_close.isoformat()}"
                    )
                else:
                    entry["busy_label"] = f"{eng.full_name} ({eng.current_project})"
                    entry["busy_formula"] = f"{eng.full_name}: đang giữ dự án '{eng.current_project}'"

        staff_list = list(staff_map.values())
        total_staff = len(staff_list)
        ready_valid_staff = sum(1 for s in staff_list if not s["is_busy"] and not s["is_expired"])
        busy_staff = sum(1 for s in staff_list if s["is_busy"])
        expired_staff = sum(1 for s in staff_list if s["is_expired"])
        free_expired_staff = sum(1 for s in staff_list if (not s["is_busy"]) and s["is_expired"])
        busy_expired_staff = sum(1 for s in staff_list if s["is_busy"] and s["is_expired"])

        expired_names = [s["expired_label"] for s in staff_list if s["is_expired"] and s["expired_label"]]
        expired_formulas = [s["expired_formula"] for s in staff_list if s["is_expired"] and s["expired_formula"]]
        busy_names = [s["busy_label"] for s in staff_list if s["is_busy"] and s["busy_label"]]
        busy_formulas = [s["busy_formula"] for s in staff_list if s["is_busy"] and s["busy_formula"]]

        # Estimate required minimum team size from tender value (shared with finance_engine):
        # < 5 tỷ => 3, 5-20 tỷ => 5, 20-50 tỷ => 8, > 50 tỷ => 12
        required_team = estimate_required_team_size(price)

        # Build transparent breakdown string leading with positive available headcount
        breakdown_parts: List[str] = []
        if busy_staff > 0:
            breakdown_parts.append(f"{busy_staff} đang bận")
        if expired_staff > 0:
            if busy_expired_staff > 0:
                breakdown_parts.append(
                    f"{expired_staff} hết hạn CC ({free_expired_staff} rảnh hết hạn, {busy_expired_staff} bận hết hạn) — cần loại trừ khi lập E-HSDT"
                )
            else:
                breakdown_parts.append(
                    f"{expired_staff} hết hạn CC ({free_expired_staff} rảnh hết hạn) — cần loại trừ khi lập E-HSDT"
                )

        if breakdown_parts:
            hr_detail = (
                f"Sẵn sàng & còn hạn CC: {ready_valid_staff} / {total_staff} nhân sự "
                f"({' • '.join(breakdown_parts)})."
            )
        else:
            hr_detail = (
                f"Sẵn sàng & còn hạn CC: {ready_valid_staff} / {total_staff} nhân sự "
                f"(100% đội ngũ hợp lệ chứng chỉ và sẵn sàng huy động tại ngày đóng thầu {ref_close.isoformat()})."
            )

        sum_check = f"{ready_valid_staff} sẵn sàng + {busy_staff} đang bận + {free_expired_staff} rảnh hết hạn = {total_staff}"

        # Small/key-staff-only vault (total_staff < required_team): judge by whether all entered key staff are ready
        is_large_roster = total_staff >= required_team
        if is_large_roster:
            if ready_valid_staff >= required_team * 2:
                if expired_staff == 0:
                    score_hr = 15
                    hr_status = "PASS"
                else:
                    score_hr = 13
                    hr_status = "PASS"
                    yellow_flags.append(
                        RadarFlag(
                            id=f"{tender.bid_code}-hr-expired-exclude",
                            short_label=f"Loại trừ {expired_staff} NS hết hạn CC",
                            detail=(
                                f"Đội ngũ dư dả ({ready_valid_staff}/{total_staff} nhân sự sẵn sàng & còn hạn CC), "
                                f"chỉ cần lưu ý không chọn {expired_staff} nhân sự đã hết hạn chứng chỉ "
                                f"({free_expired_staff} rảnh hết hạn, {busy_expired_staff} bận hết hạn) vào E-HSDT."
                            ),
                            formula=f"ready_valid = {ready_valid_staff} >= 2 × {required_team} | expired = {expired_staff} => PASS (lưu ý loại trừ)",
                            category="personnel_cert",
                        )
                    )
                hr_formula = (
                    f"Sẵn sàng hợp lệ = {ready_valid_staff} ≥ {required_team * 2} (2× ngưỡng gói {required_team} NS) "
                    f"| Kiểm chứng: {sum_check} => PASS"
                )
            elif ready_valid_staff >= required_team:
                score_hr = 11
                hr_status = "WARN"
                yellow_flags.append(
                    RadarFlag(
                        id=f"{tender.bid_code}-hr-tight",
                        short_label=f"Biên dự phòng nhân sự mỏng ({ready_valid_staff} NS)",
                        detail=(
                            f"Hiện có {ready_valid_staff}/{total_staff} nhân sự sẵn sàng & còn hạn CC "
                            f"(đạt ngưỡng tối thiểu {required_team} NS nhưng dưới mức an toàn {required_team * 2} NS; "
                            f"{busy_staff} đang bận, {expired_staff} hết hạn CC)."
                        ),
                        formula=f"{required_team} <= ready_valid ({ready_valid_staff}) < {required_team * 2} | {sum_check} => WARN",
                        category="personnel_conflict",
                    )
                )
                hr_formula = (
                    f"Sẵn sàng hợp lệ = {ready_valid_staff} (đạt tối thiểu {required_team}, dưới mức an toàn {required_team * 2}) "
                    f"| Kiểm chứng: {sum_check} => WARN"
                )
            else:
                # Genuinely short of eligible staff to bid (< required_team)
                score_hr = 0 if ready_valid_staff == 0 else min(5, max(2, round(5 * ready_valid_staff / required_team)))
                hr_status = "FAIL"
                if expired_staff > 0:
                    red_flags.append(
                        RadarFlag(
                            id=f"{tender.bid_code}-hr-expired",
                            short_label="Thiếu nhân sự hợp lệ (hết hạn CC)",
                            detail=(
                                f"Chỉ còn {ready_valid_staff}/{total_staff} nhân sự sẵn sàng hợp lệ (cần tối thiểu {required_team} NS); "
                                f"có {expired_staff} nhân sự hết hạn chứng chỉ trước {ref_close.isoformat()}: {', '.join(expired_names[:3])}."
                            ),
                            formula=f"ready_valid = {ready_valid_staff} < {required_team}; " + "; ".join(expired_formulas[:2]) + " => FAIL",
                            category="personnel_cert",
                        )
                    )
                if busy_staff > 0:
                    red_flags.append(
                        RadarFlag(
                            id=f"{tender.bid_code}-hr-busy",
                            short_label="Thiếu nhân sự do trùng lịch dự án",
                            detail=(
                                f"Chỉ còn {ready_valid_staff}/{total_staff} nhân sự sẵn sàng hợp lệ (cần tối thiểu {required_team} NS); "
                                f"có {busy_staff} nhân sự đang bận dự án khác qua ngày đóng thầu {ref_close.isoformat()}: {', '.join(busy_names[:3])}."
                            ),
                            formula=f"ready_valid = {ready_valid_staff} < {required_team}; " + "; ".join(busy_formulas[:2]) + " => FAIL",
                            category="personnel_conflict",
                        )
                    )
                if expired_staff == 0 and busy_staff == 0:
                    red_flags.append(
                        RadarFlag(
                            id=f"{tender.bid_code}-hr-shortage",
                            short_label=f"Thiếu nhân sự ({ready_valid_staff}/{required_team} NS)",
                            detail=f"Hiện chỉ có {ready_valid_staff} nhân sự sẵn sàng, chưa đạt quy mô tối thiểu {required_team} nhân sự cho gói thầu.",
                            formula=f"ready_valid = {ready_valid_staff} < required_team ({required_team}) => FAIL",
                            category="personnel_conflict",
                        )
                    )
                hr_formula = (
                    f"Sẵn sàng hợp lệ = {ready_valid_staff} < ngưỡng tối thiểu {required_team} NS "
                    f"| Kiểm chứng: {sum_check} => FAIL"
                )
        else:
            # Small profile with fewer total entered key staff than required_team
            if ready_valid_staff == total_staff:
                score_hr = 15
                hr_status = "PASS"
                hr_formula = f"Tất cả {total_staff}/{total_staff} nhân sự chủ chốt đã khai báo đều sẵn sàng & còn hạn CC tại {ref_close.isoformat()} => PASS"
            else:
                score_hr = 0 if ready_valid_staff == 0 else 4
                hr_status = "FAIL"
                if expired_staff > 0:
                    red_flags.append(
                        RadarFlag(
                            id=f"{tender.bid_code}-hr-expired",
                            short_label="Hết hạn chứng chỉ trước đóng thầu",
                            detail=(
                                f"{expired_staff} nhân sự chủ chốt có chứng chỉ hết hạn trước ngày đóng thầu "
                                f"{ref_close.isoformat()}: {', '.join(expired_names[:3])}."
                            ),
                            formula="; ".join(expired_formulas[:2]) + " => EXPIRED",
                            category="personnel_cert",
                        )
                    )
                if busy_staff > 0:
                    red_flags.append(
                        RadarFlag(
                            id=f"{tender.bid_code}-hr-busy",
                            short_label="Trùng lịch nhân sự chủ chốt",
                            detail=(
                                f"{busy_staff} nhân sự chủ chốt đang huy động tại dự án khác vượt qua ngày đóng thầu "
                                f"{ref_close.isoformat()}: {', '.join(busy_names[:3])}."
                            ),
                            formula="; ".join(busy_formulas[:2]) + " => CONFLICT",
                            category="personnel_conflict",
                        )
                    )
                hr_formula = (
                    f"Sẵn sàng hợp lệ = {ready_valid_staff} / {total_staff} nhân sự chủ chốt "
                    f"| Kiểm chứng: {sum_check} => FAIL"
                )

        criteria.append(
            RadarCriteriaItem(
                id="hr",
                title="Nhân sự Sẵn sàng & Hạn chứng chỉ",
                score=score_hr,
                max_score=15,
                status=hr_status,  # type: ignore[arg-type]
                formula=hr_formula,
                detail=hr_detail,
            )
        )

    # 5. Thời gian chuẩn bị & Điều kiện hợp đồng sơ bộ (10đ)
    score_time = 10
    time_notes: List[str] = []
    time_formulas: List[str] = []
    if days_remaining is not None:
        if days_remaining < 0:
            score_time -= 10
            time_formulas.append(f"closing_date ({tender.closing_date}) < today ({today_dt.isoformat()})")
            time_notes.append(f"Gói thầu đã quá hạn đóng thầu {abs(days_remaining)} ngày.")
            red_flags.append(
                RadarFlag(
                    id=f"{tender.bid_code}-time-passed",
                    short_label="Đã quá hạn đóng thầu",
                    detail=f"Gói thầu đã đóng thầu ngày {tender.closing_date} (quá hạn {abs(days_remaining)} ngày).",
                    formula=f"closing_date ({tender.closing_date}) < today ({today_dt.isoformat()})",
                    category="timeline",
                )
            )
        elif days_remaining < 5:
            score_time -= 5
            time_formulas.append(f"days_remaining = {days_remaining} ngày < 5 ngày")
            time_notes.append(f"Gấp tiến độ: còn {days_remaining} ngày đến hạn đóng thầu.")
            yellow_flags.append(
                RadarFlag(
                    id=f"{tender.bid_code}-time-urgent",
                    short_label=f"Còn {days_remaining} ngày đóng thầu",
                    detail=(
                        f"Thời gian chuẩn bị E-HSDT gấp (còn {days_remaining} ngày đến hạn {tender.closing_date}), "
                        "cần ưu tiên lập tổ thầu và kiểm tra bảo lãnh dự thầu ngay."
                    ),
                    formula=f"days_remaining = {days_remaining} ngày < 5 ngày (Gấp tiến độ)",
                    category="timeline",
                )
            )

    if "trọn gói" in (tender.contract_type or "").lower() and (tender.duration_months or 0) >= 18:
        score_time -= 5
        time_formulas.append(f"Trọn gói & duration = {tender.duration_months} tháng >= 18T")
        time_notes.append(f"Hợp đồng trọn gói {tender.duration_months} tháng có rủi ro trượt giá.")
        yellow_flags.append(
            RadarFlag(
                id=f"{tender.bid_code}-contract-lumpsum",
                short_label=f"Trọn gói {tender.duration_months}T — rủi ro trượt giá",
                detail=(
                    f"Hợp đồng trọn gói kéo dài {tender.duration_months} tháng (≥ 18 tháng) dễ chịu rủi ro trượt giá "
                    "thiết bị/tỷ giá và áp lực dòng tiền lưu động."
                ),
                formula=f"contract_type = Trọn gói & duration = {tender.duration_months} tháng >= 18 tháng",
                category="contract_terms",
            )
        )

    score_time = max(0, score_time)
    criteria.append(
        RadarCriteriaItem(
            id="time",
            title="Tiến độ chuẩn bị & Điều kiện hợp đồng",
            score=score_time,
            max_score=10,
            status="PASS" if score_time == 10 else ("FAIL" if score_time == 0 else "WARN"),
            formula="; ".join(time_formulas) if time_formulas else f"Còn {days_remaining} ngày • {tender.contract_type or 'Hợp đồng tiêu chuẩn'} => PASS",
            detail=" ".join(time_notes) if time_notes else "Tiến độ chuẩn bị hồ sơ hợp lý và điều kiện hợp đồng trong ngưỡng an toàn.",
        )
    )

    raw_total = max(0, min(100, score_rev + score_fin + score_ct + score_hr + score_time))

    # Hard Red-Flag Score Cap:
    # - 1 Red Flag => capped at <= 69/100
    # - 2+ Red Flags => capped at <= 54/100
    # - Domain Mismatch => capped at <= 45/100 and verdict NO-GO
    has_domain_mismatch = any(f.category == "domain_mismatch" for f in red_flags)
    if len(red_flags) >= 2:
        total_score = min(raw_total, 54)
    elif len(red_flags) == 1:
        total_score = min(raw_total, 69)
    else:
        total_score = raw_total
    if has_domain_mismatch:
        total_score = min(total_score, 45)

    capacity_fail = any(
        f.category in ("revenue", "overtrading", "similar_contract") for f in red_flags
    )
    not_expired_bid = days_remaining is None or days_remaining >= 0

    if has_domain_mismatch:
        recommendation = "NO-GO"
    elif total_score >= 75 and len(red_flags) == 0:
        recommendation = "GO"
    elif capacity_fail and not_expired_bid and (score_hr >= 5 or total_score >= 30):
        recommendation = "LIÊN DANH"
    elif total_score >= 50:
        recommendation = "CẢNH BÁO"
    else:
        recommendation = "NO-GO"

    scored = RadarScoredTender(
        **tender.model_dump(),
        suitability_score=total_score,
        recommendation=recommendation,  # type: ignore[arg-type]
        red_flags=red_flags,
        yellow_flags=yellow_flags,
        days_remaining=days_remaining,
        existing_run_id=existing_run_id,
        domain_match=domain_match,
        score_breakdown={
            "revenue": score_rev,
            "net_finance": score_fin,
            "similar_contracts": score_ct,
            "personnel": score_hr,
            "timeline_contract": score_time,
        },
    )
    return scored, criteria


def score_radar_tender(
    tender: RadarTender,
    vault: CapabilityVault,
    existing_runs_by_code: Optional[Dict[str, str]] = None,
    today_override: Optional[date] = None,
) -> RadarScoredTender:
    scored, _ = _evaluate_tender_detailed(
        tender=tender,
        vault=vault,
        existing_runs_by_code=existing_runs_by_code,
        today_override=today_override,
    )
    return scored


def build_radar_feed_response(
    vault: CapabilityVault,
    cache_state: Dict[str, Any],
    q: str = "",
    sector: str = "",
    min_price_ty: Optional[float] = None,
    max_price_ty: Optional[float] = None,
    status: str = "",
    score_filter: str = "all",
    verdict: str = "all",
    flag_filter: str = "all",
    sort_by: str = "score_desc",
    match_company_sector: bool = False,
    page: int = 1,
    page_size: int = 15,
) -> RadarFeedResponse:
    tenders = _parse_cached_tenders(cache_state)

    existing_runs_by_code: Dict[str, str] = {}
    for summary in list_run_summaries():
        code = (summary.bid_code or "").strip().upper()
        if code and code not in existing_runs_by_code:
            existing_runs_by_code[code] = summary.run_id

    scored_all = [
        score_radar_tender(t, vault, existing_runs_by_code=existing_runs_by_code)
        for t in tenders
    ]

    summary_counts = RadarSummaryCounts(
        go_count=sum(1 for t in scored_all if t.recommendation == "GO"),
        warning_count=sum(1 for t in scored_all if t.recommendation == "CẢNH BÁO"),
        jv_count=sum(1 for t in scored_all if t.recommendation == "LIÊN DANH"),
        nogo_count=sum(1 for t in scored_all if t.recommendation == "NO-GO"),
        red_flag_tenders=sum(1 for t in scored_all if len(t.red_flags) > 0),
    )

    q_norm = _norm_vn(q)
    sector_norm = _norm_vn(sector)
    status_norm = _norm_vn(status)
    verdict_clean = (verdict or "all").strip().upper()

    filtered: List[RadarScoredTender] = []
    for st in scored_all:
        if match_company_sector and st.domain_match is not True:
            continue

        if q_norm:
            hay = _norm_vn(
                f"{st.bid_code} {st.package_name} {st.procuring_entity} {st.investor} {st.location} {st.sector}"
            )
            if q_norm not in hay:
                continue
        if sector_norm and sector_norm not in ("all", "tat ca"):
            if _norm_vn(st.sector) != sector_norm:
                continue
        if status_norm and status_norm not in ("all", "tat ca"):
            if status_norm not in _norm_vn(st.status):
                continue
        if min_price_ty is not None and min_price_ty > 0:
            if (st.estimated_price_vnd or 0) < min_price_ty * 1_000_000_000:
                continue
        if max_price_ty is not None and max_price_ty > 0:
            if (st.estimated_price_vnd or 0) > max_price_ty * 1_000_000_000:
                continue

        if verdict_clean not in ("", "ALL", "TẤT CẢ"):
            if (st.recommendation or "").upper() != verdict_clean:
                continue

        if flag_filter == "red_flags" and len(st.red_flags) == 0:
            continue
        elif flag_filter == "yellow_flags" and len(st.yellow_flags) == 0:
            continue
        elif flag_filter == "no_red_flags" and len(st.red_flags) > 0:
            continue

        if score_filter == "go":
            if st.suitability_score is None or st.suitability_score < 75:
                continue
        elif score_filter == "red_flags":
            if len(st.red_flags) == 0:
                continue
        elif score_filter == "consortium":
            if st.recommendation != "LIÊN DANH":
                continue

        filtered.append(st)

    if sort_by == "closing_asc":
        filtered.sort(key=lambda x: (x.closing_date or "9999-12-31", -(x.suitability_score or -1)))
    elif sort_by == "price_desc":
        filtered.sort(key=lambda x: (-(x.estimated_price_vnd or 0.0), x.closing_date or "9999-12-31"))
    elif sort_by == "newest":
        filtered.sort(key=lambda x: (x.published_date or "0000-00-00", x.bid_code), reverse=True)
    else:
        filtered.sort(
            key=lambda x: (
                -(x.suitability_score if x.suitability_score is not None else -1),
                x.closing_date or "9999-12-31",
            )
        )

    safe_page_size = max(1, min(100, int(page_size)))
    total_filtered = len(filtered)
    total_pages = max(1, math.ceil(total_filtered / safe_page_size))
    safe_page = max(1, min(total_pages, int(page)))
    start_idx = (safe_page - 1) * safe_page_size
    page_items = filtered[start_idx : start_idx + safe_page_size]

    last_ts = str(cache_state.get("last_synced_at") or now_iso())
    sync_src = cache_state.get("sync_source") or "sync_error"
    if sync_src not in ("live_egp", "cached_sync", "imported_real", "sync_error"):
        sync_src = "sync_error"
    sync_msg = str(cache_state.get("sync_message") or "")

    return RadarFeedResponse(
        items=page_items,
        total=total_filtered,
        page=safe_page,
        page_size=safe_page_size,
        total_pages=total_pages,
        summary=summary_counts,
        sync_meta=RadarSyncMeta(
            last_synced_at=last_ts,
            sync_source=sync_src,  # type: ignore[arg-type]
            message=sync_msg,
        ),
        last_synced_at=last_ts,
        sync_source=sync_src,  # type: ignore[arg-type]
        sync_message=sync_msg,
        total_count=len(scored_all),
        filtered_count=total_filtered,
        vault_empty=is_vault_empty(vault),
        vault_company_name=vault.company_name or "",
        vault_engineer_count=len(vault.engineers),
        tenders=page_items,
    )


# ------------------------------------------------------------------
# INSTANT COMPREHENSIVE TENDER REPORT (<50ms PURE PYTHON, 0 DOWNLOADS)
# ------------------------------------------------------------------
def _find_radar_tender_by_code(bid_code: str) -> Tuple[Optional[RadarTender], str, str]:
    clean_code = _extract_bid_code(bid_code) or bid_code.strip().upper()
    base_no = _base_notify_no(clean_code)
    cache = get_cached_radar_state_only()
    last_ts = str(cache.get("last_synced_at") or now_iso())
    sync_src = str(cache.get("sync_source") or "live_egp")
    for t in _parse_cached_tenders(cache):
        if t.bid_code.upper() == clean_code.upper() or _base_notify_no(t.bid_code) == base_no:
            return t, last_ts, sync_src
    return None, last_ts, sync_src


def build_default_assumptions_for_radar_tender(
    tender: RadarTender,
    available_engineer_ids: List[str],
    vault: Optional[CapabilityVault] = None,
) -> FinanceAssumptions:
    revenue = float(tender.estimated_price_vnd or 15_000_000_000)
    duration = int(tender.duration_months or 12)
    duration = max(3, min(48, duration))

    # Calibrated realistic Vietnamese public bidding direct cost (72%-76% when BOQ not uploaded)
    # so Base Case after-tax Net Margin sits realistically around 8%-13%, NEVER 42%!
    sector_norm = _norm_vn(tender.sector)
    if "tu van" in sector_norm and "phi" not in sector_norm:
        base_boq_ratio = 0.66
    elif "phi tu van" in sector_norm:
        base_boq_ratio = 0.72
    elif "xay lap" in sector_norm:
        base_boq_ratio = 0.76
    else:
        base_boq_ratio = 0.74  # Hàng hóa / Tích hợp

    # Check realistic labor share from estimated required team size (NOT all 50+ available staff!)
    req_team = estimate_required_team_size(revenue)
    alloc_pct = 55.0
    labor_est_ratio = 0.08
    assigned_count = req_team
    if vault is not None:
        pool = [e for e in vault.engineers if (not available_engineer_ids or e.id in available_engineer_ids)]
        by_person: Dict[str, float] = {}
        for e in pool:
            sal = float(e.salary_vnd or 0)
            if sal <= 0:
                continue
            k = (e.full_name or e.id).strip().lower()
            if sal > by_person.get(k, 0.0):
                by_person[k] = sal
        pool_count = len(by_person)
        if pool_count > 0 and revenue > 0:
            assigned_count = min(req_team, pool_count)
            avg_monthly = sum(by_person.values()) / pool_count
            team_monthly_sum = avg_monthly * assigned_count
            full_labor_ratio = (team_monthly_sum * duration * 1.215) / revenue
            # Target realistic 6%-12% labor allocation share for public tenders
            if full_labor_ratio > 0:
                target_alloc = (0.09 / full_labor_ratio) * 100.0
                alloc_pct = round(max(15.0, min(65.0, target_alloc)), 0)
            labor_est_ratio = full_labor_ratio * (alloc_pct / 100.0)

    # Keep direct + labor around 80%-83% so after 4% admin + ~1.5% S-Curve financing + 20% CIT,
    # Base Case Net Margin lands realistically in ~8.5%-12.5%
    boq_ratio = max(0.68, min(0.76, round(0.82 - min(0.14, labor_est_ratio), 3)))
    if "xay lap" in sector_norm:
        boq_ratio = max(boq_ratio, 0.74)
    elif "tu van" in sector_norm and "phi" not in sector_norm:
        boq_ratio = min(boq_ratio, max(0.64, base_boq_ratio))

    is_lump_sum_long = (
        "trọn gói" in (tender.contract_type or "").lower() and duration >= 18
    )

    return FinanceAssumptions(
        revenue_vnd=round(revenue),
        revenue_is_estimated=tender.estimated_price_vnd is None,
        duration_months=duration,
        discount_pct=0.0,
        advance_payment_pct=10.0 if not is_lump_sum_long else 0.0,
        payment_lag_days=45 if is_lump_sum_long else 30,
        warranty_retention_pct=5.0,
        borrowing_rate_pct=10.0,
        target_margin_pct=8.0,
        overhead_bhxh_pct=21.5,
        admin_overhead_pct=4.0,
        boq_direct_cost_vnd=round(revenue * boq_ratio),
        boq_cost_is_estimated=True,
        hidden_gap_cost_vnd=0.0,
        personnel_allocation_pct=alloc_pct,
        team_size=assigned_count,
        assigned_engineer_ids=available_engineer_ids,
        monthly_labor_fallback_vnd=round(max(35_000_000.0, min(250_000_000.0, (revenue * 0.08) / duration))),
        competition_level="medium",
        penalty_rate_per_day_pct=0.1,
        penalty_cap_pct=8.0,
        staged_payments=True,
        downside_inflation_pct=5.0,
        severe_inflation_pct=7.0,
        corporate_tax_rate_pct=20.0,
        unpriced_boq_reserve_pct=8.0,
    )


def build_instant_tender_report(
    bid_code: str,
    vault: CapabilityVault,
    custom_assumptions: Optional[FinanceAssumptions] = None,
    today_override: Optional[date] = None,
) -> Optional[RadarTenderReportResponse]:
    t0 = time.perf_counter()
    tender, synced_at, sync_src = _find_radar_tender_by_code(bid_code)
    if tender is None:
        return None

    today_dt = today_override or date.today()
    existing_runs_by_code = {
        (s.bid_code or "").strip().upper(): s.run_id
        for s in list_run_summaries()
        if s.bid_code
    }
    scored, criteria_breakdown = _evaluate_tender_detailed(
        tender=tender,
        vault=vault,
        existing_runs_by_code=existing_runs_by_code,
        today_override=today_dt,
    )

    closing_dt = parse_flexible_date(tender.closing_date)
    ref_close = closing_dt or (today_dt + timedelta(days=14))
    if scored.days_remaining is not None:
        if scored.days_remaining > 0:
            time_part = f" lúc {tender.closing_time}" if tender.closing_time else ""
            countdown_label = f"Còn {scored.days_remaining} ngày (đóng thầu {tender.closing_date}{time_part})"
        elif scored.days_remaining == 0:
            countdown_label = f"Đóng thầu hôm nay ({tender.closing_date} {tender.closing_time})"
        else:
            countdown_label = f"Đã quá hạn đóng thầu {abs(scored.days_remaining)} ngày ({tender.closing_date})"
    else:
        countdown_label = "Chưa công bố thời điểm đóng thầu"

    available_personnel: List[RadarReportPersonnelItem] = []
    busy_or_ineligible: List[RadarReportPersonnelItem] = []
    seen_names: set[str] = set()

    for eng in vault.engineers:
        name_key = (eng.full_name or eng.id).strip().lower()
        if name_key in seen_names:
            continue
        seen_names.add(name_key)

        avail_status = compute_engineer_availability(eng, today_dt=today_dt)
        exp_dt = parse_flexible_date(eng.expiry_date)
        cert_expired = bool(exp_dt and exp_dt < ref_close)
        if not cert_expired:
            for c in eng.certificates or []:
                c_exp = parse_flexible_date(c.expiry_date)
                if c_exp and c_exp < ref_close:
                    cert_expired = True
                    break

        busy_dt = parse_flexible_date(eng.busy_until)
        busy_conflict = bool(busy_dt and busy_dt >= ref_close) or (
            bool((eng.current_project or "").strip()) and busy_dt is None
        )

        reasons: List[str] = []
        if busy_conflict:
            proj_name = eng.current_project or "Dự án đang thực hiện"
            if busy_dt:
                reasons.append(f"Đang bận dự án '{proj_name}' đến {busy_dt.isoformat()} (vượt ngày đóng thầu {ref_close.isoformat()})")
            else:
                reasons.append(f"Đang phân bổ vào dự án '{proj_name}'")
        if cert_expired:
            reasons.append(f"Chứng chỉ '{eng.certificate_name or 'chuyên môn'}' hết hạn ngày {eng.expiry_date} (trước ngày đóng thầu {ref_close.isoformat()})")

        item = RadarReportPersonnelItem(
            id=eng.id,
            full_name=eng.full_name,
            role=eng.role,
            salary_vnd=eng.salary_vnd,
            certificate_name=eng.certificate_name,
            expiry_date=eng.expiry_date,
            current_project=eng.current_project,
            project_code=eng.project_code,
            busy_from=eng.busy_from,
            busy_until=eng.busy_until,
            allocation_pct=eng.allocation_pct,
            availability_status=avail_status,  # type: ignore[arg-type]
            reason="; ".join(reasons) if reasons else "Sẵn sàng huy động & hợp lệ chứng chỉ tại ngày đóng thầu",
            cert_expired_before_closing=cert_expired,
            busy_conflict_with_closing=busy_conflict,
        )
        if busy_conflict or cert_expired:
            busy_or_ineligible.append(item)
        else:
            available_personnel.append(item)

    avail_ids = [p.id for p in available_personnel]
    assumptions = custom_assumptions or build_default_assumptions_for_radar_tender(
        tender, available_engineer_ids=avail_ids, vault=vault
    )
    finance_sim = simulate_finance(assumptions, vault)

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return RadarTenderReportResponse(
        tender=scored,
        countdown_label=countdown_label,
        criteria_breakdown=criteria_breakdown,
        finance_simulation=finance_sim,
        red_flags=scored.red_flags,
        yellow_flags=scored.yellow_flags,
        available_personnel=available_personnel,
        busy_or_ineligible_personnel=busy_or_ineligible,
        vault_empty=is_vault_empty(vault),
        vault_company_name=vault.company_name or "",
        synced_at=synced_at,
        sync_source=sync_src,
        generated_in_ms=elapsed_ms,
    )


def auto_optimize_radar_tender(
    bid_code: str,
    vault: CapabilityVault,
    custom_assumptions: Optional[FinanceAssumptions] = None,
    today_override: Optional[date] = None,
) -> Optional[AutoOptimizeResult]:
    """1-click pure-Python bid pricing + roster + negotiation optimizer for a Radar tender (0 LLM cost)."""
    tender, _, _ = _find_radar_tender_by_code(bid_code)
    if tender is None:
        return None
    report = build_instant_tender_report(
        bid_code=bid_code,
        vault=vault,
        custom_assumptions=custom_assumptions,
        today_override=today_override,
    )
    if report is None:
        return None
    base_assumptions = custom_assumptions or report.finance_simulation.assumptions
    return auto_optimize_bid(
        assumptions=base_assumptions,
        vault=vault,
        tender_title=tender.package_name,
        tender_sector=tender.sector,
        closing_date=tender.closing_date,
        today_override=today_override,
    )


async def lookup_radar_tender(
    query: str,
    vault: CapabilityVault,
    adapter: Optional[MuasamcongAdapter] = None,
) -> Tuple[RadarScoredTender, str, str]:
    """Pull a specific REAL E-TBMT code or muasamcong URL live. Never fabricates fake tenders."""
    bid_code = _extract_bid_code(query)
    if not bid_code:
        raise ValueError(
            "Không nhận diện được mã E-TBMT hợp lệ (ví dụ: IB2600641849 hoặc đường dẫn gói thầu trên muasamcong.mof.gov.vn)."
        )

    base_no = _base_notify_no(bid_code)
    adp = adapter or MuasamcongAdapter()
    cache = load_radar_cache()
    cached_match = next(
        (t for t in _parse_cached_tenders(cache) if _base_notify_no(t.bid_code) == base_no),
        None,
    )

    try:
        results = await adp.fetch_public_tenders_async(keyword=base_no, page_size=5, max_pages=1)
        tender = next(
            (t for t in results if _base_notify_no(t.bid_code) == base_no),
            results[0] if results else None,
        )
        if tender is None:
            raise ValueError(
                f"Không tìm thấy gói thầu mã '{bid_code}' trên cổng muasamcong.mof.gov.vn."
            )
        sync_source = "live_egp"
        sync_message = f"Đã tra cứu trực tiếp gói thầu thật {tender.bid_code} từ muasamcong.mof.gov.vn."
    except MuasamcongUnavailableError as exc:
        if cached_match:
            tender = cached_match
            sync_source = "cached_sync"
            sync_message = (
                f"Tạm không kết nối mới được tới e-GP ({exc}) — mở lại gói thật {tender.bid_code} đã đồng bộ trước đó."
            )
        else:
            raise ValueError(
                f"Không thể tra cứu mã '{bid_code}' trực tiếp từ muasamcong.mof.gov.vn: {exc}"
            ) from exc

    _upsert_tender_in_cache(tender, sync_source=sync_source, sync_message=sync_message)

    existing_runs_by_code = {
        (s.bid_code or "").strip().upper(): s.run_id
        for s in list_run_summaries()
        if s.bid_code
    }
    scored = score_radar_tender(tender, vault, existing_runs_by_code=existing_runs_by_code)
    return scored, sync_source, sync_message


# ------------------------------------------------------------------
# LEGACY OPTIONAL DEEP AUDIT HELPER (Retained for backwards-compat)
# ------------------------------------------------------------------
def build_preliminary_radar_run(
    tender: RadarTender,
    vault: CapabilityVault,
) -> AnalysisRun:
    t0 = time.perf_counter()
    run_id = f"run_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    price = tender.estimated_price_vnd
    price_text = fmt_vnd_words(price) if price else "Chưa công bố giá gói"

    page1_text = (
        f"THÔNG BÁO MỜI THẦU (E-TBMT) — MÃ: {tender.bid_code}\n"
        f"Tên gói thầu: {tender.package_name}\n"
        f"Bên mời thầu / Chủ đầu tư: {tender.procuring_entity or 'Chưa rõ'}\n"
        f"Lĩnh vực: {tender.sector}\n"
        f"Giá gói thầu dự toán: {price_text}\n"
        f"Thời điểm đóng thầu: {tender.closing_date or 'Chưa rõ'} {tender.closing_time}\n"
        f"Đường dẫn cổng quốc gia: {tender.official_portal_url}\n\n"
        f"{tender.webform_summary or tender.package_name}\n"
    )
    pages = [ParsedPage(page=1, text=page1_text, char_count=len(page1_text), has_images=False, needs_ocr=False)]

    extracted: Dict[str, Any] = {
        "metadata": {
            "package_name": tender.package_name,
            "bid_code": tender.bid_code,
            "procuring_entity": tender.procuring_entity,
            "estimated_price_vnd": price,
            "contract_type": tender.contract_type,
            "duration_months": tender.duration_months,
            "closing_date": tender.closing_date,
            "legal_basis": "Luật Đấu thầu số 60/2026/QH16",
        },
        "eligibility": {
            "min_avg_revenue_3y_vnd": round(price * 1.5) if price else None,
            "min_avg_revenue_page": 1,
            "min_avg_revenue_quote": f"Giá gói thầu dự toán: {price_text}",
            "similar_contract_min_value_vnd": round(price * 0.5) if price else None,
            "similar_contract_count": 1 if price else None,
            "similar_contract_page": 1,
            "similar_contract_quote": f"Giá gói thầu dự toán: {price_text}",
            "required_certs": [],
        },
        "contract_risks": {
            "advance_payment_pct": None,
            "is_lump_sum_long_term": bool(
                "trọn gói" in (tender.contract_type or "").lower()
                and (tender.duration_months or 0) >= 12
            ),
            "penalty_rate_desc": None,
            "high_penalty_risk": False,
            "warranty_months": None,
            "page": 1,
            "quote": f"Hình thức hợp đồng: {tender.contract_type or 'Chưa rõ'}",
        },
    }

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
        closing_date_str=tender.closing_date,
        boq_gaps=[],
        has_boq=False,
    )

    elapsed = round(time.perf_counter() - t0, 3)
    raw_log = f"Khởi tạo Kiểm toán Sơ bộ từ gói thật trên Radar cho mã {tender.bid_code}."
    masked_log, pii_count = mask_pii(raw_log)

    run = AnalysisRun(
        run_id=run_id,
        created_at=now_iso(),
        ehsmt_filename=f"E-TBMT_{tender.bid_code}_SoBo.txt",
        ehsmt_file_type="pdf",
        has_pdf_preview=False,
        boq_filename=None,
        metadata=PackageMetadata(
            package_name=tender.package_name,
            bid_code=tender.bid_code,
            procuring_entity=tender.procuring_entity,
            estimated_price_vnd=price,
            contract_type=tender.contract_type,
            duration_months=tender.duration_months,
            closing_date=tender.closing_date,
            legal_basis="Luật Đấu thầu số 60/2026/QH16",
        ),
        executive_summary=f"[Kiểm toán Sơ bộ — Mã {tender.bid_code}] Đã đối chiếu Kho Năng lực và mô phỏng S-Curve Tài chính.",
        eligibility_score=eligibility_score,
        safety_score=safety_score,
        base_eligibility_score=eligibility_score,
        quadrant=quadrant,  # type: ignore[arg-type]
        estimated_hidden_risk_vnd=hidden_risk_vnd,
        total_pages=len(pages),
        ocr_warning_pages=[],
        pages=pages,
        boq_rows=[],
        findings=rule_findings,
        rubric_deductions=rubric_deductions,
        python_checks=python_checks,
        compliance_rows=[],
        checklist=[
            ChecklistItem(
                id="CHK-01",
                title="Rà soát báo cáo tương thích, lợi nhuận S-Curve và phương án nhân sự",
                owner="Chủ trì gói thầu",
                done=False,
                note=tender.official_portal_url,
            )
        ],
        audit_logs=[
            AuditLogEntry(
                id=f"log-{uuid.uuid4().hex[:8]}",
                timestamp=now_iso(),
                actor="BidGuard Radar",
                role="e-GP Report",
                action="Tạo phiên Kiểm toán Sơ bộ từ Radar Quốc gia",
                target_item=tender.bid_code,
                detail=masked_log,
            )
        ],
        telemetry=RunTelemetry(
            endpoint_url="muasamcong.mof.gov.vn (Radar e-GP)",
            fast_model="Deterministic Python Rule Engine",
            pro_model="S-Curve Finance Engine",
            total_duration_seconds=elapsed,
            total_prompt_tokens=0,
            total_completion_tokens=0,
            total_tokens=0,
            python_rule_duration_ms=py_ms,
            pii_masked_count=pii_count,
            steps=[
                StepTelemetry(
                    step_name="Kiểm toán Năng lực & Mô phỏng S-Curve P&L (0 LLM Cost)",
                    engine="Python Rule Engine + Finance Engine",
                    model_name="Deterministic Python 3",
                    duration_seconds=round(py_ms / 1000.0, 4),
                    note=f"Chạy trong {py_ms:.2f} ms",
                )
            ],
        ),
        attachment_status="requires_vnegp_or_manual_upload",
        official_portal_url=tender.official_portal_url or _build_official_portal_url(tender.bid_code),
    )
    enriched = enrich_run_with_enterprise_checks(run, vault)
    return save_run(enriched)


async def open_radar_tender_deep_audit(
    bid_code: str,
    vault: CapabilityVault,
    llm_config: Dict[str, str],
    execute_pipeline_fn: Any,
    adapter: Optional[MuasamcongAdapter] = None,
) -> RadarDeepAuditResponse:
    clean_code = _extract_bid_code(bid_code) or bid_code.strip().upper()
    portal_url = _build_official_portal_url(clean_code)

    existing = find_run_by_bid_code(clean_code)
    if existing is not None:
        enriched = enrich_run_with_enterprise_checks(existing, vault)
        return RadarDeepAuditResponse(
            status="existing_run",
            attachment_status=enriched.attachment_status or "loaded_from_history",  # type: ignore[arg-type]
            official_portal_url=enriched.official_portal_url or portal_url,
            notice=f"Đã mở lại phiên kiểm toán lưu sẵn cho mã {clean_code}.",
            run=enriched,
        )

    tender, _, _ = _find_radar_tender_by_code(clean_code)
    if tender is None:
        adp = adapter or MuasamcongAdapter()
        tender, _, _, _ = await adp.fetch_tender_detail_and_files(clean_code)

    prelim_run = build_preliminary_radar_run(tender, vault)
    return RadarDeepAuditResponse(
        status="preliminary_audit_created",
        attachment_status="requires_vnegp_or_manual_upload",
        official_portal_url=tender.official_portal_url or portal_url,
        notice="Đã khởi tạo phiên Kiểm toán Sơ bộ (không tự tải tệp hợp đồng). Tải E-HSMT thủ công nếu muốn soi từng trang.",
        run=prelim_run,
    )
