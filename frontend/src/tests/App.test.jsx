import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import App from '@/app/App';
import { useUiStore } from '@/store/uiStore';
import { WORKSPACE_STORAGE_KEY } from '@/services/mock/storage';
import { createEmptyWorkspace, seedDemoWorkspaceInStorage } from '@/tests/fixtures/demoData';

describe('Batch F03 App Shell, Navigation & Dashboard', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.pushState({}, '', '/');
    useUiStore.setState({
      sidebarCollapsed: false,
      mobileMenuOpen: false,
      pageSearchOpen: false,
    });
  });

  it('renders Dashboard KPIs, trip status, recent trips, and quick actions from demo data', async () => {
    seedDemoWorkspaceInStorage();
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Overview' }, { timeout: 10000 })
    ).toBeInTheDocument();
    expect(screen.getByText('Active trips')).toBeInTheDocument();
    expect(screen.getByText('Closed trips')).toBeInTheDocument();
    expect(screen.getByText('Warehouse book value')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'TRP-00001' })).toBeInTheDocument();
    expect(screen.getByText('Financial performance')).toBeInTheDocument();
  }, 15000);

  it('renders clean zero-data state when workspace is empty', async () => {
    window.localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(createEmptyWorkspace()));
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Overview' }, { timeout: 5000 })
    ).toBeInTheDocument();
    expect(screen.getByText('No trips registered yet')).toBeInTheDocument();
    expect(
      screen.getByText(/No recognized income or expense movements recorded/i)
    ).toBeInTheDocument();
  });

  it('navigates via nested sidebar menu and Ctrl+K page search', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: 'Overview' }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Registered Trips' }));
    expect(
      await screen.findByRole('heading', { name: 'Registered Trips' }, { timeout: 5000 })
    ).toBeInTheDocument();
    expect(document.getElementById('crumb')?.textContent).toBe('Business Trips / Registered Trips');

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const searchInput = screen.getByLabelText('Search navigation');
    fireEvent.change(searchInput, { target: { value: 'Trip Report' } });
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(
      await screen.findByRole('heading', { name: 'Trip Report' }, { timeout: 5000 })
    ).toBeInTheDocument();
  });

  it('renders NotFoundPage for unknown routes', async () => {
    window.history.pushState({}, '', '/unknown-route-xyz');
    render(<App />);
    expect(
      await screen.findByRole('heading', { name: 'Page not found' }, { timeout: 5000 })
    ).toBeInTheDocument();
  });
});
