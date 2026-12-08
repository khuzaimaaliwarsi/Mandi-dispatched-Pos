import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Plus } from 'lucide-react';
import { erpService } from '@/services';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { DataTable } from '@/components/shared/DataTable';
import { StatusLabel } from '@/components/shared/StatusLabel';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { LoadingState } from '@/components/shared/LoadingState';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { Button } from '@/components/ui/button';
import { formatPkr } from '@/lib/formatters';

function KpiCard({ title, value, subtitle, icon, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col text-left p-4 rounded-[8px] border border-[var(--erp-border)] bg-[var(--erp-surface)] shadow-[var(--erp-shadow-sm)] hover:border-[#9eb9d8] hover:bg-[#fcfdff] transition-colors cursor-pointer min-w-0"
    >
      <div className="flex items-center justify-between gap-2 w-full text-[12px] font-medium text-[var(--erp-muted)]">
        <span className="truncate">{title}</span>
        <span className="h-6 w-6 rounded-[6px] bg-[#f3f6f8] text-[var(--erp-primary)] grid place-items-center shrink-0">
          <ErpIcon name={icon} className="text-[13px]" />
        </span>
      </div>
      <strong className="mt-2.5 mb-1 text-[21px] font-semibold tracking-tight text-[var(--erp-ink)] leading-snug tabular-nums break-words">
        {value}
      </strong>
      <small className="text-[11px] text-[#84919a]">{subtitle}</small>
    </button>
  );
}

function ProgressCard({ title, data, actionLabel, settledLabel, onAction, asOfDate }) {
  const pct = data?.percent ?? 0;
  return (
    <SectionPanel title={title} subtitle={`Party settlements through ${asOfDate}` } className="mb-0">
      <div className="flex justify-center my-3">
        <div
          className="h-[126px] w-[126px] rounded-full grid place-items-center"
          style={{
            background: `conic-gradient(var(--erp-primary) ${pct}%, #e8eef5 ${pct}%)`,
          }}
        >
          <div className="h-[98px] w-[98px] rounded-full bg-[var(--erp-surface)] grid place-content-center text-center">
            <strong className="text-[22px] font-semibold tabular-nums text-[var(--erp-ink)]">
              {Math.round(pct)}%
            </strong>
            <small className="text-[10.5px] text-[var(--erp-muted)]">Settled</small>
          </div>
        </div>
      </div>

      <div className="space-y-1.5 text-[12px] mt-3">
        <div className="flex items-center justify-between">
          <span className="text-[var(--erp-muted)]">{settledLabel}</span>
          <b className="tabular-nums font-semibold">Rs. {formatPkr(data?.settled)}</b>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[var(--erp-muted)]">Remaining</span>
          <b className="tabular-nums font-semibold">Rs. {formatPkr(data?.remaining)}</b>
        </div>
      </div>

      <Button
        variant="default"
        size="sm"
        onClick={onAction}
        className="w-full justify-between mt-4"
      >
        <span>{actionLabel}</span>
        <ArrowRight className="h-3.5 w-3.5" />
      </Button>
    </SectionPanel>
  );
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['dashboard', 'metrics'],
    queryFn: () => erpService.dashboard.getMetrics(),
  });

  if (isError) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        {error?.message || 'Failed to load workspace overview.'}
      </div>
    );
  }

  if (isLoading || !data) {
    return <LoadingState label="Loading workspace overview..." />;
  }

  const { metrics } = data;
  const asOfDate = metrics.asOfDate;
  const {
    kpis,
    trend6Months,
    totalTripsCount,
    statusBreakdown,
    paymentProgress,
    collectionProgress,
    alerts,
    recentTrips,
  } = metrics;

  const hasTrendData = trend6Months.some((m) => m.income !== 0 || m.expense !== 0);

  let ringPos = 0;
  const ringStops = statusBreakdown.map((item) => {
    const start = ringPos;
    const slice = totalTripsCount > 0 ? (item.count / totalTripsCount) * 100 : 0;
    ringPos += slice;
    return `${item.color} ${start}% ${ringPos}%`;
  });

  const recentColumns = [
    {
      accessorKey: 'displayRef',
      header: 'Trip ID',
      cell: ({ row }) => (
        <button
          type="button"
          onClick={() => navigate(`/trips/${row.original.id}`)}
          className="font-semibold text-[var(--erp-primary)] hover:underline cursor-pointer"
        >
          {row.original.displayRef || "Reference unavailable"}
        </button>
      ),
    },
    { accessorKey: 'truck', header: 'Truck' },
    { accessorKey: 'route', header: 'Route' },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => <StatusLabel status={row.original.status} />,
    },
    {
      accessorKey: 'tripCost',
      header: 'Trip Cost',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.tripCost} />,
    },
    {
      accessorKey: 'netSaafiBikri',
      header: 'Saafi Bikri',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.netSaafiBikri} />,
    },
  ];

  const quickActions = [
    { label: 'New trip', icon: 'fi-rr-truck-side', to: '/trips/new' },
    { label: 'Party ledgers', icon: 'fi-rr-book-alt', to: '/ledgers' },
    { label: 'Inventory purchase', icon: 'fi-rr-box-open', to: '/bardana/purchases' },
    { label: 'POS & sales', icon: 'fi-rr-shopping-cart', to: '/bardana/pos' },
    { label: 'Business expense', icon: 'fi-rr-receipt', to: '/expenses' },
    { label: 'Cash & bank', icon: 'fi-rr-bank', to: '/finance/cash-bank' },
    { label: 'Trial balance', icon: 'fi-rr-calculator', to: '/finance/trial-balance' },
    { label: 'Income & expense', icon: 'fi-rr-chart-histogram', to: '/reports/income-expense' },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Overview"
        description={`Financial figures through ${asOfDate} (Karachi) · trip statuses reflect current operations.`}
        actions={
          <>
            <Button variant="default" onClick={() => navigate('/reports/income-expense')}>
              <ErpIcon name="fi-rr-chart-histogram" />
              <span>Monthly report</span>
            </Button>
            <Button variant="primary" onClick={() => navigate('/trips/new')}>
              <Plus className="h-4 w-4" />
              <span>New Trip</span>
            </Button>
          </>
        }
      />

      {/* 8 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiCard
          title="Active trips"
          value={String(kpis.activeTripsCount)}
          subtitle="Open, at store, dispatched & arrived"
          icon="fi-rr-truck-side"
          onClick={() => navigate('/trips')}
        />
        <KpiCard
          title="Closed trips"
          value={String(kpis.closedTripsCount)}
          subtitle="Completed business trips"
          icon="fi-rr-check-circle"
          onClick={() => navigate('/trips?status=Closed')}
        />
        <KpiCard
          title="Party payables"
          value={`Rs. ${formatPkr(kpis.partyPayables)}`}
          subtitle="Remaining supplier & expense balances"
          icon="fi-rr-arrow-up-right"
          onClick={() => navigate('/ledgers')}
        />
        <KpiCard
          title="Party receivables"
          value={`Rs. ${formatPkr(kpis.partyReceivables)}`}
          subtitle="Remaining RD & client balances"
          icon="fi-rr-arrow-down-left"
          onClick={() => navigate('/ledgers')}
        />
        <KpiCard
          title="Recorded cash & bank"
          value={`Rs. ${formatPkr(kpis.liquidityTotal)}`}
          subtitle="All recorded liquidity accounts"
          icon="fi-rr-bank"
          onClick={() => navigate('/finance/cash-bank')}
        />
        <KpiCard
          title="Warehouse book value"
          value={`Rs. ${formatPkr(kpis.warehouseBookValue)}`}
          subtitle="Bardana inventory asset value"
          icon="fi-rr-box-open"
          onClick={() => navigate('/bardana/inventory')}
        />
        <KpiCard
          title="Trip work in progress"
          value={`Rs. ${formatPkr(kpis.tripWipValue)}`}
          subtitle="Unrecognized open trip costs"
          icon="fi-rr-time-forward"
          onClick={() => navigate('/reports/trips')}
        />
        <KpiCard
          title="Recorded profit / loss"
          value={`Rs. ${formatPkr(kpis.recognizedProfit)}`}
          subtitle="Recognized income less expenses"
          icon="fi-rr-chart-histogram"
          onClick={() => navigate('/reports/operating-pl')}
        />
      </div>

      {/* Row 2: 6-Month Financial Trend + Trip Status */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7">
          <SectionPanel
            title="Financial performance"
            subtitle={`Last six months · recognized amounts through ${asOfDate}`}
            className="mb-0 h-full"
            actions={
              <Button size="sm" onClick={() => navigate('/reports/operating-pl')}>
                <span>View report</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            }
          >
            {hasTrendData ? (
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trend6Months} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5eaec" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(v) =>
                        Math.abs(v) >= 1_000_000
                          ? `${(v / 1_000_000).toFixed(1)}m`
                          : Math.abs(v) >= 1_000
                            ? `${Number((v / 1_000).toFixed(2))}k`
                            : String(v)
                      }
                    />
                    <Tooltip
                      formatter={(val) => `Rs. ${formatPkr(val)}`}
                      contentStyle={{
                        fontSize: '12px',
                        borderRadius: '6px',
                        borderColor: '#d7e0ea',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar
                      dataKey="income"
                      name="Recognized income"
                      fill="#3569A8"
                      radius={[3, 3, 0, 0]}
                    />
                    <Bar
                      dataKey="expense"
                      name="Recognized expenses"
                      fill="#94A3B8"
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-[220px] flex items-center justify-center text-[12px] text-[var(--erp-muted)]">
                No recognized income or expense movements recorded in the last six months.
              </div>
            )}
            {trend6Months.length > 0 && (
              <p className="mt-2 text-[12px] text-[var(--erp-muted)]">
                {trend6Months.at(-1).label} through {asOfDate}: Income Rs. {formatPkr(trend6Months.at(-1).income)} · Expenses Rs. {formatPkr(trend6Months.at(-1).expense)}
              </p>
            )}
          </SectionPanel>
        </div>

        <div className="lg:col-span-5">
          <SectionPanel
            title="Trip status"
            subtitle="Click a status to open matching trips"
            className="mb-0 h-full"
          >
            <div className="flex flex-wrap items-center justify-center gap-6 py-2">
              <div
                className="h-[136px] w-[136px] rounded-full grid place-items-center shrink-0"
                style={{
                  background:
                    totalTripsCount > 0 ? `conic-gradient(${ringStops.join(', ')})` : '#e8eef5',
                }}
              >
                <div className="h-[104px] w-[104px] rounded-full bg-[var(--erp-surface)] grid place-content-center text-center">
                  <strong className="text-[26px] font-semibold tabular-nums text-[var(--erp-ink)]">
                    {totalTripsCount}
                  </strong>
                  <small className="text-[10.5px] text-[var(--erp-muted)]">Total trips</small>
                </div>
              </div>

              <div className="flex-1 min-w-[140px] max-w-[220px] space-y-1">
                {statusBreakdown.map((item) => (
                  <button
                    key={item.status}
                    type="button"
                    onClick={() => navigate(`/trips?status=${encodeURIComponent(item.status)}`)}
                    className="w-full flex items-center justify-between px-2 py-1.5 rounded-[5px] text-[12px] hover:bg-[#f3f6f8] transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2 text-[var(--erp-ink)]">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span>{item.status}</span>
                    </span>
                    <b className="tabular-nums font-semibold">{item.count}</b>
                  </button>
                ))}
              </div>
            </div>
          </SectionPanel>
        </div>
      </div>

      {/* Row 3: Payment Progress + Collection Progress + Attention Required */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <ProgressCard
          asOfDate={asOfDate}
          title="Payment progress"
          data={paymentProgress}
          settledLabel="Paid"
          actionLabel="View payables"
          onAction={() => navigate('/ledgers')}
        />
        <ProgressCard
          asOfDate={asOfDate}
          title="Collection progress"
          data={collectionProgress}
          settledLabel="Received"
          actionLabel="View receivables"
          onAction={() => navigate('/ledgers')}
        />
        <SectionPanel
          title="Attention required"
          subtitle="Review open operational items"
          className="mb-0"
        >
          <div className="divide-y divide-[#e8edef]">
            {alerts.map((al) => (
              <button
                key={al.id}
                type="button"
                onClick={() => navigate(al.to)}
                className="w-full flex items-center justify-between py-2.5 px-1 text-left text-[12px] hover:bg-[#f8fafc] transition-colors cursor-pointer"
              >
                <span className="text-[var(--erp-ink)]">{al.label}</span>
                <span className="min-w-[24px] text-center text-[11px] font-semibold px-1.5 py-0.5 rounded-[5px] border border-[var(--erp-border)] bg-[#f5f8fa] tabular-nums">
                  {al.count}
                </span>
              </button>
            ))}
          </div>
          <p className="text-[11px] text-[var(--erp-muted)] mt-3">
            Balances update from saved source records.
          </p>
        </SectionPanel>
      </div>

      {/* Row 4: Recent Trips + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7">
          <SectionPanel
            title="Recent business trips"
            subtitle="Latest saved trip records"
            className="mb-0"
            bodyClassName="p-0"
            actions={
              <Button size="sm" onClick={() => navigate('/trips')}>
                <span>All trips</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            }
          >
            <DataTable
              columns={recentColumns}
              data={recentTrips}
              emptyTitle="No trips registered yet"
              emptyDescription="Click New Trip to register your first commodity dispatch."
              scrollLabel="Recent trips"
            />
          </SectionPanel>
        </div>

        <div className="lg:col-span-5">
          <SectionPanel
            title="Quick actions"
            subtitle="Frequently used workspaces"
            className="mb-0"
          >
            <div className="grid grid-cols-2 gap-2">
              {quickActions.map((act) => (
                <Button
                  key={act.label}
                  variant="default"
                  onClick={() => navigate(act.to)}
                  className="justify-start min-h-[40px] px-3 text-left"
                >
                  <ErpIcon name={act.icon} className="text-[var(--erp-primary)]" />
                  <span className="truncate">{act.label}</span>
                </Button>
              ))}
            </div>
          </SectionPanel>
        </div>
      </div>
    </div>
  );
}
