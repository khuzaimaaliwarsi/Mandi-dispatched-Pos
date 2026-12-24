import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

function ReconcileIssueDialog({ issue, open, onOpenChange }) {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [usedQty, setUsedQty] = useState('0');
  const [returnQty, setReturnQty] = useState('0');
  const [errorMsg, setErrorMsg] = useState('');

  const mutation = useMutation({
    mutationFn: (payload) => erpService.inventory.reconcileTripIssue(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onOpenChange(false);
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to reconcile trip issue.'),
  });

  if (!open || !issue) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    mutation.mutate({
      issueId: issue.id,
      effectiveDate: date,
      date,
      usedQty,
      returnQty,
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Reconcile Bardana — ${issue.tripDisplayRef || issue.tripCode || issue.tripId}`}
      subtitle={`${issue.itemName} · Pending at site: ${issue.pending} pcs`}
      className="max-w-[460px]"
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <Label htmlFor="rec-date">Reconciliation Date *</Label>
          <Input
            id="rec-date"
            type="date"
            value={date}
            min={issue.date}
            max={todayKarachi()}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="rec-used">Actually Consumed (pcs)</Label>
            <Input
              id="rec-used"
              type="number"
              min="0"
              max={issue.pending}
              step="1"
              value={usedQty}
              onChange={(e) => setUsedQty(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="rec-ret">Returned Unused (pcs)</Label>
            <Input
              id="rec-ret"
              type="number"
              min="0"
              max={issue.pending}
              step="1"
              value={returnQty}
              onChange={(e) => setReturnQty(e.target.value)}
            />
          </div>
        </div>

        {errorMsg && <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={mutation.isPending}>
            {mutation.isPending ? 'Saving...' : 'Save Reconciliation'}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function TripIssuesPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [issueForm, setIssueForm] = useState({
    tripId: '',
    itemId: '',
    date: todayKarachi(),
    qty: '',
  });
  const [formError, setFormError] = useState('');
  const [reconcileTarget, setReconcileTarget] = useState(null);

  const { data: trips = [] } = useQuery({
    queryKey: ['trips', 'list', '', '', '', ''],
    queryFn: () => erpService.trips.list({}),
  });

  const { data: items = [] } = useQuery({
    queryKey: ['inventory', 'itemsWithStock'],
    queryFn: () => erpService.inventory.listItemsWithStock(todayKarachi()),
  });

  const { data: issues = [], isLoading } = useQuery({
    queryKey: ['inventory', 'tripIssues', search],
    queryFn: () => erpService.inventory.listTripIssues({ search }),
  });

  const openTrips = trips.filter((t) => t.status !== 'Closed');

  const issueMutation = useMutation({
    mutationFn: (payload) => erpService.inventory.issueToTrip(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inventory'] });
      queryClient.invalidateQueries({ queryKey: ['trips'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setIssueForm((p) => ({ ...p, qty: '' }));
      setFormError('');
    },
    onError: (err) => setFormError(err.message || 'Unable to issue Bardana to trip.'),
  });

  const handleIssueSubmit = (e) => {
    e.preventDefault();
    setFormError('');
    issueMutation.mutate(issueForm);
  };

  const columns = [
    { accessorKey: 'date', header: 'Issue Date' },
    {
      accessorKey: 'tripDisplayRef',
      header: 'Trip ID',
      cell: ({ row }) => row.original.tripDisplayRef || row.original.tripCode || row.original.tripId,
    },
    { accessorKey: 'truck', header: 'Truck' },
    {
      accessorKey: 'tripStatus',
      header: 'Trip Status',
      cell: ({ row }) => <StatusLabel status={row.original.tripStatus} />,
    },
    { accessorKey: 'itemName', header: 'Bardana Item' },
    { accessorKey: 'sent', header: 'Issued', meta: { numeric: true } },
    { accessorKey: 'used', header: 'Consumed', meta: { numeric: true } },
    { accessorKey: 'back', header: 'Returned', meta: { numeric: true } },
    { accessorKey: 'pending', header: 'Pending', meta: { numeric: true } },
    {
      accessorKey: 'usedCost',
      header: 'Consumed Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.usedCost} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) =>
        row.original.pending > 0 && row.original.tripStatus !== 'Closed' ? (
          <Button size="sm" variant="primary" onClick={() => setReconcileTarget(row.original)}>
            Reconcile
          </Button>
        ) : (
          <span className="text-[var(--erp-muted)]">—</span>
        ),
    },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Trip Issue / Return"
        description="Issue warehouse Bardana to active trips and reconcile actual consumption vs. unused returns."
      />

      <SectionPanel title="Issue Bardana to trip">
        <form onSubmit={handleIssueSubmit} className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <Label htmlFor="ti-trip">Open Trip *</Label>
              <Select
                id="ti-trip"
                value={issueForm.tripId}
                onChange={(e) => setIssueForm((p) => ({ ...p, tripId: e.target.value }))}
              >
                <option value="">Select trip...</option>
                {openTrips.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.code || t.display_code || t.displayCode || 'Trip'} · {t.truck} ({t.status})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="ti-item">Bardana Item *</Label>
              <Select
                id="ti-item"
                value={issueForm.itemId}
                onChange={(e) => setIssueForm((p) => ({ ...p, itemId: e.target.value }))}
              >
                <option value="">Select item...</option>
                {items.map((it) => (
                  <option key={it.id} value={it.id}>
                    {it.name} ({it.availableQty} pcs avail)
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="ti-date">Issue Date *</Label>
              <Input
                id="ti-date"
                type="date"
                value={issueForm.date}
                max={todayKarachi()}
                onChange={(e) => setIssueForm((p) => ({ ...p, date: e.target.value }))}
              />
            </div>
            <div>
              <Label htmlFor="ti-qty">Quantity Issued (pcs) *</Label>
              <Input
                id="ti-qty"
                type="number"
                min="1"
                step="1"
                value={issueForm.qty}
                onChange={(e) => setIssueForm((p) => ({ ...p, qty: e.target.value }))}
              />
            </div>
          </div>

          {formError && (
            <p className="text-[12px] text-[var(--erp-danger)] font-medium">{formError}</p>
          )}

          <div className="flex justify-end">
            <Button type="submit" variant="primary" disabled={issueMutation.isPending}>
              {issueMutation.isPending ? 'Issuing...' : 'Issue to Trip'}
            </Button>
          </div>
        </form>
      </SectionPanel>

      <SectionPanel title="Trip issue & reconciliation history" bodyClassName="p-0">
        <FilterBar>
          <div className="flex-1 min-w-[220px]">
            <Label htmlFor="ti-search">Search by Trip ID / Item</Label>
            <Input
              id="ti-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="TRP-00002, Jute Bori..."
            />
          </div>
        </FilterBar>

        {isLoading ? (
          <div className="p-6 text-center text-[12px] text-[var(--erp-muted)]">
            Loading trip issues...
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={issues}
            emptyTitle="No Bardana trip issues found"
            scrollLabel="Trip issues"
          />
        )}
      </SectionPanel>

      <ReconcileIssueDialog
        key={reconcileTarget?.id || 'rec'}
        issue={reconcileTarget}
        open={Boolean(reconcileTarget)}
        onOpenChange={(o) => !o && setReconcileTarget(null)}
      />
    </div>
  );
}
