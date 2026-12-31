import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { erpService } from '@/services';
import { D, sumBy, toFixed2 } from '@/domain/money';
import { registeredTripRoute, registeredTripsCostTotal } from '@/domain/registeredTripsPresentation.mjs';
import { calcPurchaseLine, canStartTrip } from '@/domain/trips';
import { getTripListLoad } from '@/domain/tripListLoad.mjs';
import { formatKg } from '@/domain/storeLedger.mjs';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { FilterBar } from '@/components/shared/FilterBar';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { DataTable } from '@/components/shared/DataTable';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { StartTripDialog } from './StartTripDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';

export function TripsListPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [status, setStatus] = useState(searchParams.get('status') || '');
  const [dateRange, setDateRange] = useState({
    from: searchParams.get('from') || '',
    to: searchParams.get('to') || '',
  });
  const [dispatchTarget, setDispatchTarget] = useState(null);

  const { data: trips = [], isLoading } = useQuery({
    queryKey: ['trips', 'list', search, status, dateRange.from, dateRange.to],
    queryFn: () =>
      erpService.trips.list({
        search,
        status,
        from: dateRange.from,
        to: dateRange.to,
      }),
  });

  const handleStatusChange = (val) => {
    setStatus(val);
    const next = new URLSearchParams(searchParams);
    if (val) next.set('status', val);
    else next.delete('status');
    setSearchParams(next, { replace: true });
  };

  const totals = useMemo(() => {
    return {
      id: 'Total (net)',
      tripCost: formatPkr(registeredTripsCostTotal(trips)),
      netSaafiBikri: formatPkr(toFixed2(sumBy(trips, (t) => t.totals.netSaafiBikri))),
      tripPayable: formatPkr(toFixed2(sumBy(trips, (t) => t.totals.tripPayable))),
      tripReceivable: formatPkr(toFixed2(sumBy(trips, (t) => t.totals.tripReceivable))),
    };
  }, [trips]);

  const columns = [
    {
      accessorKey: 'id',
      header: 'Trip ID',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => navigate(`/trips/${row.original.id}`)}
          className="whitespace-nowrap font-semibold text-[var(--erp-primary)] hover:underline cursor-pointer"
          title={row.original.code || row.original.display_code || row.original.id}
        >
          {row.original.code || row.original.display_code || row.original.id}
        </button>
      ),
    },
    { accessorKey: 'truck', header: 'Truck No', meta: { nowrap: true } },
    {
      id: 'lotNumber', header: 'Lot No',
      cell: ({ row }) => {
        const t = row.original;
        const values = t.storeDispatch ? [t.storeDispatch.lotNumber] : (t.goods || []).map(g => g.lotNumber || g.lot_number);
        return [...new Set(values.filter(Boolean))].join(', ') || '—';
      }
    },
    {
      id: 'variety', header: 'Variety',
      cell: ({ row }) => {
        const t = row.original;
        const values = t.storeDispatch ? [t.storeDispatch.variety] : (t.goods || []).map(g => g.variety);
        return [...new Set(values.filter(Boolean))].join(', ') || '—';
      }
    },
    { accessorKey: 'date', header: 'Registered' },
    {
      id: 'loadedQty',
      header: 'Loaded / Store Qty',
      meta: { nowrap: true },
      cell: ({ row }) => {
        const trip = row.original;
        if (trip.status === 'At Store') {
          const available = trip.storeAvailableKg;
          if (available == null || available === '' || !Number.isFinite(Number(available))) return '—';
          const bags = trip.storeAvailableBags;
          return (
            <div className="font-medium whitespace-nowrap">
              {bags == null ? 'Bags unconfirmed' : `${Number(bags).toLocaleString('en-PK')} Bags (actual)`}
              <div className="text-[11px] text-[var(--erp-muted)]">
                {formatKg(available)} in store
              </div>
            </div>
          );
        }
        const load = getTripListLoad(trip);
        if (!load) return '—';
        const actualBags = trip.dispatch_load?.bagCount;
        const hasActualBags = !trip.storeDispatch && actualBags != null && Number(actualBags) > 0;
        const dispatchedKg =
          trip.storeDispatch?.dispatchedWeightKg ??
          (hasActualBags ? sumBy(trip.goods || [], (g) => g.weight_kg || calcPurchaseLine(g).weightKg) : null);
        return (
          <div title={`${load.exactQuantity} × ${load.unitName}`}>
            <div className="font-medium">
              {hasActualBags ? `${Number(actualBags).toLocaleString('en-PK')} Bags (actual)` : load.text}
            </div>
            {dispatchedKg != null && Number.isFinite(Number(dispatchedKg)) && Number(dispatchedKg) > 0 && (
              <div className="text-[11px] text-[var(--erp-muted)]">
                {formatKg(dispatchedKg)} dispatched
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'routeLocation',
      header: 'Route / Position',
      cell: ({ row }) => {
        const t = row.original;
        return (
          <div>
            <div className="font-medium whitespace-nowrap">
              {registeredTripRoute(t)}
            </div>
            {t.status === 'At Store' && t.storeName && (
              <div className="text-[11px] text-[var(--erp-muted)]">Store: {t.storeName} - Remaining {formatKg(t.storeAvailableKg || 0)}</div>
            )}
            {t.dispatchDate && (
              <div className="text-[11px] text-[var(--erp-muted)]">
                Dispatched: {t.dispatchDate}
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: 'rd',
      header: 'RD',
      meta: { nowrap: true },
      cell: ({ row }) => row.original.rdAllocations?.length
        ? row.original.rdAllocations.map(rd => <div key={rd.rdPartyId}>{rd.name || 'RD'} · {rd.bagCount != null ? rd.bagCount + ' bags · ' : ''}{formatKg(rd.quantityKg)}</div>)
        : row.original.rd?.name || '—',
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusLabel status={row.original.status} />,
    },
    {
      id: 'tripCost',
      header: 'Trip Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.totals.tripCost} />,
    },
    {
      id: 'netSaafiBikri',
      header: 'Saafi Bikri',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.totals.netSaafiBikri} />,
    },
    {
      id: 'tripPayable',
      header: 'Payable',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.totals.tripPayable} />,
    },
    {
      id: 'tripReceivable',
      header: 'Receivable',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.totals.tripReceivable} />,
    },
    {
      id: 'actions',
      header: 'Actions',
      cell: ({ row }) => {
        const t = row.original;
        return (
          <div className="flex items-center gap-1.5 whitespace-nowrap">
            <Button size="sm" onClick={() => navigate(`/trips/${t.id}`)}>
              View Trip
            </Button>
            {canStartTrip(t) && (t.status !== 'At Store' || Number(t.storeAvailableKg) > 0) && (
              <Button size="sm" variant="primary" onClick={() => setDispatchTarget(t)}>
                Start Trip
              </Button>
            )}
            {(t.status === 'Dispatched' || t.status === 'Arrived') && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => navigate(`/trips/${t.id}/saafi-bikri`)}
              >
                Saafi Bikri
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div>
      <PageHeader
        title="Registered Trips"
        description="Search and manage commodity dispatch trips, departure status, and balances."
        actions={
          <Button variant="primary" onClick={() => navigate('/trips/new')}>
            <Plus className="h-4 w-4" />
            <span>Add Trip</span>
          </Button>
        }
      />

      <SectionPanel bodyClassName="p-0">
        <FilterBar>
          <DateRangeFilter
            from={dateRange.from}
            to={dateRange.to}
            onChange={setDateRange}
            showPresets={false}
          />
          <div className="w-[160px]">
            <Label htmlFor="trips-status-filter">Status</Label>
            <Select
              id="trips-status-filter"
              value={status}
              onChange={(e) => handleStatusChange(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="Open">Open</option>
              <option value="At Store">At Store</option>
              <option value="Dispatched">Dispatched</option>
              <option value="Arrived">Arrived</option>
              <option value="Closed">Closed</option>
            </Select>
          </div>
          <div className="flex-1 min-w-[210px]">
            <Label htmlFor="trips-search-input">Search</Label>
            <Input
              id="trips-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Trip ID, truck, supplier, RD, route..."
            />
          </div>
        </FilterBar>

        {isLoading ? (
          <LoadingState label="Loading trips..." />
        ) : (
          <DataTable
            columns={columns}
            data={trips}
            totalsRow={trips.length ? totals : null}
            getRowId={(row) => row.id}
            emptyTitle="No matching trips"
            emptyDescription="Adjust your filters or click Add Trip to register a new trip."
            scrollLabel="Registered trips"
          />
        )}
        {!isLoading && trips.length > 0 && (
          <p className="px-3 pb-2 text-[11px] text-[var(--erp-muted)]">
            Total Trip Cost counts a store purchase and its allocated truck costs only once when both appear in this list. Individual Trip costs and supplier payables remain unchanged.
          </p>
        )}
      </SectionPanel>

      <StartTripDialog
        trip={dispatchTarget}
        open={Boolean(dispatchTarget)}
        onOpenChange={(open) => {
          if (!open) setDispatchTarget(null);
        }}
      />
    </div>
  );
}
