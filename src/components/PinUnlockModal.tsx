import React, { useState } from 'react';
import { Lock, X, Loader2, AlertCircle, ShieldCheck } from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';

export const PinUnlockModal: React.FC = () => {
  const { isPinModalOpen, setPinModalOpen, verifyAndSavePin } = useBidGuard();
  const [pin, setPin] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isPinModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) {
      setError('Vui lòng nhập mã PIN truy cập.');
      return;
    }
    setVerifying(true);
    setError(null);
    try {
      await verifyAndSavePin(pin.trim());
      setPin('');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Mã PIN truy cập không đúng. Vui lòng thử lại.'
      );
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1F3A]/50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Xác thực Mã PIN Truy cập"
        className="bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg w-full max-w-[440px] overflow-hidden shadow-lg"
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-[#0B1F3A] text-[#FFFFFF] flex items-center justify-center">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold text-[#0F172A]">
                Xác thực Mã PIN Truy cập AI
              </h2>
              <p className="text-[12.5px] text-[#64748B]">
                Bảo vệ hạn mức OpenAI API của máy chủ doanh nghiệp
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setPinModalOpen(false)}
            className="p-1.5 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-[13.5px] text-[#334155] leading-relaxed">
            Máy chủ đang bật chế độ bảo vệ bằng mã PIN (<code className="font-mono text-[12.5px]">APP_ACCESS_PIN</code>).
            Nhập mã PIN một lần để mở khóa tính năng Thẩm định AI và Mở Kiểm toán sâu trong phiên này.
          </p>

          <div>
            <label className="block text-[13.5px] font-medium text-[#0F172A] mb-1.5">
              Mã PIN truy cập
            </label>
            <input
              type="password"
              autoFocus
              value={pin}
              onChange={(e) => {
                setPin(e.target.value);
                setError(null);
              }}
              placeholder="Nhập mã PIN..."
              className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[15px] tracking-widest text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>

          {error && (
            <div className="px-3 py-2.5 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[13px] text-[#B91C1C] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setPinModalOpen(false)}
              className="h-10 px-4 rounded-md border border-[#CBD5E1] text-[13.5px] font-medium text-[#475569] hover:bg-[#F8FAFC]"
            >
              Để sau
            </button>
            <button
              type="submit"
              disabled={verifying || !pin.trim()}
              className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] disabled:bg-[#94A3B8] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-2"
            >
              {verifying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang xác thực...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Mở khóa phiên</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
