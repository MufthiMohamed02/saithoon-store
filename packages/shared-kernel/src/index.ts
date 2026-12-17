export type ErrorCode =
  'VALIDATION' | 'NOT_FOUND' | 'CONFLICT' | 'UNAUTHENTICATED' | 'FORBIDDEN';
export * from './money.js';
export class ApplicationError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApplicationError';
  }
}

/** Display only. Never converts money to a floating-point rupee amount. */
export function formatInr(paise: number): string {
  if (!Number.isSafeInteger(paise) || paise < 0)
    throw new Error('Invalid paise amount');
  return `₹${Math.floor(paise / 100).toLocaleString('en-IN')}.${String(paise % 100).padStart(2, '0')}`;
}

/** Parse a decimal input by digits, with no multiplication of floating-point rupees. */
export function parseRupees(value: string): number {
  if (!/^\d+(\.\d{1,2})?$/.test(value))
    throw new Error(
      'Use a non-negative amount with at most two decimal places',
    );
  const [whole = '', fraction = ''] = value.split('.');
  const paise = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (paise > 2_147_483_647n) throw new Error('Amount exceeds supported range');
  return Number(paise);
}
