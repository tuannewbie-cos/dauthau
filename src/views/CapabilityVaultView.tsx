import React, { useEffect, useMemo, useState } from 'react';
import {
  Save,
  Plus,
  Trash2,
  CheckCircle2,
  Users,
  Landmark,
  Briefcase,
  Building2,
  RotateCcw,
  FileSpreadsheet,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { CapabilityVault } from '../types/bid';
import { formatVndWithWords } from '../utils/currency';
import { VndCurrencyInput } from '../components/VndCurrencyInput';
import { VaultExcelImportModal } from '../components/VaultExcelImportModal';

type VaultTab = 'company' | 'engineers' | 'financials' | 'contracts';

const CORE_SECTOR_OPTIONS = [
  'CNTT & Phần mềm',
  'Chuyển đổi số',
  'Viễn thông & Hạ tầng mạng',
  'Thiết bị mạng',
  'Thiết bị Y tế',
  'Xây lắp',
  'Tư vấn',
  'Cảnh quan & Chiếu sáng',
] as const;

export const CapabilityVaultView: React.FC = () => {
  const { vault, saveVaultChanges, loadEditableTestVault, resetVaultEmpty } = useBidGuard();
  const [draft, setDraft] = useState<CapabilityVault>(vault);
  const [tab, setTab] = useState<VaultTab>('company');
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [isExcelModalOpen, setExcelModalOpen] = useState(false);
  const [customSectorInput, setCustomSectorInput] = useState('');

  useEffect(() => {
    setDraft(vault);
  }, [vault]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3500);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveVaultChanges(draft);
      showToast('Đã lưu Hồ sơ Năng lực Công ty thành công.');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedTest = async () => {
    setSaving(true);
    try {
      await loadEditableTestVault();
      showToast('Đã nạp bộ hồ sơ mẫu để thử nghiệm. Bạn có thể chỉnh sửa mọi thông số.');
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    try {
      await resetVaultEmpty();
      showToast('Đã xóa trắng Hồ sơ Năng lực.');
    } finally {
      setSaving(false);
    }
  };

  const avgRev =
    draft.financials.length > 0
      ? draft.financials.reduce((s, f) => s + (f.revenue_vnd || 0), 0) / draft.financials.length
      : 0;

  // Deduplicate monthly salary by employee name when 1 person has multiple certificate rows
  const personnelCostSummary = useMemo(() => {
    const byPerson = new Map<string, number>();
    let certCount = 0;
    for (const eng of draft.engineers) {
      if (eng.certificate_name.trim()) certCount += 1;
      const key = (eng.full_name || eng.id).trim().toLowerCase();
      const sal = eng.salary_vnd || 0;
      const existing = byPerson.get(key) ?? 0;
      if (sal > existing || !byPerson.has(key)) {
        byPerson.set(key, sal);
      }
    }
    let totalMonthlySalary = 0;
    for (const sal of byPerson.values()) {
      totalMonthlySalary += sal;
    }
    return {
      uniqueStaffCount: byPerson.size,
      certCount,
      totalMonthlySalary,
    };
  }, [draft.engineers]);

  return (
    <div className="p-7 max-w-[1440px] mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-start xl:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#0F172A]">
              Hồ sơ Năng lực Công ty
            </h1>
            {draft.is_sample_profile && (
              <span className="text-[13px] font-medium px-2.5 py-0.5 rounded bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]">
                Hồ sơ mẫu để thử nghiệm
              </span>
            )}
          </div>
          <p className="text-[15px] text-[#475569] mt-1">
            Thông tin năng lực tài chính, hợp đồng tương tự, nhân sự, mức lương và chứng chỉ dùng
            chung cho mọi gói thầu.
          </p>
        </div>

        {/* Clean Top Action Bar: stays on 1 clean row at 1440px */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            disabled={saving}
            onClick={handleSeedTest}
            className="h-10 px-3 rounded-md bg-transparent hover:bg-[#F1F5F9] text-[13.5px] font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
          >
            Dùng bộ mẫu thử
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleClear}
            className="h-10 px-3 rounded-md bg-transparent hover:bg-[#FEF2F2] text-[13.5px] font-medium text-[#64748B] hover:text-[#B91C1C] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Xóa trắng</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => setExcelModalOpen(true)}
            className="h-10 px-4 rounded-md bg-[#FFFFFF] hover:bg-[#F0FDFA] border border-[#0F766E] text-[#0F766E] text-[14px] font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Nhập từ Excel (.xlsx)</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="h-10 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2 whitespace-nowrap"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Đang lưu...' : 'Lưu hồ sơ'}</span>
          </button>
        </div>
      </div>

      {toast && (
        <div className="px-4 py-3 rounded-md bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] text-[14px] font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Wrapped-safe Sub-Tabs so all 4 tabs stay 100% visible with zero text clipping */}
      <div className="border-b border-[#E2E8F0] flex items-center flex-wrap gap-1">
        {(
          [
            { id: 'company', label: 'Thông tin Doanh nghiệp', icon: Building2 },
            { id: 'engineers', label: `Nhân sự & Chứng chỉ (${draft.engineers.length})`, icon: Users },
            { id: 'financials', label: `Tài chính & BCTC (${draft.financials.length} năm)`, icon: Landmark },
            { id: 'contracts', label: `Hợp đồng Tương tự (${draft.similar_contracts.length})`, icon: Briefcase },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-[14px] font-semibold border-b-2 transition-colors whitespace-nowrap ${
                active
                  ? 'border-[#0B1F3A] text-[#0B1F3A]'
                  : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB: COMPANY (Zero certificate examples/suggestions) */}
      {tab === 'company' && (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-6 max-w-[820px] space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="md:col-span-2">
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Tên Doanh nghiệp / Đơn vị dự thầu
              </label>
              <input
                type="text"
                value={draft.company_name}
                onChange={(e) =>
                  setDraft({ ...draft, company_name: e.target.value, is_sample_profile: false })
                }
                placeholder="Nhập tên doanh nghiệp hoặc đơn vị dự thầu"
                className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] text-[14.5px] focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <div>
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Mã số thuế
              </label>
              <input
                type="text"
                value={draft.tax_code}
                onChange={(e) => setDraft({ ...draft, tax_code: e.target.value })}
                placeholder="Nhập mã số thuế doanh nghiệp"
                className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[14px] focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Hạn mức tín dụng khả dụng (VNĐ)
              </label>
              <VndCurrencyInput
                value={draft.credit_limit_vnd}
                onChange={(val) => setDraft({ ...draft, credit_limit_vnd: val })}
                placeholder="0"
                ariaLabel="Hạn mức tín dụng khả dụng"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Lĩnh vực kinh doanh cốt lõi (dùng để tự động chấm độ phù hợp ngành trên Radar)
              </label>
              <div className="flex flex-wrap gap-2 mb-2.5">
                {CORE_SECTOR_OPTIONS.map((sec) => {
                  const selected = (draft.business_sectors || []).includes(sec);
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => {
                        const cur = draft.business_sectors || [];
                        const next = selected
                          ? cur.filter((x) => x !== sec)
                          : [...cur, sec];
                        setDraft({ ...draft, business_sectors: next });
                      }}
                      className={`px-3 py-1.5 rounded-full text-[13px] font-medium border transition-colors ${
                        selected
                          ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                          : 'bg-[#F8FAFC] text-[#334155] border-[#CBD5E1] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      {selected ? '✓ ' : '+ '}
                      {sec}
                    </button>
                  );
                })}
              </div>

              {(draft.business_sectors || []).some(
                (s) => !(CORE_SECTOR_OPTIONS as readonly string[]).includes(s)
              ) && (
                <div className="flex flex-wrap gap-1.5 mb-2.5">
                  {(draft.business_sectors || [])
                    .filter((s) => !(CORE_SECTOR_OPTIONS as readonly string[]).includes(s))
                    .map((custom) => (
                      <span
                        key={custom}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[12.5px] font-medium"
                      >
                        <span>{custom}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              business_sectors: (draft.business_sectors || []).filter(
                                (x) => x !== custom
                              ),
                            })
                          }
                          className="hover:text-[#B91C1C] font-bold"
                          aria-label={`Xóa lĩnh vực ${custom}`}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={customSectorInput}
                  onChange={(e) => setCustomSectorInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const val = customSectorInput.trim();
                      if (val && !(draft.business_sectors || []).includes(val)) {
                        setDraft({
                          ...draft,
                          business_sectors: [...(draft.business_sectors || []), val],
                        });
                      }
                      setCustomSectorInput('');
                    }
                  }}
                  placeholder="Thêm từ khóa lĩnh vực riêng (VD: Dược phẩm, Thiết bị giáo dục...) rồi bấm Thêm"
                  className="flex-1 h-10 px-3.5 rounded-md border border-[#CBD5E1] text-[13.5px] focus:outline-none focus:border-[#0B1F3A]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const val = customSectorInput.trim();
                    if (val && !(draft.business_sectors || []).includes(val)) {
                      setDraft({
                        ...draft,
                        business_sectors: [...(draft.business_sectors || []), val],
                      });
                    }
                    setCustomSectorInput('');
                  }}
                  className="h-10 px-3.5 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[13.5px] font-semibold text-[#0B1F3A] whitespace-nowrap"
                >
                  + Thêm ngành
                </button>
              </div>
            </div>

            <div className="md:col-span-2">
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Chứng nhận &amp; Tiêu chuẩn Doanh nghiệp
              </label>
              <input
                type="text"
                value={draft.iso_certifications}
                onChange={(e) => setDraft({ ...draft, iso_certifications: e.target.value })}
                placeholder="Nhập chứng nhận doanh nghiệp (nếu có)"
                className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] text-[14.5px] focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>
          </div>
        </div>
      )}

      {/* TAB: ENGINEERS (Position + Salary VndCurrencyInput + Neutral Certificate Field) */}
      {tab === 'engineers' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-[14.5px] text-[#475569]">
              {personnelCostSummary.totalMonthlySalary > 0 ? (
                <span>
                  <strong className="text-[#0F172A] tabular-nums">
                    {personnelCostSummary.uniqueStaffCount} nhân sự
                  </strong>{' '}
                  •{' '}
                  <span className="tabular-nums">{personnelCostSummary.certCount} chứng chỉ</span> •
                  Tổng chi phí lương/tháng:{' '}
                  <strong className="text-[#0F766E] tabular-nums">
                    {formatVndWithWords(personnelCostSummary.totalMonthlySalary)}
                  </strong>
                </span>
              ) : (
                <span>
                  Quản lý nhân sự chủ chốt, vị trí đảm nhiệm, mức lương và chứng chỉ hành nghề.
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  engineers: [
                    ...draft.engineers,
                    {
                      id: `eng-${Date.now()}`,
                      full_name: '',
                      role: '',
                      cccd: '',
                      salary_vnd: null,
                      certificate_name: '',
                      cert_code: '',
                      issue_date: '',
                      expiry_date: '',
                      experience_years: 0,
                      current_project: '',
                      busy_until: '',
                    },
                  ],
                })
              }
              className="h-10 px-4 rounded-md bg-[#0B1F3A] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm nhân sự</span>
            </button>
          </div>

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                  <th className="py-3 px-3.5 font-semibold min-w-[180px]">Họ và tên</th>
                  <th className="py-3 px-3.5 font-semibold min-w-[180px]">Vị trí / Chức danh</th>
                  <th className="py-3 px-3.5 font-semibold min-w-[240px]">
                    Mức lương (VNĐ/tháng)
                  </th>
                  <th className="py-3 px-3.5 font-semibold min-w-[180px]">Chứng chỉ</th>
                  <th className="py-3 px-3.5 font-mono w-36">Ngày hết hạn</th>
                  <th className="py-3 px-3.5 font-semibold min-w-[190px]">Dự án đang huy động / Bận đến</th>
                  <th className="py-3 px-2.5 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {draft.engineers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#64748B] text-[14.5px]">
                      Chưa có dữ liệu nhân sự. Nhấn &ldquo;Nhập từ Excel (.xlsx)&rdquo; hoặc
                      &ldquo;Thêm nhân sự&rdquo; để khai báo.
                    </td>
                  </tr>
                ) : (
                  draft.engineers.map((eng, idx) => (
                    <tr key={eng.id} className="hover:bg-[#F8FAFC] align-top">
                      <td className="p-3">
                        <input
                          type="text"
                          value={eng.full_name}
                          onChange={(e) => {
                            const next = [...draft.engineers];
                            next[idx] = { ...eng, full_name: e.target.value };
                            setDraft({ ...draft, engineers: next });
                          }}
                          placeholder="Nhập họ và tên"
                          className="w-full h-10 px-3 rounded-md border border-[#CBD5E1] text-[14px]"
                        />
                      </td>
                      <td className="p-3">
                        <input
                          type="text"
                          value={eng.role}
                          onChange={(e) => {
                            const next = [...draft.engineers];
                            next[idx] = { ...eng, role: e.target.value };
                            setDraft({ ...draft, engineers: next });
                          }}
                          placeholder="Nhập vị trí / chức danh"
                          className="w-full h-10 px-3 rounded-md border border-[#CBD5E1] text-[14px]"
                        />
                      </td>
                      <td className="p-3">
                        <VndCurrencyInput
                          compact
                          value={eng.salary_vnd || 0}
                          onChange={(val) => {
                            const next = [...draft.engineers];
                            next[idx] = { ...eng, salary_vnd: val > 0 ? val : null };
                            setDraft({ ...draft, engineers: next });
                          }}
                          placeholder="0"
                          ariaLabel={`Mức lương của ${eng.full_name || 'nhân sự'}`}
                        />
                      </td>
                      <td className="p-3">
                        <input
                          type="text"
                          value={eng.certificate_name}
                          onChange={(e) => {
                            const next = [...draft.engineers];
                            next[idx] = { ...eng, certificate_name: e.target.value };
                            setDraft({ ...draft, engineers: next });
                          }}
                          placeholder="Nhập tên chứng chỉ"
                          className="w-full h-10 px-3 rounded-md border border-[#CBD5E1] text-[14px]"
                        />
                      </td>
                      <td className="p-3">
                        <input
                          type="date"
                          value={eng.expiry_date}
                          onChange={(e) => {
                            const next = [...draft.engineers];
                            next[idx] = { ...eng, expiry_date: e.target.value };
                            setDraft({ ...draft, engineers: next });
                          }}
                          className="w-full h-10 px-2.5 rounded-md border border-[#CBD5E1] font-mono text-[13.5px]"
                        />
                      </td>
                      <td className="p-3 space-y-1.5">
                        <input
                          type="text"
                          value={eng.current_project || ''}
                          onChange={(e) => {
                            const next = [...draft.engineers];
                            next[idx] = { ...eng, current_project: e.target.value };
                            setDraft({ ...draft, engineers: next });
                          }}
                          placeholder="Trống lịch (hoặc nhập tên dự án)"
                          className="w-full h-9 px-2.5 rounded-md border border-[#CBD5E1] text-[13.5px]"
                        />
                        <input
                          type="date"
                          value={eng.busy_until || ''}
                          onChange={(e) => {
                            const next = [...draft.engineers];
                            next[idx] = { ...eng, busy_until: e.target.value };
                            setDraft({ ...draft, engineers: next });
                          }}
                          title="Bận đến ngày"
                          className="w-full h-9 px-2.5 rounded-md border border-[#CBD5E1] font-mono text-[13px] text-[#475569]"
                        />
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              engineers: draft.engineers.filter((x) => x.id !== eng.id),
                            })
                          }
                          className="p-2 text-[#64748B] hover:text-[#B91C1C]"
                          aria-label="Xóa nhân sự"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: FINANCIALS */}
      {tab === 'financials' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="text-[15px] text-[#475569]">
              Doanh thu bình quân hiện tại:{' '}
              <strong className="text-[#0F766E] tabular-nums">{formatVndWithWords(avgRev)}</strong>
            </div>
            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  financials: [
                    ...draft.financials,
                    {
                      year: 2025,
                      revenue_vnd: 0,
                      net_worth_vnd: 0,
                      profit_after_tax_vnd: 0,
                      audit_firm: '',
                    },
                  ],
                })
              }
              className="h-10 px-4 rounded-md bg-[#0B1F3A] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm năm BCTC</span>
            </button>
          </div>

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                  <th className="py-3 px-4 font-mono w-28">Năm</th>
                  <th className="py-3 px-4 font-semibold">Doanh thu thuần (VNĐ)</th>
                  <th className="py-3 px-4 font-semibold">Tài sản ròng (VNĐ)</th>
                  <th className="py-3 px-4 font-semibold">Lợi nhuận sau thuế (VNĐ)</th>
                  <th className="py-3 px-4 font-semibold">Đơn vị Kiểm toán</th>
                  <th className="py-3 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {draft.financials.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-[#64748B] text-[14.5px]">
                      Chưa có số liệu BCTC 3 năm. Nhấn &ldquo;Nhập từ Excel (.xlsx)&rdquo; hoặc
                      &ldquo;Thêm năm BCTC&rdquo; để khai báo.
                    </td>
                  </tr>
                ) : (
                  draft.financials.map((fin, idx) => (
                    <tr key={`${fin.year}-${idx}`} className="hover:bg-[#F8FAFC]">
                      <td className="p-3 align-top">
                        <input
                          type="number"
                          value={fin.year}
                          onChange={(e) => {
                            const next = [...draft.financials];
                            next[idx] = { ...fin, year: Number(e.target.value) || 2025 };
                            setDraft({ ...draft, financials: next });
                          }}
                          className="w-full h-10 px-3 rounded border border-[#CBD5E1] font-mono"
                        />
                      </td>
                      <td className="p-3 align-top min-w-[230px]">
                        <VndCurrencyInput
                          compact
                          value={fin.revenue_vnd}
                          onChange={(val) => {
                            const next = [...draft.financials];
                            next[idx] = { ...fin, revenue_vnd: val };
                            setDraft({ ...draft, financials: next });
                          }}
                          ariaLabel={`Doanh thu thuần năm ${fin.year}`}
                        />
                      </td>
                      <td className="p-3 align-top min-w-[230px]">
                        <VndCurrencyInput
                          compact
                          value={fin.net_worth_vnd}
                          onChange={(val) => {
                            const next = [...draft.financials];
                            next[idx] = { ...fin, net_worth_vnd: val };
                            setDraft({ ...draft, financials: next });
                          }}
                          ariaLabel={`Tài sản ròng năm ${fin.year}`}
                        />
                      </td>
                      <td className="p-3 align-top min-w-[230px]">
                        <VndCurrencyInput
                          compact
                          value={fin.profit_after_tax_vnd}
                          onChange={(val) => {
                            const next = [...draft.financials];
                            next[idx] = { ...fin, profit_after_tax_vnd: val };
                            setDraft({ ...draft, financials: next });
                          }}
                          ariaLabel={`Lợi nhuận sau thuế năm ${fin.year}`}
                        />
                      </td>
                      <td className="p-3 align-top">
                        <input
                          type="text"
                          value={fin.audit_firm}
                          onChange={(e) => {
                            const next = [...draft.financials];
                            next[idx] = { ...fin, audit_firm: e.target.value };
                            setDraft({ ...draft, financials: next });
                          }}
                          placeholder="Đơn vị kiểm toán"
                          className="w-full h-10 px-3 rounded border border-[#CBD5E1]"
                        />
                      </td>
                      <td className="p-3 text-center align-top">
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              financials: draft.financials.filter((_, i) => i !== idx),
                            })
                          }
                          className="p-2 text-[#64748B] hover:text-[#B91C1C]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: SIMILAR CONTRACTS */}
      {tab === 'contracts' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                setDraft({
                  ...draft,
                  similar_contracts: [
                    ...draft.similar_contracts,
                    {
                      id: `ct-${Date.now()}`,
                      contract_code: '',
                      project_name: '',
                      client: '',
                      value_vnd: 0,
                      completion_date: '',
                      domain: '',
                      certificate_status: 'Đã nghiệm thu',
                      status: 'completed',
                      remaining_value_vnd: 0,
                    },
                  ],
                })
              }
              className="h-10 px-4 rounded-md bg-[#0B1F3A] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm Hợp đồng Tương tự</span>
            </button>
          </div>

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                  <th className="py-3 px-4 font-mono min-w-[130px] whitespace-nowrap">Mã HĐ</th>
                  <th className="py-3 px-4 font-semibold min-w-[220px] whitespace-nowrap">Tên dự án</th>
                  <th className="py-3 px-4 font-semibold min-w-[170px] whitespace-nowrap">Chủ đầu tư</th>
                  <th className="py-3 px-4 font-mono min-w-[240px] whitespace-nowrap">Giá trị hợp đồng (VNĐ)</th>
                  <th className="py-3 px-4 font-semibold min-w-[240px] whitespace-nowrap">Trạng thái &amp; Giá trị còn lại</th>
                  <th className="py-3 px-4 font-mono min-w-[140px] whitespace-nowrap">Nghiệm thu</th>
                  <th className="py-3 px-3 w-12"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {draft.similar_contracts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-[#64748B] text-[14.5px]">
                      Chưa có Hợp đồng tương tự. Nhấn &ldquo;Nhập từ Excel (.xlsx)&rdquo; hoặc
                      &ldquo;Thêm Hợp đồng Tương tự&rdquo; để khai báo.
                    </td>
                  </tr>
                ) : (
                  draft.similar_contracts.map((ct, idx) => (
                    <tr key={ct.id} className="hover:bg-[#F8FAFC]">
                      <td className="p-3 align-top">
                        <input
                          type="text"
                          value={ct.contract_code}
                          onChange={(e) => {
                            const next = [...draft.similar_contracts];
                            next[idx] = { ...ct, contract_code: e.target.value };
                            setDraft({ ...draft, similar_contracts: next });
                          }}
                          placeholder="Mã hợp đồng"
                          className="w-full h-10 px-3 rounded border border-[#CBD5E1] font-mono"
                        />
                      </td>
                      <td className="p-3 align-top">
                        <input
                          type="text"
                          value={ct.project_name}
                          onChange={(e) => {
                            const next = [...draft.similar_contracts];
                            next[idx] = { ...ct, project_name: e.target.value };
                            setDraft({ ...draft, similar_contracts: next });
                          }}
                          placeholder="Tên dự án / hợp đồng"
                          className="w-full h-10 px-3 rounded border border-[#CBD5E1]"
                        />
                      </td>
                      <td className="p-3 align-top">
                        <input
                          type="text"
                          value={ct.client}
                          onChange={(e) => {
                            const next = [...draft.similar_contracts];
                            next[idx] = { ...ct, client: e.target.value };
                            setDraft({ ...draft, similar_contracts: next });
                          }}
                          placeholder="Chủ đầu tư"
                          className="w-full h-10 px-3 rounded border border-[#CBD5E1]"
                        />
                      </td>
                      <td className="p-3 align-top min-w-[240px]">
                        <VndCurrencyInput
                          compact
                          value={ct.value_vnd}
                          onChange={(val) => {
                            const next = [...draft.similar_contracts];
                            next[idx] = { ...ct, value_vnd: val };
                            setDraft({ ...draft, similar_contracts: next });
                          }}
                          ariaLabel={`Giá trị hợp đồng ${ct.contract_code}`}
                        />
                      </td>
                      <td className="p-3 align-top min-w-[240px] space-y-2">
                        <select
                          value={ct.status || 'completed'}
                          onChange={(e) => {
                            const nextStatus = e.target.value as 'completed' | 'ongoing';
                            const next = [...draft.similar_contracts];
                            next[idx] = {
                              ...ct,
                              status: nextStatus,
                              certificate_status:
                                nextStatus === 'ongoing' ? 'Đang thực hiện dở dang' : 'Đã nghiệm thu',
                              remaining_value_vnd:
                                nextStatus === 'completed' ? 0 : ct.remaining_value_vnd || 0,
                            };
                            setDraft({ ...draft, similar_contracts: next });
                          }}
                          className="w-full h-10 px-2.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[13.5px] font-medium text-[#0F172A]"
                        >
                          <option value="completed">Đã hoàn thành</option>
                          <option value="ongoing">Đang thực hiện dở dang</option>
                        </select>
                        {ct.status === 'ongoing' && (
                          <div>
                            <div className="text-[12.5px] text-[#B45309] font-medium mb-1">
                              Giá trị khối lượng còn lại:
                            </div>
                            <VndCurrencyInput
                              compact
                              value={ct.remaining_value_vnd || 0}
                              onChange={(val) => {
                                const next = [...draft.similar_contracts];
                                next[idx] = { ...ct, remaining_value_vnd: val };
                                setDraft({ ...draft, similar_contracts: next });
                              }}
                              ariaLabel={`Giá trị còn lại hợp đồng ${ct.contract_code}`}
                            />
                          </div>
                        )}
                      </td>
                      <td className="p-3 align-top">
                        <input
                          type="date"
                          value={ct.completion_date}
                          onChange={(e) => {
                            const next = [...draft.similar_contracts];
                            next[idx] = { ...ct, completion_date: e.target.value };
                            setDraft({ ...draft, similar_contracts: next });
                          }}
                          className="w-full h-10 px-3 rounded border border-[#CBD5E1] font-mono"
                        />
                      </td>
                      <td className="p-3 text-center align-top">
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              similar_contracts: draft.similar_contracts.filter(
                                (x) => x.id !== ct.id
                              ),
                            })
                          }
                          className="p-2 text-[#64748B] hover:text-[#B91C1C]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 2-Step Excel Import Modal */}
      <VaultExcelImportModal
        isOpen={isExcelModalOpen}
        onClose={() => setExcelModalOpen(false)}
        currentVault={draft}
        onConfirmImport={async (nextVault, summaryText) => {
          await saveVaultChanges(nextVault);
          setDraft(nextVault);
          showToast(summaryText);
        }}
      />
    </div>
  );
};
