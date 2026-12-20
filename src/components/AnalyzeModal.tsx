import React, { useEffect, useState } from 'react';
import {
  X,
  UploadCloud,
  FileText,
  FileSpreadsheet,
  Loader2,
  AlertTriangle,
  ArrowRight,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';

export const AnalyzeModal: React.FC = () => {
  const {
    isAnalyzeModalOpen,
    setAnalyzeModalOpen,
    setLlmModalOpen,
    isLlmReady,
    runRealAnalysis,
    setActiveView,
  } = useBidGuard();

  const [ehsmtFile, setEhsmtFile] = useState<File | null>(null);
  const [boqFile, setBoqFile] = useState<File | null>(null);
  const [packageName, setPackageName] = useState('');
  const [closingDate, setClosingDate] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isAnalyzeModalOpen) {
      setErrorMsg(null);
      setIsRunning(false);
      setElapsedSec(0);
    }
  }, [isAnalyzeModalOpen]);

  useEffect(() => {
    if (!isRunning) return;
    setElapsedSec(0);
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRunning]);

  if (!isAnalyzeModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ehsmtFile) {
      setErrorMsg('Vui lòng chọn tệp Hồ sơ mời thầu (.pdf hoặc .docx).');
      return;
    }
    setErrorMsg(null);
    setIsRunning(true);
    try {
      await runRealAnalysis({
        ehsmtFile,
        boqFile,
        packageName: packageName.trim() || undefined,
        bidClosingDate: closingDate.trim() || undefined,
      });
      setAnalyzeModalOpen(false);
      setActiveView('decision');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể hoàn tất thẩm định hồ sơ.');
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1F3A]/45 flex items-center justify-center p-4">
      <div className="bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg w-full max-w-[660px] max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-6 py-5 border-b border-[#E2E8F0] flex items-center justify-between">
          <div>
            <h2 className="text-[18px] font-semibold text-[#0F172A]">
              Thẩm định Hồ sơ Mời thầu Mới
            </h2>
            <p className="text-[14px] text-[#475569] mt-0.5">
              Tải lên E-HSMT (.pdf / .docx) và bảng khối lượng BOQ (.xlsx, tùy chọn) để đối chiếu tự
              động.
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={() => setAnalyzeModalOpen(false)}
            className="p-2 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5">
          {!isLlmReady && (
            <div className="p-4 rounded-md bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-[14px] text-[#92400E]">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#B45309]" />
                <span>Chưa cấu hình kết nối mô hình AI. Vui lòng thiết lập khóa truy cập trước.</span>
              </div>
              <button
                type="button"
                onClick={() => setLlmModalOpen(true)}
                className="h-9 px-3.5 rounded-md bg-[#0B1F3A] text-[#FFFFFF] text-[13.5px] font-semibold shrink-0 whitespace-nowrap"
              >
                Cấu hình ngay
              </button>
            </div>
          )}

          <div>
            <label className="block text-[14px] font-medium text-[#0F172A] mb-2">
              Hồ sơ Mời thầu E-HSMT (.pdf hoặc .docx)
            </label>
            <label className="block border border-dashed border-[#CBD5E1] rounded-md p-5 bg-[#F8FAFC] hover:bg-[#F1F5F9] cursor-pointer transition-colors">
              <input
                type="file"
                accept=".pdf,.docx"
                disabled={isRunning}
                onChange={(e) => setEhsmtFile(e.target.files?.[0] || null)}
                className="hidden"
              />
              <div className="flex items-center gap-3.5">
                {ehsmtFile ? (
                  <FileText className="w-6 h-6 text-[#0B1F3A] shrink-0" strokeWidth={1.6} />
                ) : (
                  <UploadCloud className="w-6 h-6 text-[#64748B] shrink-0" strokeWidth={1.5} />
                )}
                <div className="min-w-0">
                  <div className="text-[14.5px] font-semibold text-[#0F172A] truncate">
                    {ehsmtFile
                      ? `${ehsmtFile.name} (${(ehsmtFile.size / 1024).toFixed(0)} KB)`
                      : 'Chọn tệp E-HSMT (.pdf / .docx) từ máy tính'}
                  </div>
                  <div className="text-[13px] text-[#64748B] mt-0.5">
                    Hệ thống trích xuất theo từng trang và tự cảnh báo trang ảnh scan không có chữ.
                  </div>
                </div>
              </div>
            </label>
          </div>

          <div>
            <label className="block text-[14px] font-medium text-[#0F172A] mb-2">
              Bảng khối lượng dự toán BOQ (.xlsx — Tùy chọn)
            </label>
            <label className="block border border-dashed border-[#CBD5E1] rounded-md p-4 bg-[#F8FAFC] hover:bg-[#F1F5F9] cursor-pointer transition-colors">
              <input
                type="file"
                accept=".xlsx"
                disabled={isRunning}
                onChange={(e) => setBoqFile(e.target.files?.[0] || null)}
                className="hidden"
              />
              <div className="flex items-center gap-3.5">
                <FileSpreadsheet
                  className={`w-5 h-5 shrink-0 ${boqFile ? 'text-[#0F766E]' : 'text-[#64748B]'}`}
                  strokeWidth={1.6}
                />
                <div className="min-w-0">
                  <div className="text-[14px] font-medium text-[#0F172A] truncate">
                    {boqFile
                      ? `${boqFile.name} (${(boqFile.size / 1024).toFixed(0)} KB)`
                      : 'Đính kèm bảng BOQ (.xlsx) để kiểm tra hạng mục bị bỏ sót'}
                  </div>
                </div>
              </div>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Tên gói thầu (Tùy chọn)
              </label>
              <input
                type="text"
                disabled={isRunning}
                value={packageName}
                onChange={(e) => setPackageName(e.target.value)}
                placeholder="Tự trích xuất nếu để trống"
                className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <div>
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Ngày đóng thầu (Tùy chọn)
              </label>
              <input
                type="date"
                disabled={isRunning}
                value={closingDate}
                onChange={(e) => setClosingDate(e.target.value)}
                className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>
          </div>

          {isRunning && (
            <div className="p-4 rounded-md bg-[#F0F9FF] border border-[#BAE6FD] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Loader2 className="w-5 h-5 text-[#1D4ED8] animate-spin shrink-0" />
                <div className="text-[14px] text-[#0B1F3A] font-medium">
                  Đang thẩm định hồ sơ và đối chiếu điều kiện năng lực...
                </div>
              </div>
              <span className="font-mono text-[14px] font-bold text-[#0B1F3A] tabular-nums shrink-0">
                {elapsedSec}s
              </span>
            </div>
          )}

          {errorMsg && (
            <div className="p-4 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#B91C1C] leading-relaxed">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E2E8F0]">
            <button
              type="button"
              disabled={isRunning}
              onClick={() => setAnalyzeModalOpen(false)}
              className="h-10 px-4 rounded-md border border-[#CBD5E1] text-[14px] font-medium text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-40"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isRunning || !ehsmtFile}
              className="h-10 inline-flex items-center gap-2 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[14px] font-semibold transition-colors"
            >
              {isRunning ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang xử lý ({elapsedSec}s)...</span>
                </>
              ) : (
                <>
                  <span>Bắt đầu thẩm định hồ sơ</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
