import { useMemo, useRef, useState } from 'react';
import { buildJournalPayload, isManualJournalAccount } from './journalContract.js';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { erpService } from '@/services';
import { todayKarachi } from '@/domain/dates';
import { D, add, round2, sub, toFixed2 } from '@/domain/money';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { DataTable } from '@/components/shared/DataTable';
import { MoneyCell } from '@/components/shared/MoneyCell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { formatPkr } from '@/lib/formatters';
import { ErpIcon } from '@/components/shared/ErpIcon';
import { usePrintableReport } from '@/hooks/usePrintableReport';

function emptyLine() {
  return {
    localKey: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    account: '',
    debit: '',
    credit: '',
  };
}

export function JournalVoucherPage() {
  const queryClient = useQueryClient();
  const [date, setDate] = useState(() => todayKarachi());
  const [desc, setDesc] = useState('');
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState([emptyLine(), emptyLine()]);
  const [errorMsg, setErrorMsg] = useState('');
  const submitting = useRef(false);
  const lastAttempt = useRef(null);

  const { data: coa = [] } = useQuery({
    queryKey: ['finance', 'coa'],
    queryFn: () => erpService.finance.getChartOfAccounts(),
  });

  const { data: journals = [], isLoading } = useQuery({
    queryKey: ['finance', 'journals'],
    queryFn: () => erpService.finance.listJournals(),
  });

  const allowedAccounts = useMemo(() => coa.filter(isManualJournalAccount), [coa]);

  const totals = useMemo(() => {
    let dr = D(0);
    let cr = D(0);
    for (const l of lines) {
      dr = add(dr, round2(l.debit || 0));
      cr = add(cr, round2(l.credit || 0));
    }
    const diff = sub(dr, cr);
    return {
      dr: toFixed2(dr),
      cr: toFixed2(cr),
      diff: toFixed2(diff),
      balanced: dr.gt(0) && diff.eq(0),
    };
  }, [lines]);

  const mutation = useMutation({
    mutationFn: (payload) => erpService.finance.postJournal(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      lastAttempt.current = null;
      setDesc('');
      setReference('');
      setLines([emptyLine(), emptyLine()]);
      setErrorMsg('');
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to post journal voucher.'),
    onSettled: () => { submitting.current = false; },
  });

  const updateLine = (idx, patch) => {
    setLines((prev) => {
      const next = [...prev];
      next[idx] = { ...next[idx], ...patch };
      return next;
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (submitting.current || mutation.isPending) return;
    setErrorMsg('');
    try {
      const payload = buildJournalPayload({ date, desc, reference, lines, accounts: allowedAccounts, today: todayKarachi() });
      const fingerprint = JSON.stringify(payload);
      if (lastAttempt.current?.fingerprint !== fingerprint) {
        lastAttempt.current = { fingerprint, key: globalThis.crypto.randomUUID() };
      }
      submitting.current = true;
      mutation.mutate({ ...payload, idempotencyKey: lastAttempt.current.key });
    } catch (err) {
      submitting.current = false;
      setErrorMsg(err.message);
    }
  };

  const columns = [
    { accessorKey: 'date', header: 'Date' },
    {
      accessorKey: 'id',
      header: 'Voucher',
      cell: ({ row }) => row.original.displayRef || row.original.id,
    },
    { accessorKey: 'reference', header: 'Ref', cell: ({ row }) => row.original.reference || '—' },
    {
      id: 'accounts',
      header: 'Lines',
      cell: ({ row }) => {
        const jv = row.original;
        if (Array.isArray(jv.lines)) {
          return jv.lines
            .map((l) => {
              const name = l.accountName || coa.find((c) => c.id === l.account)?.name || l.account;
              return Number(l.debit) > 0
                ? `Dr ${name} (${formatPkr(l.debit)})`
                : `Cr ${name} (${formatPkr(l.credit)})`;
            })
            .join(' · ');
        }
        return `${jv.debit} → ${jv.credit}`;
      },
    },
    {
      accessorKey: 'amount',
      header: 'Amount (PKR)',
      meta: { numeric: true },
      cell: ({ row }) => <MoneyCell value={row.original.amount} />,
    },
    { accessorKey: 'desc', header: 'Narration' },
  ];

  const printSpec = useMemo(() => {
    if (isLoading) return null;
    const rows = journals.map((jv) => {
      const lineText = Array.isArray(jv.lines)
        ? jv.lines
            .map((l) => {
              const name = l.accountName || coa.find((c) => c.id === l.account)?.name || l.account;
              return Number(l.debit) > 0
                ? `Dr ${name} (${formatPkr(l.debit)})`
                : `Cr ${name} (${formatPkr(l.credit)})`;
            })
            .join(' · ')
        : `${jv.debit} → ${jv.credit}`;
      return [
        jv.date,
        jv.displayRef || jv.id,
        jv.reference || '—',
        lineText,
        Number(jv.amount || 0),
        jv.desc || '',
      ];
    });
    const totalAmt = journals.reduce((acc, j) => acc + Number(j.amount || 0), 0);
    return {
      title: 'Journal Vouchers',
      sheetName: 'Journal Vouchers',
      exportFilename: 'journal-vouchers.xlsx',
      description: 'Posted balanced manual journal entries · PKR',
      orientation: 'landscape',
      periodLabel: `As of ${todayKarachi()} · PKR`,
      headers: ['Date', 'Voucher', 'Ref', 'Lines', 'Amount (PKR)', 'Narration'],
      rows,
      totalsRow: journals.length ? ['Total', '', '', '', totalAmt, ''] : null,
      numericColumns: [4],
      moneyColumns: [4],
      footnote: 'Balanced manual journal vouchers (Total Debit = Total Credit per voucher).',
    };
  }, [isLoading, journals, coa]);

  const { handlePrint, handleExportXlsx } = usePrintableReport(printSpec);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Journal Voucher"
        description="Post balanced manual entries for non-control accounts, Owner Capital, and Owner Drawings."
        actions={
          <div className="flex flex-wrap items-center gap-2 no-print">
            <Button onClick={handleExportXlsx}>
              <ErpIcon name="file-spreadsheet" className="text-[13px]" />
              <span>Excel (.xlsx)</span>
            </Button>
            <Button onClick={handlePrint}>
              <ErpIcon name="print" className="text-[13px]" />
              <span>Print / PDF</span>
            </Button>
          </div>
        }
      />

      <SectionPanel title="New balanced journal voucher">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <Label htmlFor="jv-date">Posting Date *</Label>
              <Input
                id="jv-date"
                type="date"
                value={date}
                max={todayKarachi()}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="jv-ref">Reference</Label>
              <Input
                id="jv-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="Optional document ref"
              />
            </div>
            <div>
              <Label htmlFor="jv-desc">Narration / Reason *</Label>
              <Input
                id="jv-desc"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                placeholder="e.g. Owner capital contribution, Owner drawings"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label className="mb-0">Journal Lines (Debits must equal Credits)</Label>
              <Button type="button" size="sm" onClick={() => setLines((p) => [...p, emptyLine()])}>
                <Plus className="h-3.5 w-3.5" />
                <span>Add Line</span>
              </Button>
            </div>

            {lines.map((l, idx) => (
              <div
                key={l.localKey}
                className="grid grid-cols-1 md:grid-cols-12 gap-2.5 p-3 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd] items-end"
              >
                <div className="md:col-span-6">
                  <Label>Account *</Label>
                  <Select
                    value={l.account}
                    onChange={(e) => updateLine(idx, { account: e.target.value })}
                  >
                    <option value="">Select non-control account...</option>
                    {allowedAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.code} · {acc.name}{acc.account_type ? ` (${acc.account_type})` : ''}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="md:col-span-2">
                  <Label>Debit (PKR)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.debit}
                    onChange={(e) =>
                      updateLine(idx, {
                        debit: e.target.value,
                        credit: e.target.value ? '' : l.credit,
                      })
                    }
                    placeholder="0.00"
                  />
                </div>
                <div className="md:col-span-3">
                  <Label>Credit (PKR)</Label>
                  <Input
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.credit}
                    onChange={(e) =>
                      updateLine(idx, {
                        credit: e.target.value,
                        debit: e.target.value ? '' : l.debit,
                      })
                    }
                    placeholder="0.00"
                  />
                </div>
                <div className="md:col-span-1 flex justify-end">
                  {lines.length > 2 && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--erp-border)]">
            <div className="text-[12.5px] tabular-nums flex flex-wrap gap-4">
              <span>
                Total Debit: <strong>Rs. {formatPkr(totals.dr)}</strong>
              </span>
              <span>
                Total Credit: <strong>Rs. {formatPkr(totals.cr)}</strong>
              </span>
              <span
                className={
                  totals.balanced ? 'text-[var(--erp-success)]' : 'text-[var(--erp-danger)]'
                }
              >
                Difference: <strong>Rs. {formatPkr(totals.diff)}</strong>
              </span>
            </div>
            <Button type="submit" variant="primary" disabled={mutation.isPending}>
              {mutation.isPending ? 'Posting...' : 'Post Journal Voucher'}
            </Button>
          </div>

          {errorMsg && (
            <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>
          )}
        </form>
      </SectionPanel>

      <SectionPanel title="Posted journal vouchers" bodyClassName="p-0">
        {isLoading ? (
          <div className="p-6 text-center text-[12px] text-[var(--erp-muted)]">
            Loading journal vouchers...
          </div>
        ) : (
          <DataTable
            columns={columns}
            data={journals}
            emptyTitle="No manual journal vouchers posted yet"
            scrollLabel="Journal vouchers"
          />
        )}
      </SectionPanel>
    </div>
  );
}
