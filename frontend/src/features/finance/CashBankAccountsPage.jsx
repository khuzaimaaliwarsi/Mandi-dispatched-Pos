import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { sumBy, toFixed2 } from '@/domain/money';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

function AddLiquidityDialog({ open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    kind: 'Bank',
    name: '',
    bank: '',
    number: '',
    date: todayKarachi(),
    amount: '0.00',
  });
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) => erpService.finance.createLiquidityAccount(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(
      err.fieldErrors ? Object.entries(err.fieldErrors).map(([key, value]) => `${key}: ${value}`).join('; ') : err.message || 'Unable to add account.'
    ),
  });

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate(form);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add cash / bank account"
      subtitle="Opening cash & bank balances offset to Opening Equity."
      className="max-w-[520px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="al-kind">Account Type *</Label>
            <Select
              id="al-kind"
              value={form.kind}
              onChange={(e) => setForm((p) => ({ ...p, kind: e.target.value }))}
            >
              <option value="Cash">Cash</option>
              <option value="Bank">Bank</option>
              
            </Select>
          </div>
          <div>
            <Label htmlFor="al-name">Account Name *</Label>
            <Input
              required
              id="al-name"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g. HBL Main, Petty Cash"
            />
          </div>
          <div>
            <Label htmlFor="al-bank">Bank / Branch</Label>
            <Input
              id="al-bank"
              value={form.bank}
              onChange={(e) => setForm((p) => ({ ...p, bank: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="al-num">Account Number / IBAN</Label>
            <Input
              id="al-num"
              value={form.number}
              onChange={(e) => setForm((p) => ({ ...p, number: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="al-date">Opening Date *</Label>
            <Input
              required
              id="al-date"
              type="date"
              value={form.date}
              max={todayKarachi()}
              onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
            />
          </div>
          <div>
            <Label htmlFor="al-amt">Opening Balance (PKR)</Label>
            <Input
              id="al-amt"
              type="number"
              min="0"
              step="0.01"
              value={form.amount}
              onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
            />
          </div>
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Account'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function TransferFundsDialog({ accounts = [], open, onOpenChange }) {
  const queryClient = useQueryClient();
  const named = accounts.filter((a) => !a.isLegacy && a.active !== false);
  const [form, setForm] = useState({
    date: todayKarachi(),
    fromAccount: named[0]?.id || '',
    toAccount: named[1]?.id || '',
    amount: '',
    reference: '',
  });
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) => erpService.finance.transfer(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(
      err.fieldErrors ? Object.entries(err.fieldErrors).map(([key, value]) => `${key}: ${value}`).join('; ') : err.message || 'Unable to complete transfer.'
    ),
  });

  if (!open) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate(form);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Cash / bank transfer"
      subtitle="Internal transfer between liquidity accounts (no P&L impact)."
      className="max-w-[500px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <Label htmlFor="tr-date">Transfer Date *</Label>
          <Input
            required
            id="tr-date"
            type="date"
            value={form.date}
            max={todayKarachi()}
            onChange={(e) => setForm((p) => ({ ...p, date: e.target.value }))}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label htmlFor="tr-from">From Account *</Label>
            <Select
              required
              id="tr-from"
              value={form.fromAccount}
              onChange={(e) => setForm((p) => ({ ...p, fromAccount: e.target.value }))}
            >
              <option value="">Select source...</option>
              {named.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} (Rs. {formatPkr(a.currentBalance)})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="tr-to">To Account *</Label>
            <Select
              required
              id="tr-to"
              value={form.toAccount}
              onChange={(e) => setForm((p) => ({ ...p, toAccount: e.target.value }))}
            >
              <option value="">Select destination...</option>
              {named.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div>
          <Label htmlFor="tr-amt">Amount (PKR) *</Label>
          <Input
            required
            id="tr-amt"
            type="number"
            min="0.01"
            step="0.01"
            value={form.amount}
            onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
            placeholder="0.00"
          />
        </div>
        <div>
          <Label htmlFor="tr-ref">Reference / Slip No.</Label>
          <Input
            id="tr-ref"
            value={form.reference}
            onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
            placeholder="Deposit slip or transfer ref"
          />
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Transferring...' : 'Post Transfer'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function CashBankAccountsPage() {
  const navigate = useNavigate();
  const [addOpen, setAddOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  const { data: accounts = [], isLoading } = useQuery({
    queryKey: ['finance', 'cashBankDetails'],
    queryFn: () => erpService.finance.listCashBankDetails(todayKarachi()),
  });

  const columns = [
    {
      accessorKey: 'label',
      header: 'Account',
      cell: ({ row }) => (
        <span className="font-medium">
          {row.original.label}
          {row.original.isLegacy ? ' (legacy / unassigned)' : ''}
        </span>
      ),
    },
    { accessorKey: 'bank', header: 'Bank / branch' },
    { accessorKey: 'number', header: 'Account / IBAN' },
    {
      accessorKey: 'openingBalance',
      header: 'Opening balance',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.openingBalance} />,
    },
    {
      accessorKey: 'currentBalance',
      header: 'Current balance',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.currentBalance} />,
    },
    {
      id: 'actions',
      header: 'Action',
      cell: ({ row }) => (
        <Button
          size="sm"
          variant="primary"
          onClick={() => navigate(`/finance/cash-bank/${encodeURIComponent(row.original.id)}`)}
        >
          View ledger
        </Button>
      ),
    },
  ];

  const totals = {
    label: 'Total Liquidity',
    openingBalance: formatPkr(toFixed2(sumBy(accounts, (a) => a.openingBalance))),
    currentBalance: formatPkr(toFixed2(sumBy(accounts, (a) => a.currentBalance))),
  };

  return (
    <div>
      <PageHeader
        title="Cash & Bank Accounts"
        description="Named liquidity accounts, opening balances, and internal transfers."
        actions={
          <>
            <Button
              variant="default"
              disabled={accounts.filter((a) => !a.isLegacy && a.active !== false).length < 2}
              onClick={() => setTransferOpen(true)}
            >
              <ArrowLeftRight className="h-4 w-4" />
              <span>Transfer funds</span>
            </Button>
            <Button variant="primary" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4" />
              <span>Add account</span>
            </Button>
          </>
        }
      />

      <SectionPanel bodyClassName="p-0">
        {isLoading ? (
          <LoadingState label="Loading cash & bank accounts..." />
        ) : (
          <DataTable
            columns={columns}
            data={accounts}
            totalsRow={accounts.length ? totals : null}
            emptyTitle="No cash or bank accounts configured"
            emptyDescription="Click Add account to configure your first Cash or Bank account."
            scrollLabel="Cash & Bank accounts"
          />
        )}
      </SectionPanel>

      <AddLiquidityDialog open={addOpen} onOpenChange={setAddOpen} />
      <TransferFundsDialog
        key={accounts.length}
        accounts={accounts}
        open={transferOpen}
        onOpenChange={setTransferOpen}
      />
    </div>
  );
}
