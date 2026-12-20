from __future__ import annotations

import math
import re
import time
from typing import Dict, List, Optional, Tuple

from .models import (
    AnalysisRun,
    CapabilityVault,
    FinanceAssumptions,
    FinanceSimulationResult,
    MonthlyCashflowPoint,
    PricingCurvePoint,
    StressScenarioResult,
)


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
        boq_cost = round(revenue * 0.55)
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
        downside_inflation_pct=4.0,
        severe_inflation_pct=6.0,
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

    # 1. Personnel cost directly from Vault salaries (with BHXH overhead)
    vault_monthly_sal, staff_count = _deduplicated_vault_monthly_salary(
        vault, assumptions.assigned_engineer_ids
    )
    alloc_ratio = max(10.0, min(100.0, float(assumptions.personnel_allocation_pct))) / 100.0
    bhxh_factor = 1.0 + max(0.0, float(assumptions.overhead_bhxh_pct)) / 100.0

    if vault_monthly_sal > 0:
        cost_personnel = round(vault_monthly_sal * duration * alloc_ratio * bhxh_factor)
        personnel_source = (
            f"Từ bảng lương Hồ sơ Năng lực ({staff_count} nhân sự × {duration} tháng × "
            f"{assumptions.personnel_allocation_pct:.0f}% huy động × +{assumptions.overhead_bhxh_pct:.1f}% BHXH)"
        )
    else:
        cost_personnel = round(
            float(assumptions.monthly_labor_fallback_vnd) * duration * bhxh_factor
        )
        personnel_source = (
            f"Ước tính định mức ({duration} tháng × +{assumptions.overhead_bhxh_pct:.1f}% BHXH — "
            "nhập lương trong Hồ sơ Năng lực để tính chính xác)"
        )

    cost_boq = round(max(0.0, float(assumptions.boq_direct_cost_vnd)))
    cost_hidden = round(max(0.0, float(assumptions.hidden_gap_cost_vnd)))
    cost_admin = round(bid_price * (max(0.0, float(assumptions.admin_overhead_pct)) / 100.0))
    cost_base = cost_personnel + cost_boq + cost_hidden + cost_admin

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

    net_profit = round(bid_price - cost_base - financing_cost)
    net_margin_pct = round((net_profit / bid_price) * 100.0, 2) if bid_price > 0 else 0.0
    fin_pct_rev = round((financing_cost / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    # 3. Three Deterministic Stress Scenarios (at current bid_price)
    # 3a. Base Case: On-schedule, 0% inflation, hidden scope clarified/mitigated before bidding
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
    base_net = round(bid_price - base_direct - base_fin)
    base_margin = round((base_net / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    # 3b. Downside Case: +4% BOQ/FX inflation, +45d payment delay, 15d delay penalty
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
    down_net = round(bid_price - down_direct - down_fin - down_penalty - down_hidden_hit)
    down_margin = round((down_net / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    # 3c. Severe / Winner's Curse Case: 100% hidden gap out-of-pocket, +6% inflation, +60d lag, 30d penalty
    sev_inf = max(0.0, float(assumptions.severe_inflation_pct)) / 100.0
    sev_boq = round(cost_boq * (1.0 + sev_inf))
    _, sev_fin, sev_peak, _ = _compute_monthly_cashflow(
        bid_price=bid_price,
        duration_months=duration,
        cost_boq=sev_boq,
        cost_personnel=cost_personnel,
        cost_admin=cost_admin,
        cost_hidden_outflow=cost_hidden,
        advance_pct=assumptions.advance_payment_pct,
        payment_lag_days=assumptions.payment_lag_days + 60,
        retention_pct=assumptions.warranty_retention_pct,
        borrowing_rate_pct=assumptions.borrowing_rate_pct,
        staged_payments=assumptions.staged_payments,
    )
    sev_pen_pct = min(assumptions.penalty_cap_pct, 30.0 * assumptions.penalty_rate_per_day_pct)
    sev_penalty = round(bid_price * (sev_pen_pct / 100.0))
    sev_direct = cost_personnel + sev_boq + cost_admin
    sev_net = round(bid_price - sev_direct - sev_fin - sev_penalty - cost_hidden)
    sev_margin = round((sev_net / bid_price) * 100.0, 2) if bid_price > 0 else 0.0

    scenarios: List[StressScenarioResult] = [
        StressScenarioResult(
            id="base",
            name="Cơ sở (Base Case)",
            description=f"Đúng tiến độ, trễ thu {assumptions.payment_lag_days} ngày, chi phí ẩn đã làm rõ.",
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
            description=f"Trượt giá +{assumptions.downside_inflation_pct:.0f}%, trễ thu +45 ngày, phạt 15 ngày ({down_pen_pct:.1f}%).",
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
            description=f"Gánh 100% chi phí ẩn, trượt giá +{assumptions.severe_inflation_pct:.0f}%, trễ +60 ngày, phạt 30 ngày ({sev_pen_pct:.1f}%).",
            revenue_vnd=bid_price,
            direct_and_labor_cost_vnd=sev_direct,
            financing_and_penalty_vnd=sev_fin + sev_penalty,
            hidden_gap_hit_vnd=cost_hidden,
            net_profit_vnd=sev_net,
            net_margin_pct=sev_margin,
            peak_deficit_vnd=sev_peak,
            status=_scenario_status(sev_margin),  # type: ignore[arg-type]
        ),
    ]

    # 4. Exact Invariant Break-Even Floor & Target Margin Cap via deterministic binary search
    #    (accounts for financing cost sensitivity to bid price / advance payment)
    admin_ratio = max(0.0, float(assumptions.admin_overhead_pct)) / 100.0
    fixed_costs_with_hidden = cost_personnel + cost_boq + cost_hidden
    target_m = max(0.0, min(40.0, float(assumptions.target_margin_pct))) / 100.0

    def _margin_and_profit_at_discount(d_pct: float) -> Tuple[float, float, float]:
        b_p = round(rev_package * (1.0 - d_pct / 100.0))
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
        prof_p = b_p - fixed_costs_with_hidden - adm_p - fin_p
        marg_p = (prof_p / b_p) if b_p > 0 else -1.0
        return prof_p, marg_p, fin_p

    def _solve_max_discount(min_margin_ratio: float) -> float:
        p0, m0, _ = _margin_and_profit_at_discount(0.0)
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

    max_be_disc = _solve_max_discount(0.0)
    breakeven_floor = round(rev_package * (1.0 - max_be_disc / 100.0))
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
