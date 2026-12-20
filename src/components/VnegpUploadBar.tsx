import React, { useState } from 'react';
import {
  ExternalLink,
  UploadCloud,
  Loader2,
  AlertCircle,
  FileText,
  FileSpreadsheet,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';

export const VnegpUploadBar: React.FC = () => {
  const { activeRun, runRealAnalysis, isLlmReady, setLlmModalOpen } = useBidGuard();
  const [ehsmtFile, setEhsmtFile] = useState<File | null>(null);
  const [boqFile, setBoqFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!activeRun || activeRun.attachment_status !== 'requires_vnegp_or_manual_upload') {
    return null;
  }

  const portalUrl =
    activeRun.official_portal_url ||
    (activeRun.metadata.bid_code
      ? `https://muasamcong.mof.gov.vn/vi/web/guest/contractor-selection?keyword=${encodeURIComponent(
          activeRun.metadata.bid_code
        )}`
      : 'https://muasamcong.mof.gov.vn/vi/web/guest/contractor-selection');

  const acceptFiles = (files: FileList | File[]) => {
    setErrorMsg(null);
    const list = Array.from(files);
    for (const f of list) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.pdf') || lower.endsWith('.docx')) {
        setEhsmtFile(f);
      } else if (lower.endsWith('.xlsx')) {
        setBoqFile(f);
      }
    }
  };

  const handleRunFullAudit = async () => {
    if (!ehsmtFile) {
      setErrorMsg('Vui lòng chọn hoặc kéo thả tệp E-HSMT (.pdf hoặc .docx).');
      return;
    }
    if (!isLlmReady) {
      setLlmModalOpen(true);
      return;
    }
    setIsRunning(true);
    setErrorMsg(null);
    try {
      await runRealAnalysis({
        ehsmtFile,
        boqFile,
        packageName: activeRun.metadata.package_name || undefined,
        bidClosingDate: activeRun.metadata.closing_date || undefined,
        bidCode: activeRun.metadata.bid_code || undefined,
      });
      setEhsmtFile(null);
      setBoqFile(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể chạy kiểm toán toàn văn cho tệp này.'
      );
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files?.length) {
          acceptFiles(e.dataTransfer.files);
        }
      }}
      className={`rounded-lg border px-4 py-3.5 transition-colors space-y-3 ${
        isDragging
          ? 'bg-[#EFF6FF] border-[#1D4ED8] border-dashed'
          : 'bg-[#FFFBEB] border-[#FDE68A]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-[13.5px] text-[#92400E] leading-relaxed flex-1 min-w-[260px]">
          <strong>Chế độ Kiểm toán Sơ bộ (e-GP):</strong> Gói này yêu cầu tải tệp E-HSMT/BOQ qua{' '}
          <strong>VNeGP Client Agent</strong> trên cổng e-GP —{' '}
          <a
            href={portalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[#1D4ED8] hover:underline"
          >
            <span>Mở trang gói thầu trên muasamcong.mof.gov.vn</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>{' '}
          rồi kéo thả tệp vào đây để kiểm toán toàn văn 100% trang.
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <label className="h-9 px-3 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[13px] font-medium text-[#0F172A] inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="file"
              accept=".pdf,.docx,.xlsx"
              multiple
              disabled={isRunning}
              onChange={(e) => {
                if (e.target.files?.length) acceptFiles(e.target.files);
              }}
              className="hidden"
            />
            <UploadCloud className="w-4 h-4 text-[#0B1F3A]" />
            <span>Chọn tệp E-HSMT / BOQ</span>
          </label>

          {ehsmtFile && (
            <button
              type="button"
              disabled={isRunning}
              onClick={handleRunFullAudit}
              className="h-9 px-3.5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13px] font-semibold inline-flex items-center gap-1.5"
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Đang kiểm toán toàn văn...</span>
                </>
              ) : (
                <span>Chạy kiểm toán 100% trang</span>
              )}
            </button>
          )}
        </div>
      </div>

      {(ehsmtFile || boqFile) && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
          {ehsmtFile && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#FFFFFF] border border-[#CBD5E1] text-[#0F172A] font-medium">
              <FileText className="w-3.5 h-3.5 text-[#0B1F3A]" />
              {ehsmtFile.name}
            </span>
          )}
          {boqFile && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#FFFFFF] border border-[#99F6E4] text-[#0F766E] font-medium">
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {boqFile.name}
            </span>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="px-3 py-2 rounded bg-[#FEF2F2] border border-[#FECACA] text-[12.5px] text-[#B91C1C] flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
};
