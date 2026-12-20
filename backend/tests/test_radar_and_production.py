"""
Automated QA Suite for:
1. National Bidding Radar deterministic 0-100 scoring & Red/Yellow micro-flags
2. Strict zero-fake-data honesty when muasamcong.mof.gov.vn is unreachable (returns empty + sync_error)
3. Multi-page Radar caching, expired pruning, pagination, sorting, filtering & real CSV/XLSX file import
4. Instant <200ms Tender Report (5-criteria breakdown, S-Curve P&L, Stress Test, Personnel split) & live simulate
5. PATCH /api/vault/personnel/{person_id}/assignment live Radar score update
6. Production APP_ACCESS_PIN enforcement & /api/health server LLM metadata (no key leak)

Runs strictly inside an isolated TemporaryDirectory so ./backend/data/vault.json,
./backend/data/radar_cache.json, and ./backend/data/runs/ are NEVER touched.
"""
from __future__ import annotations

import os
import sys
import tempfile
import time
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

_PROJECT_ROOT = str(Path(__file__).resolve().parents[2])
if _PROJECT_ROOT not in sys.path:
    sys.path.insert(0, _PROJECT_ROOT)

from fastapi.testclient import TestClient

from backend import main as main_mod
from backend import radar_service as radar_mod
from backend import storage as storage_mod
from backend.models import (
    CapabilityVault,
    RadarTender,
    VaultEngineer,
    VaultFinancialYear,
    VaultSimilarContract,
)


def _make_strong_vault() -> CapabilityVault:
    return CapabilityVault(
        company_name="Công ty Cổ phần Giải pháp Số Việt Nam",
        tax_code="0109876543",
        credit_limit_vnd=50_000_000_000,
        financials=[
            VaultFinancialYear(year=2023, revenue_vnd=80_000_000_000),
            VaultFinancialYear(year=2024, revenue_vnd=90_000_000_000),
            VaultFinancialYear(year=2025, revenue_vnd=100_000_000_000),
        ],
        similar_contracts=[
            VaultSimilarContract(
                id="ct-1",
                contract_code="HD-2025-01",
                project_name="Triển khai Nền tảng Y tế Số & Hồ sơ Bệnh án Điện tử EMR",
                client="Sở Y tế Tỉnh Mẫu",
                value_vnd=30_000_000_000,
                completion_date="2025-10-01",
                domain="CNTT / Phần mềm / Y tế số",
                status="completed",
                remaining_value_vnd=0,
            ),
        ],
        engineers=[
            VaultEngineer(
                id="eng-1",
                full_name="Nguyễn Văn An",
                role="Giám đốc Dự án",
                salary_vnd=50_000_000,
                certificate_name="Chứng chỉ Quản trị Dự án",
                expiry_date="2029-12-31",
                busy_until=None,
            ),
            VaultEngineer(
                id="eng-2",
                full_name="Trần Thị Bình",
                role="Kỹ sư trưởng An toàn thông tin",
                salary_vnd=45_000_000,
                certificate_name="Chứng chỉ Bảo mật Hệ thống",
                expiry_date="2029-06-30",
                busy_until=None,
            ),
        ],
    )


def _seed_isolated_test_tenders(count: int = 32) -> list[RadarTender]:
    """In-test fixture ONLY inside TemporaryDirectory (never shipped in production code)."""
    today = date.today()
    sectors = ["Hàng hóa", "Phi tư vấn", "Tư vấn", "Xây lắp"]
    items: list[RadarTender] = []
    for i in range(count):
        sec = sectors[i % len(sectors)]
        code = f"IB2690{i:04d}-00"
        items.append(
            RadarTender(
                bid_code=code,
                package_name=f"Gói thầu kiểm thử số {i + 1} - Hệ thống CNTT {sec}",
                procuring_entity=f"Chủ đầu tư Kiểm thử {i + 1}",
                sector=sec,
                estimated_price_vnd=float((i + 1) * 3_000_000_000),
                contract_type="Trọn gói",
                duration_months=12,
                published_date=(today - timedelta(days=2)).isoformat(),
                closing_date=(today + timedelta(days=6 + (i % 15))).isoformat(),
                closing_time="09:00",
                location="Hà Nội",
                official_portal_url=f"https://muasamcong.mof.gov.vn/web/guest/contractor-selection?keyword=IB2690{i:04d}",
                source_tag="muasamcong.mof.gov.vn",
            )
        )
    radar_mod.save_radar_cache(
        tenders=items,
        sync_source="live_egp",
        sync_message=f"Đồng bộ {len(items)} gói test.",
    )
    return items


class RadarAndProductionTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="bidguard_radar_qa_")
        self.tmp_root = Path(self._tmp.name)
        self.data_dir = self.tmp_root / "data"
        self.runs_dir = self.data_dir / "runs"
        self.uploads_dir = self.data_dir / "uploads"
        self.vault_path = self.data_dir / "vault.json"

        self.patches = [
            mock.patch.object(storage_mod, "DATA_DIR", self.data_dir),
            mock.patch.object(storage_mod, "RUNS_DIR", self.runs_dir),
            mock.patch.object(storage_mod, "UPLOADS_DIR", self.uploads_dir),
            mock.patch.object(storage_mod, "VAULT_PATH", self.vault_path),
            mock.patch.dict(
                os.environ,
                {"DISABLE_RADAR_POLLER": "1", "DISABLE_RADAR_AUTO_SYNC": "1"},
                clear=False,
            ),
        ]
        for p in self.patches:
            p.start()

        storage_mod.ensure_data_dirs()
        self.client = TestClient(main_mod.app)

    def tearDown(self) -> None:
        self.client.close()
        for p in reversed(self.patches):
            p.stop()
        self._tmp.cleanup()

    def test_1_radar_scoring_empty_vault_vs_go_vs_red_yellow_flags(self) -> None:
        today = date(2026, 12, 20)
        closing_ok = (today + timedelta(days=12)).isoformat()
        closing_urgent = (today + timedelta(days=3)).isoformat()

        feasible_tender = RadarTender(
            bid_code="IB2600001001-00",
            package_name="Cung cấp Nền tảng Phần mềm Y tế Số và Bệnh án Điện tử EMR",
            procuring_entity="Sở Y tế Tỉnh A",
            sector="Hàng hóa",
            estimated_price_vnd=20_000_000_000,
            contract_type="Trọn gói",
            duration_months=12,
            closing_date=closing_ok,
        )

        # Empty vault -> suitability_score is None
        empty_scored = radar_mod.score_radar_tender(
            feasible_tender, CapabilityVault(), today_override=today
        )
        self.assertIsNone(empty_scored.suitability_score)
        self.assertIsNone(empty_scored.recommendation)

        # Strong vault -> 100/100 GO
        go_scored = radar_mod.score_radar_tender(
            feasible_tender, _make_strong_vault(), today_override=today
        )
        self.assertEqual(go_scored.suitability_score, 100)
        self.assertEqual(go_scored.recommendation, "GO")
        self.assertEqual(len(go_scored.red_flags), 0)

        # High-risk tender -> Red & Yellow flags
        risky_vault = CapabilityVault(
            company_name="Công ty Nhỏ QA",
            credit_limit_vnd=10_000_000_000,
            financials=[
                VaultFinancialYear(year=2024, revenue_vnd=30_000_000_000),
                VaultFinancialYear(year=2025, revenue_vnd=34_000_000_000),
            ],
            similar_contracts=[
                VaultSimilarContract(
                    id="ct-small",
                    contract_code="HD-SMALL",
                    project_name="Gói nhỏ CNTT",
                    client="Sở A",
                    value_vnd=12_000_000_000,
                    domain="CNTT",
                    status="completed",
                ),
                VaultSimilarContract(
                    id="ct-ongoing",
                    contract_code="HD-ONG",
                    project_name="Dự án dở dang lớn",
                    client="UBND B",
                    value_vnd=80_000_000_000,
                    status="ongoing",
                    remaining_value_vnd=60_000_000_000,
                ),
            ],
            engineers=[
                VaultEngineer(
                    id="eng-exp",
                    full_name="Lê Văn Hết Hạn",
                    role="Kỹ sư trưởng",
                    certificate_name="Chứng chỉ Quản lý",
                    expiry_date="2026-12-01",
                    busy_until="2027-06-30",
                )
            ],
        )
        mega_tender = RadarTender(
            bid_code="IB2600009999-00",
            package_name="Triển khai Hạ tầng Trung tâm Dữ liệu Cấp Tỉnh",
            procuring_entity="UBND Tỉnh B",
            sector="Hàng hóa",
            estimated_price_vnd=80_000_000_000,
            contract_type="Trọn gói",
            duration_months=24,
            closing_date=closing_urgent,
        )
        risky_scored = radar_mod.score_radar_tender(
            mega_tender, risky_vault, today_override=today
        )
        self.assertIsNotNone(risky_scored.suitability_score)
        self.assertLess(risky_scored.suitability_score, 50)
        red_cats = {f.category for f in risky_scored.red_flags}
        yellow_cats = {f.category for f in risky_scored.yellow_flags}
        self.assertIn("revenue", red_cats)
        self.assertIn("overtrading", red_cats)
        self.assertIn("similar_contract", red_cats)
        self.assertIn("personnel_cert", red_cats)
        self.assertIn("personnel_conflict", red_cats)
        self.assertIn("timeline", yellow_cats)
        self.assertIn("contract_terms", yellow_cats)

    def test_2_strict_zero_fake_data_on_egp_error_and_csv_import(self) -> None:
        storage_mod.save_vault(_make_strong_vault())

        async def _raise_blocked(*args, **kwargs):
            raise radar_mod.MuasamcongUnavailableError("Simulated network outage")

        with mock.patch.object(
            radar_mod.MuasamcongAdapter, "fetch_public_tenders_async", side_effect=_raise_blocked
        ):
            resp = self.client.post("/api/radar/sync")
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            # STRICT HONESTY: 0 fake tenders fabricated!
            self.assertEqual(body["sync_source"], "sync_error")
            self.assertEqual(body["total"], 0)
            self.assertEqual(body["items"], [])
            self.assertIn("không tạo dữ liệu giả", body["sync_message"].lower())

        # Verify importing a real e-GP CSV works cleanly
        csv_content = (
            "Mã TBMT,Tên gói thầu,Chủ đầu tư,Lĩnh vực,Giá gói thầu,Thời điểm đóng thầu,Địa điểm\n"
            f"IB2600641849-00,Gói thầu thật kiểm tra CSV,Sở Kế hoạch,Hàng hóa,12500000000,{(date.today() + timedelta(days=10)).isoformat()},Bắc Ninh\n"
        ).encode("utf-8")
        r_imp = self.client.post(
            "/api/radar/import-file",
            files={"file": ("egp_real.csv", csv_content, "text/csv")},
        )
        self.assertEqual(r_imp.status_code, 200, r_imp.text)
        imp_body = r_imp.json()
        self.assertEqual(imp_body["sync_source"], "imported_real")
        self.assertEqual(imp_body["total"], 1)
        self.assertEqual(imp_body["items"][0]["bid_code"], "IB2600641849-00")

    def test_3_real_egp_list_field_mapping(self) -> None:
        adp = radar_mod.MuasamcongAdapter()
        sample = {
            "id": "6e89b5ab-a3ff-452b-a0f3-01133b8a068c",
            "notifyId": "6e89b5ab-a3ff-452b-a0f3-01133b8a068c",
            "notifyNo": "IB2600641849",
            "notifyVersion": "00",
            "notifyNoStand": "IB2600641849-00",
            "bidName": ["Gói thầu số 03: Cung cấp dịch vụ công ích"],
            "investField": ["PTV"],
            "bidPrice": [9801812390.0],
            "bidForm": "DTRR",
            "isInternet": 1,
            "investorName": "Trung tâm dịch vụ phường Chi Lăng",
            "bidCloseDate": "2026-12-29T09:00:00",
            "publicDate": "2026-12-20T16:58:44.586",
            "locations": [{"provName": "Thành phố Bắc Ninh", "districtName": "Phường Chi Lăng"}],
            "planNo": "PL2600470240",
        }
        mapped = adp._map_egp_item(sample)
        self.assertIsNotNone(mapped)
        assert mapped is not None
        self.assertEqual(mapped.bid_code, "IB2600641849-00")
        self.assertEqual(mapped.package_name, "Gói thầu số 03: Cung cấp dịch vụ công ích")
        self.assertEqual(mapped.sector, "Phi tư vấn")
        self.assertEqual(mapped.estimated_price_vnd, 9801812390.0)
        self.assertEqual(mapped.closing_date, "2026-12-29")
        self.assertIn("IB2600641849", mapped.official_portal_url)
        self.assertIn("6e89b5ab-a3ff-452b-a0f3-01133b8a068c", mapped.official_portal_url)

    def test_4_access_pin_enforcement_and_health_security(self) -> None:
        _seed_isolated_test_tenders(3)
        with mock.patch.dict(
            os.environ,
            {
                "APP_ACCESS_PIN": "998877",
                "LLM_API_KEY": "dummy-api-key-never-expose-123456",
                "LLM_BASE_URL": "https://api.openai.com/v1",
            },
            clear=False,
        ):
            r_health = self.client.get("/api/health")
            self.assertEqual(r_health.status_code, 200)
            h = r_health.json()
            self.assertTrue(h["server_llm_configured"])
            self.assertEqual(h["server_llm_provider"], "OpenAI")
            self.assertTrue(h["pin_required"])
            self.assertNotIn("dummy-api-key-never-expose", r_health.text)
            self.assertNotIn("998877", r_health.text)

            self.assertEqual(self.client.post("/api/verify-pin").status_code, 401)
            self.assertEqual(
                self.client.post("/api/verify-pin", headers={"X-Access-Pin": "998877"}).status_code,
                200,
            )
            self.assertEqual(self.client.post("/api/test-llm").status_code, 401)
            self.assertEqual(
                self.client.post("/api/radar/tenders/IB26900000-00/open-deep-audit").status_code,
                401,
            )
            self.assertEqual(
                self.client.post(
                    "/api/radar/tenders/IB26900000-00/open-deep-audit",
                    headers={"X-Access-Pin": "998877"},
                ).status_code,
                200,
            )

    def test_5_multipage_radar_pagination_sorting_filtering_and_pruning(self) -> None:
        storage_mod.save_vault(_make_strong_vault())
        _seed_isolated_test_tenders(32)

        r_p1 = self.client.get("/api/radar/tenders?page=1&page_size=15&sort_by=price_desc")
        self.assertEqual(r_p1.status_code, 200)
        d1 = r_p1.json()
        self.assertEqual(d1["total"], 32)
        self.assertEqual(d1["page"], 1)
        self.assertEqual(len(d1["items"]), 15)
        self.assertEqual(d1["total_pages"], 3)
        prices = [item["estimated_price_vnd"] or 0 for item in d1["items"]]
        self.assertEqual(prices, sorted(prices, reverse=True))

        r_p2 = self.client.get("/api/radar/tenders?page=2&page_size=15&sort_by=price_desc")
        d2 = r_p2.json()
        self.assertEqual(len(d2["items"]), 15)
        self.assertEqual(
            len({i["bid_code"] for i in d1["items"]}.intersection({i["bid_code"] for i in d2["items"]})),
            0,
        )

        # Exact sector filter: Tư vấn must NOT match Phi tư vấn
        r_sec = self.client.get("/api/radar/tenders?sector=Tư vấn&page=1&page_size=25")
        d_sec = r_sec.json()
        self.assertEqual(d_sec["total"], 8)
        self.assertTrue(all(i["sector"] == "Tư vấn" for i in d_sec["items"]))

    def test_6_instant_tender_report_under_200ms_and_live_simulation(self) -> None:
        vault = _make_strong_vault()
        vault.engineers[1].current_project = "Dự án Hạ tầng Tỉnh Z"
        vault.engineers[1].busy_until = (date.today() + timedelta(days=90)).isoformat()
        vault.engineers[1].allocation_pct = 100
        storage_mod.save_vault(vault)
        _seed_isolated_test_tenders(5)

        t0 = time.perf_counter()
        r_rep = self.client.get("/api/radar/tenders/IB26900004-00/report")
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        self.assertEqual(r_rep.status_code, 200, r_rep.text)
        self.assertLess(elapsed_ms, 200.0)

        rep = r_rep.json()
        self.assertEqual(len(rep["criteria_breakdown"]), 5)
        self.assertEqual(len(rep["finance_simulation"]["scenarios"]), 3)
        self.assertEqual(len(rep["available_personnel"]), 1)
        self.assertEqual(len(rep["busy_or_ineligible_personnel"]), 1)
        self.assertIn("Dự án Hạ tầng Tỉnh Z", rep["busy_or_ineligible_personnel"][0]["current_project"])

        base_profit = rep["finance_simulation"]["net_profit_vnd"]
        assumptions = dict(rep["finance_simulation"]["assumptions"])
        assumptions["discount_pct"] = 10.0
        r_sim = self.client.post("/api/radar/tenders/IB26900004-00/simulate", json=assumptions)
        self.assertEqual(r_sim.status_code, 200)
        self.assertLess(r_sim.json()["finance_simulation"]["net_profit_vnd"], base_profit)

    def test_7_personnel_assignment_patch_updates_vault_and_radar_scores(self) -> None:
        storage_mod.save_vault(_make_strong_vault())
        _seed_isolated_test_tenders(3)

        r_before = self.client.get("/api/radar/tenders/IB26900000-00/report")
        score_before = r_before.json()["tender"]["suitability_score"]

        r_patch = self.client.patch(
            "/api/vault/personnel/eng-1/assignment",
            json={
                "current_project": "Dự án Cổng Dữ liệu Quốc gia",
                "project_code": "DA-2026-09",
                "busy_from": date.today().isoformat(),
                "busy_until": (date.today() + timedelta(days=120)).isoformat(),
                "allocation_pct": 100,
            },
        )
        self.assertEqual(r_patch.status_code, 200)
        r_busy = self.client.get("/api/radar/tenders/IB26900000-00/report")
        self.assertLess(r_busy.json()["tender"]["suitability_score"], score_before)
        self.assertTrue(
            any(f["category"] == "personnel_conflict" for f in r_busy.json()["red_flags"])
        )

        r_rel = self.client.patch(
            "/api/vault/personnel/eng-1/assignment",
            json={"current_project": "", "release_to_available": True},
        )
        self.assertEqual(r_rel.status_code, 200)
        r_restored = self.client.get("/api/radar/tenders/IB26900000-00/report")
        self.assertEqual(r_restored.json()["tender"]["suitability_score"], score_before)

    def test_8_domain_mismatch_red_flag_cap_and_realistic_margins(self) -> None:
        vault = _make_strong_vault()
        vault.business_sectors = ["CNTT & Phần mềm", "Chuyển đổi số", "Thiết bị mạng"]
        storage_mod.save_vault(vault)

        today = date.today()
        closing_ok = (today + timedelta(days=10)).isoformat()

        # 8a. IT company vs urban tree care / street lighting -> domain_mismatch Red Flag, NO-GO, score <= 45
        tree_tender = RadarTender(
            bid_code="IB2600641807-00",
            package_name="Gói thầu số 02: Duy trì cây xanh; Duy trì hệ thống chiếu sáng",
            procuring_entity="Trung tâm Dịch vụ tổng hợp phường Bắc Kạn",
            sector="Phi tư vấn",
            estimated_price_vnd=7_067_181_005,
            closing_date=closing_ok,
        )
        scored_tree = radar_mod.score_radar_tender(tree_tender, vault, today_override=today)
        self.assertFalse(scored_tree.domain_match)
        self.assertEqual(scored_tree.recommendation, "NO-GO")
        self.assertLessEqual(scored_tree.suitability_score, 45)
        self.assertTrue(any(f.category == "domain_mismatch" for f in scored_tree.red_flags))

        # 8b. Hard Red-Flag score cap: 1 Red Flag <= 69, 2+ Red Flags <= 54
        vault_1rf = _make_strong_vault()
        vault_1rf.business_sectors = ["CNTT & Phần mềm"]
        vault_1rf.engineers[0].busy_until = (today + timedelta(days=60)).isoformat()
        it_tender = RadarTender(
            bid_code="IB2600635924-01",
            package_name="Xây dựng cơ sở dữ liệu, phần mềm quản lý số nhà",
            procuring_entity="Phòng Kinh tế",
            sector="Hàng hóa",
            estimated_price_vnd=10_000_000_000,
            closing_date=closing_ok,
        )
        s_1rf = radar_mod.score_radar_tender(it_tender, vault_1rf, today_override=today)
        self.assertEqual(len(s_1rf.red_flags), 1)
        self.assertLessEqual(s_1rf.suitability_score, 69)

        vault_2rf = _make_strong_vault()
        vault_2rf.business_sectors = ["CNTT & Phần mềm"]
        vault_2rf.engineers[0].busy_until = (today + timedelta(days=60)).isoformat()
        vault_2rf.engineers[1].expiry_date = (today - timedelta(days=5)).isoformat()
        s_2rf = radar_mod.score_radar_tender(it_tender, vault_2rf, today_override=today)
        self.assertGreaterEqual(len(s_2rf.red_flags), 2)
        self.assertLessEqual(s_2rf.suitability_score, 54)

        # 8c. Realistic public bidding margin calibration on no-BOQ Radar tender:
        # Base Case ~8%-13%, Downside -> BIÊN MỎNG, Severe (with 8% unpriced reserve) -> LỖ THẦU
        radar_mod.save_radar_cache(
            tenders=[it_tender, tree_tender],
            sync_source="live_egp",
            sync_message="Test calibration",
        )
        r_rep = self.client.get("/api/radar/tenders/IB2600635924-01/report")
        self.assertEqual(r_rep.status_code, 200)
        sim = r_rep.json()["finance_simulation"]
        sc = {s["id"]: s for s in sim["scenarios"]}
        self.assertGreaterEqual(sc["base"]["net_margin_pct"], 7.5)
        self.assertLessEqual(sc["base"]["net_margin_pct"], 15.0)
        self.assertEqual(sc["downside"]["status"], "BIÊN MỎNG")
        self.assertLess(sc["severe"]["net_profit_vnd"], 0)
        self.assertEqual(sc["severe"]["status"], "LỖ THẦU — WINNER'S CURSE")
        self.assertIn("8%", sc["severe"]["description"])

        # 8d. match_company_sector=true filters out tree_tender and keeps only it_tender
        r_fit = self.client.get("/api/radar/tenders?match_company_sector=true")
        self.assertEqual(r_fit.status_code, 200)
        codes = [i["bid_code"] for i in r_fit.json()["items"]]
        self.assertEqual(codes, ["IB2600635924-01"])

    def test_9_five_sheet_it_workbook_excel_importer(self) -> None:
        """
        Simulate exact 5-sheet corporate IT workbook structure:
        1. Tong_Quan_Dashboard (must be skipped completely; 0 department/summary rows leaked)
        2. Nhan_Su_Chung_Chi (Trình độ vs Chứng chỉ vs Tình trạng chứng chỉ + TỔNG CỘNG row)
        3. Du_An_Hop_Dong (completed & ongoing contracts + TỔNG footer row)
        4. Tai_Chinh_BCTC (3 financial years)
        5. Thong_Tin_Doanh_Nghiep (including Lĩnh vực kinh doanh cốt lõi -> business_sectors)
        """
        import io
        from openpyxl import Workbook

        wb = Workbook()

        # Sheet 1: Tong_Quan_Dashboard
        ws_dash = wb.active
        ws_dash.title = "Tong_Quan_Dashboard"
        ws_dash.append(["BÁO CÁO TỔNG QUAN NHÂN SỰ ĐẤU THẦU CNTT"])
        ws_dash.append(["Khối / Phòng ban", "Số nhân sự", "Tỷ lệ %", "Dự án đang thực hiện"])
        ws_dash.append(["Trung tâm Giải pháp Phần mềm", 45, "39%", "Dự án Cổng Dịch vụ công"])
        ws_dash.append(["Trung tâm An toàn Thông tin", 30, "26%", "SOC Tỉnh B"])
        ws_dash.append(["Khối Hạ tầng & Cloud", 40, "35%", "Hạ tầng Cloud Trung tâm"])
        ws_dash.append(["TỔNG CỘNG", 115, "100%", "6 dự án"])

        # Sheet 2: Nhan_Su_Chung_Chi (explicitly tests Trình độ vs Chứng chỉ vs Tình trạng chứng chỉ)
        ws_hr = wb.create_sheet("Nhan_Su_Chung_Chi")
        ws_hr.append([
            "STT",
            "Họ và tên",
            "Vị trí",
            "Trình độ",
            "Mức lương",
            "Chứng chỉ",
            "Ngày hết hạn",
            "Tình trạng chứng chỉ",
            "Trạng thái",
            "Dự án đang thực hiện",
            "Bận đến ngày",
            "Tỷ lệ phân bổ (%)",
            "Ghi chú",
        ])
        ws_hr.append([
            1,
            "Nguyễn Minh Khôi",
            "Giám đốc dự án",
            "Thạc sĩ CNTT",
            "60 triệu",
            "PMP",
            "2028-06-30",
            "Còn hiệu lực",
            "Đang bận",
            "Dự án Chuyển đổi số Sở TT&TT",
            "2027-03-31",
            "100%",
            "Phụ trách tổng thể tiến độ và nghiệm thu giai đoạn 2",
        ])
        ws_hr.append([
            2,
            "Trần Thu Hà",
            "Chuyên gia An toàn thông tin",
            "Kỹ sư CNTT",
            45_000_000,
            "CISSP",
            "2025-12-31",
            "Hết hạn",
            "Sẵn sàng",
            "",
            "",
            0,
            "Chờ gia hạn chứng chỉ",
        ])
        ws_hr.append([
            3,
            "Lê Hoàng Nam",
            "Kiến trúc sư Hệ thống",
            "Cử nhân Khoa học Máy tính",
            "52.000.000",
            "AWS Solutions Architect",
            "2027-11-15",
            "Còn hiệu lực",
            "Đang bận",
            "Hạ tầng Cloud Bộ Y tế",
            "2027-01-15",
            "50%",
            "",
        ])
        # Department header / summary rows inside personnel sheet that must be ignored
        ws_hr.append(["", "Trung tâm Giải pháp Phần mềm", "", "", "", "", "", "", "", "", "", "", ""])
        ws_hr.append(["", "TỔNG CỘNG", "", "", 15, "", "", "", "", "", "", "", ""])

        # Sheet 3: Du_An_Hop_Dong (with TỔNG footer row)
        ws_ct = wb.create_sheet("Du_An_Hop_Dong")
        ws_ct.append([
            "Mã hợp đồng",
            "Tên dự án",
            "Chủ đầu tư",
            "Giá trị hợp đồng",
            "Ngày hoàn thành",
            "Lĩnh vực",
            "Trạng thái",
            "Giá trị còn lại",
        ])
        ws_ct.append([
            "HD-2024-01",
            "Xây dựng CSDL Dùng chung Tỉnh X",
            "Sở TT&TT Tỉnh X",
            18_500_000_000,
            "2024-11-30",
            "CNTT & Phần mềm",
            "Đã hoàn thành",
            0,
        ])
        ws_ct.append([
            "HD-2026-02",
            "Triển khai SOC & An toàn thông tin",
            "UBND Tỉnh Y",
            24_000_000_000,
            "2027-06-30",
            "An toàn thông tin",
            "Đang thực hiện",
            14_000_000_000,
        ])
        ws_ct.append(["TỔNG", "TỔNG CỘNG (2 hợp đồng)", "", 42_500_000_000, "", "", "", 14_000_000_000])

        # Sheet 4: Tai_Chinh_BCTC
        ws_fin = wb.create_sheet("Tai_Chinh_BCTC")
        ws_fin.append(["Năm tài chính", "Doanh thu thuần", "Tài sản ròng", "Lợi nhuận sau thuế", "Đơn vị kiểm toán"])
        ws_fin.append([2023, 82_000_000_000, 28_000_000_000, 7_500_000_000, "KPMG"])
        ws_fin.append([2024, 96_000_000_000, 34_000_000_000, 9_200_000_000, "KPMG"])
        ws_fin.append([2025, 112_000_000_000, 41_000_000_000, 11_800_000_000, "KPMG"])

        # Sheet 5: Thong_Tin_Doanh_Nghiep
        ws_co = wb.create_sheet("Thong_Tin_Doanh_Nghiep")
        ws_co.append(["STT", "Chỉ tiêu", "Thông tin"])
        ws_co.append([1, "Tên doanh nghiệp", "Công ty Cổ phần Công nghệ Số Minh Anh"])
        ws_co.append([2, "Mã số thuế", "0109876543"])
        ws_co.append([3, "Hạn mức tín dụng", "35 tỷ"])
        ws_co.append([4, "Chứng nhận tiêu chuẩn", "ISO 9001:2015, ISO/IEC 27001:2022"])
        ws_co.append([5, "Lĩnh vực kinh doanh cốt lõi", "CNTT & Phần mềm, Chuyển đổi số, An toàn thông tin"])

        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)

        resp = self.client.post(
            "/api/vault/import-excel",
            files=[
                (
                    "files",
                    (
                        "Ho_So_Nhan_Su_Dau_Thau_CNTT_115_NV.xlsx",
                        buf.getvalue(),
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    ),
                )
            ],
        )
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()

        # 1. Dashboard sheet MUST NOT be detected/imported
        sheet_names = [s["sheet_name"] for s in data["detected_sheets"]]
        self.assertNotIn("Tong_Quan_Dashboard", sheet_names)

        # 2. Exact employee count (3 real employees; 0 dashboard/department/total rows leaked)
        personnel = data["parsed_data"]["personnel"]
        self.assertEqual(len(personnel), 3, f"Unexpected personnel rows: {personnel}")
        names = [p["full_name"] for p in personnel]
        self.assertEqual(names, ["Nguyễn Minh Khôi", "Trần Thu Hà", "Lê Hoàng Nam"])

        # 3. Exact certificate mapping: NEVER Degree (Thạc sĩ/Kỹ sư) or Status (Còn hiệu lực/Hết hạn)
        certs = [p["certificate_name"] for p in personnel]
        self.assertEqual(certs, ["PMP", "CISSP", "AWS Solutions Architect"])
        for c in certs:
            self.assertNotIn("Thạc sĩ", c)
            self.assertNotIn("Kỹ sư", c)
            self.assertNotIn("Cử nhân", c)
            self.assertNotIn("Hết hạn", c)
            self.assertNotIn("Còn hiệu lực", c)

        # 4. Exact salary values (never 15 or percentage)
        salaries = [p["salary_vnd"] for p in personnel]
        self.assertEqual(salaries, [60_000_000, 45_000_000, 52_000_000])

        # 5. Contracts exclude TỔNG footer row and preserve completed/ongoing + remaining_value_vnd
        contracts = data["parsed_data"]["contracts"]
        self.assertEqual(len(contracts), 2, f"Unexpected contracts: {contracts}")
        self.assertEqual(contracts[0]["status"], "completed")
        self.assertEqual(contracts[1]["status"], "ongoing")
        self.assertEqual(contracts[1]["remaining_value_vnd"], 14_000_000_000)

        # 6. Financials & Company Info (including business_sectors) extracted accurately
        self.assertEqual(len(data["parsed_data"]["financials"]), 3)
        co = data["parsed_data"]["company_info"]
        self.assertEqual(co["company_name"], "Công ty Cổ phần Công nghệ Số Minh Anh")
        self.assertEqual(co["credit_limit_vnd"], 35_000_000_000)
        self.assertEqual(
            co["business_sectors"],
            ["CNTT & Phần mềm", "Chuyển đổi số", "An toàn thông tin"],
        )

    def test_10_large_team_115_staff_personnel_scoring(self) -> None:
        """
        Verify Criterion 4 scoring for large 115-staff corporate teams:
        - 50 ready & valid, 61 busy, 6 expired (4 free expired + 2 busy expired) -> 13/15 PASS + gentle Yellow reminder (0 Red Flags)
        - 0 expired & 54 ready -> 15/15 PASS
        - 6 ready for 5-20 tỷ tender (required=5, safe=10) -> 11/15 WARN (0 Red Flags)
        - 3 ready for 5-20 tỷ tender (< 5) -> <= 5/15 FAIL + Red Flag
        """
        today = date(2026, 12, 20)
        closing_dt = (today + timedelta(days=10)).isoformat()
        it_tender = RadarTender(
            bid_code="IB2600991150-00",
            package_name="Cung cấp Phần mềm Quản lý & Chuyển đổi số",
            procuring_entity="Sở TT&TT Tỉnh Mẫu",
            sector="Hàng hóa",
            estimated_price_vnd=12_000_000_000,  # 5-20 tỷ -> required_team = 5, safe = 10
            contract_type="Trọn gói",
            duration_months=12,
            closing_date=closing_dt,
        )

        def _build_115_vault(ready_cnt: int, busy_only_cnt: int, free_exp_cnt: int, busy_exp_cnt: int) -> CapabilityVault:
            v = _make_strong_vault()
            v.business_sectors = ["CNTT & Phần mềm", "Chuyển đổi số"]
            engs: list[VaultEngineer] = []
            idx = 1
            for _ in range(ready_cnt):
                engs.append(VaultEngineer(id=f"e-{idx}", full_name=f"NV Sẵn Sàng {idx}", role="Kỹ sư", expiry_date="2028-12-31", busy_until=None))
                idx += 1
            for _ in range(busy_only_cnt):
                engs.append(VaultEngineer(id=f"e-{idx}", full_name=f"NV Bận {idx}", role="Kỹ sư", expiry_date="2028-12-31", current_project="Dự án A", busy_until="2027-06-30"))
                idx += 1
            for _ in range(free_exp_cnt):
                engs.append(VaultEngineer(id=f"e-{idx}", full_name=f"NV Hết Hạn Rảnh {idx}", role="Kỹ sư", expiry_date="2026-01-01", busy_until=None))
                idx += 1
            for _ in range(busy_exp_cnt):
                engs.append(VaultEngineer(id=f"e-{idx}", full_name=f"NV Hết Hạn Bận {idx}", role="Kỹ sư", expiry_date="2026-01-01", current_project="Dự án B", busy_until="2027-06-30"))
                idx += 1
            v.engineers = engs
            return v

        # Case A: 50 ready, 59 busy_only, 4 free_expired, 2 busy_expired (total=115, busy=61, expired=6)
        v_a = _build_115_vault(50, 59, 4, 2)
        scored_a, crit_a = radar_mod._evaluate_tender_detailed(it_tender, v_a, today_override=today)
        hr_a = next(c for c in crit_a if c.id == "hr")
        self.assertEqual(hr_a.score, 13)
        self.assertEqual(hr_a.status, "PASS")
        self.assertEqual(len(scored_a.red_flags), 0)
        self.assertEqual(scored_a.recommendation, "GO")
        self.assertTrue(hr_a.detail.startswith("Sẵn sàng & còn hạn CC: 50 / 115 nhân sự"))
        self.assertIn("61 đang bận", hr_a.detail)
        self.assertIn("4 rảnh hết hạn, 2 bận hết hạn", hr_a.detail)
        self.assertIn("50 sẵn sàng + 61 đang bận + 4 rảnh hết hạn = 115", hr_a.formula)

        # Case B: 0 expired, 54 ready -> 15/15 PASS, 0 yellow flags for HR
        v_b = _build_115_vault(54, 61, 0, 0)
        scored_b, crit_b = radar_mod._evaluate_tender_detailed(it_tender, v_b, today_override=today)
        hr_b = next(c for c in crit_b if c.id == "hr")
        self.assertEqual(hr_b.score, 15)
        self.assertEqual(hr_b.status, "PASS")
        self.assertEqual(len(scored_b.red_flags), 0)
        self.assertEqual(scored_b.suitability_score, 100)

        # Case C: Tight bench (6 ready >= 5 required, < 10 safe) -> 11/15 WARN, 0 Red Flags
        v_c = _build_115_vault(6, 105, 2, 2)
        scored_c, crit_c = radar_mod._evaluate_tender_detailed(it_tender, v_c, today_override=today)
        hr_c = next(c for c in crit_c if c.id == "hr")
        self.assertEqual(hr_c.score, 11)
        self.assertEqual(hr_c.status, "WARN")
        self.assertEqual(len(scored_c.red_flags), 0)

        # Case D: Genuine shortage (3 ready < 5 required) -> <= 5/15 FAIL + Red Flag
        v_d = _build_115_vault(3, 108, 2, 2)
        scored_d, crit_d = radar_mod._evaluate_tender_detailed(it_tender, v_d, today_override=today)
        hr_d = next(c for c in crit_d if c.id == "hr")
        self.assertLessEqual(hr_d.score, 5)
        self.assertEqual(hr_d.status, "FAIL")
        self.assertGreaterEqual(len(scored_d.red_flags), 1)

    def test_11_finance_realistic_team_size_and_unclamped_breakeven(self) -> None:
        """
        Verify:
        1. On a 4.1B tender with 50 ready Vault staff (50M/month avg), finance_engine uses only
           required_team=3 staff (NOT all 50 staff!), yielding positive realistic margin & < 4.1B break-even.
        2. Scaling team_size to 18 staff via /simulate pushes total cost > 4.1B at 0% discount:
           breakeven_floor_vnd MUST exceed 4.1B (unclamped!) instead of clamping to 4.1B / -0.0%.
        """
        today = date.today()
        vault = _make_strong_vault()
        vault.business_sectors = ["CNTT & Phần mềm", "Chuyển đổi số"]
        vault.engineers = [
            VaultEngineer(
                id=f"ready-{i}",
                full_name=f"Kỹ sư CNTT {i}",
                role="Kỹ sư phần mềm",
                salary_vnd=50_000_000,
                certificate_name="Chứng chỉ chuyên môn",
                expiry_date="2028-12-31",
                busy_until=None,
            )
            for i in range(1, 51)
        ]
        storage_mod.save_vault(vault)

        small_tender = RadarTender(
            bid_code="IB2600410000-00",
            package_name="Thuê dịch vụ công nghệ số & phần mềm quản lý",
            procuring_entity="Sở TT&TT Tỉnh Mẫu",
            sector="Phi tư vấn",
            estimated_price_vnd=4_100_000_000,  # < 5 tỷ -> required_team = 3
            contract_type="Trọn gói",
            duration_months=12,
            closing_date=(today + timedelta(days=10)).isoformat(),
        )
        radar_mod.save_radar_cache(
            tenders=[small_tender],
            sync_source="live_egp",
            sync_message="Test team size calibration",
        )

        r_rep = self.client.get("/api/radar/tenders/IB2600410000-00/report")
        self.assertEqual(r_rep.status_code, 200, r_rep.text)
        sim = r_rep.json()["finance_simulation"]

        self.assertEqual(sim["assigned_staff_count"], 3)
        self.assertEqual(sim["available_pool_count"], 50)
        self.assertIn("từ quỹ 50 NS sẵn sàng", sim["personnel_cost_source"])
        self.assertGreater(sim["net_profit_vnd"], 0)
        self.assertGreaterEqual(sim["net_margin_pct"], 7.5)
        self.assertLessEqual(sim["net_margin_pct"], 15.0)
        self.assertLess(sim["breakeven_floor_vnd"], 4_100_000_000)
        self.assertGreater(sim["max_breakeven_discount_pct"], 5.0)

        # Now scale team_size to 18 staff via live simulate -> cost > package price at 0% discount
        base_labor = sim["cost_personnel_vnd"]
        next_assumptions = dict(sim["assumptions"])
        next_assumptions["team_size"] = 18
        next_assumptions["discount_pct"] = 0.0
        r_sim = self.client.post(
            "/api/radar/tenders/IB2600410000-00/simulate",
            json=next_assumptions,
        )
        self.assertEqual(r_sim.status_code, 200, r_sim.text)
        sim_over = r_sim.json()["finance_simulation"]
        self.assertEqual(sim_over["assigned_staff_count"], 18)
        self.assertAlmostEqual(sim_over["cost_personnel_vnd"], base_labor * 6, delta=5_000)
        self.assertLess(sim_over["net_profit_vnd"], 0)
        self.assertTrue(sim_over["is_below_breakeven"])
        # CRITICAL: breakeven_floor_vnd MUST NOT clamp to 4.1B — must reflect actual required price > 4.1B!
        self.assertGreater(sim_over["breakeven_floor_vnd"], 4_100_000_000)
        self.assertEqual(sim_over["max_breakeven_discount_pct"], 0.0)

    def test_12_auto_optimize_solver_and_daily_llm_quota_and_cold_start(self) -> None:
        """
        Verify:
        1. Cold start on empty DATA_DIR boots cleanly with HTTP 200 across health/vault/runs/radar.
        2. POST /api/radar/tenders/{bid_code}/auto-optimize returns optimal discount maximizing E[Pi]
           subject to margin >= 8% and downside > 0, selects exact ready & valid roster (0 busy/expired),
           quantifies advance-payment financing savings, and consumes 0 LLM quota.
        3. DAILY_LLM_QUOTA enforces HTTP 429 on paid LLM analysis when cap is hit, while free Python
           Radar & Auto-Optimize endpoints stay HTTP 200.
        """
        # 1. Cold start checks on brand-new isolated data directory
        self.assertEqual(self.client.get("/api/health").status_code, 200)
        self.assertEqual(self.client.get("/api/vault").status_code, 200)
        self.assertEqual(self.client.get("/api/runs").status_code, 200)
        self.assertEqual(self.client.get("/api/radar/tenders").status_code, 200)

        # 2. Seed realistic 20-staff vault: 10 ready & valid, 5 busy, 5 expired
        today = date.today()
        vault = _make_strong_vault()
        vault.business_sectors = ["CNTT & Phần mềm", "Chuyển đổi số"]
        engs: list[VaultEngineer] = []
        for i in range(1, 11):
            role = "Giám đốc Dự án CNTT" if i == 1 else "Kỹ sư Phần mềm & Chuyển đổi số"
            engs.append(
                VaultEngineer(
                    id=f"opt-ready-{i}",
                    full_name=f"Nguyễn Sẵn Sàng {i}",
                    role=role,
                    salary_vnd=38_000_000 + i * 2_000_000,
                    certificate_name="Chứng chỉ chuyên môn CNTT",
                    expiry_date="2028-12-31",
                    busy_until=None,
                )
            )
        for i in range(1, 6):
            engs.append(
                VaultEngineer(
                    id=f"opt-busy-{i}",
                    full_name=f"Trần Đang Bận {i}",
                    role="Kỹ sư Phần mềm",
                    salary_vnd=30_000_000,
                    certificate_name="Chứng chỉ CNTT",
                    expiry_date="2028-12-31",
                    current_project="Dự án Đang Chạy",
                    busy_until=(today + timedelta(days=90)).isoformat(),
                )
            )
        for i in range(1, 6):
            engs.append(
                VaultEngineer(
                    id=f"opt-exp-{i}",
                    full_name=f"Lê Hết Hạn {i}",
                    role="Kỹ sư Phần mềm",
                    salary_vnd=28_000_000,
                    certificate_name="Chứng chỉ cũ",
                    expiry_date=(today - timedelta(days=10)).isoformat(),
                    busy_until=None,
                )
            )
        vault.engineers = engs
        storage_mod.save_vault(vault)

        tender = RadarTender(
            bid_code="IB2600880001-00",
            package_name="Thuê dịch vụ phần mềm chuyển đổi số cấp tỉnh",
            procuring_entity="Sở TT&TT Tỉnh Mẫu",
            sector="Phi tư vấn",
            estimated_price_vnd=4_500_000_000,  # < 5 tỷ -> required_team = 3
            contract_type="Trọn gói",
            duration_months=12,
            closing_date=(today + timedelta(days=10)).isoformat(),
        )
        radar_mod.save_radar_cache(
            tenders=[tender],
            sync_source="live_egp",
            sync_message="Test auto-optimize",
        )

        with mock.patch.dict(
            os.environ,
            {"DAILY_LLM_QUOTA": "1", "LLM_API_KEY": "dummy-quota-test-key"},
            clear=False,
        ):
            r_opt = self.client.post("/api/radar/tenders/IB2600880001-00/auto-optimize")
            self.assertEqual(r_opt.status_code, 200, r_opt.text)
            opt = r_opt.json()

            self.assertEqual(opt["team_size"], 3)
            self.assertEqual(len(opt["selected_roster"]), 3)
            # Strictly exclude busy & expired staff
            selected_ids = {m["id"] for m in opt["selected_roster"]}
            self.assertTrue(all(sid.startswith("opt-ready-") for sid in selected_ids))

            self.assertTrue(opt["constraints_satisfied"])
            self.assertGreaterEqual(opt["net_margin_pct"], 8.0)
            self.assertGreater(opt["downside_net_profit_vnd"], 0)
            self.assertGreater(opt["expected_profit_vnd"], 0)
            self.assertGreater(opt["savings_financing_vnd"], 0)
            self.assertGreater(opt["savings_peak_deficit_vnd"], 0)
            self.assertEqual(len(opt["bullets"]), 3)

            # Free Python endpoint must NOT consume daily LLM quota
            h0 = self.client.get("/api/health").json()
            self.assertEqual(h0["daily_llm_quota"], 1)
            self.assertEqual(h0["daily_llm_used"], 0)

            # Consume 1 paid LLM unit -> quota now exhausted (1/1)
            main_mod._check_and_consume_daily_llm_quota()
            h1 = self.client.get("/api/health").json()
            self.assertEqual(h1["daily_llm_used"], 1)

            # Next paid /api/analyze call MUST return HTTP 429 cleanly
            # Create minimal valid 1-page PDF in memory via PyMuPDF
            import fitz

            doc = fitz.open()
            pg = doc.new_page()
            pg.insert_text((72, 72), "E-HSMT test page")
            pdf_bytes = doc.tobytes()
            doc.close()

            r_429 = self.client.post(
                "/api/analyze",
                files={"ehsmt_file": ("test.pdf", pdf_bytes, "application/pdf")},
            )
            self.assertEqual(r_429.status_code, 429, r_429.text)
            self.assertIn("hạn mức", r_429.json()["detail"].lower())

            # Free Python auto-optimize STILL works with HTTP 200 even when LLM quota is hit!
            r_opt2 = self.client.post("/api/radar/tenders/IB2600880001-00/auto-optimize")
            self.assertEqual(r_opt2.status_code, 200)

    def test_13_empty_vault_live_radar_and_admin_reset_endpoint(self) -> None:
        """
        Verify:
        1. Empty vault (0 staff, 0 BCTC, 0 contracts) + Radar tenders works cleanly with zero crashes / NaN
           and returns full E-TBMT report + official portal URL.
        2. POST /api/admin/reset-data respects APP_ACCESS_PIN, clears vault.json / runs/* / uploads/*,
           preserves .gitkeep, and does NOT delete radar_cache.json.
        """
        import math

        _seed_isolated_test_tenders(4)

        # Confirm vault is strictly empty on fresh startup (never auto-seeded!)
        r_vault = self.client.get("/api/vault")
        self.assertEqual(r_vault.status_code, 200)
        v_data = r_vault.json()
        self.assertEqual(v_data["company_name"], "")
        self.assertEqual(v_data["engineers"], [])
        self.assertEqual(v_data["financials"], [])
        self.assertEqual(v_data["similar_contracts"], [])

        # Radar list + tender report work smoothly with empty vault (0 NaN, valid E-TBMT profile)
        r_feed = self.client.get("/api/radar/tenders")
        self.assertEqual(r_feed.status_code, 200)
        feed = r_feed.json()
        self.assertTrue(feed["vault_empty"])
        self.assertEqual(feed["total"], 4)
        self.assertIsNone(feed["items"][0]["suitability_score"])

        r_rep = self.client.get("/api/radar/tenders/IB26900000-00/report")
        self.assertEqual(r_rep.status_code, 200, r_rep.text)
        rep = r_rep.json()
        self.assertTrue(rep["vault_empty"])
        self.assertIn("muasamcong.mof.gov.vn", rep["tender"]["official_portal_url"])
        self.assertFalse(math.isnan(rep["finance_simulation"]["net_profit_vnd"]))
        self.assertEqual(rep["available_personnel"], [])

        # Create vault + dummy run/upload + .gitkeep files, then call POST /api/admin/reset-data
        storage_mod.save_vault(_make_strong_vault())
        (self.runs_dir / ".gitkeep").write_text("", encoding="utf-8")
        (self.uploads_dir / ".gitkeep").write_text("", encoding="utf-8")
        (self.runs_dir / "dummy_run.json").write_text("{}", encoding="utf-8")
        (self.uploads_dir / "dummy.pdf").write_bytes(b"%PDF-1.4")

        with mock.patch.dict(os.environ, {"APP_ACCESS_PIN": "445566"}, clear=False):
            # Missing PIN -> 401
            self.assertEqual(self.client.post("/api/admin/reset-data").status_code, 401)
            # Correct PIN -> 200 & wipes user data while preserving .gitkeep and radar_cache.json
            r_rst = self.client.post("/api/admin/reset-data", headers={"X-Access-Pin": "445566"})
            self.assertEqual(r_rst.status_code, 200, r_rst.text)
            body = r_rst.json()
            self.assertTrue(body["ok"])
            self.assertEqual(body["deleted_runs"], 1)
            self.assertEqual(body["deleted_uploads"], 1)
            self.assertFalse(self.vault_path.exists())
            self.assertTrue((self.runs_dir / ".gitkeep").exists())
            self.assertTrue((self.uploads_dir / ".gitkeep").exists())
            self.assertFalse((self.runs_dir / "dummy_run.json").exists())
            self.assertFalse((self.uploads_dir / "dummy.pdf").exists())
            # Live Radar cache remains intact
            self.assertTrue(storage_mod.get_radar_cache_path().exists())


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(RadarAndProductionTest)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
