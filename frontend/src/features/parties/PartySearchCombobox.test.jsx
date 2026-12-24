// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { PartySearchCombobox, filterParties } from './PartySearchCombobox';

const parties = [
  { id: 'p1', name: 'Rao Sajawal', business: 'Ismail and Co', phone: '0300-1112233' },
  { id: 'p2', name: 'Bilal Ahmed', business: 'Packaging Traders', phone: '0345-1234567' },
  { id: 'p3', name: 'Hamza', business: 'Karachi', phone: '0321-1112233' },
];

afterEach(cleanup);

const setup = ({ value = '', onChange = vi.fn() } = {}) => {
  const view = render(
    <div data-enter-navigation="on">
      <PartySearchCombobox parties={parties} value={value} onChange={onChange}
        ariaLabel="Supplier" placeholder="Select supplier..." />
      <input aria-label="Commodity" />
    </div>
  );
  return { ...view, onChange, input: screen.getByRole('combobox', { name: 'Supplier' }) };
};

describe('single searchable supplier/RD dropdown', () => {
  it('contains one visible combobox rather than separate search and select controls', () => {
    setup();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show party list' }));
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(3);
  });

  it('filters in the SAME dropdown by name, business and normalized phone number', () => {
    const { input } = setup();
    fireEvent.change(input, { target: { value: 'sajawal' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option').textContent).toContain('Rao Sajawal');
    fireEvent.change(input, { target: { value: '0345123' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option').textContent).toContain('Bilal Ahmed');
    fireEvent.change(input, { target: { value: 'notfound' } });
    expect(screen.queryByRole('option')).toBeNull();
    expect(screen.getByText('No matching party')).toBeTruthy();
    expect(filterParties(parties, 'Ismail')).toHaveLength(1);
  });

  it('Enter opens, ArrowDown selects and the following Enter advances the form focus', () => {
    const onChange = vi.fn();
    const { input, rerender } = setup({ onChange });
    input.focus();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('p2', parties[1]);
    rerender(
      <div data-enter-navigation="on">
        <PartySearchCombobox parties={parties} value="p2" onChange={onChange}
          ariaLabel="Supplier" placeholder="Select supplier..." />
        <input aria-label="Commodity" />
      </div>
    );
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Commodity' }));
  });

  it('does not write an arbitrary typed name without selecting a matching party', () => {
    const onChange = vi.fn();
    const { input } = setup({ value: 'p1', onChange });
    fireEvent.change(input, { target: { value: 'unknown' } });
    fireEvent.blur(input, { relatedTarget: screen.getByRole('textbox', { name: 'Commodity' }) });
    expect(input.value).toContain('Rao Sajawal');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('clear is available without changing the party list; Escape never submits', () => {
    const onChange = vi.fn();
    const { input } = setup({ value: 'p1', onChange });
    fireEvent.click(screen.getByRole('button', { name: 'Clear selected party' }));
    expect(onChange).toHaveBeenCalledWith('', null);
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
