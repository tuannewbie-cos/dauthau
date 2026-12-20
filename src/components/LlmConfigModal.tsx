import React, { useEffect, useState } from 'react';
import { X, CheckCircle2, Loader2, AlertCircle, PlugZap } from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { ApiError, testLlmConnection } from '../services/api';

const OPENAI_BASE_URL = 'https://api.openai.com/v1';
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';

const OPENAI_QUICK_MODELS = ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'gpt-4.1'] as const;

type PresetId = 'openai' | 'gemini' | 'vnpt' | 'custom';

function detectPresetFromUrl(url: string): PresetId {
  const u = url.trim().toLowerCase();
  if (u.includes('openai.com')) return 'openai';
  if (u.includes('googleapis.com')) return 'gemini';
  if (u.includes('vnpt')) return 'vnpt';
  return 'custom';
}

export const LlmConfigModal: React.FC = () => {
  const {
    isLlmModalOpen,
    setLlmModalOpen,
    llmConfig,
    setLlmConfig,
    backendHealth,
    accessPin,
    setPinModalOpen,
  } = useBidGuard();
  const [selectedPreset, setSelectedPreset] = useState<PresetId>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [fastModel, setFastModel] = useState('');
  const [proModel, setProModel] = useState('');

  const [autoDetectNotice, setAutoDetectNotice] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (isLlmModalOpen) {
      const initialUrl = llmConfig.baseUrl || backendHealth?.default_base_url || OPENAI_BASE_URL;
      setBaseUrl(initialUrl);
      setApiKey(llmConfig.apiKey || '');
      setFastModel(llmConfig.fastModel || backendHealth?.default_fast_model || 'gpt-4o-mini');
      setProModel(llmConfig.proModel || backendHealth?.default_pro_model || 'gpt-4o');
      setSelectedPreset(detectPresetFromUrl(initialUrl));
      setAutoDetectNotice(null);
      setTestResult(null);
      setSavedNotice(false);
    }
  }, [isLlmModalOpen, llmConfig, backendHealth]);

  if (!isLlmModalOpen) return null;

  const applyOpenAiPreset = () => {
    setSelectedPreset('openai');
    setBaseUrl(OPENAI_BASE_URL);
    setFastModel('gpt-4o-mini');
    setProModel('gpt-4o');
    setAutoDetectNotice(null);
    setTestResult(null);
  };

  const applyGeminiPreset = () => {
    setSelectedPreset('gemini');
    setBaseUrl(GEMINI_BASE_URL);
    setFastModel('gemini-2.5-flash');
    setProModel('gemini-2.5-flash');
    setAutoDetectNotice(null);
    setTestResult(null);
  };

  const applyVnptPreset = () => {
    setSelectedPreset('vnpt');
    setBaseUrl('');
    setFastModel('');
    setProModel('');
    setAutoDetectNotice(null);
    setTestResult(null);
  };

  const handleApiKeyChange = (val: string) => {
    setApiKey(val);
    setTestResult(null);
    const trimmed = val.trim();
    const curUrl = baseUrl.trim().toLowerCase();

    // Auto-detect OpenAI key prefix when Base URL is empty or Gemini
    if (
      trimmed.startsWith('sk-') &&
      (!curUrl || curUrl.includes('generativelanguage.googleapis.com'))
    ) {
      setSelectedPreset('openai');
      setBaseUrl(OPENAI_BASE_URL);
      setFastModel('gpt-4o-mini');
      setProModel('gpt-4o');
      setAutoDetectNotice(
        'Đã tự nhận diện OpenAI API Key và cập nhật cấu hình kết nối OpenAI.'
      );
      return;
    }

    // Auto-detect Gemini key (AIza...) when Base URL is empty or OpenAI
    if (trimmed.startsWith('AIza') && (!curUrl || curUrl === OPENAI_BASE_URL)) {
      setSelectedPreset('gemini');
      setBaseUrl(GEMINI_BASE_URL);
      setFastModel('gemini-2.5-flash');
      setProModel('gemini-2.5-flash');
      setAutoDetectNotice(
        'Đã tự nhận diện Gemini API Key và tự động cập nhật địa chỉ kết nối Gemini.'
      );
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testLlmConnection(
        {
          baseUrl: baseUrl.trim(),
          apiKey: apiKey.trim(),
          fastModel: fastModel.trim(),
          proModel: proModel.trim(),
        },
        accessPin
      );
      setTestResult({
        ok: true,
        message: `Kết nối thành công (${res.latency_ms} ms • ${res.model}).`,
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setPinModalOpen(true);
      }
      setTestResult({
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Không thể kết nối tới máy chủ mô hình AI. Vui lòng kiểm tra lại khóa và địa chỉ kết nối.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setLlmConfig({
      baseUrl: baseUrl.trim(),
      apiKey: apiKey.trim(),
      fastModel: fastModel.trim(),
      proModel: proModel.trim(),
    });
    setSavedNotice(true);
    window.setTimeout(() => {
      setLlmModalOpen(false);
    }, 550);
  };

  const isOpenAiActive = selectedPreset === 'openai' || baseUrl.toLowerCase().includes('openai.com');
  const isGeminiActive = selectedPreset === 'gemini' || baseUrl.toLowerCase().includes('googleapis.com');
  const isVnptActive = selectedPreset === 'vnpt' || baseUrl.toLowerCase().includes('vnpt');

  return (
    <div className="fixed inset-0 z-50 bg-[#0B1F3A]/45 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Cài đặt Kết nối Mô hình AI"
        className="bg-[#FFFFFF] border border-[#CBD5E1] rounded-lg w-full max-w-[720px] max-h-[92vh] flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-[#E2E8F0] flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-[18px] font-semibold text-[#0F172A]">
              Cài đặt Kết nối Mô hình AI
            </h2>
            <p className="text-[14px] text-[#475569] mt-0.5">
              Chọn nền tảng AI sử dụng cho việc đọc hiểu và thẩm định hồ sơ mời thầu.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLlmModalOpen(false)}
            className="p-2 rounded-md text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
            aria-label="Đóng cài đặt"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 overflow-y-auto space-y-5">
          {(backendHealth?.server_llm_configured || backendHealth?.env_configured) && (
            <div className="px-4 py-3 rounded-md bg-[#F0FDFA] border border-[#99F6E4] text-[13.5px] text-[#0F766E] flex items-center gap-2.5">
              <CheckCircle2 className="w-4.5 h-4.5 shrink-0" />
              <span>
                <strong>
                  Kết nối AI: Sẵn sàng (Máy chủ {backendHealth.server_llm_provider || 'OpenAI'})
                </strong>{' '}
                — Có thể sử dụng ngay không cần nhập khóa cá nhân, hoặc dán khóa riêng bên dưới để ghi đè cho phiên hiện tại.
              </span>
            </div>
          )}

          {/* 3-Column Quick Preset Selector */}
          <div>
            <div className="text-[14px] font-medium text-[#334155] mb-2.5">
              Chọn nhanh nền tảng kết nối
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={applyOpenAiPreset}
                className={`h-11 px-3 rounded-md border text-[13.5px] font-semibold transition-colors flex items-center justify-center whitespace-nowrap ${
                  isOpenAiActive
                    ? 'bg-[#F0F9FF] border-[#0B1F3A] text-[#0B1F3A]'
                    : 'bg-[#FFFFFF] border-[#CBD5E1] text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                OpenAI / ChatGPT
              </button>

              <button
                type="button"
                onClick={applyGeminiPreset}
                className={`h-11 px-3 rounded-md border text-[13.5px] font-semibold transition-colors flex items-center justify-center whitespace-nowrap ${
                  isGeminiActive
                    ? 'bg-[#F0FDFA] border-[#0F766E] text-[#0F766E]'
                    : 'bg-[#FFFFFF] border-[#CBD5E1] text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                Gemini API (Thử nghiệm)
              </button>

              <button
                type="button"
                onClick={applyVnptPreset}
                className={`h-11 px-3 rounded-md border text-[13.5px] font-semibold transition-colors flex items-center justify-center whitespace-nowrap ${
                  isVnptActive
                    ? 'bg-[#F1F5F9] border-[#0B1F3A] text-[#0B1F3A]'
                    : 'bg-[#FFFFFF] border-[#CBD5E1] text-[#0F172A] hover:bg-[#F8FAFC]'
                }`}
              >
                VNPT AI Gateway (Chính thức)
              </button>
            </div>
          </div>

          {/* API Key Input with Dual Smart Auto-Detection */}
          <div className="space-y-4">
            <div>
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Khóa truy cập (API Key)
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => handleApiKeyChange(e.target.value)}
                placeholder="Dán API Key (tự nhận diện OpenAI sk-... hoặc Gemini AIza...)"
                className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[14px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
              />
              {backendHealth?.env_configured && !apiKey && (
                <div className="mt-1.5 text-[13px] text-[#64748B]">
                  Đang có khóa mặc định trên máy chủ — để trống nếu muốn dùng khóa mặc định.
                </div>
              )}
              {autoDetectNotice && (
                <div className="mt-2 px-3 py-2 rounded-md bg-[#F0FDFA] border border-[#99F6E4] text-[13px] text-[#0F766E] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{autoDetectNotice}</span>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                Địa chỉ máy chủ kết nối (Base URL)
              </label>
              <input
                type="url"
                required
                value={baseUrl}
                onChange={(e) => {
                  const val = e.target.value;
                  setBaseUrl(val);
                  if (val.trim()) setSelectedPreset(detectPresetFromUrl(val));
                  setTestResult(null);
                }}
                placeholder={
                  isVnptActive
                    ? 'Nhập địa chỉ VNPT AI Gateway chính thức (VD: https://.../v1)'
                    : OPENAI_BASE_URL
                }
                className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[13.5px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                  Mô hình Đọc nhanh (Giai đoạn 1)
                </label>
                <input
                  type="text"
                  required
                  value={fastModel}
                  onChange={(e) => {
                    setFastModel(e.target.value);
                    setTestResult(null);
                  }}
                  placeholder={isVnptActive ? 'VD: vnptai-v-flash' : 'gpt-4o-mini'}
                  className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[13.5px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                />
                {isOpenAiActive && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {OPENAI_QUICK_MODELS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setFastModel(m);
                          setTestResult(null);
                        }}
                        className={`px-2 py-0.5 rounded font-mono text-[12px] border transition-colors ${
                          fastModel === m
                            ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                            : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[14px] font-medium text-[#0F172A] mb-1.5">
                  Mô hình Phân tích sâu (Giai đoạn 3)
                </label>
                <input
                  type="text"
                  required
                  value={proModel}
                  onChange={(e) => {
                    setProModel(e.target.value);
                    setTestResult(null);
                  }}
                  placeholder={isVnptActive ? 'VD: vnptai-v-pro' : 'gpt-4o'}
                  className="w-full h-11 px-3.5 rounded-md border border-[#CBD5E1] font-mono text-[13.5px] text-[#0F172A] focus:outline-none focus:border-[#0B1F3A]"
                />
                {isOpenAiActive && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {OPENAI_QUICK_MODELS.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setProModel(m);
                          setTestResult(null);
                        }}
                        className={`px-2 py-0.5 rounded font-mono text-[12px] border transition-colors ${
                          proModel === m
                            ? 'bg-[#0B1F3A] text-[#FFFFFF] border-[#0B1F3A]'
                            : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Test Result Feedback */}
          {testResult && (
            <div
              className={`px-4 py-3 rounded-md border text-[14px] flex items-start gap-2.5 ${
                testResult.ok
                  ? 'bg-[#F0FDFA] border-[#99F6E4] text-[#0F766E]'
                  : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              )}
              <span className="leading-relaxed">{testResult.message}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#E2E8F0] flex-wrap">
            <button
              type="button"
              disabled={testing}
              onClick={handleTestConnection}
              className="h-10 px-4 rounded-md border border-[#CBD5E1] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-[14px] font-semibold text-[#0B1F3A] inline-flex items-center gap-2 disabled:opacity-50"
            >
              {testing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang kiểm tra...</span>
                </>
              ) : (
                <>
                  <PlugZap className="w-4 h-4 text-[#1D4ED8]" />
                  <span>Kiểm tra kết nối (Test API)</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-2.5">
              {savedNotice && (
                <span className="text-[14px] font-semibold text-[#0F766E] inline-flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" /> Đã lưu
                </span>
              )}
              <button
                type="button"
                onClick={() => setLlmModalOpen(false)}
                className="h-10 px-4 rounded-md border border-[#CBD5E1] text-[14px] font-medium text-[#475569] hover:bg-[#F8FAFC]"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="h-10 px-5 rounded-md bg-[#0B1F3A] hover:bg-[#163158] text-[#FFFFFF] text-[14px] font-semibold"
              >
                Lưu cấu hình
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
