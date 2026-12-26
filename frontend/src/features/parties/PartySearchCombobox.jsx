import { useId, useRef, useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { focusNextEnterField } from '@/lib/enterNavigation.mjs';

// A single searchable control; the arrow and the typed search share the same option list.
const normalized = (value) => String(value ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function filterParties(parties, search) {
  const needle = normalized(search);
  if (!needle) return parties;
  return parties.filter((party) =>
    [party.name, party.business, party.phone].some((part) => normalized(part).includes(needle))
  );
}

function partyLabel(party) {
  return party ? `${party.name}${party.business ? ` — ${party.business}` : ''}` : '';
}

export function PartySearchCombobox({
  parties, value, onChange, placeholder, id, ariaLabel, allowEmpty = true,
}) {
  const generatedId = useId();
  const listId = `${generatedId}-options`;
  const inputRef = useRef(null);
  const [open, setOpen] = useState(false);
  // null means display selected party; a string means the user is currently searching.
  const [search, setSearch] = useState(null);
  const [active, setActive] = useState(-1);
  const selected = parties.find((party) => party.id === value);
  const matches = filterParties(parties, search ?? '');

  const choose = (party) => {
    onChange(party?.id || '', party || null);
    setSearch(null);
    setOpen(false);
    setActive(-1);
    inputRef.current?.focus();
  };

  const openAll = () => {
    setSearch(null);
    setActive(-1);
    setOpen(true);
  };

  return (
    <div className="relative min-w-0 flex-1" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) {
        setOpen(false);
        setSearch(null); // Do not leave a typed but unselected name in the saved field.
        setActive(-1);
      }
    }}>
      <Input
        id={id}
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && active >= 0 && matches[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        className="pr-14"
        placeholder={placeholder}
        value={search === null ? partyLabel(selected) : search}
        onFocus={(event) => {
          // Keyboard focus alone should not auto-select the first party.
          // Users can press Enter to open, or simply start typing to filter.
          if (search === null && selected) event.currentTarget.select();
        }}
        onClick={() => { if (!open) openAll(); }}
        onChange={(event) => {
          setSearch(event.target.value);
          setActive(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.isComposing || event.nativeEvent?.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) { openAll(); setActive(0); return; }
            if (matches.length) setActive((current) =>
              event.key === 'ArrowDown' ? (current + 1) % matches.length : (current <= 0 ? matches.length - 1 : current - 1));
            return;
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            if (open) {
              if (matches.length) choose(matches[active >= 0 && active < matches.length ? active : 0]);
            } else if (value) {
              focusNextEnterField(inputRef.current);
            } else {
              openAll();
              setActive(0);
            }
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            event.stopPropagation();
            setSearch(null);
            setActive(-1);
            setOpen(false);
          } else if (event.key === 'Tab') {
            setSearch(null);
            setOpen(false);
          }
        }}
      />
      {allowEmpty && value && (
        <button type="button" aria-label="Clear selected party" title="Clear selection"
          className="absolute right-8 top-1/2 -translate-y-1/2 p-1 text-[var(--erp-muted)] hover:text-[var(--erp-ink)]"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => choose(null)}>
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <button type="button" aria-label="Show party list" aria-expanded={open} title="Show party list"
        className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 text-[var(--erp-ink)]"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          inputRef.current?.focus();
          if (open) { setOpen(false); setSearch(null); setActive(-1); }
          else openAll();
        }}>
        <ChevronDown className="h-4 w-4" />
      </button>
      {open && (
        <div id={listId} role="listbox" aria-label={`${ariaLabel} options`}
          className="absolute left-0 right-0 top-full z-[80] mt-1 max-h-56 overflow-y-auto rounded-md border border-[var(--erp-border)] bg-[var(--erp-surface)] shadow-lg">
          {matches.length ? matches.map((party, index) => (
            <div key={party.id} id={`${listId}-${index}`} role="option"
              aria-selected={party.id === value}
              className={`cursor-pointer px-3 py-2 text-[13px] ${index === active ? 'bg-[#e7f0fb]' : 'hover:bg-[#f3f6fa]'}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(party)}>
              <div className="font-medium text-[var(--erp-ink)]">{partyLabel(party)}</div>
              {party.phone && <div className="text-[11px] text-[var(--erp-muted)]">{party.phone}</div>}
            </div>
          )) : (
            <div className="px-3 py-2 text-[12px] text-[var(--erp-muted)]">No matching party</div>
          )}
        </div>
      )}
    </div>
  );
}
