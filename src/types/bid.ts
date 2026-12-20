export type NavView = 'radar' | 'decision' | 'audit' | 'drafting' | 'vault' | 'triage';

export type Severity = 'critical' | 'warning' | 'pass';
export type QuadrantCode = 'GO' | 'WARN_TRAP' | 'CONSORTIUM' | 'NO_GO';

export interface LlmSessionConfig {
  baseUrl: string;
  apiKey: string;
  fastModel: string;
  proModel: string;
}

export interface BackendHealth {
  status: string;
  env_configured: boolean;
  server_llm_configured?: boolean;
  server_llm_provider?: string;
  pin_required?: boolean;
  default_base_url: string;
  default_fast_model: string;
  default_pro_model: string;
}

export interface RadarFlag {
  id: string;
  short_label: string;
  detail: string;
  formula: string;
  category:
    | 'revenue'
    | 'overtrading'
    | 'similar_contract'
    | 'personnel_cert'
    | 'personnel_conflict'
    | 'timeline'
    | 'contract_terms'
    | 'boq_missing';
}

export interface RadarAttachment {
  name: string;
  url: string;
  file_type: string;
  requires_vnegp: boolean;
}

export interface RadarScoredTender {
  bid_code: string;
  notify_id: string;
  package_name: string;
  procuring_entity: string;
  investor: string;
  sector: string;
  estimated_price_vnd: number | null;
  contract_type: string;
  duration_months: number | null;
  published_date: string;
  closing_date: string;
  closing_time: string;
  location: string;
  status: string;
  official_portal_url: string;
  attachments: RadarAttachment[];
  has_boq_attachment: boolean;
  webform_summary: string;
  source_tag: string;
  suitability_score: number | null;
  recommendation: 'GO' | 'CẢNH BÁO' | 'LIÊN DANH' | 'NO-GO' | null;
  red_flags: RadarFlag[];
  yellow_flags: RadarFlag[];
  days_remaining: number | null;
  existing_run_id: string | null;
  score_breakdown: Record<string, number>;
}

export interface RadarFeedResponse {
  last_synced_at: string;
  sync_source: 'live_egp' | 'cached_sync' | 'sync_blocked_fallback';
  sync_message: string;
  total_count: number;
  filtered_count: number;
  vault_empty: boolean;
  vault_company_name: string;
  vault_engineer_count: number;
  tenders: RadarScoredTender[];
}

export interface RadarLookupResponse {
  tender: RadarScoredTender;
  sync_source: 'live_egp' | 'cached_sync' | 'sync_blocked_fallback';
  sync_message: string;
  feed: RadarFeedResponse;
}

export interface RadarDeepAuditResponse {
  status: 'existing_run' | 'deep_audit_completed' | 'preliminary_audit_created';
  attachment_status:
    | 'loaded_from_history'
    | 'downloaded_and_audited'
    | 'requires_vnegp_or_manual_upload';
  official_portal_url: string;
  notice: string;
  run: AnalysisRun;
}

export interface VaultCertificate {
  cert_name: string;
  cert_code: string;
  issue_date: string;
  expiry_date: string;
}

export interface VaultEngineer {
  id: string;
  full_name: string;
  role: string;
  cccd: string;
  salary_vnd?: number | null;
  certificate_name: string;
  cert_code: string;
  issue_date: string;
  expiry_date: string;
  certificates?: VaultCertificate[];
  experience_years: number;
  current_project?: string;
  busy_until?: string;
}

export interface DetectedSheetMapping {
  source_column: string;
  target_field: string;
  target_label: string;
}

export interface DetectedExcelSheet {
  file_name: string;
  sheet_name: string;
  sheet_type: 'personnel' | 'financials' | 'contracts' | 'company_info';
  sheet_type_label: string;
  header_row: number;
  row_count: number;
  used_llm_header_fallback?: boolean;
  column_mappings: DetectedSheetMapping[];
}

export interface VaultExcelImportPreview {
  detected_sheets: DetectedExcelSheet[];
  parsed_data: {
    company_info: Partial<Pick<CapabilityVault, 'company_name' | 'tax_code' | 'credit_limit_vnd' | 'iso_certifications'>>;
    personnel: VaultEngineer[];
    financials: VaultFinancialYear[];
    contracts: VaultSimilarContract[];
  };
  warnings: string[];
}

