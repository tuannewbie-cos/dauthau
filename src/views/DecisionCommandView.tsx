import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  AlertTriangle,
  AlertOctagon,
  CheckCircle2,
  Lock,
  Unlock,
  SlidersHorizontal,
  Plus,
  Building2,
  Copy,
  Check,
  ChevronDown,
  ChevronUp,
  Info,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { DecisionMatrixSVG } from '../components/DecisionMatrixSVG';
import { SCurveCashflowSVG } from '../components/SCurveCashflowSVG';
import { PricingCurveSVG } from '../components/PricingCurveSVG';
import { VndCurrencyInput } from '../components/VndCurrencyInput';
import { VnegpUploadBar } from '../components/VnegpUploadBar';
import { formatVndCompact, formatVndReadable } from '../utils/exporters';
import { renderEmphasizedNumbers } from '../utils/numberHighlight';
import { FinanceAssumptions } from '../types/bid';

export const DecisionCommandView: React.FC = () => {
  const {
    activeRun,
    runSummaries,
    vault,
    backendError,
    hitlResolvedCount,
    hitlTotalBlocking,
    isExportUnlocked,
    setActiveView,
    setAnalyzeModalOpen,
    jumpToFinding,
    simulateActiveRunFinance,
  } = useBidGuard();

  const [showStartGuide, setShowStartGuide] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);

  // Local interactive finance simulator draft synced with activeRun.finance_simulation
  const [simDraft, setSimDraft] = useState<FinanceAssumptions | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [showAdvancedInputs, setShowAdvancedInputs] = useState(false);
  const debounceRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeRun?.finance_simulation?.assumptions) {
      setSimDraft(activeRun.finance_simulation.assumptions);
    } else {
      setSimDraft(null);
    }
  }, [activeRun?.run_id, activeRun?.finance_simulation?.assumptions]);

  const scheduleSimulation = (nextAssumptions: FinanceAssumptions) => {
    setSimDraft(nextAssumptions);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(async () => {
      setIsSimulating(true);
      try {
        await simulateActiveRunFinance(nextAssumptions);
      } finally {
        setIsSimulating(false);
      }
    }, 140);
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText('npm run dev:all');
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // ignore
    }
  };

  // =========================================================================
  // DIGNIFIED EMPTY WELCOME WORKSPACE (When 0 real runs exist yet)
  // No developer API box in middle of workspace, no giant cluttered form
  // =========================================================================
  if (!activeRun) {
    const hasVaultReady =
      Boolean(vault.company_name) ||
      vault.engineers.length > 0 ||
      vault.financials.length > 0 ||
      vault.similar_contracts.length > 0;

    return (
      <div className="max-w-[880px] mx-auto pt-8 pb-12 px-8 space-y-6">
        {backendError && (
          <div className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-5 py-4">
            <div className="flex items-center justify-between gap-4 flex-wrap">
              <button
                type="button"
                onClick={() => setShowStartGuide((v) => !v)}
                className="flex items-center gap-2.5 text-left text-[14.5px] font-medium text-[#92400E]"
              >
                <Info className="w-5 h-5 text-[#B45309] shrink-0" />
                <span>
                  Dịch vụ xử lý nền chưa khởi động — Bấm để xem hướng dẫn bật nhanh (1 lệnh)
                </span>
                {showStartGuide ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>

              <button
                type="button"
                onClick={handleCopyCommand}
                className="h-9 px-3.5 rounded-md bg-[#FFFFFF] hover:bg-[#FEF3C7] border border-[#FDE68A] text-[13.5px] font-semibold text-[#92400E] inline-flex items-center gap-2 shrink-0"
              >
                {copiedCmd ? (
                  <>
                    <Check className="w-4 h-4 text-[#0F766E]" />
                    <span>Đã sao chép lệnh</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span className="font-mono">npm run dev:all</span>
                  </>
                )}
              </button>
            </div>
            {showStartGuide && (
              <p className="mt-3 pt-3 border-t border-[#FDE68A] text-[14px] text-[#78350F] leading-relaxed">
                Chạy một lệnh duy nhất{' '}
                <code className="font-mono font-semibold bg-[#FFFFFF] px-2 py-0.5 rounded border border-[#FDE68A]">
                  npm run dev:all
                </code>{' '}
                tại thư mục gốc dự án để bật đồng thời máy chủ phân tích và giao diện web.
              </p>
            )}
          </div>
        )}

        <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-8 space-y-6">
          <div className="space-y-2.5">
            <div className="text-[13px] font-semibold uppercase tracking-wider text-[#64748B]">
              Không gian Thẩm định Doanh nghiệp
            </div>
            <h1 className="text-[26px] font-semibold tracking-[-0.02em] text-[#0F172A] leading-tight">
              Thẩm định Hồ sơ Mời thầu &amp; Dự báo Hiệu quả Tài chính
            </h1>
            <p className="text-[15px] text-[#475569] leading-relaxed max-w-[720px]">
              Đối chiếu tự động năng lực tài chính, nhân sự chủ chốt, dự báo dòng tiền S-Curve,
              kiểm thử sức chịu đựng 3 kịch bản và phát hiện điều khoản cài cắm trước khi quyết định
              tham dự thầu.
            </p>
          </div>

          <div className="flex items-center gap-3.5 flex-wrap pt-1">
            <button
              type="button"
              disabled={Boolean(backendError)}
              onClick={() => setAnalyzeModalOpen(true)}
              className="h-11 px-6 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[15px] font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Thẩm định gói thầu mới</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('vault')}
              className="h-11 px-5 rounded-md bg-[#FFFFFF] hover:bg-[#F8FAFC] border border-[#CBD5E1] text-[#0F172A] text-[15px] font-semibold inline-flex items-center gap-2 transition-colors"
            >
              <Building2 className="w-4 h-4 text-[#475569]" />
              <span>Thiết lập Hồ sơ Năng lực (hoặc Nhập Excel)</span>
            </button>
          </div>

          <div className="pt-5 border-t border-[#E2E8F0] grid grid-cols-1 sm:grid-cols-3 gap-5 text-[14px]">
            <div>
              <div className="font-semibold text-[#0F172A]">1. Dự báo P&amp;L &amp; Dòng tiền</div>
              <p className="text-[#64748B] mt-1 leading-relaxed">
                Tính toán S-Curve, đỉnh âm dòng tiền, chi phí lãi vốn và sàn giá hòa vốn bằng công
                thức định lượng.
              </p>
            </div>
            <div>
              <div className="font-semibold text-[#0F172A]">2. Chống Overtrading &amp; Trùng lịch</div>
              <p className="text-[#64748B] mt-1 leading-relaxed">
                Kiểm tra năng lực tài chính ròng sau khi trừ hợp đồng đang làm và phát hiện nhân sự
                chủ chốt bận lịch.
              </p>
            </div>
            <div>
              <div className="font-semibold text-[#0F172A]">3. Soi Cài cắm &amp; Làm rõ E-HSMT</div>
              <p className="text-[#64748B] mt-1 leading-relaxed">
                {hasVaultReady
                  ? `Hồ sơ công ty đã sẵn sàng (${vault.company_name || 'đã khai báo'}).`
                  : 'Phát hiện điều khoản hạn chế cạnh tranh theo Luật Đấu thầu và xuất công văn kiến nghị.'}
              </p>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // =========================================================================
  // EXECUTIVE DECISION & PROFIT FORECAST COMMAND CENTER (Active Real Run)
  // =========================================================================
  const sim = activeRun.finance_simulation;
  const hasOvertrading = activeRun.findings.some(
    (f) => f.category === 'overtrading' && !f.resolved
  );
  const hasPersonnelConflict = activeRun.findings.some(
    (f) => f.category === 'personnel_conflict' && !f.resolved
  );
  const baseScenario = sim?.scenarios.find((s) => s.id === 'base');
  const severeScenario = sim?.scenarios.find((s) => s.id === 'severe');

  const executiveVerdict = (() => {
    if (sim?.is_below_breakeven) {
      return {
        tone: 'red' as const,
        headline: "CẢNH BÁO NO-GO / DƯỚI SÀN HÒA VỐN — NGUY CƠ WINNER'S CURSE",
        badge: 'LỖ THẦU Ở MỨC GIÁ HIỆN TẠI',
      };
    }
    if (hasOvertrading) {
      return {
        tone: 'amber' as const,
        headline: 'KHUYẾN NGHỊ: LIÊN DANH CHIA SẺ VỐN — CẢNH BÁO OVERTRADING',
        badge: 'LIÊN DANH / NÂNG HẠN MỨC',
      };
    }
    if (activeRun.quadrant === 'GO' && isExportUnlocked && !hasPersonnelConflict) {
      return {
        tone: 'green' as const,
        headline: 'KHUYẾN NGHỊ: GO — ĐỦ ĐIỀU KIỆN LẬP GIÁ & XUẤT HỒ SƠ',
        badge: 'GO — AN TOÀN',
      };
    }
    if (activeRun.quadrant === 'CONSORTIUM') {
      return {
        tone: 'amber' as const,
        headline: 'KHUYẾN NGHỊ: LIÊN DANH — THIẾU TIÊU CHÍ NĂNG LỰC ĐƠN LẺ',
        badge: 'LIÊN DANH',
      };
    }
    if (activeRun.quadrant === 'NO_GO') {
      return {
        tone: 'red' as const,
        headline: 'KHUYẾN NGHỊ: NO-GO — RỦI RO CAO VỀ CẢ NĂNG LỰC LẪN BIÊN LỢI NHUẬN',
        badge: 'NO-GO',
      };
    }
    return {
      tone: 'amber' as const,
      headline: 'KHUYẾN NGHỊ: TẠM HOÃN — LÀM RÕ RỦI RO & XỬ LÝ CỜ ĐỎ TRƯỚC KHI NỘP',
      badge: 'CẦN LÀM RÕ / DUYỆT HITL',
    };
  })();

  const bannerTheme =
    executiveVerdict.tone === 'green'
      ? 'bg-[#F0FDFA] border-[#99F6E4]'
      : executiveVerdict.tone === 'red'
        ? 'bg-[#FEF2F2] border-[#FECACA]'
        : 'bg-[#FFFBEB] border-[#FDE68A]';

  const headlineColor =
    executiveVerdict.tone === 'green'
      ? 'text-[#0F766E]'
      : executiveVerdict.tone === 'red'
        ? 'text-[#B91C1C]'
        : 'text-[#92400E]';

  return (
    <div className="pt-6 pb-12 px-8 max-w-[1440px] mx-auto space-y-6">
      <VnegpUploadBar />

      {/* 1. Top Executive Verdict Banner */}
      <section
        className={`rounded-lg border p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5 ${bannerTheme}`}
      >
        <div className="space-y-2 max-w-[920px]">
          <div className="flex items-center gap-2.5 flex-wrap text-[13px] text-[#475569]">
            <span
              className={`inline-flex items-center gap-1.5 font-semibold px-2.5 py-0.5 rounded border bg-[#FFFFFF] ${
                executiveVerdict.tone === 'green'
                  ? 'text-[#0F766E] border-[#99F6E4]'
                  : executiveVerdict.tone === 'red'
                    ? 'text-[#B91C1C] border-[#FECACA]'
                    : 'text-[#B45309] border-[#FDE68A]'
              }`}
            >
              {executiveVerdict.tone === 'green' ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <AlertTriangle className="w-4 h-4" />
              )}
              <span>{executiveVerdict.badge}</span>
            </span>
            {activeRun.metadata.bid_code && (
              <span className="font-mono font-medium text-[#0B1F3A]">
                E-TBMT: {activeRun.metadata.bid_code}
              </span>
            )}
            {activeRun.metadata.closing_date && (
              <span className="font-mono">Đóng thầu: {activeRun.metadata.closing_date}</span>
            )}
          </div>

          <h1 className={`text-[24px] font-semibold tracking-[-0.02em] leading-snug ${headlineColor}`}>
            {executiveVerdict.headline}
          </h1>

          <p className="text-[15px] text-[#334155] leading-relaxed">
            {activeRun.executive_summary}
          </p>
        </div>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() =>
              setActiveView(executiveVerdict.tone === 'green' ? 'drafting' : 'audit')
            }
            className={`h-11 px-5 rounded-md text-[#FFFFFF] text-[14.5px] font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
              executiveVerdict.tone === 'green'
                ? 'bg-[#0F766E] hover:bg-[#115E59]'
                : 'bg-[#0B1F3A] hover:bg-[#163158]'
            }`}
          >
            <span>
              {executiveVerdict.tone === 'green'
                ? 'Mở Studio & Xuất hồ sơ'
                : 'Mở Kiểm toán 3 chiều'}
            </span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* 2. Top 4 Executive Financial & Governance KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        {/* KPI 1: Go/No-Go + Scores */}
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between gap-2.5">
          <div className="text-[14px] font-medium text-[#475569]">
            Năng lực &amp; An toàn (2 trục)
          </div>
          <div className="flex items-baseline gap-3 tabular-nums">
            <div>
              <span className="text-[12.5px] text-[#64748B] block">Năng lực</span>
              <span className="font-sans text-[28px] font-bold text-[#0B1F3A] leading-none">
                {activeRun.eligibility_score}
              </span>
              <span className="text-[13px] text-[#64748B]">/100</span>
            </div>
            <div className="h-7 w-px bg-[#E2E8F0]" />
            <div>
              <span className="text-[12.5px] text-[#64748B] block">An toàn</span>
              <span
                className={`font-sans text-[28px] font-bold leading-none ${
                  activeRun.safety_score >= 50 ? 'text-[#0F766E]' : 'text-[#B91C1C]'
                }`}
              >
                {activeRun.safety_score}
              </span>
              <span className="text-[13px] text-[#64748B]">/100</span>
            </div>
          </div>
          <div className="text-[13.5px] text-[#475569]">
            {hasOvertrading
              ? 'Cảnh báo Overtrading — nên Liên danh.'
              : hasPersonnelConflict
                ? 'Có nhân sự chủ chốt bị trùng lịch dự án.'
                : 'Đã đồng bộ Ma trận & 4 quy tắc Python.'}
          </div>
        </div>

        {/* KPI 2: Projected Net Profit (Base Case) */}
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between gap-2.5">
          <div className="text-[14px] font-medium text-[#475569]">
            Lợi nhuận ròng dự kiến (Cơ sở)
          </div>
          {sim && baseScenario ? (
            <>
              <div className="flex items-baseline gap-2 flex-wrap tabular-nums">
                <span
                  className={`font-sans text-[26px] font-bold leading-none ${
                    baseScenario.net_profit_vnd < 0 ? 'text-[#B91C1C]' : 'text-[#0F766E]'
                  }`}
                >
                  {baseScenario.net_profit_vnd >= 0 ? '+' : '-'}
                  {formatVndCompact(Math.abs(baseScenario.net_profit_vnd))}
                </span>
                <span
                  className={`font-mono text-[13.5px] font-semibold px-2 py-0.5 rounded border ${
                    baseScenario.net_margin_pct < 0
                      ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                      : baseScenario.net_margin_pct < 8
                        ? 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                        : 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                  }`}
                >
                  {baseScenario.net_margin_pct >= 0 ? '+' : ''}
                  {baseScenario.net_margin_pct}%
                </span>
              </div>
              <div className="text-[13.5px] text-[#475569]">
                Kịch bản Sập bẫy:{' '}
                <strong
                  className={
                    severeScenario && severeScenario.net_profit_vnd < 0
                      ? 'text-[#B91C1C] tabular-nums'
                      : 'text-[#B45309] tabular-nums'
                  }
                >
                  {severeScenario
                    ? `${severeScenario.net_profit_vnd >= 0 ? '+' : '-'}${formatVndCompact(
                        Math.abs(severeScenario.net_profit_vnd)
                      )} (${severeScenario.net_margin_pct}%)`
                    : '—'}
                </strong>
              </div>
            </>
          ) : (
            <div className="text-[14px] text-[#64748B]">Đang tính toán P&amp;L...</div>
          )}
        </div>

        {/* KPI 3: Peak Cash Deficit & Working Capital Interest */}
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between gap-2.5">
          <div className="text-[14px] font-medium text-[#475569]">
            Đỉnh âm dòng tiền &amp; Chi phí vốn
          </div>
          {sim ? (
            <>
              <div className="flex items-baseline gap-2 flex-wrap tabular-nums">
                <span
                  className={`font-sans text-[26px] font-bold leading-none ${
                    sim.peak_cash_deficit_vnd > 0 ? 'text-[#B91C1C]' : 'text-[#0F766E]'
                  }`}
                >
                  {sim.peak_cash_deficit_vnd > 0
                    ? `-${formatVndCompact(sim.peak_cash_deficit_vnd)}`
                    : '0 VNĐ'}
                </span>
                {sim.peak_cash_deficit_vnd > 0 && (
                  <span className="font-mono text-[13px] font-semibold text-[#64748B]">
                    (Tháng {sim.peak_deficit_month})
                  </span>
                )}
              </div>
              <div className="text-[13.5px] text-[#475569] tabular-nums">
                Chi phí lãi vốn (<span className="font-mono">C_vốn</span>):{' '}
                <strong className="text-[#B91C1C]">
                  -{formatVndCompact(sim.financing_cost_vnd)} ({sim.financing_pct_of_revenue}% DT)
                </strong>
              </div>
            </>
          ) : (
            <div className="text-[14px] text-[#64748B]">—</div>
          )}
        </div>

        {/* KPI 4: Break-Even Floor & HITL Gate */}
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-5 flex flex-col justify-between gap-2.5">
          <div className="text-[14px] font-medium text-[#475569]">
            Sàn Hòa vốn &amp; Khóa duyệt HITL
          </div>
          {sim && (
            <div className="flex items-baseline gap-2 flex-wrap tabular-nums">
              {sim.breakeven_floor_vnd > sim.assumptions.revenue_vnd + 1 ? (
                <>
                  <span className="font-sans text-[22px] font-bold leading-none text-[#DC2626] whitespace-nowrap">
                    {formatVndCompact(sim.breakeven_floor_vnd)}
                  </span>
                  <span className="text-[12.5px] font-medium text-[#DC2626]">
                    Không hòa vốn ở giá gói (thiếu{' '}
                    {formatVndCompact(sim.breakeven_floor_vnd - sim.assumptions.revenue_vnd)})
                  </span>
                </>
              ) : (
                <>
                  <span
                    className={`font-sans text-[26px] font-bold leading-none ${
                      sim.is_below_breakeven ? 'text-[#DC2626]' : 'text-[#0B1F3A]'
                    }`}
                  >
                    {Math.abs(sim.max_breakeven_discount_pct) < 0.05
                      ? '0.0%'
                      : `-${Math.abs(sim.max_breakeven_discount_pct).toFixed(1)}%`}
                  </span>
                  <span className="text-[13.5px] text-[#475569]">giảm giá tối đa</span>
                </>
              )}
            </div>
          )}
          <div className="flex items-center justify-between gap-2 text-[13.5px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A] tabular-nums">
              {isExportUnlocked ? (
                <Unlock className="w-3.5 h-3.5 text-[#0F766E]" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-[#DC2626]" />
              )}
              {hitlResolvedCount}/{hitlTotalBlocking} Cờ Đỏ đã duyệt
            </span>
            {sim && (
              <span className="font-mono text-[12.5px] text-[#0F766E] whitespace-nowrap">
                Mục tiêu:{' '}
                {Math.abs(sim.max_target_margin_discount_pct) < 0.05
                  ? '0.0%'
                  : `-${Math.abs(sim.max_target_margin_discount_pct).toFixed(1)}%`}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* SECTION A: 2-AXIS MATRIX & 3-SCENARIO QUANTITATIVE STRESS TEST      */}
      {/* =================================================================== */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-6 bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6">
          <div className="flex items-start justify-between gap-3 mb-4 flex-wrap">
            <div>
              <h2 className="text-[18px] font-semibold text-[#0F172A]">
                Ma trận Quyết định 2 trục
              </h2>
              <p className="text-[14px] text-[#475569] mt-0.5">
                Định vị gói thầu hiện tại so với danh mục gói thầu đã thẩm định.
              </p>
            </div>
            <span className="text-[13px] font-medium px-2.5 py-1 rounded bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0] whitespace-nowrap">
              {runSummaries.length} gói thực tế
            </span>
          </div>
          <DecisionMatrixSVG />
        </div>

        {/* Right: 3-Scenario Quantitative Stress Test Table */}
        <div className="xl:col-span-6 bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h2 className="text-[18px] font-semibold text-[#0F172A]">
                Kiểm thử Sức chịu đựng 3 Kịch bản (Stress Test)
              </h2>
              <p className="text-[14px] text-[#475569] mt-0.5">
                Tính toán tất định từ điều khoản phạt, trượt giá và chi phí ẩn của gói thầu.
              </p>
            </div>
            {sim && (
              <span className="font-mono text-[12.5px] px-2.5 py-1 rounded bg-[#F0F9FF] text-[#0369A1] border border-[#BAE6FD] tabular-nums">
                Python • {sim.duration_ms} ms
              </span>
            )}
          </div>

          {sim && (
            <div className="space-y-3">
              {sim.scenarios.map((sc) => {
                const isLoss = sc.net_profit_vnd < 0;
                const isThin = !isLoss && sc.net_margin_pct < 8;
                return (
                  <div
                    key={sc.id}
                    className={`p-4 rounded-md border space-y-2.5 ${
                      isLoss
                        ? 'bg-[#FEF2F2]/75 border-[#FECACA]'
                        : isThin
                          ? 'bg-[#FFFBEB]/75 border-[#FDE68A]'
                          : 'bg-[#F0FDFA]/50 border-[#99F6E4]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2">
                        {isLoss ? (
                          <TrendingDown className="w-4 h-4 text-[#DC2626]" />
                        ) : (
                          <TrendingUp className="w-4 h-4 text-[#0F766E]" />
                        )}
                        <span className="text-[15px] font-semibold text-[#0F172A]">{sc.name}</span>
                      </div>
                      <span
                        className={`text-[12.5px] font-semibold px-2.5 py-0.5 rounded border whitespace-nowrap ${
                          isLoss
                            ? 'bg-[#DC2626] text-[#FFFFFF] border-[#DC2626]'
                            : isThin
                              ? 'bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]'
                              : 'bg-[#D1FAE5] text-[#065F46] border-[#99F6E4]'
                        }`}
                      >
                        {sc.status}
                      </span>
                    </div>

                    <p className="text-[13.5px] text-[#475569]">{sc.description}</p>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 text-[13px] font-mono tabular-nums">
                      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded px-2.5 py-2">
                        <div className="font-sans text-[11.5px] text-[#64748B]">Giá vốn &amp; NS</div>
                        <div className="font-semibold text-[#0F172A] mt-0.5">
                          {formatVndCompact(sc.direct_and_labor_cost_vnd)}
                        </div>
                      </div>
                      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded px-2.5 py-2">
                        <div className="font-sans text-[11.5px] text-[#64748B]">Lãi vốn &amp; Phạt</div>
                        <div className="font-semibold text-[#B45309] mt-0.5">
                          -{formatVndCompact(sc.financing_and_penalty_vnd)}
                        </div>
                      </div>
                      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded px-2.5 py-2">
                        <div className="font-sans text-[11.5px] text-[#64748B]">Lệch BOQ / Ẩn</div>
                        <div className="font-semibold text-[#B91C1C] mt-0.5">
                          {sc.hidden_gap_hit_vnd > 0
                            ? `-${formatVndCompact(sc.hidden_gap_hit_vnd)}`
                            : '0 VNĐ'}
                        </div>
                      </div>
                      <div className="bg-[#FFFFFF] border border-[#CBD5E1] rounded px-2.5 py-2">
                        <div className="font-sans text-[11.5px] text-[#64748B]">Lợi nhuận ròng</div>
                        <div
                          className={`font-bold mt-0.5 ${
                            isLoss ? 'text-[#DC2626]' : 'text-[#0F766E]'
                          }`}
                        >
                          {sc.net_profit_vnd >= 0 ? '+' : '-'}
                          {formatVndCompact(Math.abs(sc.net_profit_vnd))} ({sc.net_margin_pct}%)
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* =================================================================== */}
      {/* SECTION B: S-CURVE CASH FLOW & INTERACTIVE BID PRICING SIMULATOR    */}
      {/* =================================================================== */}
      {sim && simDraft && (
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: S-Curve Cash-Flow Chart + Cost Breakdown */}
          <div className="xl:col-span-7 bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-[18px] font-semibold text-[#0F172A]">
                  Biểu đồ Dòng tiền S-Curve &amp; Cơ cấu Giá vốn
                </h2>
                <p className="text-[14px] text-[#475569] mt-0.5">{sim.personnel_cost_source}</p>
              </div>
              {isSimulating && (
                <span className="text-[13px] font-medium text-[#1D4ED8]">Đang tính lại...</span>
              )}
            </div>

            <SCurveCashflowSVG
              series={sim.monthly_series}
              peakDeficitVnd={sim.peak_cash_deficit_vnd}
              peakDeficitMonth={sim.peak_deficit_month}
              financingCostVnd={sim.financing_cost_vnd}
            />

            {/* Transparent Itemized Cost Table */}
            <div className="border-t border-[#E2E8F0] pt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
              <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[#64748B]">Chi phí Nhân sự</div>
                <div className="font-mono font-bold text-[#0B1F3A] mt-1 tabular-nums">
                  {formatVndCompact(sim.cost_personnel_vnd)}
                </div>
              </div>
              <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[#64748B]">
                  Thiết bị / BOQ {simDraft.boq_cost_is_estimated ? '(Ước tính)' : ''}
                </div>
                <div className="font-mono font-bold text-[#0B1F3A] mt-1 tabular-nums">
                  {formatVndCompact(sim.cost_boq_vnd)}
                </div>
              </div>
              <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[#64748B]">Chi phí ẩn / Bảo hành</div>
                <div className="font-mono font-bold text-[#B91C1C] mt-1 tabular-nums">
                  {formatVndCompact(sim.cost_hidden_vnd)}
                </div>
              </div>
              <div className="p-3 rounded bg-[#F8FAFC] border border-[#E2E8F0]">
                <div className="text-[#64748B]">Bảo lãnh &amp; QL ({simDraft.admin_overhead_pct}%)</div>
                <div className="font-mono font-bold text-[#0B1F3A] mt-1 tabular-nums">
                  {formatVndCompact(sim.cost_admin_vnd)}
                </div>
              </div>
            </div>
          </div>

          {/* Right: Interactive Bid Pricing Guardrail & Parameters */}
          <div className="xl:col-span-5 bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-5">
            <div>
              <h2 className="text-[18px] font-semibold text-[#0F172A]">
                Mô phỏng Giá dự thầu &amp; Sàn Hòa vốn
              </h2>
              <p className="text-[14px] text-[#475569] mt-0.5">
                Kéo thanh giảm giá để kiểm tra biên lợi nhuận thực và ranh giới chống lỗ thầu.
              </p>
            </div>

            {/* Active Bid Price & Winner's Curse Alert Box */}
            <div
              className={`p-4 rounded-md border space-y-2 transition-colors ${
                sim.is_below_breakeven
                  ? 'bg-[#FEF2F2] border-[#DC2626] ring-1 ring-[#DC2626]/30'
                  : 'bg-[#F8FAFC] border-[#CBD5E1]'
              }`}
            >
              {sim.is_below_breakeven && (
                <div className="flex items-center gap-2 text-[13.5px] font-bold text-[#DC2626]">
                  <AlertOctagon className="w-4 h-4 shrink-0" />
                  <span>CẢNH BÁO WINNER&apos;S CURSE — DƯỚI SÀN HÒA VỐN!</span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <span className="text-[14px] font-medium text-[#475569]">
                  Giá dự thầu mô phỏng (-{simDraft.discount_pct.toFixed(1)}%):
                </span>
                <span className="font-mono text-[16px] font-bold text-[#0B1F3A] tabular-nums">
                  {formatVndCompact(sim.bid_price_vnd)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 text-[13.5px]">
                <span className="text-[#475569]">Lợi nhuận ròng sau chi phí vốn:</span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    sim.net_profit_vnd < 0 ? 'text-[#DC2626]' : 'text-[#0F766E]'
                  }`}
                >
                  {sim.net_profit_vnd >= 0 ? '+' : '-'}
                  {formatVndCompact(Math.abs(sim.net_profit_vnd))} ({sim.net_margin_pct}%)
                </span>
              </div>

              <div className="text-[13px] text-[#475569] pt-1 border-t border-[#E2E8F0]">
                Để giữ lãi ròng tối thiểu{' '}
                <strong className="font-mono">{simDraft.target_margin_pct}%</strong>, giảm giá tối
                đa không vượt quá{' '}
                <strong className="font-mono text-[#0F766E]">
                  {sim.max_target_margin_discount_pct}%
                </strong>
                . Sàn hòa vốn cứng:{' '}
                <strong className="font-mono text-[#DC2626]">
                  {formatVndReadable(sim.breakeven_floor_vnd)}
                </strong>
                .
              </div>
            </div>

            {/* Discount Slider */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[14px]">
                <label className="font-semibold text-[#0F172A]">Mức giảm giá dự thầu (%)</label>
                <span className="font-mono font-bold text-[#0B1F3A] tabular-nums">
                  -{simDraft.discount_pct.toFixed(1)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={20}
                step={0.5}
                value={simDraft.discount_pct}
                onChange={(e) =>
                  scheduleSimulation({ ...simDraft, discount_pct: Number(e.target.value) })
                }
                className="w-full accent-[#0B1F3A] cursor-pointer"
              />
              <div className="flex justify-between font-mono text-[12px] text-[#64748B]">
                <span>0%</span>
                <span>5%</span>
                <span>10%</span>
                <span>15%</span>
                <span>20%</span>
              </div>
            </div>

            {/* Competition Selector + Friedman/Gates Reference Curve */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[13.5px] font-medium text-[#334155]">
                  Cạnh tranh thị trường:
                </span>
                <div className="inline-flex rounded-md border border-[#CBD5E1] overflow-hidden text-[12.5px]">
                  {(
                    [
                      { id: 'low', label: 'Thấp (2–3)' },
                      { id: 'medium', label: 'Trung bình (4–6)' },
                      { id: 'high', label: 'Gắt (>6)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => scheduleSimulation({ ...simDraft, competition_level: opt.id })}
                      className={`px-2.5 py-1 font-medium transition-colors ${
                        simDraft.competition_level === opt.id
                          ? 'bg-[#0B1F3A] text-[#FFFFFF]'
                          : 'bg-[#FFFFFF] text-[#475569] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <PricingCurveSVG
                curve={sim.pricing_curve}
                activeDiscountPct={simDraft.discount_pct}
                maxBreakevenDiscountPct={sim.max_breakeven_discount_pct}
                maxTargetMarginDiscountPct={sim.max_target_margin_discount_pct}
              />
            </div>

            {/* Tidy Adjustable Parameters */}
            <div className="border-t border-[#E2E8F0] pt-4 space-y-3">
              <button
                type="button"
                onClick={() => setShowAdvancedInputs((v) => !v)}
                className="w-full flex items-center justify-between text-[14px] font-semibold text-[#0B1F3A]"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4" />
                  <span>Điều chỉnh giả định dòng tiền &amp; giá vốn</span>
                </span>
                {showAdvancedInputs ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              <div className="grid grid-cols-2 gap-3 text-[13.5px]">
                <label className="space-y-1">
                  <span className="text-[#475569] font-medium block">Tỷ lệ tạm ứng (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    value={simDraft.advance_payment_pct}
                    onChange={(e) =>
                      scheduleSimulation({
                        ...simDraft,
                        advance_payment_pct: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full h-9 px-2.5 rounded border border-[#CBD5E1] font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#475569] font-medium block">Lãi suất vốn (%/năm)</span>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    step={0.5}
                    value={simDraft.borrowing_rate_pct}
                    onChange={(e) =>
                      scheduleSimulation({
                        ...simDraft,
                        borrowing_rate_pct: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full h-9 px-2.5 rounded border border-[#CBD5E1] font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#475569] font-medium block">Trễ thanh toán (ngày)</span>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    step={15}
                    value={simDraft.payment_lag_days}
                    onChange={(e) =>
                      scheduleSimulation({
                        ...simDraft,
                        payment_lag_days: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full h-9 px-2.5 rounded border border-[#CBD5E1] font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[#475569] font-medium block">Biên lãi mục tiêu (%)</span>
                  <input
                    type="number"
                    min={1}
                    max={35}
                    step={0.5}
                    value={simDraft.target_margin_pct}
                    onChange={(e) =>
                      scheduleSimulation({
                        ...simDraft,
                        target_margin_pct: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full h-9 px-2.5 rounded border border-[#CBD5E1] font-mono tabular-nums"
                  />
                </label>
              </div>

              {showAdvancedInputs && (
                <div className="space-y-3 pt-2 border-t border-[#E2E8F0]">
                  <div>
                    <div className="text-[13.5px] font-medium text-[#475569] mb-1">
                      Giá gói thầu / Doanh thu dự kiến (VNĐ)
                    </div>
                    <VndCurrencyInput
                      compact
                      value={simDraft.revenue_vnd}
                      onChange={(val) =>
                        scheduleSimulation({
                          ...simDraft,
                          revenue_vnd: val,
                          revenue_is_estimated: false,
                        })
                      }
                      ariaLabel="Giá gói thầu"
                    />
                  </div>
                  <div>
                    <div className="text-[13.5px] font-medium text-[#475569] mb-1">
                      Chi phí trực tiếp BOQ / Thiết bị (VNĐ)
                    </div>
                    <VndCurrencyInput
                      compact
                      value={simDraft.boq_direct_cost_vnd}
                      onChange={(val) =>
                        scheduleSimulation({
                          ...simDraft,
                          boq_direct_cost_vnd: val,
                          boq_cost_is_estimated: false,
                        })
                      }
                      ariaLabel="Chi phí BOQ thiết bị"
                    />
                  </div>
                  <div>
                    <div className="text-[13.5px] font-medium text-[#475569] mb-1">
                      Chi phí ẩn / Bảo hành bổ sung (VNĐ)
                    </div>
                    <VndCurrencyInput
                      compact
                      value={simDraft.hidden_gap_cost_vnd}
                      onChange={(val) =>
                        scheduleSimulation({ ...simDraft, hidden_gap_cost_vnd: val })
                      }
                      ariaLabel="Chi phí ẩn bổ sung"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* =================================================================== */}
      {/* SECTION C: 4-ITEM DETERMINISTIC PYTHON RULE ENGINE STRIP            */}
      {/* =================================================================== */}
      <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6">
        <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
          <h2 className="text-[18px] font-semibold text-[#0F172A]">
            Kiểm toán Điều kiện Cứng (Python Rule Engine — 0% LLM Math)
          </h2>
          <span className="text-[13px] font-medium px-3 py-1 rounded bg-[#F0F9FF] text-[#0369A1] border border-[#BAE6FD]">
            4 trụ cột năng lực, chống Overtrading &amp; trùng lặp nhân sự
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {activeRun.python_checks.map((chk, idx) => {
            const isPass = chk.status === 'PASS';
            const isFail = chk.status === 'FAIL';
            return (
              <div
                key={chk.id}
                onClick={() => {
                  if (chk.finding_id) jumpToFinding(chk.finding_id, 'extracted');
                }}
                className={`p-4 rounded-md border transition-colors flex flex-col justify-between ${
                  chk.finding_id ? 'cursor-pointer' : ''
                } ${
                  isFail
                    ? 'border-[#FECACA] bg-[#FEF2F2]/60 hover:border-[#DC2626]'
                    : isPass
                      ? 'border-[#99F6E4] bg-[#F0FDFA]/40 hover:border-[#0F766E]'
                      : 'border-[#E2E8F0] bg-[#F8FAFC]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[14px] font-semibold text-[#0F172A] leading-snug">
                      {idx + 1}. {chk.title}
                    </span>
                    <span
                      className={`font-mono text-[11.5px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap shrink-0 ${
                        isPass
                          ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                          : isFail
                            ? 'bg-[#DC2626] text-[#FFFFFF] border-[#DC2626]'
                            : 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]'
                      }`}
                    >
                      {isPass ? 'ĐẠT' : isFail ? 'CẢNH BÁO' : 'CHƯA RÕ'}
                    </span>
                  </div>
                  <div
                    className={`mt-3 p-2.5 rounded bg-[#FFFFFF] border font-mono text-[12.5px] tabular-nums break-words ${
                      isFail
                        ? 'border-[#FECACA] text-[#B91C1C]'
                        : isPass
                          ? 'border-[#99F6E4] text-[#0F766E]'
                          : 'border-[#E2E8F0] text-[#334155]'
                    }`}
                  >
                    {renderEmphasizedNumbers(chk.formula)}
                  </div>
                </div>
                <div className="mt-2.5 text-[12.5px] text-[#64748B] truncate">{chk.source_note}</div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
