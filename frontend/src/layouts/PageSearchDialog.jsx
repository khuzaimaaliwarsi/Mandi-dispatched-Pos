import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { FLAT_NAV_ITEMS } from '@/app/navigation';
import { useUiStore } from '@/store/uiStore';
import { ErpIcon } from '@/components/shared/ErpIcon';

function PageSearchInner({ onClose }) {
  const navigate = useNavigate();
  const setMobileMenuOpen = useUiStore((state) => state.setMobileMenuOpen);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return FLAT_NAV_ITEMS;
    return FLAT_NAV_ITEMS.filter((item) =>
      `${item.label} ${item.group} ${item.path}`.toLowerCase().includes(q)
    );
  }, [query]);

  const selectItem = (item) => {
    onClose();
    setMobileMenuOpen(false);
    navigate(item.path);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((i) => (results.length ? (i + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((i) => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault();
      selectItem(results[activeIndex]);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] bg-[#172b40]/40 backdrop-blur-[1px] p-4 no-print"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Find a page"
    >
      <div
        className="w-full max-w-[580px] rounded-[10px] border border-[var(--erp-border)] bg-[var(--erp-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--erp-border)]">
          <Search className="h-4 w-4 text-[var(--erp-muted)] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search reports, suppliers, trips, ledgers..."
            aria-label="Search navigation"
            className="flex-1 text-[13px] text-[var(--erp-ink)] placeholder:text-[#9aa6ad] focus:outline-none bg-transparent"
          />
          <button
            type="button"
            onClick={onClose}
            className="text-[11px] text-[var(--erp-muted)] border border-[var(--erp-border)] rounded px-2 py-0.5 hover:bg-[#f3f6f8] cursor-pointer"
          >
            Esc
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-0.5">
          {results.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-[var(--erp-muted)]">
              No matching pages.
            </div>
          ) : (
            results.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onClick={() => selectItem(item)}
                onMouseEnter={() => setActiveIndex(idx)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[6px] text-left transition-colors cursor-pointer ${
                  idx === activeIndex
                    ? 'bg-[var(--erp-selection)] text-[var(--erp-primary-hover)]'
                    : 'text-[var(--erp-ink)] hover:bg-[#f5f7fa]'
                }`}
              >
                <ErpIcon name={item.icon} className="text-[var(--erp-muted)]" />
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium truncate">{item.label}</div>
                  <div className="text-[10.5px] text-[var(--erp-muted)] truncate">{item.group}</div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function PageSearchDialog() {
  const { pageSearchOpen, setPageSearchOpen } = useUiStore();

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPageSearchOpen(!pageSearchOpen);
      } else if (e.key === 'Escape' && pageSearchOpen) {
        setPageSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pageSearchOpen, setPageSearchOpen]);

  if (!pageSearchOpen) return null;

  return <PageSearchInner onClose={() => setPageSearchOpen(false)} />;
}
