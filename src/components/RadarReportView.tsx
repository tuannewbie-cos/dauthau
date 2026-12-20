import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Download,
  UploadCloud,
  CheckCircle2,
  AlertTriangle,
  AlertOctagon,
  ShieldAlert,
  Clock,
  Building2,
  Users,
  SlidersHorizontal,
  TrendingUp,
  TrendingDown,
  Loader2,
  Briefcase,
  ArrowRight,
  Target,
  X,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import {
  autoOptimizeRadarTenderApi,
  fetchRadarTenderReportApi,
  simulateRadarTenderReportApi,
} from '../services/api';
import { AutoOptimizeResult, FinanceAssumptions, RadarTenderReport } from '../types/bid';
import { SCurveCashflowSVG } from './SCurveCashflowSVG';
import { PricingCurveSVG } from './PricingCurveSVG';
import { VndCurrencyInput } from './VndCurrencyInput';
import { exportRadarReportDoc, formatVndCompact } from '../utils/exporters';
import { formatVndWords } from '../utils/currency';

interface RadarReportViewProps {
  bidCode: string;
  returnPage: number;
  scrollToRisks?: boolean;
  onBack: () => void;
}

function extractHHmm(iso?: string): string {
  if (!iso) return '';
  const trimmed = iso.trim();
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const normalized = hasTz ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  const dt = new Date(normalized);
  if (!Number.isNaN(dt.getTime())) {
    return new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
  }
  const m = trimmed.match(/(\d{2}:\d{2})/);
  return m ? m[1] : trimmed;
}

function buildVerdictReason(
  recommendation: RadarTenderReport['tender']['recommendation'],
  redCount: number,
  yellowCount: number
): string {
  if (!recommendation) return 'Cần nhập Hồ sơ Năng lực';
  if (recommendation === 'GO') {
    return yellowCount > 0 ? `Đủ năng lực • Lưu ý ${yellowCount} cờ vàng` : 'Đạt tiêu chí • 0 cờ đỏ';
  }
  if (recommendation === 'LIÊN DANH') {
    return 'Thiếu năng lực tài chính/HĐ • Nên liên danh';
  }
  if (recommendation === 'CẢNH BÁO') {
    if (redCount > 0) return `Có ${redCount} cờ đỏ cần xử lý`;
    if (yellowCount > 0) return `Đủ năng lực • Lưu ý ${yellowCount} cờ vàng`;
    return 'Cần rà soát điều kiện gói thầu';
  }
  return redCount > 0 ? `Rủi ro cao • ${redCount} cờ đỏ` : 'Điểm phù hợp thấp';
}

function formatMonthlySalaryLabel(salary?: number | null): string {
  if (!salary || salary <= 0) return 'Chưa nhập lương';
  if (salary >= 1_000_000_000) {
    return `${(salary / 1_000_000_000).toFixed(2).replace('.', ',')} tỷ/tháng`;
  }
  if (salary >= 1_000_000) {
    const tr = salary / 1_000_000;
    const trStr = Number.isInteger(tr) ? String(tr) : tr.toFixed(1).replace('.', ',');
    return `${trStr} triệu/tháng`;
  }
  return `${Math.round(salary).toLocaleString('vi-VN')} đ/tháng`;
}

