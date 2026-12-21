import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertOctagon,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Search,
  Users,
  X,
} from 'lucide-react';
import { RadarReportPersonnelItem } from '../types/bid';

export interface RadarPersonnelSectionProps {
  bidCode: string;
  closingDate?: string;
  availablePersonnel: RadarReportPersonnelItem[];
  busyOrIneligiblePersonnel: RadarReportPersonnelItem[];
  onManagePersonnel: () => void;
}

type RedSubFilter = 'all' | 'busy' | 'expired';
type ModalTab = 'available' | 'busy';
type SortMode = 'default' | 'salary_desc' | 'name_asc';

interface IndexedPersonnel {
  item: RadarReportPersonnelItem;
  searchKey: string;
  nameSortKey: string;
}

const PREVIEW_LIMIT = 5;
const MODAL_PAGE_SIZE = 15;

/**
 * Vietnamese accent-insensitive normalizer so typing "ngan" matches "Đỗ Hoài Ngân".
 */
function normalizeVi(input?: string | null): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function matchesQuery(searchKey: string, queryTokens: string[]): boolean {
  if (queryTokens.length === 0) return true;
  for (let i = 0; i < queryTokens.length; i += 1) {
    if (!searchKey.includes(queryTokens[i])) return false;
  }
  return true;
}

