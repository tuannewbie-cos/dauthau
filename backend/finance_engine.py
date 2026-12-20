from __future__ import annotations

import math
import re
import time
import unicodedata
from datetime import date, timedelta
from typing import Dict, List, Optional, Tuple

from .models import (
    AnalysisRun,
    AutoOptimizeResult,
    AutoOptimizeRosterItem,
    CapabilityVault,
    FinanceAssumptions,
    FinanceSimulationResult,
    MonthlyCashflowPoint,
    PricingCurvePoint,
    StressScenarioResult,
    VaultEngineer,
)


def estimate_required_team_size(price_vnd: Optional[float]) -> int:
    """Realistic minimum bidding team size tiered by tender value (aligned with Criterion 4)."""
    if price_vnd is None:
        return 5
    if price_vnd < 5_000_000_000:
        return 3
    if price_vnd <= 20_000_000_000:
        return 5
    if price_vnd <= 50_000_000_000:
        return 8
    return 12


def _deduplicated_vault_monthly_salary(
    vault: CapabilityVault, assigned_ids: List[str]
) -> Tuple[float, int]:
    """Sum monthly salary deduplicated by employee name so 1 person with 3 certs isn't triple-counted."""
    pool = vault.engineers
    if assigned_ids:
        selected = [e for e in pool if e.id in assigned_ids]
        if selected:
            pool = selected

    by_person: Dict[str, float] = {}
    for eng in pool:
        sal = float(eng.salary_vnd or 0)
        if sal <= 0:
            continue
        key = (eng.full_name or eng.id).strip().lower()
        if sal > by_person.get(key, 0.0):
            by_person[key] = sal

    return sum(by_person.values()), len(by_person)


def _compute_monthly_cashflow(
    bid_price: float,
    duration_months: int,
    cost_boq: float,
    cost_personnel: float,
    cost_admin: float,
    cost_hidden_outflow: float,
    advance_pct: float,
    payment_lag_days: int,
    retention_pct: float,
    borrowing_rate_pct: float,
    staged_payments: bool,
) -> Tuple[List[MonthlyCashflowPoint], float, float, int]:
    """
    Deterministic S-Curve monthly cash-flow engine.
    Returns (monthly_series, total_financing_cost_vnd, peak_deficit_vnd, peak_deficit_month).
    """
    T = max(3, min(48, int(duration_months)))
    lag_months = max(0, int(round(payment_lag_days / 30.0)))
    horizon = T + lag_months + 1  # +1 month for final settlement visibility

    # 1. Build front-loaded S-Curve weights for direct BOQ/equipment outflows across months 1..T
    raw_weights: List[float] = []
    for m in range(1, T + 1):
        # Bell/S-curve derivative peaking around 35-45% of project duration
        x = (m - 0.5) / T
        w = math.exp(-((x - 0.38) ** 2) / 0.08) + 0.15
        raw_weights.append(w)
    w_sum = sum(raw_weights) or 1.0
    boq_weights = [w / w_sum for w in raw_weights]

    # Monthly outflows array indexed 0..horizon (month 0 = mobilization)
    outflows = [0.0] * (horizon + 1)
    inflows = [0.0] * (horizon + 1)

    # Month 0: Mobilization advance inflow (if any) & initial bid/performance bond admin (20% of admin)
    adv_ratio = max(0.0, min(50.0, advance_pct)) / 100.0
    ret_ratio = max(0.0, min(15.0, retention_pct)) / 100.0
    inflows[0] += bid_price * adv_ratio
    outflows[0] += cost_admin * 0.20

    monthly_labor = cost_personnel / T
    monthly_admin = (cost_admin * 0.80) / T
    monthly_hidden = cost_hidden_outflow / T

    for m in range(1, T + 1):
        outflows[m] += cost_boq * boq_weights[m - 1] + monthly_labor + monthly_admin + monthly_hidden

    # 2. Contractual cash inflows (after deducting advance recovery & warranty retention)
    collectible_after_adv = max(0.0, bid_price * (1.0 - adv_ratio - ret_ratio))
    retention_amount = bid_price * ret_ratio

    if staged_payments and T >= 6:
        # 3 realistic acceptance milestones: 40% (30% share), 75% (35% share), 100% (35% share)
        m1 = max(2, int(round(T * 0.40)))
        m2 = max(m1 + 1, int(round(T * 0.75)))
        m3 = T
        for m_idx, share in ((m1, 0.30), (m2, 0.35), (m3, 0.35)):
            pay_m = min(horizon, m_idx + lag_months)
            inflows[pay_m] += collectible_after_adv * share
    else:
        # Lump-sum payment only after final acceptance + payment lag (severe cash squeeze!)
        pay_m = min(horizon, T + lag_months)
        inflows[pay_m] += collectible_after_adv

    # Retention collected at final horizon month (or covered by bank guarantee)
    inflows[horizon] += retention_amount

    # 3. Accumulate NetCash, Deficit, and Working Capital Financing Cost
    monthly_rate = (max(0.0, borrowing_rate_pct) / 100.0) / 12.0
    series: List[MonthlyCashflowPoint] = []
    cum_out = 0.0
    cum_in = 0.0
    total_financing = 0.0
    peak_deficit = 0.0
    peak_month = 0

    for m in range(0, horizon + 1):
        cum_out += outflows[m]
        cum_in += inflows[m]
        net_cash = cum_in - cum_out
        deficit = max(0.0, -net_cash)
        if m >= 1:
            total_financing += deficit * monthly_rate
        if deficit > peak_deficit:
            peak_deficit = deficit
            peak_month = m
        series.append(
            MonthlyCashflowPoint(
                month=m,
                outflow=round(outflows[m]),
                inflow=round(inflows[m]),
                cum_outflow=round(cum_out),
                cum_inflow=round(cum_in),
                net_cash=round(net_cash),
                deficit=round(deficit),
            )
        )

    return series, round(total_financing), round(peak_deficit), peak_month


