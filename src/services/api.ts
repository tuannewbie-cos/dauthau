import { API_BASE_URL } from '../config/api';
import {
  AnalysisRun,
  AutoOptimizeResult,
  BackendHealth,
  CapabilityVault,
  FinanceAssumptions,
  LlmSessionConfig,
  PersonnelAssignmentPayload,
  RadarDeepAuditResponse,
  RadarFeedResponse,
  RadarLookupResponse,
  RadarTenderReport,
  RunSummary,
  VaultExcelImportPreview,
} from '../types/bid';

export { API_BASE_URL };

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = await res.json();
      if (typeof errBody?.detail === 'string') {
        detail = errBody.detail;
      } else if (errBody?.detail) {
        detail = JSON.stringify(errBody.detail);
      }
    } catch {
      const txt = await res.text().catch(() => '');
      if (txt) detail = txt;
    }
    throw new ApiError(detail, res.status);
  }
  return res.json() as Promise<T>;
}

function buildLlmHeaders(llmConfig?: LlmSessionConfig, accessPin?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (llmConfig) {
    if (llmConfig.baseUrl.trim()) headers['X-LLM-Base-Url'] = llmConfig.baseUrl.trim();
    if (llmConfig.apiKey.trim()) headers['X-LLM-Api-Key'] = llmConfig.apiKey.trim();
    if (llmConfig.fastModel.trim()) headers['X-LLM-Fast-Model'] = llmConfig.fastModel.trim();
    if (llmConfig.proModel.trim()) headers['X-LLM-Pro-Model'] = llmConfig.proModel.trim();
  }
  if (accessPin && accessPin.trim()) {
    headers['X-Access-Pin'] = accessPin.trim();
  }
  return headers;
}

export async function fetchHealth(): Promise<BackendHealth> {
  const res = await fetch(`${API_BASE_URL}/api/health`);
  return handleResponse<BackendHealth>(res);
}

export async function verifyAccessPinApi(pin: string): Promise<{ ok: boolean; pin_required: boolean }> {
  const res = await fetch(`${API_BASE_URL}/api/verify-pin`, {
    method: 'POST',
    headers: pin.trim() ? { 'X-Access-Pin': pin.trim() } : {},
  });
  return handleResponse<{ ok: boolean; pin_required: boolean }>(res);
}

export interface TestLlmResult {
  ok: boolean;
  model: string;
  base_url: string;
  latency_ms: number;
  reply: string;
}

export async function testLlmConnection(
  llmConfig: LlmSessionConfig,
  accessPin?: string
): Promise<TestLlmResult> {
  const res = await fetch(`${API_BASE_URL}/api/test-llm`, {
    method: 'POST',
    headers: buildLlmHeaders(llmConfig, accessPin),
  });
  return handleResponse<TestLlmResult>(res);
}

// ------------------------------------------------------------------
// NATIONAL PROCUREMENT RADAR API
// ------------------------------------------------------------------
export interface RadarQueryParams {
  page?: number;
  pageSize?: number;
  q?: string;
  sector?: string;
  verdict?: string;
  flagFilter?: 'all' | 'red_flags' | 'yellow_flags' | 'no_red_flags';
  sortBy?: 'score_desc' | 'closing_asc' | 'price_desc' | 'newest';
  matchCompanySector?: boolean;
  minPriceTy?: number | null;
  maxPriceTy?: number | null;
  status?: string;
}

export async function fetchRadarTenders(params?: RadarQueryParams): Promise<RadarFeedResponse> {
  const usp = new URLSearchParams();
  if (params?.page && params.page > 0) usp.set('page', String(params.page));
  if (params?.pageSize && params.pageSize > 0) usp.set('page_size', String(params.pageSize));
  if (params?.q?.trim()) usp.set('q', params.q.trim());
  if (params?.sector?.trim() && params.sector !== 'all') usp.set('sector', params.sector.trim());
  if (params?.verdict?.trim() && params.verdict !== 'all') usp.set('verdict', params.verdict.trim());
  if (params?.flagFilter && params.flagFilter !== 'all') usp.set('flag_filter', params.flagFilter);
  if (params?.sortBy) usp.set('sort_by', params.sortBy);
  if (params?.matchCompanySector) usp.set('match_company_sector', 'true');
  if (params?.minPriceTy !== undefined && params?.minPriceTy !== null && params.minPriceTy > 0) {
    usp.set('min_price_ty', String(params.minPriceTy));
  }
  if (params?.maxPriceTy !== undefined && params?.maxPriceTy !== null && params.maxPriceTy > 0) {
    usp.set('max_price_ty', String(params.maxPriceTy));
  }
  if (params?.status?.trim()) usp.set('status', params.status.trim());
  const qs = usp.toString();
  const res = await fetch(`${API_BASE_URL}/api/radar/tenders${qs ? `?${qs}` : ''}`);
  return handleResponse<RadarFeedResponse>(res);
}

