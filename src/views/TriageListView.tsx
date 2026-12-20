import React, { useState } from 'react';
import { ArrowRight, Trash2, UploadCloud } from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { QuadrantCode } from '../types/bid';
import { formatVndCompact } from '../utils/exporters';

type FilterCode = 'ALL' | QuadrantCode;

export const TriageListView: React.FC = () => {
  const {
    runSummaries,
    activeRun,
    selectRun,
    removeRun,
    setActiveView,
    setAnalyzeModalOpen,
  } = useBidGuard();
  const [filter, setFilter] = useState<FilterCode>('ALL');

  const filtered = runSummaries.filter((r) =>
    filter === 'ALL' ? true : r.quadrant === filter
  );

  const badgeStyle = (q: QuadrantCode) => {
    switch (q) {
      case 'GO':
        return 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]';
      case 'WARN_TRAP':
        return 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]';
      case 'CONSORTIUM':
        return 'bg-[#F0F9FF] text-[#0369A1] border-[#BAE6FD]';
      case 'NO_GO':
        return 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]';
    }
  };

  const labelFor = (q: QuadrantCode) => {
    switch (q) {
      case 'GO':
        return 'GO';
      case 'WARN_TRAP':
        return 'Cảnh báo Bẫy';
      case 'CONSORTIUM':
        return 'Liên danh';
      case 'NO_GO':
        return 'NO-GO';
    }
  };

  return (
    <div className="p-7 max-w-[1440px] mx-auto space-y-6">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.02em] text-[#0F172A]">
            Danh sách Gói thầu Đã Thẩm định
          </h1>
          <p className="text-[15px] text-[#475569] mt-1">
            Tổng hợp toàn bộ các gói thầu đã phân tích để đối chiếu và theo dõi tiến độ.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {(
            [
              { id: 'ALL', label: `Tất cả (${runSummaries.length})` },
              { id: 'GO', label: 'GO' },
              { id: 'WARN_TRAP', label: 'Cảnh báo Bẫy' },
              { id: 'CONSORTIUM', label: 'Liên danh' },
              { id: 'NO_GO', label: 'No-Go' },
            ] as { id: FilterCode; label: string }[]
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`h-10 px-3.5 rounded-md text-[14px] font-semibold border transition-colors ${
                filter === f.id
                  ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                  : 'bg-[#FFFFFF] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {runSummaries.length === 0 ? (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-12 text-center">
          <UploadCloud className="w-10 h-10 text-[#94A3B8] mx-auto mb-3" strokeWidth={1.5} />
          <h2 className="text-[18px] font-semibold text-[#0F172A]">
            Chưa có gói thầu nào được thẩm định
          </h2>
          <p className="text-[15px] text-[#64748B] mt-1.5">
            Tải lên hồ sơ mời thầu đầu tiên để hệ thống lưu trữ và so sánh trên Ma trận 2 trục.
          </p>
          <button
            type="button"
            onClick={() => setAnalyzeModalOpen(true)}
            className="mt-5 h-11 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14.5px] font-semibold"
          >
            Thẩm định gói thầu đầu tiên
          </button>
        </div>
      ) : (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-x-auto">
          <table className="w-full border-collapse text-[14px]">
            <thead>
              <tr className="bg-[#F1F5F9] border-b border-[#E2E8F0] text-[#475569] text-left">
                <th className="py-3.5 px-4 font-mono w-44">Mã / Thời điểm</th>
                <th className="py-3.5 px-4 font-semibold">Tên gói thầu &amp; Tài liệu</th>
                <th className="py-3.5 px-4 font-semibold text-right w-36">Giá gói</th>
                <th className="py-3.5 px-4 font-mono text-center w-24">Năng lực</th>
                <th className="py-3.5 px-4 font-mono text-center w-24">An toàn</th>
                <th className="py-3.5 px-4 font-semibold text-center w-36">Khuyến nghị</th>
                <th className="py-3.5 px-4 text-right w-36">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {filtered.map((run) => {
                const isCurrent = activeRun?.run_id === run.run_id;
                return (
                  <tr
                    key={run.run_id}
                    className={isCurrent ? 'bg-[#F0F9FF]/60' : 'hover:bg-[#F8FAFC]'}
                  >
                    <td className="py-3.5 px-4 font-mono text-[13px] align-top">
                      <div className="font-semibold text-[#0B1F3A]">
                        {run.bid_code || run.run_id.slice(0, 12)}
                      </div>
                      <div className="text-[#64748B] mt-0.5 tabular-nums">{run.created_at}</div>
                    </td>
                    <td className="py-3.5 px-4 align-top">
                      <div className="font-semibold text-[#0F172A] leading-snug">
                        {run.package_name}
                      </div>
                      <div className="text-[13px] text-[#64748B] mt-1">
                        {run.ehsmt_filename} ({run.total_pages} trang)
                        {run.boq_filename ? ` • ${run.boq_filename}` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-right text-[#0F172A] tabular-nums align-top">
                      {formatVndCompact(run.estimated_price_vnd)}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-center text-[#0B1F3A] tabular-nums align-top">
                      {run.eligibility_score}
                    </td>
                    <td className="py-3.5 px-4 font-mono font-bold text-center tabular-nums align-top">
                      <span
                        className={run.safety_score >= 50 ? 'text-[#0F766E]' : 'text-[#B91C1C]'}
                      >
                        {run.safety_score}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-center align-top">
                      <span
                        className={`inline-block text-[13px] font-semibold px-2.5 py-0.5 rounded border whitespace-nowrap ${badgeStyle(
                          run.quadrant
                        )}`}
                      >
                        {labelFor(run.quadrant)}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right align-top">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await selectRun(run.run_id);
                            setActiveView('decision');
                          }}
                          className="h-9 px-3 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[13.5px] font-semibold inline-flex items-center gap-1"
                        >
                          <span>Mở</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeRun(run.run_id)}
                          className="p-2 rounded-md text-[#64748B] hover:text-[#B91C1C] hover:bg-[#FEF2F2]"
                          aria-label="Xóa gói thầu"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
