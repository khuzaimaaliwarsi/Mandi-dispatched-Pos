import { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { LoginPage } from '@/features/auth/LoginPage';
import { AppShell } from '@/layouts/AppShell';
import { ErrorBoundary } from '@/components/shared/ErrorBoundary';
import { LoadingState } from '@/components/shared/LoadingState';
import { NotFoundPage } from '@/components/shared/NotFoundPage';

const lazyPage = (loader, name) => lazy(() => loader().then((mod) => ({ default: mod[name] })));

const DashboardPage = lazyPage(() => import('@/features/dashboard/DashboardPage'), 'DashboardPage');
const AddTripPage = lazyPage(() => import('@/features/trips/AddTripPage'), 'AddTripPage');
const TripsListPage = lazyPage(() => import('@/features/trips/TripsListPage'), 'TripsListPage');
const ViewTripPage = lazyPage(() => import('@/features/trips/ViewTripPage'), 'ViewTripPage');
const SaafiBikriPage = lazyPage(
  () => import('@/features/saafi-bikri/SaafiBikriPage'),
  'SaafiBikriPage'
);
const StoreLedgerDirectory = lazyPage(() => import('@/features/stores/StoreLedgerPage'), 'StoreLedgerDirectory');
const StoreLedgerStatement = lazyPage(() => import('@/features/stores/StoreLedgerPage'), 'StoreLedgerStatement');
const BardanaInventoryPage = lazyPage(
  () => import('@/features/bardana/BardanaInventoryPage'),
  'BardanaInventoryPage'
);
const StockPurchasePage = lazyPage(
  () => import('@/features/bardana/StockPurchasePage'),
  'StockPurchasePage'
);
const StockMovementsPage = lazyPage(
  () => import('@/features/bardana/StockMovementsPage'),
  'StockMovementsPage'
);
const TripIssuesPage = lazyPage(
  () => import('@/features/bardana/TripIssuesPage'),
  'TripIssuesPage'
);
const PosSalesPage = lazyPage(() => import('@/features/bardana/PosSalesPage'), 'PosSalesPage');
const BardanaInvoicePage = lazyPage(
  () => import('@/features/bardana/BardanaInvoicePage'),
  'BardanaInvoicePage'
);
const PartyDirectoryPage = lazyPage(
  () => import('@/features/parties/PartyDirectoryPage'),
  'PartyDirectoryPage'
);
const PartyLedgerPage = lazyPage(
  () => import('@/features/parties/PartyLedgerPage'),
  'PartyLedgerPage'
);
const ChartOfAccountsPage = lazyPage(
  () => import('@/features/finance/ChartOfAccountsPage'),
  'ChartOfAccountsPage'
);
const CashBankAccountsPage = lazyPage(
  () => import('@/features/finance/CashBankAccountsPage'),
  'CashBankAccountsPage'
);
const CashAccountStatementPage = lazyPage(
  () => import('@/features/finance/CashAccountStatementPage'),
  'CashAccountStatementPage'
);
const CashBookPage = lazyPage(() => import('@/features/finance/CashBookPage'), 'CashBookPage');
const JournalVoucherPage = lazyPage(
  () => import('@/features/finance/JournalVoucherPage'),
  'JournalVoucherPage'
);
const TrialBalancePage = lazyPage(
  () => import('@/features/finance/TrialBalancePage'),
  'TrialBalancePage'
);
const BalanceSheetPage = lazyPage(
  () => import('@/features/finance/BalanceSheetPage'),
  'BalanceSheetPage'
);
const ExpenseManagementPage = lazyPage(
  () => import('@/features/expenses/ExpenseManagementPage'),
  'ExpenseManagementPage'
);
const IncomeExpensePage = lazyPage(
  () => import('@/features/reports/IncomeExpensePage'),
  'IncomeExpensePage'
);
const DetailedIncomePage = lazyPage(
  () => import('@/features/reports/DetailedIncomePage'),
  'DetailedIncomePage'
);
const DetailedExpensesPage = lazyPage(
  () => import('@/features/reports/DetailedExpensesPage'),
  'DetailedExpensesPage'
);
const OperatingPLPage = lazyPage(
  () => import('@/features/reports/OperatingPLPage'),
  'OperatingPLPage'
);
const GeneralLedgerPage = lazyPage(
  () => import('@/features/reports/GeneralLedgerPage'),
  'GeneralLedgerPage'
);
const BardanaStockReportPage = lazyPage(
  () => import('@/features/reports/BardanaStockReportPage'),
  'BardanaStockReportPage'
);
const TripReportPage = lazyPage(
  () => import('@/features/reports/TripReportPage'),
  'TripReportPage'
);
const RefundVoidReportPage = lazyPage(
  () => import('@/features/reports/RefundVoidReportPage'),
  'RefundVoidReportPage'
);
const SettingsPage = lazyPage(() => import('@/features/settings/SettingsPage'), 'SettingsPage');
const DocumentPreviewPage = lazyPage(
  () => import('@/features/documents/DocumentPreviewPage'),
  'DocumentPreviewPage'
);

function AuthGate({ children }) {
  const location = useLocation();
  const queryClient = useQueryClient();
  useEffect(() => {
    const recheckRestoredPage = (event) => {
      if (event.persisted && window.location.pathname !== '/login') {
        queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
      }
    };
    window.addEventListener('pageshow', recheckRestoredPage);
    return () => window.removeEventListener('pageshow', recheckRestoredPage);
  }, [queryClient]);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => erpService.auth.me(),
    retry: false,
  });

  if (isLoading) return <LoadingState label="Checking session..." />;
  if (isError || !data?.user) {
    if (location.pathname !== '/login') return <Navigate to="/login" replace />;
    return <LoginPage />;
  }
  return children;
}

