import React, { useEffect, useRef, useState } from 'react';
import {
  Radar,
  RefreshCw,
  Search,
  Plus,
  Building2,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  Info,
  BarChart3,
  UploadCloud,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { importRadarFileApi } from '../services/api';
import { RadarScoredTender } from '../types/bid';
import { RadarReportView } from '../components/RadarReportView';
import { formatVndCompact } from '../utils/exporters';
import { formatVndWords } from '../utils/currency';

type VerdictFilter = 'all' | 'GO' | 'CẢNH BÁO' | 'LIÊN DANH' | 'NO-GO';
type FlagFilter = 'all' | 'red_flags' | 'yellow_flags' | 'no_red_flags';
type SortOption = 'score_desc' | 'closing_asc' | 'price_desc' | 'newest';

function extractHHmm(iso: string): string {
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

function buildPageNumbers(current: number, total: number): (number | 'ellipsis')[] {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: (number | 'ellipsis')[] = [1];
  if (current > 3) pages.push('ellipsis');
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let p = start; p <= end; p++) {
    pages.push(p);
  }
  if (current < total - 2) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export const RadarView: React.FC = () => {
  const {
    radarFeed,
    radarQuery,
    isRadarLoading,
    isRadarSyncing,
    refreshRadar,
    syncRadarNow,
    lookupRadarTender,
    vault,
    setActiveView,
  } = useBidGuard();

  // Instant Report sub-view state (preserves exact page & filters underneath!)
  const [selectedReportBidCode, setSelectedReportBidCode] = useState<string | null>(null);
  const [reportScrollToRisks, setReportScrollToRisks] = useState<boolean>(false);

  // Local filter & pagination controls synced with server-side GET /api/radar/tenders
  const [searchInput, setSearchInput] = useState(radarQuery.q || '');
  const [scanDepthPages, setScanDepthPages] = useState<number>(8); // 6=60, 12=120, 20=200
  const [showLookupBox, setShowLookupBox] = useState(false);
  const [lookupInput, setLookupInput] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupFeedback, setLookupFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isImportingFile, setIsImportingFile] = useState(false);

  // Quick inline micro-flag preview expansion
  const [expandedBidCode, setExpandedBidCode] = useState<string | null>(null);

  const topAnchorRef = useRef<HTMLDivElement | null>(null);
  const searchDebounceRef = useRef<number | null>(null);

  // Debounced server-side search
  useEffect(() => {
    if (searchInput === (radarQuery.q || '')) return;
    if (searchDebounceRef.current) window.clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = window.setTimeout(() => {
      refreshRadar({ q: searchInput, page: 1 });
    }, 260);
    return () => {
      if (searchDebounceRef.current) window.clearTimeout(searchDebounceRef.current);
    };
  }, [searchInput, radarQuery.q, refreshRadar]);

  const applyFilter = (patch: {
    sector?: string;
    verdict?: VerdictFilter;
    flagFilter?: FlagFilter;
    sortBy?: SortOption;
    matchCompanySector?: boolean;
    pageSize?: number;
    page?: number;
  }) => {
    const nextPage = patch.page ?? 1;
    refreshRadar({ ...patch, page: nextPage });
    if (patch.page !== undefined && topAnchorRef.current) {
      topAnchorRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleSyncNow = async () => {
    setLookupFeedback(null);
    setSyncError(null);
    try {
      await syncRadarNow({
        keyword: searchInput.trim() || undefined,
        sector: radarQuery.sector && radarQuery.sector !== 'all' ? radarQuery.sector : undefined,
        maxPages: scanDepthPages,
        pageSize: radarQuery.pageSize || 15,
      });
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Không thể đồng bộ Radar.');
    }
  };

  const handleLookupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim()) return;
    setIsLookingUp(true);
    setLookupFeedback(null);
    setSyncError(null);
    try {
      const res = await lookupRadarTender(lookupInput.trim());
      setLookupFeedback({
        ok: true,
        text: `${res.sync_message} (${res.tender.bid_code})`,
      });
      setLookupInput('');
      setSelectedReportBidCode(res.tender.bid_code);
      setReportScrollToRisks(false);
    } catch (err) {
      setLookupFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Không thể tra cứu mã gói thầu.',
      });
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleImportRealEgpFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsImportingFile(true);
    setSyncError(null);
    setLookupFeedback(null);
    try {
      const feed = await importRadarFileApi(file);
      await refreshRadar({ page: 1 });
      setLookupFeedback({ ok: true, text: feed.sync_meta?.message || feed.sync_message });
    } catch (err) {
      setSyncError(
        err instanceof Error ? err.message : 'Không thể nhập tệp danh sách gói thầu từ e-GP.'
      );
    } finally {
      setIsImportingFile(false);
    }
  };

  const openInstantReport = (bidCode: string, jumpRisks = false) => {
    setSelectedReportBidCode(bidCode);
    setReportScrollToRisks(jumpRisks);
  };

  // Render full-page Instant Report when a tender is selected (zero contract auto-download!)
  if (selectedReportBidCode) {
    return (
      <RadarReportView
        bidCode={selectedReportBidCode}
        returnPage={radarFeed?.page || radarQuery.page || 1}
        scrollToRisks={reportScrollToRisks}
        onBack={() => {
          setSelectedReportBidCode(null);
          setReportScrollToRisks(false);
        }}
      />
    );
  }

  const items = radarFeed?.items || radarFeed?.tenders || [];
  const totalFiltered = radarFeed?.total ?? items.length;
  const currentPage = radarFeed?.page ?? 1;
  const pageSize = radarFeed?.page_size ?? (radarQuery.pageSize || 15);
  const totalPages = radarFeed?.total_pages ?? 1;
  const startIdx = totalFiltered === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const endIdx = Math.min(totalFiltered, currentPage * pageSize);

  const syncSrc = radarFeed?.sync_meta?.sync_source || radarFeed?.sync_source || 'sync_error';
  const isLiveEgp = syncSrc === 'live_egp';
  const isImportedReal = syncSrc === 'imported_real';
  const syncMsg = radarFeed?.sync_meta?.message || radarFeed?.sync_message || '';
  const lastSyncAt = radarFeed?.sync_meta?.last_synced_at || radarFeed?.last_synced_at || '';
  const isVaultEmpty =
    radarFeed?.vault_empty ?? (!vault.company_name && vault.engineers.length === 0);
  const summary = radarFeed?.summary;

  return (
    <div ref={topAnchorRef} className="max-w-[1280px] mx-auto px-6 py-6 space-y-5 pb-12">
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
                    isLiveEgp || isImportedReal
                      ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isLiveEgp || isImportedReal ? 'bg-[#0F766E]' : 'bg-[#D97706]'
                    }`}
                  />
                  <span>
                    {isLiveEgp
                      ? `Nguồn: e-GP Trực tiếp • Đồng bộ lúc ${extractHHmm(lastSyncAt)}`
                      : isImportedReal
                        ? `Nguồn: Tệp e-GP thật • Cập nhật lúc ${extractHHmm(lastSyncAt)}`
                        : syncSrc === 'cached_sync'
                          ? `Dữ liệu thật đã đồng bộ lúc ${extractHHmm(lastSyncAt)}`
                          : 'Chưa kết nối được cổng e-GP'}
                  </span>
                </span>
              )}
            </div>

            {radarFeed && !isLiveEgp && syncMsg && (
              <div className="mt-2.5 px-3 py-2 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[13px] text-[#92400E] flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#B45309]" />
                <span>{syncMsg}</span>
              </div>
            )}
          </div>

          {/* Scan-Depth Selector + Sync Now + Lookup */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => setShowLookupBox((v) => !v)}
              className="h-10 px-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13.5px] font-semibold text-[#0B1F3A] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-[#1D4ED8]" />
              <span>Tra cứu Mã E-TBMT</span>
            </button>

            <select
              aria-label="Độ sâu quét Radar"
              value={scanDepthPages}
              onChange={(e) => setScanDepthPages(Number(e.target.value))}
              className="h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] text-[13px] font-medium text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value={6}>Quét nhanh (60 gói)</option>
              <option value={8}>Quét tiêu chuẩn (80 gói)</option>
              <option value={12}>Quét mở rộng (120 gói)</option>
              <option value={20}>Quét sâu (200 gói)</option>
            </select>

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
                  <span>Nạp &amp; Xem Báo cáo ngay</span>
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

        {syncError && (
          <div className="px-3.5 py-2.5 rounded-md border bg-[#FEF2F2] border-[#FECACA] text-[13.5px] text-[#B91C1C] flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 shrink-0" />
            <span>{syncError}</span>
          </div>
        )}

        {/* Filter Row */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <div className="relative flex-1 min-w-[230px]">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm theo tên gói, chủ đầu tư, mã IB..., CNTT, y tế, hạ tầng..."
              className="w-full h-10 pl-9 pr-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>

          <select
            value={radarQuery.sector || 'all'}
            onChange={(e) => applyFilter({ sector: e.target.value })}
            className="h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[13.5px] font-medium text-[#334155] focus:outline-none focus:border-[#0B1F3A]"
          >
            <option value="all">Tất cả lĩnh vực</option>
            <option value="Hàng hóa">Hàng hóa</option>
            <option value="Phi tư vấn">Phi tư vấn</option>
            <option value="Tư vấn">Tư vấn</option>
            <option value="Xây lắp">Xây lắp</option>
          </select>

          <select
            value={radarQuery.verdict || 'all'}
            onChange={(e) => applyFilter({ verdict: e.target.value as VerdictFilter })}
            className="h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[13.5px] font-medium text-[#334155] focus:outline-none focus:border-[#0B1F3A]"
          >
            <option value="all">Tất cả khuyến nghị</option>
            <option value="GO">GO ({summary?.go_count ?? 0})</option>
            <option value="CẢNH BÁO">CẢNH BÁO ({summary?.warning_count ?? 0})</option>
            <option value="LIÊN DANH">LIÊN DANH ({summary?.jv_count ?? 0})</option>
            <option value="NO-GO">NO-GO ({summary?.nogo_count ?? 0})</option>
          </select>

          <select
            value={radarQuery.flagFilter || 'all'}
            onChange={(e) => applyFilter({ flagFilter: e.target.value as FlagFilter })}
            className="h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[13.5px] font-medium text-[#334155] focus:outline-none focus:border-[#0B1F3A]"
          >
            <option value="all">Tất cả cờ rủi ro</option>
            <option value="red_flags">Có Cờ Đỏ ({summary?.red_flag_tenders ?? 0})</option>
            <option value="yellow_flags">Có Cờ Vàng</option>
            <option value="no_red_flags">0 Cờ Đỏ (Sạch)</option>
          </select>

          <button
            type="button"
            onClick={() =>
              applyFilter({ matchCompanySector: !radarQuery.matchCompanySector })
            }
            className={`h-10 px-3.5 rounded-md border text-[13px] font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
              radarQuery.matchCompanySector
                ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                : 'bg-[#F8FAFC] text-[#0B1F3A] border-[#CBD5E1] hover:bg-[#F1F5F9]'
            }`}
            title="Lọc nhanh các gói thầu thuộc lĩnh vực kinh doanh cốt lõi đã khai báo trong Hồ sơ Năng lực"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                radarQuery.matchCompanySector ? 'bg-[#34D399]' : 'bg-[#94A3B8]'
              }`}
            />
            <span>
              {radarQuery.matchCompanySector
                ? 'Đang lọc: Đúng ngành công ty'
                : 'Chỉ hiện gói đúng ngành của công ty'}
            </span>
          </button>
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
              Chưa có Hồ sơ Năng lực &amp; Nhân sự — Tải file Excel hoặc nhập mới để tự động chấm điểm 0–100 &amp; tính giá vốn.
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
              •{' '}
              <span className="text-[#0F766E] font-medium">
                Bấm vào bất kỳ gói nào để xem Báo cáo Tương thích, Lợi nhuận S-Curve &amp; Rủi ro tức thì
              </span>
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

      {/* Top Count + Sort + Page Size Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div className="text-[13.5px] text-[#334155] font-medium">
          {totalFiltered > 0 ? (
            <>
              Hiển thị{' '}
              <strong className="font-mono text-[#0B1F3A] tabular-nums">
                {startIdx}–{endIdx}
              </strong>{' '}
              trên tổng{' '}
              <strong className="font-mono text-[#0B1F3A] tabular-nums">{totalFiltered}</strong>{' '}
              gói thầu
              {totalPages > 1 && (
                <span className="text-[#64748B]">
                  {' '}
                  (Trang {currentPage}/{totalPages})
                </span>
              )}
            </>
          ) : (
            <span>Không có gói thầu nào phù hợp bộ lọc</span>
          )}
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 text-[13px] text-[#64748B]">
            <span>Sắp xếp:</span>
            <select
              value={radarQuery.sortBy || 'score_desc'}
              onChange={(e) => applyFilter({ sortBy: e.target.value as SortOption })}
              className="h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[13px] font-medium text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value="score_desc">Hợp lý nhất</option>
              <option value="closing_asc">Sắp đóng thầu</option>
              <option value="price_desc">Giá gói lớn nhất</option>
              <option value="newest">Mới cập nhật</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 text-[13px] text-[#64748B]">
            <span>Hiển thị:</span>
            <select
              value={pageSize}
              onChange={(e) => applyFilter({ pageSize: Number(e.target.value), page: 1 })}
              className="h-9 px-2.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] font-mono text-[13px] font-medium text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            >
              <option value={10}>10 gói/trang</option>
              <option value={15}>15 gói/trang</option>
              <option value={25}>25 gói/trang</option>
              <option value={50}>50 gói/trang</option>
            </select>
          </div>
        </div>
      </div>

      {/* Tender Radar Cards List */}
      {isRadarLoading && !radarFeed ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-12 flex flex-col items-center justify-center gap-3 text-[#475569]">
          <Loader2 className="w-6 h-6 animate-spin text-[#0B1F3A]" />
          <div className="text-[14.5px] font-medium">
            Đang tải danh sách gói thầu từ Radar Quốc gia...
          </div>
        </div>
      ) : items.length === 0 ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-10 text-center space-y-4">
          <div className="text-[16px] font-semibold text-[#0F172A]">
            {syncSrc === 'sync_error' || (radarFeed?.total_count ?? 0) === 0
              ? 'Chưa tải được danh sách gói thầu thật từ muasamcong.mof.gov.vn'
              : 'Không có gói thầu nào khớp bộ lọc hiện tại'}
          </div>
          <div className="text-[13.5px] text-[#64748B] max-w-[640px] mx-auto leading-relaxed">
            {syncSrc === 'sync_error' && syncMsg
              ? syncMsg
              : 'Thử đổi từ khóa, bộ lọc khuyến nghị, bấm "Thử quét lại" hoặc nhập danh sách gói thầu thật (.xlsx / .csv) xuất từ cổng e-GP.'}
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              disabled={isRadarSyncing}
              onClick={handleSyncNow}
              className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2"
            >
              <RefreshCw className={`w-4 h-4 ${isRadarSyncing ? 'animate-spin' : ''}`} />
              <span>Thử quét lại</span>
            </button>

            <label className="h-10 px-4 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13.5px] font-semibold text-[#0B1F3A] inline-flex items-center gap-2 cursor-pointer">
              <input
                type="file"
                accept=".xlsx,.csv"
                disabled={isImportingFile}
                onChange={handleImportRealEgpFile}
                className="hidden"
              />
              {isImportingFile ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <UploadCloud className="w-4 h-4 text-[#0F766E]" />
              )}
              <span>Nhập danh sách gói thật (.xlsx / .csv từ e-GP)</span>
            </label>
          </div>
        </div>
      ) : (
        <div className={`space-y-3 transition-opacity ${isRadarLoading ? 'opacity-65' : 'opacity-100'}`}>
          {items.map((tender) => {
            const palette = getScorePalette(tender.suitability_score, tender.recommendation);
            const isExpanded = expandedBidCode === tender.bid_code;
            const hasAnyFlags = tender.red_flags.length > 0 || tender.yellow_flags.length > 0;

            return (
              <div
                key={tender.bid_code}
                className={`bg-[#FFFFFF] border rounded-lg transition-colors overflow-hidden ${
                  isExpanded
                    ? 'border-[#0B1F3A] shadow-sm'
                    : 'border-[#E2E8F0] hover:border-[#94A3B8]'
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
                    </div>

                    <button
                      type="button"
                      onClick={() => openInstantReport(tender.bid_code, false)}
                      className="text-left block text-[15px] font-semibold text-[#0F172A] hover:text-[#1D4ED8] leading-snug transition-colors"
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

                  {/* Right Score Column & Instant Report CTA */}
                  <div className="flex lg:flex-col items-center lg:items-end justify-between gap-3 shrink-0 lg:min-w-[235px]">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`px-3 py-1.5 rounded-md border ${palette.ringBg} ${palette.ringBorder} text-center min-w-[78px]`}
                      >
                        <div
                          className={`font-mono text-[18px] font-bold leading-none tabular-nums ${palette.scoreText}`}
                        >
                          {tender.suitability_score !== null ? tender.suitability_score : '—'}
                          <span className="text-[11px] font-medium opacity-75">/100</span>
                        </div>
                      </div>

                      {tender.recommendation ? (
                        <div className="flex flex-col items-end">
                          <span
                            className={`px-2.5 py-1 rounded text-[12px] font-bold border whitespace-nowrap ${palette.pillBg} ${palette.pillText} ${palette.pillBorder}`}
                          >
                            {tender.recommendation}
                          </span>
                          <span className="text-[11px] text-[#64748B] mt-0.5 whitespace-nowrap">
                            {tender.red_flags.length > 0
                              ? `Có ${tender.red_flags.length} cờ đỏ cần xử lý`
                              : tender.yellow_flags.length > 0
                                ? `Lưu ý ${tender.yellow_flags.length} cờ vàng`
                                : 'Đạt tiêu chí • 0 cờ đỏ'}
                          </span>
                        </div>
                      ) : (
                        <span className="px-2.5 py-1 rounded text-[12px] font-medium border bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0] whitespace-nowrap">
                          Chưa chấm điểm
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => openInstantReport(tender.bid_code, false)}
                      className="h-9 px-3.5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    >
                      <BarChart3 className="w-3.5 h-3.5" />
                      <span>Xem Báo cáo Tương thích &amp; Lợi nhuận</span>
                      <ArrowRight className="w-3.5 h-3.5" />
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
                        onClick={() => openInstantReport(tender.bid_code, false)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] text-[12.5px] font-medium"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>0 Cờ Đỏ / Cờ Vàng — Phù hợp năng lực hiện tại</span>
                      </button>
                    )}

                    {tender.suitability_score === null && (
                      <span className="text-[12.5px] text-[#64748B]">
                        Cập nhật Hồ sơ Năng lực để tự động chấm điểm và hiển thị Cờ Đỏ/Vàng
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
                      <span>{isExpanded ? 'Thu gọn' : 'Xem nhanh công thức'}</span>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Quick Inline Micro-Flag Preview Drawer */}
                {isExpanded && (
                  <div className="px-5 py-4 bg-[#FFFFFF] border-t border-[#E2E8F0] space-y-4">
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
                            <div className="font-mono text-[13px] leading-relaxed text-[#991B1B] bg-[#FFFFFF]/80 border border-[#FECACA] rounded px-3.5 py-2.5 whitespace-pre-wrap break-words">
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
                            <div className="font-mono text-[13px] leading-relaxed text-[#92400E] bg-[#FFFFFF]/80 border border-[#FDE68A] rounded px-3.5 py-2.5 whitespace-pre-wrap break-words">
                              {yf.formula}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="pt-2 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
                      <div className="text-[13px] text-[#475569] max-w-[640px]">
                        {tender.webform_summary}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => openInstantReport(tender.bid_code, true)}
                          className="h-9 px-3.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] text-[13px] font-semibold"
                        >
                          Mở mục Rủi ro trong Báo cáo
                        </button>
                        <button
                          type="button"
                          onClick={() => openInstantReport(tender.bid_code, false)}
                          className="h-9 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-1.5"
                        >
                          <span>Mở Báo cáo Tương thích, Lợi nhuận &amp; Nhân sự</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Clean Numbered Pagination Bar at Bottom */}
      {totalFiltered > 0 && (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-[13px] text-[#64748B]">
            Trang <strong className="font-mono text-[#0B1F3A]">{currentPage}</strong> /{' '}
            <strong className="font-mono text-[#0B1F3A]">{totalPages}</strong> • Tổng{' '}
            <strong className="font-mono text-[#0B1F3A]">{totalFiltered}</strong> gói thầu
          </div>

          <nav aria-label="Phân trang danh sách gói thầu" className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1 || isRadarLoading}
              onClick={() => applyFilter({ page: currentPage - 1 })}
              className="h-9 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] disabled:opacity-40 text-[13px] font-medium text-[#334155] inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Trước</span>
            </button>

            {buildPageNumbers(currentPage, totalPages).map((entry, idx) =>
              entry === 'ellipsis' ? (
                <span key={`el-${idx}`} className="px-2 text-[#64748B] select-none">
                  …
                </span>
              ) : (
                <button
                  key={entry}
                  type="button"
                  disabled={isRadarLoading}
                  onClick={() => applyFilter({ page: entry })}
                  className={`h-9 min-w-[36px] px-2.5 rounded-md font-mono text-[13.5px] font-semibold border transition-colors tabular-nums ${
                    entry === currentPage
                      ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                      : 'bg-[#FFFFFF] text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]'
                  }`}
                >
                  {entry}
                </button>
              )
            )}

            <button
              type="button"
              disabled={currentPage >= totalPages || isRadarLoading}
              onClick={() => applyFilter({ page: currentPage + 1 })}
              className="h-9 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] disabled:opacity-40 text-[13px] font-medium text-[#334155] inline-flex items-center gap-1"
            >
              <span>Sau</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </nav>
        </div>
      )}
    </div>
  );
};
