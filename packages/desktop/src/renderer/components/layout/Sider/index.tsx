import classNames from 'classnames';
import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  AlarmClock,
  AllApplication,
  ChartHistogram,
  CheckOne,
  Down,
  FolderOpen,
  Ghost,
  Lightning,
  Lock,
  Notebook,
  PlayTwo,
} from '@icon-park/react';
import { usePreviewContext } from '@renderer/pages/conversation/Preview/context/PreviewContext';
import { cleanupSiderTooltips, getSiderTooltipProps } from '@renderer/utils/ui/siderTooltip';
import { useAuth } from '@renderer/hooks/context/AuthContext';
import { useLayoutContext } from '@renderer/hooks/context/LayoutContext';
import { blurActiveElement } from '@renderer/utils/ui/focus';
import { useThemeContext } from '@renderer/hooks/context/ThemeContext';
import {
  SiderToolbar,
  SiderScheduledEntry,
  SiderAssistantEntry,
  SiderCatatanEntry,
  SiderTugasEntry,
  SiderBerkasEntry,
  SiderOtomatisasiEntry,
} from './SiderNav';
import SiderFooter from './SiderFooter';
import TeamSiderSection from './TeamSiderSection';
import siderStyles from './Sider.module.css';

const WorkspaceGroupedHistory = React.lazy(() => import('@renderer/pages/conversation/GroupedHistory'));
const SettingsSider = React.lazy(() => import('@renderer/pages/settings/components/SettingsSider'));

interface SiderProps {
  onSessionClick?: () => void;
  collapsed?: boolean;
}

