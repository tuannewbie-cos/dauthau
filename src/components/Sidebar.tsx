import React from 'react';
import {
  Radar,
  Users,
  LayoutDashboard,
  SplitSquareHorizontal,
  FileText,
  Building2,
  FolderKanban,
  Settings,
} from 'lucide-react';
import { useBidGuard } from '../context/BidGuardContext';
import { NavView } from '../types/bid';

export const Sidebar: React.FC = () => {
  const {
    activeView,
    setActiveView,
    activeRun,
    runSummaries,
    radarFeed,
    vault,
    busyPersonnelCount,
    hitlResolvedCount,
    hitlTotalBlocking,
    isLlmReady,
    backendHealth,
    backendError,
    setLlmModalOpen,
  } = useBidGuard();

  const remainingRedFlags = hitlTotalBlocking - hitlResolvedCount;
  const radarCount = radarFeed?.total_count ?? 0;

  const navItems: {
    id: NavView;
    label: string;
    icon: React.ReactNode;
    badge?: React.ReactNode;
  }[] = [
    {
      id: 'radar',
      label: 'Radar Gói thầu',
      icon: <Radar className="w-5 h-5" strokeWidth={1.6} />,
      badge: (
        <span className="inline-flex items-center gap-1.5 font-mono text-[12px] font-semibold px-2 py-0.5 rounded bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] tabular-nums whitespace-nowrap">
          <span className="w-1.5 h-1.5 rounded-full bg-[#10B981]" />
          {radarCount}
        </span>
      ),
    },
    {
      id: 'personnel',
      label: 'Nhân sự & Dự án',
      icon: <Users className="w-5 h-5" strokeWidth={1.6} />,
      badge:
        busyPersonnelCount > 0 ? (
          <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A] tabular-nums whitespace-nowrap">
            {busyPersonnelCount} bận
          </span>
        ) : undefined,
    },
    {
      id: 'decision',
      label: 'Tổng quan Quyết định',
      icon: <LayoutDashboard className="w-5 h-5" strokeWidth={1.6} />,
    },
    {
      id: 'audit',
      label: 'Kiểm toán 3 chiều',
      icon: <SplitSquareHorizontal className="w-5 h-5" strokeWidth={1.6} />,
      badge:
        activeRun && remainingRedFlags > 0 ? (
          <span className="font-mono text-[12px] font-semibold px-2 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] border border-[#FECACA] tabular-nums whitespace-nowrap">
            {remainingRedFlags}
          </span>
        ) : activeRun && hitlTotalBlocking > 0 ? (
          <span className="font-mono text-[12px] font-semibold px-2 py-0.5 rounded bg-[#F0FDFA] text-[#0F766E] border border-[#99F6E4] whitespace-nowrap">
            Đạt
          </span>
        ) : undefined,
    },
    {
      id: 'drafting',
      label: 'Soạn nháp & Xuất hồ sơ',
      icon: <FileText className="w-5 h-5" strokeWidth={1.6} />,
    },
    {
      id: 'vault',
      label: 'Hồ sơ Năng lực Công ty',
      icon: <Building2 className="w-5 h-5" strokeWidth={1.6} />,
    },
    {
      id: 'triage',
      label: 'Danh sách Gói thầu',
      icon: <FolderKanban className="w-5 h-5" strokeWidth={1.6} />,
      badge:
        runSummaries.length > 0 ? (
          <span className="font-mono text-[12px] font-medium px-2 py-0.5 rounded bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0] tabular-nums whitespace-nowrap">
            {runSummaries.length}
          </span>
        ) : undefined,
    },
  ];

  return (
    <aside className="w-[256px] shrink-0 overflow-x-hidden bg-[#FFFFFF] border-r border-[#E2E8F0] flex flex-col h-screen select-none">
      {/* Zone 1: Brand Header (h-16, aligned cleanly with TopHeader h-16) */}
      <div className="h-16 px-4 border-b border-[#E2E8F0] flex items-center gap-3 shrink-0 min-w-0">
        <div className="w-8 h-8 rounded bg-[#0B1F3A] flex items-center justify-center shrink-0">
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
          >
            <path
              d="M12 2.5L4 6V11.8C4 16.9 7.4 21.4 12 22.8C16.6 21.4 20 16.9 20 11.8V6L12 2.5Z"
              stroke="#FFFFFF"
              strokeWidth="1.8"
              strokeLinejoin="round"
            />
            <path
              d="M8.5 12.2L10.8 14.5L15.6 9.6"
              stroke="#99F6E4"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </div>
        <div className="min-w-0">
          <div className="text-[16px] font-bold tracking-[-0.01em] text-[#0B1F3A] leading-tight">
            BidGuard AI
          </div>
          <div className="text-[13px] font-normal text-[#64748B] leading-tight mt-0.5">
            Quản trị Đấu thầu
          </div>
        </div>
      </div>

      {/* Zone 2: Primary Navigation */}
      <nav className="flex-1 px-3 py-5 space-y-1.5 overflow-y-auto">
        {navItems.map((item) => {
          const isActive = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`relative w-full text-left px-3 py-2.5 rounded-md transition-colors flex items-center gap-2 ${
                isActive
                  ? 'bg-[#F1F5F9] text-[#0B1F3A] font-semibold'
                  : 'bg-transparent text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A] font-medium'
              }`}
            >
              {isActive && (
                <span
                  className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-[#0B1F3A]"
                  aria-hidden="true"
                />
              )}
              <span
                className={`w-5 h-5 flex items-center justify-center shrink-0 ${
                  isActive ? 'text-[#0B1F3A]' : 'text-[#64748B]'
                }`}
              >
                {item.icon}
              </span>
              <span className="flex-1 min-w-0 text-[14px] leading-snug whitespace-nowrap">
                {item.label}
              </span>
              {item.badge && <span className="shrink-0">{item.badge}</span>}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Bottom Admin & Company Utility Dock */}
      <div className="mt-auto px-4 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] space-y-3 shrink-0 min-w-0 overflow-x-hidden">
        <button
          type="button"
          onClick={() => setActiveView('vault')}
          className="w-full min-w-0 text-left group block overflow-hidden"
        >
          <div className="text-[12.5px] text-[#64748B] truncate">Hồ sơ công ty</div>
          <div className="text-[13.5px] font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] overflow-hidden text-ellipsis whitespace-nowrap mt-0.5 transition-colors">
            {vault.company_name || 'Chưa khai báo'}
          </div>
        </button>

        <div className="h-px bg-[#E2E8F0]" />

        <button
          type="button"
          onClick={() => setLlmModalOpen(true)}
          className="w-full min-w-0 px-3 py-2.5 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#F1F5F9] transition-colors flex items-center justify-between gap-2 text-left overflow-hidden"
          title="Mở bảng quản trị kết nối mô hình AI"
        >
          <span className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
            <Settings className="w-4 h-4 text-[#64748B] shrink-0" strokeWidth={1.6} />
            <span className="min-w-0 flex-1 overflow-hidden">
              <span className="block text-[13px] font-medium text-[#334155] truncate">
                Quản trị Kết nối AI
              </span>
              {!backendError && isLlmReady && (
                <span className="block text-[11px] font-medium text-[#0F766E] truncate">
                  Kết nối AI: Sẵn sàng
                </span>
              )}
            </span>
          </span>
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              backendError
                ? 'bg-[#B91C1C]'
                : isLlmReady
                  ? 'bg-[#10B981]'
                  : 'bg-[#D97706]'
            }`}
            title={
              backendError
                ? 'Máy chủ chưa bật'
                : isLlmReady
                  ? `Kết nối AI: Sẵn sàng${
                      backendHealth?.server_llm_configured
                        ? ` (Máy chủ ${backendHealth.server_llm_provider || 'OpenAI'})`
                        : ''
                    }`
                  : 'Chưa cấu hình khóa AI'
            }
          />
        </button>
      </div>
    </aside>
  );
};
