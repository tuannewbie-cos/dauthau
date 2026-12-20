import React, { useEffect, useMemo, useState } from 'react';
import {
  Users,
  Briefcase,
  Search,
  Plus,
  FileSpreadsheet,
  Calendar,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Pencil,
  RotateCcw,
  X,
  Loader2,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { VaultExcelImportModal } from '../components/VaultExcelImportModal';
import { fetchRadarTenders } from '../services/api';
import { RadarScoredTender, VaultEngineer } from '../types/bid';
import { formatVndCompact } from '../utils/exporters';

type ViewMode = 'personnel' | 'projects';
type StatusFilter = 'all' | 'busy' | 'available' | 'freeing_soon' | 'cert_expiring';

interface DeduplicatedEmployee {
  primary: VaultEngineer;
  allCerts: { name: string; expiry: string; expired: boolean; expiringSoon: boolean }[];
  status: 'busy' | 'freeing_soon' | 'available';
  daysUntilFree: number | null;
  progressPct: number;
  certExpiringSoon: boolean;
  certExpired: boolean;
  radarConflictCount: number;
}

function formatMonthlySalaryShort(vnd?: number | null): string {
  if (!vnd || vnd <= 0) return '—';
  if (vnd >= 1_000_000_000) {
    return `${(vnd / 1_000_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 2 })} tỷ/tháng`;
  }
  if (vnd >= 1_000_000) {
    return `${(vnd / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr/tháng`;
  }
  return `${Math.round(vnd).toLocaleString('vi-VN')} đ/tháng`;
}

function buildPageList(current: number, total: number): (number | '...')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: (number | '...')[] = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);
  if (left > 2) out.push('...');
  for (let i = left; i <= right; i += 1) out.push(i);
  if (right < total - 1) out.push('...');
  out.push(total);
  return out;
}

function parseIsoDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const m = raw.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function daysBetween(from: Date, to: Date): number {
  const a = new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime();
  const b = new Date(to.getFullYear(), to.getMonth(), to.getDate()).getTime();
  return Math.round((b - a) / 86_400_000);
}

