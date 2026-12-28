import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { erpService } from '@/services';
import { COA_GROUPS, COA_TYPES } from '@/domain/finance';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionPanel } from '@/components/shared/SectionPanel';
import { LoadingState } from '@/components/shared/LoadingState';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';

const CLASS_LABELS = {
  Asset: 'Assets',
  Liability: 'Liabilities',
  Income: 'Revenue',
  Equity: 'Capital / Equity',
  Expense: 'Expenses',
};

export function ChartOfAccountsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: '',
    kind: 'Expense',
    group: 'Operating Expenses',
    code: '',
  });
  const [errorMsg, setErrorMsg] = useState('');

  const { data: accounts = [], isLoading } = useQuery({
    queryKey: ['finance', 'coa'],
    queryFn: () => erpService.finance.getChartOfAccounts(),
  });

  const mutation = useMutation({
    mutationFn: (payload) => erpService.finance.createChartAccount(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      setForm((p) => ({ ...p, name: '', code: '' }));
      setErrorMsg('');
    },
    onError: (err) => setErrorMsg(err.message || 'Unable to create account.'),
  });

  const handleKindChange = (kind) => {
    setForm((p) => ({
      ...p,
      kind,
      group: COA_GROUPS[kind]?.[0] || '',
    }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setErrorMsg('');
    const trimmedName = form.name.trim();
    const trimmedCode = form.code.trim();
    if (!trimmedName) {
      setErrorMsg('Account name is required.');
      return;
    }
    if (accounts.some((a) => a.name.toLowerCase() === trimmedName.toLowerCase())) {
      setErrorMsg('An account with this name already exists.');
      return;
    }
    if (trimmedCode && accounts.some((a) => String(a.code || '').trim() === trimmedCode)) {
      setErrorMsg(`Account code ${trimmedCode} is already in use.`);
      return;
    }
    mutation.mutate(form);
  };

  if (isLoading) return <LoadingState label="Loading Chart of Accounts..." />;

  return (
    <div>
      <PageHeader
        title="Chart of Accounts"
        description="Manage financial account hierarchy. System control accounts are protected."
      />

      <SectionPanel>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Collapsible Tree */}
          <div className="lg:col-span-7 rounded-[6px] border border-[var(--erp-border)] p-4">
            <h3 className="text-[15px] font-semibold text-[var(--erp-ink)] mb-3">
              Account Hierarchy
            </h3>
            <div className="space-y-3">
              {COA_TYPES.map((kind, i) => {
                const groups = COA_GROUPS[kind] || [];
                return (
                  <details key={kind} open className="text-[var(--erp-primary-hover)]">
                    <summary className="cursor-pointer font-semibold text-[13px] py-1">
                      {i + 1} · {CLASS_LABELS[kind]}
                    </summary>
                    <div className="ml-4 mt-1 space-y-2">
                      {groups.map((g) => {
                        const items = accounts.filter(
                          (a) => (a.account_type ?? a.type) === kind && (a.account_group ?? a.group) === g
                        );
                        return (
                          <details key={g} open className="text-[#334155]">
                            <summary className="cursor-pointer text-[12.5px] font-medium py-0.5">
                              {g}
                            </summary>
                            <div className="ml-4 mt-1 space-y-1">
                              {items.length === 0 ? (
                                <p className="text-[11.5px] text-[var(--erp-muted)] pl-2">
                                  No accounts
                                </p>
                              ) : (
                                items.map((acc) => {
                                  const isProtected =
                                    acc.protected ?? (acc.system && acc.manual_post_allowed === false);
                                  return (
                                    <div
                                      key={acc.id || acc.key || acc.code}
                                      className="flex items-center justify-between gap-2 pl-2.5 py-1 border-l border-[var(--erp-border)] text-[12px]"
                                    >
                                      <span>
                                        <span className="font-mono text-[11px] text-[var(--erp-muted)] mr-1.5">
                                          {acc.code}
                                        </span>
                                        {acc.name}
                                      </span>
                                      <small className="text-[11px] text-[var(--erp-muted)] whitespace-nowrap">
                                        {isProtected
                                          ? 'Protected'
                                          : acc.system
                                            ? 'System'
                                            : 'Custom'}
                                      </small>
                                    </div>
                                  );
                                })
                              )}
                            </div>
                          </details>
                        );
                      })}
                      <Button size="sm" onClick={() => handleKindChange(kind)} className="mt-1">
                        + Add {CLASS_LABELS[kind]} account
                      </Button>
                    </div>
                  </details>
                );
              })}
            </div>
          </div>

          {/* Right: Account Editor */}
          <div className="lg:col-span-5 rounded-[6px] border border-[var(--erp-border)] bg-[#fafbfd] p-4">
            <h3 className="text-[15px] font-semibold text-[var(--erp-ink)] mb-3">
              Add new account
            </h3>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div>
                <Label htmlFor="coa-code">Account code (optional — Auto if blank)</Label>
                <Input
                  id="coa-code"
                  value={form.code}
                  onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))}
                  placeholder="Auto (unique group code)"
                />
              </div>
              <div>
                <Label htmlFor="coa-name">Account name *</Label>
                <Input
                  id="coa-name"
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Enter unique account name"
                />
              </div>
              <div>
                <Label htmlFor="coa-kind">Classification</Label>
                <Select
                  id="coa-kind"
                  value={form.kind}
                  onChange={(e) => handleKindChange(e.target.value)}
                >
                  {COA_TYPES.map((k) => (
                    <option key={k} value={k}>
                      {CLASS_LABELS[k]}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="coa-group">Account group</Label>
                <Select
                  id="coa-group"
                  value={form.group}
                  onChange={(e) => setForm((p) => ({ ...p, group: e.target.value }))}
                >
                  {(COA_GROUPS[form.kind] || []).map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </Select>
              </div>

              {errorMsg && (
                <p className="text-[12px] text-[var(--erp-danger)] font-medium">{errorMsg}</p>
              )}

              <div className="flex gap-2 pt-1">
                <Button type="submit" variant="primary" disabled={mutation.isPending}>
                  {mutation.isPending ? 'Saving...' : 'Save Account'}
                </Button>
                <Button
                  type="button"
                  onClick={() => {
                    setErrorMsg('');
                    setForm({ name: '', kind: 'Expense', group: 'Operating Expenses' });
                  }}
                >
                  Reset
                </Button>
              </div>
            </form>

            <p className="text-[11.5px] text-[var(--erp-muted)] mt-4 leading-relaxed">
              System control accounts (AR, AP, WIP, Stock, Site, Deferred, Revenue, COGS) are
              protected. Cash &amp; bank accounts are managed in Cash &amp; Bank Accounts. Custom
              accounts can be used in balanced journal vouchers.
            </p>
          </div>
        </div>
      </SectionPanel>
    </div>
  );
}
