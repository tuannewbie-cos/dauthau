import React, { useEffect, useRef, useState } from 'react';
import { formatVndDots, formatVndWords } from '../utils/currency';

interface VndCurrencyInputProps {
  value: number;
  onChange: (nextValue: number) => void;
  placeholder?: string;
  compact?: boolean;
  ariaLabel?: string;
}

export const VndCurrencyInput: React.FC<VndCurrencyInputProps> = ({
  value,
  onChange,
  placeholder = '0',
  compact = false,
  ariaLabel,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  // Keep raw text while user types decimal shorthand like "68,2" before clicking "Tỷ"
  const [shorthandText, setShorthandText] = useState<string | null>(null);

  useEffect(() => {
    if (!isFocused) {
      setShorthandText(null);
    }
  }, [isFocused, value]);

  const displayValue =
    shorthandText !== null ? shorthandText : value > 0 ? formatVndDots(value) : '';

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const caret = e.target.selectionStart ?? raw.length;

    // Allow clean shorthand typing like "68,2" or "68," when user intends to click "Triệu" / "Tỷ"
    if (/^\d{1,5},\d{0,3}$/.test(raw.trim())) {
      setShorthandText(raw.trim());
      const approx = Math.round(Number(raw.trim().replace(',', '.')) || 0);
      onChange(approx);
      return;
    }

    setShorthandText(null);
    const digitsBeforeCaret = raw.slice(0, caret).replace(/\D/g, '').length;
    const digitsOnly = raw.replace(/\D/g, '');
    const numeric = digitsOnly ? Number(digitsOnly) : 0;
    onChange(numeric);

    // Restore cursor position accurately right after the same digit count
    const nextFormatted = numeric > 0 ? formatVndDots(numeric) : '';
    window.requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      let seenDigits = 0;
      let newPos = nextFormatted.length;
      for (let i = 0; i < nextFormatted.length; i++) {
        if (/\d/.test(nextFormatted[i])) {
          seenDigits += 1;
        }
        if (seenDigits === digitsBeforeCaret) {
          newPos = i + 1;
          break;
        }
      }
      if (digitsBeforeCaret === 0) newPos = 0;
      el.setSelectionRange(newPos, newPos);
    });
  };

  const applyMultiplier = (factor: number) => {
    let baseNum = value;
    if (shorthandText !== null) {
      baseNum = Number(shorthandText.replace(',', '.')) || 0;
    }
    if (baseNum <= 0) baseNum = 1;
    const scaled = Math.round(baseNum * factor);
    setShorthandText(null);
    onChange(scaled);
    inputRef.current?.focus();
  };

  const liveReadout =
    shorthandText !== null
      ? `Đang nhập ${shorthandText} — bấm "Triệu" hoặc "Tỷ" để nhân nhanh`
      : value > 0
        ? `= ${formatVndWords(value)}`
        : 'Chưa nhập số tiền';

  return (
    <div className="w-full space-y-1.5">
      <div
        className={`flex items-stretch w-full ${
          compact ? 'h-10' : 'h-11'
        } rounded-md border border-[#CBD5E1] bg-[#FFFFFF] overflow-hidden focus-within:border-[#0B1F3A] focus-within:ring-1 focus-within:ring-[#0B1F3A]/20 transition-colors`}
      >
        <input
          ref={inputRef}
          type="text"
          inputMode="decimal"
          aria-label={ariaLabel}
          value={displayValue}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          onChange={handleChange}
          placeholder={placeholder}
          className="flex-1 min-w-0 px-3 bg-transparent border-0 font-mono text-[14.5px] font-medium text-[#0F172A] tabular-nums focus:outline-none"
        />
        <span className="px-2.5 flex items-center justify-center bg-[#F8FAFC] border-l border-[#E2E8F0] text-[12px] font-semibold text-[#64748B] shrink-0 select-none">
          VNĐ
        </span>
      </div>

      {/* Live Vietnamese magnitude readout + subtle quick-scale chips */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div
          className={`text-[13px] font-medium leading-snug ${
            shorthandText !== null
              ? 'text-[#B45309]'
              : value > 0
                ? 'text-[#0F766E]'
                : 'text-[#64748B]'
          }`}
        >
          {liveReadout}
        </div>

        <div className="inline-flex items-center gap-1 shrink-0">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyMultiplier(1_000)}
            title="Nhân 1.000 (thêm 3 số 0)"
            className="px-2 py-0.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] hover:border-[#CBD5E1] font-mono text-[12px] font-medium text-[#475569] transition-colors"
          >
            +000
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyMultiplier(1_000_000)}
            title="Nhân 1 Triệu (×10⁶)"
            className="px-2 py-0.5 rounded border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] hover:border-[#CBD5E1] text-[12px] font-medium text-[#334155] transition-colors"
          >
            Triệu
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyMultiplier(1_000_000_000)}
            title="Nhân 1 Tỷ (×10⁹)"
            className="px-2 py-0.5 rounded border border-[#CBD5E1] bg-[#F1F5F9] hover:bg-[#E2E8F0] text-[12px] font-semibold text-[#0B1F3A] transition-colors"
          >
            Tỷ
          </button>
        </div>
      </div>
    </div>
  );
};
