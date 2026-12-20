from __future__ import annotations

from typing import List, Literal, Optional
from pydantic import BaseModel, Field


class VaultCertificate(BaseModel):
    cert_name: str
    cert_code: str = ""
    issue_date: str = ""  # YYYY-MM-DD
    expiry_date: str = ""  # YYYY-MM-DD


class VaultEngineer(BaseModel):
    id: str
    full_name: str
    role: str = ""
    cccd: str = ""
    salary_vnd: Optional[float] = None  # VNĐ/tháng
    certificate_name: str = ""
    cert_code: str = ""
    issue_date: str = ""  # YYYY-MM-DD
    expiry_date: str = ""  # YYYY-MM-DD
    certificates: List[VaultCertificate] = Field(default_factory=list)
    experience_years: int = 0
    current_project: str = ""  # Dự án đang huy động
    busy_until: Optional[str] = None  # YYYY-MM-DD | None


class VaultFinancialYear(BaseModel):
    year: int
    revenue_vnd: float
    net_worth_vnd: float = 0
    profit_after_tax_vnd: float = 0
    audit_firm: str = ""


class VaultSimilarContract(BaseModel):
    id: str
    contract_code: str
    project_name: str
    client: str
    value_vnd: float
    completion_date: str = ""  # YYYY-MM-DD
    domain: str = ""
    certificate_status: str = "Đã nghiệm thu"
    status: Literal["completed", "ongoing"] = "completed"
    remaining_value_vnd: float = 0


class VaultKnowledgeBlock(BaseModel):
    id: str
    title: str
    category: str
    excerpt: str
    last_updated: str = ""


class CapabilityVault(BaseModel):
    company_name: str = ""
    tax_code: str = ""
    credit_limit_vnd: float = 0
    iso_certifications: str = ""
    is_sample_profile: bool = False
    updated_at: str = ""
    engineers: List[VaultEngineer] = Field(default_factory=list)
    financials: List[VaultFinancialYear] = Field(default_factory=list)
    similar_contracts: List[VaultSimilarContract] = Field(default_factory=list)
    knowledge_blocks: List[VaultKnowledgeBlock] = Field(default_factory=list)


class ParsedPage(BaseModel):
    page: int
    text: str
    char_count: int
    has_images: bool = False
    needs_ocr: bool = False


class ParsedBoqRow(BaseModel):
    line_no: int
    sheet_name: str = "Sheet1"
    item_code: str = ""
    description: str
    unit: str = ""
    quantity: Optional[float] = None
    unit_price_vnd: Optional[float] = None
    total_vnd: Optional[float] = None
    note: str = ""


class PackageMetadata(BaseModel):
    package_name: str
    bid_code: str = ""
    procuring_entity: str = ""
    estimated_price_vnd: Optional[float] = None
    contract_type: str = ""
    duration_months: Optional[int] = None
    closing_date: str = ""  # YYYY-MM-DD
    legal_basis: str = ""


class AuditFinding(BaseModel):
    id: str
    code: str
    title: str
    severity: Literal["critical", "warning", "pass"]
    category: Literal[
        "general",
        "eligibility",
        "financial",
        "boq",
        "ocr",
        "anti_lockin",
        "overtrading",
        "personnel_conflict",
    ] = "general"
    engine: Literal["python-rule", "llm-fast", "llm-pro", "ocr-guardrail"]
    engine_label: str
    page_number: Optional[int] = None
    page_section: str = ""
    quote: str = ""
    highlight_terms: List[str] = Field(default_factory=list)
    summary: str
    business_impact: str = ""
    formula: Optional[str] = None
    financial_risk_vnd: Optional[float] = None
    lockin_type: Optional[str] = None
    legal_basis: Optional[str] = None
    is_hitl_blocking: bool = False
    resolved: bool = False
    resolved_by: Optional[str] = None
    resolved_at: Optional[str] = None
    resolution_note: Optional[str] = None
    suggested_replacement_engineer_id: Optional[str] = None
    suggested_replacement_label: Optional[str] = None
    manual_ocr_value: Optional[str] = None
    in_clarification: bool = False
    clarification_question: Optional[str] = None
    clarification_recommendation: Optional[str] = None


class RubricDeduction(BaseModel):
    id: str
    label: str
    citation_page: Optional[int] = None
    finding_id: Optional[str] = None
    base_deduction: int
    current_deduction: int
    mitigated: bool = False
    mitigation_label: str = ""
    mitigation_delta: int = 0


class ComplianceMatrixRow(BaseModel):
    stt: int
    category: str
    page_ref: str
    requirement: str
    contractor_response: str
    vault_evidence: str
    status: Literal["Đạt", "Cần làm rõ", "Không đạt", "Chờ xác nhận OCR"]


class ChecklistItem(BaseModel):
    id: str
    title: str
    owner: str
    done: bool = False
    note: str = ""