const Sider: React.FC<SiderProps> = ({ onSessionClick, collapsed = false }) => {
  const layout = useLayoutContext();
  const isMobile = layout?.isMobile ?? false;
  const location = useLocation();
  const { pathname, search, hash } = location;

  const navigate = useNavigate();
  const { closePreview, clearPreviewForScope } = usePreviewContext();
  const { logout, status } = useAuth();
  const { theme, setTheme } = useThemeContext();
  const [isBatchMode, setIsBatchMode] = useState(false);
  const activeToolLabel = pathname.startsWith('/catatan')
    ? 'Catatan'
    : pathname.startsWith('/brankas')
      ? 'Brankas'
      : pathname.startsWith('/statistik')
        ? 'Statistik'
        : pathname.startsWith('/youtube')
          ? 'YouTube'
          : pathname.startsWith('/tugas')
          ? 'Tugas'
          : pathname.startsWith('/berkas')
            ? 'Berkas'
            : pathname.startsWith('/otomatisasi')
              ? 'Otomatisasi'
              : pathname.startsWith('/assistants')
                ? 'Asisten'
                : pathname.startsWith('/scheduled')
                  ? 'Jadwal'
                  : null;
  const [toolsExpanded, setToolsExpanded] = useState<boolean>(() => Boolean(activeToolLabel));
  const isSettings = pathname.startsWith('/settings');
  const lastNonSettingsPathRef = useRef('/guid');
  const showLogout =
    typeof window !== 'undefined' && !(window as { electronAPI?: unknown }).electronAPI && status === 'authenticated';

  useEffect(() => {
    if (!pathname.startsWith('/settings')) {
      lastNonSettingsPathRef.current = `${pathname}${search}${hash}`;
    }
  }, [pathname, search, hash]);

  const handleNewChat = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    closePreview();
    setIsBatchMode(false);
    Promise.resolve(navigate('/guid', { state: { resetAssistant: true } })).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleCatatanClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    Promise.resolve(navigate('/catatan')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleBrankasClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    Promise.resolve(navigate('/brankas')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleStatistikClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    Promise.resolve(navigate('/statistik')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleYoutubeClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    Promise.resolve(navigate('/youtube')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleOtomatisasiClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    Promise.resolve(navigate('/otomatisasi')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleTugasClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    Promise.resolve(navigate('/tugas')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleBerkasClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    Promise.resolve(navigate('/berkas')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleSettingsClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    if (isSettings) {
      const target = lastNonSettingsPathRef.current || '/guid';
      Promise.resolve(navigate(target)).catch((error) => {
        console.error('Navigation failed:', error);
      });
    } else {
      Promise.resolve(navigate('/settings/agent')).catch((error) => {
        console.error('Navigation failed:', error);
      });
    }
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleConversationSelect = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    // Do NOT call closePreview() here. conversation/index.tsx calls
    // closePreviewIfScopeChanged() once the conversation data loads, which
    // keeps the preview open when switching between conversations of the same
    // scope and closes it only when the scope (today = workspace) actually changes.
    setIsBatchMode(false);
  };

  const handleScheduledClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    closePreview();
    setIsBatchMode(false);
    Promise.resolve(navigate('/scheduled')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleAssistantClick = () => {
    cleanupSiderTooltips();
    blurActiveElement();
    closePreview();
    setIsBatchMode(false);
    Promise.resolve(navigate('/assistants')).catch((error) => {
      console.error('Navigation failed:', error);
    });
    if (onSessionClick) {
      onSessionClick();
    }
  };

  const handleQuickThemeToggle = () => {
    void setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const handleLogout = useCallback(async () => {
    cleanupSiderTooltips();
    blurActiveElement();
    // Hide the panel now so the UI responds immediately; the tabs themselves are
    // discarded after logout resolves, below.
    closePreview();
    try {
      await logout();
    } catch (error) {
      console.error('Logout failed:', error);
      return; // logout 失败时不执行后续操作
    }
    // Discard this account's tabs from memory.
    //
    // `clearAuthCache` (inside logout) already deletes the stored `preview-ui:`
    // keys, but PreviewProvider is mounted at the app root and does not unmount on
    // logout, so its state survives. The persist effect depends on [tabs,
    // activeTabId, isOpen] and is still live — so the next change of any of those
    // would write this account's tabs straight back to disk, undoing the very
    // cleanup that ran moments earlier and showing them to whoever logs in next.
    //
    // Done after `await logout()` rather than before: discarding first would throw
    // the tabs away even on a path that left the user signed in. `logout()` handles
    // its own request failure and clears auth in a `finally`, so reaching this line
    // means the account really is signed out.
    clearPreviewForScope();
    if (onSessionClick) {
      onSessionClick();
    }
  }, [closePreview, clearPreviewForScope, logout, onSessionClick]);

  useEffect(() => {
    if (!showLogout) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        handleLogout();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleLogout, showLogout]);

  const tooltipEnabled = collapsed && !isMobile;
  const siderTooltipProps = getSiderTooltipProps(tooltipEnabled);

  const workspaceHistoryProps = {
    collapsed,
    tooltipEnabled,
    onSessionClick,
    batchMode: isBatchMode,
    onBatchModeChange: setIsBatchMode,
  };

  return (
    <div className='size-full flex flex-col'>
      {/* Main content area */}
      <div className='flex-1 min-h-0 overflow-hidden'>
        {isSettings ? (
          <Suspense fallback={<div className='size-full' />}>
            <SettingsSider collapsed={collapsed} tooltipEnabled={tooltipEnabled} />
          </Suspense>
        ) : (
          <div className='size-full flex flex-col gap-2px'>
            <SiderToolbar
              isMobile={isMobile}
              isBatchMode={isBatchMode}
              collapsed={collapsed}
              siderTooltipProps={siderTooltipProps}
              onNewChat={handleNewChat}
              onToggleBatchMode={() => setIsBatchMode((prev) => !prev)}
              onConversationSelect={handleConversationSelect}
              onSessionClick={onSessionClick}
            />
            {collapsed ? (
              <>
                <SiderAssistantEntry
                  isMobile={isMobile}
                  isActive={pathname.startsWith('/assistants')}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleAssistantClick}
                />
                <SiderCatatanEntry
                  isMobile={isMobile}
                  isActive={pathname === '/catatan'}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleCatatanClick}
                />
                <SiderTugasEntry
                  isMobile={isMobile}
                  isActive={pathname === '/tugas'}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleTugasClick}
                />
                <SiderBerkasEntry
                  isMobile={isMobile}
                  isActive={pathname === '/berkas'}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleBerkasClick}
                />
                <SiderOtomatisasiEntry
                  isMobile={isMobile}
                  isActive={pathname === '/otomatisasi'}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleOtomatisasiClick}
                />
                <SiderScheduledEntry
                  isMobile={isMobile}
                  isActive={pathname === '/scheduled'}
                  collapsed={collapsed}
                  siderTooltipProps={siderTooltipProps}
                  onClick={handleScheduledClick}
                />
              </>
            ) : (
              <div className='shrink-0'>
                <button
                  type='button'
                  data-testid='sider-tools-toggle'
                  aria-expanded={toolsExpanded}
                  onClick={() => setToolsExpanded((prev) => !prev)}
                  className={classNames(
                    'box-border h-34px w-full flex items-center justify-between gap-8px ps-10px pe-8px rd-0.5rem border-none bg-transparent cursor-pointer transition-colors text-t-primary hover:bg-fill-3 active:bg-fill-4',
                    isMobile && 'sider-action-btn-mobile',
                    activeToolLabel && !toolsExpanded && 'bg-fill-2'
                  )}
                >
                  <span className='flex items-center gap-8px min-w-0'>
                    <span className='size-22px flex items-center justify-center shrink-0 text-t-secondary'>
                      <AllApplication
                        theme='outline'
                        size='16'
                        fill='currentColor'
                        className='block leading-none'
                        style={{ lineHeight: 0 }}
                      />
                    </span>
                    <span className='text-14px font-[500] leading-24px truncate'>Menu & Alat</span>
                    {activeToolLabel && !toolsExpanded && (
                      <span className='px-6px py-1px rd-999px text-10px font-600 bg-[rgba(var(--primary-6),0.2)] text-t-primary shrink-0'>
                        {activeToolLabel}
                      </span>
                    )}
                  </span>
                  <Down
                    theme='outline'
                    size='14'
                    fill='currentColor'
                    className={classNames(
                      'shrink-0 text-t-secondary transition-transform duration-150 block leading-none',
                      toolsExpanded && 'rotate-180'
                    )}
                    style={{ lineHeight: 0 }}
                  />
                </button>
                {toolsExpanded && (
                  <div
                    data-testid='sider-tools-grid'
                    className='grid grid-cols-2 gap-6px px-4px pt-6px pb-2px'
                  >
                    {[
                      {
                        key: 'catatan',
                        label: 'Catatan',
                        active: pathname.startsWith('/catatan'),
                        icon: <Notebook theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleCatatanClick,
                      },
                      {
                        key: 'brankas',
                        label: 'Brankas',
                        active: pathname.startsWith('/brankas'),
                        icon: <Lock theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleBrankasClick,
                      },
                      {
                        key: 'statistik',
                        label: 'Statistik',
                        active: pathname.startsWith('/statistik'),
                        icon: <ChartHistogram theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleStatistikClick,
                      },
                      {
                        key: 'youtube',
                        label: 'YouTube',
                        active: pathname.startsWith('/youtube'),
                        icon: <PlayTwo theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleYoutubeClick,
                      },
                      {
                        key: 'tugas',
                        label: 'Tugas',
                        active: pathname.startsWith('/tugas'),
                        icon: <CheckOne theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleTugasClick,
                      },
                      {
                        key: 'berkas',
                        label: 'Berkas',
                        active: pathname.startsWith('/berkas'),
                        icon: <FolderOpen theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleBerkasClick,
                      },
                      {
                        key: 'otomatisasi',
                        label: 'Otomatisasi',
                        active: pathname.startsWith('/otomatisasi'),
                        icon: <Lightning theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleOtomatisasiClick,
                      },
                      {
                        key: 'asisten',
                        label: 'Asisten',
                        active: pathname.startsWith('/assistants'),
                        icon: <Ghost theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleAssistantClick,
                      },
                      {
                        key: 'jadwal',
                        label: 'Jadwal',
                        active: pathname.startsWith('/scheduled'),
                        icon: <AlarmClock theme='outline' size='15' fill='currentColor' className='block leading-none' style={{ lineHeight: 0 }} />,
                        onClick: handleScheduledClick,
                      },
                    ].map((item) => (
                      <button
                        key={item.key}
                        type='button'
                        data-testid={`sider-tool-${item.key}`}
                        onClick={item.onClick}
                        style={{
                          appearance: 'none',
                          WebkitAppearance: 'none',
                          background: item.active
                            ? 'var(--sorbit-accent-bg-strong, rgba(139, 92, 246, 0.22))'
                            : 'var(--color-fill-2)',
                          borderColor: item.active
                            ? 'var(--sorbit-accent-border, rgba(139, 92, 246, 0.45))'
                            : 'var(--color-border-2)',
                          color: 'var(--color-text-1)',
                        }}
                        className='h-34px px-10px rd-8px border border-solid cursor-pointer flex items-center gap-7px text-13px font-500 transition-colors min-w-0 hover:bg-fill-3 active:bg-fill-4'
                      >
                        <span
                          className='shrink-0 flex items-center justify-center'
                          style={{ color: item.active ? 'var(--sorbit-accent-text, rgb(var(--primary-6)))' : 'var(--color-text-2)' }}
                        >
                          {item.icon}
                        </span>
                        <span className='truncate'>{item.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* Divider between fixed top nav and scrollable content area */}
            <div
              className={classNames(
                'shrink-0 mt-6px mb-2px h-1px bg-[var(--color-border-2)]',
                collapsed ? 'mx-6px' : 'mx-10px'
              )}
            />
            {/* Scrollable content: pinned → team (slot) → projects → conversations */}
            <div className={classNames('flex-1 min-h-0 overflow-y-auto', siderStyles.scrollArea)}>
              <Suspense fallback={<div className='min-h-200px' />}>
                <WorkspaceGroupedHistory
                  {...workspaceHistoryProps}
                  afterPinnedContent={
                    <>
                      <TeamSiderSection
                        collapsed={collapsed}
                        pathname={pathname}
                        siderTooltipProps={siderTooltipProps}
                        onSessionClick={onSessionClick}
                      />
                    </>
                  }
                />
              </Suspense>
            </div>
          </div>
        )}
      </div>
      {/* Footer */}
      <SiderFooter
        isMobile={isMobile}
        isSettings={isSettings}
        collapsed={collapsed}
        theme={theme}
        siderTooltipProps={siderTooltipProps}
        onSettingsClick={handleSettingsClick}
        onThemeToggle={handleQuickThemeToggle}
        showLogout={showLogout}
        onLogoutClick={handleLogout}
      />
    </div>
  );
};

export default Sider;
