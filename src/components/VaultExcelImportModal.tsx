import React, { useEffect, useState } from 'react';
import {
  X,
  UploadCloud,
  FileSpreadsheet,
  Download,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ArrowLeft,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { getVaultExcelTemplateUrl, importVaultExcelApi } from '../services/api';
import { CapabilityVault, VaultExcelImportPreview } from '../types/bid';
import { formatVndWithWords } from '../utils/currency';

interface VaultExcelImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentVault: CapabilityVault;
  onConfirmImport: (nextVault: CapabilityVault, summaryText: string) => Promise<void>;
}

export const VaultExcelImportModal: React.FC<VaultExcelImportModalProps> = ({
  isOpen,
  onClose,
  currentVault,
  onConfirmImport,
}) => {
  const { llmConfig } = useBidGuard();
  const [step, setStep] = useState<'upload' | 'preview'>('upload');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<VaultExcelImportPreview | null>(null);
  const [showMappings, setShowMappings] = useState(true);
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');

  useEffect(() => {
    if (!isOpen) {
      setStep('upload');
      setSelectedFiles([]);
      setPreview(null);
      setErrorMsg(null);
      setLoading(false);
      setSaving(false);
      setImportMode('merge');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleFilesAdded = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => {
      const low = f.name.toLowerCase();
      return low.endsWith('.xlsx') || low.endsWith('.csv');
    });
    if (incoming.length === 0) {
      setErrorMsg('Vui lòng chọn tệp định dạng .xlsx hoặc .csv.');
      return;
    }
    setErrorMsg(null);
    setSelectedFiles(incoming);
  };

  const handleAnalyzeExcel = async () => {
    if (selectedFiles.length === 0) {
      setErrorMsg('Vui lòng chọn ít nhất một tệp .xlsx hoặc .csv.');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await importVaultExcelApi(selectedFiles, llmConfig);
      if (
        res.detected_sheets.length === 0 &&
        res.parsed_data.personnel.length === 0 &&
        res.parsed_data.financials.length === 0 &&
        res.parsed_data.contracts.length === 0
      ) {
        setErrorMsg(
          res.warnings.length > 0
            ? res.warnings.join(' ')
            : 'Không tìm thấy bảng dữ liệu phù hợp trong tệp đã chọn.'
        );
        return;
      }
      setPreview(res);
      setStep('preview');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể đọc tệp Excel.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async () => {
    if (!preview) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const { company_info, personnel, financials, contracts } = preview.parsed_data;

      let nextVault: CapabilityVault;
      const incomingSectors =
        company_info.business_sectors && company_info.business_sectors.length > 0
          ? company_info.business_sectors
          : undefined;
      if (importMode === 'replace') {
        nextVault = {
          ...currentVault,
          company_name: company_info.company_name ?? currentVault.company_name,
          tax_code: company_info.tax_code ?? currentVault.tax_code,
          credit_limit_vnd: company_info.credit_limit_vnd ?? currentVault.credit_limit_vnd,
          iso_certifications: company_info.iso_certifications ?? currentVault.iso_certifications,
          business_sectors: incomingSectors ?? currentVault.business_sectors,
          is_sample_profile: false,
          engineers: personnel.length > 0 ? personnel : currentVault.engineers,
          financials: financials.length > 0 ? financials : currentVault.financials,
          similar_contracts: contracts.length > 0 ? contracts : currentVault.similar_contracts,
        };
      } else {
        // Merge: deduplicate financial years by year, append personnel & contracts cleanly
        const finByYear = new Map(currentVault.financials.map((f) => [f.year, f]));
        for (const f of financials) {
          finByYear.set(f.year, f);
        }
        const mergedSectors = incomingSectors
          ? Array.from(new Set([...(currentVault.business_sectors || []), ...incomingSectors]))
          : currentVault.business_sectors;
        nextVault = {
          ...currentVault,
          company_name: company_info.company_name || currentVault.company_name,
          tax_code: company_info.tax_code || currentVault.tax_code,
          credit_limit_vnd: company_info.credit_limit_vnd || currentVault.credit_limit_vnd,
          iso_certifications: company_info.iso_certifications || currentVault.iso_certifications,
          business_sectors: mergedSectors,
          is_sample_profile: false,
          engineers: [...currentVault.engineers, ...personnel],
          financials: Array.from(finByYear.values()).sort((a, b) => a.year - b.year),
          similar_contracts: [...currentVault.similar_contracts, ...contracts],
        };
      }

      const parts: string[] = [];
      if (personnel.length > 0) parts.push(`${personnel.length} dòng Nhân sự & Chứng chỉ`);
      if (financials.length > 0) parts.push(`${financials.length} năm BCTC`);
      if (contracts.length > 0) parts.push(`${contracts.length} Hợp đồng tương tự`);
      const modeLabel = importMode === 'replace' ? 'thay thế' : 'gộp thêm';

      await onConfirmImport(
        nextVault,
        `Đã ${modeLabel} ${parts.join(', ') || 'thông tin doanh nghiệp'} từ Excel và lưu thành công.`
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi lưu dữ liệu nhập từ Excel.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1F3A]/45 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Nhập Hồ sơ Năng lực từ Excel"
        className="bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg w-full max-w-[820px] max-h-[90vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-[18px] font-semibold text-[#0F172A]">
              Nhập Hồ sơ Năng lực từ Excel (.xlsx / .csv)
            </h2>
            <p className="text-[14px] text-[#475569] mt-0.5">
              {step === 'upload'
                ? 'Bước 1/2: Chọn tệp Excel hiện có của công ty — hệ thống tự nhận diện cột.'
                : 'Bước 2/2: Kiểm tra dữ liệu đã bóc tách trước khi lưu vào Hồ sơ Công ty.'}
            </p>
          </div>
          <button
            type="button"
            disabled={loading || saving}
            onClick={onClose}
            className="p-2 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
            aria-label="Đóng cửa sổ nhập Excel"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {step === 'upload' && (
            <>
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  handleFilesAdded(e.dataTransfer.files);
                }}
                className={`block border-2 border-dashed rounded-lg px-6 py-10 text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-[#0B1F3A] bg-[#F1F5F9]'
                    : selectedFiles.length > 0
                      ? 'border-[#99F6E4] bg-[#F0FDFA]/40'
                      : 'border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9]/70'
                }`}
              >
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  multiple
                  disabled={loading}
                  onChange={(e) => e.target.files && handleFilesAdded(e.target.files)}
                  className="hidden"
                />
                <div className="flex flex-col items-center">
                  {selectedFiles.length > 0 ? (
                    <FileSpreadsheet className="w-10 h-10 text-[#0F766E] mb-3" strokeWidth={1.5} />
                  ) : (
                    <UploadCloud className="w-10 h-10 text-[#64748B] mb-3" strokeWidth={1.5} />
                  )}
                  <div className="text-[15.5px] font-semibold text-[#0F172A]">
                    {selectedFiles.length > 0
                      ? `Đã chọn ${selectedFiles.length} tệp: ${selectedFiles
                          .map((f) => f.name)
                          .join(', ')}`
                      : 'Kéo thả 1 hoặc nhiều tệp Excel (.xlsx / .csv) vào đây, hoặc bấm để chọn'}
                  </div>
                  <p className="text-[14px] text-[#64748B] mt-2 max-w-[600px] leading-relaxed">
                    Hệ thống tự động nhận diện cột Vị trí, Mức lương, Chứng chỉ, Hạn hiệu lực, BCTC
                    và Hợp đồng — không bắt buộc đặt tên cột cố định.
                  </p>
                </div>
              </label>

              <div className="flex items-center justify-between gap-3 flex-wrap text-[14px] text-[#475569]">
                <span>Hỗ trợ workbook nhiều sheet, ô gộp (merged cells) và nhiều chứng chỉ/nhân sự.</span>
                <a
                  href={getVaultExcelTemplateUrl()}
                  download="Mau_Ho_So_Nang_Luc_Cong_Ty.xlsx"
                  className="inline-flex items-center gap-1.5 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>Tải file Excel mẫu trống (.xlsx)</span>
                </a>
              </div>
            </>
          )}

          {step === 'preview' && preview && (
            <>
              {/* Auto-detected Summary Pills */}
              <div className="flex flex-wrap items-center gap-2.5">
                {preview.parsed_data.personnel.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] text-[13.5px] font-semibold">
                    <CheckCircle2 className="w-4 h-4" />
                    {preview.parsed_data.personnel.length} Nhân sự &amp; Chứng chỉ
                  </span>
                )}
                {preview.parsed_data.financials.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#F0F9FF] text-[#0369A1] border border-[#BAE6FD] text-[13.5px] font-semibold">
                    <CheckCircle2 className="w-4 h-4" />
                    {preview.parsed_data.financials.length} năm BCTC
                  </span>
                )}
                {preview.parsed_data.contracts.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#F1F5F9] text-[#0B1F3A] border border-[#CBD5E1] text-[13.5px] font-semibold">
                    <CheckCircle2 className="w-4 h-4" />
                    {preview.parsed_data.contracts.length} Hợp đồng Tương tự
                  </span>
                )}
                {Object.keys(preview.parsed_data.company_info || {}).length > 0 && (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#F1F5F9] text-[#0B1F3A] border border-[#CBD5E1] text-[13.5px] font-semibold">
                    <CheckCircle2 className="w-4 h-4" />
                    Thông tin Doanh nghiệp
                  </span>
                )}
              </div>

              {/* Collapsible Column Mapping Verification */}
              <div className="border border-[#E2E8F0] rounded-md overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowMappings((v) => !v)}
                  className="w-full px-4 py-3 bg-[#F8FAFC] flex items-center justify-between text-[14px] font-semibold text-[#0B1F3A]"
                >
                  <span>
                    Chi tiết nhận diện cấu trúc ({preview.detected_sheets.length} sheet)
                  </span>
                  {showMappings ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
                {showMappings && (
                  <div className="p-4 divide-y divide-[#E2E8F0] space-y-3">
                    {preview.detected_sheets.map((sh, idx) => (
                      <div key={idx} className={idx > 0 ? 'pt-3' : ''}>
                        <div className="flex items-center justify-between gap-2 text-[13.5px] mb-2">
                          <span className="font-semibold text-[#0F172A]">
                            Sheet &ldquo;{sh.sheet_name}&rdquo; ({sh.file_name}) →{' '}
                            <span className="text-[#0F766E]">{sh.sheet_type_label}</span>
                          </span>
                          <span className="font-mono text-[12.5px] text-[#64748B]">
                            Hàng tiêu đề #{sh.header_row} • {sh.row_count} dòng
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sh.column_mappings.map((m, mi) => (
                            <span
                              key={mi}
                              className="px-2.5 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0] text-[12.5px] text-[#334155]"
                            >
                              Cột &ldquo;{m.source_column}&rdquo; →{' '}
                              <strong className="text-[#0B1F3A]">{m.target_label}</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Warnings Box */}
              {preview.warnings.length > 0 && (
                <div className="p-4 rounded-md bg-[#FFFBEB] border border-[#FDE68A] text-[13.5px] text-[#92400E] space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-[#B45309]" />
                    <span>Lưu ý khi đọc tệp ({preview.warnings.length}):</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {preview.warnings.slice(0, 6).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Preview Table: Personnel */}
              {preview.parsed_data.personnel.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[14px] font-semibold text-[#0F172A]">
                    Xem trước Nhân sự &amp; Chứng chỉ ({preview.parsed_data.personnel.length} dòng)
                  </div>
                  <div className="border border-[#E2E8F0] rounded-md overflow-auto max-h-[240px]">
                    <table className="w-full border-collapse text-[13.5px]">
                      <thead className="sticky top-0 bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">Họ và tên</th>
                          <th className="py-2.5 px-3 font-semibold">Vị trí / Chức danh</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Mức lương/tháng</th>
                          <th className="py-2.5 px-3 font-semibold">Chứng chỉ</th>
                          <th className="py-2.5 px-3 font-mono">Hết hạn</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {preview.parsed_data.personnel.slice(0, 50).map((p) => (
                          <tr key={p.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-3 font-medium text-[#0F172A]">{p.full_name}</td>
                            <td className="py-2.5 px-3 text-[#334155]">{p.role || '—'}</td>
                            <td className="py-2.5 px-3 font-mono text-right text-[#0F766E] tabular-nums whitespace-nowrap">
                              {p.salary_vnd ? formatVndWithWords(p.salary_vnd) : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-[#0B1F3A]">{p.certificate_name || '—'}</td>
                            <td className="py-2.5 px-3 font-mono text-[#475569] tabular-nums whitespace-nowrap">
                              {p.expiry_date || 'Không hạn'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Preview Summary for Financials & Contracts */}
              {preview.parsed_data.financials.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[14px] font-semibold text-[#0F172A]">
                    Xem trước Tài chính &amp; BCTC ({preview.parsed_data.financials.length} năm)
                  </div>
                  <div className="border border-[#E2E8F0] rounded-md overflow-x-auto">
                    <table className="w-full border-collapse text-[13.5px]">
                      <thead className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                        <tr>
                          <th className="py-2 px-3 font-mono">Năm</th>
                          <th className="py-2 px-3 font-semibold text-right">Doanh thu thuần</th>
                          <th className="py-2 px-3 font-semibold text-right">Tài sản ròng</th>
                          <th className="py-2 px-3 font-semibold text-right">Lợi nhuận sau thuế</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {preview.parsed_data.financials.map((f, i) => (
                          <tr key={i}>
                            <td className="py-2 px-3 font-mono font-semibold">{f.year}</td>
                            <td className="py-2 px-3 font-mono text-right tabular-nums">
                              {formatVndWithWords(f.revenue_vnd)}
                            </td>
                            <td className="py-2 px-3 font-mono text-right tabular-nums">
                              {formatVndWithWords(f.net_worth_vnd)}
                            </td>
                            <td className="py-2 px-3 font-mono text-right tabular-nums">
                              {formatVndWithWords(f.profit_after_tax_vnd)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {preview.parsed_data.contracts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[14px] font-semibold text-[#0F172A]">
                    Xem trước Hợp đồng Tương tự ({preview.parsed_data.contracts.length} HĐ)
                  </div>
                  <div className="border border-[#E2E8F0] rounded-md overflow-auto max-h-[160px]">
                    <table className="w-full border-collapse text-[13.5px]">
                      <thead className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                        <tr>
                          <th className="py-2 px-3 font-mono">Mã HĐ</th>
                          <th className="py-2 px-3 font-semibold">Tên dự án</th>
                          <th className="py-2 px-3 font-semibold text-right">Giá trị</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {preview.parsed_data.contracts.map((c) => (
                          <tr key={c.id}>
                            <td className="py-2 px-3 font-mono">{c.contract_code}</td>
                            <td className="py-2 px-3">{c.project_name}</td>
                            <td className="py-2 px-3 font-mono text-right tabular-nums whitespace-nowrap">
                              {formatVndWithWords(c.value_vnd)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Import Mode Selector */}
              <div className="p-4 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center gap-6 text-[14px]">
                <span className="font-semibold text-[#0F172A]">Chế độ nhập:</span>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#334155]">
                  <input
                    type="radio"
                    name="vaultImportMode"
                    checked={importMode === 'merge'}
                    onChange={() => setImportMode('merge')}
                    className="accent-[#0B1F3A]"
                  />
                  <span>Gộp thêm vào dữ liệu hiện có</span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#334155]">
                  <input
                    type="radio"
                    name="vaultImportMode"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                    className="accent-[#0B1F3A]"
                  />
                  <span>Thay thế toàn bộ dữ liệu cũ</span>
                </label>
              </div>
            </>
          )}

          {errorMsg && (
            <div className="px-4 py-3 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
          {step === 'preview' ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setStep('upload');
                setErrorMsg(null);
              }}
              className="h-10 px-4 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F1F5F9] text-[14px] font-medium text-[#334155] inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Chọn tệp khác</span>
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={loading || saving}
              onClick={onClose}
              className="h-10 px-4 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[14px] font-medium text-[#475569] hover:bg-[#F8FAFC]"
            >
              Hủy
            </button>

            {step === 'upload' ? (
              <button
                type="button"
                disabled={loading || selectedFiles.length === 0}
                onClick={handleAnalyzeExcel}
                className="h-10 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang tự động nhận diện...</span>
                  </>
                ) : (
                  <span>Tiếp tục xem trước</span>
                )}
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirm}
                className="h-10 px-5 rounded-md bg-[#0F766E] hover:bg-[#115E59] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang lưu...</span>
                  </>
                ) : (
                  <span>Xác nhận nhập &amp; Lưu</span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