def _scenario_status(margin_pct: float) -> str:
    if margin_pct < 0:
        return "LỖ THẦU — WINNER'S CURSE"
    if margin_pct < 8.0:
        return "BIÊN MỎNG"
    return "AN TOÀN"


def _win_probability_friedman_gates(discount_pct: float, competition: str) -> float:
    """
    Transparent sensitivity reference curve based on Friedman/Gates logistic response.
    Parameterized strictly by user-selected competition intensity (low/medium/high).
    """
    # Inflection point (discount where P(win)=50%) and steepness k
    if competition == "low":
        d_mid, k = 3.0, 0.36
    elif competition == "high":
        d_mid, k = 9.5, 0.34
    else:
        d_mid, k = 6.0, 0.35
    prob = 1.0 / (1.0 + math.exp(-k * (discount_pct - d_mid)))
    return round(prob * 100.0, 1)


def build_default_assumptions(run: AnalysisRun, vault: CapabilityVault) -> FinanceAssumptions:
    """Construct transparent default assumptions from a real saved run + Capability Vault."""
    boq_sum = sum(float(r.total_vnd or 0) for r in run.boq_rows)
    est_price = float(run.metadata.estimated_price_vnd or 0)
    revenue_is_est = False
    if est_price > 0:
        revenue = est_price
    elif boq_sum > 0:
        revenue = boq_sum
    else:
        revenue = 10_000_000_000.0
        revenue_is_est = True

    duration = int(run.metadata.duration_months or 12)
    duration = max(3, min(48, duration))

    # Detect advance payment & penalty from rubric deductions / findings
    advance_pct = 15.0
    staged = True
    penalty_rate = 0.1
    penalty_cap = 8.0

    for d in run.rubric_deductions:
        lbl = d.label.lower()
        if "tạm ứng 0%" in lbl:
            advance_pct = 0.0
            staged = False
        elif "tạm ứng thấp" in lbl:
            m_adv = re.search(r"(\d+)\s*%", lbl)
            if m_adv:
                advance_pct = float(m_adv.group(1))
        if "phạt" in lbl:
            if "0,2%" in lbl or "0.2%" in lbl:
                penalty_rate = 0.2
            elif "0,5%" in lbl or "0.5%" in lbl:
                penalty_rate = 0.5
            if "12%" in lbl:
                penalty_cap = 12.0
            elif "15%" in lbl:
                penalty_cap = 15.0

    # Direct BOQ/equipment cost
    if boq_sum > 0:
        boq_cost = round(boq_sum * 0.78)  # realistic direct procurement cost vs BOQ list price
        boq_is_est = False
    else:
        boq_cost = round(revenue * 0.73)  # realistic 72%-76% direct cost benchmark when BOQ not uploaded
        boq_is_est = True

    hidden_cost = float(run.estimated_hidden_risk_vnd or 0)
    if hidden_cost == 0:
        # Check if any finding has quantified financial_risk_vnd
        hidden_cost = sum(float(f.financial_risk_vnd or 0) for f in run.findings)

    # Monthly fallback labor scaled cleanly to project size if Vault has no salaries yet
    fallback_monthly = round(max(45_000_000.0, min(350_000_000.0, (revenue * 0.14) / duration)))

    return FinanceAssumptions(
        revenue_vnd=round(revenue),
        revenue_is_estimated=revenue_is_est,
        duration_months=duration,
        discount_pct=0.0,
        advance_payment_pct=advance_pct,
        payment_lag_days=30,
        warranty_retention_pct=5.0,
        borrowing_rate_pct=10.0,
        target_margin_pct=8.0,
        overhead_bhxh_pct=21.5,
        admin_overhead_pct=4.0,
        boq_direct_cost_vnd=boq_cost,
        boq_cost_is_estimated=boq_is_est,
        hidden_gap_cost_vnd=round(hidden_cost),
        personnel_allocation_pct=65.0,
        assigned_engineer_ids=[],
        monthly_labor_fallback_vnd=fallback_monthly,
        competition_level="medium",
        penalty_rate_per_day_pct=penalty_rate,
        penalty_cap_pct=penalty_cap,
        staged_payments=staged,
        downside_inflation_pct=5.0,
        severe_inflation_pct=7.0,
        corporate_tax_rate_pct=20.0,
        unpriced_boq_reserve_pct=8.0,
    )


