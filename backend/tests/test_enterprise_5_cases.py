"""
Automated 5-Case Enterprise QA Suite for BidGuard AI.
Runs strictly inside an isolated TemporaryDirectory via FastAPI TestClient
so real ./backend/data/vault.json and ./backend/data/runs/ are NEVER modified.
"""
from __future__ import annotations

import io
import json
import math
import re
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

_PROJECT_ROOT = str(Path(__file__).resolve().parents[2])
if _PROJECT_ROOT not in sys.path:
    sys.path.insert(0, _PROJECT_ROOT)

import openpyxl
from fastapi.testclient import TestClient

from backend import main as main_mod
from backend import storage as storage_mod
from backend.finance_engine import simulate_finance
from backend.models import (
    AnalysisRun,
    AuditFinding,
    CapabilityVault,
    FinanceAssumptions,
    PackageMetadata,
    ParsedPage,
    RunTelemetry,
    VaultEngineer,
    VaultFinancialYear,
    VaultSimilarContract,
)


def _make_base_run(
    run_id: str = "test_run_01",
    estimated_price: float = 48_500_000_000,
    duration_months: int = 24,
    closing_date: str = "2026-12-28",
    findings: list[AuditFinding] | None = None,
    pages: list[ParsedPage] | None = None,
) -> AnalysisRun:
    return AnalysisRun(
        run_id=run_id,
        created_at="2026-12-20 10:00:00",
        ehsmt_filename="EHSMT_Test.pdf",
        ehsmt_file_type="pdf",
        has_pdf_preview=False,
        metadata=PackageMetadata(
            package_name="Gói thầu Kiểm thử Hệ thống Y tế Số",
            bid_code="IB2600999001",
            procuring_entity="Sở Y tế Tỉnh Mẫu",
            estimated_price_vnd=estimated_price,
            contract_type="Trọn gói",
            duration_months=duration_months,
            closing_date=closing_date,
            legal_basis="Luật Đấu thầu số 60/2026/QH16",
        ),
        executive_summary="Báo cáo thẩm định kiểm thử tự động.",
        eligibility_score=78,
        safety_score=58,
        base_eligibility_score=78,
        quadrant="GO",
        total_pages=len(pages) if pages else 120,
        pages=pages or [],
        findings=findings or [],
        estimated_hidden_risk_vnd=2_450_000_000,
        telemetry=RunTelemetry(
            endpoint_label="Isolated QA",
            endpoint_url="http://localhost",
            fast_model="fast-model",
            pro_model="pro-model",
            total_duration_seconds=1.2,
            total_prompt_tokens=1000,
            total_completion_tokens=400,
            total_tokens=1400,
            python_rule_duration_ms=0.5,
        ),
    )