export default function App() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: false,
          },
        },
      })
  );

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthGate>
            <Suspense fallback={<LoadingState label="Loading page..." />}>
              <Routes>
                <Route path="/login" element={<Navigate to="/" replace />} />
                <Route element={<AppShell />}>
                  <Route path="/" element={<DashboardPage />} />

                  {/* Business Trips */}
                  <Route path="/trips/new" element={<AddTripPage />} />
                  <Route path="/trips" element={<TripsListPage />} />
                  <Route path="/trips/:tripId" element={<ViewTripPage />} />
                  <Route path="/trips/:tripId/edit" element={<AddTripPage />} />
                  <Route path="/trips/:tripId/saafi-bikri" element={<SaafiBikriPage />} />

                  <Route path="/stores" element={<Navigate to="/ledgers/stores" replace />} />

                  {/* Bardana Management */}
                  <Route path="/bardana/inventory" element={<BardanaInventoryPage />} />
                  <Route path="/bardana/purchases" element={<StockPurchasePage />} />
                  <Route path="/bardana/movements" element={<StockMovementsPage />} />
                  <Route path="/bardana/trip-issues" element={<TripIssuesPage />} />
                  <Route path="/bardana/pos" element={<PosSalesPage />} />
                  <Route path="/bardana/invoices/:id" element={<BardanaInvoicePage />} />

                  {/* Ledgers */}
                  <Route path="/ledgers" element={<PartyDirectoryPage />} />
                  <Route path="/ledgers/stores" element={<StoreLedgerDirectory />} />
                  <Route path="/ledgers/stores/:storeId" element={<StoreLedgerStatement />} />
                  <Route path="/ledgers/type/:role" element={<PartyDirectoryPage />} />
                  <Route path="/ledgers/party/:partyId" element={<PartyLedgerPage />} />

                  {/* Accounts & Finance */}
                  <Route path="/finance/chart-of-accounts" element={<ChartOfAccountsPage />} />
                  <Route path="/finance/cash-bank" element={<CashBankAccountsPage />} />
                  <Route
                    path="/finance/cash-bank/:accountId"
                    element={<CashAccountStatementPage />}
                  />
                  <Route path="/finance/cash-book" element={<CashBookPage />} />
                  <Route path="/finance/journals" element={<JournalVoucherPage />} />
                  <Route path="/finance/trial-balance" element={<TrialBalancePage />} />
                  <Route path="/finance/balance-sheet" element={<BalanceSheetPage />} />

                  {/* Expense Management */}
                  <Route path="/expenses" element={<ExpenseManagementPage />} />

                  {/* Reports (8 approved reports, no KPI cards) */}
                  <Route path="/reports/income-expense" element={<IncomeExpensePage />} />
                  <Route path="/reports/detailed-income" element={<DetailedIncomePage />} />
                  <Route path="/reports/detailed-expenses" element={<DetailedExpensesPage />} />
                  <Route path="/reports/operating-pl" element={<OperatingPLPage />} />
                  <Route path="/reports/general-ledger" element={<GeneralLedgerPage />} />
                  <Route path="/reports/bardana-stock" element={<BardanaStockReportPage />} />
                  <Route path="/reports/trips" element={<TripReportPage />} />
                  <Route path="/reports/refunds" element={<RefundVoidReportPage />} />

                  {/* Settings & Contextual Documents */}
                  <Route path="/settings" element={<SettingsPage />} />
                  <Route path="/documents/:kind/:id" element={<DocumentPreviewPage />} />

                  <Route path="*" element={<NotFoundPage />} />
                </Route>
              </Routes>
            </Suspense>
          </AuthGate>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
