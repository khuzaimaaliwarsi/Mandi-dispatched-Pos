import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable } from '@/components/shared/DataTable';
import { DateRangeFilter } from '@/components/shared/DateRangeFilter';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { formatPkr } from '@/lib/formatters';
import { StatusLabel } from '@/components/shared/StatusLabel';

describe('Batch F02 Shared Primitives', () => {
  it('formats PKR amounts with 2 decimals and negative sign', () => {
    expect(formatPkr('125000')).toBe('125,000.00');
    expect(formatPkr(-500.5, { prefix: true })).toBe('-Rs. 500.50');
    expect(formatPkr(null)).toBe('—');

    render(<MoneyCell value={-250} prefix />);
    const el = screen.getByText('-Rs. 250.00');
    expect(el).toHaveClass('tabular-nums');
  });

  it('renders DataTable rows and totalsRow', () => {
    const columns = [
      { accessorKey: 'id', header: 'ID' },
      { accessorKey: 'amount', header: 'Amount', meta: { numeric: true } },
    ];
    const data = [
      { id: 'TRP-00001', amount: '1,000.00' },
      { id: 'TRP-00002', amount: '2,500.00' },
    ];
    render(
      <DataTable columns={columns} data={data} totalsRow={{ id: 'Total', amount: '3,500.00' }} />
    );
    expect(screen.getByText('TRP-00001')).toBeInTheDocument();
    expect(screen.getByText('3,500.00')).toBeInTheDocument();
  });

  it('shows invalid date range error when from > to', () => {
    const onChange = vi.fn();
    render(<DateRangeFilter from="2026-12-10" to="2026-12-02" onChange={onChange} />);
    expect(screen.getByText(/Invalid date range/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'All dates' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ from: '' }));
  });

  it('renders StatusLabel', () => {
    render(<StatusLabel status="Dispatched" />);
    expect(screen.getByText('Dispatched')).toBeInTheDocument();
  });
});
