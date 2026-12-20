import React from 'react';
import { FileSpreadsheet, Info } from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { formatVndFull } from '../utils/exporters';

export const BoqViewer: React.FC = () => {
  const { activeRun } = useBidGuard();

  if (!activeRun || !activeRun.boq_filename || activeRun.boq_rows.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-8 text-center bg-[#FFFFFF]">
        <FileSpreadsheet className="w-9 h-9 text-[#94A3B8] mb-3" strokeWidth={1.5} />
        <div className="text-[14px] font-semibold text-[#0B1F3A]">
          Phiên này chưa có file BOQ (.xlsx) đính kèm
        </div>
        <p className="text-[12.5px] text-[#64748B] max-w-[420px] mt-1">
          Khi tải lên kèm file dự toán <span className="font-mono">.xlsx</span> ở bước phân tích,
          BidGuard AI sẽ đọc nguyên bản các dòng bảng bằng Python <span className="font-mono">openpyxl</span>{' '}
          và đối chiếu chéo với Chương V E-HSMT để phát hiện hạng mục bị bỏ sót.
        </p>
      </div>
    );
  }

  const totalBoq = activeRun.boq_rows.reduce((sum, r) => sum + (r.total_vnd || 0), 0);

  return (
    <div className="flex flex-col h-full bg-[#FFFFFF]">
      <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <FileSpreadsheet className="w-4 h-4 text-[#0F766E] shrink-0" strokeWidth={1.5} />
          <span className="font-mono text-[12px] font-semibold text-[#0F172A] truncate">
            {activeRun.boq_filename}
          </span>
          <span className="text-[11px] px-2 py-0.5 rounded bg-[#F0F9FF] text-[#0369A1] border border-[#BAE6FD] font-mono whitespace-nowrap">
            openpyxl • {activeRun.boq_rows.length} dòng
          </span>
        </div>
      </div>

      <div className="mx-3.5 mt-3 px-3 py-2 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[12px] text-[#475569] flex items-center gap-2">
        <Info className="w-3.5 h-3.5 text-[#0369A1] shrink-0" />
        <span>
          Dữ liệu đọc trực tiếp từ file Excel gốc (không qua LLM). Các phát hiện lệch phạm vi so
          với E-HSMT hiển thị ở cột Kiểm toán bên phải.
        </span>
      </div>

      <div className="flex-1 overflow-auto p-3.5">
        <div className="border border-[#E2E8F0] rounded-md overflow-x-auto">
          <table className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <th className="py-2.5 px-2 text-center font-mono text-[11px] border-r border-[#E2E8F0] w-10">
                  Dòng
                </th>
                <th className="py-2.5 px-2.5 text-left font-semibold border-r border-[#E2E8F0] w-20">
                  Mã HM
                </th>
                <th className="py-2.5 px-2.5 text-left font-semibold border-r border-[#E2E8F0]">
                  Nội dung hạng mục BOQ
                </th>
                <th className="py-2.5 px-2 text-center font-semibold border-r border-[#E2E8F0] w-16">
                  SL
                </th>
                <th className="py-2.5 px-2.5 text-right font-semibold w-28 whitespace-nowrap">
                  Thành tiền (VNĐ)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {activeRun.boq_rows.map((row, idx) => (
                <tr key={`${row.sheet_name}-${row.line_no}-${idx}`} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-2 text-center font-mono text-[11px] text-[#64748B] border-r border-[#E2E8F0] tabular-nums">
                    {row.line_no}
                  </td>
                  <td className="py-2.5 px-2.5 font-mono text-[11px] text-[#0B1F3A] border-r border-[#E2E8F0]">
                    {row.item_code || '—'}
                  </td>
                  <td className="py-2.5 px-2.5 border-r border-[#E2E8F0]">
                    <div className="text-[#0F172A] font-medium leading-snug">{row.description}</div>
                    {row.note && (
                      <div className="text-[11px] text-[#64748B] mt-0.5">{row.note}</div>
                    )}
                  </td>
                  <td className="py-2.5 px-2 text-center font-mono text-[#0F172A] border-r border-[#E2E8F0] tabular-nums">
                    {row.quantity !== null ? `${row.quantity} ${row.unit}` : row.unit || '—'}
                  </td>
                  <td className="py-2.5 px-2.5 text-right font-mono font-medium text-[#0F172A] tabular-nums">
                    {formatVndFull(row.total_vnd)}
                  </td>
                </tr>
              ))}
            </tbody>
            {totalBoq > 0 && (
              <tfoot>
                <tr className="bg-[#F1F5F9] border-t-2 border-[#CBD5E1] font-semibold">
                  <td colSpan={4} className="py-3 px-4 text-right text-[#0B1F3A]">
                    Tổng thành tiền đọc từ BOQ:
                  </td>
                  <td className="py-3 px-2.5 text-right font-mono text-[#0B1F3A] tabular-nums whitespace-nowrap">
                    {formatVndFull(totalBoq)} VNĐ
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
};
