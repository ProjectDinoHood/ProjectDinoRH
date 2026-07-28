export function decimalTokenAmountToAtomic(
  value: string,
  decimals: number
): string | null {
  if (!Number.isSafeInteger(decimals) || decimals < 0 || decimals > 255) {
    return null;
  }
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value);
  if (match === null) return null;
  const whole = match[1];
  const fraction = match[2] ?? '';
  if (whole === undefined || fraction.length > decimals) return null;
  const atomic =
    BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt(fraction.padEnd(decimals, '0') || '0');
  return atomic.toString(10);
}

export type FormattedAtomicAmount = Readonly<{
  compact: string;
  exact: string;
}>;

export function atomicTokenAmountToDecimal(
  value: string,
  decimals: number
): string | null {
  if (
    !/^(?:0|[1-9]\d*)$/.test(value) ||
    !Number.isSafeInteger(decimals) ||
    decimals < 0 ||
    decimals > 255
  ) {
    return null;
  }
  if (decimals === 0) return value;
  const padded = value.padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

export function formatAtomicTokenAmount(
  value: string,
  decimals: number,
  significantFractionDigits = 8
): FormattedAtomicAmount | null {
  if (
    !Number.isSafeInteger(significantFractionDigits) ||
    significantFractionDigits < 1 ||
    significantFractionDigits > 18
  ) {
    return null;
  }
  const exact = atomicTokenAmountToDecimal(value, decimals);
  if (exact === null) return null;
  const [whole = '0', fraction = ''] = exact.split('.');
  if (!fraction) return { compact: groupedInteger(whole), exact };

  const firstSignificant = whole === '0' ? fraction.search(/[1-9]/) : 0;
  const keptFractionDigits =
    whole === '0'
      ? Math.min(
          fraction.length,
          Math.max(0, firstSignificant) + significantFractionDigits
        )
      : Math.min(fraction.length, significantFractionDigits);
  const visibleFraction = fraction.slice(0, keptFractionDigits);
  return {
    compact: `${groupedInteger(whole)}.${visibleFraction}${
      visibleFraction.length < fraction.length ? '…' : ''
    }`,
    exact
  };
}

export function formatIntegerAmount(value: string): string {
  if (!/^(?:0|[1-9]\d*)$/.test(value)) return value;
  return groupedInteger(value);
}

function groupedInteger(value: string) {
  try {
    return new Intl.NumberFormat('en-US', {
      maximumFractionDigits: 0
    }).format(BigInt(value));
  } catch {
    return value;
  }
}
