import { useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, LogOut } from 'lucide-react';
import { NAV_TREE } from '@/app/navigation';
import { erpService } from '@/services';
import { useUiStore } from '@/store/uiStore';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { cn } from '@/lib/utils';

export function Sidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const logoutLock = useRef(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const { data: profile } = useQuery({
    queryKey: ['settings', 'profile'],
    queryFn: () => erpService.settings.getProfile(),
  });
  const {
    sidebarCollapsed,
    setSidebarCollapsed,
    mobileMenuOpen,
    setMobileMenuOpen,
    expandedGroups,
    toggleGroup,
    expandGroup,
  } = useUiStore();

  const handleLeafClick = (path) => {
    navigate(path);
    setMobileMenuOpen(false);
  };

  const handleGroupClick = (label) => {
    if (sidebarCollapsed) {
      setSidebarCollapsed(false);
      expandGroup(label);
      return;
    }
    toggleGroup(label);
  };

  const isLeafActive = (path) => {
    if (path === '/') return location.pathname === '/';
    return location.pathname === path;
  };

  return (
    <>
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-20 bg-[#172b40]/35 md:hidden no-print"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Primary navigation"
        className={cn(
          'fixed inset-y-0 left-0 z-30 flex flex-col bg-[var(--erp-surface)] border-r border-[var(--erp-border)] transition-all duration-150 ease-out no-print',
          sidebarCollapsed ? 'md:w-[70px] md:px-2 md:py-4' : 'md:w-[264px] md:px-3 md:py-4',
          mobileMenuOpen
            ? 'w-[264px] px-3 py-4 translate-x-0 shadow-xl'
            : '-translate-x-full md:translate-x-0'
        )}
      >
        {/* Brand */}
        <div
          className={cn(
            'flex items-center gap-2.5 pb-4 shrink-0',
            sidebarCollapsed ? 'md:justify-center md:px-0' : 'px-2'
          )}
        >
          <span className="h-9 w-9 rounded-[9px] bg-[var(--erp-primary)] text-white grid place-items-center shrink-0 overflow-hidden">
            {profile?.logo ? (
              <img
                src={profile.logo}
                alt={profile.name || 'Company logo'}
                className="h-full w-full object-cover"
              />
            ) : (
              <ErpIcon name="fi-rr-truck-side" className="text-[18px]" />
            )}
          </span>
          <div className={cn('min-w-0', sidebarCollapsed && 'md:hidden')}>
            <div className="text-[14px] font-semibold tracking-tight text-[var(--erp-ink)] leading-tight truncate">
              {profile?.name || 'Mandi Dispatch'}
            </div>
            <div className="text-[10px] text-[var(--erp-muted)] leading-tight mt-0.5 truncate">
              {profile?.phone || 'Enterprise workspace'}
            </div>
          </div>
        </div>

        {/* Section label */}
        <div
          className={cn(
            'px-2.5 pt-1 pb-2 text-[10px] font-semibold tracking-[0.8px] text-[#84919a] shrink-0',
            sidebarCollapsed && 'md:hidden'
          )}
        >
          WORKSPACE
        </div>

        {/* Navigation tree */}
        <nav className="flex-1 min-h-0 overflow-y-auto pr-0.5 space-y-0.5">
          {NAV_TREE.map((node) => {
            if (!node.children) {
              const active = isLeafActive(node.path);
              return (
                <button
                  key={node.id}
                  type="button"
                  title={node.label}
                  onClick={() => handleLeafClick(node.path)}
                  className={cn(
                    'w-full flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 min-h-[38px] text-[12.5px] text-left transition-colors cursor-pointer',
                    sidebarCollapsed && 'md:justify-center md:px-0',
                    active
                      ? 'bg-[var(--erp-selection)] text-[var(--erp-primary-hover)] font-semibold'
                      : 'text-[#455560] hover:bg-[#eef3f8] hover:text-[var(--erp-ink)] font-normal'
                  )}
                >
                  <ErpIcon name={node.icon} />
                  <span className={cn('flex-1 truncate', sidebarCollapsed && 'md:hidden')}>
                    {node.label}
                  </span>
                </button>
              );
            }

            const isExpanded = Boolean(expandedGroups[node.label]);
            const hasActiveChild = node.children.some((c) => isLeafActive(c.path));

            return (
              <div key={node.id}>
                <button
                  type="button"
                  title={node.label}
                  aria-expanded={isExpanded}
                  onClick={() => handleGroupClick(node.label)}
                  className={cn(
                    'w-full flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 min-h-[38px] text-[12.5px] text-left transition-colors cursor-pointer',
                    sidebarCollapsed && 'md:justify-center md:px-0',
                    isExpanded || hasActiveChild
                      ? 'bg-[#f1f4f6] text-[var(--erp-primary-hover)] font-semibold'
                      : 'text-[#455560] hover:bg-[#eef3f8] hover:text-[var(--erp-ink)] font-normal'
                  )}
                >
                  <ErpIcon name={node.icon} />
                  <span className={cn('flex-1 truncate', sidebarCollapsed && 'md:hidden')}>
                    {node.label}
                  </span>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 text-[#83919a] shrink-0 transition-transform duration-150',
                      isExpanded && 'rotate-180',
                      sidebarCollapsed && 'md:hidden'
                    )}
                  />
                </button>

                {isExpanded && (
                  <div
                    className={cn(
                      'mt-1 mb-1.5 ml-4 pl-2 border-l border-[#d9e2ed] space-y-0.5',
                      sidebarCollapsed && 'md:hidden'
                    )}
                  >
                    {node.children.map((child) => {
                      const active = isLeafActive(child.path);
                      return (
                        <button
                          key={child.id}
                          type="button"
                          title={child.label}
                          onClick={() => handleLeafClick(child.path)}
                          className={cn(
                            'w-full flex items-center rounded-[6px] px-2.5 py-1.5 min-h-[33px] text-[12px] text-left transition-colors cursor-pointer',
                            active
                              ? 'bg-[var(--erp-selection)] text-[var(--erp-primary-hover)] font-semibold'
                              : 'text-[#455560] hover:bg-[#eef3f8] hover:text-[var(--erp-ink)] font-normal'
                          )}
                        >
                          <span className="truncate">{child.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Sidebar Footer: Logout */}
        <div
          className={cn(
            'shrink-0 border-t border-[var(--erp-border)] mt-2.5 pt-3 px-1.5',
            sidebarCollapsed && 'md:px-0'
          )}
        >
          <button
            type="button"
            disabled={loggingOut}
            onClick={async () => {
              if (logoutLock.current) return;
              logoutLock.current = true;
              setLoggingOut(true);
              try {
                await erpService.auth.logout();
              } catch (error) {
                if (error?.status !== 401) {
                  logoutLock.current = false;
                  setLoggingOut(false);
                  window.alert(error?.message || 'Logout failed. Please try again.');
                  return;
                }
              }
              // A new document discards stale mounted query observers and cached financial data.
              queryClient.clear();
              window.location.replace('/login');
            }}
            title="Logout"
            className={cn(
              'w-full flex items-center justify-center gap-2 rounded-[7px] px-3 py-2 text-[12px] font-semibold text-white bg-red-600 hover:bg-red-700 transition-colors cursor-pointer',
              sidebarCollapsed && 'md:px-0'
            )}
          >
            <LogOut className="h-4 w-4 shrink-0" />
            <span className={cn(sidebarCollapsed && 'md:hidden')}>Logout</span>
          </button>
        </div>
      </aside>
    </>
  );
}
