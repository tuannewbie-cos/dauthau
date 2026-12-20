import React, { useState } from 'react';
import {
  Download,
  FileText,
  Table2,
  ClipboardCheck,
  ShieldAlert,
  Lock,
  CheckCircle2,
  ArrowLeft,
  UploadCloud,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import {
  exportChecklistCsv,
  exportClarificationLetterDoc,
  exportComplianceMatrixCsv,
  groupClarificationFindings,
} from '../utils/exporters';

type StudioTab = 'letter' | 'matrix' | 'checklist';

export const DraftingStudioView: React.FC = () => {
  const {
    activeRun,
    vault,
    isExportUnlocked,
    hitlResolvedCount,
    hitlTotalBlocking,
    toggleChecklistItem,
    setActiveView,
    setAnalyzeModalOpen,
  } = useBidGuard();

  const [activeTab, setActiveTab] = useState<StudioTab>('letter');
  const [downloadToast, setDownloadToast] = useState<string | null>(null);

  if (!activeRun) {
    return (
      <div className="p-12 text-center max-w-[540px] mx-auto">
        <UploadCloud className="w-10 h-10 text-[#94A3B8] mx-auto mb-3" strokeWidth={1.5} />
        <h2 className="text-[18px] font-semibold text-[#0F172A]">
          Chưa có hồ sơ thẩm định để xuất văn bản
        </h2>
        <p className="text-[15px] text-[#64748B] mt-1.5">
          Tải lên Hồ sơ mời thầu để hệ thống tự động soạn bản nháp Công văn Làm rõ (.doc) và Bảng
          Đáp ứng Kỹ thuật (.csv).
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

  const showToast = (msg: string) => {
    setDownloadToast(msg);
    window.setTimeout(() => setDownloadToast(null), 3200);
  };

  const clarificationFindings = activeRun.findings.filter((f) => f.in_clarification);
  const clarificationSections = groupClarificationFindings(clarificationFindings);
  const hasAntiLockin = clarificationFindings.some((f) => f.category === 'anti_lockin');

  return (
    <div className="p-7 max-w-[1440px] mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#0F172A]">
            Soạn nháp &amp; Xuất Hồ sơ Nghiệp vụ
          </h1>
          <p className="text-[15px] text-[#475569] mt-1">
            Tổng hợp trực tiếp từ kết quả thẩm định để tải xuống bản Word (.doc) và Excel (.csv).
          </p>
        </div>

        {downloadToast && (
          <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md bg-[#F0FDFA] border border-[#99F6E4] text-[#0F766E] text-[14px] font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            <span>{downloadToast}</span>
          </div>
        )}
      </div>

      {!isExportUnlocked && (
        <div className="p-4 rounded-lg bg-[#FEF2F2] border border-[#FECACA] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5 text-[14px] text-[#991B1B]">
            <Lock className="w-5 h-5 text-[#B91C1C] shrink-0 mt-0.5" />
            <span>
              <strong>
                Khóa duyệt HITL đang bật ({hitlResolvedCount}/{hitlTotalBlocking} Cờ Đỏ đã xử lý):
              </strong>{' '}
              Hoàn tất xác nhận toàn bộ Cờ Đỏ tại màn hình Kiểm toán 3 chiều để mở khóa tải tệp
              chính thức.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveView('audit')}
            className="h-10 px-4 rounded-md bg-[#B91C1C] hover:bg-[#991B1B] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay lại xử lý Cờ Đỏ</span>
          </button>
        </div>
      )}

      {/* 3 Studio Tabs */}
      <div className="border-b border-[#E2E8F0] flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveTab('letter')}
          className={`inline-flex items-center gap-2 px-4 py-3 text-[14.5px] font-semibold border-b-2 transition-colors ${
            activeTab === 'letter'
              ? 'border-[#0B1F3A] text-[#0B1F3A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>Công văn Làm rõ E-HSMT ({clarificationFindings.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('matrix')}
          className={`inline-flex items-center gap-2 px-4 py-3 text-[14.5px] font-semibold border-b-2 transition-colors ${
            activeTab === 'matrix'
              ? 'border-[#0B1F3A] text-[#0B1F3A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <Table2 className="w-4 h-4" />
          <span>Bảng Đáp ứng Kỹ thuật ({activeRun.compliance_rows.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('checklist')}
          className={`inline-flex items-center gap-2 px-4 py-3 text-[14.5px] font-semibold border-b-2 transition-colors ${
            activeTab === 'checklist'
              ? 'border-[#0B1F3A] text-[#0B1F3A]'
              : 'border-transparent text-[#64748B] hover:text-[#0F172A]'
          }`}
        >
          <ClipboardCheck className="w-4 h-4" />
          <span>Checklist &amp; Nhật ký Phê duyệt ({activeRun.audit_logs.length})</span>
        </button>
      </div>

      {/* TAB 1: CLARIFICATION LETTER */}
      {activeTab === 'letter' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg px-5 py-4">
            <div className="text-[14.5px] text-[#475569]">
              Tổng hợp các nội dung đã chọn làm rõ theo thể thức văn bản hành chính.
            </div>
            <button
              type="button"
              disabled={!isExportUnlocked}
              onClick={() => {
                exportClarificationLetterDoc(activeRun, vault);
                showToast('Đã tải xuống Công văn Làm rõ (.doc)');
              }}
              className="h-10 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#CBD5E1] disabled:text-[#64748B] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Tải xuống Công văn (.doc)</span>
            </button>
          </div>

          <div className="bg-[#E2E8F0]/70 border border-[#CBD5E1] rounded-lg p-6 flex justify-center">
            <div className="bg-[#FFFFFF] border border-[#CBD5E1] w-full max-w-[820px] px-12 py-10 text-[#0F172A] text-[14.5px] leading-[1.75]">
              <div className="grid grid-cols-2 gap-6 text-center mb-6">
                <div>
                  <div className="font-bold uppercase text-[13.5px] text-[#0B1F3A]">
                    {vault.company_name || 'NHÀ THẦU THAM DỰ'}
                  </div>
                  <div className="text-[13px] text-[#475569] mt-0.5 font-mono">
                    Số: ..../CV-BG-{activeRun.metadata.bid_code || activeRun.run_id.slice(0, 10)}
                  </div>
                  <div className="w-24 h-px bg-[#0F172A] mx-auto mt-1.5" />
                </div>
                <div>
                  <div className="font-bold uppercase text-[13.5px]">
                    CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
                  </div>
                  <div className="font-bold text-[13.5px]">Độc lập - Tự do - Hạnh phúc</div>
                  <div className="w-36 h-px bg-[#0F172A] mx-auto mt-1" />
                </div>
              </div>

              <div className="text-center font-bold text-[16px] uppercase text-[#0B1F3A] mt-6">
                {hasAntiLockin
                  ? 'V/V: ĐỀ NGHỊ LÀM RÕ & KIẾN NGHỊ HỒ SƠ MỜI THẦU (E-HSMT)'
                  : 'V/V: ĐỀ NGHỊ LÀM RÕ HỒ SƠ MỜI THẦU (E-HSMT)'}
              </div>
              <div className="text-center italic text-[14px] text-[#475569] mb-6">
                {activeRun.metadata.package_name}
              </div>

              <p className="mb-3">
                <strong>Kính gửi:</strong> {activeRun.metadata.procuring_entity || 'Bên mời thầu'}
              </p>
              <p className="mb-4 text-justify">
                Căn cứ Hồ sơ mời thầu qua mạng (E-HSMT) của gói thầu{' '}
                <strong>{activeRun.metadata.package_name}</strong>
                {activeRun.metadata.bid_code ? ` (Mã E-TBMT: ${activeRun.metadata.bid_code})` : ''}.
                Nhà thầu kính đề nghị Bên mời thầu làm rõ các nội dung sau:
              </p>

              <div className="space-y-5 my-4">
                {clarificationSections.length === 0 ? (
                  <div className="p-4 rounded bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] text-[14px]">
                    Chưa có mục nào được chọn đưa vào Công văn làm rõ. Quay lại{' '}
                    <button
                      type="button"
                      onClick={() => setActiveView('audit')}
                      className="underline font-semibold"
                    >
                      Kiểm toán 3 chiều
                    </button>{' '}
                    và chọn <strong>&ldquo;Đưa vào Công văn Làm rõ&rdquo;</strong>.
                  </div>
                ) : (
                  (() => {
                    let seq = 0;
                    return clarificationSections.map((section) => (
                      <div key={section.roman} className="space-y-3">
                        <div className="font-bold text-[14.5px] uppercase text-[#0B1F3A] border-b border-[#E2E8F0] pb-1">
                          {section.roman}. {section.heading}
                        </div>
                        {section.items.map((f) => {
                          seq += 1;
                          const isLockin = f.category === 'anti_lockin';
                          return (
                            <div
                              key={f.id}
                              className={`p-4 rounded bg-[#F8FAFC] border-l-4 space-y-1.5 ${
                                isLockin ? 'border-[#991B1B]' : 'border-[#0B1F3A]'
                              }`}
                            >
                              <div className="font-semibold text-[#0B1F3A]">
                                {seq}. {f.title}
                                {f.page_number ? ` (Trang ${f.page_number})` : ''}:
                              </div>
                              <p className="text-justify text-[#334155]">
                                {f.clarification_question || f.summary}
                              </p>
                              {isLockin && f.legal_basis && (
                                <p className="text-[13.5px] text-[#991B1B] font-medium">
                                  Căn cứ pháp lý: {f.legal_basis}
                                </p>
                              )}
                              {(f.clarification_recommendation || f.business_impact) && (
                                <p className="italic text-[#0F172A]">
                                  Kiến nghị: {f.clarification_recommendation || f.business_impact}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ));
                  })()
                )}
              </div>

              <p className="mt-5 text-justify">
                Kính mong Quý Đơn vị sớm phản hồi trên Hệ thống mạng đấu thầu quốc gia. Trân trọng
                cảm ơn!
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: COMPLIANCE MATRIX */}
      {activeTab === 'matrix' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg px-5 py-4">
            <div className="text-[14.5px] text-[#475569]">
              Bảng Đáp ứng Kỹ thuật &amp; Năng lực đối chiếu từ E-HSMT và Hồ sơ Công ty.
            </div>
            <button
              type="button"
              disabled={!isExportUnlocked}
              onClick={() => {
                exportComplianceMatrixCsv(activeRun, activeRun.compliance_rows);
                showToast('Đã tải xuống Ma trận Đáp ứng (.csv)');
              }}
              className="h-10 px-5 rounded-md bg-[#0F766E] hover:bg-[#115E59] disabled:bg-[#CBD5E1] disabled:text-[#64748B] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Tải xuống Excel (.csv)</span>
            </button>
          </div>

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-x-auto">
            <table className="w-full border-collapse text-[14px]">
              <thead>
                <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                  <th className="py-3.5 px-4 font-mono w-14">STT</th>
                  <th className="py-3.5 px-4 font-semibold w-52">Hạng mục E-HSMT</th>
                  <th className="py-3.5 px-4 font-mono w-28">Trang</th>
                  <th className="py-3.5 px-4 font-semibold">Yêu cầu bắt buộc</th>
                  <th className="py-3.5 px-4 font-semibold">Đáp ứng của Nhà thầu</th>
                  <th className="py-3.5 px-4 font-semibold w-44">Bằng chứng</th>
                  <th className="py-3.5 px-4 font-semibold w-32 text-center">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {activeRun.compliance_rows.map((row) => (
                  <tr key={row.stt} className="hover:bg-[#F8FAFC] align-top">
                    <td className="py-3.5 px-4 font-mono text-[#64748B] tabular-nums">{row.stt}</td>
                    <td className="py-3.5 px-4 font-semibold text-[#0B1F3A]">{row.category}</td>
                    <td className="py-3.5 px-4 font-mono text-[13px] text-[#475569]">
                      {row.page_ref}
                    </td>
                    <td className="py-3.5 px-4 text-[#334155] leading-relaxed">{row.requirement}</td>
                    <td className="py-3.5 px-4 text-[#0F172A] leading-relaxed">
                      {row.contractor_response}
                    </td>
                    <td className="py-3.5 px-4 text-[13px] text-[#475569]">{row.vault_evidence}</td>
                    <td className="py-3.5 px-4 text-center">
                      <span
                        className={`inline-block text-[13px] font-semibold px-2.5 py-0.5 rounded border whitespace-nowrap ${
                          row.status === 'Đạt'
                            ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                            : row.status === 'Cần làm rõ'
                              ? 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                              : 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CHECKLIST & AUDIT TRAIL */}
      {activeTab === 'checklist' && (
        <div className="space-y-6">
          <div className="p-4 rounded-lg bg-[#F0F9FF] border border-[#BAE6FD] flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-[#0369A1] shrink-0 mt-0.5" />
            <div className="text-[14px] text-[#0C4A6E] leading-relaxed">
              <strong>Nguyên tắc an toàn pháp lý:</strong> BidGuard AI chỉ hỗ trợ thẩm định rủi ro
              và chuẩn bị bản nháp. Hệ thống <strong>không tự chốt giá</strong>,{' '}
              <strong>không tự ký số</strong> và <strong>không tự nộp thầu</strong>.
            </div>
          </div>

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-[#0F172A]">
                Checklist Chuẩn bị Nộp thầu
              </h2>
              <button
                type="button"
                onClick={() => {
                  exportChecklistCsv(activeRun, activeRun.checklist);
                  showToast('Đã tải xuống Checklist (.csv)');
                }}
                className="h-9 px-3.5 rounded-md bg-[#FFFFFF] hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[13.5px] font-semibold text-[#0B1F3A] inline-flex items-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Xuất Checklist</span>
              </button>
            </div>
            <div className="divide-y divide-[#E2E8F0]">
              {activeRun.checklist.map((item) => (
                <label
                  key={item.id}
                  className="px-5 py-4 flex items-start gap-3 hover:bg-[#F8FAFC] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => toggleChecklistItem(item.id)}
                    className="mt-1 accent-[#0F766E]"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span
                        className={`text-[14.5px] font-medium ${
                          item.done ? 'line-through text-[#64748B]' : 'text-[#0F172A]'
                        }`}
                      >
                        <span className="font-mono text-[13px] text-[#64748B] mr-2">{item.id}</span>
                        {item.title}
                      </span>
                      <span className="text-[13.5px] text-[#475569] font-medium">{item.owner}</span>
                    </div>
                    {item.note && (
                      <div className="text-[13.5px] text-[#64748B] mt-0.5">{item.note}</div>
                    )}
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
              <h2 className="text-[16px] font-semibold text-[#0F172A]">
                Nhật ký Phê duyệt &amp; Kiểm toán
              </h2>
              <span className="font-mono text-[13px] text-[#64748B] tabular-nums">
                {activeRun.audit_logs.length} bản ghi
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[14px]">
                <thead>
                  <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                    <th className="py-3 px-4 font-mono w-44">Thời điểm</th>
                    <th className="py-3 px-4 font-semibold w-44">Người thực hiện</th>
                    <th className="py-3 px-4 font-semibold w-56">Hành động</th>
                    <th className="py-3 px-4 font-semibold">Chi tiết</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {activeRun.audit_logs.map((log) => (
                    <tr key={log.id} className="hover:bg-[#F8FAFC] align-top">
                      <td className="py-3.5 px-4 font-mono text-[13px] text-[#475569] tabular-nums whitespace-nowrap">
                        {log.timestamp}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#0F172A]">{log.actor}</div>
                        <div className="text-[13px] text-[#64748B]">{log.role}</div>
                      </td>
                      <td className="py-3.5 px-4 font-medium text-[#0B1F3A]">{log.action}</td>
                      <td className="py-3.5 px-4 text-[#334155] leading-relaxed">{log.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
