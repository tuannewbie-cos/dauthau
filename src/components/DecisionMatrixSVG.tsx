import React, { useState } from 'react';
import { ArrowRight, X, Info } from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { QuadrantCode } from '../types/bid';
import { formatVndCompact } from '../utils/exporters';

interface MatrixPoint {
  id: string;
  bidCode: string;
  shortLabel: string;
  budgetFormatted: string;
  winScore: number;
  safetyScore: number;
  isActive: boolean;
  quadrantCode: QuadrantCode;
  quadrantLabel: string;
  quadrantReason: string;
  summary: string;
}

export const DecisionMatrixSVG: React.FC = () => {
  const { activeRun, runSummaries, selectRun, setActiveView } = useBidGuard();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (!activeRun) return null;

  const width = 560;
  const height = 350;
  const padLeft = 56;
  const padRight = 24;
  const padTop = 24;
  const padBottom = 46;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const toX = (score: number) => padLeft + (Math.max(0, Math.min(100, score)) / 100) * plotW;
  const toY = (score: number) => padTop + ((100 - Math.max(0, Math.min(100, score))) / 100) * plotH;

  const midX = toX(50);
  const midY = toY(50);

  const getQuadrantMeta = (x: number, y: number) => {
    if (x >= 50 && y >= 50) {
      return {
        code: 'GO' as const,
        label: 'GO — Ưu tiên triển khai',
        reason: 'Năng lực đáp ứng cao (≥ 50) và điều khoản dòng tiền, biên lợi nhuận an toàn (≥ 50).',
      };
    }
    if (x >= 50 && y < 50) {
      return {
        code: 'WARN_TRAP' as const,
        label: 'CẢNH BÁO BẪY — Làm rõ / Tính lại giá',
        reason: 'Năng lực triển khai đạt (≥ 50) nhưng hợp đồng/BOQ tiềm ẩn bẫy lỗ thầu (< 50).',
      };
    }
    if (x < 50 && y >= 50) {
      return {
        code: 'CONSORTIUM' as const,
        label: 'LIÊN DANH — Thiếu năng lực cứng',
        reason: 'Điều khoản tài chính an toàn (≥ 50) nhưng thiếu tiêu chí năng lực đơn lẻ (< 50).',
      };
    }
    return {
      code: 'NO_GO' as const,
      label: 'NO-GO — Từ chối để tránh lỗ',
      reason: 'Cả khả năng đáp ứng năng lực lẫn mức độ an toàn lợi nhuận đều dưới ngưỡng (< 50).',
    };
  };

  // Plot ONLY real analyzed runs from ./backend/data/runs/
  const points: MatrixPoint[] = runSummaries.map((r) => {
    const isActive = r.run_id === activeRun.run_id;
    const win = isActive ? activeRun.eligibility_score : r.eligibility_score;
    const safe = isActive ? activeRun.safety_score : r.safety_score;
    const q = getQuadrantMeta(win, safe);
    const trimmedName =
      r.package_name.length > 26 ? `${r.package_name.slice(0, 26)}…` : r.package_name;
    return {
      id: r.run_id,
      bidCode: r.bid_code || r.run_id.slice(0, 14),
      shortLabel: trimmedName,
      budgetFormatted: formatVndCompact(r.estimated_price_vnd),
      winScore: win,
      safetyScore: safe,
      isActive,
      quadrantCode: q.code,
      quadrantLabel: q.label,
      quadrantReason: q.reason,
      summary: isActive ? activeRun.executive_summary : r.executive_summary,
    };
  });

  const activePoint = points.find((p) => p.isActive) ?? {
    id: activeRun.run_id,
    bidCode: activeRun.metadata.bid_code || activeRun.run_id.slice(0, 14),
    shortLabel:
      activeRun.metadata.package_name.length > 26
        ? `${activeRun.metadata.package_name.slice(0, 26)}…`
        : activeRun.metadata.package_name,
    budgetFormatted: formatVndCompact(activeRun.metadata.estimated_price_vnd),
    winScore: activeRun.eligibility_score,
    safetyScore: activeRun.safety_score,
    isActive: true,
    quadrantCode: activeRun.quadrant,
    quadrantLabel: getQuadrantMeta(activeRun.eligibility_score, activeRun.safety_score).label,
    quadrantReason: getQuadrantMeta(activeRun.eligibility_score, activeRun.safety_score).reason,
    summary: activeRun.executive_summary,
  };

  const inspectedPoint =
    points.find((p) => p.id === selectedId) ?? points.find((p) => p.id === hoveredId) ?? null;
  const isPinned = Boolean(selectedId);
  const activeIsSafe = activePoint.winScore >= 50 && activePoint.safetyScore >= 50;

  const activeBadgeOffset = (() => {
    const shiftX = activePoint.winScore > 78 ? -20 : activePoint.winScore < 22 ? 20 : 0;
    const dy = activePoint.safetyScore > 65 ? 26 : activePoint.safetyScore < 30 ? -24 : 26;
    return { dx: shiftX, dy };
  })();

  const pillColor = (code: QuadrantCode) => {
    switch (code) {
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

  return (
    <div className="relative select-none">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label="Ma trận quyết định 2 trục Khả năng Thắng thầu và Độ An toàn Lợi nhuận"
      >
        <rect x={padLeft} y={padTop} width={midX - padLeft} height={midY - padTop} fill="#F0F9FF" />
        <rect
          x={midX}
          y={padTop}
          width={padLeft + plotW - midX}
          height={midY - padTop}
          fill="#F0FDFA"
        />
        <rect
          x={padLeft}
          y={midY}
          width={midX - padLeft}
          height={padTop + plotH - midY}
          fill="#FEF2F2"
        />
        <rect
          x={midX}
          y={midY}
          width={padLeft + plotW - midX}
          height={padTop + plotH - midY}
          fill="#FFFBEB"
        />

        {[25, 75].map((tick) => (
          <React.Fragment key={tick}>
            <line
              x1={toX(tick)}
              y1={padTop}
              x2={toX(tick)}
              y2={padTop + plotH}
              stroke="#E2E8F0"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <line
              x1={padLeft}
              y1={toY(tick)}
              x2={padLeft + plotW}
              y2={toY(tick)}
              stroke="#E2E8F0"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          </React.Fragment>
        ))}

        <line
          x1={midX}
          y1={padTop}
          x2={midX}
          y2={padTop + plotH}
          stroke="#94A3B8"
          strokeWidth="1.25"
          strokeDasharray="4 4"
        />
        <line
          x1={padLeft}
          y1={midY}
          x2={padLeft + plotW}
          y2={midY}
          stroke="#94A3B8"
          strokeWidth="1.25"
          strokeDasharray="4 4"
        />

        <rect
          x={padLeft}
          y={padTop}
          width={plotW}
          height={plotH}
          fill="none"
          stroke="#CBD5E1"
          strokeWidth="1"
        />

        <text x={padLeft + 10} y={padTop + 18} className="fill-[#0369A1] text-[10.5px] font-semibold">
          LIÊN DANH
        </text>
        <text x={padLeft + 10} y={padTop + 31} className="fill-[#0369A1]/75 text-[9.5px]">
          Thiếu năng lực cứng
        </text>

        <text
          x={padLeft + plotW - 10}
          y={padTop + 18}
          textAnchor="end"
          className="fill-[#0F766E] text-[10.5px] font-semibold"
        >
          GO — ƯU TIÊN TRIỂN KHAI
        </text>
        <text
          x={padLeft + plotW - 10}
          y={padTop + 31}
          textAnchor="end"
          className="fill-[#0F766E]/80 text-[9.5px]"
        >
          An toàn biên lợi nhuận
        </text>

        <text
          x={padLeft + 10}
          y={padTop + plotH - 22}
          className="fill-[#B91C1C] text-[10.5px] font-semibold"
        >
          NO-GO — TỪ CHỐI
        </text>
        <text x={padLeft + 10} y={padTop + plotH - 9} className="fill-[#B91C1C]/75 text-[9.5px]">
          Nguy cơ lỗ &amp; trượt thầu cao
        </text>

        <text
          x={padLeft + plotW - 10}
          y={padTop + plotH - 22}
          textAnchor="end"
          className="fill-[#B45309] text-[10.5px] font-semibold"
        >
          CẢNH BÁO BẪY (WINNER&apos;S CURSE)
        </text>
        <text
          x={padLeft + plotW - 10}
          y={padTop + plotH - 9}
          textAnchor="end"
          className="fill-[#B45309]/80 text-[9.5px]"
        >
          Cần làm rõ E-HSMT / Tính lại giá
        </text>

        {/* Single shared Origin 0 */}
        <text
          x={padLeft - 8}
          y={padTop + plotH + 14}
          textAnchor="end"
          className="fill-[#64748B] font-mono text-[10px] tabular-nums"
        >
          0
        </text>

        {[25, 50, 75, 100].map((v) => (
          <React.Fragment key={v}>
            <text
              x={toX(v)}
              y={padTop + plotH + 16}
              textAnchor="middle"
              className="fill-[#64748B] font-mono text-[10px] tabular-nums"
            >
              {v}
            </text>
            <text
              x={padLeft - 8}
              y={toY(v) + 3.5}
              textAnchor="end"
              className="fill-[#64748B] font-mono text-[10px] tabular-nums"
            >
              {v}
            </text>
          </React.Fragment>
        ))}

        <text
          x={padLeft + plotW / 2}
          y={height - 8}
          textAnchor="middle"
          className="fill-[#475569] text-[11px] font-semibold"
        >
          Khả năng Thắng thầu &amp; Năng lực (0 – 100) →
        </text>
        <text
          x={15}
          y={padTop + plotH / 2}
          textAnchor="middle"
          transform={`rotate(-90 15 ${padTop + plotH / 2})`}
          className="fill-[#475569] text-[11px] font-semibold"
        >
          Độ An toàn Lợi nhuận &amp; Dòng tiền (0 – 100) →
        </text>

        {/* Other Real Saved Runs */}
        {points
          .filter((p) => !p.isActive)
          .map((p) => {
            const cx = toX(p.winScore);
            const cy = toY(p.safetyScore);
            const isHighlighted = hoveredId === p.id || selectedId === p.id;
            const fill =
              p.quadrantCode === 'GO'
                ? '#0F766E'
                : p.quadrantCode === 'CONSORTIUM'
                  ? '#0369A1'
                  : p.quadrantCode === 'WARN_TRAP'
                    ? '#B45309'
                    : '#B91C1C';
            return (
              <g
                key={p.id}
                transform={`translate(${cx}, ${cy})`}
                className="cursor-pointer"
                onMouseEnter={() => setHoveredId(p.id)}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => setSelectedId((prev) => (prev === p.id ? null : p.id))}
              >
                {selectedId === p.id && (
                  <circle r={12} fill="none" stroke={fill} strokeWidth="1.5" strokeDasharray="3 2" />
                )}
                <circle r={isHighlighted ? 8 : 6.5} fill="#FFFFFF" stroke={fill} strokeWidth="2.2" />
                <circle r={2.5} fill={fill} />
                <text
                  x={p.winScore > 60 ? -11 : 11}
                  y={4}
                  textAnchor={p.winScore > 60 ? 'end' : 'start'}
                  className="fill-[#475569] text-[10px] font-medium"
                >
                  {p.shortLabel}
                </text>
              </g>
            );
          })}

        {/* Active Real Run Point */}
        <g
          className="matrix-point-transition cursor-pointer"
          style={{
            transform: `translate(${toX(activePoint.winScore)}px, ${toY(activePoint.safetyScore)}px)`,
          }}
          onMouseEnter={() => setHoveredId(activePoint.id)}
          onMouseLeave={() => setHoveredId(null)}
          onClick={() => setSelectedId((prev) => (prev === activePoint.id ? null : activePoint.id))}
        >
          <circle
            r={12}
            fill="none"
            stroke={activeIsSafe ? '#0F766E' : '#B45309'}
            strokeWidth="2"
            className="animate-matrix-ring"
          />
          <circle
            r={9.5}
            fill={activeIsSafe ? '#0F766E' : '#0B1F3A'}
            stroke="#FFFFFF"
            strokeWidth="2.5"
          />
          <circle r={3.5} fill={activeIsSafe ? '#99F6E4' : '#FDE68A'} />

          <g transform={`translate(${activeBadgeOffset.dx}, ${activeBadgeOffset.dy})`}>
            <rect
              x={-62}
              y={-11}
              width={124}
              height={22}
              rx={4}
              fill={activeIsSafe ? '#0F766E' : '#0B1F3A'}
            />
            <text
              x={0}
              y={3}
              textAnchor="middle"
              className="fill-[#FFFFFF] font-mono text-[10px] font-semibold tabular-nums"
            >
              Đang mở ({activePoint.winScore}, {activePoint.safetyScore})
            </text>
          </g>
        </g>
      </svg>

      {inspectedPoint ? (
        <div className="mt-2.5 p-3.5 rounded-md bg-[#F8FAFC] border border-[#CBD5E1] text-[12.5px] space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <span className="font-mono text-[11.5px] font-semibold text-[#0B1F3A]">
                {inspectedPoint.bidCode}
              </span>
              <span className="font-bold text-[#0F172A]">{inspectedPoint.shortLabel}</span>
              <span className="font-mono text-[11.5px] text-[#475569] tabular-nums whitespace-nowrap">
                ({inspectedPoint.budgetFormatted})
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span
                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${pillColor(
                  inspectedPoint.quadrantCode
                )}`}
              >
                {inspectedPoint.quadrantLabel}
              </span>
              {isPinned && (
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-0.5 rounded text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
          <p className="text-[12px] text-[#334155] leading-relaxed">
            <strong>Lý do phân vùng:</strong> {inspectedPoint.quadrantReason} {inspectedPoint.summary}
          </p>
          <div className="flex justify-end">
            {inspectedPoint.isActive ? (
              <button
                type="button"
                onClick={() => setActiveView('audit')}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1D4ED8] hover:text-[#1E40AF]"
              >
                <span>Mở Kiểm toán 3 chiều</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => selectRun(inspectedPoint.id)}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1D4ED8] hover:text-[#1E40AF]"
              >
                <span>Chuyển sang phân tích gói này</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-2 px-3 py-1.5 rounded bg-[#F8FAFC] border border-[#E2E8F0] text-[11.5px] text-[#64748B] flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0" />
          <span>
            Biểu đồ chỉ hiển thị các gói thầu thật đã phân tích (hiện có {points.length} phiên).
            Nhấn vào điểm trên ma trận để xem chi tiết.
          </span>
        </div>
      )}
    </div>
  );
};
