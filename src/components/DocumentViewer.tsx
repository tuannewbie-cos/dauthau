import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  ScanLine,
  AlertTriangle,
  AlertOctagon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Search,
  Crosshair,
  Building2,
  FileSpreadsheet,
  UploadCloud,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { AuditFinding, Severity } from '../types/bid';
import { renderEmphasizedNumbers } from '../utils/numberHighlight';
import { classifyFindingSource } from '../utils/findingSource';
import { formatVndWithWords } from '../utils/currency';

interface TextSpan {
  start: number;
  end: number;
}

const STOP_WORDS = new Set([
  'của',
  'và',
  'các',
  'trong',
  'theo',
  'với',
  'cho',
  'tại',
  'không',
  'được',
  'phải',
  'nhà',
  'thầu',
  'gói',
  'hồ',
  'sơ',
  'yêu',
  'cầu',
  'mời',
  'này',
  'khi',
  'hoặc',
  'đến',
  'từ',
  'là',
  'có',
  'về',
  'để',
  'nhưng',
  'như',
  'một',
  'trên',
  'dưới',
  'sau',
  'trước',
]);

function buildNormalizedIndex(raw: string): { norm: string; map: number[] } {
  const chars: string[] = [];
  const map: number[] = [];
  let prevSpace = true;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (/\s/.test(ch)) {
      if (!prevSpace) {
        chars.push(' ');
        map.push(i);
        prevSpace = true;
      }
    } else {
      chars.push(ch.toLowerCase());
      map.push(i);
      prevSpace = false;
    }
  }
  return { norm: chars.join(''), map };
}

function normalizeQuery(q: string): string {
  return q.trim().replace(/\s+/g, ' ').toLowerCase();
}

