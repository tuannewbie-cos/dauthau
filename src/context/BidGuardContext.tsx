import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  AnalysisRun,
  AuditFinding,
  AuditLogEntry,
  BackendHealth,
  CapabilityVault,
  FinanceAssumptions,
  LlmSessionConfig,
  NavView,
  PersonnelAssignmentPayload,
  QuadrantCode,
  RadarDeepAuditResponse,
  RadarFeedResponse,
  RadarLookupResponse,
  RunSummary,
} from '../types/bid';
import {
  API_BASE_URL,
  ApiError,
  RadarQueryParams,
  analyzeRealDocuments,
  clearVaultApi,
  deleteRunApi,
  fetchHealth,
  fetchRadarTenders,
  fetchRunById,
  fetchRunSummaries,
  fetchVault,
  lookupRadarTenderApi,
  openRadarDeepAuditApi,
  patchPersonnelAssignmentApi,
  patchRunApi,
  seedEditableTestVault,
  simulateRunFinanceApi,
  syncRadarNowApi,
  updateVault,
  verifyAccessPinApi,
} from '../services/api';

const SESSION_LLM_KEY = 'bidguard_llm_session_v2';
const SESSION_PIN_KEY = 'bidguard_access_pin_v1';

function loadSessionPin(): string {
  try {
    return sessionStorage.getItem(SESSION_PIN_KEY) || '';
  } catch {
    return '';
  }
}

const EMPTY_VAULT: CapabilityVault = {
  company_name: '',
  tax_code: '',
  credit_limit_vnd: 0,
  iso_certifications: '',
  is_sample_profile: false,
  updated_at: '',
  engineers: [],
  financials: [],
  similar_contracts: [],
  knowledge_blocks: [],
};

function loadSessionLlmConfig(): LlmSessionConfig {
  try {
    const raw = sessionStorage.getItem(SESSION_LLM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        baseUrl: String(parsed.baseUrl || ''),
        apiKey: String(parsed.apiKey || ''),
        fastModel: String(parsed.fastModel || ''),
        proModel: String(parsed.proModel || ''),
      };
    }
  } catch {
    // ignore
  }
  return { baseUrl: '', apiKey: '', fastModel: '', proModel: '' };
}

function nowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function computeQuadrant(eligibility: number, safety: number): QuadrantCode {
  if (eligibility >= 50 && safety >= 50) return 'GO';
  if (eligibility >= 50 && safety < 50) return 'WARN_TRAP';
  if (eligibility < 50 && safety >= 50) return 'CONSORTIUM';
  return 'NO_GO';
}

interface BidGuardContextValue {
  activeView: NavView;
  setActiveView: (v: NavView) => void;

  // Backend connectivity & LLM configuration
  backendHealth: BackendHealth | null;
  backendError: string | null;
  llmConfig: LlmSessionConfig;
  setLlmConfig: (cfg: LlmSessionConfig) => void;
  isLlmReady: boolean;
  effectiveEndpointUrl: string;
  effectiveFastModel: string;
  effectiveProModel: string;

  // Access PIN security (production Railway/Vercel)
  accessPin: string;
  isPinRequired: boolean;
  isPinModalOpen: boolean;
  setPinModalOpen: (open: boolean) => void;
  verifyAndSavePin: (pin: string) => Promise<void>;

  // National Procurement Radar (paginated + live filterable)
  radarFeed: RadarFeedResponse | null;
  radarQuery: RadarQueryParams;
  isRadarLoading: boolean;
  isRadarSyncing: boolean;
  refreshRadar: (overrideParams?: RadarQueryParams) => Promise<RadarFeedResponse | null>;
  syncRadarNow: (params?: {
    keyword?: string;
    sector?: string;
    maxPages?: number;
    pageSize?: number;
  }) => Promise<RadarFeedResponse>;
  lookupRadarTender: (query: string) => Promise<RadarLookupResponse>;
  openRadarDeepAudit: (bidCode: string) => Promise<RadarDeepAuditResponse>;

