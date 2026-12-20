import React from 'react';
import { X, Server, Cpu, Clock, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';

export const SovereignTelemetryDrawer: React.FC = () => {
  const {
    isTelemetryDrawerOpen,
    setTelemetryDrawerOpen,
    setLlmModalOpen,
    activeRun,
    effectiveEndpointUrl,
    effectiveFastModel,
    effectiveProModel,
    isLlmReady,
  } = useBidGuard();

  if (!isTelemetryDrawerOpen) return null;

  const tel = activeRun?.telemetry ?? null;
  const endpointLabel = (tel?.endpoint_url || effectiveEndpointUrl).toLowerCase().includes('vnpt')
    ? 'VNPT AI Gateway'
    : (tel?.endpoint_url || effectiveEndpointUrl).toLowerCase().includes('googleapis')
      ? 'Google Gemini API'
      : 'Cổng kết nối AI (OpenAI-compatible)';

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0B1F3A]/35">
      <div
        className="flex-1"
        onClick={() => setTelemetryDrawerOpen(false)}
        aria-hidden="true"
      />
      <aside className="w-full max-w-[540px] bg-[#FFFFFF] border-l border-[#E2E8F0] h-full flex flex-col overflow-hidden">
        <div className="px-6 py-5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-[#0B1F3A]" strokeWidth={1.75} />
              <h2 className="text-[17px] font-semibold text-[#0B1F3A]">
                Nhật ký &amp; Hiệu năng Hệ thống
              </h2>
            </div>
            <p className="text-[13px] text-[#64748B] mt-0.5">
              Thông số đo thực tế của phiên thẩm định đang mở.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setTelemetryDrawerOpen(false)}
            className="p-2 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/60"
            aria-label="Đóng bảng hiệu năng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Active Connected Provider */}
          <section className="border border-[#E2E8F0] rounded-md p-4 bg-[#F8FAFC]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] font-semibold text-[#0B1F3A]">{endpointLabel}</span>
              <button
                type="button"
                onClick={() => {
                  setTelemetryDrawerOpen(false);
                  setLlmModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#1D4ED8] hover:underline"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Đổi kết nối</span>
              </button>
            </div>
            <div className="font-mono text-[13px] text-[#475569] mt-1.5 whitespace-pre-wrap break-words">
              {tel?.endpoint_url || effectiveEndpointUrl}
            </div>
            <div className="mt-3 flex flex-wrap gap-2 font-mono text-[12.5px] text-[#334155]">
              <span className="px-2.5 py-1 rounded bg-[#FFFFFF] border border-[#E2E8F0]">
                Fast: {tel?.fast_model || effectiveFastModel}
              </span>
              <span className="px-2.5 py-1 rounded bg-[#FFFFFF] border border-[#E2E8F0]">
                Pro: {tel?.pro_model || effectiveProModel}
              </span>
              <span
                className={`px-2.5 py-1 rounded border font-sans font-medium ${
                  isLlmReady
                    ? 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]'
                    : 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                }`}
              >
                {isLlmReady ? 'Sẵn sàng' : 'Chưa cấu hình'}
              </span>
            </div>
          </section>

          {!tel ? (
            <div className="border border-[#E2E8F0] rounded-md p-6 bg-[#FFFFFF] text-center space-y-1.5">
              <div className="text-[15px] font-semibold text-[#0B1F3A]">
                Chưa có dữ liệu hiệu năng cho phiên hiện tại
              </div>
              <p className="text-[14px] text-[#64748B]">
                Sau khi hoàn tất thẩm định một hồ sơ E-HSMT, thời gian xử lý và lượng token thực tế
                sẽ hiển thị tại đây.
              </p>
            </div>
          ) : (
            <>
              <section className="grid grid-cols-2 gap-4">
                <div className="p-4 rounded-md bg-[#FFFFFF] border border-[#E2E8F0]">
                  <div className="flex items-center gap-1.5 text-[13px] text-[#64748B]">
                    <Clock className="w-4 h-4 text-[#0F766E]" />
                    <span>Thời gian xử lý</span>
                  </div>
                  <div className="font-mono text-[24px] font-bold text-[#0B1F3A] mt-1 tabular-nums">
                    {tel.total_duration_seconds.toFixed(2)}s
                  </div>
                  <div className="font-mono text-[12.5px] text-[#0F766E] mt-1 tabular-nums">
                    Rule Engine: {tel.python_rule_duration_ms.toFixed(2)} ms
                  </div>
                </div>

                <div className="p-4 rounded-md bg-[#FFFFFF] border border-[#E2E8F0]">
                  <div className="flex items-center gap-1.5 text-[13px] text-[#64748B]">
                    <Cpu className="w-4 h-4 text-[#1D4ED8]" />
                    <span>Tổng Token thực tế</span>
                  </div>
                  <div className="font-mono text-[24px] font-bold text-[#0B1F3A] mt-1 tabular-nums">
                    {tel.total_tokens.toLocaleString('vi-VN')}
                  </div>
                  <div className="font-mono text-[12.5px] text-[#475569] mt-1 tabular-nums">
                    In: {tel.total_prompt_tokens.toLocaleString('vi-VN')} • Out:{' '}
                    {tel.total_completion_tokens.toLocaleString('vi-VN')}
                  </div>
                </div>
              </section>

              <section className="border border-[#E2E8F0] rounded-md p-4 bg-[#FFFFFF] space-y-3">
                <h3 className="text-[15px] font-semibold text-[#0B1F3A]">
                  Chi tiết từng bước xử lý
                </h3>
                <div className="space-y-3">
                  {tel.steps.map((step, idx) => {
                    const tokenPct =
                      tel.total_tokens > 0
                        ? Math.round((step.total_tokens / tel.total_tokens) * 100)
                        : 0;
                    return (
                      <div
                        key={idx}
                        className="p-3.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-[14px] font-semibold text-[#0F172A]">
                            {step.step_name}
                          </div>
                          <span className="font-mono text-[13px] font-bold text-[#0B1F3A] tabular-nums shrink-0">
                            {step.duration_seconds}s
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[13px] font-mono text-[#475569]">
                          <span>{step.model_name || step.engine}</span>
                          <span className="tabular-nums">
                            {step.total_tokens > 0
                              ? `${step.total_tokens.toLocaleString('vi-VN')} tok (${tokenPct}%)`
                              : '0 tok'}
                          </span>
                        </div>
                        {step.note && (
                          <div className="text-[13px] text-[#64748B]">{step.note}</div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="border border-[#99F6E4] rounded-md p-4 bg-[#F0FDFA]/50 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#0F766E]" />
                    <h3 className="text-[14px] font-semibold text-[#0F766E]">
                      Bảo vệ dữ liệu cá nhân (PII Masking)
                    </h3>
                  </div>
                  <span className="font-mono text-[13px] font-semibold text-[#0F766E] tabular-nums">
                    {tel.pii_masked_count} chuỗi đã che
                  </span>
                </div>
                <p className="text-[13.5px] text-[#334155]">
                  Số CCCD, mã số thuế và số điện thoại cá nhân được tự động ẩn danh trước khi lưu
                  nhật ký kiểm toán.
                </p>
              </section>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
