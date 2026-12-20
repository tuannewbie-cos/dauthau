import React from 'react';

/**
 * Visually emphasizes exact numbers, dates, currencies, day deltas, and percentages
 * inside Audit Finding text and highlighted E-HSMT clauses for rapid verification.
 */
const NUMBER_TOKEN_REGEX =
  /(\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{4}\b|[+-]?\d+\s*ngày\b|\b\d{1,3}(?:\.\d{3})+(?:,\d+)?\s*(?:VNĐ|VND|đồng)?\b|\b\d+(?:[.,]\d+)?\s*(?:tỷ|triệu|nghìn)(?:\s*VNĐ|\s*đồng)?\b|\b\d+(?:[.,]\d+)?%(?:\/ngày)?)/gi;

export function renderEmphasizedNumbers(text: string): React.ReactNode {
  if (!text) return null;
  const parts = text.split(NUMBER_TOKEN_REGEX);
  if (parts.length <= 1) return text;

  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      return (
        <strong
          key={idx}
          className="font-semibold text-[#0F172A] tabular-nums"
        >
          {part}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}