class AuditLogEntry(BaseModel):
    id: str
    timestamp: str
    actor: str
    role: str
    action: str
    target_item: str
    detail: str


class StepTelemetry(BaseModel):
    step_name: str
    engine: str
    model_name: str = ""
    duration_seconds: float
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    note: str = ""


class RunTelemetry(BaseModel):
    endpoint_url: str
    fast_model: str
    pro_model: str
    total_duration_seconds: float
    total_prompt_tokens: int
    total_completion_tokens: int
    total_tokens: int
    python_rule_duration_ms: float
    pii_masked_count: int = 0
    steps: List[StepTelemetry] = Field(default_factory=list)


class PythonRuleCheckSummary(BaseModel):
    id: str
    title: str
    status: Literal["PASS", "FAIL", "UNKNOWN"]
    formula: str
    source_note: str
    finding_id: Optional[str] = None


# ------------------------------------------------------------------
# DETERMINISTIC FINANCE & STRESS-TEST MODELS (UPGRADES 1, 2, 3)
# ------------------------------------------------------------------
class FinanceAssumptions(BaseModel):
    revenue_vnd: float = 10_000_000_000
    revenue_is_estimated: bool = False
    duration_months: int = 12
    discount_pct: float = 0.0
    advance_payment_pct: float = 0.0
    payment_lag_days: int = 30
    warranty_retention_pct: float = 5.0
    borrowing_rate_pct: float = 10.0
    target_margin_pct: float = 8.0
    overhead_bhxh_pct: float = 21.5
    admin_overhead_pct: float = 4.0
    boq_direct_cost_vnd: float = 0.0
    boq_cost_is_estimated: bool = True
    hidden_gap_cost_vnd: float = 0.0
    personnel_allocation_pct: float = 65.0
    assigned_engineer_ids: List[str] = Field(default_factory=list)
    monthly_labor_fallback_vnd: float = 120_000_000
    competition_level: Literal["low", "medium", "high"] = "medium"
    penalty_rate_per_day_pct: float = 0.1
    penalty_cap_pct: float = 8.0
    staged_payments: bool = True
    downside_inflation_pct: float = 4.0
    severe_inflation_pct: float = 6.0


class MonthlyCashflowPoint(BaseModel):
    month: int
    outflow: float
    inflow: float
    cum_outflow: float
    cum_inflow: float
    net_cash: float
    deficit: float


class StressScenarioResult(BaseModel):
    id: Literal["base", "downside", "severe"]
    name: str
    description: str
    revenue_vnd: float
    direct_and_labor_cost_vnd: float
    financing_and_penalty_vnd: float
    hidden_gap_hit_vnd: float
    net_profit_vnd: float
    net_margin_pct: float
    peak_deficit_vnd: float
    status: Literal["AN TOÀN", "BIÊN MỎNG", "LỖ THẦU — WINNER'S CURSE"]


class PricingCurvePoint(BaseModel):
    discount_pct: float
    bid_price_vnd: float
    net_profit_vnd: float
    net_margin_pct: float
    win_probability_pct: float
    expected_profit_vnd: float


class FinanceSimulationResult(BaseModel):
    assumptions: FinanceAssumptions
    bid_price_vnd: float
    cost_personnel_vnd: float
    personnel_cost_source: str
    cost_boq_vnd: float
    cost_hidden_vnd: float
    cost_admin_vnd: float
    cost_base_vnd: float
    financing_cost_vnd: float
    financing_pct_of_revenue: float
    net_profit_vnd: float
    net_margin_pct: float
    peak_cash_deficit_vnd: float
    peak_deficit_month: int
    breakeven_floor_vnd: float
    max_breakeven_discount_pct: float
    max_target_margin_discount_pct: float
    is_below_breakeven: bool
    monthly_series: List[MonthlyCashflowPoint] = Field(default_factory=list)
    scenarios: List[StressScenarioResult] = Field(default_factory=list)
    pricing_curve: List[PricingCurvePoint] = Field(default_factory=list)
    duration_ms: float = 0.0


class AnalysisRun(BaseModel):
    run_id: str
    created_at: str
    ehsmt_filename: str
    ehsmt_file_type: Literal["pdf", "docx"]
    has_pdf_preview: bool = False
    boq_filename: Optional[str] = None
    metadata: PackageMetadata
    executive_summary: str
    eligibility_score: int
    safety_score: int
    base_eligibility_score: int
    quadrant: Literal["GO", "WARN_TRAP", "CONSORTIUM", "NO_GO"]
    estimated_hidden_risk_vnd: float = 0
    total_pages: int
    ocr_warning_pages: List[int] = Field(default_factory=list)
    pages: List[ParsedPage] = Field(default_factory=list)
    boq_rows: List[ParsedBoqRow] = Field(default_factory=list)
    findings: List[AuditFinding] = Field(default_factory=list)
    rubric_deductions: List[RubricDeduction] = Field(default_factory=list)
    python_checks: List[PythonRuleCheckSummary] = Field(default_factory=list)
    compliance_rows: List[ComplianceMatrixRow] = Field(default_factory=list)
    checklist: List[ChecklistItem] = Field(default_factory=list)
    audit_logs: List[AuditLogEntry] = Field(default_factory=list)
    telemetry: RunTelemetry
    finance_simulation: Optional[FinanceSimulationResult] = None
    attachment_status: Optional[str] = None
    official_portal_url: Optional[str] = None


