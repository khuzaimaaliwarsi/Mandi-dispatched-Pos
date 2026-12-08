import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { PageHeader } from './PageHeader';
import { SectionPanel } from './SectionPanel';
import { FilterBar } from './FilterBar';
import { DateRangeFilter } from './DateRangeFilter';
import { todayKarachi } from '@/lib/dates';
import { DataTable } from './DataTable';
import { StatusLabel } from './StatusLabel';
import { MoneyCell } from './MoneyCell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ConfirmAction } from './ConfirmAction';

const SAMPLE_PREVIEW_COLUMNS = [
  { accessorKey: 'ref', header: 'Reference' },
  { accessorKey: 'date', header: 'Effective date' },
  { accessorKey: 'party', header: 'Party / account' },
  { accessorKey: 'particulars', header: 'Particulars' },
  {
    accessorKey: 'status',
    header: 'Status',
    cell: ({ row }) => <StatusLabel status={row.original.status} />,
  },
  {
    accessorKey: 'booked',
    header: 'Booked (PKR)',
    meta: { numeric: true },
    cell: ({ row }) => <MoneyCell value={row.original.booked} />,
  },
  {
    accessorKey: 'settled',
    header: 'Settled (PKR)',
    meta: { numeric: true },
    cell: ({ row }) => <MoneyCell value={row.original.settled} />,
  },
  {
    accessorKey: 'due',
    header: 'Due (PKR)',
    meta: { numeric: true },
    cell: ({ row }) => <MoneyCell value={row.original.due} />,
  },
];

export function WipModulePage({ title, description, batch, isReport = false }) {
  const params = useParams();
  const [dateRange, setDateRange] = useState({ from: '', to: todayKarachi() });
  const [search, setSearch] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);

  const paramSummary = Object.entries(params)
    .map(([k, v]) => `${k}: ${v}`)
    .join(' · ');

  return (
    <div>
      <PageHeader
        title={title}
        description={paramSummary ? `${description} (${paramSummary})` : description}
        actions={
          <>
            <StatusLabel status={`Scheduled: ${batch}`} />
            <Button variant="primary" size="default" onClick={() => setConfirmOpen(true)}>
              Preview Dialog
            </Button>
          </>
        }
      />

      <SectionPanel
        title={isReport ? `${title} — Report Shell` : `${title} — Module Shell`}
        subtitle="Work in progress · Route and shared statement primitives verified in Batch F02"
        bodyClassName="p-0"
      >
        <FilterBar>
          <DateRangeFilter from={dateRange.from} to={dateRange.to} onChange={setDateRange} />
          <div className="flex-1 min-w-[200px]">
            <Label htmlFor="wip-search">Search</Label>
            <Input
              id="wip-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter records..."
            />
          </div>
        </FilterBar>

        <div className="p-4">
          <DataTable
            columns={SAMPLE_PREVIEW_COLUMNS}
            data={[]}
            emptyTitle={`${title} will be implemented in ${batch}`}
            emptyDescription="No live or mock records are attached yet. Navigation, filters, date presets, and responsive table layout are active."
            scrollLabel={title}
          />
        </div>
      </SectionPanel>

      <ConfirmAction
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`${title} — Batch ${batch}`}
        message={`This route is wired to the shared AppShell and dialog system. Full business logic and mock service integration for ${title} will be delivered in ${batch}.`}
        confirmLabel="OK"
        onConfirm={() => setConfirmOpen(false)}
      />
    </div>
  );
}