export interface VaultFinancialYear {
  year: number;
  revenue_vnd: number;
  net_worth_vnd: number;
  profit_after_tax_vnd: number;
  audit_firm: string;
}

export interface VaultSimilarContract {
  id: string;
  contract_code: string;
  project_name: string;
  client: string;
  value_vnd: number;
  completion_date: string;
  domain: string;
  certificate_status: string;
  status?: 'completed' | 'ongoing';
  remaining_value_vnd?: number;
}

export interface VaultKnowledgeBlock {
  id: string;
  title: string;
  category: string;
  excerpt: string;
  last_updated: string;
}

export interface CapabilityVault {
  company_name: string;
  tax_code: string;
  credit_limit_vnd: number;
  iso_certifications: string;
  is_sample_profile: boolean;
  updated_at: string;
  engineers: VaultEngineer[];
  financials: VaultFinancialYear[];
  similar_contracts: VaultSimilarContract[];
  knowledge_blocks: VaultKnowledgeBlock[];
}

export interface ParsedPage {
  page: number;
  text: string;
  char_count: number;
  has_images: boolean;
  needs_ocr: boolean;
}

export interface ParsedBoqRow {
  line_no: number;
  sheet_name: string;
  item_code: string;
  description: string;
  unit: string;
  quantity: number | null;
  unit_price_vnd: number | null;
  total_vnd: number | null;
  note: string;
}

export interface PackageMetadata {
  package_name: string;
  bid_code: string;
  procuring_entity: string;
  estimated_price_vnd: number | null;
  contract_type: string;
  duration_months: number | null;
  closing_date: string;
  legal_basis: string;
}

export interface AuditFinding {
  id: string;
  code: string;
  title: string;
  severity: Severity;
  category?:
    | 'general'
    | 'eligibility'
    | 'financial'
    | 'boq'
    | 'ocr'
    | 'anti_lockin'
    | 'overtrading'
    | 'personnel_conflict';
  engine: 'python-rule' | 'llm-fast' | 'llm-pro' | 'ocr-guardrail';
  engine_label: string;
  page_number: number | null;
  page_section: string;
  quote: string;
  highlight_terms?: string[];
  summary: string;
  business_impact: string;
  formula?: string | null;
  financial_risk_vnd?: number | null;
  lockin_type?: string | null;
  legal_basis?: string | null;
  is_hitl_blocking: boolean;
  resolved: boolean;
  resolved_by?: string | null;
  resolved_at?: string | null;
  resolution_note?: string | null;
  suggested_replacement_engineer_id?: string | null;
  suggested_replacement_label?: string | null;
  manual_ocr_value?: string | null;
  in_clarification: boolean;
  clarification_question?: string | null;
  clarification_recommendation?: string | null;
}

export interface RubricDeduction {
  id: string;
  label: string;
  citation_page: number | null;
  finding_id: string | null;
  base_deduction: number;
  current_deduction: number;
  mitigated: boolean;
  mitigation_label: string;
  mitigation_delta: number;
}

export interface ComplianceMatrixRow {
  stt: number;
  category: string;
  page_ref: string;
  requirement: string;
  contractor_response: string;
  vault_evidence: string;
  status: 'Đạt' | 'Cần làm rõ' | 'Không đạt' | 'Chờ xác nhận OCR';
}

export interface ChecklistItem {
  id: string;
  title: string;
  owner: string;
  done: boolean;
  note: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  role: string;
  action: string;
  target_item: string;
  detail: string;
}

export interface StepTelemetry {
  step_name: string;
  engine: string;
  model_name: string;
  duration_seconds: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  note: string;
}

export interface RunTelemetry {
  endpoint_url: string;
  fast_model: string;
  pro_model: string;
  total_duration_seconds: number;
  total_prompt_tokens: number;
  total_completion_tokens: number;
  total_tokens: number;
  python_rule_duration_ms: number;
  pii_masked_count: number;
  steps: StepTelemetry[];
}

export interface PythonRuleCheckSummary {
  id: string;
  title: string;
  status: 'PASS' | 'FAIL' | 'UNKNOWN';
  formula: string;
  source_note: string;
  finding_id?: string | null;
}

