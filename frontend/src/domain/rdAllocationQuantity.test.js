import { describe, expect, it } from 'vitest';
import { allocationToKg, allocationFromKg } from './rdAllocationQuantity.mjs';

describe('RD allocation quantities', () => {
  it('converts bags to KG and back', () => {
    expect(allocationToKg('60', '25')).toBe('1500');
    expect(allocationToKg('40', '25')).toBe('1000');
    expect(allocationFromKg('1500', '25')).toBe('60');
  });
  it('keeps KG entry and decimal precision', () => {
    expect(allocationToKg('1500.125', '1')).toBe('1500.125');
    expect(allocationToKg('1.25', '25')).toBe('31.25');
  });
  it('rejects invalid or unsupported quantities', () => {
    for (const quantity of ['', '0', '-1', 'abc', '0.0000001']) {
      expect(allocationToKg(quantity, '25')).toBe('');
    }
    expect(allocationToKg('0.000001', '0.1')).toBe('');
  });
});