class RunSummary(BaseModel):
    run_id: str
    created_at: str
    ehsmt_filename: str
    boq_filename: Optional[str] = None
    package_name: str
    bid_code: str = ""
    procuring_entity: str = ""
    estimated_price_vnd: Optional[float] = None
    closing_date: str = ""
    eligibility_score: int
    safety_score: int
    quadrant: Literal["GO", "WARN_TRAP", "CONSORTIUM", "NO_GO"]
    hitl_resolved: int
    hitl_total: int
    total_pages: int
    total_tokens: int
    total_duration_seconds: float
    executive_summary: str


class RunPatchRequest(BaseModel):
    findings: Optional[List[AuditFinding]] = None
    rubric_deductions: Optional[List[RubricDeduction]] = None
    compliance_rows: Optional[List[ComplianceMatrixRow]] = None
    checklist: Optional[List[ChecklistItem]] = None
    audit_logs: Optional[List[AuditLogEntry]] = None
    eligibility_score: Optional[int] = None
    safety_score: Optional[int] = None
    quadrant: Optional[Literal["GO", "WARN_TRAP", "CONSORTIUM", "NO_GO"]] = None
    estimated_hidden_risk_vnd: Optional[float] = None
    python_checks: Optional[List[PythonRuleCheckSummary]] = None
    finance_simulation: Optional[FinanceSimulationResult] = None


# ------------------------------------------------------------------
# NATIONAL PROCUREMENT RADAR MODELS (muasamcong.mof.gov.vn)
# ------------------------------------------------------------------
class RadarFlag(BaseModel):
    id: str
    short_label: str
    detail: str
    formula: str
    category: Literal[
        "revenue",
        "overtrading",
        "similar_contract",
        "personnel_cert",
        "personnel_conflict",
        "timeline",
        "contract_terms",
        "boq_missing",
    ]


class RadarAttachment(BaseModel):
    name: str
    url: str = ""
    file_type: str = ""
    requires_vnegp: bool = False


class RadarTender(BaseModel):
    bid_code: str
    notify_id: str = ""
    package_name: str
    procuring_entity: str = ""
    investor: str = ""
    sector: str = "Hàng hóa"  # Hàng hóa | Phi tư vấn | Tư vấn | Xây lắp
    estimated_price_vnd: Optional[float] = None
    contract_type: str = ""
    duration_months: Optional[int] = None
    published_date: str = ""  # YYYY-MM-DD
    closing_date: str = ""  # YYYY-MM-DD
    closing_time: str = ""  # HH:MM
    location: str = ""
    status: str = "Đang mời thầu"
    official_portal_url: str = ""
    attachments: List[RadarAttachment] = Field(default_factory=list)
    has_boq_attachment: bool = False
    webform_summary: str = ""
    source_tag: str = "muasamcong.mof.gov.vn"


class RadarScoredTender(RadarTender):
    suitability_score: Optional[int] = None
    recommendation: Optional[Literal["GO", "CẢNH BÁO", "LIÊN DANH", "NO-GO"]] = None
    red_flags: List[RadarFlag] = Field(default_factory=list)
    yellow_flags: List[RadarFlag] = Field(default_factory=list)
    days_remaining: Optional[int] = None
    existing_run_id: Optional[str] = None
    score_breakdown: dict = Field(default_factory=dict)


class RadarFeedResponse(BaseModel):
    last_synced_at: str
    sync_source: Literal["live_egp", "cached_sync", "sync_blocked_fallback"]
    sync_message: str
    total_count: int
    filtered_count: int
    vault_empty: bool
    vault_company_name: str = ""
    vault_engineer_count: int = 0
    tenders: List[RadarScoredTender] = Field(default_factory=list)


class RadarLookupRequest(BaseModel):
    query: str  # E-TBMT code like IB2600640395 or muasamcong.mof.gov.vn URL


class RadarDeepAuditResponse(BaseModel):
    status: Literal["existing_run", "deep_audit_completed", "preliminary_audit_created"]
    attachment_status: Literal[
        "loaded_from_history",
        "downloaded_and_audited",
        "requires_vnegp_or_manual_upload",
    ]
    official_portal_url: str
    notice: str = ""
    run: AnalysisRun
