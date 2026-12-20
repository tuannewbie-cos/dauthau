"""
Automated QA Suite for:
1. National Bidding Radar deterministic 0-100 scoring & Red/Yellow micro-flags
2. Honest graceful fallback when muasamcong.mof.gov.vn is unreachable / cloud-IP blocked
3. 1-Click Deep Fetch (VNeGP fallback preliminary audit + instant reload from history)
4. Production APP_ACCESS_PIN enforcement & /api/health server LLM metadata (no key leak)

Runs strictly inside an isolated TemporaryDirectory so ./backend/data/vault.json and
./backend/data/runs/ are NEVER touched.
"""
from __future__ import annotations

import os
import sys
import tempfile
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
            mock.patch.dict(os.environ, {"DISABLE_RADAR_POLLER": "1"}, clear=False),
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
            bid_code="IB2600001001",
            package_name="Cung cấp Nền tảng Phần mềm Y tế Số và Bệnh án Điện tử EMR",
            procuring_entity="Sở Y tế Tỉnh A",
            sector="Hàng hóa",
            estimated_price_vnd=20_000_000_000,
            contract_type="Trọn gói",
            duration_months=12,
            closing_date=closing_ok,
            has_boq_attachment=True,
        )

        # 1a. Empty vault -> suitability_score is None
        empty_scored = radar_mod.score_radar_tender(
            feasible_tender, CapabilityVault(), today_override=today
        )
        self.assertIsNone(empty_scored.suitability_score)
        self.assertIsNone(empty_scored.recommendation)
        self.assertEqual(empty_scored.red_flags, [])
        self.assertEqual(empty_scored.yellow_flags, [])

        # 1b. Strong vault vs feasible tender -> 100/100 GO, 0 Red, 0 Yellow
        strong_vault = _make_strong_vault()
        go_scored = radar_mod.score_radar_tender(
            feasible_tender, strong_vault, today_override=today
        )
        self.assertEqual(go_scored.suitability_score, 100)
        self.assertEqual(go_scored.recommendation, "GO")
        self.assertEqual(len(go_scored.red_flags), 0)
        self.assertEqual(len(go_scored.yellow_flags), 0)

        # 1c. Mega tender triggering Overtrading + Revenue fail + Similar Contract fail + Urgent + LumpSum 24m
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
                    expiry_date="2026-12-01",  # expired before closing
                    busy_until="2027-06-30",  # busy past closing
                )
            ],
        )
        mega_tender = RadarTender(
            bid_code="IB2600009999",
            package_name="Triển khai Hạ tầng Trung tâm Dữ liệu Cấp Tỉnh",
            procuring_entity="UBND Tỉnh B",
            sector="Hàng hóa",
            estimated_price_vnd=80_000_000_000,
            contract_type="Trọn gói",
            duration_months=24,
            closing_date=closing_urgent,
            has_boq_attachment=False,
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
        self.assertIn("boq_missing", yellow_cats)

    def test_2_egp_unreachable_honest_graceful_fallback(self) -> None:
        storage_mod.save_vault(_make_strong_vault())

        async def _raise_blocked(*args, **kwargs):
            raise radar_mod.MuasamcongUnavailableError("Simulated cloud IP block / timeout")

        with mock.patch.object(
            radar_mod.MuasamcongAdapter, "fetch_public_tenders_async", side_effect=_raise_blocked
        ):
            resp = self.client.post("/api/radar/sync")
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertNotEqual(body["sync_source"], "live_egp")
            self.assertEqual(body["sync_source"], "sync_blocked_fallback")
            self.assertIn("giới hạn truy cập", body["sync_message"])
            self.assertGreater(len(body["tenders"]), 0)
            # Every tender is automatically scored against the saved Vault
            self.assertFalse(body["vault_empty"])
            self.assertTrue(all(t["suitability_score"] is not None for t in body["tenders"]))

    def test_3_open_deep_audit_vnegp_fallback_and_instant_reload(self) -> None:
        storage_mod.save_vault(_make_strong_vault())

        async def _raise_blocked(*args, **kwargs):
            raise radar_mod.MuasamcongUnavailableError("Simulated cloud IP block")

        with mock.patch.dict(os.environ, {"APP_ACCESS_PIN": ""}, clear=False), mock.patch.object(
            radar_mod.MuasamcongAdapter, "fetch_public_tenders_async", side_effect=_raise_blocked
        ):
            # 1st click: creates Preliminary Deep Audit Run with VNeGP fallback + full S-Curve
            r1 = self.client.post("/api/radar/tenders/IB2600640395/open-deep-audit")
            self.assertEqual(r1.status_code, 200, r1.text)
            d1 = r1.json()
            self.assertEqual(d1["status"], "preliminary_audit_created")
            self.assertEqual(d1["attachment_status"], "requires_vnegp_or_manual_upload")
            self.assertIn("muasamcong.mof.gov.vn", d1["official_portal_url"])
            self.assertIsNotNone(d1["run"]["finance_simulation"])
            self.assertEqual(len(d1["run"]["finance_simulation"]["scenarios"]), 3)
            run_id = d1["run"]["run_id"]

            # 2nd click: instant load from existing run history
            r2 = self.client.post("/api/radar/tenders/IB2600640395/open-deep-audit")
            self.assertEqual(r2.status_code, 200)
            d2 = r2.json()
            self.assertEqual(d2["status"], "existing_run")
            self.assertEqual(d2["run"]["run_id"], run_id)

    def test_4_access_pin_enforcement_and_health_security(self) -> None:
        with mock.patch.dict(
            os.environ,
            {
                "APP_ACCESS_PIN": "998877",
                "LLM_API_KEY": "dummy-api-key-never-expose-123456",
                "LLM_BASE_URL": "https://api.openai.com/v1",
            },
            clear=False,
        ):
            # /api/health reports server_llm_configured & pin_required, NEVER exposes secret key or PIN
            r_health = self.client.get("/api/health")
            self.assertEqual(r_health.status_code, 200)
            h = r_health.json()
            self.assertTrue(h["server_llm_configured"])
            self.assertEqual(h["server_llm_provider"], "OpenAI")
            self.assertTrue(h["pin_required"])
            self.assertNotIn("dummy-api-key-never-expose", r_health.text)
            self.assertNotIn("998877", r_health.text)

            # Wrong or missing PIN -> 401 on all protected endpoints
            self.assertEqual(self.client.post("/api/verify-pin").status_code, 401)
            self.assertEqual(
                self.client.post("/api/verify-pin", headers={"X-Access-Pin": "000000"}).status_code,
                401,
            )
            self.assertEqual(
                self.client.post("/api/verify-pin", headers={"X-Access-Pin": "998877"}).status_code,
                200,
            )

            self.assertEqual(self.client.post("/api/test-llm").status_code, 401)
            self.assertEqual(
                self.client.post("/api/radar/tenders/IB2600640395/open-deep-audit").status_code,
                401,
            )
            self.assertEqual(
                self.client.post(
                    "/api/analyze",
                    files={"ehsmt_file": ("test.pdf", b"%PDF-1.4\n", "application/pdf")},
                ).status_code,
                401,
            )

            # Correct PIN passes auth gate on open-deep-audit
            async def _raise_blocked(*args, **kwargs):
                raise radar_mod.MuasamcongUnavailableError("Offline test")

            with mock.patch.object(
                radar_mod.MuasamcongAdapter,
                "fetch_public_tenders_async",
                side_effect=_raise_blocked,
            ):
                r_ok = self.client.post(
                    "/api/radar/tenders/IB2600640395/open-deep-audit",
                    headers={"X-Access-Pin": "998877"},
                )
                self.assertEqual(r_ok.status_code, 200)


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(RadarAndProductionTest)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
