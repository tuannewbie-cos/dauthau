import { AuditFinding } from '../types/bid';

export type FindingOrigin = 'ehsmt' | 'vault' | 'boq';

export interface FindingSourceInfo {
  origin: FindingOrigin;
  /** Short unmistakable pill label on each finding card */
  pillLabel: string;
  /** Full Vietnamese source header for the left comparison panel */
  fullOriginTitle: string;
  /** Clear explanation distinguishing Company Vault vs Procuring Entity E-HSMT vs BOQ */
  originExplanation: string;
}

export function classifyFindingSource(finding: AuditFinding): FindingSourceInfo {
  const titleLower = (finding.title || '').toLowerCase();
  const summaryLower = (finding.summary || '').toLowerCase();
  const sectionLower = (finding.page_section || '').toLowerCase();
  const combined = `${titleLower} ${summaryLower} ${sectionLower}`;

  // 0. Explicit enterprise categories (Anti-Lock-in, Overtrading, Cross-Bid Personnel Conflict)
  if (finding.category === 'anti_lockin') {
    return {
      origin: 'ehsmt',
      pillLabel: finding.page_number
        ? `Cờ Cài cắm • E-HSMT Tr.${finding.page_number}`
        : 'Cờ Cài cắm • E-HSMT Chủ đầu tư',
      fullOriginTitle: finding.page_number
        ? `CẢNH BÁO HẠN CHẾ CẠNH TRANH (CÀI CẮM): E-HSMT TRANG ${finding.page_number}`
        : 'CẢNH BÁO HẠN CHẾ CẠNH TRANH (CÀI CẮM) TRONG E-HSMT',
      originExplanation:
        finding.legal_basis
          ? `Điều khoản có dấu hiệu hạn chế cạnh tranh theo ${finding.legal_basis}. Nên đưa vào Công văn Kiến nghị / Làm rõ E-HSMT.`
          : 'Điều khoản có dấu hiệu hạn chế cạnh tranh / cài cắm theo Luật Đấu thầu 60/2026/QH16. Nên đưa vào Công văn Kiến nghị / Làm rõ E-HSMT.',
    };
  }

  if (finding.category === 'overtrading' || finding.id.startsWith('rule-overtrading')) {
    return {
      origin: 'vault',
      pillLabel: 'Năng lực Tài chính Ròng (Chống Overtrading)',
      fullOriginTitle: 'ĐỐI CHIẾU: NĂNG LỰC TÀI CHÍNH RÒNG CÔNG TY ↔ ĐỈNH ÂM DÒNG TIỀN GÓI THẦU',
      originExplanation:
        'Cảnh báo Overtrading phát sinh khi đối chiếu Hạn mức tín dụng trừ nghĩa vụ hợp đồng đang thực hiện (Hồ sơ Năng lực) với Đỉnh âm dòng tiền S-Curve của gói thầu.',
    };
  }

  if (finding.category === 'personnel_conflict' || finding.id.startsWith('rule-personnel-conflict')) {
    return {
      origin: 'vault',
      pillLabel: 'Hồ sơ Năng lực • Trùng lịch nhân sự',
      fullOriginTitle: 'VỊ TRÍ LỖI: TRÙNG LẶP HUY ĐỘNG NHÂN SỰ CHỦ CHỐT TRONG HỒ SƠ CÔNG TY',
      originExplanation:
        'Nhân sự đề xuất đang bận tại dự án khác trùng thời gian với gói thầu này (vi phạm quy định huy động nhân sự chủ chốt theo Luật Đấu thầu). Cần đổi sang nhân sự sẵn sàng.',
    };
  }

  // 1. BOQ missing / scope gap
  if (
    finding.code.startsWith('BOQ') ||
    titleLower.includes('boq') ||
    titleLower.includes('bảng khối lượng') ||
    (finding.page_number === null && combined.includes('boq'))
  ) {
    return {
      origin: 'boq',
      pillLabel: finding.page_number
        ? `Bảng BOQ ↔ E-HSMT Tr.${finding.page_number}`
        : 'Bảng khối lượng BOQ',
      fullOriginTitle: finding.page_number
        ? `LỖI ĐỐI CHIẾU: BOQ ↔ E-HSMT CHỦ ĐẦU TƯ (TR.${finding.page_number})`
        : 'VỊ TRÍ LỖI: BẢNG KHỐI LƯỢNG BOQ',
      originExplanation:
        finding.page_number !== null
          ? `Yêu cầu kỹ thuật nằm tại Trang ${finding.page_number} của E-HSMT Chủ đầu tư nhưng bị thiếu hoặc lệch trong bảng khối lượng BOQ.`
          : 'Phát hiện thiếu tệp bảng khối lượng dự toán BOQ (.xlsx) để đối chiếu phạm vi chi phí với E-HSMT của Chủ đầu tư.',
    };
  }

  // 2. Company Capability Vault (personnel certs, 3-year financials, similar contracts)
  const isVaultRule =
    finding.id.startsWith('rule-cert') ||
    finding.id.startsWith('rule-revenue') ||
    finding.id.startsWith('rule-contracts') ||
    combined.includes('kho năng lực') ||
    combined.includes('hồ sơ năng lực') ||
    combined.includes('chứng chỉ') ||
    combined.includes('doanh thu bình quân') ||
    combined.includes('hợp đồng tương tự');

  if (isVaultRule && finding.page_number === null) {
    return {
      origin: 'vault',
      pillLabel: 'Hồ sơ Năng lực Công ty',
      fullOriginTitle: 'VỊ TRÍ LỖI: HỒ SƠ NĂNG LỰC CÔNG TY',
      originExplanation:
        'Cảnh báo này phát sinh khi đối chiếu dữ liệu trong Hồ sơ Năng lực Công ty (nhân sự, chứng chỉ, BCTC, hợp đồng tương tự) với điều kiện gói thầu — không phải lỗi văn bản trong E-HSMT của Chủ đầu tư.',
    };
  }

  if (isVaultRule && finding.page_number !== null) {
    return {
      origin: 'ehsmt',
      pillLabel: `Hồ sơ Năng lực ↔ E-HSMT Tr.${finding.page_number}`,
      fullOriginTitle: `ĐỐI CHIẾU: HỒ SƠ NĂNG LỰC CÔNG TY ↔ E-HSMT CHỦ ĐẦU TƯ (TRANG ${finding.page_number})`,
      originExplanation: `Điều kiện bắt buộc của Chủ đầu tư nằm tại Trang ${finding.page_number} E-HSMT, đối chiếu trực tiếp với Hồ sơ Năng lực Công ty.`,
    };
  }

  // 3. Owner's E-HSMT document (clause trap or OCR scan page)
  if (finding.engine === 'ocr-guardrail') {
    return {
      origin: 'ehsmt',
      pillLabel: finding.page_number
        ? `E-HSMT Chủ đầu tư (Scan Tr.${finding.page_number})`
        : 'E-HSMT Chủ đầu tư (Trang scan)',
      fullOriginTitle: `VỊ TRÍ LỖI: NỘI DUNG E-HSMT CỦA CHỦ ĐẦU TƯ (TRANG SCAN ${finding.page_number ?? ''})`,
      originExplanation:
        'Trang ảnh scan nằm trực tiếp trong Hồ sơ Mời thầu của Chủ đầu tư, cần kiểm tra bằng mắt thường trên bản PDF gốc.',
    };
  }

  return {
    origin: 'ehsmt',
    pillLabel: finding.page_number
      ? `E-HSMT Chủ đầu tư • Tr.${finding.page_number}`
      : 'Nội dung E-HSMT Chủ đầu tư',
    fullOriginTitle: finding.page_number
      ? `VỊ TRÍ LỖI: NỘI DUNG E-HSMT CỦA CHỦ ĐẦU TƯ (TRANG ${finding.page_number})`
      : 'VỊ TRÍ LỖI: NỘI DUNG E-HSMT CỦA CHỦ ĐẦU TƯ',
    originExplanation: finding.page_number
      ? `Điều khoản rủi ro nằm trực tiếp trong Hồ sơ Mời thầu của Chủ đầu tư tại Trang ${finding.page_number}.`
      : 'Phát hiện rút ra từ quá trình rà soát toàn văn Hồ sơ Mời thầu của Chủ đầu tư.',
  };
}