function extractMeaningfulTokens(finding: AuditFinding): string[] {
  const rawSources = [
    ...(finding.highlight_terms || []),
    finding.quote || '',
    finding.title || '',
  ];
  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const src of rawSources) {
    const cleanSrc = src.trim();
    if (!cleanSrc) continue;
    const pieces = cleanSrc
      .toLowerCase()
      .replace(/["""'()[\]{}]/g, ' ')
      .split(/[\s,;:!?]+/);

    for (const p of pieces) {
      const t = p.replace(/^\.+|\.+$/g, '');
      if (t.length >= 3 && !STOP_WORDS.has(t) && !seen.has(t)) {
        seen.add(t);
        tokens.push(t);
      }
    }
  }
  return tokens;
}

function computeHighlightSpans(
  rawText: string,
  finding: AuditFinding | null,
  searchQuery: string
): { spans: TextSpan[]; tier: 0 | 1 | 2 | 3 } {
  if (!rawText) return { spans: [], tier: 0 };

  const q = searchQuery.trim();
  if (q.length >= 2) {
    const { norm, map } = buildNormalizedIndex(rawText);
    const nq = normalizeQuery(q);
    const spans: TextSpan[] = [];
    let pos = 0;
    while (pos < norm.length) {
      const idx = norm.indexOf(nq, pos);
      if (idx === -1) break;
      const rawStart = map[idx];
      const rawEnd = (map[idx + nq.length - 1] ?? rawStart) + 1;
      spans.push({ start: rawStart, end: rawEnd });
      pos = idx + nq.length;
      if (spans.length >= 20) break;
    }
    return { spans, tier: spans.length > 0 ? 1 : 0 };
  }

  if (!finding) return { spans: [], tier: 0 };

  const { norm, map } = buildNormalizedIndex(rawText);

  // TIER 1: Whitespace-insensitive verbatim quote match
  const rawQuote = (finding.quote || '').trim();
  if (rawQuote.length >= 8) {
    const nQuote = normalizeQuery(rawQuote);
    const candidates = [nQuote];
    if (nQuote.length > 60) {
      candidates.push(nQuote.slice(0, 60).trim());
      candidates.push(nQuote.slice(-55).trim());
    } else if (nQuote.length > 32) {
      candidates.push(nQuote.slice(0, 32).trim());
    }

    for (const cand of candidates) {
      if (cand.length < 8) continue;
      const idx = norm.indexOf(cand);
      if (idx !== -1) {
        const rawStart = map[idx];
        const rawEnd = (map[idx + cand.length - 1] ?? rawStart) + 1;
        return { spans: [{ start: rawStart, end: rawEnd }], tier: 1 };
      }
    }
  }

  // TIER 2: Best-scoring paragraph/clause block
  const explicitTerms = (finding.highlight_terms || [])
    .map((t) => normalizeQuery(t))
    .filter((t) => t.length >= 2);
  const tokens = extractMeaningfulTokens(finding);

  if (tokens.length > 0 || explicitTerms.length > 0) {
    const paraRegex = /[^\n]+(?:\n(?!\n)[^\n]+)*/g;
    let bestPara: { start: number; end: number; score: number } | null = null;
    let match: RegExpExecArray | null;

    while ((match = paraRegex.exec(rawText)) !== null) {
      const seg = match[0];
      const segNorm = normalizeQuery(seg);
      if (segNorm.length < 10) continue;

      let score = 0;
      for (const term of explicitTerms) {
        if (segNorm.includes(term)) score += 3;
      }
      for (const tok of tokens) {
        if (segNorm.includes(tok)) {
          score += /\d/.test(tok) ? 2 : 1;
        }
      }
      if (score >= 3 && (!bestPara || score > bestPara.score)) {
        bestPara = { start: match.index, end: match.index + seg.length, score };
      }
    }

    if (bestPara) {
      return { spans: [{ start: bestPara.start, end: bestPara.end }], tier: 2 };
    }
  }

  // TIER 3: Keyword matches
  const tier3Candidates = Array.from(
    new Set([
      ...explicitTerms,
      ...tokens.filter((t) => t.length >= 4 || /\d/.test(t)).slice(0, 8),
    ])
  );

  const rawSpans: TextSpan[] = [];
  for (const term of tier3Candidates) {
    let pos = 0;
    let countForTerm = 0;
    while (pos < norm.length && countForTerm < 3) {
      const idx = norm.indexOf(term, pos);
      if (idx === -1) break;
      const rawStart = map[idx];
      const rawEnd = (map[idx + term.length - 1] ?? rawStart) + 1;
      rawSpans.push({ start: rawStart, end: rawEnd });
      pos = idx + term.length;
      countForTerm += 1;
    }
  }

  if (rawSpans.length === 0) return { spans: [], tier: 0 };

  rawSpans.sort((a, b) => a.start - b.start);
  const merged: TextSpan[] = [rawSpans[0]];
  for (let i = 1; i < rawSpans.length; i++) {
    const prev = merged[merged.length - 1];
    const cur = rawSpans[i];
    if (cur.start <= prev.end) {
      prev.end = Math.max(prev.end, cur.end);
    } else {
      merged.push(cur);
    }
  }
  return { spans: merged.slice(0, 12), tier: 3 };
}

function getMarkStyle(severity: Severity | null, isSearch: boolean): string {
  if (isSearch) {
    return 'bg-[#FEF08A] text-[#78350F] border-l-4 border-[#D97706] px-1.5 py-0.5 rounded-r font-medium';
  }
  if (severity === 'critical') {
    return 'bg-[#FEE2E2] text-[#7F1D1D] border-l-4 border-[#DC2626] px-1.5 py-0.5 rounded-r font-medium';
  }
  if (severity === 'warning') {
    return 'bg-[#FEF08A] text-[#78350F] border-l-4 border-[#D97706] px-1.5 py-0.5 rounded-r font-medium';
  }
  return 'bg-[#D1FAE5] text-[#065F46] border-l-4 border-[#059669] px-1.5 py-0.5 rounded-r font-medium';
}

export const DocumentViewer: React.FC = () => {
  const {
    activeRun,
    vault,
    selectedFindingId,
    activeDocPage,
    setActiveDocPage,
    setActiveDocTab,
    setActiveView,
    setAnalyzeModalOpen,
  } = useBidGuard();
  const [searchQuery, setSearchQuery] = useState('');
  const [forceShowPdfText, setForceShowPdfText] = useState(false);
  const firstMarkRef = useRef<HTMLElement | null>(null);

  // Reset forceShowPdfText whenever user clicks a different finding
  useEffect(() => {
    setForceShowPdfText(false);
  }, [selectedFindingId]);

  const pages = activeRun?.pages ?? [];
  const currentPageObj = pages.find((p) => p.page === activeDocPage) ?? pages[0] ?? null;

  const selectedFinding = useMemo(
    () => activeRun?.findings.find((f) => f.id === selectedFindingId) ?? null,
    [activeRun, selectedFindingId]
  );

  const sourceInfo = useMemo(
    () => (selectedFinding ? classifyFindingSource(selectedFinding) : null),
    [selectedFinding]
  );

  const shouldHighlightFindingOnPage =
    Boolean(selectedFinding) &&
    selectedFinding!.page_number !== null &&
    currentPageObj !== null &&
    selectedFinding!.page_number === currentPageObj.page;

  const { spans, tier } = useMemo(() => {
    if (!currentPageObj) return { spans: [], tier: 0 as const };
    return computeHighlightSpans(
      currentPageObj.text,
      shouldHighlightFindingOnPage ? selectedFinding : null,
      searchQuery
    );
  }, [currentPageObj, shouldHighlightFindingOnPage, selectedFinding, searchQuery]);

  const scrollToHighlight = () => {
    if (firstMarkRef.current) {
      firstMarkRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  useEffect(() => {
    if (spans.length > 0) {
      const id = window.setTimeout(() => {
        firstMarkRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
      return () => window.clearTimeout(id);
    }
  }, [selectedFindingId, activeDocPage, spans.length]);

  const matchingPages = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return pages.filter((p) => p.text.toLowerCase().includes(q)).map((p) => p.page);
  }, [pages, searchQuery]);

  if (!activeRun || !currentPageObj) {
    return (
      <div className="p-8 text-center text-[14.5px] text-[#64748B]">
        Không có nội dung văn bản trích xuất để hiển thị.
      </div>
    );
  }

  const renderPageTextWithSpans = (text: string) => {
    if (!spans.length) {
      return <span className="whitespace-pre-wrap">{renderEmphasizedNumbers(text)}</span>;
    }

    const markClass = getMarkStyle(
      selectedFinding?.severity ?? null,
      Boolean(searchQuery.trim())
    );
    const nodes: React.ReactNode[] = [];
    let cursor = 0;

    spans.forEach((sp, idx) => {
      if (sp.start > cursor) {
        nodes.push(
          <React.Fragment key={`t-${idx}`}>
            {renderEmphasizedNumbers(text.slice(cursor, sp.start))}
          </React.Fragment>
        );
      }
      nodes.push(
        <mark
          key={`m-${idx}`}
          ref={idx === 0 ? firstMarkRef : undefined}
          className={markClass}
        >
          {renderEmphasizedNumbers(text.slice(sp.start, sp.end))}
        </mark>
      );
      cursor = sp.end;
    });

    if (cursor < text.length) {
      nodes.push(
        <React.Fragment key="t-end">
          {renderEmphasizedNumbers(text.slice(cursor))}
        </React.Fragment>
      );
    }

    return <span className="whitespace-pre-wrap">{nodes}</span>;
  };

  const isNonPageEvidence =
    !searchQuery.trim() &&
    !forceShowPdfText &&
    Boolean(selectedFinding) &&
    selectedFinding!.page_number === null &&
    sourceInfo !== null;

  const severityPalette = (sev: Severity, resolved: boolean) => {
    if (resolved || sev === 'pass') {
      return {
        headerBg: 'bg-[#0F766E] text-[#FFFFFF]',
        highlightBox: 'bg-[#D1FAE5] border-l-4 border-[#059669] text-[#065F46]',
        banner: 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E]',
        verb: 'Đang tô xanh căn cứ',
      };
    }
    if (sev === 'critical') {
      return {
        headerBg: 'bg-[#DC2626] text-[#FFFFFF]',
        highlightBox: 'bg-[#FEE2E2] border-l-4 border-[#DC2626] text-[#7F1D1D]',
        banner: 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]',
        verb: 'Đang tô đỏ căn cứ',
      };
    }
    return {
      headerBg: 'bg-[#D97706] text-[#FFFFFF]',
      highlightBox: 'bg-[#FEF08A] border-l-4 border-[#D97706] text-[#78350F]',
      banner: 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]',
      verb: 'Đang tô vàng căn cứ',
    };
  };

  // =========================================================================
  // CASE 1: NON-PAGE FINDING (Hồ sơ Năng lực Công ty OR Thiếu/Lệch Bảng BOQ)
  // Render vivid color-matched cross-check evidence on the left so user immediately
  // sees RED highlighting + exact origin (Vault vs Owner's E-HSMT vs BOQ)!
  // =========================================================================
  if (isNonPageEvidence && selectedFinding && sourceInfo) {
    const pal = severityPalette(selectedFinding.severity, selectedFinding.resolved);
    const isVault = sourceInfo.origin === 'vault';
    const isBoq = sourceInfo.origin === 'boq';
    const closingDate = activeRun.metadata.closing_date;

    return (
      <div className="flex flex-col h-full bg-[#F8FAFC]">
        {/* Vivid Solid Source Header Strip */}
        <div className={`px-5 py-3.5 flex items-center justify-between gap-3 shrink-0 ${pal.headerBg}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            {selectedFinding.severity === 'critical' && !selectedFinding.resolved ? (
              <AlertOctagon className="w-5 h-5 shrink-0" />
            ) : selectedFinding.severity === 'warning' && !selectedFinding.resolved ? (
              <AlertTriangle className="w-5 h-5 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            )}
            <span className="text-[14px] font-bold tracking-wide leading-snug">
              {sourceInfo.fullOriginTitle}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setForceShowPdfText(true)}
            className="h-8 px-3 rounded bg-[#FFFFFF]/15 hover:bg-[#FFFFFF]/25 text-[#FFFFFF] text-[13px] font-semibold shrink-0 whitespace-nowrap"
          >
            Xem văn bản E-HSMT ({pages.length} tr)
          </button>
        </div>

        {/* Scrollable Evidence Comparison Canvas */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Origin Clarity Box */}
          <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg p-5 space-y-4">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#0B1F3A]">
              {isVault ? (
                <Building2 className="w-4 h-4 text-[#1D4ED8]" />
              ) : isBoq ? (
                <FileSpreadsheet className="w-4 h-4 text-[#DC2626]" />
              ) : (
                <FileText className="w-4 h-4 text-[#0B1F3A]" />
              )}
              <span>
                Lỗi nằm ở đâu?{' '}
                <span className="underline">
                  {isVault
                    ? 'Hồ sơ Năng lực Công ty (dữ liệu nội bộ nhà thầu)'
                    : isBoq
                      ? 'Bảng khối lượng dự toán BOQ (thiếu tệp hoặc lệch phạm vi)'
                      : 'Nội dung E-HSMT của Chủ đầu tư'}
                </span>
              </span>
            </div>

            <p className="text-[14.5px] text-[#334155] leading-relaxed">
              {sourceInfo.originExplanation}
            </p>

            {/* SIDE-BY-SIDE COMPARISON: CHỦ ĐẦU TƯ vs HỒ SƠ NĂNG LỰC / BOQ (BÔI ĐỎ LỖI) */}
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 pt-1">
              {/* Left box: Owner's E-HSMT Requirement */}
              <div className="rounded-md border border-[#CBD5E1] bg-[#F8FAFC] p-4 space-y-2">
                <div className="text-[13px] font-semibold uppercase tracking-wide text-[#475569]">
                  1. Phía Chủ đầu tư (E-HSMT)
                </div>
                <div className="text-[14.5px] text-[#0F172A] leading-relaxed">
                  {isVault ? (
                    <>
                      Gói thầu <strong>{activeRun.metadata.package_name}</strong>
                      {closingDate ? (
                        <>
                          {' '}
                          có hạn đóng thầu{' '}
                          <strong className="font-mono text-[#0B1F3A]">{closingDate}</strong>. Mọi
                          chứng chỉ, hợp đồng và năng lực phải còn hiệu lực và đạt ngưỡng tối thiểu
                          tại thời điểm đóng thầu.
                        </>
                      ) : (
                        ' yêu cầu đầy đủ năng lực hợp đồng tương tự, tài chính và chứng chỉ còn hiệu lực.'
                      )}
                    </>
                  ) : (
                    <>
                      Hồ sơ mời thầu của Chủ đầu tư (<strong>{activeRun.ehsmt_filename}</strong>,{' '}
                      {activeRun.total_pages} trang) yêu cầu lập giá dự thầu bám sát đầy đủ phạm vi
                      kỹ thuật và bảng khối lượng mời thầu (BOQ).
                    </>
                  )}
                </div>
              </div>

              {/* Right box: Offending Record HIGHLIGHTED IN RED / AMBER / GREEN */}
              <div className={`rounded-md p-4 space-y-2 ${pal.highlightBox}`}>
                <div className="text-[13px] font-bold uppercase tracking-wide">
                  2.{' '}
                  {isVault
                    ? 'Hồ sơ Năng lực Công ty (Đối chiếu)'
                    : 'Trạng thái Bảng BOQ hiện tại (Đối chiếu)'}
                </div>
                <div className="text-[15px] font-semibold leading-snug">
                  {renderEmphasizedNumbers(selectedFinding.title)}
                </div>
                <div className="text-[14px] leading-relaxed">
                  {renderEmphasizedNumbers(selectedFinding.summary)}
                </div>
                {selectedFinding.formula && (
                  <div className="mt-2 px-3 py-2 rounded bg-[#FFFFFF]/90 border border-current/30 font-mono text-[13px] font-semibold tabular-nums break-words">
                    {selectedFinding.formula}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* LIVE COMPANY VAULT EVIDENCE TABLE (if Vault finding & data exists) */}
          {isVault && selectedFinding.id.startsWith('rule-cert') && vault.engineers.length > 0 && (
            <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-hidden">
              <div className="px-4 py-3 bg-[#F1F5F9] border-b border-[#E2E8F0] text-[14px] font-semibold text-[#0B1F3A]">
                Đối chiếu Danh sách Nhân sự trong Hồ sơ Năng lực Công ty
              </div>
              <table className="w-full border-collapse text-[13.5px]">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569] text-left">
                    <th className="py-2.5 px-4 font-semibold">Nhân sự</th>
                    <th className="py-2.5 px-4 font-semibold">Chứng chỉ</th>
                    <th className="py-2.5 px-4 font-mono">Hạn chứng chỉ</th>
                    <th className="py-2.5 px-4 font-semibold">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {vault.engineers.map((eng) => {
                    const isExpired = Boolean(closingDate && eng.expiry_date && eng.expiry_date < closingDate);
                    return (
                      <tr
                        key={eng.id}
                        className={
                          isExpired
                            ? 'bg-[#FEE2E2] text-[#7F1D1D] font-semibold'
                            : 'bg-[#F0FDFA]/40 text-[#0F172A]'
                        }
                      >
                        <td className="py-3 px-4 border-l-4 border-l-transparent" style={isExpired ? { borderLeftColor: '#DC2626' } : undefined}>
                          <div>{eng.full_name}</div>
                          <div className="text-[12.5px] opacity-80 font-normal">{eng.role}</div>
                        </td>
                        <td className="py-3 px-4">{eng.certificate_name}</td>
                        <td className="py-3 px-4 font-mono tabular-nums">{eng.expiry_date || '—'}</td>
                        <td className="py-3 px-4">
                          {isExpired ? (
                            <span className="px-2 py-0.5 rounded bg-[#DC2626] text-[#FFFFFF] text-[12px] font-semibold whitespace-nowrap">
                              Hết hạn trước đóng thầu
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-[#D1FAE5] text-[#065F46] text-[12px] font-semibold whitespace-nowrap">
                              Còn hiệu lực
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {isVault && selectedFinding.id === 'rule-contracts' && vault.similar_contracts.length > 0 && (
            <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg overflow-hidden">
              <div className="px-4 py-3 bg-[#F1F5F9] border-b border-[#E2E8F0] text-[14px] font-semibold text-[#0B1F3A]">
                Đối chiếu Hợp đồng Tương tự trong Hồ sơ Năng lực Công ty
              </div>
              <table className="w-full border-collapse text-[13.5px]">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569] text-left">
                    <th className="py-2.5 px-4 font-mono">Mã HĐ</th>
                    <th className="py-2.5 px-4 font-semibold">Dự án</th>
                    <th className="py-2.5 px-4 font-mono text-right">Giá trị</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {vault.similar_contracts.map((ct) => (
                    <tr
                      key={ct.id}
                      className={
                        selectedFinding.severity === 'critical'
                          ? 'bg-[#FEE2E2]/60 text-[#7F1D1D]'
                          : 'bg-[#F0FDFA]/50 text-[#065F46]'
                      }
                    >
                      <td className="py-3 px-4 font-mono font-semibold">{ct.contract_code}</td>
                      <td className="py-3 px-4">{ct.project_name}</td>
                      <td className="py-3 px-4 font-mono text-right font-semibold tabular-nums">
                        {formatVndWithWords(ct.value_vnd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Direct Action Row */}
          <div className="flex items-center gap-3 flex-wrap">
            {isVault && (
              <button
                type="button"
                onClick={() => setActiveView('vault')}
                className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
              >
                <Building2 className="w-4 h-4" />
                <span>Mở Hồ sơ Năng lực Công ty để cập nhật</span>
              </button>
            )}
            {isBoq && (
              <>
                <button
                  type="button"
                  onClick={() => setAnalyzeModalOpen(true)}
                  className="h-10 px-4 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14px] font-semibold inline-flex items-center gap-2"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>Thẩm định lại kèm tệp BOQ (.xlsx)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveDocTab('boq')}
                  className="h-10 px-4 rounded-md bg-[#FFFFFF] hover:bg-[#F1F5F9] border border-[#CBD5E1] text-[#0F172A] text-[14px] font-semibold inline-flex items-center gap-2"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#0F766E]" />
                  <span>Xem tab BOQ</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // CASE 2: E-HSMT DOCUMENT PAGE VIEWER WITH COLOR-MATCHED 3-TIER HIGHLIGHTING
  // =========================================================================
  const pal = selectedFinding
    ? severityPalette(selectedFinding.severity, selectedFinding.resolved)
    : null;

  return (
    <div className="flex flex-col h-full">
      {/* Page Navigation & Search Toolbar */}
      <div className="px-4 py-2.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={currentPageObj.page <= 1}
            onClick={() => setActiveDocPage(Math.max(1, currentPageObj.page - 1))}
            className="p-1.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F1F5F9] disabled:opacity-40"
            aria-label="Trang trước"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <select
            value={currentPageObj.page}
            onChange={(e) => setActiveDocPage(Number(e.target.value))}
            className="h-9 px-2.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] font-mono text-[13px] font-semibold text-[#0B1F3A] tabular-nums"
          >
            {pages.map((p) => (
              <option key={p.page} value={p.page}>
                Trang {p.page} {p.needs_ocr ? '(Scan ít chữ)' : ''}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={currentPageObj.page >= pages.length}
            onClick={() => setActiveDocPage(Math.min(pages.length, currentPageObj.page + 1))}
            className="p-1.5 rounded border border-[#CBD5E1] bg-[#FFFFFF] hover:bg-[#F1F5F9] disabled:opacity-40"
            aria-label="Trang sau"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <span className="font-mono text-[13px] text-[#64748B] tabular-nums ml-1">
            / {pages.length} trang
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm từ khóa..."
              className="h-9 pl-8 pr-3 rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[13.5px] text-[#0F172A] w-48 focus:outline-none focus:border-[#0B1F3A]"
            />
          </div>
          {searchQuery.trim() && (
            <span className="font-mono text-[13px] text-[#0369A1] whitespace-nowrap">
              {matchingPages.length} trang
            </span>
          )}
        </div>
      </div>

      {/* Quick jump pills for search matches */}
      {searchQuery.trim() && matchingPages.length > 0 && (
        <div className="px-4 py-2 bg-[#F0F9FF] border-b border-[#BAE6FD] flex items-center gap-1.5 flex-wrap text-[13px] shrink-0">
          <span className="text-[#0369A1] font-medium">Khớp tại:</span>
          {matchingPages.slice(0, 12).map((pg) => (
            <button
              key={pg}
              type="button"
              onClick={() => setActiveDocPage(pg)}
              className={`font-mono px-2 py-0.5 rounded border text-[12.5px] ${
                pg === currentPageObj.page
                  ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                  : 'bg-[#FFFFFF] text-[#0369A1] border-[#BAE6FD] hover:bg-[#E0F2FE]'
              }`}
            >
              Tr.{pg}
            </button>
          ))}
        </div>
      )}

      {/* STICKY COLOR-CODED CITATION BANNER FOR E-HSMT PAGE */}
      {!searchQuery.trim() && selectedFinding && sourceInfo && pal && (
        <div
          className={`px-4 py-3 border-b flex items-center justify-between gap-3 flex-wrap shrink-0 text-[13.5px] ${pal.banner}`}
        >
          {selectedFinding.page_number === null ? (
            <>
              <div className="min-w-0 flex-1 leading-snug">
                <strong>{sourceInfo.fullOriginTitle}</strong>
              </div>
              <button
                type="button"
                onClick={() => setForceShowPdfText(false)}
                className="h-8 px-3 rounded bg-[#FFFFFF] border border-current text-[13px] font-semibold shrink-0"
              >
                Quay lại thẻ đối chiếu lỗi
              </button>
            </>
          ) : shouldHighlightFindingOnPage && spans.length > 0 ? (
            <>
              <div className="min-w-0 flex-1 leading-snug">
                <strong>
                  {pal.verb} trong E-HSMT Chủ đầu tư (Trang {selectedFinding.page_number})
                </strong>
                {' — '}
                <span className="font-medium">{selectedFinding.title}</span>
                {tier === 2 && (
                  <span className="ml-1.5 opacity-80 text-[12.5px]">(khớp đoạn liên quan)</span>
                )}
                {tier === 3 && (
                  <span className="ml-1.5 opacity-80 text-[12.5px]">(khớp từ khóa)</span>
                )}
              </div>
              <button
                type="button"
                onClick={scrollToHighlight}
                className="h-8 px-3 rounded bg-[#FFFFFF] border border-current text-[13px] font-semibold inline-flex items-center gap-1.5 shrink-0 hover:opacity-90"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>Cuộn lại vị trí tô màu</span>
              </button>
            </>
          ) : (
            <>
              <div className="min-w-0 flex-1 leading-snug">
                <strong>
                  Nguồn lỗi: Nội dung E-HSMT Chủ đầu tư (Trang {selectedFinding.page_number})
                </strong>
                {' — '}
                {selectedFinding.title}
              </div>
              {selectedFinding.page_number !== currentPageObj.page && (
                <button
                  type="button"
                  onClick={() => setActiveDocPage(selectedFinding.page_number!)}
                  className="h-8 px-3 rounded bg-[#FFFFFF] border border-current text-[13px] font-semibold shrink-0"
                >
                  Về Trang {selectedFinding.page_number}
                </button>
              )}
            </>
          )}
        </div>
      )}

      {/* Comfortable A4 Document Reading Canvas (15px leading-7, px-7 py-6) */}
      <div className="flex-1 overflow-y-auto bg-[#E2E8F0]/70 p-5 flex justify-center items-start">
        <article
          className={`w-full max-w-[740px] min-h-[720px] border border-[#CBD5E1] rounded-sm px-7 py-6 text-[#0F172A] ${
            currentPageObj.needs_ocr ? 'scan-paper-surface' : 'bg-[#FFFFFF]'
          }`}
        >
          <div className="flex items-center justify-between pb-3 mb-5 border-b border-[#CBD5E1] text-[13px] text-[#64748B] gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {currentPageObj.needs_ocr ? (
                <ScanLine className="w-4 h-4 text-[#DC2626] shrink-0" />
              ) : (
                <FileText className="w-4 h-4 text-[#64748B] shrink-0" />
              )}
              <span className="truncate font-medium">
                E-HSMT Chủ đầu tư: {activeRun.ehsmt_filename}
              </span>
            </div>
            <span className="font-mono font-semibold text-[#0F172A] tabular-nums shrink-0">
              Trang {currentPageObj.page} / {pages.length}
            </span>
          </div>

          {currentPageObj.needs_ocr && (
            <div className="mb-5 px-4 py-3 rounded-md bg-[#FEF2F2] border border-[#FECACA] text-[14px] text-[#991B1B] flex items-start gap-2.5">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#DC2626]" />
              <div className="leading-relaxed">
                <strong>Trang ảnh scan / ít văn bản số hóa ({currentPageObj.char_count} ký tự):</strong>{' '}
                Trang này chứa hình ảnh hoặc dấu đỏ không có lớp văn bản đầy đủ. Vui lòng chuyển
                sang tab <strong>Bản PDF gốc</strong> để kiểm tra trực tiếp bằng mắt thường.
              </div>
            </div>
          )}

          <div className="text-[15px] leading-7 text-[#1E293B] break-words">
            {currentPageObj.text.trim()
              ? renderPageTextWithSpans(currentPageObj.text)
              : '(Trang này không có lớp văn bản trích xuất được từ PDF — vui lòng chuyển sang tab "Bản PDF gốc" để xem trực tiếp ảnh scan.)'}
          </div>
        </article>
      </div>
    </div>
  );
};