function tokenizeQuery(raw: string): string[] {
  const norm = normalizeVi(raw);
  if (!norm) return [];
  return norm.split(/\s+/).filter(Boolean);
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

function formatPctVi(count: number, total: number): string {
  if (total <= 0 || count <= 0) return '0%';
  const pct = (count / total) * 100;
  if (pct >= 100) return '100%';
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

function formatCount(n: number): string {
  return n.toLocaleString('vi-VN');
}

export const RadarPersonnelSection: React.FC<RadarPersonnelSectionProps> = ({
  bidCode,
  closingDate,
  availablePersonnel,
  busyOrIneligiblePersonnel,
  onManagePersonnel,
}) => {
  // Both summary cards are strictly collapsed by default (0 employee cards rendered initially)
  const [greenOpen, setGreenOpen] = useState(false);
  const [redOpen, setRedOpen] = useState(false);

  // Per-card live preview search & Red sub-filter
  const [greenSearch, setGreenSearch] = useState('');
  const [redSearch, setRedSearch] = useState('');
  const [redSubFilter, setRedSubFilter] = useState<RedSubFilter>('all');

  // Full-View Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<ModalTab>('available');
  const [modalSearch, setModalSearch] = useState('');
  const [modalRedFilter, setModalRedFilter] = useState<RedSubFilter>('all');
  const [modalSort, setModalSort] = useState<SortMode>('default');
  const [modalPage, setModalPage] = useState(1);

  const modalScrollRef = useRef<HTMLDivElement | null>(null);

  // Reset UI states whenever the user switches to a different tender report
  useEffect(() => {
    setGreenOpen(false);
    setRedOpen(false);
    setGreenSearch('');
    setRedSearch('');
    setRedSubFilter('all');
    setModalOpen(false);
    setModalSearch('');
    setModalRedFilter('all');
    setModalSort('default');
    setModalPage(1);
  }, [bidCode]);

  // Close Full-View Modal on Escape key
  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  // Reset pagination whenever modal tab/search/filter/sort changes
  useEffect(() => {
    setModalPage(1);
  }, [modalTab, modalSearch, modalRedFilter, modalSort]);

  // Scroll modal list to top on page or tab switch
  useEffect(() => {
    if (modalOpen && modalScrollRef.current) {
      modalScrollRef.current.scrollTop = 0;
    }
  }, [modalOpen, modalPage, modalTab]);

  // Pre-compute normalized search haystacks once per personnel array (500–2,000+ staff ready)
  const indexedAvailable = useMemo<IndexedPersonnel[]>(() => {
    return availablePersonnel.map((item) => ({
      item,
      searchKey: normalizeVi(
        [item.full_name, item.role, item.certificate_name, item.expiry_date]
          .filter(Boolean)
          .join(' ')
      ),
      nameSortKey: item.full_name || '',
    }));
  }, [availablePersonnel]);

  const indexedBusy = useMemo<IndexedPersonnel[]>(() => {
    return busyOrIneligiblePersonnel.map((item) => ({
      item,
      searchKey: normalizeVi(
        [
          item.full_name,
          item.role,
          item.current_project,
          item.project_code,
          item.certificate_name,
          item.expiry_date,
          item.reason,
        ]
          .filter(Boolean)
          .join(' ')
      ),
      nameSortKey: item.full_name || '',
    }));
  }, [busyOrIneligiblePersonnel]);

  // Exact counts & percentages
  const totalCount = availablePersonnel.length + busyOrIneligiblePersonnel.length;
  const greenPctNum = totalCount > 0 ? (availablePersonnel.length / totalCount) * 100 : 0;
  const redPctNum = totalCount > 0 ? (busyOrIneligiblePersonnel.length / totalCount) * 100 : 0;
  const greenPctLabel = formatPctVi(availablePersonnel.length, totalCount);
  const redPctLabel = formatPctVi(busyOrIneligiblePersonnel.length, totalCount);

  const { busyCount, expiredCount } = useMemo(() => {
    let busy = 0;
    let expired = 0;
    for (let i = 0; i < busyOrIneligiblePersonnel.length; i += 1) {
      const p = busyOrIneligiblePersonnel[i];
      if (p.busy_conflict_with_closing) busy += 1;
      if (p.cert_expired_before_closing) expired += 1;
    }
    return { busyCount: busy, expiredCount: expired };
  }, [busyOrIneligiblePersonnel]);

  // Filtered lists for inline 5-sample previews (search runs across entire list)
  const greenPreviewFiltered = useMemo(() => {
    if (!greenOpen) return [];
    const tokens = tokenizeQuery(greenSearch);
    if (tokens.length === 0) return availablePersonnel;
    return indexedAvailable
      .filter((entry) => matchesQuery(entry.searchKey, tokens))
      .map((entry) => entry.item);
  }, [greenOpen, greenSearch, availablePersonnel, indexedAvailable]);

  const greenPreviewSlice = useMemo(
    () => greenPreviewFiltered.slice(0, PREVIEW_LIMIT),
    [greenPreviewFiltered]
  );

  const redPreviewFiltered = useMemo(() => {
    if (!redOpen) return [];
    const tokens = tokenizeQuery(redSearch);
    return indexedBusy
      .filter((entry) => {
        if (redSubFilter === 'busy' && !entry.item.busy_conflict_with_closing) return false;
        if (redSubFilter === 'expired' && !entry.item.cert_expired_before_closing) return false;
        return matchesQuery(entry.searchKey, tokens);
      })
      .map((entry) => entry.item);
  }, [redOpen, redSearch, redSubFilter, indexedBusy]);

  const redPreviewSlice = useMemo(
    () => redPreviewFiltered.slice(0, PREVIEW_LIMIT),
    [redPreviewFiltered]
  );

  // Full-View Modal filtered, sorted, and strictly paginated list
  const modalFilteredList = useMemo(() => {
    if (!modalOpen) return [];
    const tokens = tokenizeQuery(modalSearch);
    const source = modalTab === 'available' ? indexedAvailable : indexedBusy;

    const matched = source.filter((entry) => {
      if (modalTab === 'busy') {
        if (modalRedFilter === 'busy' && !entry.item.busy_conflict_with_closing) return false;
        if (modalRedFilter === 'expired' && !entry.item.cert_expired_before_closing) return false;
      }
      return matchesQuery(entry.searchKey, tokens);
    });

    if (modalSort === 'salary_desc') {
      return [...matched]
        .sort((a, b) => (b.item.salary_vnd || 0) - (a.item.salary_vnd || 0))
        .map((e) => e.item);
    }
    if (modalSort === 'name_asc') {
      return [...matched]
        .sort((a, b) => a.nameSortKey.localeCompare(b.nameSortKey, 'vi'))
        .map((e) => e.item);
    }
    return matched.map((e) => e.item);
  }, [modalOpen, modalTab, modalSearch, modalRedFilter, modalSort, indexedAvailable, indexedBusy]);

  const modalTotalPages = Math.max(1, Math.ceil(modalFilteredList.length / MODAL_PAGE_SIZE));
  const safeModalPage = Math.min(modalPage, modalTotalPages);

  const modalPagedItems = useMemo(() => {
    const start = (safeModalPage - 1) * MODAL_PAGE_SIZE;
    return modalFilteredList.slice(start, start + MODAL_PAGE_SIZE);
  }, [modalFilteredList, safeModalPage]);

  const modalStartIdx =
    modalFilteredList.length === 0 ? 0 : (safeModalPage - 1) * MODAL_PAGE_SIZE + 1;
  const modalEndIdx = Math.min(safeModalPage * MODAL_PAGE_SIZE, modalFilteredList.length);

  const openFullModal = (tab: ModalTab) => {
    setModalTab(tab);
    setModalSearch(tab === 'available' ? greenSearch : redSearch);
    setModalRedFilter(tab === 'busy' ? redSubFilter : 'all');
    setModalSort('default');
    setModalPage(1);
    setModalOpen(true);
  };

  const greenIsFiltered = greenSearch.trim().length > 0;
  const redIsFiltered = redSearch.trim().length > 0 || redSubFilter !== 'all';

  return (
    <section className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 space-y-4">
      {/* Existing Section 4 Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-bold text-[#0F172A]">
            4. Bảng Phân bổ Nhân sự Khả dụng tại ngày đóng thầu ({closingDate || 'Chưa rõ'})
          </h2>
          <p className="text-[13.5px] text-[#64748B] mt-0.5">
            Tự động tách rõ nhân sự có thể huy động ngay và nhân sự đang bận dự án khác / hết hạn
            chứng chỉ.
          </p>
        </div>

        <button
          type="button"
          onClick={onManagePersonnel}
          className="h-9 px-3.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[13px] font-semibold text-[#0B1F3A] inline-flex items-center gap-1.5 transition-colors"
        >
          <Users className="w-4 h-4 text-[#1D4ED8]" />
          <span>Điều phối Nhân sự &amp; Dự án</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Slim Subtle Ratio Bar (Green % vs Red %) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[12px] text-[#64748B] tabular-nums">
          <span>
            Tổng nhân sự đối chiếu:{' '}
            <strong className="text-[#0F172A]">{formatCount(totalCount)}</strong> nhân sự
          </span>
          <span className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              Sẵn sàng {greenPctLabel}
            </span>
            <span className="text-slate-300">•</span>
            <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
              <span className="w-2 h-2 rounded-full bg-rose-400" />
              Bận / Hết hạn {redPctLabel}
            </span>
          </span>
        </div>
        <div
          className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex"
          role="img"
          aria-label={`Tỷ lệ nhân sự: ${greenPctLabel} sẵn sàng, ${redPctLabel} đang bận hoặc hết hạn chứng chỉ`}
        >
          {greenPctNum > 0 && (
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${greenPctNum}%` }}
            />
          )}
          {redPctNum > 0 && (
            <div
              className="h-full bg-rose-400 transition-all duration-300"
              style={{ width: `${redPctNum}%` }}
            />
          )}
        </div>
      </div>

      {/* 2 Side-by-Side Clickable Summary Cards (Collapsed by Default) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* GREEN SUMMARY CARD: Available Personnel */}
        <div
          className={`rounded-xl border transition-colors ${
            greenOpen
              ? 'border-emerald-300 bg-emerald-50/40 shadow-sm'
              : 'border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50'
          }`}
        >
          <button
            type="button"
            onClick={() => setGreenOpen((prev) => !prev)}
            aria-expanded={greenOpen}
            className="w-full text-left p-4 sm:p-5 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span className="text-[15px] font-bold text-emerald-950 truncate">
                  Nhân sự Sẵn sàng
                </span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 text-[12.5px] font-bold tabular-nums shrink-0">
                {greenPctLabel}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-[32px] leading-none font-extrabold text-emerald-700 tabular-nums">
                {formatCount(availablePersonnel.length)}
              </span>
              <span className="text-[13.5px] font-medium text-emerald-900/70 tabular-nums">
                / {formatCount(totalCount)} nhân sự
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap pt-2.5 border-t border-emerald-200/70">
              <span className="text-[12.5px] font-medium text-emerald-800">
                Có thể huy động ngay
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/90 text-emerald-700 border border-emerald-200 text-[12.5px] font-semibold">
                {greenOpen ? (
                  <>
                    <span>Thu gọn</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    <span>Bấm xem 5 mẫu</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            </div>
          </button>

          {/* Expanded 5-Sample Drawer (Mounted ONLY when greenOpen === true) */}
          {greenOpen && (
            <div className="px-4 pb-4 pt-1 border-t border-emerald-200/80 space-y-3">
              {/* Instant Search Input */}
              <div className="relative mt-2">
                <Search className="w-4 h-4 text-emerald-600/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={greenSearch}
                  onChange={(e) => setGreenSearch(e.target.value)}
                  placeholder="Tìm theo tên, chức danh, chứng chỉ..."
                  aria-label="Tìm kiếm nhân sự sẵn sàng"
                  className="w-full h-9 pl-9 pr-8 rounded-lg border border-emerald-200 bg-white text-[13px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
                />
                {greenSearch && (
                  <button
                    type="button"
                    onClick={() => setGreenSearch('')}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Strictly 5 Sample Cards */}
              {availablePersonnel.length === 0 ? (
                <div className="p-4 rounded-lg bg-white border border-emerald-100 text-[13px] text-[#475569] text-center">
                  Chưa có nhân sự nào thỏa mãn đồng thời rảnh lịch và còn hạn chứng chỉ tại ngày
                  đóng thầu.
                </div>
              ) : greenPreviewSlice.length === 0 ? (
                <div className="p-4 rounded-lg bg-white border border-emerald-100 text-center space-y-2">
                  <div className="text-[13px] text-[#475569]">
                    Không tìm thấy nhân sự phù hợp với &ldquo;{greenSearch.trim()}&rdquo;.
                  </div>
                  <button
                    type="button"
                    onClick={() => setGreenSearch('')}
                    className="text-[12.5px] font-semibold text-emerald-700 hover:underline"
                  >
                    Xóa từ khóa tìm kiếm
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {greenPreviewSlice.map((p) => (
                    <div
                      key={p.id}
                      className="p-3 rounded-lg bg-white border border-emerald-100 hover:border-emerald-200 transition-colors flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13.5px] font-semibold text-[#0F172A] truncate">
                            {p.full_name}
                          </span>
                          <span className="text-[12px] text-[#64748B]">•</span>
                          <span className="text-[12px] text-[#475569] truncate">
                            {p.role || 'Chuyên gia'}
                          </span>
                        </div>
                        <div className="font-mono text-[12px] font-semibold text-[#0B1F3A] tabular-nums">
                          {formatMonthlySalaryLabel(p.salary_vnd)}
                        </div>
                        {p.certificate_name && (
                          <div className="text-[11.5px] text-emerald-700 truncate">
                            CC: {p.certificate_name} (Hạn: {p.expiry_date || '—'})
                          </div>
                        )}
                      </div>
                      <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold whitespace-nowrap shrink-0">
                        Sẵn sàng
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Footer Action Bar */}
              <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-emerald-200/70">
                <span className="text-[12px] text-[#475569] tabular-nums">
                  {greenIsFiltered
                    ? `Hiển thị ${formatCount(greenPreviewSlice.length)} / ${formatCount(greenPreviewFiltered.length)} kết quả phù hợp`
                    : `Đang hiển thị ${formatCount(greenPreviewSlice.length)} / ${formatCount(availablePersonnel.length)} nhân sự`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGreenOpen(false)}
                    className="h-8 px-2.5 rounded-md border border-emerald-200 bg-white hover:bg-emerald-50 text-[12px] font-medium text-emerald-800 inline-flex items-center gap-1 transition-colors"
                  >
                    <span>Thu gọn</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  {availablePersonnel.length > 0 && (
                    <button
                      type="button"
                      onClick={() => openFullModal('available')}
                      className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold inline-flex items-center gap-1 transition-colors shadow-sm"
                    >
                      <span>
                        {greenIsFiltered
                          ? `Xem tất cả ${formatCount(greenPreviewFiltered.length)} kết quả`
                          : `Xem toàn bộ (${formatCount(availablePersonnel.length)} người)`}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* RED SUMMARY CARD: Busy / Expired Cert Personnel */}
        <div
          className={`rounded-xl border transition-colors ${
            redOpen
              ? 'border-rose-300 bg-rose-50/40 shadow-sm'
              : 'border-rose-200 bg-rose-50/50 hover:bg-rose-50'
          }`}
        >
          <button
            type="button"
            onClick={() => setRedOpen((prev) => !prev)}
            aria-expanded={redOpen}
            className="w-full text-left p-4 sm:p-5 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertOctagon className="w-5 h-5 text-rose-600 shrink-0" />
                <span className="text-[15px] font-bold text-rose-950 truncate">
                  Đang bận / Hết hạn chứng chỉ
                </span>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[12.5px] font-bold tabular-nums shrink-0">
                {redPctLabel}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-[32px] leading-none font-extrabold text-rose-700 tabular-nums">
                {formatCount(busyOrIneligiblePersonnel.length)}
              </span>
              <span className="text-[13.5px] font-medium text-rose-900/70 tabular-nums">
                / {formatCount(totalCount)} nhân sự
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 flex-wrap pt-2.5 border-t border-rose-200/70">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11.5px] font-semibold tabular-nums">
                  {formatCount(busyCount)} đang bận
                </span>
                <span className="text-rose-300 text-[12px]">•</span>
                <span className="px-2 py-0.5 rounded-full bg-rose-100/80 text-rose-800 border border-rose-200 text-[11.5px] font-semibold tabular-nums">
                  {formatCount(expiredCount)} hết hạn CC
                </span>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/90 text-rose-700 border border-rose-200 text-[12.5px] font-semibold">
                {redOpen ? (
                  <>
                    <span>Thu gọn</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </>
                ) : (
                  <>
                    <span>Bấm xem 5 mẫu</span>
                    <ChevronDown className="w-3.5 h-3.5" />
                  </>
                )}
              </span>
            </div>
          </button>

          {/* Expanded 5-Sample Drawer (Mounted ONLY when redOpen === true) */}
          {redOpen && (
            <div className="px-4 pb-4 pt-1 border-t border-rose-200/80 space-y-3">
              {/* Instant Search Input */}
              <div className="relative mt-2">
                <Search className="w-4 h-4 text-rose-600/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={redSearch}
                  onChange={(e) => setRedSearch(e.target.value)}
                  placeholder="Tìm theo tên, chức danh, dự án, chứng chỉ..."
                  aria-label="Tìm kiếm nhân sự đang bận hoặc hết hạn chứng chỉ"
                  className="w-full h-9 pl-9 pr-8 rounded-lg border border-rose-200 bg-white text-[13px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                />
                {redSearch && (
                  <button
                    type="button"
                    onClick={() => setRedSearch('')}
                    aria-label="Xóa từ khóa tìm kiếm"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] p-0.5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Quick Sub-Filter Pills (Red Card Only) */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {(
                  [
                    {
                      id: 'all' as const,
                      label: `Tất cả (${formatCount(busyOrIneligiblePersonnel.length)})`,
                    },
                    {
                      id: 'busy' as const,
                      label: `Đang bận (${formatCount(busyCount)})`,
                    },
                    {
                      id: 'expired' as const,
                      label: `Hết hạn CC (${formatCount(expiredCount)})`,
                    },
                  ] as const
                ).map((pill) => {
                  const active = redSubFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setRedSubFilter(pill.id)}
                      className={`px-2.5 py-1 rounded-full text-[12px] font-semibold border transition-colors tabular-nums ${
                        active
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-white text-rose-800 border-rose-200 hover:bg-rose-100/60'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              {/* Strictly 5 Sample Cards */}
              {busyOrIneligiblePersonnel.length === 0 ? (
                <div className="p-4 rounded-lg bg-white border border-rose-100 text-[13px] text-emerald-700 text-center">
                  Không có nhân sự nào trùng lịch dự án hoặc hết hạn chứng chỉ cho gói thầu này.
                </div>
              ) : redPreviewSlice.length === 0 ? (
                <div className="p-4 rounded-lg bg-white border border-rose-100 text-center space-y-2">
                  <div className="text-[13px] text-[#475569]">
                    {redSearch.trim()
                      ? `Không tìm thấy nhân sự phù hợp với "${redSearch.trim()}".`
                      : 'Không có nhân sự thuộc nhóm trạng thái này.'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRedSearch('');
                      setRedSubFilter('all');
                    }}
                    className="text-[12.5px] font-semibold text-rose-700 hover:underline"
                  >
                    Đặt lại bộ lọc
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {redPreviewSlice.map((p) => (
                    <div
                      key={p.id}
                      className="p-3 rounded-lg bg-white border border-rose-100 hover:border-rose-200 transition-colors space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13.5px] font-semibold text-[#0F172A] truncate">
                              {p.full_name}
                            </span>
                            <span className="text-[12px] text-[#64748B]">•</span>
                            <span className="text-[12px] text-[#475569] truncate">
                              {p.role || 'Chuyên gia'}
                            </span>
                          </div>
                          <div className="font-mono text-[12px] font-semibold text-[#0B1F3A] mt-0.5 tabular-nums">
                            {formatMonthlySalaryLabel(p.salary_vnd)}
                          </div>
                        </div>
                        <div className="flex flex-wrap justify-end gap-1 shrink-0">
                          {p.busy_conflict_with_closing && (
                            <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold whitespace-nowrap tabular-nums">
                              Đang bận {p.allocation_pct}%
                            </span>
                          )}
                          {p.cert_expired_before_closing && (
                            <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold whitespace-nowrap">
                              Hết hạn CC
                            </span>
                          )}
                        </div>
                      </div>

                      {p.certificate_name && (
                        <div
                          className={`text-[11.5px] truncate ${
                            p.cert_expired_before_closing
                              ? 'text-rose-700 font-medium'
                              : 'text-[#475569]'
                          }`}
                        >
                          CC: {p.certificate_name} (Hạn: {p.expiry_date || '—'})
                        </div>
                      )}

                      {p.current_project && (
                        <div className="text-[12px] text-[#0B1F3A] flex items-center gap-1.5">
                          <Briefcase className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span className="truncate">
                            <strong>Dự án:</strong> {p.current_project}
                            {p.busy_until ? ` (đến ${p.busy_until})` : ''}
                          </span>
                        </div>
                      )}

                      {p.reason && (
                        <div className="text-[12px] text-rose-800/90 leading-snug line-clamp-2">
                          {p.reason}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {/* Footer Action Bar */}
              <div className="flex items-center justify-between gap-2 flex-wrap pt-2 border-t border-rose-200/70">
                <span className="text-[12px] text-[#475569] tabular-nums">
                  {redIsFiltered
                    ? `Hiển thị ${formatCount(redPreviewSlice.length)} / ${formatCount(redPreviewFiltered.length)} kết quả phù hợp`
                    : `Đang hiển thị ${formatCount(redPreviewSlice.length)} / ${formatCount(busyOrIneligiblePersonnel.length)} nhân sự`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setRedOpen(false)}
                    className="h-8 px-2.5 rounded-md border border-rose-200 bg-white hover:bg-rose-50 text-[12px] font-medium text-rose-800 inline-flex items-center gap-1 transition-colors"
                  >
                    <span>Thu gọn</span>
                    <ChevronUp className="w-3.5 h-3.5" />
                  </button>
                  {busyOrIneligiblePersonnel.length > 0 && (
                    <button
                      type="button"
                      onClick={() => openFullModal('busy')}
                      className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[12px] font-semibold inline-flex items-center gap-1 transition-colors shadow-sm"
                    >
                      <span>
                        {redIsFiltered
                          ? `Xem tất cả ${formatCount(redPreviewFiltered.length)} kết quả`
                          : `Xem toàn bộ (${formatCount(busyOrIneligiblePersonnel.length)} người)`}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* FULL-VIEW PAGINATED MODAL (500–2,000+ EMPLOYEES READY) */}
      {modalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-50 bg-[#0B1F3A]/45 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalOpen(false);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Danh sách Nhân sự Khả dụng tại ngày đóng thầu"
              className="bg-white border border-[#CBD5E1] rounded-xl max-w-5xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
            >
              {/* Modal Header */}
              <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-4 shrink-0 bg-white">
                <div className="min-w-0">
                  <h3 className="text-[17px] font-bold text-[#0F172A] leading-snug">
                    Danh sách Nhân sự Khả dụng tại ngày đóng thầu ({closingDate || 'Chưa rõ'})
                  </h3>
                  <p className="text-[12.5px] text-[#64748B] mt-0.5 tabular-nums">
                    Tổng {formatCount(totalCount)} nhân sự • {formatCount(availablePersonnel.length)}{' '}
                    sẵn sàng ({greenPctLabel}) • {formatCount(busyOrIneligiblePersonnel.length)} đang
                    bận / hết hạn CC ({redPctLabel})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Đóng danh sách nhân sự"
                  className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] transition-colors shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Sticky Tab Switcher + Search & Filter Toolbar */}
              <div className="px-6 py-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-3 shrink-0">
                {/* Tab Switcher */}
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="inline-flex items-center gap-2 p-1 rounded-lg bg-white border border-[#E2E8F0]">
                    <button
                      type="button"
                      onClick={() => setModalTab('available')}
                      className={`px-3 py-1.5 rounded-md text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors tabular-nums ${
                        modalTab === 'available'
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'text-[#475569] hover:text-emerald-700 hover:bg-emerald-50/70'
                      }`}
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Sẵn sàng ({formatCount(availablePersonnel.length)})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalTab('busy')}
                      className={`px-3 py-1.5 rounded-md text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors tabular-nums ${
                        modalTab === 'busy'
                          ? 'bg-rose-600 text-white shadow-sm'
                          : 'text-[#475569] hover:text-rose-700 hover:bg-rose-50/70'
                      }`}
                    >
                      <AlertOctagon className="w-4 h-4" />
                      <span>
                        Đang bận / Hết hạn CC ({formatCount(busyOrIneligiblePersonnel.length)})
                      </span>
                    </button>
                  </div>

                  {/* Sort Selector */}
                  <div className="flex items-center gap-2">
                    <ArrowUpDown className="w-3.5 h-3.5 text-[#64748B]" />
                    <label htmlFor="radar-personnel-sort" className="text-[12.5px] text-[#475569]">
                      Sắp xếp:
                    </label>
                    <select
                      id="radar-personnel-sort"
                      value={modalSort}
                      onChange={(e) => setModalSort(e.target.value as SortMode)}
                      className="h-8 px-2.5 rounded-md border border-[#CBD5E1] bg-white text-[12.5px] font-medium text-[#0F172A] focus:outline-none focus:border-[#1D4ED8]"
                    >
                      <option value="default">Mặc định</option>
                      <option value="salary_desc">Lương cao → thấp</option>
                      <option value="name_asc">Tên A → Z</option>
                    </select>
                  </div>
                </div>

                {/* Search Input + Red Status Filters */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={modalSearch}
                      onChange={(e) => setModalSearch(e.target.value)}
                      placeholder={
                        modalTab === 'available'
                          ? 'Tìm theo tên, chức danh, chứng chỉ (hỗ trợ gõ không dấu)...'
                          : 'Tìm theo tên, chức danh, dự án đang giữ, chứng chỉ (hỗ trợ gõ không dấu)...'
                      }
                      aria-label="Tìm kiếm trong toàn bộ danh sách nhân sự"
                      className="w-full h-9 pl-9 pr-8 rounded-lg border border-[#CBD5E1] bg-white text-[13px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1D4ED8] focus:ring-2 focus:ring-[#1D4ED8]/15"
                    />
                    {modalSearch && (
                      <button
                        type="button"
                        onClick={() => setModalSearch('')}
                        aria-label="Xóa từ khóa tìm kiếm"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#475569] p-0.5"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {modalTab === 'busy' && (
                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      {(
                        [
                          {
                            id: 'all' as const,
                            label: `Tất cả (${formatCount(busyOrIneligiblePersonnel.length)})`,
                          },
                          {
                            id: 'busy' as const,
                            label: `Đang bận dự án (${formatCount(busyCount)})`,
                          },
                          {
                            id: 'expired' as const,
                            label: `Hết hạn chứng chỉ (${formatCount(expiredCount)})`,
                          },
                        ] as const
                      ).map((pill) => {
                        const active = modalRedFilter === pill.id;
                        return (
                          <button
                            key={pill.id}
                            type="button"
                            onClick={() => setModalRedFilter(pill.id)}
                            className={`h-8 px-2.5 rounded-full text-[12px] font-semibold border transition-colors tabular-nums ${
                              active
                                ? 'bg-rose-600 text-white border-rose-600'
                                : 'bg-white text-[#475569] border-[#CBD5E1] hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200'
                            }`}
                          >
                            {pill.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Paginated Scrollable Table/List (Strictly 15 DOM rows per page) */}
              <div ref={modalScrollRef} className="flex-1 overflow-y-auto px-6 py-4 bg-white">
                {modalPagedItems.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <div className="text-[14px] font-medium text-[#475569]">
                      {modalSearch.trim()
                        ? `Không tìm thấy nhân sự phù hợp với "${modalSearch.trim()}".`
                        : 'Không có nhân sự nào trong danh sách này.'}
                    </div>
                    {(modalSearch.trim() || (modalTab === 'busy' && modalRedFilter !== 'all')) && (
                      <button
                        type="button"
                        onClick={() => {
                          setModalSearch('');
                          setModalRedFilter('all');
                        }}
                        className="text-[13px] font-semibold text-[#1D4ED8] hover:underline"
                      >
                        Xóa toàn bộ bộ lọc
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto border border-[#E2E8F0] rounded-lg">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[12px] font-semibold text-[#475569] uppercase tracking-wide">
                          <th className="py-2.5 px-3.5 w-12 text-center">#</th>
                          <th className="py-2.5 px-3.5">Họ tên &amp; Chức danh</th>
                          <th className="py-2.5 px-3.5 whitespace-nowrap text-right">
                            Lương tháng
                          </th>
                          <th className="py-2.5 px-3.5">Chứng chỉ &amp; Hạn</th>
                          <th className="py-2.5 px-3.5">Trạng thái / Dự án đang giữ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0] text-[13px]">
                        {modalPagedItems.map((p, idx) => {
                          const rowNumber = modalStartIdx + idx;
                          return (
                            <tr
                              key={p.id}
                              className="hover:bg-[#F8FAFC]/80 transition-colors align-top"
                            >
                              <td className="py-3 px-3.5 text-center text-[12px] text-[#64748B] font-mono tabular-nums">
                                {rowNumber}
                              </td>
                              <td className="py-3 px-3.5 min-w-[190px]">
                                <div className="font-semibold text-[#0F172A]">{p.full_name}</div>
                                <div className="text-[12px] text-[#475569] mt-0.5">
                                  {p.role || 'Chuyên gia'}
                                </div>
                              </td>
                              <td className="py-3 px-3.5 text-right whitespace-nowrap font-mono text-[12.5px] font-semibold text-[#0B1F3A] tabular-nums">
                                {formatMonthlySalaryLabel(p.salary_vnd)}
                              </td>
                              <td className="py-3 px-3.5 min-w-[200px]">
                                {p.certificate_name ? (
                                  <div className="space-y-0.5">
                                    <div
                                      className={`text-[12.5px] font-medium ${
                                        p.cert_expired_before_closing
                                          ? 'text-rose-700'
                                          : 'text-[#0F172A]'
                                      }`}
                                    >
                                      {p.certificate_name}
                                    </div>
                                    <div
                                      className={`text-[11.5px] tabular-nums ${
                                        p.cert_expired_before_closing
                                          ? 'text-rose-600 font-semibold'
                                          : 'text-[#64748B]'
                                      }`}
                                    >
                                      Hạn: {p.expiry_date || '—'}
                                    </div>
                                  </div>
                                ) : (
                                  <span className="text-[12px] text-[#94A3B8]">
                                    Chưa khai báo
                                  </span>
                                )}
                              </td>
                              <td className="py-3 px-3.5 min-w-[240px]">
                                {modalTab === 'available' ? (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11.5px] font-semibold">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    Sẵn sàng huy động
                                  </span>
                                ) : (
                                  <div className="space-y-1.5">
                                    <div className="flex flex-wrap gap-1">
                                      {p.busy_conflict_with_closing && (
                                        <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[11px] font-semibold tabular-nums">
                                          Đang bận {p.allocation_pct}%
                                        </span>
                                      )}
                                      {p.cert_expired_before_closing && (
                                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-semibold">
                                          Hết hạn chứng chỉ
                                        </span>
                                      )}
                                    </div>
                                    {p.current_project && (
                                      <div className="text-[12px] text-[#0B1F3A] flex items-start gap-1.5">
                                        <Briefcase className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                                        <span>
                                          <strong>{p.current_project}</strong>
                                          {p.busy_until ? ` (đến ${p.busy_until})` : ''}
                                        </span>
                                      </div>
                                    )}
                                    {p.reason && (
                                      <div className="text-[11.5px] text-rose-800/90 leading-snug">
                                        {p.reason}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Modal Footer with Pagination Controls */}
              <div className="px-6 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3 flex-wrap shrink-0">
                <div className="text-[12.5px] text-[#475569] tabular-nums">
                  {modalFilteredList.length > 0 ? (
                    <>
                      Hiển thị{' '}
                      <strong className="text-[#0F172A]">
                        {formatCount(modalStartIdx)}–{formatCount(modalEndIdx)}
                      </strong>{' '}
                      / <strong className="text-[#0F172A]">{formatCount(modalFilteredList.length)}</strong>{' '}
                      nhân sự
                    </>
                  ) : (
                    'Hiển thị 0 / 0 nhân sự'
                  )}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeModalPage <= 1}
                      onClick={() => setModalPage((p) => Math.max(1, p - 1))}
                      className="h-8 px-2.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] disabled:opacity-45 disabled:cursor-not-allowed text-[12.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1 transition-colors"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>Trước</span>
                    </button>

                    <span className="px-2.5 text-[12.5px] font-semibold text-[#334155] tabular-nums">
                      Trang {formatCount(safeModalPage)} / {formatCount(modalTotalPages)}
                    </span>

                    <button
                      type="button"
                      disabled={safeModalPage >= modalTotalPages}
                      onClick={() => setModalPage((p) => Math.min(modalTotalPages, p + 1))}
                      className="h-8 px-2.5 rounded-md border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] disabled:opacity-45 disabled:cursor-not-allowed text-[12.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1 transition-colors"
                    >
                      <span>Sau</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="h-8 px-3.5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-white text-[12.5px] font-semibold transition-colors"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
};