export async function syncRadarNowApi(params?: {
  keyword?: string;
  sector?: string;
  maxPages?: number;
  pageSize?: number;
}): Promise<RadarFeedResponse> {
  const usp = new URLSearchParams();
  if (params?.keyword?.trim()) usp.set('keyword', params.keyword.trim());
  if (params?.sector?.trim() && params.sector !== 'all') usp.set('sector', params.sector.trim());
  if (params?.maxPages) usp.set('max_pages', String(params.maxPages));
  if (params?.pageSize) usp.set('page_size', String(params.pageSize));
  const qs = usp.toString();
  const res = await fetch(`${API_BASE_URL}/api/radar/sync${qs ? `?${qs}` : ''}`, {
    method: 'POST',
  });
  return handleResponse<RadarFeedResponse>(res);
}

export async function fetchRadarTenderReportApi(bidCode: string): Promise<RadarTenderReport> {
  const res = await fetch(
    `${API_BASE_URL}/api/radar/tenders/${encodeURIComponent(bidCode)}/report`
  );
  return handleResponse<RadarTenderReport>(res);
}

export async function simulateRadarTenderReportApi(
  bidCode: string,
  assumptions: FinanceAssumptions
): Promise<RadarTenderReport> {
  const res = await fetch(
    `${API_BASE_URL}/api/radar/tenders/${encodeURIComponent(bidCode)}/simulate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(assumptions),
    }
  );
  return handleResponse<RadarTenderReport>(res);
}

export async function autoOptimizeRadarTenderApi(
  bidCode: string,
  assumptions?: FinanceAssumptions
): Promise<AutoOptimizeResult> {
  const res = await fetch(
    `${API_BASE_URL}/api/radar/tenders/${encodeURIComponent(bidCode)}/auto-optimize`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: assumptions ? JSON.stringify(assumptions) : undefined,
    }
  );
  return handleResponse<AutoOptimizeResult>(res);
}

export async function patchPersonnelAssignmentApi(
  personId: string,
  payload: PersonnelAssignmentPayload
): Promise<CapabilityVault> {
  const res = await fetch(
    `${API_BASE_URL}/api/vault/personnel/${encodeURIComponent(personId)}/assignment`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse<CapabilityVault>(res);
}

export async function lookupRadarTenderApi(query: string): Promise<RadarLookupResponse> {
  const res = await fetch(`${API_BASE_URL}/api/radar/lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  return handleResponse<RadarLookupResponse>(res);
}

export async function importRadarFileApi(file: File): Promise<RadarFeedResponse> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch(`${API_BASE_URL}/api/radar/import-file`, {
    method: 'POST',
    body: form,
  });
  return handleResponse<RadarFeedResponse>(res);
}

export async function openRadarDeepAuditApi(
  bidCode: string,
  llmConfig: LlmSessionConfig,
  accessPin?: string
): Promise<RadarDeepAuditResponse> {
  const res = await fetch(
    `${API_BASE_URL}/api/radar/tenders/${encodeURIComponent(bidCode)}/open-deep-audit`,
    {
      method: 'POST',
      headers: buildLlmHeaders(llmConfig, accessPin),
    }
  );
  return handleResponse<RadarDeepAuditResponse>(res);
}

// ------------------------------------------------------------------
// VAULT & RUNS API
// ------------------------------------------------------------------
export async function fetchVault(): Promise<CapabilityVault> {
  const res = await fetch(`${API_BASE_URL}/api/vault`);
  return handleResponse<CapabilityVault>(res);
}