def _make_salary_vault(
    credit_limit_vnd: float = 35_000_000_000,
    ongoing_remaining_vnd: float = 0,
    primary_busy_until: str | None = None,
    primary_project: str = "",
) -> CapabilityVault:
    contracts = [
        VaultSimilarContract(
            id="ct-1",
            contract_code="HD-2024-01",
            project_name="Hệ thống Y tế Số A",
            client="Sở Y tế A",
            value_vnd=28_000_000_000,
            completion_date="2024-11-15",
            status="completed",
            remaining_value_vnd=0,
        )
    ]
    if ongoing_remaining_vnd > 0:
        contracts.append(
            VaultSimilarContract(
                id="ct-ongoing-1",
                contract_code="HD-2026-ONGOING",
                project_name="Dự án Hạ tầng Dở dang",
                client="Ban QLDA Tỉnh X",
                value_vnd=95_000_000_000,
                completion_date="2027-09-30",
                status="ongoing",
                remaining_value_vnd=ongoing_remaining_vnd,
            )
        )

    return CapabilityVault(
        company_name="Công ty Cổ phần Giải pháp Doanh nghiệp QA",
        tax_code="0101234567",
        credit_limit_vnd=credit_limit_vnd,
        financials=[
            VaultFinancialYear(year=2023, revenue_vnd=68_000_000_000),
            VaultFinancialYear(year=2024, revenue_vnd=72_000_000_000),
            VaultFinancialYear(year=2025, revenue_vnd=76_000_000_000),
        ],
        similar_contracts=contracts,
        engineers=[
            VaultEngineer(
                id="eng-primary",
                full_name="Nguyễn Minh Quân",
                role="Kỹ sư trưởng An toàn thông tin",
                salary_vnd=55_000_000,
                certificate_name="Chứng chỉ An ninh mạng Quốc tế",
                expiry_date="2028-11-30",
                current_project=primary_project,
                busy_until=primary_busy_until,
            ),
            VaultEngineer(
                id="eng-backup",
                full_name="Trần Hải Đăng",
                role="Kỹ sư trưởng An toàn thông tin",
                salary_vnd=48_000_000,
                certificate_name="Chứng chỉ An ninh mạng Quốc tế",
                expiry_date="2028-12-15",
                current_project="",
                busy_until=None,
            ),
            VaultEngineer(
                id="eng-pm",
                full_name="Lê Thu Trang",
                role="Giám đốc Dự án",
                salary_vnd=62_000_000,
                certificate_name="Chứng chỉ Quản trị Dự án",
                expiry_date="2028-08-20",
                current_project="",
                busy_until=None,
            ),
        ],
    )