export const PersonnelProjectsView: React.FC = () => {
  const {
    vault,
    saveVaultChanges,
    updatePersonnelAssignment,
    setActiveView,
  } = useBidGuard();

  const [viewMode, setViewMode] = useState<ViewMode>('personnel');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchText, setSearchText] = useState('');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(15);

  // Fetch open Radar tenders once to compute accurate in-sector conflict counts per busy employee
  const [radarCatalog, setRadarCatalog] = useState<RadarScoredTender[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetchRadarTenders({ page: 1, pageSize: 200 })
      .then((res) => {
        if (!cancelled) setRadarCatalog(res.items || res.tenders || []);
      })
      .catch(() => {
        // non-blocking
      });
    return () => {
      cancelled = true;
    };
  }, [vault.updated_at]);

  // Reset pagination whenever filters/search/pageSize change
  useEffect(() => {
    setPage(1);
  }, [statusFilter, searchText, pageSize, viewMode]);

  // Excel import modal state
  const [isExcelModalOpen, setExcelModalOpen] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // Assignment modal state
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [selectedPersonId, setSelectedPersonId] = useState('');
  const [formProject, setFormProject] = useState('');
  const [formProjectCode, setFormProjectCode] = useState('');
  const [formBusyFrom, setFormBusyFrom] = useState('');
  const [formBusyUntil, setFormBusyUntil] = useState('');
  const [formAllocation, setFormAllocation] = useState<number>(100);
  const [formNotes, setFormNotes] = useState('');
  const [savingAssign, setSavingAssign] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [releasingId, setReleasingId] = useState<string | null>(null);

  // Deduplicate engineers by name so 1 person with 3 certs appears once with all certs listed
  const employees: DeduplicatedEmployee[] = useMemo(() => {
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const hasConfiguredSectors = (vault.business_sectors || []).length > 0;
    const relevantRadarTenders = radarCatalog.filter((rt) => {
      if (rt.red_flags?.some((f) => f.category === 'domain_mismatch')) return false;
      if (hasConfiguredSectors) return rt.domain_match === true;
      return rt.domain_match !== false;
    });
    const map = new Map<string, { primary: VaultEngineer; certs: { name: string; expiry: string }[] }>();

    for (const eng of vault.engineers) {
      const key = (eng.full_name || eng.id).trim().toLowerCase();
      const entry = map.get(key);
      const certsHere: { name: string; expiry: string }[] = [];
      if (eng.certificate_name) {
        certsHere.push({ name: eng.certificate_name, expiry: eng.expiry_date || '' });
      }
      for (const c of eng.certificates || []) {
        if (c.cert_name) {
          certsHere.push({ name: c.cert_name, expiry: c.expiry_date || '' });
        }
      }

      if (!entry) {
        map.set(key, { primary: eng, certs: certsHere });
      } else {
        // Prefer record with salary / active project info as primary
        if ((eng.salary_vnd || 0) > (entry.primary.salary_vnd || 0)) {
          entry.primary = { ...entry.primary, salary_vnd: eng.salary_vnd };
        }
        if (eng.current_project && !entry.primary.current_project) {
          entry.primary = {
            ...entry.primary,
            current_project: eng.current_project,
            project_code: eng.project_code,
            busy_from: eng.busy_from,
            busy_until: eng.busy_until,
            allocation_pct: eng.allocation_pct,
          };
        }
        for (const ch of certsHere) {
          if (!entry.certs.some((x) => x.name === ch.name && x.expiry === ch.expiry)) {
            entry.certs.push(ch);
          }
        }
      }
    }

    const list: DeduplicatedEmployee[] = [];
    for (const { primary, certs } of map.values()) {
      const busyUntilDt = parseIsoDate(primary.busy_until);
      const busyFromDt = parseIsoDate(primary.busy_from);
      const daysUntilFree = busyUntilDt ? daysBetween(today, busyUntilDt) : null;

      let status: 'busy' | 'freeing_soon' | 'available' = 'available';
      if (busyUntilDt !== null) {
        if ((daysUntilFree ?? -1) < 0) status = 'available';
        else if ((daysUntilFree ?? 0) <= 30) status = 'freeing_soon';
        else status = 'busy';
      } else if ((primary.current_project || '').trim()) {
        status = 'busy';
      }

      let progressPct = 0;
      if (status !== 'available' && busyUntilDt) {
        if (busyFromDt && busyUntilDt > busyFromDt) {
          const totalDays = Math.max(1, daysBetween(busyFromDt, busyUntilDt));
          const elapsed = Math.max(0, daysBetween(busyFromDt, today));
          progressPct = Math.max(5, Math.min(100, Math.round((elapsed / totalDays) * 100)));
        } else {
          // Estimate relative to 180-day horizon when busy_from is absent
          const left = Math.max(0, daysUntilFree ?? 0);
          progressPct = Math.max(10, Math.min(95, Math.round(((180 - Math.min(180, left)) / 180) * 100)));
        }
      }

      let certExpired = false;
      let certExpiringSoon = false;
      const detailedCerts = certs.map((c) => {
        const exp = parseIsoDate(c.expiry);
        let expired = false;
        let expiringSoon = false;
        if (exp) {
          const diff = daysBetween(today, exp);
          if (diff < 0) {
            expired = true;
            certExpired = true;
          } else if (diff <= 60) {
            expiringSoon = true;
            certExpiringSoon = true;
          }
        }
        return { ...c, expired, expiringSoon };
      });

      // Live Radar conflict count: ONLY count domain-compatible open Radar tenders closing before busy_until
      let radarConflictCount = 0;
      if (status !== 'available' && busyUntilDt) {
        for (const rt of relevantRadarTenders) {
          const closeDt = parseIsoDate(rt.closing_date);
          if (closeDt && closeDt >= todayStart && busyUntilDt > closeDt) {
            radarConflictCount += 1;
          }
        }
      }

      list.push({
        primary,
        allCerts: detailedCerts,
        status,
        daysUntilFree,
        progressPct,
        certExpiringSoon,
        certExpired,
        radarConflictCount,
      });
    }

    return list;
  }, [vault.engineers, vault.business_sectors, radarCatalog]);

  // Existing active project suggestions for quick-pick inside modal
  const existingProjects = useMemo(() => {
    const set = new Set<string>();
    for (const e of employees) {
      if (e.primary.current_project?.trim()) set.add(e.primary.current_project.trim());
    }
    for (const ct of vault.similar_contracts) {
      if (ct.status === 'ongoing' && ct.project_name.trim()) {
        set.add(ct.project_name.trim());
      }
    }
    return Array.from(set);
  }, [employees, vault.similar_contracts]);

  // 4-Column KPI stats
  const kpis = useMemo(() => {
    const total = employees.length;
    const busyList = employees.filter((e) => e.status === 'busy' || e.status === 'freeing_soon');
    const availableCount = employees.filter((e) => e.status === 'available').length;
    const freeingSoonCount = employees.filter((e) => e.status === 'freeing_soon').length;
    const certWarnCount = employees.filter((e) => e.certExpired || e.certExpiringSoon).length;
    const busySalaryMonthly = busyList.reduce((acc, e) => acc + (e.primary.salary_vnd || 0), 0);
    const busyPct = total > 0 ? Math.round((busyList.length / total) * 100) : 0;
    return {
      total,
      busyCount: busyList.length,
      busyPct,
      busySalaryMonthly,
      availableCount,
      freeingSoonCount,
      certWarnCount,
    };
  }, [employees]);

  // Filtered list for Mode 1 (By Personnel)
  const filteredEmployees = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return employees.filter((e) => {
      if (statusFilter === 'busy' && e.status === 'available') return false;
      if (statusFilter === 'available' && e.status !== 'available') return false;
      if (statusFilter === 'freeing_soon' && e.status !== 'freeing_soon') return false;
      if (statusFilter === 'cert_expiring' && !e.certExpired && !e.certExpiringSoon) return false;
      if (q) {
        const hay = `${e.primary.full_name} ${e.primary.role} ${e.primary.current_project || ''} ${e.primary.project_code || ''} ${e.allCerts.map((c) => c.name).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, statusFilter, searchText]);

  const totalFiltered = filteredEmployees.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(page, totalPages);
  const paginatedEmployees = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredEmployees.slice(start, start + pageSize);
  }, [filteredEmployees, safePage, pageSize]);
  const showingFrom = totalFiltered === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const showingTo = Math.min(safePage * pageSize, totalFiltered);

  // Grouped cards for Mode 2 (By Project)
  const projectGroups = useMemo(() => {
    const groups = new Map<
      string,
      {
        projectName: string;
        projectCode: string;
        members: DeduplicatedEmployee[];
        totalMonthlySalary: number;
        earliestFree: string | null;
        latestFree: string | null;
      }
    >();

    for (const emp of employees) {
      if (emp.status === 'available') continue;
      const pName = (emp.primary.current_project || 'Dự án đang thực hiện (chưa đặt tên)').trim();
      const g = groups.get(pName) || {
        projectName: pName,
        projectCode: emp.primary.project_code || '',
        members: [],
        totalMonthlySalary: 0,
        earliestFree: null,
        latestFree: null,
      };
      g.members.push(emp);
      g.totalMonthlySalary += emp.primary.salary_vnd || 0;
      if (!g.projectCode && emp.primary.project_code) {
        g.projectCode = emp.primary.project_code;
      }
      const bu = emp.primary.busy_until;
      if (bu) {
        if (!g.earliestFree || bu < g.earliestFree) g.earliestFree = bu;
        if (!g.latestFree || bu > g.latestFree) g.latestFree = bu;
      }
      groups.set(pName, g);
    }

    const q = searchText.trim().toLowerCase();
    return Array.from(groups.values()).filter((g) => {
      if (!q) return true;
      const hay = `${g.projectName} ${g.projectCode} ${g.members.map((m) => m.primary.full_name).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [employees, searchText]);

  const openAssignModal = (emp?: DeduplicatedEmployee) => {
    setAssignError(null);
    if (emp) {
      setSelectedPersonId(emp.primary.id);
      setFormProject(emp.primary.current_project || '');
      setFormProjectCode(emp.primary.project_code || '');
      setFormBusyFrom(emp.primary.busy_from || new Date().toISOString().slice(0, 10));
      setFormBusyUntil(emp.primary.busy_until || '');
      setFormAllocation(emp.primary.allocation_pct ?? 100);
      setFormNotes(emp.primary.notes || '');
    } else {
      setSelectedPersonId(employees[0]?.primary.id || '');
      setFormProject('');
      setFormProjectCode('');
      setFormBusyFrom(new Date().toISOString().slice(0, 10));
      setFormBusyUntil('');
      setFormAllocation(100);
      setFormNotes('');
    }
    setAssignModalOpen(true);
  };

  const handleSaveAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPersonId) {
      setAssignError('Vui lòng chọn nhân sự cần điều phối.');
      return;
    }
    if (!formProject.trim()) {
      setAssignError('Vui lòng nhập tên dự án đang đảm nhận.');
      return;
    }
    setSavingAssign(true);
    setAssignError(null);
    try {
      await updatePersonnelAssignment(selectedPersonId, {
        current_project: formProject.trim(),
        project_code: formProjectCode.trim(),
        busy_from: formBusyFrom || null,
        busy_until: formBusyUntil || null,
        allocation_pct: formAllocation,
        notes: formNotes.trim(),
        release_to_available: false,
      });
      setAssignModalOpen(false);
      setBannerMsg('Đã cập nhật lịch phân bổ dự án và tự động tính lại toàn bộ điểm Radar.');
    } catch (err) {
      setAssignError(err instanceof Error ? err.message : 'Không thể lưu lịch phân bổ.');
    } finally {
      setSavingAssign(false);
    }
  };

  const handleReleaseToAvailable = async (emp: DeduplicatedEmployee) => {
    setReleasingId(emp.primary.id);
    try {
      await updatePersonnelAssignment(emp.primary.id, {
        current_project: '',
        release_to_available: true,
      });
      setBannerMsg(
        `Đã giải phóng ${emp.primary.full_name} về trạng thái Sẵn sàng đi thầu và cập nhật lại điểm Radar.`
      );
    } finally {
      setReleasingId(null);
    }
  };

  return (
    <div className="max-w-[1280px] mx-auto px-6 py-6 space-y-5 pb-12">
      {/* Top Header & Quick Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-[#0B1F3A] text-[#FFFFFF] flex items-center justify-center shrink-0">
              <Users className="w-4.5 h-4.5" strokeWidth={1.8} />
            </div>
            <h1 className="text-[20px] font-bold text-[#0F172A] tracking-[-0.015em]">
              Điều phối Nhân sự &amp; Dự án Đang thực hiện
            </h1>
          </div>
          <p className="text-[14px] text-[#475569] mt-1">
            Theo dõi nhân sự đang giữ dự án, ngày giải phóng và tác động trực tiếp tới điểm hợp lý trên Radar Gói thầu.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setExcelModalOpen(true)}
            className="h-10 px-3.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13.5px] font-semibold text-[#0B1F3A] inline-flex items-center gap-2 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#0F766E]" />
            <span>Nhập Excel Nhân sự (.xlsx)</span>
          </button>

          <button
            type="button"
            disabled={employees.length === 0}
            onClick={() => openAssignModal()}
            className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Gán nhân sự vào dự án</span>
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="px-4 py-3 rounded-md bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] text-[13.5px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{bannerMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerMsg(null)}
            className="text-[#0F766E] hover:opacity-70"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4-Column Summary KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-[13px] text-[#64748B]">Tổng nhân sự trong Kho</div>
          <div className="font-mono text-[26px] font-bold text-[#0B1F3A] mt-1 tabular-nums">
            {kpis.total}
          </div>
          <div className="text-[12.5px] text-[#64748B] mt-0.5">
            Đồng bộ trực tiếp với Hồ sơ Năng lực
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#FDE68A] rounded-lg p-4">
          <div className="text-[13px] text-[#92400E] font-medium">Đang bận dự án</div>
          <div className="flex items-baseline gap-2 mt-1">
            <span className="font-mono text-[26px] font-bold text-[#B45309] tabular-nums">
              {kpis.busyCount}
            </span>
            <span className="font-mono text-[13px] font-semibold text-[#92400E] tabular-nums">
              ({kpis.busyPct}% nhân sự)
            </span>
          </div>
          <div className="text-[12.5px] text-[#78350F] mt-0.5 font-mono tabular-nums">
            Quỹ lương chạy dự án: {formatVndCompact(kpis.busySalaryMonthly)}/tháng
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#99F6E4] rounded-lg p-4">
          <div className="text-[13px] text-[#0F766E] font-medium">Sẵn sàng đi thầu mới</div>
          <div className="font-mono text-[26px] font-bold text-[#0F766E] mt-1 tabular-nums">
            {kpis.availableCount}
          </div>
          <div className="text-[12.5px] text-[#475569] mt-0.5">
            Có thể huy động ngay vào E-HSDT mới
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-4">
          <div className="text-[13px] text-[#64748B]">Sắp giải phóng (≤ 30 ngày) / Chứng chỉ</div>
          <div className="flex items-baseline gap-3 mt-1 font-mono tabular-nums">
            <span className="text-[26px] font-bold text-[#0B1F3A]">{kpis.freeingSoonCount}</span>
            <span className="text-[13px] text-[#64748B]">sắp rảnh</span>
            <span className="text-[13px] text-[#CBD5E1]">|</span>
            <span className="text-[18px] font-bold text-[#B91C1C]">{kpis.certWarnCount}</span>
            <span className="text-[12.5px] text-[#B91C1C]">cảnh báo CC</span>
          </div>
          <div className="text-[12.5px] text-[#64748B] mt-0.5">
            Tự động kiểm tra hạn chứng chỉ 60 ngày tới
          </div>
        </div>
      </div>

      {/* Segmented View Switcher & Filters */}
      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* 2-Mode Segmented Switcher */}
          <div className="inline-flex p-1 rounded-md bg-[#F1F5F9] border border-[#E2E8F0]">
            <button
              type="button"
              onClick={() => setViewMode('personnel')}
              className={`px-3.5 py-1.5 rounded text-[13.5px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                viewMode === 'personnel'
                  ? 'bg-[#0B1F3A] text-[#FFFFFF]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Users className="w-4 h-4" />
              <span>Theo Nhân sự ({employees.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('projects')}
              className={`px-3.5 py-1.5 rounded text-[13.5px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                viewMode === 'projects'
                  ? 'bg-[#0B1F3A] text-[#FFFFFF]'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              <Briefcase className="w-4 h-4" />
              <span>Theo Dự án ({projectGroups.length})</span>
            </button>
          </div>

          <div className="relative flex-1 min-w-[230px] max-w-[380px]">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Tìm nhân sự, vị trí, tên dự án hoặc mã dự án..."
              className="w-full h-10 pl-9 pr-3.5 rounded-md border border-[#CBD5E1] text-[13.5px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>
        </div>

        {viewMode === 'personnel' && (
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: `Tất cả (${employees.length})` },
                { id: 'busy', label: `Đang bận dự án (${kpis.busyCount})` },
                { id: 'available', label: `Sẵn sàng (${kpis.availableCount})` },
                { id: 'freeing_soon', label: `Sắp rảnh ≤30 ngày (${kpis.freeingSoonCount})` },
                { id: 'cert_expiring', label: `Chứng chỉ sắp hết hạn (${kpis.certWarnCount})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setStatusFilter(pill.id)}
                className={`px-3 py-1.5 rounded-full text-[13px] font-medium border transition-colors ${
                  statusFilter === pill.id
                    ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                    : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Empty State */}
      {employees.length === 0 ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-12 text-center space-y-3">
          <div className="text-[16px] font-semibold text-[#0F172A]">
            Chưa có danh sách nhân sự trong Kho Năng lực
          </div>
          <p className="text-[14px] text-[#64748B] max-w-[520px] mx-auto">
            Tải lên file Excel danh sách nhân sự (.xlsx) hoặc thêm trực tiếp tại Hồ sơ Năng lực Công ty để quản lý lịch bận dự án.
          </p>
          <div className="flex items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setExcelModalOpen(true)}
              className="h-10 px-4 rounded-md bg-[#0B1F3A] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Nhập Excel Nhân sự ngay</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('vault')}
              className="h-10 px-4 rounded-md border border-[#CBD5E1] text-[13.5px] font-medium text-[#334155] hover:bg-[#F8FAFC]"
            >
              Mở Hồ sơ Năng lực Công ty
            </button>
          </div>
        </div>
      ) : viewMode === 'personnel' ? (
        /* MODE 1: TABLE BY PERSONNEL WITH PAGINATION */
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-hidden">
          {/* Top Count & Page Size Bar */}
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
            <div className="text-[13px] text-[#475569] font-medium">
              {totalFiltered === 0 ? (
                <span>Không tìm thấy nhân sự phù hợp bộ lọc</span>
              ) : (
                <>
                  Hiển thị{' '}
                  <strong className="font-mono text-[#0B1F3A] tabular-nums">
                    {showingFrom}–{showingTo}
                  </strong>{' '}
                  trên tổng{' '}
                  <strong className="font-mono text-[#0B1F3A] tabular-nums">
                    {totalFiltered}
                  </strong>{' '}
                  nhân sự
                </>
              )}
            </div>
            <div className="flex items-center gap-2 text-[13px] text-[#475569]">
              <span>Hiển thị:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                aria-label="Số nhân sự mỗi trang"
                className="h-8 px-2.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[13px] font-medium text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
              >
                <option value={15}>15 nhân sự/trang</option>
                <option value={25}>25 nhân sự/trang</option>
                <option value={50}>50 nhân sự/trang</option>
              </select>
            </div>
          </div>

          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[1060px] text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[12px] text-[#64748B] uppercase tracking-wider">
                  <th className="py-3 pl-4 pr-3 font-semibold w-[195px]">Nhân sự &amp; Vị trí</th>
                  <th className="py-3 px-2.5 font-semibold w-[124px]">Trạng thái</th>
                  <th className="py-3 px-3 font-semibold min-w-[230px]">Dự án đang đảm nhận</th>
                  <th className="py-3 px-2.5 font-semibold w-[170px]">Thời gian bận</th>
                  <th className="py-3 px-2.5 font-semibold text-right w-[108px] whitespace-nowrap">
                    Mức lương
                  </th>
                  <th className="py-3 px-2.5 font-semibold w-[165px]">Chứng chỉ &amp; Hạn</th>
                  <th className="py-3 pl-2.5 pr-4 font-semibold text-right w-[142px]">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-[13.5px]">
                {paginatedEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-[#64748B] text-[14px]">
                      Không có nhân sự nào khớp bộ lọc hiện tại.
                    </td>
                  </tr>
                ) : (
                  paginatedEmployees.map((emp) => {
                    const p = emp.primary;
                    const alloc = p.allocation_pct ?? 100;
                    return (
                      <tr key={p.id} className="hover:bg-[#F8FAFC]/70 align-top">
                        <td className="py-3 pl-4 pr-3">
                          <div className="font-semibold text-[#0F172A] text-[13.5px] leading-snug">
                            {p.full_name}
                          </div>
                          <div className="text-[12.5px] text-[#64748B] mt-0.5 leading-snug">
                            {p.role || 'Chưa cập nhật vị trí'}
                          </div>
                          {p.notes && (
                            <div
                              title={p.notes}
                              className="text-[11.5px] text-[#64748B] line-clamp-1 mt-0.5 max-w-[185px]"
                            >
                              {p.notes}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-2.5 whitespace-nowrap">
                          {emp.status === 'available' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] text-[12px] font-semibold">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#0F766E]" />
                              Sẵn sàng
                            </span>
                          ) : emp.status === 'freeing_soon' ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#EFF6FF] text-[#1D4ED8] border border-[#BFDBFE] text-[12px] font-semibold">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#1D4ED8]" />
                              Sắp rảnh ({alloc}%)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] text-[12px] font-semibold">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                              Bận {alloc}%
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 min-w-[230px]">
                          {emp.status !== 'available' ? (
                            <div className="space-y-1.5">
                              <div className="font-semibold text-[#0F172A] text-[13.5px] leading-snug">
                                {p.current_project || 'Dự án đang thực hiện'}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {p.project_code && (
                                  <span className="inline-block font-mono text-[11.5px] text-[#0B1F3A] bg-[#F1F5F9] border border-[#E2E8F0] px-1.5 py-0.5 rounded">
                                    {p.project_code}
                                  </span>
                                )}
                                {emp.radarConflictCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => setActiveView('radar')}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#B91C1C] border border-[#FECACA] text-[11.5px] font-semibold whitespace-nowrap transition-colors"
                                  >
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    <span>
                                      Vướng lịch {emp.radarConflictCount} gói cùng ngành
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#94A3B8] text-[13px]">Không giữ dự án</span>
                          )}
                        </td>

                        <td className="py-3 px-2.5">
                          {emp.status !== 'available' ? (
                            <div className="space-y-1.5">
                              <div className="font-mono text-[12px] text-[#334155] flex items-center gap-1 whitespace-nowrap tabular-nums">
                                <Calendar className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                                <span>
                                  {p.busy_from ? `${p.busy_from} → ` : 'Đến '}
                                  {p.busy_until || 'Chưa ấn định'}
                                </span>
                              </div>
                              {emp.daysUntilFree !== null && (
                                <>
                                  <div className="w-full h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        emp.status === 'freeing_soon'
                                          ? 'bg-[#1D4ED8]'
                                          : 'bg-[#D97706]'
                                      }`}
                                      style={{ width: `${emp.progressPct}%` }}
                                    />
                                  </div>
                                  <div className="text-[11.5px] font-medium text-[#475569] flex items-center gap-1 whitespace-nowrap">
                                    <Clock className="w-3 h-3 text-[#64748B] shrink-0" />
                                    <span>Còn {emp.daysUntilFree} ngày</span>
                                  </div>
                                </>
                              )}
                            </div>
                          ) : (
                            <span className="text-[12.5px] text-[#0F766E] font-medium whitespace-nowrap">
                              Rảnh ngay hôm nay
                            </span>
                          )}
                        </td>

                        <td
                          className="py-3 px-2.5 text-right font-mono text-[13px] font-semibold text-[#0B1F3A] whitespace-nowrap tabular-nums"
                          title={
                            p.salary_vnd
                              ? `${Math.round(p.salary_vnd).toLocaleString('vi-VN')} VNĐ/tháng`
                              : undefined
                          }
                        >
                          {formatMonthlySalaryShort(p.salary_vnd)}
                        </td>

                        <td className="py-3 px-2.5">
                          {emp.allCerts.length === 0 ? (
                            <span className="text-[#94A3B8] text-[12.5px]">Chưa khai báo</span>
                          ) : (
                            <div className="space-y-1">
                              {emp.allCerts.map((c, i) => (
                                <div key={i} className="text-[12.5px] leading-snug">
                                  <span className="text-[#0F172A] font-medium">{c.name}</span>
                                  {c.expiry && (
                                    <span
                                      className={`block font-mono text-[11.5px] tabular-nums whitespace-nowrap ${
                                        c.expired
                                          ? 'text-[#B91C1C] font-semibold'
                                          : c.expiringSoon
                                            ? 'text-[#B45309] font-semibold'
                                            : 'text-[#64748B]'
                                      }`}
                                    >
                                      Hạn: {c.expiry}
                                      {c.expired ? ' (Hết hạn)' : ''}
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="py-3 pl-2.5 pr-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openAssignModal(emp)}
                              className="h-8 px-2.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-[12px] font-medium text-[#0B1F3A] inline-flex items-center gap-1 shrink-0"
                              title={emp.status === 'available' ? 'Gán dự án' : 'Sửa lịch bận'}
                            >
                              <Pencil className="w-3.5 h-3.5 shrink-0" />
                              <span>{emp.status === 'available' ? 'Gán dự án' : 'Sửa'}</span>
                            </button>

                            {emp.status !== 'available' && (
                              <button
                                type="button"
                                disabled={releasingId === p.id}
                                onClick={() => handleReleaseToAvailable(emp)}
                                className="h-8 px-2 rounded border border-[#99F6E4] bg-[#F0FDFA] hover:bg-[#CCFBF1] text-[12px] font-semibold text-[#0F766E] inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                                title="Giải phóng nhân sự về trạng thái Sẵn sàng"
                              >
                                {releasingId === p.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                                ) : (
                                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>Về Rảnh</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Numbered Pagination Bar */}
          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
              <div className="text-[12.5px] text-[#64748B]">
                Trang <strong className="font-mono text-[#0B1F3A]">{safePage}</strong> /{' '}
                <strong className="font-mono text-[#0B1F3A]">{totalPages}</strong>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage(Math.max(1, safePage - 1))}
                  className="h-8 px-2.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F1F5F9] disabled:opacity-40 text-[12.5px] font-medium text-[#334155] inline-flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Trước</span>
                </button>

                {buildPageList(safePage, totalPages).map((item, idx) =>
                  item === '...' ? (
                    <span key={`ell-${idx}`} className="px-1.5 text-[12.5px] text-[#94A3B8]">
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setPage(item)}
                      className={`h-8 min-w-[32px] px-2 rounded font-mono text-[12.5px] font-semibold transition-colors ${
                        item === safePage
                          ? 'bg-[#0B1F3A] text-[#FFFFFF] border border-[#0B1F3A]'
                          : 'bg-[#FFFFFF] text-[#334155] border border-[#CBD5E1] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {item}
                    </button>
                  )
                )}

                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(Math.min(totalPages, safePage + 1))}
                  className="h-8 px-2.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F1F5F9] disabled:opacity-40 text-[12.5px] font-medium text-[#334155] inline-flex items-center gap-1"
                >
                  <span>Sau</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* MODE 2: GROUPED BY ACTIVE PROJECTS */
        <div className="space-y-4">
          {projectGroups.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-10 text-center text-[#64748B] text-[14px]">
              Hiện không có dự án nào đang giữ nhân sự. Bấm &ldquo;+ Gán nhân sự vào dự án&rdquo; để phân bổ đội ngũ.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {projectGroups.map((grp) => (
                <div
                  key={grp.projectName}
                  className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Briefcase className="w-4 h-4 text-[#0B1F3A] shrink-0" />
                        <h3 className="text-[15.5px] font-bold text-[#0F172A] leading-snug">
                          {grp.projectName}
                        </h3>
                        {grp.projectCode && (
                          <span className="font-mono text-[12px] px-2 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0] text-[#0B1F3A]">
                            {grp.projectCode}
                          </span>
                        )}
                      </div>
                      <div className="text-[12.5px] text-[#64748B] mt-1 flex flex-wrap gap-x-3 gap-y-1">
                        <span>
                          Giải phóng gần nhất:{' '}
                          <strong className="font-mono text-[#0F172A]">
                            {grp.earliestFree || '—'}
                          </strong>
                        </span>
                        <span>
                          Xa nhất:{' '}
                          <strong className="font-mono text-[#0F172A]">
                            {grp.latestFree || '—'}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-[13.5px] font-bold text-[#0B1F3A] tabular-nums">
                        {grp.members.length} nhân sự
                      </div>
                      <div className="font-mono text-[12.5px] text-[#B45309] font-semibold tabular-nums mt-0.5">
                        {formatVndCompact(grp.totalMonthlySalary)}/tháng
                      </div>
                    </div>
                  </div>

                  <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0]">
                    {grp.members.map((m) => (
                      <div
                        key={m.primary.id}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-[13.5px] font-semibold text-[#0F172A]">
                            {m.primary.full_name}
                            <span className="ml-2 font-mono text-[11.5px] font-semibold text-[#B45309] bg-[#FFFBEB] border border-[#FDE68A] px-1.5 py-0.5 rounded">
                              {m.primary.allocation_pct ?? 100}%
                            </span>
                          </div>
                          <div className="text-[12.5px] text-[#64748B]">
                            {m.primary.role || 'Chuyên gia'} • Bận đến{' '}
                            <span className="font-mono">{m.primary.busy_until || '—'}</span>
                            {m.daysUntilFree !== null ? ` (Còn ${m.daysUntilFree} ngày)` : ''}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => openAssignModal(m)}
                            className="h-8 px-2.5 rounded border border-[#CBD5E1] text-[12px] font-medium text-[#334155] hover:bg-[#F8FAFC]"
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            disabled={releasingId === m.primary.id}
                            onClick={() => handleReleaseToAvailable(m)}
                            className="h-8 px-2.5 rounded border border-[#99F6E4] bg-[#F0FDFA] text-[12px] font-semibold text-[#0F766E] hover:bg-[#CCFBF1]"
                          >
                            Giải phóng
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Inline Assignment Modal */}
      {assignModalOpen && (
        <div className="fixed inset-0 z-50 bg-[#0B1F3A]/45 flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Gán nhân sự vào dự án"
            className="bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg w-full max-w-[560px] overflow-hidden shadow-lg"
          >
            <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
              <div>
                <h2 className="text-[17px] font-semibold text-[#0F172A]">
                  Gán Dự án / Cập nhật Lịch bận Nhân sự
                </h2>
                <p className="text-[13px] text-[#64748B] mt-0.5">
                  Lưu trực tiếp vào Hồ sơ Năng lực và tự động cập nhật cảnh báo trùng lịch trên Radar.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAssignModalOpen(false)}
                className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignment} className="p-6 space-y-4">
              <div>
                <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
                  Nhân sự được phân bổ
                </label>
                <select
                  value={selectedPersonId}
                  onChange={(e) => setSelectedPersonId(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                >
                  {employees.map((e) => (
                    <option key={e.primary.id} value={e.primary.id}>
                      {e.primary.full_name} — {e.primary.role || 'Chuyên gia'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
                  Tên dự án đang tham gia
                </label>
                <input
                  type="text"
                  required
                  value={formProject}
                  onChange={(e) => setFormProject(e.target.value)}
                  placeholder="Nhập tên dự án đang triển khai..."
                  className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                />
                {existingProjects.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {existingProjects.slice(0, 5).map((proj) => (
                      <button
                        key={proj}
                        type="button"
                        onClick={() => setFormProject(proj)}
                        className="px-2.5 py-1 rounded-full bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[12px] text-[#334155] font-medium truncate max-w-[240px]"
                      >
                        {proj}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
                    Mã dự án / Mã gói (Tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={formProjectCode}
                    onChange={(e) => setFormProjectCode(e.target.value)}
                    placeholder="VD: DA-2026-01"
                    className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[13.5px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>

                <div>
                  <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
                    Tỷ lệ phân bổ (%)
                  </label>
                  <select
                    value={formAllocation}
                    onChange={(e) => setFormAllocation(Number(e.target.value))}
                    className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                  >
                    <option value={100}>100% (Toàn thời gian)</option>
                    <option value={75}>75%</option>
                    <option value={50}>50% (Bán thời gian)</option>
                    <option value={25}>25% (Hỗ trợ)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
                    Từ ngày (Bắt đầu)
                  </label>
                  <input
                    type="date"
                    value={formBusyFrom}
                    onChange={(e) => setFormBusyFrom(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>

                <div>
                  <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
                    Đến ngày (Dự kiến giải phóng)
                  </label>
                  <input
                    type="date"
                    value={formBusyUntil}
                    onChange={(e) => setFormBusyUntil(e.target.value)}
                    className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
                  Ghi chú vai trò trong dự án (Tùy chọn)
                </label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="VD: Chủ trì triển khai hiện trường giai đoạn 1"
                  className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                />
              </div>

              {assignError && (
                <div className="px-3.5 py-2.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[13px] text-[#B91C1C] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{assignError}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(false)}
                  className="h-10 px-4 rounded-md border border-[#CBD5E1] text-[13.5px] font-medium text-[#475569] hover:bg-[#F8FAFC]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingAssign}
                  className="h-10 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2"
                >
                  {savingAssign ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang lưu...</span>
                    </>
                  ) : (
                    <span>Lưu lịch &amp; Cập nhật Radar</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reuse Existing Excel Auto-Importer Modal */}
      <VaultExcelImportModal
        isOpen={isExcelModalOpen}
        onClose={() => setExcelModalOpen(false)}
        currentVault={vault}
        onConfirmImport={async (nextVault, summaryText) => {
          await saveVaultChanges(nextVault);
          setBannerMsg(summaryText);
        }}
      />
    </div>
  );
};