  // Vault & Personnel Assignment
  vault: CapabilityVault;
  busyPersonnelCount: number;
  isVaultLoading: boolean;
  saveVaultChanges: (next: CapabilityVault) => Promise<void>;
  updatePersonnelAssignment: (
    personId: string,
    payload: PersonnelAssignmentPayload
  ) => Promise<CapabilityVault>;
  loadEditableTestVault: () => Promise<void>;
  resetVaultEmpty: () => Promise<void>;

  // Real runs
  runSummaries: RunSummary[];
  activeRun: AnalysisRun | null;
  isLoadingRun: boolean;
  selectRun: (runId: string) => Promise<void>;
  removeRun: (runId: string) => Promise<void>;
  runRealAnalysis: (params: {
    ehsmtFile: File;
    boqFile?: File | null;
    bidClosingDate?: string;
    packageName?: string;
    bidCode?: string;
  }) => Promise<AnalysisRun>;

  // Split audit navigation
  selectedFindingId: string | null;
  activeDocTab: 'extracted' | 'pdf' | 'boq';
  activeDocPage: number;
  highlightedQuote: string | null;
  setActiveDocTab: (t: 'extracted' | 'pdf' | 'boq') => void;
  setActiveDocPage: (p: number) => void;
  jumpToFinding: (findingId: string, docTab?: 'extracted' | 'pdf' | 'boq') => void;

  // Real HITL mutations persisted to backend JSON
  resolveFinding: (findingId: string, options: { note: string; manualOcrValue?: string; swapEngineer?: boolean }) => Promise<void>;
  toggleFindingClarification: (findingId: string) => Promise<void>;
  toggleRubricMitigation: (rubricId: string) => Promise<void>;
  toggleChecklistItem: (checklistId: string) => Promise<void>;
  simulateActiveRunFinance: (assumptions: FinanceAssumptions) => Promise<void>;

  // Computed HITL state for activeRun
  hitlResolvedCount: number;
  hitlTotalBlocking: number;
  isExportUnlocked: boolean;

  // Modals / Drawers
  isAnalyzeModalOpen: boolean;
  setAnalyzeModalOpen: (open: boolean) => void;
  isLlmModalOpen: boolean;
  setLlmModalOpen: (open: boolean) => void;
  isTelemetryDrawerOpen: boolean;
  setTelemetryDrawerOpen: (open: boolean) => void;
}

const BidGuardContext = createContext<BidGuardContextValue | null>(null);