export async function updateVault(vault: CapabilityVault): Promise<CapabilityVault> {
  const res = await fetch(`${API_BASE_URL}/api/vault`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(vault),
  });
  return handleResponse<CapabilityVault>(res);
}

export async function seedEditableTestVault(): Promise<CapabilityVault> {
  const res = await fetch(`${API_BASE_URL}/api/vault/seed-test`, {
    method: 'POST',
  });
  return handleResponse<CapabilityVault>(res);
}

export async function clearVaultApi(): Promise<CapabilityVault> {
  const res = await fetch(`${API_BASE_URL}/api/vault`, {
    method: 'DELETE',
  });
  return handleResponse<CapabilityVault>(res);
}

export function getVaultExcelTemplateUrl(): string {
  return `${API_BASE_URL}/api/vault/excel-template`;
}

export async function importVaultExcelApi(
  files: File[],
  llmConfig: LlmSessionConfig
): Promise<VaultExcelImportPreview> {
  const form = new FormData();
  for (const f of files) {
    form.append('files', f);
  }

  const res = await fetch(`${API_BASE_URL}/api/vault/import-excel`, {
    method: 'POST',
    headers: buildLlmHeaders(llmConfig),
    body: form,
  });
  return handleResponse<VaultExcelImportPreview>(res);
}

export async function fetchRunSummaries(): Promise<RunSummary[]> {
  const res = await fetch(`${API_BASE_URL}/api/runs`);
  return handleResponse<RunSummary[]>(res);
}

export async function fetchRunById(runId: string): Promise<AnalysisRun> {
  const res = await fetch(`${API_BASE_URL}/api/runs/${encodeURIComponent(runId)}`);
  return handleResponse<AnalysisRun>(res);
}

export async function patchRunApi(
  runId: string,
  payload: Partial<
    Pick<
      AnalysisRun,
      | 'findings'
      | 'rubric_deductions'
      | 'compliance_rows'
      | 'checklist'
      | 'audit_logs'
      | 'eligibility_score'
      | 'safety_score'
      | 'quadrant'
      | 'estimated_hidden_risk_vnd'
      | 'python_checks'
    >
  >
): Promise<AnalysisRun> {
  const res = await fetch(`${API_BASE_URL}/api/runs/${encodeURIComponent(runId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleResponse<AnalysisRun>(res);
}

export async function deleteRunApi(runId: string): Promise<void> {
  const res = await fetch(`${API_BASE_URL}/api/runs/${encodeURIComponent(runId)}`, {
    method: 'DELETE',
  });
  await handleResponse<{ deleted: boolean }>(res);
}

export async function simulateRunFinanceApi(
  runId: string,
  assumptions: FinanceAssumptions
): Promise<AnalysisRun> {
  const res = await fetch(
    `${API_BASE_URL}/api/runs/${encodeURIComponent(runId)}/simulate-finance`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(assumptions),
    }
  );
  return handleResponse<AnalysisRun>(res);
}

export function getRunPdfUrl(runId: string, page?: number): string {
  const base = `${API_BASE_URL}/api/runs/${encodeURIComponent(runId)}/pdf`;
  return page && page > 0 ? `${base}#page=${page}` : base;
}

export async function analyzeRealDocuments(params: {
  ehsmtFile: File;
  boqFile?: File | null;
  bidClosingDate?: string;
  packageName?: string;
  bidCode?: string;
  llmConfig: LlmSessionConfig;
  accessPin?: string;
}): Promise<AnalysisRun> {
  const form = new FormData();
  form.append('ehsmt_file', params.ehsmtFile);
  if (params.boqFile) {
    form.append('boq_file', params.boqFile);
  }
  if (params.bidClosingDate?.trim()) {
    form.append('bid_closing_date', params.bidClosingDate.trim());
  }
  if (params.packageName?.trim()) {
    form.append('package_name', params.packageName.trim());
  }
  if (params.bidCode?.trim()) {
    form.append('bid_code', params.bidCode.trim());
  }

  const res = await fetch(`${API_BASE_URL}/api/analyze`, {
    method: 'POST',
    headers: buildLlmHeaders(params.llmConfig, params.accessPin),
    body: form,
  });
  return handleResponse<AnalysisRun>(res);
}
