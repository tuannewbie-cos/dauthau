import React, { useState } from 'react';
import { MonthlyCashflowPoint } from '../types/bid';
import { formatVndCompact } from '../utils/exporters';

interface SCurveCashflowSVGProps {
  series: MonthlyCashflowPoint[];
  peakDeficitVnd: number;
  peakDeficitMonth: number;
  financingCostVnd: number;
}

export const SCurveCashflowSVG: React.FC<SCurveCashflowSVGProps> = ({
  series,
  peakDeficitVnd,
  peakDeficitMonth,
  financingCostVnd,
}) => {
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);

  if (!series || series.length < 2) {
    return (
      <div className="p-6 text-center text-[14px] text-[#64748B]">
        Chưa đủ dữ liệu dòng tiền theo tháng.
      </div>
    );
  }

  const width = 560;
  const height = 296;
  const padL = 62;
  const padR = 20;
  const padT = 44;
  const padB = 42;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxMonth = series[series.length - 1].month || 1;
  const maxVal = Math.max(
    1,
    ...series.map((p) => Math.max(p.cum_outflow, p.cum_inflow))
  );
  const yCeiling = maxVal * 1.1;

  const toX = (m: number) => padL + (m / maxMonth) * plotW;
  const toY = (v: number) => padT + (1 - v / yCeiling) * plotH;

  const outPath = series
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.month).toFixed(1)} ${toY(p.cum_outflow).toFixed(1)}`)
    .join(' ');
  const inPath = series
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.month).toFixed(1)} ${toY(p.cum_inflow).toFixed(1)}`)
    .join(' ');

  // Shaded deficit polygon wherever cum_outflow > cum_inflow
  const deficitSegments: string[] = [];
  let segPoints: MonthlyCashflowPoint[] = [];
  const flushSeg = () => {
    if (segPoints.length >= 2) {
      const top = segPoints.map((p) => `${toX(p.month).toFixed(1)},${toY(p.cum_outflow).toFixed(1)}`);
      const bottom = [...segPoints]
        .reverse()
        .map((p) => `${toX(p.month).toFixed(1)},${toY(p.cum_inflow).toFixed(1)}`);
      deficitSegments.push(`M ${top.join(' L ')} L ${bottom.join(' L ')} Z`);
    }
    segPoints = [];
  };
  for (const pt of series) {
    if (pt.cum_outflow >= pt.cum_inflow) {
      segPoints.push(pt);
    } else {
      flushSeg();
    }
  }
  flushSeg();

  const peakPt = series.find((p) => p.month === peakDeficitMonth) ?? null;
  const hoveredPt = series.find((p) => p.month === hoveredMonth) ?? null;

  const fmtAxisBln = (v: number) => {
    if (v === 0) return '0';
    if (v >= 1_000_000_000) return `${(v / 1_000_000_000).toFixed(1).replace('.', ',')} tỷ`;
    return `${Math.round(v / 1_000_000)} tr`;
  };

  const xTickStep = Math.max(1, Math.ceil(maxMonth / 6));
  const xTicks: number[] = [];
  for (let m = 0; m <= maxMonth; m += xTickStep) {
    xTicks.push(m);
  }
  if (xTicks[xTicks.length - 1] !== maxMonth) xTicks.push(maxMonth);

  return (
    <div className="space-y-2.5 select-none">
      {/* Legend */}
      <div className="flex items-center justify-between gap-3 flex-wrap text-[13px]">
        <div className="flex items-center gap-4 flex-wrap">
          <span className="inline-flex items-center gap-1.5 text-[#0B1F3A] font-medium">
            <span className="w-3.5 h-0.5 bg-[#0B1F3A] inline-block" />
            Chi lũy kế
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#0F766E] font-medium">
            <span className="w-3.5 h-0.5 bg-[#0F766E] inline-block" />
            Thu lũy kế
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#B91C1C] font-medium">
            <span className="w-3 h-3 rounded-sm bg-[#FEE2E2] border border-[#FECACA] inline-block" />
            Vùng âm dòng tiền
          </span>
        </div>
        <span className="font-mono text-[12.5px] font-semibold text-[#B91C1C] tabular-nums">
          Lãi vốn C_vốn: -{formatVndCompact(financingCostVnd)}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label="Biểu đồ dòng tiền S-Curve Thu lũy kế và Chi lũy kế theo tháng"
      >
        {/* Horizontal grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
          const val = yCeiling * ratio;
          const y = toY(val);
          return (
            <g key={ratio}>
              <line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke={ratio === 0 ? '#94A3B8' : '#E2E8F0'}
                strokeWidth="1"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                className="fill-[#64748B] font-mono text-[10px] tabular-nums"
              >
                {fmtAxisBln(val)}
              </text>
            </g>
          );
        })}

        {/* Deficit shaded area */}
        {deficitSegments.map((d, i) => (
          <path key={i} d={d} fill="rgba(220, 38, 38, 0.14)" />
        ))}

        {/* Peak Deficit Dashed Marker — Badge strictly above chart headroom so curves are never obscured */}
        {peakPt && peakDeficitVnd > 0 && (() => {
          const px = toX(peakPt.month);
          const badgeCenterX = Math.min(padL + plotW - 96, Math.max(padL + 96, px));
          const badgeY = 14;
          return (
            <g>
              {/* Thin dashed leader line from badge down to outflow curve */}
              <line
                x1={px}
                y1={badgeY + 10}
                x2={px}
                y2={toY(peakPt.cum_outflow)}
                stroke="#DC2626"
                strokeWidth="1.2"
                strokeDasharray="2 2"
                opacity="0.7"
              />
              {/* Deficit span marker between outflow and inflow */}
              <line
                x1={px}
                y1={toY(peakPt.cum_outflow)}
                x2={px}
                y2={toY(peakPt.cum_inflow)}
                stroke="#DC2626"
                strokeWidth="1.8"
                strokeDasharray="3 2"
              />
              <circle cx={px} cy={toY(peakPt.cum_outflow)} r={4} fill="#DC2626" />
              <circle cx={px} cy={toY(peakPt.cum_inflow)} r={4} fill="#DC2626" />
              <g transform={`translate(${badgeCenterX}, ${badgeY})`}>
                <rect x={-94} y={-11} width={188} height={22} rx={4} fill="#B91C1C" />
                <text
                  x={0}
                  y={3}
                  textAnchor="middle"
                  className="fill-[#FFFFFF] font-mono text-[10px] font-semibold tabular-nums"
                >
                  Đỉnh âm: -{formatVndCompact(peakDeficitVnd)} (T{peakDeficitMonth})
                </text>
              </g>
            </g>
          );
        })()}

        {/* S-Curve Lines */}
        <path d={outPath} fill="none" stroke="#0B1F3A" strokeWidth="2.4" strokeLinejoin="round" />
        <path d={inPath} fill="none" stroke="#0F766E" strokeWidth="2.4" strokeLinejoin="round" />

        {/* X Axis Ticks */}
        {xTicks.map((m) => (
          <text
            key={m}
            x={toX(m)}
            y={padT + plotH + 18}
            textAnchor="middle"
            className="fill-[#64748B] font-mono text-[10px] tabular-nums"
          >
            T{m}
          </text>
        ))}

        <text
          x={padL + plotW / 2}
          y={height - 4}
          textAnchor="middle"
          className="fill-[#475569] text-[10.5px] font-medium"
        >
          Thời gian thực hiện &amp; thu hồi công nợ (Tháng)
        </text>

        {/* Interactive Hover Columns */}
        {series.map((pt) => {
          const cx = toX(pt.month);
          const colW = Math.max(10, plotW / Math.max(1, series.length));
          const isHov = hoveredMonth === pt.month;
          return (
            <g key={pt.month}>
              {isHov && (
                <>
                  <line
                    x1={cx}
                    y1={padT}
                    x2={cx}
                    y2={padT + plotH}
                    stroke="#94A3B8"
                    strokeWidth="1"
                  />
                  <circle cx={cx} cy={toY(pt.cum_outflow)} r={4.5} fill="#0B1F3A" stroke="#FFFFFF" strokeWidth="1.5" />
                  <circle cx={cx} cy={toY(pt.cum_inflow)} r={4.5} fill="#0F766E" stroke="#FFFFFF" strokeWidth="1.5" />
                </>
              )}
              <rect
                x={cx - colW / 2}
                y={padT}
                width={colW}
                height={plotH}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoveredMonth(pt.month)}
                onMouseLeave={() => setHoveredMonth(null)}
              />
            </g>
          );
        })}
      </svg>

      {/* Crisp Hover Readout Strip */}
      <div className="px-3.5 py-2 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-3 flex-wrap text-[13px]">
        {hoveredPt ? (
          <>
            <span className="font-mono font-bold text-[#0B1F3A]">Tháng {hoveredPt.month}:</span>
            <span className="font-mono text-[#0B1F3A] tabular-nums">
              Chi LK: <strong>{formatVndCompact(hoveredPt.cum_outflow)}</strong>
            </span>
            <span className="font-mono text-[#0F766E] tabular-nums">
              Thu LK: <strong>{formatVndCompact(hoveredPt.cum_inflow)}</strong>
            </span>
            <span
              className={`font-mono font-bold tabular-nums ${
                hoveredPt.net_cash < 0 ? 'text-[#B91C1C]' : 'text-[#0F766E]'
              }`}
            >
              Ròng: {hoveredPt.net_cash < 0 ? '-' : '+'}
              {formatVndCompact(Math.abs(hoveredPt.net_cash))}
            </span>
          </>
        ) : (
          <span className="text-[#64748B]">
            Di chuột lên biểu đồ để xem Chi lũy kế, Thu lũy kế và Dòng tiền ròng từng tháng.
          </span>
        )}
      </div>
    </div>
  );
};
