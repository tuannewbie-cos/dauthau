import React from 'react';
import { Plus, Settings, Activity, Lock, Unlock } from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { formatVndCompact } from '../utils/exporters';

export const TopHeader: React.FC = () => {
  const {
    activeView,
    activeRun,
    runSummaries,
    selectRun,
    isLlmReady,
    isPinRequired,
    accessPin,
    setPinModalOpen,
    setAnalyzeModalOpen,
    setLlmModalOpen,
    setTelemetryDrawerOpen,
  } = useBidGuard();

  const isEmptyWelcome = activeView === 'decision' && !activeRun;

  return (
    <header className="h-16 shrink-0 bg-[#FFFFFF] border-b border-[#E2E8F0] px-6 flex items-center justify-between gap-4 z-20">
      {/* Left: Active Bid Context */}
      <div className="flex items-center gap-3 min-w-0">
        {activeRun ? (
          <>
            {activeRun.metadata.bid_code && (
              <span className="font-mono text-[13px] font-semibold text-[#0B1F3A] bg-[#F1F5F9] border border-[#E2E8F0] px-2.5 py-1 rounded tabular-nums shrink-0">
                {activeRun.metadata.bid_code}
              </span>
            )}

            {runSummaries.length > 1 ? (
              <select
                value={activeRun.run_id}
                onChange={(e) => selectRun(e.target.value)}
                className="max-w-[400px] h-10 text-[14.5px] font-semibold text-[#0F172A] bg-[#FFFFFF] border border-[#E2E8F0] rounded-md px-3 truncate focus:outline-none focus:border-[#0B1F3A]"
              >
                {runSummaries.map((r) => (
                  <option key={r.run_id} value={r.run_id}>
                    {r.package_name}
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-[15px] font-semibold text-[#0F172A] truncate">
                {activeRun.metadata.package_name}
              </span>
            )}

            {activeRun.metadata.estimated_price_vnd ? (
              <span className="hidden xl:inline-flex items-center font-mono text-[13px] font-medium text-[#0B1F3A] bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1 rounded tabular-nums shrink-0 whitespace-nowrap">
                {formatVndCompact(activeRun.metadata.estimated_price_vnd)}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-[15px] font-medium text-[#475569]">
            Không gian Thẩm định &amp; Dự báo Tài chính Đấu thầu
          </span>
        )}
      </div>

      {/* Right: PIN Protection Indicator + Discreet Admin Gear + Telemetry + Contextual Primary CTA */}
      <div className="flex items-center gap-2.5 shrink-0">
        {isPinRequired && (
          <button
            type="button"
            onClick={() => setPinModalOpen(true)}
            title={
              accessPin
                ? 'Đã mở khóa mã PIN truy cập AI (bấm để đổi)'
                : 'Yêu cầu nhập mã PIN để sử dụng AI trên máy chủ'
            }
            className={`h-10 inline-flex items-center gap-1.5 px-3 rounded-md border text-[13px] font-semibold transition-colors whitespace-nowrap ${
              accessPin
                ? 'border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E] hover:bg-[#CCFBF1]'
                : 'border-[#FDE68A] bg-[#FFFBEB] text-[#B45309] hover:bg-[#FEF3C7]'
            }`}
          >
            {accessPin ? (
              <>
                <Unlock className="w-4 h-4" />
                <span className="hidden md:inline">PIN đã mở</span>
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                <span>Nhập PIN</span>
              </>
            )}
          </button>
        )}

        {isLlmReady ? (
          <button
            type="button"
            onClick={() => setLlmModalOpen(true)}
            title="Kết nối AI: Sẵn sàng (bấm để xem hoặc đổi cấu hình)"
            aria-label="Kết nối AI: Sẵn sàng"
            className="h-10 inline-flex items-center gap-2 px-3 rounded-md border border-[#99F6E4] bg-[#F0FDFA] hover:bg-[#CCFBF1] text-[#0F766E] text-[13px] font-semibold transition-colors whitespace-nowrap"
          >
            <span className="w-2 h-2 rounded-full bg-[#10B981] shrink-0" />
            <Settings className="w-4 h-4 text-[#0F766E] shrink-0" strokeWidth={1.7} />
            <span className="hidden lg:inline">Kết nối AI: Sẵn sàng</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setLlmModalOpen(true)}
            title="Cài đặt Kết nối AI (chưa cấu hình)"
            aria-label="Cài đặt Kết nối AI"
            className="relative h-10 w-10 rounded-md border border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#B45309] flex items-center justify-center transition-colors"
          >
            <Settings className="w-4 h-4" strokeWidth={1.7} />
            <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#D97706]" />
          </button>
        )}

        {activeRun && (
          <button
            type="button"
            onClick={() => setTelemetryDrawerOpen(true)}
            className="h-10 inline-flex items-center gap-2 px-3.5 rounded-md text-[14px] font-medium text-[#334155] bg-[#FFFFFF] border border-[#E2E8F0] hover:bg-[#F8FAFC] hover:text-[#0F172A] transition-colors whitespace-nowrap"
          >
            <Activity className="w-4 h-4 text-[#64748B]" strokeWidth={1.6} />
            <span className="hidden xl:inline">Nhật ký &amp; Hiệu năng</span>
          </button>
        )}

        {!isEmptyWelcome && (
          <button
            type="button"
            onClick={() => setAnalyzeModalOpen(true)}
            className="h-10 inline-flex items-center gap-2 px-4 rounded-md text-[14px] font-semibold text-[#FFFFFF] bg-[#0B1F3A] hover:bg-[#163158] transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" strokeWidth={1.8} />
            <span>Thẩm định gói mới</span>
          </button>
        )}
      </div>
    </header>
  );
};
