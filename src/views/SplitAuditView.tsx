import React, { useState } from 'react';
import {
  FileText,
  FileSpreadsheet,
  FileCode2,
  Building2,
  CheckCircle2,
  AlertOctagon,
  AlertTriangle,
  Lock,
  Unlock,
  ArrowRight,
  UserCheck,
  FilePlus2,
  Eye,
  ScanLine,
  UploadCloud,
  Scale,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { DocumentViewer } from '../components/DocumentViewer';
import { BoqViewer } from '../components/BoqViewer';
import { VnegpUploadBar } from '../components/VnegpUploadBar';
import { getRunPdfUrl } from '../services/api';
import { renderEmphasizedNumbers } from '../utils/numberHighlight';
import { classifyFindingSource } from '../utils/findingSource';
import { AuditFinding } from '../types/bid';

type FilterTab = 'all' | 'critical' | 'warning' | 'anti_lockin' | 'pass';

export const SplitAuditView: React.FC = () => {
  const {
    activeRun,
    selectedFindingId,
    activeDocTab,
    activeDocPage,
    setActiveDocTab,
    jumpToFinding,
    resolveFinding,
    toggleFindingClarification,
    hitlResolvedCount,
    hitlTotalBlocking,
    isExportUnlocked,
    setActiveView,
    setAnalyzeModalOpen,
  } = useBidGuard();

  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [ocrInputs, setOcrInputs] = useState<Record<string, string>>({});
  const [noteInputs, setNoteInputs] = useState<Record<string, string>>({});

  if (!activeRun) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-10 text-center">
        <UploadCloud className="w-10 h-10 text-[#94A3B8] mb-3" strokeWidth={1.5} />
        <h2 className="text-[18px] font-semibold text-[#0F172A]">
          Chưa có tài liệu E-HSMT để kiểm toán 3 chiều
        </h2>
        <p className="text-[15px] text-[#64748B] max-w-[480px] mt-1.5">
          Tải lên Hồ sơ mời thầu (.pdf hoặc .docx) để đối chiếu nội dung từng trang, bảng khối lượng
          BOQ và xác nhận các điểm rủi ro.
        </p>
        <button
          type="button"
          onClick={() => setAnalyzeModalOpen(true)}
          className="mt-5 h-11 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14.5px] font-semibold"
        >
          Thẩm định gói mới
        </button>
      </div>
    );
  }

  const findings = activeRun.findings;
  const filteredFindings = findings.filter((f) => {
    if (filterTab === 'all') return true;
    if (filterTab === 'anti_lockin') return f.category === 'anti_lockin';
    return f.severity === filterTab;
  });

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const warningCount = findings.filter((f) => f.severity === 'warning').length;
  const lockinCount = findings.filter((f) => f.category === 'anti_lockin').length;
  const passCount = findings.filter((f) => f.severity === 'pass').length;

  const getFilterTabClass = (tabId: FilterTab, active: boolean) => {
    if (!active) {
      return 'bg-[#FFFFFF] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]';
    }
    if (tabId === 'critical') return 'bg-[#DC2626] text-[#FFFFFF] border-[#DC2626]';
    if (tabId === 'warning') return 'bg-[#D97706] text-[#FFFFFF] border-[#D97706]';
    if (tabId === 'anti_lockin') return 'bg-[#991B1B] text-[#FFFFFF] border-[#991B1B]';
    if (tabId === 'pass') return 'bg-[#0F766E] text-[#FFFFFF] border-[#0F766E]';
    return 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]';
  };

  const getCardStyle = (finding: AuditFinding, isSelected: boolean) => {
    if (isSelected) {
      if (finding.severity === 'critical' && !finding.resolved) {
        return 'ring-2 ring-[#DC2626] bg-[#FEF2F2]/70 border-[#DC2626]';
      }
      if (finding.severity === 'warning' && !finding.resolved) {
        return 'ring-2 ring-[#D97706] bg-[#FFFBEB]/80 border-[#D97706]';
      }
      return 'ring-2 ring-[#0F766E] bg-[#F0FDFA]/75 border-[#0F766E]';
    }
    if (finding.resolved) {
      return 'border-[#99F6E4] bg-[#F0FDFA]/40 hover:border-[#0F766E]';
    }
    return 'border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#CBD5E1]';
  };

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {activeRun.attachment_status === 'requires_vnegp_or_manual_upload' && (
        <div className="px-4 py-2.5 border-b border-[#E2E8F0] bg-[#FFFFFF] shrink-0">
          <VnegpUploadBar />
        </div>
      )}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 min-h-0 overflow-hidden">
        {/* LEFT PANEL (50%) */}
        <div className="flex flex-col min-h-0 border-r border-[#E2E8F0] bg-[#FFFFFF]">
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#FFFFFF] flex items-center justify-between gap-2 flex-wrap">
            <div className="inline-flex p-1 rounded-md bg-[#F1F5F9] border border-[#E2E8F0]">
              <button
                type="button"
                onClick={() => setActiveDocTab('extracted')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[13.5px] font-semibold transition-colors ${
                  activeDocTab === 'extracted'
                    ? 'bg-[#FFFFFF] text-[#0B1F3A] border border-[#CBD5E1]'
                    : 'text-[#475569] hover:text-[#0F172A] border border-transparent'
                }`}
              >
                <FileText className="w-4 h-4" />
                <span>Nội dung ({activeRun.total_pages} trang)</span>
              </button>

              {activeRun.has_pdf_preview && (
                <button
                  type="button"
                  onClick={() => setActiveDocTab('pdf')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[13.5px] font-semibold transition-colors ${
                    activeDocTab === 'pdf'
                      ? 'bg-[#FFFFFF] text-[#0B1F3A] border border-[#CBD5E1]'
                      : 'text-[#475569] hover:text-[#0F172A] border border-transparent'
                  }`}
                >
                  <FileCode2 className="w-4 h-4 text-[#1D4ED8]" />
                  <span>Bản PDF gốc</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveDocTab('boq')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-[13.5px] font-semibold transition-colors ${
                  activeDocTab === 'boq'
                    ? 'bg-[#FFFFFF] text-[#0B1F3A] border border-[#CBD5E1]'
                    : 'text-[#475569] hover:text-[#0F172A] border border-transparent'
                }`}
              >
                <FileSpreadsheet className="w-4 h-4 text-[#0F766E]" />
                <span>BOQ ({activeRun.boq_rows.length})</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {activeDocTab === 'extracted' && <DocumentViewer />}
            {activeDocTab === 'pdf' && activeRun.has_pdf_preview && (
              <iframe
                key={`${activeRun.run_id}-p${activeDocPage}`}
                src={getRunPdfUrl(activeRun.run_id, activeDocPage)}
                title="Bản PDF gốc"
                className="w-full h-full border-0 bg-[#E2E8F0]"
              />
            )}
            {activeDocTab === 'boq' && <BoqViewer />}
          </div>
        </div>

        {/* RIGHT PANEL (50%) */}
        <div className="flex flex-col min-h-0 bg-[#F8FAFC]">
          {/* Vivid Color-Coded Filter Tabs */}
          <div className="px-5 py-3 bg-[#FFFFFF] border-b border-[#E2E8F0] flex items-center gap-2 flex-wrap">
            {(
              [
                { id: 'all', label: `Tất cả (${findings.length})` },
                { id: 'critical', label: `Cờ Đỏ (${criticalCount})` },
                { id: 'warning', label: `Cờ Vàng (${warningCount})` },
                { id: 'anti_lockin', label: `Cài cắm / Hạn chế CT (${lockinCount})` },
                { id: 'pass', label: `Đạt (${passCount})` },
              ] as { id: FilterTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`h-9 px-3.5 rounded-md text-[13.5px] font-semibold border transition-colors ${getFilterTabClass(
                  tab.id,
                  filterTab === tab.id
                )}`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Scrollable Finding Cards */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {filteredFindings.length === 0 ? (
              <div className="p-8 text-center bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg text-[14.5px] text-[#64748B]">
                Không có phát hiện nào trong bộ lọc này.
              </div>
            ) : (
              filteredFindings.map((finding) => {
                const isSelected = selectedFindingId === finding.id;
                const srcInfo = classifyFindingSource(finding);

                return (
                  <div
                    key={finding.id}
                    onClick={() => jumpToFinding(finding.id, 'extracted')}
                    className={`rounded-lg border p-5 cursor-pointer transition-all ${getCardStyle(
                      finding,
                      isSelected
                    )}`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        {finding.resolved ? (
                          <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold px-2.5 py-0.5 rounded bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Đã xử lý
                          </span>
                        ) : finding.severity === 'critical' ? (
                          <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold px-2.5 py-0.5 rounded bg-[#DC2626] text-[#FFFFFF] border border-[#DC2626]">
                            <AlertOctagon className="w-3.5 h-3.5" />
                            Cờ Đỏ • Cần duyệt
                          </span>
                        ) : finding.severity === 'warning' ? (
                          <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold px-2.5 py-0.5 rounded bg-[#D97706] text-[#FFFFFF] border border-[#D97706]">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            Cờ Vàng
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold px-2.5 py-0.5 rounded bg-[#D1FAE5] text-[#065F46] border border-[#99F6E4]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Đạt tiêu chuẩn
                          </span>
                        )}

                        {/* Anti-Lock-in / Competition Radar Badge */}
                        {finding.category === 'anti_lockin' && (
                          <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold px-2.5 py-0.5 rounded bg-[#FEF2F2] text-[#991B1B] border border-[#FECACA]">
                            <Scale className="w-3.5 h-3.5 shrink-0" />
                            <span>Cờ Cài cắm • Luật Đấu thầu 60/2026</span>
                          </span>
                        )}

                        {/* Unmistakable Source Origin Pill (Hồ sơ Năng lực vs E-HSMT Chủ đầu tư vs BOQ) */}
                        <span
                          className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold px-2.5 py-0.5 rounded border ${
                            srcInfo.origin === 'vault'
                              ? 'bg-[#EFF6FF] text-[#1E3A8A] border-[#BFDBFE]'
                              : srcInfo.origin === 'boq'
                                ? 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                                : 'bg-[#F1F5F9] text-[#0B1F3A] border-[#CBD5E1]'
                          }`}
                        >
                          {srcInfo.origin === 'vault' ? (
                            <Building2 className="w-3.5 h-3.5 shrink-0" />
                          ) : srcInfo.origin === 'boq' ? (
                            <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>Nguồn: {srcInfo.pillLabel}</span>
                        </span>
                      </div>

                      {finding.page_number ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            jumpToFinding(finding.id, 'extracted');
                          }}
                          className={`inline-flex items-center gap-1 font-mono text-[13px] font-semibold px-2.5 py-1 rounded border transition-colors ${
                            isSelected && finding.severity === 'critical'
                              ? 'bg-[#DC2626] text-[#FFFFFF] border-[#DC2626]'
                              : isSelected && finding.severity === 'warning'
                                ? 'bg-[#D97706] text-[#FFFFFF] border-[#D97706]'
                                : 'bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0B1F3A] border-[#CBD5E1]'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Trang {finding.page_number}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            jumpToFinding(finding.id, 'extracted');
                          }}
                          className={`inline-flex items-center gap-1 text-[12.5px] font-semibold px-2.5 py-1 rounded border transition-colors ${
                            isSelected && finding.severity === 'critical'
                              ? 'bg-[#DC2626] text-[#FFFFFF] border-[#DC2626]'
                              : 'bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[#0B1F3A] border-[#CBD5E1]'
                          }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Xem đối chiếu</span>
                        </button>
                      )}
                    </div>

                    <h3 className="text-[15.5px] font-semibold text-[#0F172A] mt-3 leading-snug">
                      {renderEmphasizedNumbers(finding.title)}
                    </h3>
                    <p className="text-[14.5px] text-[#334155] mt-1.5 leading-relaxed">
                      {renderEmphasizedNumbers(finding.summary)}
                    </p>

                    {finding.formula && (
                      <div
                        className={`mt-3 px-3.5 py-2.5 rounded font-mono text-[13px] border tabular-nums break-words font-medium ${
                          finding.severity === 'critical' && !finding.resolved
                            ? 'bg-[#FFFFFF] border-[#FECACA] text-[#B91C1C]'
                            : 'bg-[#FFFFFF] border-[#99F6E4] text-[#0F766E]'
                        }`}
                      >
                        {finding.formula}
                      </div>
                    )}

                    {finding.category === 'anti_lockin' && (finding.lockin_type || finding.legal_basis) && (
                      <div className="mt-2.5 px-3.5 py-2 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[13.5px] text-[#92400E] flex flex-wrap gap-x-4 gap-y-1">
                        {finding.lockin_type && (
                          <span>
                            <strong className="text-[#78350F]">Nhóm hạn chế:</strong>{' '}
                            {finding.lockin_type}
                          </span>
                        )}
                        {finding.legal_basis && (
                          <span>
                            <strong className="text-[#78350F]">Căn cứ pháp lý:</strong>{' '}
                            {finding.legal_basis}
                          </span>
                        )}
                      </div>
                    )}

                    {finding.business_impact && (
                      <div className="mt-2.5 text-[14px] text-[#475569] leading-relaxed">
                        <span className="font-semibold text-[#0F172A]">Tác động:</span>{' '}
                        {renderEmphasizedNumbers(finding.business_impact)}
                      </div>
                    )}

                    {finding.severity !== 'pass' && (
                      <div
                        className="mt-4 pt-3.5 border-t border-[#E2E8F0] space-y-3"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {finding.resolved ? (
                          <div className="text-[14px] text-[#0F766E] font-medium flex items-start gap-2">
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                            <span>
                              Đã xác nhận ({finding.resolved_at}): {finding.resolution_note}
                            </span>
                          </div>
                        ) : (
                          <>
                            {finding.suggested_replacement_label && (
                              <button
                                type="button"
                                onClick={() =>
                                  resolveFinding(finding.id, {
                                    note: finding.suggested_replacement_label!,
                                    swapEngineer: true,
                                  })
                                }
                                className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
                              >
                                <UserCheck className="w-4 h-4" />
                                <span>{finding.suggested_replacement_label}</span>
                              </button>
                            )}

                            {finding.engine === 'ocr-guardrail' && (
                              <div className="space-y-2.5">
                                <div className="text-[13.5px] font-medium text-[#475569] flex items-center gap-1.5">
                                  <ScanLine className="w-4 h-4 text-[#DC2626]" />
                                  <span>Kiểm tra bản PDF gốc và nhập xác nhận bằng mắt thường:</span>
                                </div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <input
                                    type="text"
                                    value={ocrInputs[finding.id] || ''}
                                    onChange={(e) =>
                                      setOcrInputs((prev) => ({
                                        ...prev,
                                        [finding.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="Nhập thông số hoặc xác nhận đã đọc PDF..."
                                    className="flex-1 min-w-[210px] h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[14px]"
                                  />
                                  <button
                                    type="button"
                                    disabled={!(ocrInputs[finding.id] || '').trim()}
                                    onClick={() =>
                                      resolveFinding(finding.id, {
                                        note: `Đã kiểm tra trực tiếp bản PDF gốc: ${(ocrInputs[finding.id] || '').trim()}`,
                                        manualOcrValue: (ocrInputs[finding.id] || '').trim(),
                                      })
                                    }
                                    className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[14px] font-semibold"
                                  >
                                    Xác nhận
                                  </button>
                                </div>
                              </div>
                            )}

                            {finding.is_hitl_blocking &&
                              finding.engine !== 'ocr-guardrail' &&
                              !finding.suggested_replacement_label && (
                                <div className="flex items-center gap-2 flex-wrap">
                                  <input
                                    type="text"
                                    value={noteInputs[finding.id] || ''}
                                    onChange={(e) =>
                                      setNoteInputs((prev) => ({
                                        ...prev,
                                        [finding.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="Ghi chú phương án xử lý..."
                                    className="flex-1 min-w-[190px] h-10 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[14px]"
                                  />
                                  <button
                                    type="button"
                                    onClick={() =>
                                      resolveFinding(finding.id, {
                                        note:
                                          (noteInputs[finding.id] || '').trim() ||
                                          'Đã rà soát và xác nhận phương án xử lý.',
                                      })
                                    }
                                    className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14px] font-semibold whitespace-nowrap"
                                  >
                                    Xác nhận xử lý
                                  </button>
                                </div>
                              )}
                          </>
                        )}

                        <div className="flex items-center gap-2.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => toggleFindingClarification(finding.id)}
                            className={`h-9 px-3.5 rounded-md text-[13.5px] font-semibold border inline-flex items-center gap-1.5 transition-colors ${
                              finding.in_clarification
                                ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                                : 'bg-[#FFFFFF] text-[#0B1F3A] border-[#CBD5E1] hover:bg-[#F1F5F9]'
                            }`}
                          >
                            <FilePlus2 className="w-4 h-4" />
                            <span>
                              {finding.in_clarification
                                ? finding.category === 'anti_lockin'
                                  ? 'Đã đưa vào Công văn Kiến nghị / Làm rõ'
                                  : 'Đã đưa vào Công văn Làm rõ'
                                : finding.category === 'anti_lockin'
                                  ? 'Đưa vào Công văn Kiến nghị / Làm rõ E-HSMT'
                                  : 'Đưa vào Công văn Làm rõ'}
                            </span>
                          </button>

                          {finding.engine === 'ocr-guardrail' && activeRun.has_pdf_preview && (
                            <button
                              type="button"
                              onClick={() => jumpToFinding(finding.id, 'pdf')}
                              className="h-9 px-3.5 rounded-md text-[13.5px] font-medium bg-[#FFFFFF] hover:bg-[#F1F5F9] text-[#1D4ED8] border border-[#CBD5E1] inline-flex items-center gap-1.5"
                            >
                              <FileCode2 className="w-4 h-4" />
                              <span>Xem PDF trang {finding.page_number}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* STICKY BOTTOM HITL GUARDRAIL BAR */}
      <footer className="h-[68px] shrink-0 bg-[#FFFFFF] border-t border-[#CBD5E1] px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0 flex-1">
          <div className="flex items-center gap-2 shrink-0">
            {isExportUnlocked ? (
              <Unlock className="w-4 h-4 text-[#0F766E]" />
            ) : (
              <Lock className="w-4 h-4 text-[#DC2626]" />
            )}
            <span className="text-[14px] font-semibold text-[#0F172A]">Tiến độ duyệt HITL:</span>
            <span
              className={`font-mono text-[14px] font-bold tabular-nums ${
                isExportUnlocked ? 'text-[#0F766E]' : 'text-[#DC2626]'
              }`}
            >
              {hitlResolvedCount} / {hitlTotalBlocking} Cờ Đỏ
            </span>
          </div>

          <div className="hidden md:block flex-1 max-w-[260px] h-2 bg-[#F1F5F9] rounded-full overflow-hidden border border-[#E2E8F0]">
            <div
              className={`h-full transition-all duration-500 ${
                isExportUnlocked ? 'bg-[#0F766E]' : 'bg-[#DC2626]'
              }`}
              style={{
                width: `${
                  hitlTotalBlocking === 0 ? 100 : (hitlResolvedCount / hitlTotalBlocking) * 100
                }%`,
              }}
            />
          </div>
        </div>

        <button
          type="button"
          disabled={!isExportUnlocked}
          onClick={() => setActiveView('drafting')}
          className={`h-10 inline-flex items-center gap-2 px-5 rounded-md text-[14px] font-semibold transition-colors shrink-0 ${
            isExportUnlocked
              ? 'bg-[#0F766E] hover:bg-[#115E59] text-[#FFFFFF] cursor-pointer'
              : 'bg-[#F1F5F9] text-[#64748B] border border-[#CBD5E1] cursor-not-allowed'
          }`}
        >
          {isExportUnlocked ? (
            <>
              <Unlock className="w-4 h-4" />
              <span>Mở Studio &amp; Xuất hồ sơ</span>
              <ArrowRight className="w-4 h-4" />
            </>
          ) : (
            <>
              <Lock className="w-4 h-4" />
              <span>Hoàn tất Cờ Đỏ để mở khóa xuất</span>
            </>
          )}
        </button>
      </footer>
    </div>
  );
};
