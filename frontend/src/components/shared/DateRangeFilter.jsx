import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { todayKarachi } from '@/lib/dates';

export function DateRangeFilter({ from, to, onChange, asOfOnly = false, showPresets = true }) {
  const today = todayKarachi();
  const isInvalidRange = Boolean(!asOfOnly && from && to && from > to);

  const applyPreset = (preset) => {
    if (preset === 'today') {
      onChange({ from: asOfOnly ? '' : today, to: today });
    } else if (preset === 'month') {
      onChange({ from: asOfOnly ? '' : `${today.slice(0, 7)}-01`, to: today });
    } else {
      onChange({ from: '', to: today });
    }
  };

  return (
    <div className="flex flex-wrap items-end gap-2.5">
      {!asOfOnly && (
        <div className="w-[150px]">
          <Label htmlFor="filter-from-date">From date</Label>
          <Input
            id="filter-from-date"
            type="date"
            value={from}
            onChange={(e) => onChange({ from: e.target.value, to })}
          />
        </div>
      )}

      <div className="w-[150px]">
        <Label htmlFor="filter-to-date">{asOfOnly ? 'As of date' : 'To date'}</Label>
        <Input
          id="filter-to-date"
          type="date"
          value={to}
          onChange={(e) => onChange({ from, to: e.target.value })}
        />
      </div>

      {showPresets && (
        <div className="flex items-center gap-1.5">
          <Button size="default" onClick={() => applyPreset('today')}>
            Today
          </Button>
          {!asOfOnly && (
            <Button size="default" onClick={() => applyPreset('month')}>
              This month
            </Button>
          )}
          <Button size="default" onClick={() => applyPreset('all')}>
            All dates
          </Button>
        </div>
      )}

      {isInvalidRange && (
        <span className="text-[12px] text-[var(--erp-danger)] font-medium self-center">
          Invalid date range (From date cannot exceed To date).
        </span>
      )}
    </div>
  );
}
