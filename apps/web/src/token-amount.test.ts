import { describe, expect, it } from 'vitest';
import {
  atomicTokenAmountToDecimal,
  decimalTokenAmountToAtomic,
  formatAtomicTokenAmount,
  formatIntegerAmount
} from './token-amount.js';

describe('decimal token amount conversion', () => {
  it('converts a normal six-decimal USDG amount to atomic units', () => {
    expect(decimalTokenAmountToAtomic('1', 6)).toBe('1000000');
    expect(decimalTokenAmountToAtomic('25.50', 6)).toBe('25500000');
    expect(decimalTokenAmountToAtomic('0.000001', 6)).toBe('1');
  });

  it('rejects ambiguous or over-precise amounts', () => {
    expect(decimalTokenAmountToAtomic('', 6)).toBeNull();
    expect(decimalTokenAmountToAtomic('1.0000001', 6)).toBeNull();
    expect(decimalTokenAmountToAtomic('1e6', 6)).toBeNull();
    expect(decimalTokenAmountToAtomic('-1', 6)).toBeNull();
  });

  it('formats atomic token values as exact and compact human units', () => {
    expect(atomicTokenAmountToDecimal('1000000', 6)).toBe('1');
    expect(atomicTokenAmountToDecimal('2196024820564049', 18)).toBe(
      '0.002196024820564049'
    );
    expect(formatAtomicTokenAmount('2196024820564049', 18)).toEqual({
      compact: '0.0021960248…',
      exact: '0.002196024820564049'
    });
    expect(formatAtomicTokenAmount('46235655424000', 18, 6)).toEqual({
      compact: '0.0000462356…',
      exact: '0.000046235655424'
    });
  });

  it('groups whole-number values and rejects malformed display inputs', () => {
    expect(formatAtomicTokenAmount('1000000', 6)).toEqual({
      compact: '1',
      exact: '1'
    });
    expect(formatIntegerAmount('185584')).toBe('185,584');
    expect(formatAtomicTokenAmount('1e6', 6)).toBeNull();
    expect(formatAtomicTokenAmount('1', 6, 0)).toBeNull();
  });
});