class EnterpriseFiveCasesTest(unittest.TestCase):
    """Isolated 5-Case Enterprise QA Verification."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="bidguard_qa_")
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

    # ------------------------------------------------------------------
    # TEST CASE 1: Backwards Compatibility & Corporate Hygiene
    # ------------------------------------------------------------------
    def test_case_1_backwards_compatibility_and_hygiene(self) -> None:
        # 1a. Health & empty Excel template contain zero hardcoded certificate examples
        r_health = self.client.get("/api/health")
        self.assertEqual(r_health.status_code, 200)
        self.assertEqual(r_health.json()["status"], "ok")

        r_tpl = self.client.get("/api/vault/excel-template")
        self.assertEqual(r_tpl.status_code, 200)
        wb = openpyxl.load_workbook(io.BytesIO(r_tpl.content))
        forbidden = ("CISSP", "CISM", "ISO/IEC", "PMP", "AWS", "CCNP")
        for sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
            for row in ws.iter_rows(values_only=True):
                row_text = " ".join(str(c) for c in row if c is not None).upper()
                for kw in forbidden:
                    self.assertNotIn(kw, row_text, f"Forbidden hint {kw} found in Excel template")

        # 1b. Legacy saved run (without finance_simulation) loads cleanly and gets enriched
        vault = _make_salary_vault()
        storage_mod.save_vault(vault)
        legacy_run = _make_base_run(run_id="legacy_run_01")
        legacy_dict = json.loads(legacy_run.model_dump_json())
        legacy_dict.pop("finance_simulation", None)
        (self.runs_dir / "legacy_run_01.json").write_text(
            json.dumps(legacy_dict, ensure_ascii=False, indent=2), encoding="utf-8"
        )

        resp = self.client.get("/api/runs/legacy_run_01")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIsNotNone(data["finance_simulation"])
        self.assertEqual(len(data["finance_simulation"]["scenarios"]), 3)
        self.assertGreaterEqual(len(data["finance_simulation"]["monthly_series"]), 24)
        self.assertFalse(math.isnan(data["finance_simulation"]["net_profit_vnd"]))

    # ------------------------------------------------------------------
    # TEST CASE 2: P&L & S-Curve Working Capital Cash-Flow Stress (C_vốn)
    # ------------------------------------------------------------------
    def test_case_2_pnl_and_scurve_cashflow_stress(self) -> None:
        vault = _make_salary_vault()
        storage_mod.save_vault(vault)
        run = _make_base_run(run_id="case2_run", estimated_price=48_500_000_000, duration_months=24)
        storage_mod.save_run(run)

        # Expected Vault monthly salaries = 55M + 48M + 62M = 165M/month
        # Over 24m * 100% alloc * (1 + 21.5% BHXH) = 165M * 24 * 1.215 = 4,811,400,000 VND
        base_payload = {
            "revenue_vnd": 48_500_000_000,
            "discount_pct": 0.0,
            "duration_months": 24,
            "boq_direct_cost_vnd": 26_675_000_000,
            "hidden_gap_cost_vnd": 2_450_000_000,
            "admin_overhead_pct": 4.0,
            "overhead_bhxh_pct": 21.5,
            "personnel_allocation_pct": 100.0,
            "borrowing_rate_pct": 10.0,
            "warranty_retention_pct": 5.0,
            "target_margin_pct": 8.0,
            "staged_payments": True,
            "competition_level": "medium",
        }

        # Simulation A (Healthy Terms: advance=20%, lag=30d, rate=10%)
        resp_a = self.client.post(
            "/api/runs/case2_run/simulate-finance",
            json={**base_payload, "advance_payment_pct": 20.0, "payment_lag_days": 30},
        )
        self.assertEqual(resp_a.status_code, 200)
        sim_a = resp_a.json()["finance_simulation"]

        # Simulation B (Cash-Squeeze Terms: advance=0%, lag=60d, rate=10%)
        resp_b = self.client.post(
            "/api/runs/case2_run/simulate-finance",
            json={**base_payload, "advance_payment_pct": 0.0, "payment_lag_days": 60},
        )
        self.assertEqual(resp_b.status_code, 200)
        sim_b = resp_b.json()["finance_simulation"]

        # Verify personnel cost calculated deterministically from Vault salary_vnd
        expected_labor = round((55_000_000 + 48_000_000 + 62_000_000) * 24 * 1.215)
        self.assertEqual(sim_a["cost_personnel_vnd"], expected_labor)
        self.assertEqual(sim_b["cost_personnel_vnd"], expected_labor)

        # Strict cash-squeeze deterioration assertions
        self.assertGreater(sim_b["peak_cash_deficit_vnd"], sim_a["peak_cash_deficit_vnd"])
        self.assertGreater(sim_b["financing_cost_vnd"], sim_a["financing_cost_vnd"])
        self.assertLess(sim_b["net_profit_vnd"], sim_a["net_profit_vnd"])

        # Exact after-tax (20% CIT) accounting consistency: profit_drop = (1 - 0.20) * fin_delta
        profit_drop = sim_a["net_profit_vnd"] - sim_b["net_profit_vnd"]
        fin_delta = sim_b["financing_cost_vnd"] - sim_a["financing_cost_vnd"]
        expected_after_tax_drop = round(fin_delta * 0.80)
        self.assertLess(
            abs(profit_drop - expected_after_tax_drop),
            1000,
            f"Accounting mismatch: profit_drop={profit_drop}, expected_after_tax_drop={expected_after_tax_drop}",
        )

        # Monthly series monotonicity & non-empty deficit
        series_b = sim_b["monthly_series"]
        self.assertGreaterEqual(len(series_b), 24)
        for i in range(1, len(series_b)):
            self.assertGreaterEqual(
                series_b[i]["cum_outflow"],
                series_b[i - 1]["cum_outflow"],
                "Cumulative outflow must be monotonically non-decreasing",
            )
        self.assertTrue(any(pt["deficit"] > 0 for pt in series_b))

    # ------------------------------------------------------------------
    # TEST CASE 3: 3-Scenario Stress Test & Break-Even Floor
    # ------------------------------------------------------------------
    def test_case_3_stress_test_and_breakeven_floor(self) -> None:
        vault = _make_salary_vault()
        storage_mod.save_vault(vault)
        run = _make_base_run(run_id="case3_run", estimated_price=48_500_000_000, duration_months=24)
        storage_mod.save_run(run)

        base_payload = {
            "revenue_vnd": 48_500_000_000,
            "discount_pct": 0.0,
            "duration_months": 24,
            "boq_direct_cost_vnd": 31_000_000_000,
            "hidden_gap_cost_vnd": 2_450_000_000,
            "admin_overhead_pct": 4.0,
            "overhead_bhxh_pct": 21.5,
            "personnel_allocation_pct": 100.0,
            "advance_payment_pct": 10.0,
            "payment_lag_days": 30,
            "borrowing_rate_pct": 10.0,
            "warranty_retention_pct": 5.0,
            "target_margin_pct": 8.0,
            "staged_payments": True,
            "penalty_rate_per_day_pct": 0.2,
            "penalty_cap_pct": 12.0,
            "competition_level": "medium",
        }

        r0 = self.client.post("/api/runs/case3_run/simulate-finance", json=base_payload)
        self.assertEqual(r0.status_code, 200)
        sim0 = r0.json()["finance_simulation"]

        # 3a. Strict 3-scenario monotonicity: base > downside > severe
        sc = {s["id"]: s for s in sim0["scenarios"]}
        self.assertGreater(sc["base"]["net_profit_vnd"], sc["downside"]["net_profit_vnd"])
        self.assertGreater(sc["downside"]["net_profit_vnd"], sc["severe"]["net_profit_vnd"])
        self.assertGreater(sc["downside"]["direct_and_labor_cost_vnd"], sc["base"]["direct_and_labor_cost_vnd"])
        self.assertGreater(sc["downside"]["financing_and_penalty_vnd"], sc["base"]["financing_and_penalty_vnd"])
        self.assertEqual(sc["severe"]["hidden_gap_hit_vnd"], 2_450_000_000)

        # 3b. Target margin (8%) & Break-even floor boundary checks
        max_tgt_disc = sim0["max_target_margin_discount_pct"]
        max_be_disc = sim0["max_breakeven_discount_pct"]
        self.assertGreater(max_be_disc, max_tgt_disc)
        self.assertGreater(max_tgt_disc, 0.0)

        safe_disc = max(0.0, round(max_tgt_disc - 1.0, 1))
        r_safe = self.client.post(
            "/api/runs/case3_run/simulate-finance",
            json={**base_payload, "discount_pct": safe_disc},
        )
        sim_safe = r_safe.json()["finance_simulation"]
        self.assertGreaterEqual(
            sim_safe["net_margin_pct"],
            8.0,
            f"At safe discount {safe_disc}% (below target cap {max_tgt_disc}%), expected margin >= 8%, got {sim_safe['net_margin_pct']}%",
        )
        self.assertFalse(sim_safe["is_below_breakeven"])
        self.assertEqual(
            next(s for s in sim_safe["scenarios"] if s["id"] == "base")["status"],
            "AN TOÀN",
        )

        danger_disc = min(30.0, round(max_be_disc + 2.0, 1))
        r_danger = self.client.post(
            "/api/runs/case3_run/simulate-finance",
            json={**base_payload, "discount_pct": danger_disc},
        )
        sim_danger = r_danger.json()["finance_simulation"]
        self.assertLess(
            sim_danger["net_profit_vnd"],
            0,
            f"At danger discount {danger_disc}% (above break-even {max_be_disc}%), expected negative profit, got {sim_danger['net_profit_vnd']}",
        )
        self.assertTrue(sim_danger["is_below_breakeven"])

        # 3c. Friedman/Gates curve sanity (0 <= P(win) <= 100%, finite E[profit])
        curve = sim0["pricing_curve"]
        self.assertEqual(len(curve), 21)
        for pt in curve:
            p_win_ratio = pt["win_probability_pct"] / 100.0
            self.assertGreaterEqual(p_win_ratio, 0.0)
            self.assertLessEqual(p_win_ratio, 1.0)
            self.assertTrue(math.isfinite(pt["expected_profit_vnd"]))

    # ------------------------------------------------------------------
    # TEST CASE 4: Anti-Overtrading, Cross-Bid Conflict & Excel Importer
    # ------------------------------------------------------------------
    def test_case_4_overtrading_conflict_swap_and_excel_import(self) -> None:
        # Isolated Vault fixture: 10B credit limit, 80B ongoing -> 15% = 12B -> NetFinance = -2B
        # Primary engineer busy until 2027-06-30 (> closing 2026-12-28); Backup available.
        vault = _make_salary_vault(
            credit_limit_vnd=10_000_000_000,
            ongoing_remaining_vnd=80_000_000_000,
            primary_busy_until="2027-06-30",
            primary_project="Dự án Trung tâm Dữ liệu Tỉnh X",
        )
        storage_mod.save_vault(vault)

        run = _make_base_run(
            run_id="case4_run",
            estimated_price=48_500_000_000,
            duration_months=24,
            closing_date="2026-12-28",
        )
        storage_mod.save_run(run)

        r_get = self.client.get("/api/runs/case4_run")
        self.assertEqual(r_get.status_code, 200)
        data = r_get.json()

        # 4a. Overtrading critical finding with exact subtraction (10B - 12B = -2B) & CONSORTIUM verdict
        ovt = next((f for f in data["findings"] if f["category"] == "overtrading"), None)
        self.assertIsNotNone(ovt, "Overtrading finding must be emitted")
        self.assertEqual(ovt["severity"], "critical")
        self.assertTrue(ovt["is_hitl_blocking"])
        self.assertIn("10 tỷ", ovt["formula"])
        self.assertIn("12 tỷ", ovt["formula"])
        self.assertIn("-2 tỷ", ovt["formula"])
        self.assertEqual(
            data["quadrant"],
            "CONSORTIUM",
            f"Overtrading must shift quadrant to CONSORTIUM (LIÊN DANH), got {data['quadrant']}",
        )

        # 4b. Cross-Bid Personnel Conflict critical finding with date overlap formula + backup suggestion
        conf = next((f for f in data["findings"] if f["category"] == "personnel_conflict"), None)
        self.assertIsNotNone(conf, "Cross-bid personnel conflict finding must be emitted")
        self.assertEqual(conf["severity"], "critical")
        self.assertTrue(conf["is_hitl_blocking"])
        self.assertIn("2027-06-30", conf["formula"])
        self.assertIn("2026-12-28", conf["formula"])
        self.assertIn("CONFLICT", conf["formula"])
        self.assertEqual(conf["suggested_replacement_engineer_id"], "eng-backup")
        self.assertIn("Trần Hải Đăng", conf["suggested_replacement_label"])

        # 4c. 1-Click Swap Resolution via PATCH /api/runs/{id} -> resolves Red Flag, logs timestamp, decrements HITL count
        blocking_before = sum(1 for f in data["findings"] if f["is_hitl_blocking"] and not f["resolved"])
        self.assertGreaterEqual(blocking_before, 2)

        updated_findings = []
        for f in data["findings"]:
            if f["id"] == conf["id"]:
                f = {
                    **f,
                    "resolved": True,
                    "resolved_at": "2026-12-20 12:30:00",
                    "resolved_by": "Nguyễn Minh (Presales Lead)",
                    "resolution_note": f"Đã đổi sang {conf['suggested_replacement_label']}",
                }
            updated_findings.append(f)

        audit_logs = list(data["audit_logs"]) + [
            {
                "id": "log-swap-1",
                "timestamp": "2026-12-20 12:30:00",
                "actor": "Nguyễn Minh",
                "role": "Presales Lead",
                "action": "Thay thế nhân sự trùng lịch",
                "target_item": conf["title"],
                "detail": f"Đổi từ Nguyễn Minh Quân sang Trần Hải Đăng",
            }
        ]

        r_patch = self.client.patch(
            "/api/runs/case4_run",
            json={"findings": updated_findings, "audit_logs": audit_logs},
        )
        self.assertEqual(r_patch.status_code, 200)

        # Re-fetch enriched run to confirm resolved state persists across enrich_run_with_enterprise_checks!
        r_after = self.client.get("/api/runs/case4_run")
        after_data = r_after.json()
        conf_after = next(f for f in after_data["findings"] if f["id"] == conf["id"])
        self.assertTrue(conf_after["resolved"])
        blocking_after = sum(1 for f in after_data["findings"] if f["is_hitl_blocking"] and not f["resolved"])
        self.assertEqual(blocking_after, blocking_before - 1)
        self.assertTrue(any(l["id"] == "log-swap-1" and l["timestamp"] for l in after_data["audit_logs"]))

        # 4d. Excel Auto-Detection Import (in-memory .xlsx with Personnel + Contracts sheets)
        wb = openpyxl.Workbook()
        ws_hr = wb.active
        ws_hr.title = "Danh sach Nhan su"
        ws_hr.append(["BẢNG TỔNG HỢP NHÂN SỰ DOANH NGHIỆP"])  # title banner row
        ws_hr.append(["Họ và tên", "Vị trí", "Mức lương", "Chứng chỉ", "Hạn hiệu lực"])
        ws_hr.append(["Phạm Quốc Bảo", "Kiến trúc sư Hệ thống", "35 triệu", "Chứng chỉ Kiến trúc Hệ thống", "15/08/2028"])
        ws_hr.append(["Đỗ Lan Anh", "Kỹ sư Kiểm thử", "25.000.000", "Chứng chỉ Kiểm thử Phần mềm", "2029-01-10"])

        ws_ct = wb.create_sheet("Hop dong tuong tu")
        ws_ct.append(["Mã hợp đồng", "Tên dự án", "Chủ đầu tư", "Giá trị hợp đồng", "Trạng thái", "Giá trị còn lại"])
        ws_ct.append(["HD-2026-88", "Triển khai Cổng Dữ liệu", "UBND Tỉnh Z", "42 tỷ", "Đang thực hiện", "18.500.000.000"])

        buf = io.BytesIO()
        wb.save(buf)
        buf.seek(0)

        r_imp = self.client.post(
            "/api/vault/import-excel",
            files={"files": ("HoSoCongTy_QA.xlsx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")},
        )
        self.assertEqual(r_imp.status_code, 200, r_imp.text)
        imp_data = r_imp.json()
        parsed_hr = imp_data["parsed_data"]["personnel"]
        parsed_ct = imp_data["parsed_data"]["contracts"]
        self.assertEqual(len(parsed_hr), 2)
        self.assertEqual(parsed_hr[0]["salary_vnd"], 35_000_000)
        self.assertEqual(parsed_hr[1]["salary_vnd"], 25_000_000)
        self.assertEqual(parsed_hr[0]["expiry_date"], "2028-08-15")
        self.assertEqual(len(parsed_ct), 1)
        self.assertEqual(parsed_ct[0]["status"], "ongoing")
        self.assertEqual(parsed_ct[0]["remaining_value_vnd"], 18_500_000_000)

    # ------------------------------------------------------------------
    # TEST CASE 5: Anti-Lock-in Radar Prompt, Schema & Clarification Flow
    # ------------------------------------------------------------------
    def test_case_5_anti_lockin_prompt_and_flow(self) -> None:
        # 5a. Verify Stage 3 prompt & parser explicitly scan anti_lockin under Luật Đấu thầu 60/2026/QH16
        pipeline_src = (Path(__file__).resolve().parent.parent / "llm_pipeline.py").read_text(encoding="utf-8")
        self.assertIn("anti_lockin_findings", pipeline_src)
        self.assertIn("60/2026/QH16", pipeline_src)
        self.assertIn("hoặc tương đương", pipeline_src)
        self.assertIn("MAF", pipeline_src)
        self.assertIn("legal_basis", pipeline_src)
        self.assertIn("highlight_terms", pipeline_src)

        # 5b. Isolated test run with hard PDF line breaks (\n) + anti_lockin finding
        vault = _make_salary_vault()
        storage_mod.save_vault(vault)
        page_text = (
            "CHƯƠNG V. YÊU CẦU VỀ KỸ THUẬT\n"
            "Mục 3.2 Thiết bị chuyển mạch lõi:\n"
            "Thiết bị mạng lõi bắt buộc phải sử dụng đúng mã hiệu\n"
            "Model CoreSwitch-X9000 của hãng VendorZ và nộp kèm Giấy phép bán hàng (MAF)\n"
            "bản gốc cho toàn bộ phụ kiện dây nhảy phổ thông."
        )
        lockin_finding = AuditFinding(
            id="anti-lockin-0",
            code="LOCKIN-01",
            title="Chỉ định nhãn hiệu & mã hiệu Model CoreSwitch-X9000 không kèm 'hoặc tương đương'",
            severity="warning",
            category="anti_lockin",
            engine="llm-pro",
            engine_label="VNPT V Pro • Radar Cài cắm",
            page_number=48,
            page_section="Trang 48 — Chương V. Yêu cầu kỹ thuật",
            quote="bắt buộc phải sử dụng đúng mã hiệu Model CoreSwitch-X9000 của hãng VendorZ và nộp kèm Giấy phép bán hàng (MAF)",
            highlight_terms=["CoreSwitch-X9000", "Giấy phép bán hàng (MAF)", "VendorZ"],
            summary="Điều khoản chỉ định đích danh mã hiệu và yêu cầu MAF cho hàng hóa phổ thông.",
            business_impact="Vi phạm nguyên tắc bảo đảm cạnh tranh, thu hẹp cơ hội dự thầu hợp lệ.",
            lockin_type="Chỉ định nhãn hiệu / MAF hàng thông dụng",
            legal_basis="Khoản 2 Điều 44 Luật Đấu thầu số 60/2026/QH16",
            is_hitl_blocking=False,
            in_clarification=False,
            clarification_question="Đề nghị Bên mời thầu làm rõ lý do chỉ định mã hiệu CoreSwitch-X9000 không kèm cụm từ 'hoặc tương đương' và yêu cầu MAF cho phụ kiện phổ thông.",
            clarification_recommendation="Kiến nghị sửa đổi E-HSMT bổ sung 'hoặc tương đương' và bỏ yêu cầu MAF đối với phụ kiện thông dụng theo Luật Đấu thầu 60/2026/QH16.",
        )

        run = _make_base_run(
            run_id="case5_run",
            pages=[ParsedPage(page=48, text=page_text, char_count=len(page_text), is_scanned_warning=False)],
            findings=[lockin_finding],
        )
        storage_mod.save_run(run)

        r_get = self.client.get("/api/runs/case5_run")
        self.assertEqual(r_get.status_code, 200)
        data = r_get.json()
        f_lock = next((f for f in data["findings"] if f["id"] == "anti-lockin-0"), None)
        self.assertIsNotNone(f_lock)
        self.assertEqual(f_lock["category"], "anti_lockin")
        self.assertEqual(f_lock["page_number"], 48)
        self.assertIn("60/2026/QH16", f_lock["legal_basis"])

        # Verify whitespace-insensitive normalization matches quote across hard PDF \n
        norm_page = re.sub(r"\s+", " ", data["pages"][0]["text"]).lower()
        norm_quote = re.sub(r"\s+", " ", f_lock["quote"]).lower()
        self.assertIn(norm_quote, norm_page)

        # Toggle in_clarification via PATCH and verify persistence
        patched = [
            {**f, "in_clarification": True} if f["id"] == "anti-lockin-0" else f
            for f in data["findings"]
        ]
        r_patch = self.client.patch("/api/runs/case5_run", json={"findings": patched})
        self.assertEqual(r_patch.status_code, 200)
        f_after = next(f for f in r_patch.json()["findings"] if f["id"] == "anti-lockin-0")
        self.assertTrue(f_after["in_clarification"])


if __name__ == "__main__":
    t0 = time.perf_counter()
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(EnterpriseFiveCasesTest)
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    elapsed = time.perf_counter() - t0
    print(f"\nElapsed: {elapsed:.2f}s | Passed: {result.testsRun - len(result.failures) - len(result.errors)}/{result.testsRun}")
    raise SystemExit(0 if result.wasSuccessful() else 1)
