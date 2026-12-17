import { ApplicationError } from './index.js';

export const MAX_PAISE = 2_147_483_647;
export function checkedPaise(value: bigint): number {
  if (value < 0n || value > BigInt(MAX_PAISE))
    throw new ApplicationError(
      'VALIDATION',
      'The order amount exceeds the supported range.',
    );
  return Number(value);
}
export function multiplyPaise(unitPaise: number, quantity: number): number {
  if (
    !Number.isSafeInteger(unitPaise) ||
    unitPaise < 0 ||
    !Number.isSafeInteger(quantity) ||
    quantity < 1
  )
    throw new ApplicationError('VALIDATION', 'Invalid price or quantity.');
  return checkedPaise(BigInt(unitPaise) * BigInt(quantity));
}
/** Round a nonnegative rational amount half up, without floating-point arithmetic. */
export function roundRatio(
  amount: number,
  numerator: number,
  denominator: number,
): number {
  if (
    ![amount, numerator, denominator].every(Number.isSafeInteger) ||
    amount < 0 ||
    numerator < 0 ||
    denominator < 1
  )
    throw new ApplicationError('VALIDATION', 'Invalid calculation inputs.');
  const value = BigInt(amount) * BigInt(numerator);
  return checkedPaise(
    (value * 2n + BigInt(denominator)) / (2n * BigInt(denominator)),
  );
}
/** Largest-remainder allocation, with immutable line ID as the deterministic tie-breaker. */
export function allocatePaise(
  discount: number,
  lines: { id: string; amount: number }[],
): Map<string, number> {
  if (
    !Number.isSafeInteger(discount) ||
    discount < 0 ||
    new Set(lines.map((line) => line.id)).size !== lines.length ||
    lines.some((line) => !Number.isSafeInteger(line.amount) || line.amount < 0)
  )
    throw new ApplicationError('VALIDATION', 'Invalid discount allocation.');
  const total = lines.reduce((sum, line) => sum + BigInt(line.amount), 0n);
  if (BigInt(discount) > total)
    throw new ApplicationError('VALIDATION', 'Discount exceeds the subtotal.');
  if (total === 0n) return new Map(lines.map((line) => [line.id, 0]));
  const shares = lines.map((line) => ({
    id: line.id,
    value: Number((BigInt(discount) * BigInt(line.amount)) / total),
    remainder: (BigInt(discount) * BigInt(line.amount)) % total,
  }));
  let remaining =
    discount - shares.reduce((sum, share) => sum + share.value, 0);
  shares.sort((a, b) =>
    a.remainder === b.remainder
      ? a.id.localeCompare(b.id)
      : a.remainder > b.remainder
        ? -1
        : 1,
  );
  for (const share of shares) {
    if (remaining === 0) break;
    share.value++;
    remaining--;
  }
  return new Map(shares.map((share) => [share.id, share.value]));
}
export function calculateLineTax(
  discountedPaise: number,
  rateBps: number,
  mode: 'inclusive' | 'exclusive',
) {
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000)
    throw new ApplicationError('VALIDATION', 'Invalid tax fixture rate.');
  const taxPaise = roundRatio(
    discountedPaise,
    rateBps,
    mode === 'inclusive' ? 10000 + rateBps : 10000,
  );
  return {
    taxPaise,
    totalPaise: checkedPaise(
      BigInt(discountedPaise) + (mode === 'exclusive' ? BigInt(taxPaise) : 0n),
    ),
  };
}