def simulate_finance(
    assumptions: FinanceAssumptions,
    vault: CapabilityVault,
) -> FinanceSimulationResult:
    """
    100% deterministic Python P&L, S-Curve cash flow, 3-scenario stress test,
    break-even floor & Friedman/Gates bid pricing simulator.
    """
    t0 = time.perf_counter()

    rev_package = max(1.0, float(assumptions.revenue_vnd))
    discount_pct = max(0.0, min(30.0, float(assumptions.discount_pct)))
    bid_price = round(rev_package * (1.0 - discount_pct / 100.0))
    duration = max(3, min(48, int(assumptions.duration_months)))

    # 1. Personnel cost from Vault salaries using realistic required team size (NOT all available staff!)
    vault_monthly_sal, pool_count = _deduplicated_vault_monthly_salary(
        vault, assumptions.assigned_engineer_ids
    )
    req_team = estimate_required_team_size(rev_package)
    alloc_ratio = max(10.0, min(100.0, float(assumptions.personnel_allocation_pct))) / 100.0
    bhxh_factor = 1.0 + max(0.0, float(assumptions.overhead_bhxh_pct)) / 100.0
    bhxh_label = f"{assumptions.overhead_bhxh_pct:.1f}".replace(".", ",")

    if vault_monthly_sal > 0 and pool_count > 0:
        if assumptions.team_size is not None and assumptions.team_size >= 1:
            assigned_staff_count = max(1, min(100, int(assumptions.team_size)))
        else:
            assigned_staff_count = min(req_team, pool_count)

        avg_monthly_sal = vault_monthly_sal / pool_count
        effective_monthly_sal = (
            vault_monthly_sal
            if assigned_staff_count == pool_count
            else avg_monthly_sal * assigned_staff_count
        )
        cost_personnel = round(effective_monthly_sal * duration * alloc_ratio * bhxh_factor)
        personnel_source = (
            f"từ quỹ {pool_count} NS sẵn sàng × {duration} tháng × "
            f"{assumptions.personnel_allocation_pct:.0f}% huy động × +{bhxh_label}% BHXH"
        )
    else:
        assigned_staff_count = (
            max(1, min(100, int(assumptions.team_size)))
            if (assumptions.team_size is not None and assumptions.team_size >= 1)
            else req_team
        )
        cost_personnel = round(
            float(assumptions.monthly_labor_fallback_vnd) * duration * bhxh_factor
        )
        personnel_source = (
            f"Ước tính định mức ({assigned_staff_count} nhân sự × {duration} tháng × +{bhxh_label}% BHXH — "
            "nhập lương trong Hồ sơ Năng lực để tính chính xác)"
        )

    cost_boq = round(max(0.0, float(assumptions.boq_direct_cost_vnd)))
    cost_hidden = round(max(0.0, float(assumptions.hidden_gap_cost_vnd)))
    cost_admin = round(bid_price * (max(0.0, float(assumptions.admin_overhead_pct)) / 100.0))
    cost_base = cost_personnel + cost_boq + cost_hidden + cost_admin

    cit_rate = max(0.0, min(50.0, float(assumptions.corporate_tax_rate_pct))) / 100.0

    def _after_tax(pre_tax_vnd: float) -> int:
        if pre_tax_vnd > 0:
            return round(pre_tax_vnd * (1.0 - cit_rate))
        return round(pre_tax_vnd)

    # 2. Monthly S-Curve Cash Flow & Financing Cost (at active bid_price)
    series, financing_cost, peak_deficit, peak_month = _compute_monthly_cashflow(
        bid_price=bid_price,
        duration_months=duration,
        cost_boq=cost_boq,
        cost_personnel=cost_personnel,
        cost_admin=cost_admin,
        cost_hidden_outflow=cost_hidden,
        advance_pct=assumptions.advance_payment_pct,
        payment_lag_days=assumptions.payment_lag_days,
        retention_pct=assumptions.warranty_retention_pct,
        borrowing_rate_pct=assumptions.borrowing_rate_pct,
        staged_payments=assumptions.staged_payments,
    )

    net_profit = _after_tax(bid_price - cost_base - financing_cost)
    net_margin_pct = round((net_profit / bid_price) * 100.0, 2) if bid_price > 0 else 0.0
    fin_pct_rev = round((financing_cost / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    # 3. Three Deterministic Stress Scenarios (at current bid_price, after 20% CIT on positive profit)
    # 3a. Base Case: On-schedule, 0% overrun, realistic after-tax margin (~8%-13%)
    _, base_fin, base_peak, _ = _compute_monthly_cashflow(
        bid_price=bid_price,
        duration_months=duration,
        cost_boq=cost_boq,
        cost_personnel=cost_personnel,
        cost_admin=cost_admin,
        cost_hidden_outflow=0.0,
        advance_pct=assumptions.advance_payment_pct,
        payment_lag_days=assumptions.payment_lag_days,
        retention_pct=assumptions.warranty_retention_pct,
        borrowing_rate_pct=assumptions.borrowing_rate_pct,
        staged_payments=assumptions.staged_payments,
    )
    base_direct = cost_personnel + cost_boq + cost_admin
    base_net = _after_tax(bid_price - base_direct - base_fin)
    base_margin = round((base_net / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    # 3b. Downside Case: +5% direct cost overrun, +45d payment delay, 15d delay penalty -> BIÊN MỎNG
    down_inf = max(0.0, float(assumptions.downside_inflation_pct)) / 100.0
    down_boq = round(cost_boq * (1.0 + down_inf))
    _, down_fin, down_peak, _ = _compute_monthly_cashflow(
        bid_price=bid_price,
        duration_months=duration,
        cost_boq=down_boq,
        cost_personnel=cost_personnel,
        cost_admin=cost_admin,
        cost_hidden_outflow=round(cost_hidden * 0.5),
        advance_pct=assumptions.advance_payment_pct,
        payment_lag_days=assumptions.payment_lag_days + 45,
        retention_pct=assumptions.warranty_retention_pct,
        borrowing_rate_pct=assumptions.borrowing_rate_pct,
        staged_payments=assumptions.staged_payments,
    )
    down_pen_pct = min(assumptions.penalty_cap_pct, 15.0 * assumptions.penalty_rate_per_day_pct)
    down_penalty = round(bid_price * (down_pen_pct / 100.0))
    down_direct = cost_personnel + down_boq + cost_admin
    down_hidden_hit = round(cost_hidden * 0.5)
    down_net = _after_tax(bid_price - down_direct - down_fin - down_penalty - down_hidden_hit)
    down_margin = round((down_net / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    # 3c. Severe / Winner's Curse Case:
    # When no BOQ uploaded yet (cost_hidden == 0 & boq_cost_is_estimated), apply transparent 8% unpriced reserve
    unpriced_res_pct = max(0.0, float(assumptions.unpriced_boq_reserve_pct))
    used_unpriced_reserve = bool(assumptions.boq_cost_is_estimated and cost_hidden == 0 and unpriced_res_pct > 0)
    sev_hidden_hit = (
        round(bid_price * (unpriced_res_pct / 100.0)) if used_unpriced_reserve else cost_hidden
    )
    sev_inf = max(0.0, float(assumptions.severe_inflation_pct)) / 100.0
    sev_boq = round(cost_boq * (1.0 + sev_inf))
    _, sev_fin, sev_peak, _ = _compute_monthly_cashflow(
        bid_price=bid_price,
        duration_months=duration,
        cost_boq=sev_boq,
        cost_personnel=cost_personnel,
        cost_admin=cost_admin,
        cost_hidden_outflow=sev_hidden_hit,
        advance_pct=assumptions.advance_payment_pct,
        payment_lag_days=assumptions.payment_lag_days + 60,
        retention_pct=assumptions.warranty_retention_pct,
        borrowing_rate_pct=assumptions.borrowing_rate_pct,
        staged_payments=assumptions.staged_payments,
    )
    sev_pen_pct = min(assumptions.penalty_cap_pct, 30.0 * assumptions.penalty_rate_per_day_pct)
    sev_penalty = round(bid_price * (sev_pen_pct / 100.0))
    sev_direct = cost_personnel + sev_boq + cost_admin
    sev_net = _after_tax(bid_price - sev_direct - sev_fin - sev_penalty - sev_hidden_hit)
    sev_margin = round((sev_net / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    sev_desc = (
        f"Dự phòng phạm vi ẩn chưa bóc BOQ: {unpriced_res_pct:.0f}%, trượt giá +{assumptions.severe_inflation_pct:.0f}%, trễ +60 ngày, phạt 30 ngày ({sev_pen_pct:.1f}%)."
        if used_unpriced_reserve
        else f"Gánh 100% chi phí ẩn, trượt giá +{assumptions.severe_inflation_pct:.0f}%, trễ +60 ngày, phạt 30 ngày ({sev_pen_pct:.1f}%)."
    )

    scenarios: List[StressScenarioResult] = [
        StressScenarioResult(
            id="base",
            name="Cơ sở (Base Case)",
            description=f"Đúng tiến độ, trễ thu {assumptions.payment_lag_days} ngày, sau thuế TNDN {assumptions.corporate_tax_rate_pct:.0f}%.",
            revenue_vnd=bid_price,
            direct_and_labor_cost_vnd=base_direct,
            financing_and_penalty_vnd=base_fin,
            hidden_gap_hit_vnd=0,
            net_profit_vnd=base_net,
            net_margin_pct=base_margin,
            peak_deficit_vnd=base_peak,
            status=_scenario_status(base_margin),  # type: ignore[arg-type]
        ),
        StressScenarioResult(
            id="downside",
            name="Bất lợi (Downside)",
            description=f"Đội chi phí +{assumptions.downside_inflation_pct:.0f}%, trễ thu +45 ngày, phạt 15 ngày ({down_pen_pct:.1f}%).",
            revenue_vnd=bid_price,
            direct_and_labor_cost_vnd=down_direct,
            financing_and_penalty_vnd=down_fin + down_penalty,
            hidden_gap_hit_vnd=down_hidden_hit,
            net_profit_vnd=down_net,
            net_margin_pct=down_margin,
            peak_deficit_vnd=down_peak,
            status=_scenario_status(down_margin),  # type: ignore[arg-type]
        ),
        StressScenarioResult(
            id="severe",
            name="Sập bẫy (Winner's Curse)",
            description=sev_desc,
            revenue_vnd=bid_price,
            direct_and_labor_cost_vnd=sev_direct,
            financing_and_penalty_vnd=sev_fin + sev_penalty,
            hidden_gap_hit_vnd=sev_hidden_hit,
            net_profit_vnd=sev_net,
            net_margin_pct=sev_margin,
            peak_deficit_vnd=sev_peak,
            status=_scenario_status(sev_margin),  # type: ignore[arg-type]
        ),
    ]

    # 4. Exact Invariant Break-Even Floor & Target Margin Cap via deterministic binary search
    admin_ratio = max(0.0, float(assumptions.admin_overhead_pct)) / 100.0
    fixed_costs_with_hidden = cost_personnel + cost_boq + cost_hidden
    target_m = max(0.0, min(40.0, float(assumptions.target_margin_pct))) / 100.0

    def _profit_and_margin_at_price(b_p: float) -> Tuple[float, float, float]:
        adm_p = round(b_p * admin_ratio)
        _, fin_p, _, _ = _compute_monthly_cashflow(
            bid_price=b_p,
            duration_months=duration,
            cost_boq=cost_boq,
            cost_personnel=cost_personnel,
            cost_admin=adm_p,
            cost_hidden_outflow=cost_hidden,
            advance_pct=assumptions.advance_payment_pct,
            payment_lag_days=assumptions.payment_lag_days,
            retention_pct=assumptions.warranty_retention_pct,
            borrowing_rate_pct=assumptions.borrowing_rate_pct,
            staged_payments=assumptions.staged_payments,
        )
        prof_p = _after_tax(b_p - fixed_costs_with_hidden - adm_p - fin_p)
        marg_p = (prof_p / b_p) if b_p > 0 else -1.0
        return float(prof_p), marg_p, fin_p

    def _margin_and_profit_at_discount(d_pct: float) -> Tuple[float, float, float]:
        b_p = round(rev_package * (1.0 - d_pct / 100.0))
        return _profit_and_margin_at_price(float(b_p))

    def _solve_max_discount(min_margin_ratio: float) -> float:
        _, m0, _ = _margin_and_profit_at_discount(0.0)
        if m0 < min_margin_ratio:
            return 0.0
        lo, hi = 0.0, 60.0
        for _ in range(18):
            mid = (lo + hi) / 2.0
            _, mm, _ = _margin_and_profit_at_discount(mid)
            if mm >= min_margin_ratio:
                lo = mid
            else:
                hi = mid
        return round(lo, 1)

    p0_at_pkg, m0_at_pkg, _ = _profit_and_margin_at_price(rev_package)
    if p0_at_pkg >= 0:
        max_be_disc = _solve_max_discount(0.0)
        breakeven_floor = round(rev_package * (1.0 - max_be_disc / 100.0))
    else:
        # Total cost exceeds package price even at 0% discount: solve true unclamped break-even price (> rev_package)
        max_be_disc = 0.0
        lo_price = rev_package
        hi_price = max(
            rev_package * 1.5,
            (fixed_costs_with_hidden / max(0.1, 1.0 - admin_ratio)) * 1.35,
        )
        for _ in range(8):
            if _profit_and_margin_at_price(hi_price)[0] >= 0:
                break
            hi_price *= 1.5
        for _ in range(24):
            mid_price = (lo_price + hi_price) / 2.0
            if _profit_and_margin_at_price(mid_price)[0] >= 0:
                hi_price = mid_price
            else:
                lo_price = mid_price
        breakeven_floor = round(hi_price)
    max_target_disc = _solve_max_discount(target_m)

    # 5. Friedman / Gates Sensitivity Curve (0%..20% in 1% steps)
    pricing_curve: List[PricingCurvePoint] = []
    for d in range(0, 21):
        b_d = round(rev_package * (1.0 - d / 100.0))
        profit_d, marg_ratio_d, _ = _margin_and_profit_at_discount(float(d))
        profit_d = round(profit_d)
        margin_d = round(marg_ratio_d * 100.0, 2)
        p_win = _win_probability_friedman_gates(float(d), assumptions.competition_level)
        exp_profit = round((p_win / 100.0) * profit_d)
        pricing_curve.append(
            PricingCurvePoint(
                discount_pct=float(d),
                bid_price_vnd=b_d,
                net_profit_vnd=profit_d,
                net_margin_pct=margin_d,
                win_probability_pct=p_win,
                expected_profit_vnd=exp_profit,
            )
        )

    duration_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return FinanceSimulationResult(
        assumptions=assumptions,
        bid_price_vnd=bid_price,
        cost_personnel_vnd=cost_personnel,
        personnel_cost_source=personnel_source,
        assigned_staff_count=assigned_staff_count,
        available_pool_count=pool_count,
        cost_boq_vnd=cost_boq,
        cost_hidden_vnd=cost_hidden,
        cost_admin_vnd=cost_admin,
        cost_base_vnd=cost_base,
        financing_cost_vnd=financing_cost,
        financing_pct_of_revenue=fin_pct_rev,
        net_profit_vnd=net_profit,
        net_margin_pct=net_margin_pct,
        peak_cash_deficit_vnd=peak_deficit,
        peak_deficit_month=peak_month,
        breakeven_floor_vnd=breakeven_floor,
        max_breakeven_discount_pct=max_be_disc,
        max_target_margin_discount_pct=max_target_disc,
        is_below_breakeven=(bid_price < breakeven_floor or net_profit < 0),
        monthly_series=series,
        scenarios=scenarios,
        pricing_curve=pricing_curve,
        duration_ms=duration_ms,
    )


def _norm_text_simple(raw: str) -> str:
    s = unicodedata.normalize("NFD", (raw or "").lower())
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn").replace("đ", "d")
    return re.sub(r"\s+", " ", s).strip()


def _parse_iso_date_safe(raw: Optional[str]) -> Optional[date]:
    if not raw:
        return None
    m = re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", str(raw))
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def _fmt_vnd_short(val: float) -> str:
    av = abs(float(val or 0))
    if av >= 1_000_000_000:
        return f"{av / 1_000_000_000:.2f}".replace(".", ",") + " tỷ VNĐ"
    if av >= 1_000_000:
        return f"{av / 1_000_000:.0f} triệu VNĐ"
    return f"{round(av):,}".replace(",", ".") + " VNĐ"


def select_optimal_roster(
    vault: CapabilityVault,
    required_team_size: int,
    tender_title: str = "",
    tender_sector: str = "",
    closing_date: Optional[str] = None,
    today_override: Optional[date] = None,
) -> List[AutoOptimizeRosterItem]:
    """
    Strictly select exact required_team_size staff from ready & valid Vault personnel
    (excluding anyone busy past closing_date or with an expired certificate),
    prioritizing role relevance to the tender and cost-efficiency.
    """
    today_dt = today_override or date.today()
    ref_close = _parse_iso_date_safe(closing_date) or (today_dt + timedelta(days=14))

    # Deduplicate by employee name and filter strictly to ready & valid staff
    dedup: Dict[str, VaultEngineer] = {}
    ineligible_names: set[str] = set()
    for eng in vault.engineers:
        key = (eng.full_name or eng.id).strip().lower()
        exp_dt = _parse_iso_date_safe(eng.expiry_date)
        expired = bool(exp_dt and exp_dt < ref_close)
        if not expired:
            for c in eng.certificates or []:
                c_exp = _parse_iso_date_safe(c.expiry_date)
                if c_exp and c_exp < ref_close:
                    expired = True
                    break
        busy_dt = _parse_iso_date_safe(eng.busy_until)
        busy = bool(busy_dt and busy_dt >= ref_close) or (
            bool((eng.current_project or "").strip()) and busy_dt is None
        )
        if expired or busy:
            ineligible_names.add(key)
            continue
        prev = dedup.get(key)
        if prev is None or (eng.salary_vnd or 0) > (prev.salary_vnd or 0):
            dedup[key] = eng

    ready_pool = [eng for k, eng in dedup.items() if k not in ineligible_names]
    if not ready_pool:
        return []

    target_k = max(1, min(int(required_team_size), len(ready_pool)))
    tender_norm = _norm_text_simple(f"{tender_title} {tender_sector}")

    # Domain keyword buckets for role-fit scoring
    domain_role_hints = (
        ("an toan", ("an toan", "bao mat", "security", "soc", "pentest", "cissp")),
        ("bao mat", ("an toan", "bao mat", "security", "soc")),
        ("phan mem", ("phan mem", "lap trinh", "software", "backend", "frontend", "fullstack", "kien truc", "ba", "kiem thu")),
        ("co so du lieu", ("du lieu", "data", "database", "dba", "phan mem")),
        ("du lieu", ("du lieu", "data", "database", "phan tich", "bi")),
        ("chuyen doi so", ("chuyen doi so", "giai phap", "phan mem", "du an", "kien truc")),
        ("cloud", ("cloud", "ha tang", "devops", "he thong", "system")),
        ("ha tang", ("ha tang", "mang", "network", "he thong", "system", "cloud")),
        ("mang", ("mang", "network", "ha tang", "he thong")),
        ("y te", ("y te", "his", "emr", "phan mem", "giai phap")),
        ("cong nghe so", ("chuyen doi so", "phan mem", "giai phap", "du an", "he thong")),
    )
    active_role_hints: set[str] = set()
    for trigger, hints in domain_role_hints:
        if trigger in tender_norm:
            active_role_hints.update(hints)

    pm_tokens = ("giam doc du an", "quan tri du an", "chu tri", "truong nhom", "pm", "lead")

    salaries = [float(e.salary_vnd or 0) for e in ready_pool if (e.salary_vnd or 0) > 0]
    median_sal = sorted(salaries)[len(salaries) // 2] if salaries else 40_000_000.0
    max_sal = max(salaries) if salaries else 60_000_000.0

    scored_candidates: List[Tuple[float, bool, VaultEngineer, str]] = []
    for eng in ready_pool:
        role_norm = _norm_text_simple(f"{eng.role} {eng.certificate_name}")
        is_pm = any(tok in role_norm for tok in pm_tokens)
        role_hits = sum(1 for h in active_role_hints if h in role_norm)
        sal = float(eng.salary_vnd or median_sal)
        # Cost-efficiency bonus: favors cost-effective staff without picking 0-salary blanks blindly
        cost_eff = max(0.0, 1.0 - (sal / max(max_sal * 1.15, 1.0)))
        has_cert = 1.0 if (eng.certificate_name or "").strip() else 0.0
        exp_bonus = min(1.0, float(eng.experience_years or 0) / 10.0) * 0.4

        total_fit = (role_hits * 3.0) + (cost_eff * 2.2) + has_cert + exp_bonus
        if role_hits > 0:
            reason = "Khớp chuyên môn gói thầu & tối ưu chi phí"
        elif is_pm:
            reason = "Chủ trì / Quản trị dự án & sẵn sàng"
        else:
            reason = "Sẵn sàng, còn hạn CC & tối ưu quỹ lương"
        scored_candidates.append((total_fit, is_pm, eng, reason))

    # Pick 1 cost-efficient PM/Lead first if available so the roster is realistic for E-HSDT
    selected_entries: List[Tuple[VaultEngineer, str]] = []
    used_ids: set[str] = set()

    pm_candidates = [c for c in scored_candidates if c[1]]
    if pm_candidates:
        pm_candidates.sort(key=lambda x: (-x[0], float(x[2].salary_vnd or median_sal)))
        best_pm = pm_candidates[0]
        selected_entries.append((best_pm[2], "Chủ trì / Quản trị dự án (sẵn sàng & còn hạn CC)"))
        used_ids.add(best_pm[2].id)

    remaining = [c for c in scored_candidates if c[2].id not in used_ids]
    remaining.sort(key=lambda x: (-x[0], float(x[2].salary_vnd or median_sal)))
    for _, _, eng, reason in remaining:
        if len(selected_entries) >= target_k:
            break
        selected_entries.append((eng, reason))
        used_ids.add(eng.id)

    return [
        AutoOptimizeRosterItem(
            id=eng.id,
            full_name=eng.full_name,
            role=eng.role,
            salary_vnd=float(eng.salary_vnd or 0),
            certificate_name=eng.certificate_name,
            expiry_date=eng.expiry_date,
            fit_reason=reason,
        )
        for eng, reason in selected_entries
    ]


def auto_optimize_bid(
    assumptions: FinanceAssumptions,
    vault: CapabilityVault,
    tender_title: str = "",
    tender_sector: str = "",
    closing_date: Optional[str] = None,
    today_override: Optional[date] = None,
) -> AutoOptimizeResult:
    """
    Pure-Python (0 LLM tokens) 1-click Bid Auto-Optimizer:
    1. Selects optimal ready & valid staff roster sized to the tender (excluding busy/expired).
    2. Sweeps discount d in [0.0%, 20.0%] step 0.2% to maximize Expected Profit E[Pi(b)]
       under Friedman/Gates while satisfying net_margin_pct >= target_margin_pct AND downside > 0.
    3. Quantifies exact VNĐ financing & peak-deficit savings from negotiating higher advance payment.
    """
    t0 = time.perf_counter()
    rev_package = max(1.0, float(assumptions.revenue_vnd))
    req_team = estimate_required_team_size(rev_package)

    # 1. Select optimal roster from ready & valid Vault staff
    roster = select_optimal_roster(
        vault=vault,
        required_team_size=req_team,
        tender_title=tender_title,
        tender_sector=tender_sector,
        closing_date=closing_date,
        today_override=today_override,
    )
    opt_team_size = len(roster) if roster else req_team
    opt_ids = [r.id for r in roster] if roster else list(assumptions.assigned_engineer_ids)

    base_opt_assumptions = assumptions.model_copy(
        update={
            "team_size": opt_team_size,
            "assigned_engineer_ids": opt_ids,
        }
    )

    # 2. Sweep discount d from 0.0% to 20.0% (step 0.2% -> 101 candidates)
    target_m = max(0.0, float(assumptions.target_margin_pct))
    best_feasible: Optional[Tuple[float, float, float, FinanceSimulationResult, float]] = None
    best_fallback: Optional[Tuple[float, float, float, FinanceSimulationResult, float]] = None

    for step_idx in range(0, 101):
        d_pct = round(step_idx * 0.2, 1)
        cand_assumptions = base_opt_assumptions.model_copy(update={"discount_pct": d_pct})
        sim_d = simulate_finance(cand_assumptions, vault)
        p_win = _win_probability_friedman_gates(d_pct, cand_assumptions.competition_level)
        exp_profit = round((p_win / 100.0) * sim_d.net_profit_vnd)
        downside_sc = next((s for s in sim_d.scenarios if s.id == "downside"), None)
        down_profit = float(downside_sc.net_profit_vnd) if downside_sc else float(sim_d.net_profit_vnd)

        if sim_d.net_margin_pct >= target_m and down_profit > 0:
            if best_feasible is None or exp_profit > best_feasible[0]:
                best_feasible = (float(exp_profit), d_pct, p_win, sim_d, down_profit)

        # Fallback prefers highest profit (lowest discount) if constraints cannot be satisfied
        if best_fallback is None or sim_d.net_profit_vnd > best_fallback[3].net_profit_vnd:
            best_fallback = (float(exp_profit), d_pct, p_win, sim_d, down_profit)

    if best_feasible is not None:
        exp_profit, opt_d, win_prob, opt_sim, down_profit = best_feasible
        constraints_ok = True
        constraint_note = (
            f"Thỏa mãn đồng thời biên ròng ≥ {target_m:.0f}% (đạt {opt_sim.net_margin_pct:.1f}%) "
            f"và Kịch bản Bất lợi vẫn dương lãi (+{_fmt_vnd_short(down_profit)})."
        )
    else:
        assert best_fallback is not None
        exp_profit, opt_d, win_prob, opt_sim, down_profit = best_fallback
        constraints_ok = False
        constraint_note = (
            f"Không có mức giảm giá nào giữ đồng thời biên ≥ {target_m:.0f}% và Bất lợi dương lãi; "
            f"giữ phương án an toàn nhất tại giảm {opt_d:.1f}% (biên {opt_sim.net_margin_pct:.1f}%)."
        )

    # 3. Quantify negotiation savings from improving advance_payment_pct
    cur_adv = float(assumptions.advance_payment_pct)
    if cur_adv < 20.0:
        sug_adv = 20.0
    elif cur_adv < 30.0:
        sug_adv = min(30.0, cur_adv + 10.0)
    else:
        sug_adv = cur_adv

    if sug_adv > cur_adv:
        adv_assumptions = opt_sim.assumptions.model_copy(update={"advance_payment_pct": sug_adv})
        sim_adv = simulate_finance(adv_assumptions, vault)
        sav_fin = max(0.0, float(opt_sim.financing_cost_vnd - sim_adv.financing_cost_vnd))
        sav_peak = max(0.0, float(opt_sim.peak_cash_deficit_vnd - sim_adv.peak_cash_deficit_vnd))
        negotiation_advice = (
            f"Đề xuất làm rõ / đàm phán nâng tạm ứng hợp đồng từ {cur_adv:.0f}% lên {sug_adv:.0f}%: "
            f"tiết kiệm {_fmt_vnd_short(sav_fin)} chi phí lãi vốn (C_vốn) và giảm đỉnh âm dòng tiền {_fmt_vnd_short(sav_peak)}."
        )
    else:
        sav_fin = 0.0
        sav_peak = 0.0
        negotiation_advice = (
            f"Tỷ lệ tạm ứng hiện tại ({cur_adv:.0f}%) đã ở mức thuận lợi; ưu tiên rút ngắn độ trễ thanh toán nghiệm thu dưới {assumptions.payment_lag_days} ngày để giảm thêm chi phí vốn."
        )

    roster_monthly = sum(r.salary_vnd for r in roster)
    roster_preview = ", ".join(f"{r.full_name} ({r.role or 'Chuyên gia'})" for r in roster[:3])
    if len(roster) > 3:
        roster_preview += f" và {len(roster) - 3} nhân sự khác"

    bullets = [
        (
            f"Giá bỏ thầu tối ưu: {_fmt_vnd_short(opt_sim.bid_price_vnd)} (giảm {opt_d:.1f}%) — "
            f"Lợi nhuận kỳ vọng E[Π] = {_fmt_vnd_short(exp_profit)} (xác suất thắng {win_prob:.1f}%, "
            f"biên ròng {opt_sim.net_margin_pct:.1f}%, kịch bản Bất lợi {'+' if down_profit >= 0 else '-'}{_fmt_vnd_short(abs(down_profit))})."
        ),
        (
            f"Đội hình tối ưu {opt_team_size} nhân sự sẵn sàng & còn hạn CC: "
            f"{roster_preview or 'Theo định mức'} — tổng chi phí nhân sự dự án {_fmt_vnd_short(opt_sim.cost_personnel_vnd)}."
        ),
        negotiation_advice,
    ]

    return AutoOptimizeResult(
        optimal_discount_pct=opt_d,
        optimal_bid_price_vnd=opt_sim.bid_price_vnd,
        expected_profit_vnd=round(exp_profit),
        win_probability_pct=win_prob,
        net_profit_vnd=opt_sim.net_profit_vnd,
        net_margin_pct=opt_sim.net_margin_pct,
        downside_net_profit_vnd=round(down_profit),
        constraints_satisfied=constraints_ok,
        constraint_note=constraint_note,
        team_size=opt_team_size,
        selected_roster=roster,
        roster_monthly_salary_vnd=round(roster_monthly),
        roster_total_labor_cost_vnd=opt_sim.cost_personnel_vnd,
        current_advance_pct=cur_adv,
        suggested_advance_pct=sug_adv,
        savings_financing_vnd=round(sav_fin),
        savings_peak_deficit_vnd=round(sav_peak),
        negotiation_advice=negotiation_advice,
        bullets=bullets,
        simulation=opt_sim,
        duration_ms=round((time.perf_counter() - t0) * 1000.0, 2),
    )
