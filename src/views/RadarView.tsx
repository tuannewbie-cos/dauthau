import React, { useMemo, useState } from 'react';
import {
  Radar,
  RefreshCw,
  Search,
  Plus,
  Building2,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Clock,
  FileCheck2,
  ExternalLink,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Info,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { RadarScoredTender } from '../types/bid';
import { formatVndCompact } from '../utils/exporters';
import { formatVndWords } from '../utils/currency';

type ScoreFilter = 'all' | 'go' | 'red_flags' | 'consortium';
type PriceRangeFilter = 'all' | 'lt10' | '10_30' | '30_60' | 'gt60';

function extractHHmm(iso: string): string {
  const m = iso.match(/(\d{2}:\d{2})/);
  return m ? m[1] : iso;
}

function getScorePalette(score: number | null, rec: RadarScoredTender['recommendation']) {
  if (score === null) {
    return {
      ringBg: 'bg-[#F8FAFC]',
      ringBorder: 'border-[#CBD5E1]',
      scoreText: 'text-[#64748B]',
      pillBg: 'bg-[#F1F5F9]',
      pillText: 'text-[#475569]',
      pillBorder: 'border-[#E2E8F0]',
    };
  }
  if (rec === 'GO') {
    return {
      ringBg: 'bg-[#F0FDFA]',
      ringBorder: 'border-[#5EEAD4]',
      scoreText: 'text-[#0F766E]',
      pillBg: 'bg-[#F0FDFA]',
      pillText: 'text-[#0F766E]',
      pillBorder: 'border-[#99F6E4]',
    };
  }
  if (rec === 'LIÊN DANH') {
    return {
      ringBg: 'bg-[#EFF6FF]',
      ringBorder: 'border-[#93C5FD]',
      scoreText: 'text-[#0B1F3A]',
      pillBg: 'bg-[#EFF6FF]',
      pillText: 'text-[#1D4ED8]',
      pillBorder: 'border-[#BFDBFE]',
    };
  }
  if (rec === 'CẢNH BÁO') {
    return {
      ringBg: 'bg-[#FFFBEB]',
      ringBorder: 'border-[#FCD34D]',
      scoreText: 'text-[#B45309]',
      pillBg: 'bg-[#FFFBEB]',
      pillText: 'text-[#B45309]',
      pillBorder: 'border-[#FDE68A]',
    };
  }
  return {
    ringBg: 'bg-[#FEF2F2]',
    ringBorder: 'border-[#FCA5A5]',
    scoreText: 'text-[#B91C1C]',
    pillBg: 'bg-[#FEF2F2]',
    pillText: 'text-[#B91C1C]',
    pillBorder: 'border-[#FECACA]',
  };
}

export const RadarView: React.FC = () => {
  const {
    radarFeed,
    isRadarLoading,
    isRadarSyncing,
    syncRadarNow,
    lookupRadarTender,
    openRadarDeepAudit,
    vault,
    setActiveView,
  } = useBidGuard();

  const [searchText, setSearchText] = useState('');
  const [sectorFilter, setSectorFilter] = useState('all');
  const [priceFilter, setPriceFilter] = useState<PriceRangeFilter>('all');
  const [scoreFilter, setScoreFilter] = useState<ScoreFilter>('all');

  // Inline lookup by E-TBMT code or URL
  const [showLookupBox, setShowLookupBox] = useState(false);
  const [lookupInput, setLookupInput] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupFeedback, setLookupFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Expanded inline micro-flag detail drawer per bid_code
  const [expandedBidCode, setExpandedBidCode] = useState<string | null>(null);

  // Deep fetch progress state per bid_code
  const [openingBidCode, setOpeningBidCode] = useState<string | null>(null);
  const [openStepIndex, setOpenStepIndex] = useState<number>(0);
  const [openError, setOpenError] = useState<string | null>(null);

  const deepFetchStages = [
    'Đang tải thông tin gói thầu từ e-GP...',
    'Kiểm tra tệp đính kèm E-HSMT & BOQ...',
    'Chạy kiểm toán Python Rule Engine & S-Curve Tài chính...',
  ];

  const handleSyncNow = async () => {
    setLookupFeedback(null);
    setOpenError(null);
    try {
      await syncRadarNow({
        keyword: searchText.trim() || undefined,
        sector: sectorFilter !== 'all' ? sectorFilter : undefined,
      });
    } catch (err) {
      setOpenError(err instanceof Error ? err.message : 'Không thể đồng bộ Radar.');
    }
  };

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim()) return;
    setIsLookingUp(true);
    setLookupFeedback(null);
    setOpenError(null);
    try {
      const res = await lookupRadarTender(lookupInput.trim());
      setLookupFeedback({
        ok: true,
        text: `${res.sync_message} (${res.tender.bid_code})`,
      });
      setExpandedBidCode(res.tender.bid_code);
      setLookupInput('');
    } catch (err) {
      setLookupFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Không thể tra cứu mã gói thầu.',
      });
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleOpenDeepAudit = async (tender: RadarScoredTender) => {
    setOpeningBidCode(tender.bid_code);
    setOpenStepIndex(0);
    setOpenError(null);

    const t1 = window.setTimeout(() => setOpenStepIndex(1), 500);
    const t2 = window.setTimeout(() => setOpenStepIndex(2), 1150);

    try {
      await openRadarDeepAudit(tender.bid_code);
    } catch (err) {
      setOpenError(
        err instanceof Error
          ? err.message
          : `Không thể mở kiểm toán sâu cho gói ${tender.bid_code}.`
      );
    } finally {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      setOpeningBidCode(null);
      setOpenStepIndex(0);
    }
  };

  const filteredTenders = useMemo(() => {
    const items = radarFeed?.tenders || [];
    const q = searchText.trim().toLowerCase();

    return items.filter((t) => {
      if (q) {
        const hay = `${t.bid_code} ${t.package_name} ${t.procuring_entity} ${t.investor} ${t.location} ${t.sector}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (sectorFilter !== 'all' && t.sector !== sectorFilter) {
        return false;
      }
      const priceTy = (t.estimated_price_vnd || 0) / 1_000_000_000;
      if (priceFilter === 'lt10' && !(priceTy > 0 && priceTy < 10)) return false;
      if (priceFilter === '10_30' && !(priceTy >= 10 && priceTy <= 30)) return false;
      if (priceFilter === '30_60' && !(priceTy > 30 && priceTy <= 60)) return false;
      if (priceFilter === 'gt60' && !(priceTy > 60)) return false;

      if (scoreFilter === 'go' && (t.suitability_score === null || t.suitability_score < 75)) {
        return false;
      }
      if (scoreFilter === 'red_flags' && t.red_flags.length === 0) {
        return false;
      }
      if (scoreFilter === 'consortium' && t.recommendation !== 'LIÊN DANH') {
        return false;
      }
      return true;
    });
  }, [radarFeed?.tenders, searchText, sectorFilter, priceFilter, scoreFilter]);

  const isLiveEgp = radarFeed?.sync_source === 'live_egp';
  const isVaultEmpty = radarFeed?.vault_empty ?? (!vault.company_name && vault.engineers.length === 0);

  return (
    <div className="max-w-[1260px] mx-auto px-6 py-6 space-y-5">
      {/* Top Control Strip */}
      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-8 h-8 rounded-md bg-[#0B1F3A] text-[#FFFFFF] flex items-center justify-center shrink-0">
                <Radar className="w-4.5 h-4.5" strokeWidth={1.8} />
              </div>
              <h1 className="text-[20px] font-bold text-[#0F172A] tracking-[-0.015em]">
                Radar Quét Gói thầu Quốc gia
              </h1>

              {radarFeed && (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12.5px] font-medium border ${
                    isLiveEgp
                      ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isLiveEgp ? 'bg-[#0F766E]' : 'bg-[#D97706]'
                    }`}
                  />
                  <span>
                    Cập nhật lúc {extractHHmm(radarFeed.last_synced_at)} •{' '}
                    {isLiveEgp ? 'Nguồn: muasamcong.mof.gov.vn' : 'Bộ nhớ đồng bộ gần nhất'}
                  </span>
                </span>
              )}
            </div>

            {radarFeed && !isLiveEgp && radarFeed.sync_message && (
              <div className="mt-2.5 px-3 py-2 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[13px] text-[#92400E] flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
                <span>{radarFeed.sync_message}</span>
              </div>
            )}
          </div>

          {/* Primary Radar Action Buttons */}
          <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setShowLookupBox((v) => !v)}
              className="h-10 px-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13.5px] font-semibold text-[#0B1F3A] inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-[#1D4ED8]" />
              <span>Tra cứu theo Mã E-TBMT</span>
            </button>

            <button
              type="button"
              disabled={isRadarSyncing}
              onClick={handleSyncNow}
              className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#64748B] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-4 h-4 ${isRadarSyncing ? 'animate-spin' : ''}`} />
              <span>{isRadarSyncing ? 'Đang quét Radar...' : 'Quét Radar ngay'}</span>
            </button>
          </div>
        </div>

        {/* Inline E-TBMT Lookup Bar */}
        {showLookupBox && (
          <form
            onSubmit={handleLookupSubmit}
            className="p-3.5 rounded-md bg-[#F8FAFC] border border-[#CBD5E1] flex flex-wrap items-center gap-2.5"
          >
            <input
              type="text"
              value={lookupInput}
              onChange={(e) => setLookupInput(e.target.value)}
              placeholder="Dán mã E-TBMT (VD: IB2600640395) hoặc đường dẫn gói thầu trên muasamcong.mof.gov.vn..."
              className="flex-1 min-w-[260px] h-10 px-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] font-mono text-[13.5px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            />
            <button
              type="submit"
              disabled={isLookingUp || !lookupInput.trim()}
              className="h-10 px-4 rounded-md bg-[#0F766E] hover:bg-[#115E59] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2 whitespace-nowrap"
            >
              {isLookingUp ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang kéo dữ liệu...</span>
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  <span>Nạp gói thầu ngay</span>
                </>
              )}
            </button>
          </form>
        )}

        {lookupFeedback && (
          <div
            className={`px-3.5 py-2.5 rounded-md border text-[13.5px] flex items-center gap-2 ${
              lookupFeedback.ok
                ? 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            {lookupFeedback.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{lookupFeedback.text}</span>
          </div>
        )}

        {openError && (
          <div className="px-3.5 py-2.5 rounded-md border bg-[#FEF2F2] border-[#FECACA] text-[13.5px] text-[#B91C1C] flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 shrink-0" />
            <span>{openError}</span>
          </div>
        )}

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Tìm theo tên gói, chủ đầu tư, mã IB..., CNTT, y tế, hạ tầng..."
              className="w-full h-10 pl-9 pr-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>

          <select
            value={sectorFilter}
            onChange={(e) => setSectorFilter(e.target.value)}
            className="h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[13.5px] font-medium text-[#334155] focus:outline-none focus:border-[#0B1F3A]"
          >
            <option value="all">Tất cả lĩnh vực</option>
            <option value="Hàng hóa">Hàng hóa</option>
            <option value="Phi tư vấn">Phi tư vấn</option>
            <option value="Tư vấn">Tư vấn</option>
            <option value="Xây lắp">Xây lắp</option>
          </select>

          <select
            value={priceFilter}
            onChange={(e) => setPriceFilter(e.target.value as PriceRangeFilter)}
            className="h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[13.5px] font-medium text-[#334155] focus:outline-none focus:border-[#0B1F3A]"
          >
            <option value="all">Tất cả mức giá</option>
            <option value="lt10">Dưới 10 tỷ</option>
            <option value="10_30">10 tỷ – 30 tỷ</option>
            <option value="30_60">30 tỷ – 60 tỷ</option>
            <option value="gt60">Trên 60 tỷ</option>
          </select>

          <div className="inline-flex rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-0.5">
            {(
              [
                { id: 'all', label: 'Tất cả' },
                { id: 'go', label: 'Khả thi ≥ 75đ' },
                { id: 'red_flags', label: 'Có Cờ Đỏ' },
                { id: 'consortium', label: 'Cần Liên danh' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setScoreFilter(tab.id)}
                className={`px-3 py-1.5 rounded text-[13px] font-medium transition-colors whitespace-nowrap ${
                  scoreFilter === tab.id
                    ? 'bg-[#0B1F3A] text-[#FFFFFF]'
                    : 'text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Compact Vault Readiness Strip (1 line) */}
      <div
        className={`rounded-lg border px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 ${
          isVaultEmpty
            ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
            : 'bg-[#FFFFFF] border-[#E2E8F0] text-[#334155]'
        }`}
      >
        <div className="flex items-center gap-2.5 text-[13.5px] min-w-0">
          <Building2
            className={`w-4 h-4 shrink-0 ${isVaultEmpty ? 'text-[#B45309]' : 'text-[#0B1F3A]'}`}
          />
          {isVaultEmpty ? (
            <span className="font-medium">
              Nhập Hồ sơ Năng lực / Excel nhân sự để tự chấm điểm 0–100
            </span>
          ) : (
            <span className="truncate">
              <span className="text-[#64748B]">Hồ sơ đang đối chiếu:</span>{' '}
              <strong className="font-semibold text-[#0F172A]">
                {vault.company_name || 'Doanh nghiệp nội bộ'}
              </strong>{' '}
              •{' '}
              <span className="font-mono font-medium text-[#0B1F3A]">
                {vault.engineers.length} nhân sự
              </span>{' '}
              • <span className="text-[#0F766E] font-medium">Tự động chấm điểm 0–100 (0 LLM cost)</span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setActiveView('vault')}
          className="text-[13.5px] font-semibold text-[#1D4ED8] hover:text-[#0B1F3A] inline-flex items-center gap-1 whitespace-nowrap"
        >
          <span>Cập nhật Excel Nhân sự</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Deep Fetch Progress Banner when opening a tender */}
      {openingBidCode && (
        <div className="rounded-lg border border-[#BAE6FD] bg-[#F0F9FF] px-5 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Loader2 className="w-5 h-5 text-[#1D4ED8] animate-spin shrink-0" />
            <div className="min-w-0">
              <div className="text-[14.5px] font-semibold text-[#0B1F3A]">
                Đang mở Kiểm toán sâu cho gói <span className="font-mono">{openingBidCode}</span>
              </div>
              <div className="text-[13px] text-[#334155] mt-0.5">
                {deepFetchStages[openStepIndex]}
              </div>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-1.5 shrink-0">
            {deepFetchStages.map((_, idx) => (
              <span
                key={idx}
                className={`h-2 w-8 rounded-full transition-colors ${
                  idx <= openStepIndex ? 'bg-[#1D4ED8]' : 'bg-[#CBD5E1]'
                }`}
              />
            ))}
          </div>
        </div>
      )}

      {/* Tender Radar Cards List */}
      {isRadarLoading && !radarFeed ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-12 flex flex-col items-center justify-center gap-3 text-[#475569]">
          <Loader2 className="w-6 h-6 animate-spin text-[#0B1F3A]" />
          <div className="text-[14.5px] font-medium">
            Đang tải danh sách gói thầu từ Radar Quốc gia...
          </div>
        </div>
      ) : filteredTenders.length === 0 ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-10 text-center space-y-2">
          <div className="text-[15px] font-semibold text-[#0F172A]">
            Không có gói thầu nào khớp bộ lọc hiện tại
          </div>
          <div className="text-[13.5px] text-[#64748B]">
            Thử đổi từ khóa, chọn lại mức giá hoặc bấm &ldquo;+ Tra cứu theo Mã E-TBMT&rdquo; để kéo trực tiếp mã gói cụ thể.
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredTenders.map((tender) => {
            const palette = getScorePalette(tender.suitability_score, tender.recommendation);
            const isExpanded = expandedBidCode === tender.bid_code;
            const isOpeningThis = openingBidCode === tender.bid_code;
            const hasAnyFlags = tender.red_flags.length > 0 || tender.yellow_flags.length > 0;

            return (
              <div
                key={tender.bid_code}
                className={`bg-[#FFFFFF] border rounded-lg transition-colors overflow-hidden ${
                  isExpanded ? 'border-[#0B1F3A] shadow-sm' : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
                }`}
              >
                {/* Main Row */}
                <div className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  {/* Left / Main Info */}
                  <div className="flex-1 min-w-0 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[12.5px] font-semibold text-[#0B1F3A] bg-[#F1F5F9] border border-[#E2E8F0] px-2 py-0.5 rounded tabular-nums">
                        {tender.bid_code}
                      </span>
                      <span className="text-[12px] font-medium text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] px-2 py-0.5 rounded">
                        {tender.sector}
                      </span>
                      {tender.location && (
                        <span className="text-[12px] text-[#64748B]">{tender.location}</span>
                      )}
                      {tender.existing_run_id && (
                        <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#0F766E] bg-[#F0FDFA] border border-[#99F6E4] px-2 py-0.5 rounded">
                          <FileCheck2 className="w-3.5 h-3.5" />
                          Đã kiểm toán sâu
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handleOpenDeepAudit(tender)}
                      disabled={Boolean(openingBidCode)}
                      className="text-left block text-[15px] font-semibold text-[#0F172A] hover:text-[#1D4ED8] leading-snug transition-colors disabled:opacity-60"
                    >
                      {tender.package_name}
                    </button>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-[#475569]">
                      <span className="truncate max-w-[420px]">
                        <strong className="font-medium text-[#64748B]">Bên mời thầu:</strong>{' '}
                        {tender.procuring_entity || 'Chưa công bố'}
                      </span>

                      <span className="font-mono font-semibold text-[#0B1F3A] tabular-nums">
                        {tender.estimated_price_vnd
                          ? `${formatVndCompact(tender.estimated_price_vnd)} (${formatVndWords(tender.estimated_price_vnd).replace(/ đồng$/, '')})`
                          : 'Chưa công bố giá'}
                      </span>

                      {tender.contract_type && (
                        <span>
                          {tender.contract_type}
                          {tender.duration_months ? ` • ${tender.duration_months} tháng` : ''}
                        </span>
                      )}

                      {tender.closing_date && (
                        <span
                          className={`inline-flex items-center gap-1 font-mono text-[12.5px] tabular-nums ${
                            tender.days_remaining !== null && tender.days_remaining < 5
                              ? 'text-[#B45309] font-semibold'
                              : 'text-[#475569]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Đóng thầu: {tender.closing_date}
                            {tender.days_remaining !== null
                              ? tender.days_remaining >= 0
                                ? ` (Còn ${tender.days_remaining} ngày)`
                                : ` (Quá hạn ${Math.abs(tender.days_remaining)} ngày)`
                              : ''}
                          </span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right Score Column & Action */}
                  <div className="flex lg:flex-col items-center lg:items-end justify-between gap-3 shrink-0 lg:min-w-[215px]">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`px-3 py-1.5 rounded-md border ${palette.ringBg} ${palette.ringBorder} text-center min-w-[78px]`}
                      >
                        <div className={`font-mono text-[18px] font-bold leading-none tabular-nums ${palette.scoreText}`}>
                          {tender.suitability_score !== null ? tender.suitability_score : '—'}
                          <span className="text-[11px] font-medium opacity-75">/100</span>
                        </div>
                      </div>

                      {tender.recommendation ? (
                        <span
                          className={`px-2.5 py-1 rounded text-[12px] font-bold border whitespace-nowrap ${palette.pillBg} ${palette.pillText} ${palette.pillBorder}`}
                        >
                          {tender.recommendation}
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded text-[12px] font-medium border bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0] whitespace-nowrap">
                          Chưa chấm điểm
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(openingBidCode)}
                      onClick={() => handleOpenDeepAudit(tender)}
                      className="h-9 px-3.5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      {isOpeningThis ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Đang mở...</span>
                        </>
                      ) : (
                        <>
                          <span>
                            {tender.existing_run_id
                              ? 'Mở kết quả Kiểm toán'
                              : 'Tải hồ sơ & Kiểm toán sâu'}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Bottom Micro-Flag Strip */}
                <div className="px-4 sm:px-5 py-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {tender.red_flags.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedBidCode(isExpanded ? null : tender.bid_code)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FEF2F2] hover:bg-[#FEE2E2] border border-[#FECACA] text-[#B91C1C] text-[12.5px] font-medium transition-colors text-left"
                      >
                        <span className="w-2 h-2 rounded-full bg-[#DC2626] shrink-0" />
                        <span>
                          <strong>{tender.red_flags.length} Cờ Đỏ:</strong>{' '}
                          {tender.red_flags.map((f) => f.short_label).join(', ')}
                        </span>
                      </button>
                    )}

                    {tender.yellow_flags.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedBidCode(isExpanded ? null : tender.bid_code)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#FFFBEB] hover:bg-[#FEF3C7] border border-[#FDE68A] text-[#B45309] text-[12.5px] font-medium transition-colors text-left"
                      >
                        <span className="w-2 h-2 rounded-full bg-[#D97706] shrink-0" />
                        <span>
                          <strong>{tender.yellow_flags.length} Cờ Vàng:</strong>{' '}
                          {tender.yellow_flags.map((f) => f.short_label).join(', ')}
                        </span>
                      </button>
                    )}

                    {!hasAnyFlags && tender.suitability_score !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedBidCode(isExpanded ? null : tender.bid_code)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] text-[12.5px] font-medium"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>0 Cờ Đỏ / Cờ Vàng — Phù hợp năng lực hiện tại</span>
                      </button>
                    )}

                    {tender.suitability_score === null && (
                      <span className="text-[12.5px] text-[#64748B]">
                        Bấm &ldquo;Cập nhật Excel Nhân sự&rdquo; để kích hoạt chấm điểm tự động và Cờ Đỏ/Vàng
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {tender.official_portal_url && (
                      <a
                        href={tender.official_portal_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[12.5px] font-medium text-[#475569] hover:text-[#0B1F3A] inline-flex items-center gap-1"
                      >
                        <span>e-GP</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedBidCode(isExpanded ? null : tender.bid_code)
                      }
                      className="text-[12.5px] font-semibold text-[#0B1F3A] hover:text-[#1D4ED8] inline-flex items-center gap-1"
                    >
                      <span>{isExpanded ? 'Thu gọn chi tiết' : 'Xem công thức đối chiếu'}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Expandable Inline Micro-Flag Formula & Action Drawer */}
                {isExpanded && (
                  <div className="px-5 py-4 bg-[#FFFFFF] border-t border-[#E2E8F0] space-y-4">
                    {/* Score Breakdown Pills */}
                    {tender.suitability_score !== null && (
                      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                        <span className="font-semibold text-[#334155]">Cơ cấu điểm (100đ):</span>
                        <span className="font-mono px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]">
                          Doanh thu: {tender.score_breakdown.revenue ?? 0}/30
                        </span>
                        <span className="font-mono px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]">
                          Vốn/Overtrading: {tender.score_breakdown.net_finance ?? 0}/25
                        </span>
                        <span className="font-mono px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]">
                          HĐ tương tự: {tender.score_breakdown.similar_contracts ?? 0}/20
                        </span>
                        <span className="font-mono px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]">
                          Nhân sự: {tender.score_breakdown.personnel ?? 0}/15
                        </span>
                        <span className="font-mono px-2 py-0.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]">
                          Tiến độ/HĐ: {tender.score_breakdown.timeline_contract ?? 0}/10
                        </span>
                      </div>
                    )}

                    {/* Detailed Red & Yellow Flags with Pure Python Formulas */}
                    {(tender.red_flags.length > 0 || tender.yellow_flags.length > 0) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {tender.red_flags.map((rf) => (
                          <div
                            key={rf.id}
                            className="p-3.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] space-y-1.5"
                          >
                            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#B91C1C]">
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                              <span>Cờ Đỏ: {rf.short_label}</span>
                            </div>
                            <p className="text-[13px] text-[#7F1D1D] leading-relaxed">
                              {rf.detail}
                            </p>
                            <div className="font-mono text-[12px] text-[#991B1B] bg-[#FFFFFF]/80 border border-[#FECACA] rounded px-2.5 py-1.5 break-words">
                              {rf.formula}
                            </div>
                          </div>
                        ))}

                        {tender.yellow_flags.map((yf) => (
                          <div
                            key={yf.id}
                            className="p-3.5 rounded-md bg-[#FFFBEB] border border-[#FDE68A] space-y-1.5"
                          >
                            <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[#B45309]">
                              <AlertTriangle className="w-4 h-4 shrink-0" />
                              <span>Cờ Vàng: {yf.short_label}</span>
                            </div>
                            <p className="text-[13px] text-[#78350F] leading-relaxed">
                              {yf.detail}
                            </p>
                            <div className="font-mono text-[12px] text-[#92400E] bg-[#FFFFFF]/80 border border-[#FDE68A] rounded px-2.5 py-1.5 break-words">
                              {yf.formula}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Bottom Action Strip inside Drawer */}
                    <div className="pt-2 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
                      <div className="text-[13px] text-[#475569] max-w-[640px]">
                        {tender.webform_summary ||
                          'Nhấn nút bên phải để tải dữ liệu chi tiết E-TBMT/E-HSMT và mở bảng Kiểm toán sâu + S-Curve P&L.'}
                      </div>

                      <button
                        type="button"
                        disabled={Boolean(openingBidCode)}
                        onClick={() => handleOpenDeepAudit(tender)}
                        className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        {isOpeningThis ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Đang nạp & Kiểm toán...</span>
                          </>
                        ) : (
                          <>
                            <span>Tải E-HSMT, BOQ &amp; Mở Kiểm toán sâu</span>
                            <ArrowRight className="w-4 h-4" />
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
