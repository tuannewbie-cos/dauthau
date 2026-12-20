import {
  AnalysisRun,
  AuditFinding,
  CapabilityVault,
  ChecklistItem,
  ComplianceMatrixRow,
} from '../types/bid';
import { formatVndDots, formatVndWords } from './currency';

export interface ClarificationSection {
  roman: string;
  heading: string;
  items: AuditFinding[];
}

export function groupClarificationFindings(findings: AuditFinding[]): ClarificationSection[] {
  const technicalBoq: AuditFinding[] = [];
  const contractFinance: AuditFinding[] = [];
  const antiLockin: AuditFinding[] = [];

  for (const f of findings) {
    const text = `${f.title} ${f.summary} ${f.code}`.toLowerCase();
    if (f.category === 'anti_lockin') {
      antiLockin.push(f);
    } else if (
      f.category === 'financial' ||
      f.category === 'overtrading' ||
      text.includes('hợp đồng') ||
      text.includes('tạm ứng') ||
      text.includes('thanh toán') ||
      text.includes('trượt giá') ||
      text.includes('phạt') ||
      text.includes('dòng tiền') ||
      text.includes('trọn gói')
    ) {
      contractFinance.push(f);
    } else {
      technicalBoq.push(f);
    }
  }

  const sections: ClarificationSection[] = [];
  const romans = ['I', 'II', 'III'];
  const raw = [
    { heading: 'Làm rõ kỹ thuật & Bảng khối lượng (BOQ)', items: technicalBoq },
    { heading: 'Kiến nghị điều khoản hợp đồng & dòng tiền', items: contractFinance },
    {
      heading: 'Kiến nghị bảo đảm cạnh tranh theo Luật Đấu thầu 60/2026/QH16',
      items: antiLockin,
    },
  ];
  let idx = 0;
  for (const sec of raw) {
    if (sec.items.length > 0) {
      sections.push({ roman: romans[idx] || String(idx + 1), ...sec });
      idx += 1;
    }
  }
  return sections;
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function safeFileSlug(run: AnalysisRun): string {
  const raw = run.metadata.bid_code || run.run_id;
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatVndCompact(vnd: number | null | undefined): string {
  if (vnd === null || vnd === undefined || Number.isNaN(vnd)) return 'Chưa rõ';
  if (vnd === 0) return '0 VNĐ';
  if (vnd >= 1_000_000_000) {
    return `${(vnd / 1_000_000_000).toFixed(2).replace('.', ',')} tỷ VNĐ`;
  }
  if (vnd >= 1_000_000) {
    return `${formatVndDots(Math.round(vnd / 1_000_000))} triệu VNĐ`;
  }
  return `${formatVndDots(vnd)} VNĐ`;
}

export function formatVndFull(vnd: number | null | undefined): string {
  if (vnd === null || vnd === undefined || Number.isNaN(vnd)) return '—';
  return formatVndDots(vnd);
}

export function formatVndReadable(vnd: number | null | undefined): string {
  if (vnd === null || vnd === undefined || Number.isNaN(vnd)) return 'Chưa rõ';
  if (vnd === 0) return '0 VNĐ';
  return `${formatVndDots(vnd)} VNĐ (${formatVndWords(vnd).replace(/ đồng$/, '')})`;
}

export function exportComplianceMatrixCsv(run: AnalysisRun, rows: ComplianceMatrixRow[]) {
  const headers = [
    'STT',
    'Hạng mục E-HSMT',
    'Trang',
    'Yêu cầu bắt buộc',
    'Đáp ứng của Nhà thầu',
    'Bằng chứng Kho nội bộ',
    'Trạng thái',
  ];

  const escapeCsv = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;

  const lines = [
    headers.map(escapeCsv).join(','),
    ...rows.map((r) =>
      [
        r.stt,
        r.category,
        r.page_ref,
        r.requirement,
        r.contractor_response,
        r.vault_evidence,
        r.status,
      ]
        .map(escapeCsv)
        .join(',')
    ),
  ];

  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `Bang_Dap_Ung_Ky_Thuat_${safeFileSlug(run)}.csv`);
}

export function exportClarificationLetterDoc(run: AnalysisRun, vault: CapabilityVault) {
  const selectedFindings = run.findings.filter((f) => f.in_clarification);
  const companyTitle = (vault.company_name || 'NHÀ THẦU THAM DỰ').toUpperCase();
  const procuringEntity = run.metadata.procuring_entity || 'Bên mời thầu';
  const bidCode = run.metadata.bid_code || run.run_id;
  const today = new Date();
  const dateLine = `ngày ${String(today.getDate()).padStart(2, '0')} tháng ${String(
    today.getMonth() + 1
  ).padStart(2, '0')} năm ${today.getFullYear()}`;

  const sections = groupClarificationFindings(selectedFindings);
  const hasAntiLockin = selectedFindings.some((f) => f.category === 'anti_lockin');
  const letterSubject = hasAntiLockin
    ? 'V/V: ĐỀ NGHỊ LÀM RÕ & KIẾN NGHỊ HỒ SƠ MỜI THẦU (E-HSMT)'
    : 'V/V: ĐỀ NGHỊ LÀM RÕ HỒ SƠ MỜI THẦU (E-HSMT)';

  let runningIdx = 0;
  const itemsHtml =
    sections.length === 0
      ? `<p><em>(Chưa có phát hiện nào được chọn đưa vào Công văn làm rõ.)</em></p>`
      : sections
          .map((sec) => {
            const inner = sec.items
              .map((f) => {
                runningIdx += 1;
                const pageTag = f.page_number ? ` (Trang ${f.page_number})` : '';
                const question = f.clarification_question || f.summary;
                const rec = f.clarification_recommendation || f.business_impact;
                const legalLine =
                  f.category === 'anti_lockin' && f.legal_basis
                    ? `<p><em>Căn cứ pháp lý:</em> ${escapeHtml(f.legal_basis)}</p>`
                    : '';
                return `
                  <p><strong>${runningIdx}. ${escapeHtml(f.title)}${escapeHtml(pageTag)}:</strong></p>
                  <p>${escapeHtml(question)}</p>
                  ${legalLine}
                  ${rec ? `<p><em>Kiến nghị:</em> ${escapeHtml(rec)}</p>` : ''}
                `;
              })
              .join('\n');
            return `
              <p class="sec-heading"><strong>${sec.roman}. ${escapeHtml(sec.heading)}</strong></p>
              ${inner}
            `;
          })
          .join('\n');

  const html = `
  <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
  <head>
    <meta charset="utf-8" />
    <title>Công văn yêu cầu làm rõ E-HSMT - ${escapeHtml(bidCode)}</title>
    <style>
      body { font-family: "Times New Roman", serif; font-size: 13pt; line-height: 1.5; color: #000; margin: 2cm; }
      table.header { width: 100%; border-collapse: collapse; margin-bottom: 16pt; }
      table.header td { vertical-align: top; text-align: center; width: 50%; }
      .upper { text-transform: uppercase; font-weight: bold; }
      .title { text-align: center; font-weight: bold; font-size: 14pt; margin: 18pt 0 6pt 0; }
      .subtitle { text-align: center; font-style: italic; margin-bottom: 14pt; }
      .sec-heading { margin-top: 12pt; margin-bottom: 4pt; color: #0B1F3A; }
      p { text-align: justify; margin: 6pt 0; }
      .sign { margin-top: 28pt; width: 100%; }
      .sign td { width: 50%; text-align: center; vertical-align: top; }
    </style>
  </head>
  <body>
    <table class="header">
      <tr>
        <td>
          <div class="upper">${escapeHtml(companyTitle)}</div>
          <div>Số: ..../CV-BG-${escapeHtml(bidCode)}</div>
        </td>
        <td>
          <div class="upper">CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
          <div><strong>Độc lập - Tự do - Hạnh phúc</strong></div>
          <div><em>...., ${dateLine}</em></div>
        </td>
      </tr>
    </table>

    <div class="title">${escapeHtml(letterSubject)}</div>
    <div class="subtitle">${escapeHtml(run.metadata.package_name)}</div>

    <p><strong>Kính gửi:</strong> ${escapeHtml(procuringEntity)}</p>
    ${
      run.metadata.legal_basis
        ? `<p>Căn cứ ${escapeHtml(run.metadata.legal_basis)};</p>`
        : '<p>Căn cứ Luật Đấu thầu và các văn bản hướng dẫn hiện hành;</p>'
    }
    <p>Căn cứ Hồ sơ mời thầu qua mạng (E-HSMT) của gói thầu <strong>${escapeHtml(
      run.metadata.package_name
    )}</strong>${
      run.metadata.bid_code ? ` (Mã E-TBMT: ${escapeHtml(run.metadata.bid_code)})` : ''
    }${run.metadata.closing_date ? `, đóng thầu: ${escapeHtml(run.metadata.closing_date)}` : ''};</p>
    <p>Để đảm bảo việc lập Hồ sơ dự thầu chính xác, minh bạch và khả thi khi triển khai, Nhà thầu kính đề nghị Bên mời thầu làm rõ các nội dung sau:</p>

    ${itemsHtml}

    <p>Kính mong Quý Đơn vị sớm phản hồi trên Hệ thống mạng đấu thầu quốc gia để Nhà thầu hoàn thiện hồ sơ đúng tiến độ. Trân trọng cảm ơn!</p>

    <table class="sign">
      <tr>
        <td>
          <strong>Nơi nhận:</strong><br/>
          - Như trên;<br/>
          - Lưu VT.
        </td>
        <td>
          <strong>ĐẠI DIỆN HỢP PHÁP CỦA NHÀ THẦU</strong><br/>
          <em>(Ký tên, đóng dấu / Ký số ngoài hệ thống)</em>
        </td>
      </tr>
    </table>
  </body>
  </html>`;

  const blob = new Blob(['\uFEFF', html], { type: 'application/msword;charset=utf-8' });
  triggerDownload(blob, `Cong_Van_Lam_Ro_EHSMT_${safeFileSlug(run)}.doc`);
}

export function exportChecklistCsv(run: AnalysisRun, checklist: ChecklistItem[]) {
  const headers = ['Mã', 'Hạng mục chuẩn bị nộp thầu', 'Phụ trách', 'Trạng thái', 'Ghi chú'];
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const lines = [
    headers.map(esc).join(','),
    ...checklist.map((item) =>
      [item.id, item.title, item.owner, item.done ? 'Hoàn tất' : 'Chưa hoàn tất', item.note]
        .map(esc)
        .join(',')
    ),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `Checklist_Nop_Thau_${safeFileSlug(run)}.csv`);
}