export interface FinanceAssumptions {
  revenue_vnd: number;
  revenue_is_estimated: boolean;
  duration_months: number;
  discount_pct: number;
  advance_payment_pct: number;
  payment_lag_days: number;
  warranty_retention_pct: number;
  borrowing_rate_pct: number;
  target_margin_pct: number;
  overhead_bhxh_pct: number;
  admin_overhead_pct: number;
  boq_direct_cost_vnd: number;
  boq_cost_is_estimated: boolean;
  hidden_gap_cost_vnd: number;
  personnel_allocation_pct: number;
  assigned_engineer_ids: string[];
  monthly_labor_fallback_vnd: number;
  competition_level: 'low' | 'medium' | 'high';
  penalty_rate_per_day_pct: number;
  penalty_cap_pct: number;
  staged_payments: boolean;
  downside_inflation_pct: number;
  severe_inflation_pct: number;
}

export interface MonthlyCashflowPoint {
  month: number;
  outflow: number;
  inflow: number;
  cum_outflow: number;
  cum_inflow: number;
  net_cash: number;
  deficit: number;
}

export interface StressScenarioResult {
  id: 'base' | 'downside' | 'severe';
  name: string;
  description: string;
  revenue_vnd: number;
  direct_and_labor_cost_vnd: number;
  financing_and_penalty_vnd: number;
  hidden_gap_hit_vnd: number;
  net_profit_vnd: number;
  net_margin_pct: number;
  peak_deficit_vnd: number;
  status: 'AN TOÀN' | 'BIÊN MỎNG' | "LỖ THẦU — WINNER'S CURSE";
}

export interface PricingCurvePoint {
  discount_pct: number;
  bid_price_vnd: number;
  net_profit_vnd: number;
  net_margin_pct: number;
  win_probability_pct: number;
  expected_profit_vnd: number;
}

export interface FinanceSimulationResult {
  assumptions: FinanceAssumptions;
  bid_price_vnd: number;
  cost_personnel_vnd: number;
  personnel_cost_source: string;
  cost_boq_vnd: number;
  cost_hidden_vnd: number;
  cost_admin_vnd: number;
  cost_base_vnd: number;
  financing_cost_vnd: number;
  financing_pct_of_revenue: number;
  net_profit_vnd: number;
  net_margin_pct: number;
  peak_cash_deficit_vnd: number;
  peak_deficit_month: number;
  breakeven_floor_vnd: number;
  max_breakeven_discount_pct: number;
  max_target_margin_discount_pct: number;
  is_below_breakeven: boolean;
  monthly_series: MonthlyCashflowPoint[];
  scenarios: StressScenarioResult[];
  pricing_curve: PricingCurvePoint[];
  duration_ms: number;
}

export interface AnalysisRun {
  run_id: string;
  created_at: string;
  ehsmt_filename: string;
  ehsmt_file_type: 'pdf' | 'docx';
  has_pdf_preview: boolean;
  boq_filename: string | null;
  metadata: PackageMetadata;
  executive_summary: string;
  eligibility_score: number;
  safety_score: number;
  base_eligibility_score: number;
  quadrant: QuadrantCode;
  estimated_hidden_risk_vnd: number;
  total_pages: number;
  ocr_warning_pages: number[];
  pages: ParsedPage[];
  boq_rows: ParsedBoqRow[];
  findings: AuditFinding[];
  rubric_deductions: RubricDeduction[];
  python_checks: PythonRuleCheckSummary[];
  compliance_rows: ComplianceMatrixRow[];
  checklist: ChecklistItem[];
  audit_logs: AuditLogEntry[];
  telemetry: RunTelemetry;
  finance_simulation?: FinanceSimulationResult | null;
  attachment_status?: string | null;
  official_portal_url?: string | null;
}

export interface RunSummary {
  run_id: string;
  created_at: string;
  ehsmt_filename: string;
  boq_filename: string | null;
  package_name: string;
  bid_code: string;
  procuring_entity: string;
  estimated_price_vnd: number | null;
  closing_date: string;
  eligibility_score: number;
  safety_score: number;
  quadrant: QuadrantCode;
  hitl_resolved: number;
  hitl_total: number;
  total_pages: number;
  total_tokens: number;
  total_duration_seconds: number;
  executive_summary: string;
}
