import React from 'react';
import { PricingCurvePoint } from '../types/bid';
import { formatVndCompact } from '../utils/exporters';

interface PricingCurveSVGProps {
  curve: PricingCurvePoint[];
  activeDiscountPct: number;
  maxBreakevenDiscountPct: number;
  maxTargetMarginDiscountPct: number;
}

export const PricingCurveSVG: React.FC<PricingCurveSVGProps> = ({
  curve,
  activeDiscountPct,
  maxBreakevenDiscountPct,
  maxTargetMarginDiscountPct,
}) => {
  if (!curve || curve.length < 2) return null;

  const width = 460;
  const height = 168;
  const padL = 48;
  const padR = 18;
  const padT = 22;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxD = 20;
  const expVals = curve.map((p) => p.expected_profit_vnd);
  const minY = Math.min(0, ...expVals);
  const maxY = Math.max(1, ...expVals) * 1.15;
  const spanY = Math.max(1, maxY - minY);

  const toX = (d: number) => padL + (Math.max(0, Math.min(maxD, d)) / maxD) * plotW;
  const toY = (v: number) => padT + ((maxY - v) / spanY) * plotH;
  const zeroY = toY(0);

  const path = curve
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.discount_pct).toFixed(1)} ${toY(p.expected_profit_vnd).toFixed(1)}`)
    .join(' ');

  const activePoint =
    curve.reduce((best, cur) =>
      Math.abs(cur.discount_pct - activeDiscountPct) <
      Math.abs(best.discount_pct - activeDiscountPct)
        ? cur
        : best
    ) ?? curve[0];

  const beX = toX(Math.min(maxD, maxBreakevenDiscountPct));
  const tgtX = toX(Math.min(maxD, maxTargetMarginDiscountPct));

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[12.5px] text-[#475569] flex-wrap gap-2">
        <span className="font-semibold text-[#0B1F3A]">
          Đường Lợi nhuận Kỳ vọng E[Π(b)] (Friedman/Gates)
        </span>
        <span className="font-mono text-[12px] tabular-nums">
          P(Thắng): <strong>{activePoint.win_probability_pct}%</strong> • E[Π]:{' '}
          <strong className={activePoint.expected_profit_vnd < 0 ? 'text-[#DC2626]' : 'text-[#0F766E]'}>
            {activePoint.expected_profit_vnd < 0 ? '-' : '+'}
            {formatVndCompact(Math.abs(activePoint.expected_profit_vnd))}
          </strong>
        </span>
      </div>

      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto block">
        {/* Y-Axis baseline */}
        <line
          x1={padL}
          y1={padT}
          x2={padL}
          y2={padT + plotH}
          stroke="#CBD5E1"
          strokeWidth="1"
        />
        {/* Zero line */}
        <line
          x1={padL}
          y1={zeroY}
          x2={padL + plotW}
          y2={zeroY}
          stroke="#94A3B8"
          strokeWidth="1"
        />
        <text
          x={padL - 10}
          y={Math.min(zeroY + 3.5, padT + plotH - 6)}
          textAnchor="end"
          className="fill-[#64748B] font-mono text-[10px]"
        >
          0
        </text>

        {/* Danger Zone past Break-Even Floor */}
        {maxBreakevenDiscountPct < maxD && (
          <rect
            x={beX}
            y={padT}
            width={padL + plotW - beX}
            height={plotH}
            fill="rgba(220, 38, 38, 0.08)"
          />
        )}

        {/* Target Margin Marker */}
        {maxTargetMarginDiscountPct > 0 && maxTargetMarginDiscountPct <= maxD && (
          <line
            x1={tgtX}
            y1={padT}
            x2={tgtX}
            y2={padT + plotH}
            stroke="#0F766E"
            strokeWidth="1.25"
            strokeDasharray="3 2"
          />
        )}

        {/* Hard Break-Even Floor Marker */}
        {maxBreakevenDiscountPct <= maxD && (
          <g>
            <line
              x1={beX}
              y1={padT}
              x2={beX}
              y2={padT + plotH}
              stroke="#DC2626"
              strokeWidth="1.5"
              strokeDasharray="3 2"
            />
            <text
              x={Math.min(padL + plotW - 26, beX)}
              y={padT - 4}
              textAnchor="middle"
              className="fill-[#DC2626] font-mono text-[9px] font-bold"
            >
              Sàn {maxBreakevenDiscountPct}%
            </text>
          </g>
        )}

        {/* Expected Profit Curve */}
        <path d={path} fill="none" stroke="#1D4ED8" strokeWidth="2.2" />

        {/* Active Discount Dot */}
        <circle
          cx={toX(activePoint.discount_pct)}
          cy={toY(activePoint.expected_profit_vnd)}
          r={5}
          fill={activePoint.net_profit_vnd < 0 ? '#DC2626' : '#0B1F3A'}
          stroke="#FFFFFF"
          strokeWidth="2"
        />

        {/* X Axis Discount Ticks (with left clearance from Y-axis 0 label) */}
        {[0, 5, 10, 15, 20].map((d) => (
          <text
            key={d}
            x={d === 0 ? toX(d) + 3 : toX(d)}
            y={padT + plotH + 18}
            textAnchor={d === 0 ? 'start' : 'middle'}
            className="fill-[#64748B] font-mono text-[10px] tabular-nums"
          >
            {d === 0 ? '0%' : `-${d}%`}
          </text>
        ))}
      </svg>

      {/* Mandatory Honesty Methodological Disclaimer */}
      <p className="text-[12.5px] text-[#64748B] leading-snug">
        Đường xác suất thắng là mô hình tham chiếu độ nhạy theo lý thuyết đấu thầu Friedman/Gates
        (tùy chỉnh theo số đối thủ dự kiến) — hệ thống KHÔNG bịa giá bí mật của đối thủ; ranh giới
        Sàn Hòa vốn tính 100% từ giá vốn &amp; dòng tiền thực tế.
      </p>
    </div>
  );
};