export const RadarReportView: React.FC<RadarReportViewProps> = ({
  bidCode,
  returnPage,
  scrollToRisks = false,
  onBack,
}) => {
  const { vault, setAnalyzeModalOpen, setActiveView } = useBidGuard();
  const [report, setReport] = useState<RadarTenderReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [simDraft, setSimDraft] = useState<FinanceAssumptions | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [optimizeResult, setOptimizeResult] = useState<AutoOptimizeResult | null>(null);
  const [optimizeError, setOptimizeError] = useState<string | null>(null);

  const debounceRef = useRef<number | null>(null);
  const risksRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setOptimizeResult(null);
    setOptimizeError(null);
    fetchRadarTenderReportApi(bidCode)
      .then((res) => {
        if (cancelled) return;
        setReport(res);
        setSimDraft(res.finance_simulation.assumptions);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Không thể tải báo cáo gói thầu.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [bidCode, vault.updated_at]);

  useEffect(() => {
    if (!loading && report && scrollToRisks && risksRef.current) {
      risksRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [loading, report, scrollToRisks]);

  const scheduleSimulate = (next: FinanceAssumptions) => {
    setSimDraft(next);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(async () => {
      setSimulating(true);
      try {
        const updated = await simulateRadarTenderReportApi(bidCode, next);
        setReport(updated);
      } finally {
        setSimulating(false);
      }
    }, 120);
  };

  const handleAutoOptimize = async () => {
    if (!report) return;
    setOptimizing(true);
    setOptimizeError(null);
    try {
      const res = await autoOptimizeRadarTenderApi(bidCode, simDraft || report.finance_simulation.assumptions);
      setOptimizeResult(res);
      setSimDraft(res.simulation.assumptions);
      setReport((prev) => (prev ? { ...prev, finance_simulation: res.simulation } : prev));
    } catch (err) {
      setOptimizeError(
        err instanceof Error ? err.message : 'Không thể chạy bộ tối ưu phương án tự động.'
      );
    } finally {
      setOptimizing(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-[1260px] mx-auto px-6 py-12 flex flex-col items-center justify-center gap-3 text-[#475569]">
        <Loader2 className="w-6 h-6 animate-spin text-[#0B1F3A]" />
        <div className="text-[14.5px] font-medium">
          Đang tổng hợp báo cáo Tương thích, Lợi nhuận &amp; Rủi ro cho mã {bidCode}...
        </div>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="max-w-[1260px] mx-auto px-6 py-8 space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="h-9 px-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13.5px] font-semibold text-[#0B1F3A] inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Quay lại Danh sách Radar (Trang {returnPage})</span>
        </button>
        <div className="p-5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] text-[14px]">
          {error || 'Không tìm thấy dữ liệu gói thầu.'}
        </div>
      </div>
    );
  }

  const t = report.tender;
  const sim = report.finance_simulation;
  const draft = simDraft || sim.assumptions;
  const assignedTeamCount =
    draft.team_size && draft.team_size >= 1
      ? draft.team_size
      : sim.assigned_staff_count && sim.assigned_staff_count > 0
        ? sim.assigned_staff_count
        : Math.max(2, Math.min(20, report.available_personnel.length || 3));
  const exceedsPackageAtZero = sim.breakeven_floor_vnd > sim.assumptions.revenue_vnd + 1;
  const breakevenShortfall = Math.max(0, sim.breakeven_floor_vnd - sim.assumptions.revenue_vnd);
  const formatMaxDiscount = (pct: number): string => {
    const clean = Math.abs(pct);
    return `${clean < 0.05 ? '0.0' : clean.toFixed(1)}%`;
  };

  const verdictStyle =
    t.recommendation === 'GO'
      ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
      : t.recommendation === 'LIÊN DANH'
        ? 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE]'
        : t.recommendation === 'CẢNH BÁO'
          ? 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
          : t.recommendation === 'NO-GO'
            ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
            : 'bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]';

  const verdictReason = buildVerdictReason(
    t.recommendation,
    report.red_flags.length,
    report.yellow_flags.length
  );
  const syncedHHmm = extractHHmm(report.synced_at);

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-6 space-y-6 pb-12">
      {/* Consolidated 1-Row Executive Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <button
          type="button"
          onClick={onBack}
          className="h-9 px-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13.5px] font-semibold text-[#0B1F3A] inline-flex items-center gap-1.5 transition-colors shrink-0 whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Quay lại Radar (Trang {returnPage})</span>
        </button>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {t.official_portal_url && (
            <a
              href={t.official_portal_url}
              target="_blank"
              rel="noopener noreferrer"
              className="h-9 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13px] font-medium text-[#0B1F3A] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>Xem trên e-GP</span>
              <ExternalLink className="w-3.5 h-3.5 text-[#1D4ED8]" />
            </a>
          )}

          <button
            type="button"
            onClick={() => setAnalyzeModalOpen(true)}
            className="h-9 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13px] font-medium text-[#334155] inline-flex items-center gap-1.5 whitespace-nowrap"
            title="Tải tệp PDF E-HSMT thủ công để soi trích dẫn từng trang"
          >
            <UploadCloud className="w-3.5 h-3.5 text-[#64748B]" />
            <span>Tải E-HSMT soi trang</span>
          </button>

          <button
            type="button"
            onClick={() => exportRadarReportDoc(report, vault)}
            className="h-9 px-3.5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Xuất Báo cáo (.doc)</span>
          </button>
        </div>
      </div>

      {/* SECTION 1: Full Tender Executive Profile */}
      <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="space-y-2.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-[13px] font-bold text-[#0B1F3A] bg-[#F1F5F9] border border-[#CBD5E1] px-2.5 py-0.5 rounded tabular-nums">
                {t.bid_code}
              </span>
              <span className="text-[12.5px] font-medium text-[#334155] bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-0.5 rounded">
                {t.sector}
              </span>
              {t.location && (
                <span className="text-[12.5px] text-[#64748B]">{t.location}</span>
              )}
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] px-2.5 py-0.5 rounded">
                <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
                <span>
                  Nguồn: muasamcong.mof.gov.vn{syncedHHmm ? ` • Đồng bộ lúc ${syncedHHmm}` : ''}
                </span>
              </span>
            </div>

            <h1 className="text-[20px] font-bold text-[#0F172A] leading-snug tracking-[-0.015em]">
              {t.package_name}
            </h1>

            <p className="text-[14px] text-[#475569] leading-relaxed">
              {t.webform_summary || 'Thông tin tổng hợp từ Thông báo mời thầu công khai (E-TBMT).'}
            </p>
          </div>

          <div className="flex items-stretch gap-3 shrink-0">
            <div className="px-4 py-3 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] text-center min-w-[106px] flex flex-col justify-center">
              <div className="text-[12px] font-medium text-[#64748B]">Điểm Hợp lý</div>
              <div className="font-mono text-[26px] font-bold text-[#0B1F3A] tabular-nums leading-tight mt-0.5">
                {t.suitability_score !== null ? t.suitability_score : '—'}
                <span className="text-[13px] font-medium text-[#64748B]">/100</span>
              </div>
            </div>
            <div className={`px-4 py-3 rounded-lg border text-center min-w-[168px] flex flex-col justify-center ${verdictStyle}`}>
              <div className="text-[11.5px] font-medium opacity-80">Khuyến nghị</div>
              <div className="text-[16px] font-bold mt-0.5 whitespace-nowrap">
                {t.recommendation || 'Chưa chấm'}
              </div>
              <div className="text-[11.5px] font-medium mt-1 opacity-90 leading-snug">
                {verdictReason}
              </div>
            </div>
          </div>
        </div>

        {/* Structured Tender Metadata Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-4 border-t border-[#E2E8F0]">
          <div className="p-3 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#64748B]">Giá gói thầu dự toán</div>
            <div className="font-mono text-[15px] font-bold text-[#0B1F3A] mt-0.5 tabular-nums">
              {t.estimated_price_vnd ? formatVndCompact(t.estimated_price_vnd) : 'Chưa công bố'}
            </div>
            {t.estimated_price_vnd && (
              <div className="text-[12px] text-[#64748B] mt-0.5">
                {formatVndWords(t.estimated_price_vnd)}
              </div>
            )}
          </div>

          <div className="p-3 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#64748B]">Bên mời thầu / Chủ đầu tư</div>
            <div className="text-[13.5px] font-semibold text-[#0F172A] mt-0.5 leading-snug">
              {t.procuring_entity || 'Chưa công bố'}
            </div>
            <div className="text-[12px] text-[#64748B] mt-0.5">
              {t.selection_method || 'Đấu thầu rộng rãi qua mạng'}
            </div>
          </div>

          <div className="p-3 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#64748B]">Loại hợp đồng &amp; Thời gian</div>
            <div className="text-[14px] font-semibold text-[#0F172A] mt-0.5">
              {t.contract_type || 'Chưa công bố'}
              {t.duration_months ? ` • ${t.duration_months} tháng` : ''}
            </div>
            <div className="text-[12px] text-[#64748B] mt-0.5">
              Đăng tải: {t.published_date || '—'} • Địa điểm: {t.location || 'Toàn quốc'}
            </div>
          </div>

          <div className="p-3 rounded-md bg-[#F8FAFC] border border-[#E2E8F0]">
            <div className="text-[12px] text-[#64748B] flex items-center gap-1">
              <Clock className="w-3.5 h-3.5" />
              <span>Thời điểm đóng thầu &amp; Đếm ngược</span>
            </div>
            <div
              className={`text-[13.5px] font-semibold mt-0.5 leading-snug ${
                t.days_remaining !== null && t.days_remaining < 5
                  ? 'text-[#B45309]'
                  : 'text-[#0F172A]'
              }`}
            >
              {report.countdown_label}
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: 0–100 Compatibility Score Breakdown (5 Criteria) */}
      <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[17px] font-bold text-[#0F172A]">
              1. Báo cáo Tương thích Năng lực (5 tiêu chí • Python Rule Engine)
            </h2>
            <p className="text-[13.5px] text-[#64748B] mt-0.5">
              Đối chiếu tất định 100% với Kho Năng lực:{' '}
              <strong className="text-[#0F172A]">
                {report.vault_company_name || 'Chưa khai báo hồ sơ công ty'}
              </strong>
            </p>
          </div>
          {report.vault_empty && (
            <button
              type="button"
              onClick={() => setActiveView('vault')}
              className="h-9 px-3.5 rounded-md bg-[#0B1F3A] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-1.5"
            >
              <Building2 className="w-4 h-4" />
              <span>Nhập Hồ sơ Năng lực ngay</span>
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[12.5px] text-[#64748B] uppercase tracking-wider">
                <th className="py-2.5 pr-4 font-semibold">Tiêu chí thẩm định</th>
                <th className="py-2.5 px-3 font-semibold text-center w-[112px] whitespace-nowrap">
                  Điểm số
                </th>
                <th className="py-2.5 px-3 font-semibold text-center w-[100px]">Trạng thái</th>
                <th className="py-2.5 pl-3 font-semibold">Diễn giải &amp; Công thức tất định</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] text-[13.5px]">
              {report.criteria_breakdown.map((c) => {
                const stBadge =
                  c.status === 'PASS'
                    ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                    : c.status === 'FAIL'
                      ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                      : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
                const hrSplitIdx = c.id === 'hr' ? c.detail.indexOf(' (') : -1;
                return (
                  <tr key={c.id} className="align-top">
                    <td className="py-3 pr-4 font-semibold text-[#0F172A]">{c.title}</td>
                    <td className="py-3 px-3 text-center font-mono font-bold text-[#0B1F3A] tabular-nums whitespace-nowrap">
                      <span>
                        {c.score}/{c.max_score}
                      </span>
                      <span className="text-[12px] font-medium text-[#64748B] ml-1">đ</span>
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span
                        className={`inline-block px-2 py-0.5 rounded font-mono text-[12px] font-bold border ${stBadge}`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="py-3 pl-3 space-y-1.5">
                      <div className="text-[#334155] leading-relaxed">
                        {hrSplitIdx > 0 ? (
                          <>
                            <strong className="font-semibold text-[#0F172A]">
                              {c.detail.slice(0, hrSplitIdx)}
                            </strong>{' '}
                            <span className="text-[#475569]">
                              {c.detail.slice(hrSplitIdx + 1)}
                            </span>
                          </>
                        ) : (
                          c.detail
                        )}
                      </div>
                      <div className="font-mono text-[13px] leading-relaxed text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded px-3.5 py-2.5 whitespace-pre-wrap break-words">
                        {c.formula}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 3: Profit, S-Curve Cash Flow, 3-Scenario Stress Test & Break-Even Floor */}
      <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-bold text-[#0F172A]">
              2. Dự báo Lợi nhuận, Dòng tiền S-Curve &amp; Sàn Giá Hòa vốn
            </h2>
            <p className="text-[13.5px] text-[#64748B] mt-0.5">
              Tự động tính từ giá gói, thời gian thực hiện và quỹ lương thực tế của{' '}
              <strong>{assignedTeamCount} nhân sự dự kiến</strong> ({sim.personnel_cost_source}).
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            {simulating && (
              <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#1D4ED8]">
                <Loader2 className="w-4 h-4 animate-spin" />
                Đang tính lại...
              </span>
            )}
            <button
              type="button"
              disabled={optimizing}
              onClick={handleAutoOptimize}
              className="h-9 px-3.5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#64748B] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors"
            >
              {optimizing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang tối ưu...</span>
                </>
              ) : (
                <>
                  <Target className="w-4 h-4" />
                  <span>Tối ưu Phương án Tự động</span>
                </>
              )}
            </button>
          </div>
        </div>

        {optimizeError && (
          <div className="px-4 py-2.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] text-[13px] flex items-center justify-between gap-2">
            <span>{optimizeError}</span>
            <button
              type="button"
              onClick={() => setOptimizeError(null)}
              className="text-[#B91C1C] hover:opacity-70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* 1-Click Python Auto-Optimizer Recommendation Box */}
        {optimizeResult && (
          <div className="p-4 rounded-lg border border-[#BAE6FD] bg-[#F0F9FF]/80 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-[#0369A1] shrink-0" />
                <span className="text-[14px] font-bold text-[#0B1F3A]">
                  Khuyến nghị Tối ưu từ Python Solver
                </span>
                <span
                  className={`px-2 py-0.5 rounded font-mono text-[11.5px] font-semibold border ${
                    optimizeResult.constraints_satisfied
                      ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                      : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                  }`}
                >
                  {optimizeResult.constraints_satisfied
                    ? 'Đạt biên mục tiêu & an toàn Bất lợi'
                    : 'Phương án bảo toàn biên cao nhất'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOptimizeResult(null)}
                className="p-1 rounded text-[#64748B] hover:text-[#0F172A] hover:bg-[#E0F2FE]"
                aria-label="Đóng khung khuyến nghị tối ưu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ul className="space-y-1.5 text-[13.5px] text-[#1E293B] list-disc pl-5 leading-relaxed">
              {optimizeResult.bullets.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>

            {optimizeResult.selected_roster.length > 0 && (
              <div className="pt-2 border-t border-[#BAE6FD]/80 flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] font-semibold text-[#0369A1] mr-1">
                  Đội hình đề xuất ({optimizeResult.selected_roster.length} NS):
                </span>
                {optimizeResult.selected_roster.map((member) => (
                  <span
                    key={member.id}
                    title={`${member.role || 'Chuyên gia'} • ${formatMonthlySalaryLabel(member.salary_vnd)} • ${member.fit_reason}`}
                    className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#FFFFFF] border border-[#CBD5E1] text-[12px] text-[#0F172A]"
                  >
                    <strong className="font-semibold">{member.full_name}</strong>
                    <span className="text-[#64748B]">• {member.role || 'Chuyên gia'}</span>
                  </span>
                ))}
                {optimizeResult.suggested_advance_pct > draft.advance_payment_pct && (
                  <button
                    type="button"
                    onClick={() =>
                      scheduleSimulate({
                        ...draft,
                        advance_payment_pct: optimizeResult.suggested_advance_pct,
                      })
                    }
                    className="ml-auto h-7 px-2.5 rounded border border-[#99F6E4] bg-[#F0FDFA] hover:bg-[#CCFBF1] text-[#0F766E] text-[12px] font-semibold whitespace-nowrap"
                  >
                    Áp thử tạm ứng {optimizeResult.suggested_advance_pct.toFixed(0)}%
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* 4 Financial KPIs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
            <div className="text-[12.5px] text-[#64748B]">Giá dự thầu mô phỏng</div>
            <div className="font-mono text-[18px] font-bold text-[#0B1F3A] mt-1 tabular-nums">
              {formatVndCompact(sim.bid_price_vnd)}
            </div>
            <div className="text-[12px] text-[#475569] mt-0.5">
              Giảm giá: <strong>{draft.discount_pct.toFixed(1)}%</strong>
            </div>
          </div>

          <div
            className={`p-4 rounded-lg border ${
              sim.is_below_breakeven
                ? 'border-[#FECACA] bg-[#FEF2F2]'
                : sim.net_margin_pct >= draft.target_margin_pct
                  ? 'border-[#99F6E4] bg-[#F0FDFA]'
                  : 'border-[#FDE68A] bg-[#FFFBEB]'
            }`}
          >
            <div className="text-[12.5px] text-[#475569] flex items-center gap-1">
              {sim.net_profit_vnd >= 0 ? (
                <TrendingUp className="w-3.5 h-3.5 text-[#0F766E]" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5 text-[#B91C1C]" />
              )}
              <span>Lãi/Lỗ ròng dự kiến (Cơ sở)</span>
            </div>
            <div
              className={`font-mono text-[18px] font-bold mt-1 tabular-nums ${
                sim.net_profit_vnd < 0
                  ? 'text-[#B91C1C]'
                  : sim.net_margin_pct >= draft.target_margin_pct
                    ? 'text-[#0F766E]'
                    : 'text-[#B45309]'
              }`}
            >
              {sim.net_profit_vnd >= 0 ? '+' : '-'}
              {formatVndCompact(Math.abs(sim.net_profit_vnd))}
            </div>
            <div className="font-mono text-[12.5px] font-semibold mt-0.5 tabular-nums">
              Biên ròng: {sim.net_margin_pct.toFixed(1)}%
            </div>
          </div>

          <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
            <div className="text-[12.5px] text-[#64748B]">Đỉnh âm dòng tiền (S-Curve)</div>
            <div className="font-mono text-[18px] font-bold text-[#B91C1C] mt-1 tabular-nums">
              -{formatVndCompact(sim.peak_cash_deficit_vnd)}
            </div>
            <div className="text-[12px] text-[#475569] mt-0.5">
              Tại Tháng {sim.peak_deficit_month} • Lãi vốn: {formatVndCompact(sim.financing_cost_vnd)}
            </div>
          </div>

          <div
            className={`p-4 rounded-lg border ${
              exceedsPackageAtZero
                ? 'border-[#FECACA] bg-[#FEF2F2]'
                : 'border-[#E2E8F0] bg-[#F8FAFC]'
            }`}
          >
            <div className="text-[12.5px] text-[#64748B]">Sàn Hòa vốn &amp; Trần giảm giá</div>
            <div
              className={`font-mono text-[16px] font-bold mt-1 tabular-nums whitespace-nowrap ${
                exceedsPackageAtZero ? 'text-[#B91C1C]' : 'text-[#0B1F3A]'
              }`}
            >
              {formatVndCompact(sim.breakeven_floor_vnd)}
            </div>
            {exceedsPackageAtZero ? (
              <div className="text-[12px] font-medium text-[#B91C1C] mt-0.5 leading-snug">
                Không hòa vốn ở giá gói (thiếu {formatVndCompact(breakevenShortfall)})
              </div>
            ) : (
              <div className="text-[12px] text-[#475569] mt-0.5">
                Giảm tối đa: <strong>{formatMaxDiscount(sim.max_breakeven_discount_pct)}</strong> • Giữ biên{' '}
                {draft.target_margin_pct.toFixed(0)}%:{' '}
                <strong>{formatMaxDiscount(sim.max_target_margin_discount_pct)}</strong>
              </div>
            )}
          </div>
        </div>

        {/* Interactive Sensitivity Sliders */}
        <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#0B1F3A]">
              <SlidersHorizontal className="w-4 h-4 text-[#1D4ED8]" />
              <span>Kéo thử tỷ lệ giảm giá dự thầu &amp; điều kiện thanh toán (mô phỏng tức thì)</span>
            </div>
            {sim.is_below_breakeven && (
              <span className="px-2.5 py-1 rounded bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] font-mono text-[12px] font-bold">
                DƯỚI SÀN HÒA VỐN (LỖ THẦU)
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <div className="flex justify-between text-[13px] mb-1">
                <span className="text-[#334155] font-medium">Tỷ lệ giảm giá dự thầu</span>
                <span className="font-mono font-bold text-[#0B1F3A]">{draft.discount_pct.toFixed(1)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={25}
                step={0.5}
                value={draft.discount_pct}
                onChange={(e) =>
                  scheduleSimulate({ ...draft, discount_pct: parseFloat(e.target.value) })
                }
                className="w-full accent-[#0B1F3A]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[13px] mb-1">
                <span className="text-[#334155] font-medium">Tỷ lệ tạm ứng hợp đồng</span>
                <span className="font-mono font-bold text-[#0B1F3A]">{draft.advance_payment_pct.toFixed(0)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                step={5}
                value={draft.advance_payment_pct}
                onChange={(e) =>
                  scheduleSimulate({ ...draft, advance_payment_pct: parseFloat(e.target.value) })
                }
                className="w-full accent-[#0F766E]"
              />
            </div>

            <div>
              <div className="flex justify-between text-[13px] mb-1">
                <span className="text-[#334155] font-medium">Độ trễ thanh toán (ngày)</span>
                <span className="font-mono font-bold text-[#0B1F3A]">{draft.payment_lag_days} ngày</span>
              </div>
              <input
                type="range"
                min={15}
                max={120}
                step={15}
                value={draft.payment_lag_days}
                onChange={(e) =>
                  scheduleSimulate({ ...draft, payment_lag_days: parseInt(e.target.value, 10) })
                }
                className="w-full accent-[#D97706]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <div>
              <div className="flex justify-between items-center text-[13px] mb-1.5">
                <span className="text-[#334155] font-medium">Số nhân sự huy động</span>
                <span className="font-mono font-bold text-[#0B1F3A] tabular-nums">
                  {assignedTeamCount} nhân sự
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <input
                  type="range"
                  min={2}
                  max={20}
                  step={1}
                  value={Math.max(2, Math.min(20, assignedTeamCount))}
                  onChange={(e) =>
                    scheduleSimulate({
                      ...draft,
                      team_size: parseInt(e.target.value, 10),
                    })
                  }
                  aria-label="Số nhân sự huy động"
                  className="flex-1 accent-[#1D4ED8]"
                />
                <div className="inline-flex items-center rounded border border-[#CBD5E1] bg-[#FFFFFF] overflow-hidden shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      scheduleSimulate({
                        ...draft,
                        team_size: Math.max(2, assignedTeamCount - 1),
                      })
                    }
                    className="w-7 h-8 text-[14px] font-bold text-[#334155] hover:bg-[#F1F5F9]"
                    aria-label="Giảm 1 nhân sự"
                  >
                    −
                  </button>
                  <span className="w-8 text-center font-mono text-[13px] font-bold text-[#0B1F3A] tabular-nums">
                    {assignedTeamCount}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      scheduleSimulate({
                        ...draft,
                        team_size: Math.min(20, assignedTeamCount + 1),
                      })
                    }
                    className="w-7 h-8 text-[14px] font-bold text-[#334155] hover:bg-[#F1F5F9]"
                    aria-label="Tăng 1 nhân sự"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="block text-[13px] text-[#334155] font-medium mb-1">
                Chi phí trực tiếp / Thiết bị (ước tính)
              </label>
              <VndCurrencyInput
                value={draft.boq_direct_cost_vnd}
                onChange={(val) =>
                  scheduleSimulate({
                    ...draft,
                    boq_direct_cost_vnd: val,
                    boq_cost_is_estimated: false,
                  })
                }
                compact
              />
            </div>
          </div>

          {/* Cost Breakdown Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-[#E2E8F0] text-[13px]">
            <div>
              <span className="text-[#64748B]">Nhân sự (+BHXH {draft.overhead_bhxh_pct}%):</span>{' '}
              <strong className="font-mono text-[#0F172A] whitespace-nowrap">
                {formatVndCompact(sim.cost_personnel_vnd)}
              </strong>
            </div>
            <div>
              <span className="text-[#64748B]">Thiết bị / Triển khai:</span>{' '}
              <strong className="font-mono text-[#0F172A] whitespace-nowrap">
                {formatVndCompact(sim.cost_boq_vnd)}
              </strong>
            </div>
            <div>
              <span className="text-[#64748B]">Quản lý &amp; Bảo lãnh ({draft.admin_overhead_pct}%):</span>{' '}
              <strong className="font-mono text-[#0F172A] whitespace-nowrap">
                {formatVndCompact(sim.cost_admin_vnd)}
              </strong>
            </div>
            <div>
              <span className="text-[#64748B]">Chi phí lãi vốn (S-Curve):</span>{' '}
              <strong className="font-mono text-[#B91C1C] whitespace-nowrap">
                {formatVndCompact(sim.financing_cost_vnd)}
              </strong>
            </div>
          </div>
        </div>

        {/* Charts Row: S-Curve + Friedman/Gates Pricing Curve */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF]">
            <SCurveCashflowSVG
              series={sim.monthly_series}
              peakDeficitVnd={sim.peak_cash_deficit_vnd}
              peakDeficitMonth={sim.peak_deficit_month}
              financingCostVnd={sim.financing_cost_vnd}
            />
          </div>
          <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] flex flex-col justify-between gap-4">
            <PricingCurveSVG
              curve={sim.pricing_curve}
              activeDiscountPct={draft.discount_pct}
              maxBreakevenDiscountPct={sim.max_breakeven_discount_pct}
              maxTargetMarginDiscountPct={sim.max_target_margin_discount_pct}
            />

            {/* 3-Scenario Stress Test Table */}
            <div className="overflow-x-auto">
              <div className="text-[13px] font-semibold text-[#0B1F3A] mb-2">
                Stress Test 3 Kịch bản Lợi nhuận (Chống Winner&apos;s Curse)
              </div>
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                    <th className="py-1.5 pr-2">Kịch bản</th>
                    <th className="py-1.5 px-2 text-right">Lãi/Lỗ ròng</th>
                    <th className="py-1.5 px-2 text-right">Biên</th>
                    <th className="py-1.5 pl-2 text-right">Đánh giá</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {sim.scenarios.map((sc) => (
                    <tr key={sc.id}>
                      <td className="py-2 pr-2">
                        <div className="font-medium text-[#0F172A]">{sc.name}</div>
                        <div className="text-[11.5px] text-[#64748B] leading-snug mt-0.5">
                          {sc.description}
                        </div>
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono font-bold tabular-nums ${
                          sc.net_profit_vnd < 0 ? 'text-[#B91C1C]' : 'text-[#0F766E]'
                        }`}
                      >
                        {sc.net_profit_vnd >= 0 ? '+' : '-'}
                        {formatVndCompact(Math.abs(sc.net_profit_vnd))}
                      </td>
                      <td className="py-2 px-2 text-right font-mono tabular-nums">
                        {sc.net_margin_pct.toFixed(1)}%
                      </td>
                      <td className="py-2 pl-2 text-right">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[11px] font-bold border whitespace-nowrap ${
                            sc.status === 'AN TOÀN'
                              ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                              : sc.status === 'BIÊN MỎNG'
                                ? 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                                : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                          }`}
                        >
                          {sc.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 4: All Red & Yellow Risks */}
      <section
        ref={risksRef}
        id="radar-report-risks"
        className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-[17px] font-bold text-[#0F172A]">
            3. Danh sách Rủi ro (Cờ Đỏ &amp; Cờ Vàng)
          </h2>
          <div className="flex items-center gap-2 text-[13px]">
            <span className="px-2.5 py-0.5 rounded-full bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] font-semibold">
              {report.red_flags.length} Cờ Đỏ
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] font-semibold">
              {report.yellow_flags.length} Cờ Vàng
            </span>
          </div>
        </div>

        {report.red_flags.length === 0 && report.yellow_flags.length === 0 ? (
          <div className="p-4 rounded-md bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] text-[14px] flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span>Không phát hiện Cờ Đỏ hay Cờ Vàng rủi ro sơ bộ đối với gói thầu này.</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {report.red_flags.map((rf) => (
              <div
                key={rf.id}
                className="p-4 rounded-md bg-[#FEF2F2] border border-[#FECACA] space-y-1.5"
              >
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[#B91C1C]">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Cờ Đỏ: {rf.short_label}</span>
                </div>
                <p className="text-[13.5px] text-[#7F1D1D] leading-relaxed">{rf.detail}</p>
                <div className="font-mono text-[13px] leading-relaxed text-[#991B1B] bg-[#FFFFFF]/85 border border-[#FECACA] rounded px-3.5 py-2.5 whitespace-pre-wrap break-words">
                  {rf.formula}
                </div>
              </div>
            ))}

            {report.yellow_flags.map((yf) => (
              <div
                key={yf.id}
                className="p-4 rounded-md bg-[#FFFBEB] border border-[#FDE68A] space-y-1.5"
              >
                <div className="flex items-center gap-2 text-[14px] font-semibold text-[#B45309]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Cờ Vàng: {yf.short_label}</span>
                </div>
                <p className="text-[13.5px] text-[#78350F] leading-relaxed">{yf.detail}</p>
                <div className="font-mono text-[13px] leading-relaxed text-[#92400E] bg-[#FFFFFF]/85 border border-[#FDE68A] rounded px-3.5 py-2.5 whitespace-pre-wrap break-words">
                  {yf.formula}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* SECTION 5: Personnel Readiness Split for THIS Tender's Closing Date */}
      <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[17px] font-bold text-[#0F172A]">
              4. Bảng Phân bổ Nhân sự Khả dụng tại ngày đóng thầu ({t.closing_date || 'Chưa rõ'})
            </h2>
            <p className="text-[13.5px] text-[#64748B] mt-0.5">
              Tự động tách rõ nhân sự có thể huy động ngay và nhân sự đang bận dự án khác / hết hạn chứng chỉ.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setActiveView('personnel')}
            className="h-9 px-3.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[13px] font-semibold text-[#0B1F3A] inline-flex items-center gap-1.5"
          >
            <Users className="w-4 h-4 text-[#1D4ED8]" />
            <span>Điều phối Nhân sự &amp; Dự án</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Available Personnel */}
          <div className="rounded-lg border border-[#99F6E4] bg-[#F0FDFA]/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-[14.5px] font-bold text-[#0F766E] flex items-center gap-2">
                <CheckCircle2 className="w-4.5 h-4.5" />
                <span>Nhân sự Sẵn sàng ({report.available_personnel.length})</span>
              </div>
              <span className="text-[12px] text-[#0F766E] font-medium">Có thể huy động ngay</span>
            </div>

            {report.available_personnel.length === 0 ? (
              <div className="text-[13.5px] text-[#475569] py-2">
                Chưa có nhân sự nào thỏa mãn đồng thời rảnh lịch và còn hạn chứng chỉ tại ngày đóng thầu.
              </div>
            ) : (
              <div className="space-y-2">
                {report.available_personnel.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-md bg-[#FFFFFF] border border-[#CCFBF1] flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-semibold text-[#0F172A]">{p.full_name}</div>
                      <div className="text-[12.5px] text-[#475569]">{p.role || 'Chuyên gia'}</div>
                      <div className="font-mono text-[12.5px] font-semibold text-[#0B1F3A] mt-0.5 whitespace-nowrap tabular-nums">
                        {formatMonthlySalaryLabel(p.salary_vnd)}
                      </div>
                      {p.certificate_name && (
                        <div className="text-[12px] text-[#0F766E] mt-1">
                          Chứng chỉ: {p.certificate_name} (Hạn: {p.expiry_date || '—'})
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className="inline-block px-2 py-0.5 rounded bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] text-[11.5px] font-semibold whitespace-nowrap">
                        Sẵn sàng
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Busy or Ineligible Personnel */}
          <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2]/40 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="text-[14.5px] font-bold text-[#B91C1C] flex items-center gap-2">
                <AlertOctagon className="w-4.5 h-4.5" />
                <span>
                  Đang bận dự án khác / Hết hạn chứng chỉ ({report.busy_or_ineligible_personnel.length})
                </span>
              </div>
            </div>

            {report.busy_or_ineligible_personnel.length === 0 ? (
              <div className="text-[13.5px] text-[#0F766E] py-2">
                Không có nhân sự nào trùng lịch dự án hoặc hết hạn chứng chỉ cho gói thầu này.
              </div>
            ) : (
              <div className="space-y-2">
                {report.busy_or_ineligible_personnel.map((p) => (
                  <div
                    key={p.id}
                    className="p-3 rounded-md bg-[#FFFFFF] border border-[#FECACA] space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[14px] font-semibold text-[#0F172A]">{p.full_name}</div>
                        <div className="text-[12.5px] text-[#475569]">{p.role || 'Chuyên gia'}</div>
                      </div>
                      <div className="flex flex-wrap justify-end gap-1">
                        {p.busy_conflict_with_closing && (
                          <span className="px-2 py-0.5 rounded bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] text-[11px] font-semibold">
                            Đang bận {p.allocation_pct}%
                          </span>
                        )}
                        {p.cert_expired_before_closing && (
                          <span className="px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] text-[11px] font-semibold">
                            Hết hạn chứng chỉ
                          </span>
                        )}
                      </div>
                    </div>

                    {p.current_project && (
                      <div className="text-[12.5px] text-[#0B1F3A] flex items-center gap-1.5">
                        <Briefcase className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                        <span>
                          <strong>Dự án đang giữ:</strong> {p.current_project}
                          {p.busy_until ? ` (đến ${p.busy_until})` : ''}
                        </span>
                      </div>
                    )}

                    <div className="text-[12.5px] text-[#991B1B] leading-relaxed">{p.reason}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
