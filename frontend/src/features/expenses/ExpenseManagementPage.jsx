import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { sumBy, toFixed2 } from '@/domain/money';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { LoadingState } from '@/components/shared/LoadingState';
import { AddCategoryDialog } from './AddCategoryDialog';
import { ReverseExpenseDialog } from './ReverseExpenseDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

export function ExpenseManagementPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: session } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: () => erpService.auth.me(),
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['expenses', 'categories'],
    queryFn: () => erpService.expenses.listCategories(),
  });

  const { data: liquidityAccounts = [] } = useQuery({
    queryKey: ['finance', 'liquidity'],
    queryFn: () => erpService.finance.listLiquidityAccounts(),
  });

  const [form, setForm] = useState({
    date: todayKarachi(),
    category: '',
    payee: '',
    amount: '',
    cashBankAccount: '',
    reference: '',
    narration: '',
  });
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const [filter, setFilter] = useState({
    from: '',
    to: todayKarachi(),
    category: '',
    account: '',
    search: '',
  });
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState(null);

  const activeCategory = form.category || categories[0]?.id || '';
  const activeAccount = form.cashBankAccount || liquidityAccounts[0]?.id || '';

  const { data: expenses = [], isLoading } = useQuery({
    queryKey: [
      'expenses',
      'list',
      filter.from,
      filter.to,
      filter.category,
      filter.account,
      filter.search,
    ],
    queryFn: () => erpService.expenses.list(filter),
  });

  const recordMutation = useMutation({
    mutationFn: (payload) => erpService.expenses.record(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setForm((p) => ({
        ...p,
        payee: '',
        amount: '',
        reference: '',
        narration: '',
      }));
      setFormError('');
    },
    onError: (err) => {
      setFormError(err.message || 'Unable to record expense.');
      if (err?.fieldErrors && typeof err.fieldErrors === 'object') {
        setFieldErrors(err.fieldErrors);
      }
    },
  });

  const handleRecordSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    const nextErrors = {};
    if (!form.date) nextErrors.effectiveDate = 'Date is required.';
    if (!activeCategory) nextErrors.categoryId = 'Category is required.';
    if (!activeAccount) nextErrors.cashBankAccountId = 'Cash / Bank Account is required.';
    const amt = Number(form.amount);
    if (!form.amount || !Number.isFinite(amt) || amt <= 0) {
      nextErrors.amount = 'Amount must be greater than 0.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      return;
    }
    setFieldErrors({});
    recordMutation.mutate({
      categoryId: activeCategory,
      cashBankAccountId: activeAccount,
      effectiveDate: form.date,
      payee: form.payee || '',
      amount: form.amount,
      reference: form.reference,
      narration: form.narration,
    });
  };

  const netTotal = useMemo(
    () => toFixed2(sumBy(expenses, (ex) => (ex.reversal ? 0 : ex.amount))),
    [expenses]
  );

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'id',
      header: 'Voucher',
      cell: ({ row }) => row.original.displayRef || row.original.id,
    },
    { accessorKey: 'category', header: 'Category' },
    {
      accessorKey: 'party',
      header: 'Payee',
      cell: ({ row }) => row.original.party || '—',
    },
    { accessorKey: 'method', header: 'Account' },
    {
      accessorKey: 'description',
      header: 'Narration',
      cell: ({ row }) => row.original.description || row.original.reference || '—',
    },
    {
      accessorKey: 'amount',
      header: 'Amount (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.amount} />,
    },
    {
      id: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusLabel status={row.original.reversal ? 'Voided' : 'Paid'} />,
    },
    {
      accessorKey: 'actor',
      header: 'Actor',
      cell: ({ row }) => row.original.actor || 'System',
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => {
        const ex = row.original;
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <Button size="sm" onClick={() => navigate(`/documents/expense/${ex.id}`)}>
              Voucher
            </Button>
            {!ex.reversal && (
              <Button size="sm" variant="destructive" onClick={() => setReverseTarget(ex)}>
                Reverse
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Expense Management"
        description="General business operating expenses only (separate from direct trip costs and stock purchases)."
        actions={
          <Button variant="default" onClick={() => setCatModalOpen(true)}>
            <Plus className="h-4 w-4" />
            <span>Add Category</span>
          </Button>
        }
      />

      <SectionPanel title="Record paid business expense">
        <form onSubmit={handleRecordSubmit} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="exp-date">Date *</Label>
              <Input
                id="exp-date"
                type="date"
                value={form.date}
                max={todayKarachi()}
                onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="exp-cat">Category *</Label>
              <div className="flex gap-1.5">
                <Select
                  id="exp-cat"
                  value={activeCategory}
                  onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
                  className="flex-1"
                >
                  {categories.map((c) => (
                    <option key={c.id || c} value={c.id || c}>
                      {c.name || c}
                    </option>
                  ))}
                </Select>
                <Button
                  type="button"
                  size="default"
                  onClick={() => setCatModalOpen(true)}
                  title="New category"
                >
                  <Plus className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <div>
              <Label htmlFor="exp-payee">Payee</Label>
              <Input
                id="exp-payee"
                value={form.payee}
                onChange={(e) => setForm((p) => ({ ...p, payee: e.target.value }))}
                placeholder="Vendor, landlord, staff..."
              />
            </div>
            <div>
              <Label htmlFor="exp-amt">Amount (PKR) *</Label>
              <Input
                id="exp-amt"
                type="number"
                min="0.01"
                step="0.01"
                value={form.amount}
                onChange={(e) => {
                  setForm((p) => ({ ...p, amount: e.target.value }));
                  setFieldErrors((fe) => ({ ...fe, amount: undefined }));
                }}
                className={fieldErrors.amount ? 'border-red-500' : ''}
                placeholder="0.00"
              />
              {fieldErrors.amount && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.amount}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="exp-acc">Cash / Bank Account *</Label>
              <Select
                id="exp-acc"
                value={activeAccount}
                onChange={(e) => {
                  setForm((p) => ({ ...p, cashBankAccount: e.target.value }));
                  setFieldErrors((fe) => ({ ...fe, cashBankAccountId: undefined }));
                }}
                className={fieldErrors.cashBankAccountId ? 'border-red-500' : ''}
              >
                <option value="">Select account...</option>
                {liquidityAccounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name || acc.label}
                  </option>
                ))}
              </Select>
              {fieldErrors.cashBankAccountId && (
                <p className="mt-1 text-[11px] text-red-600">{fieldErrors.cashBankAccountId}</p>
              )}
            </div>
            <div>
              <Label htmlFor="exp-ref">Reference</Label>
              <Input
                id="exp-ref"
                value={form.reference}
                onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
                placeholder="Bill / receipt ref"
              />
            </div>
            <div>
              <Label htmlFor="exp-desc">Narration</Label>
              <Input
                id="exp-desc"
                value={form.narration}
                onChange={(e) => setForm((p) => ({ ...p, narration: e.target.value }))}
                placeholder="Details of operating expense"
              />
            </div>
            <div>
              <Label htmlFor="exp-actor">Actor</Label>
              <Input id="exp-actor" value={session?.user?.displayName || ''} readOnly />
            </div>
          </div>

          {formError && (
            <p className="text-[12px] text-[var(--erp-danger)] font-medium">{formError}</p>
          )}

          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={recordMutation.isPending}>
              {recordMutation.isPending ? 'Recording...' : 'Record Expense Voucher'}
            </Button>
          </div>
        </form>
      </SectionPanel>

      <SectionPanel title="Expense history" bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter
            from={filter.from}
            to={filter.to}
            onChange={(r) => setFilter((p) => ({ ...p, ...r }))}
            showPresets={false}
          />
          <div className="w-[170px]">
            <Label htmlFor="ef-cat">Category</Label>
            <Select
              id="ef-cat"
              value={filter.category}
              onChange={(e) => setFilter((p) => ({ ...p, category: e.target.value }))}
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id || c} value={c.id || c}>
                  {c.name || c}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-[170px]">
            <Label htmlFor="ef-acc">Account</Label>
            <Select
              id="ef-acc"
              value={filter.account}
              onChange={(e) => setFilter((p) => ({ ...p, account: e.target.value }))}
            >
              <option value="">All accounts</option>
              {liquidityAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name || acc.label}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex-1 min-w-[180px]">
            <Label htmlFor="ef-search">Search</Label>
            <Input
              id="ef-search"
              value={filter.search}
              onChange={(e) => setFilter((p) => ({ ...p, search: e.target.value }))}
              placeholder="Voucher, payee, narration..."
            />
          </div>
        </FilterBar>

        {isLoading ? (
          <LoadingState label="Loading expense vouchers..." />
        ) : (
          <DataTable
            columns={columns}
            data={expenses}
            totalsRow={
              expenses.length
                ? {
                    date: 'Total (Active)',
                    amount: formatPkr(netTotal),
                  }
                : null
            }
            emptyTitle="No general business expenses recorded"
            scrollLabel="Expense history"
          />
        )}
      </SectionPanel>

      <AddCategoryDialog
        open={catModalOpen}
        onOpenChange={setCatModalOpen}
        onCreated={(cat) => setForm((p) => ({ ...p, category: cat.id }))}
      />

      <ReverseExpenseDialog
        key={reverseTarget?.id || 'rev'}
        expense={reverseTarget}
        open={Boolean(reverseTarget)}
        onOpenChange={(o) => !o && setReverseTarget(null)}
      />
    </div>
  );
}
