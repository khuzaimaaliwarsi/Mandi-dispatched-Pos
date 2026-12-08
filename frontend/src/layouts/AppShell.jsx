import { Outlet } from 'react-router-dom';
import { Sidebar } from './Sidebar';
import { Header } from './Header';
import { PageSearchDialog } from './PageSearchDialog';
import { HorizontalScrollDock } from '@/components/shared/HorizontalScrollDock';
import { PrintPortalHost } from '@/components/shared/PrintPortalHost';
import { useUiStore } from '@/store/uiStore';
import { cn } from '@/lib/utils';

export function AppShell() {
  const sidebarCollapsed = useUiStore((state) => state.sidebarCollapsed);

  return (
    <>
      <div
        id="app-screen-shell"
        className="min-h-screen bg-[var(--erp-canvas)] text-[var(--erp-ink)]"
      >
        <Sidebar />
        <div
          className={cn(
            'min-h-screen flex flex-col transition-[margin-left] duration-150 ease-out',
            sidebarCollapsed ? 'md:ml-[70px]' : 'md:ml-[264px]'
          )}
        >
          <Header />
          <main className="flex-1 w-full max-w-[1680px] mx-auto px-4 py-5 md:px-7 md:py-6 min-w-0">
            <Outlet />
          </main>
          <HorizontalScrollDock />
        </div>
        <PageSearchDialog />
      </div>
      <PrintPortalHost />
    </>
  );
}