export const BidGuardProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeView, setActiveView] = useState<NavView>('radar');

  const [backendHealth, setBackendHealth] = useState<BackendHealth | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [llmConfig, setLlmConfigState] = useState<LlmSessionConfig>(loadSessionLlmConfig);

  const [accessPin, setAccessPinState] = useState<string>(loadSessionPin);
  const [isPinModalOpen, setPinModalOpen] = useState<boolean>(false);

  const [radarFeed, setRadarFeed] = useState<RadarFeedResponse | null>(null);
  const [radarQuery, setRadarQuery] = useState<RadarQueryParams>({
    page: 1,
    pageSize: 15,
    sortBy: 'score_desc',
    sector: 'all',
    verdict: 'all',
    flagFilter: 'all',
    q: '',
  });
  const [isRadarLoading, setIsRadarLoading] = useState<boolean>(true);
  const [isRadarSyncing, setIsRadarSyncing] = useState<boolean>(false);

  const [vault, setVault] = useState<CapabilityVault>(EMPTY_VAULT);
  const [isVaultLoading, setIsVaultLoading] = useState<boolean>(true);

  const [runSummaries, setRunSummaries] = useState<RunSummary[]>([]);
  const [activeRun, setActiveRun] = useState<AnalysisRun | null>(null);
  const [isLoadingRun, setIsLoadingRun] = useState<boolean>(true);

  // Split audit state
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [activeDocTab, setActiveDocTab] = useState<'extracted' | 'pdf' | 'boq'>('extracted');
  const [activeDocPage, setActiveDocPage] = useState<number>(1);
  const [highlightedQuote, setHighlightedQuote] = useState<string | null>(null);

  // Modals / Drawers
  const [isAnalyzeModalOpen, setAnalyzeModalOpen] = useState(false);
  const [isLlmModalOpen, setLlmModalOpen] = useState(false);
  const [isTelemetryDrawerOpen, setTelemetryDrawerOpen] = useState(false);

  const setLlmConfig = useCallback((cfg: LlmSessionConfig) => {
    setLlmConfigState(cfg);
    try {
      sessionStorage.setItem(SESSION_LLM_KEY, JSON.stringify(cfg));
    } catch {
      // ignore
    }
  }, []);

  const verifyAndSavePin = useCallback(async (pin: string) => {
    await verifyAccessPinApi(pin);
    setAccessPinState(pin.trim());
    try {
      sessionStorage.setItem(SESSION_PIN_KEY, pin.trim());
    } catch {
      // ignore
    }
    setPinModalOpen(false);
  }, []);

  const refreshSummaries = useCallback(async () => {
    const list = await fetchRunSummaries();
    setRunSummaries(list);
    return list;
  }, []);

  const refreshRadar = useCallback(
    async (overrideParams?: RadarQueryParams): Promise<RadarFeedResponse | null> => {
      const nextParams = overrideParams ? { ...radarQuery, ...overrideParams } : radarQuery;
      if (overrideParams) {
        setRadarQuery(nextParams);
      }
      setIsRadarLoading(true);
      try {
        const feed = await fetchRadarTenders(nextParams);
        setRadarFeed(feed);
        return feed;
      } catch {
        return null;
      } finally {
        setIsRadarLoading(false);
      }
    },
    [radarQuery]
  );

  const syncRadarNow = useCallback(
    async (params?: {
      keyword?: string;
      sector?: string;
      maxPages?: number;
      pageSize?: number;
    }): Promise<RadarFeedResponse> => {
      setIsRadarSyncing(true);
      try {
        const feed = await syncRadarNowApi({
          ...params,
          pageSize: params?.pageSize ?? radarQuery.pageSize ?? 15,
        });
        setRadarQuery((prev) => ({ ...prev, page: 1 }));
        setRadarFeed(feed);
        return feed;
      } finally {
        setIsRadarSyncing(false);
      }
    },
    [radarQuery.pageSize]
  );

  const lookupRadarTender = useCallback(async (query: string): Promise<RadarLookupResponse> => {
    const res = await lookupRadarTenderApi(query);
    setRadarFeed(res.feed);
    return res;
  }, []);

  const openRadarDeepAudit = useCallback(
    async (bidCode: string): Promise<RadarDeepAuditResponse> => {
      try {
        const res = await openRadarDeepAuditApi(bidCode, llmConfig, accessPin);
        setActiveRun(res.run);
        setActiveDocTab('extracted');
        if (res.run.findings.length > 0) {
          setSelectedFindingId(res.run.findings[0].id);
          setActiveDocPage(res.run.findings[0].page_number || 1);
          setHighlightedQuote(res.run.findings[0].quote || null);
        } else {
          setSelectedFindingId(null);
          setActiveDocPage(1);
          setHighlightedQuote(null);
        }
        await Promise.all([refreshSummaries(), refreshRadar()]);
        setActiveView('decision');
        return res;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setPinModalOpen(true);
        }
        throw err;
      }
    },
    [accessPin, llmConfig, refreshRadar, refreshSummaries]
  );

  // Bootstrap real data from FastAPI backend
  useEffect(() => {
    let cancelled = false;
    async function init() {
      setIsVaultLoading(true);
      setIsLoadingRun(true);
      setIsRadarLoading(true);
      try {
        const [healthData, vaultData, summaries, radarData] = await Promise.all([
          fetchHealth(),
          fetchVault(),
          fetchRunSummaries(),
          fetchRadarTenders().catch(() => null),
        ]);
        if (cancelled) return;
        setBackendHealth(healthData);
        setBackendError(null);
        setVault(vaultData);
        setRunSummaries(summaries);
        if (radarData) {
          setRadarFeed(radarData);
        }

        if (summaries.length > 0) {
          const full = await fetchRunById(summaries[0].run_id);
          if (!cancelled) {
            setActiveRun(full);
            if (full.findings.length > 0) {
              setSelectedFindingId(full.findings[0].id);
              setActiveDocPage(full.findings[0].page_number || 1);
              setHighlightedQuote(full.findings[0].quote || null);
            } else {
              setActiveDocPage(1);
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setBackendError(
            err instanceof Error
              ? err.message
              : `Không thể kết nối Backend FastAPI (${API_BASE_URL}).`
          );
        }
      } finally {
        if (!cancelled) {
          setIsVaultLoading(false);
          setIsLoadingRun(false);
          setIsRadarLoading(false);
        }
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectRun = useCallback(async (runId: string) => {
    setIsLoadingRun(true);
    try {
      const full = await fetchRunById(runId);
      setActiveRun(full);
      setActiveDocTab('extracted');
      if (full.findings.length > 0) {
        setSelectedFindingId(full.findings[0].id);
        setActiveDocPage(full.findings[0].page_number || 1);
        setHighlightedQuote(full.findings[0].quote || null);
      } else {
        setSelectedFindingId(null);
        setActiveDocPage(1);
        setHighlightedQuote(null);
      }
    } finally {
      setIsLoadingRun(false);
    }
  }, []);

  const removeRun = useCallback(
    async (runId: string) => {
      await deleteRunApi(runId);
      const nextList = await refreshSummaries();
      if (activeRun?.run_id === runId) {
        if (nextList.length > 0) {
          await selectRun(nextList[0].run_id);
        } else {
          setActiveRun(null);
          setSelectedFindingId(null);
        }
      }
    },
    [activeRun?.run_id, refreshSummaries, selectRun]
  );

  const saveVaultChanges = useCallback(async (next: CapabilityVault) => {
    const saved = await updateVault(next);
    setVault(saved);
    const tasks: Promise<unknown>[] = [refreshRadar()];
    if (activeRun) {
      tasks.push(fetchRunById(activeRun.run_id).then((refreshed) => setActiveRun(refreshed)));
    }
    await Promise.all(tasks);
  }, [activeRun, refreshRadar]);

  const updatePersonnelAssignment = useCallback(
    async (personId: string, payload: PersonnelAssignmentPayload): Promise<CapabilityVault> => {
      const saved = await patchPersonnelAssignmentApi(personId, payload);
      setVault(saved);
      const tasks: Promise<unknown>[] = [refreshRadar()];
      if (activeRun) {
        tasks.push(fetchRunById(activeRun.run_id).then((refreshed) => setActiveRun(refreshed)));
      }
      await Promise.all(tasks);
      return saved;
    },
    [activeRun, refreshRadar]
  );

  const loadEditableTestVault = useCallback(async () => {
    const seeded = await seedEditableTestVault();
    setVault(seeded);
    const tasks: Promise<unknown>[] = [refreshRadar()];
    if (activeRun) {
      tasks.push(fetchRunById(activeRun.run_id).then((refreshed) => setActiveRun(refreshed)));
    }
    await Promise.all(tasks);
  }, [activeRun, refreshRadar]);

  const resetVaultEmpty = useCallback(async () => {
    const cleared = await clearVaultApi();
    setVault(cleared);
    const tasks: Promise<unknown>[] = [refreshRadar()];
    if (activeRun) {
      tasks.push(fetchRunById(activeRun.run_id).then((refreshed) => setActiveRun(refreshed)));
    }
    await Promise.all(tasks);
  }, [activeRun, refreshRadar]);

  const simulateActiveRunFinance = useCallback(
    async (assumptions: FinanceAssumptions) => {
      if (!activeRun) return;
      const updated = await simulateRunFinanceApi(activeRun.run_id, assumptions);
      setActiveRun(updated);
    },
    [activeRun]
  );

  const runRealAnalysis = useCallback(
    async (params: {
      ehsmtFile: File;
      boqFile?: File | null;
      bidClosingDate?: string;
      packageName?: string;
      bidCode?: string;
    }): Promise<AnalysisRun> => {
      try {
        const created = await analyzeRealDocuments({
          ...params,
          llmConfig,
          accessPin,
        });
        setActiveRun(created);
        setActiveDocTab('extracted');
        if (created.findings.length > 0) {
          setSelectedFindingId(created.findings[0].id);
          setActiveDocPage(created.findings[0].page_number || 1);
          setHighlightedQuote(created.findings[0].quote || null);
        } else {
          setSelectedFindingId(null);
          setActiveDocPage(1);
          setHighlightedQuote(null);
        }
        await Promise.all([refreshSummaries(), refreshRadar()]);
        return created;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setPinModalOpen(true);
        }
        throw err;
      }
    },
    [accessPin, llmConfig, refreshRadar, refreshSummaries]
  );

  const jumpToFinding = useCallback(
    (findingId: string, docTab?: 'extracted' | 'pdf' | 'boq') => {
      setSelectedFindingId(findingId);
      const found = activeRun?.findings.find((f) => f.id === findingId);
      if (found) {
        if (found.page_number) {
          setActiveDocPage(found.page_number);
        }
        setHighlightedQuote(found.quote || null);
      }
      if (docTab) {
        setActiveDocTab(docTab);
      } else {
        setActiveDocTab('extracted');
      }
      setActiveView('audit');
    },
    [activeRun]
  );

  const persistActiveRunPatch = useCallback(
    async (updated: AnalysisRun) => {
      setActiveRun(updated);
      const saved = await patchRunApi(updated.run_id, {
        findings: updated.findings,
        rubric_deductions: updated.rubric_deductions,
        compliance_rows: updated.compliance_rows,
        checklist: updated.checklist,
        audit_logs: updated.audit_logs,
        eligibility_score: updated.eligibility_score,
        safety_score: updated.safety_score,
        quadrant: updated.quadrant,
        estimated_hidden_risk_vnd: updated.estimated_hidden_risk_vnd,
        python_checks: updated.python_checks,
      });
      setActiveRun(saved);
      await refreshSummaries();
    },
    [refreshSummaries]
  );

  const resolveFinding = useCallback(
    async (
      findingId: string,
      options: { note: string; manualOcrValue?: string; swapEngineer?: boolean }
    ) => {
      if (!activeRun) return;
      const target = activeRun.findings.find((f) => f.id === findingId);
      if (!target) return;

      const ts = nowTimestamp();
      const nextFindings: AuditFinding[] = activeRun.findings.map((f) =>
        f.id === findingId
          ? {
              ...f,
              resolved: true,
              resolved_by: 'Kỹ sư Presales (HITL)',
              resolved_at: ts,
              resolution_note: options.note,
              manual_ocr_value: options.manualOcrValue ?? f.manual_ocr_value,
            }
          : f
      );

      let nextEligibility = activeRun.eligibility_score;
      let nextPythonChecks = activeRun.python_checks;
      if (options.swapEngineer && !target.resolved) {
        nextEligibility = Math.min(100, activeRun.eligibility_score + 12);
        nextPythonChecks = activeRun.python_checks.map((pc) =>
          pc.finding_id === findingId
            ? {
                ...pc,
                status: 'PASS',
                formula: `${options.note} => PASS (Đã thay thế nhân sự từ Kho)`,
              }
            : pc
        );
      }

      const blocking = nextFindings.filter((f) => f.is_hitl_blocking);
      const allResolved = blocking.every((f) => f.resolved);
      const nextChecklist = activeRun.checklist.map((c) =>
        c.id === 'CHK-01' ? { ...c, done: allResolved } : c
      );

      const newLog: AuditLogEntry = {
        id: `log-${Date.now()}`,
        timestamp: ts,
        actor: 'Kỹ sư Presales',
        role: 'Xác nhận HITL',
        action: options.manualOcrValue
          ? `Xác nhận thủ công OCR: "${options.manualOcrValue}"`
          : options.swapEngineer
            ? 'Hoán đổi nhân sự đạt chuẩn từ Kho Năng lực'
            : 'Xác nhận xử lý phát hiện kiểm toán',
        target_item: `${target.code} • ${target.page_section || target.title}`,
        detail: options.note,
      };

      const nextQuadrant = computeQuadrant(nextEligibility, activeRun.safety_score);

      await persistActiveRunPatch({
        ...activeRun,
        findings: nextFindings,
        eligibility_score: nextEligibility,
        quadrant: nextQuadrant,
        python_checks: nextPythonChecks,
        checklist: nextChecklist,
        audit_logs: [newLog, ...activeRun.audit_logs],
      });
    },
    [activeRun, persistActiveRunPatch]
  );

  const toggleFindingClarification = useCallback(
    async (findingId: string) => {
      if (!activeRun) return;
      const target = activeRun.findings.find((f) => f.id === findingId);
      if (!target) return;

      const nextIn = !target.in_clarification;
      const ts = nowTimestamp();
      const nextFindings = activeRun.findings.map((f) =>
        f.id === findingId
          ? {
              ...f,
              in_clarification: nextIn,
              // Adding a BOQ/Pro blocking gap into the Clarification Letter resolves its HITL gate
              resolved: nextIn && f.engine === 'llm-pro' ? true : f.resolved,
              resolved_by:
                nextIn && f.engine === 'llm-pro' && !f.resolved
                  ? 'Kỹ sư Presales (HITL)'
                  : f.resolved_by,
              resolved_at:
                nextIn && f.engine === 'llm-pro' && !f.resolved ? ts : f.resolved_at,
              resolution_note:
                nextIn && f.engine === 'llm-pro' && !f.resolution_note
                  ? 'Đã đưa vào Công văn Yêu cầu Làm rõ E-HSMT'
                  : f.resolution_note,
            }
          : f
      );

      const blocking = nextFindings.filter((f) => f.is_hitl_blocking);
      const allResolved = blocking.every((f) => f.resolved);
      const nextChecklist = activeRun.checklist.map((c) =>
        c.id === 'CHK-01' ? { ...c, done: allResolved } : c
      );

      const newLog: AuditLogEntry = {
        id: `log-${Date.now()}`,
        timestamp: ts,
        actor: 'Kỹ sư Presales',
        role: 'Soạn thảo Công văn',
        action: nextIn
          ? 'Đưa phát hiện vào Công văn Làm rõ E-HSMT'
          : 'Gỡ phát hiện khỏi Công văn Làm rõ E-HSMT',
        target_item: `${target.code} • ${target.page_section || target.title}`,
        detail: target.clarification_question || target.title,
      };

      await persistActiveRunPatch({
        ...activeRun,
        findings: nextFindings,
        checklist: nextChecklist,
        audit_logs: [newLog, ...activeRun.audit_logs],
      });
    },
    [activeRun, persistActiveRunPatch]
  );

  const toggleRubricMitigation = useCallback(
    async (rubricId: string) => {
      if (!activeRun) return;
      const target = activeRun.rubric_deductions.find((r) => r.id === rubricId);
      if (!target) return;

      const nextMitigated = !target.mitigated;
      const nextRubric = activeRun.rubric_deductions.map((r) => {
        if (r.id !== rubricId) return r;
        const reduced = Math.max(0, r.base_deduction - r.mitigation_delta);
        return {
          ...r,
          mitigated: nextMitigated,
          current_deduction: nextMitigated ? reduced : r.base_deduction,
        };
      });

      const totalDed = nextRubric.reduce((s, r) => s + r.current_deduction, 0);
      const nextSafety = Math.max(0, Math.min(100, 100 - totalDed));
      const nextQuadrant = computeQuadrant(activeRun.eligibility_score, nextSafety);

      // Sync linked finding into Clarification Letter if it's an advance payment / BOQ gap mitigation
      let nextFindings = activeRun.findings;
      if (target.finding_id) {
        nextFindings = activeRun.findings.map((f) =>
          f.id === target.finding_id && nextMitigated ? { ...f, in_clarification: true } : f
        );
      }

      const newLog: AuditLogEntry = {
        id: `log-${Date.now()}`,
        timestamp: nowTimestamp(),
        actor: 'Kỹ sư Presales',
        role: 'Quản trị Rủi ro',
        action: nextMitigated
          ? `Áp dụng biện pháp giảm thiểu: ${target.mitigation_label}`
          : `Gỡ biện pháp giảm thiểu: ${target.mitigation_label}`,
        target_item: target.label,
        detail: `Điểm An toàn Lợi nhuận cập nhật: ${activeRun.safety_score} → ${nextSafety}/100.`,
      };

      await persistActiveRunPatch({
        ...activeRun,
        rubric_deductions: nextRubric,
        findings: nextFindings,
        safety_score: nextSafety,
        quadrant: nextQuadrant,
        audit_logs: [newLog, ...activeRun.audit_logs],
      });
    },
    [activeRun, persistActiveRunPatch]
  );

  const toggleChecklistItem = useCallback(
    async (checklistId: string) => {
      if (!activeRun) return;
      const nextChecklist = activeRun.checklist.map((c) =>
        c.id === checklistId ? { ...c, done: !c.done } : c
      );
      await persistActiveRunPatch({
        ...activeRun,
        checklist: nextChecklist,
      });
    },
    [activeRun, persistActiveRunPatch]
  );

  const { hitlResolvedCount, hitlTotalBlocking, isExportUnlocked } = useMemo(() => {
    if (!activeRun) {
      return { hitlResolvedCount: 0, hitlTotalBlocking: 0, isExportUnlocked: false };
    }
    const blocking = activeRun.findings.filter((f) => f.is_hitl_blocking);
    const resolved = blocking.filter((f) => f.resolved);
    return {
      hitlResolvedCount: resolved.length,
      hitlTotalBlocking: blocking.length,
      isExportUnlocked: resolved.length === blocking.length,
    };
  }, [activeRun]);

  const busyPersonnelCount = useMemo(() => {
    const seen = new Set<string>();
    let count = 0;
    for (const eng of vault.engineers) {
      const key = (eng.full_name || eng.id).trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (eng.availability_status === 'busy' || eng.availability_status === 'freeing_soon') {
        count += 1;
      }
    }
    return count;
  }, [vault.engineers]);

  const isLlmReady = Boolean(
    llmConfig.apiKey.trim() ||
      backendHealth?.server_llm_configured ||
      backendHealth?.env_configured
  );
  const isPinRequired = Boolean(backendHealth?.pin_required);
  const effectiveEndpointUrl =
    llmConfig.baseUrl.trim() || backendHealth?.default_base_url || 'Chưa kết nối';
  const effectiveFastModel =
    llmConfig.fastModel.trim() || backendHealth?.default_fast_model || '—';
  const effectiveProModel =
    llmConfig.proModel.trim() || backendHealth?.default_pro_model || '—';

  return (
    <BidGuardContext.Provider
      value={{
        activeView,
        setActiveView,
        backendHealth,
        backendError,
        llmConfig,
        setLlmConfig,
        isLlmReady,
        effectiveEndpointUrl,
        effectiveFastModel,
        effectiveProModel,
        accessPin,
        isPinRequired,
        isPinModalOpen,
        setPinModalOpen,
        verifyAndSavePin,
        radarFeed,
        radarQuery,
        isRadarLoading,
        isRadarSyncing,
        refreshRadar,
        syncRadarNow,
        lookupRadarTender,
        openRadarDeepAudit,
        vault,
        busyPersonnelCount,
        isVaultLoading,
        saveVaultChanges,
        updatePersonnelAssignment,
        loadEditableTestVault,
        resetVaultEmpty,
        runSummaries,
        activeRun,
        isLoadingRun,
        selectRun,
        removeRun,
        runRealAnalysis,
        selectedFindingId,
        activeDocTab,
        activeDocPage,
        highlightedQuote,
        setActiveDocTab,
        setActiveDocPage,
        jumpToFinding,
        resolveFinding,
        toggleFindingClarification,
        toggleRubricMitigation,
        toggleChecklistItem,
        simulateActiveRunFinance,
        hitlResolvedCount,
        hitlTotalBlocking,
        isExportUnlocked,
        isAnalyzeModalOpen,
        setAnalyzeModalOpen,
        isLlmModalOpen,
        setLlmModalOpen,
        isTelemetryDrawerOpen,
        setTelemetryDrawerOpen,
      }}
    >
      {children}
    </BidGuardContext.Provider>
  );
};

export function useBidGuard() {
  const ctx = useContext(BidGuardContext);
  if (!ctx) {
    throw new Error('useBidGuard must be used within BidGuardProvider');
  }
  return ctx;
}
