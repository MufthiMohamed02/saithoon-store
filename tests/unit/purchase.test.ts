import { describe, it, expect } from 'vitest';
import {
  allocatePaise,
  calculateLineTax,
  multiplyPaise,
  roundRatio,
  MAX_PAISE,
} from '@saithoon/shared-kernel';
import { addressSchema, checkoutRequestSchema } from '@saithoon/contracts';
import { getPurchaseEnvironment } from '@saithoon/config';
import {
  pincodeShipping,
  signMockWebhook,
  verifyMockWebhook,
} from '@saithoon/integrations';
import { randomUUID } from 'node:crypto';
describe('integer paise checkout arithmetic', () => {
  it('multiplies and rounds rational values exactly, including half paise', () => {
    expect(multiplyPaise(1999, 3)).toBe(5997);
    expect(roundRatio(101, 5000, 10000)).toBe(51);
    expect(roundRatio(100, 3333, 10000)).toBe(33);
    expect(() => multiplyPaise(MAX_PAISE, 2)).toThrow();
    expect(() => multiplyPaise(1.1, 2)).toThrow();
    expect(() => roundRatio(1, 1, 0)).toThrow();
  });
  it('allocates every discount paise deterministically without exceeding a line', () => {
    for (let discount = 0; discount <= 333; discount++) {
      const lines = [
          { id: 'b', amount: 111 },
          { id: 'a', amount: 111 },
          { id: 'c', amount: 111 },
        ],
        shares = allocatePaise(discount, lines);
      expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(discount);
      expect(
        [...shares.values()].every((value) => value >= 0 && value <= 111),
      ).toBe(true);
      expect([...shares]).toEqual([
        ...allocatePaise(discount, [...lines].reverse()),
      ]);
    }
    expect(
      allocatePaise(1, [
        { id: 'b', amount: 1 },
        { id: 'a', amount: 1 },
      ]).get('a'),
    ).toBe(1);
    expect(() => allocatePaise(2, [{ id: 'a', amount: 1 }])).toThrow();
    expect(() =>
      allocatePaise(1, [
        { id: 'a', amount: 1 },
        { id: 'a', amount: 1 },
      ]),
    ).toThrow();
  });
  it('handles zero-priced lines and exact inclusive/exclusive fixture tax', () => {
    expect([...allocatePaise(0, [{ id: 'zero', amount: 0 }]).values()]).toEqual(
      [0],
    );
    expect(calculateLineTax(11800, 1800, 'inclusive')).toEqual({
      taxPaise: 1800,
      totalPaise: 11800,
    });
    expect(calculateLineTax(10000, 1800, 'exclusive')).toEqual({
      taxPaise: 1800,
      totalPaise: 11800,
    });
    expect(calculateLineTax(1, 5000, 'exclusive')).toEqual({
      taxPaise: 1,
      totalPaise: 2,
    });
    expect(() => calculateLineTax(MAX_PAISE, 1800, 'exclusive')).toThrow();
  });
});
describe('local purchase boundaries', () => {
  it('only serves configured pincodes with integer fees', () => {
    const address = addressSchema.parse({
      name: 'Local Tester',
      email: 'demo@example.test',
      phone: '9000000000',
      line1: '1 Test Road',
      city: 'Pudukkottai',
      state: 'Tamil Nadu',
      pincode: '622001',
    });
    expect(pincodeShipping({ '622001': 3000 }).quote(address).amountPaise).toBe(
      3000,
    );
    expect(() =>
      pincodeShipping({ '622001': 3000 }).quote({
        ...address,
        pincode: '622002',
      }),
    ).toThrow('not available');
  });
  it('rejects browser-supplied totals and fractional quantities at the contract boundary', () => {
    expect(checkoutRequestSchema.safeParse({ totalPaise: 1 }).success).toBe(
      false,
    );
    expect(() => getPurchaseEnvironment({ APP_ENV: 'production' })).toThrow(
      'CHECKOUT_ENABLED',
    );
    expect(() =>
      getPurchaseEnvironment({ SHIPPING_PINCODE_RATES: '{"622001":30.5}' }),
    ).toThrow('SHIPPING_PINCODE_RATES');
    expect(getPurchaseEnvironment({}).SHIPPING_PINCODE_RATES).toEqual({
      '622001': 3000,
    });
  });
  it('verifies the exact raw bytes, signature and timestamp before parsing a provider event', () => {
    const now = new Date('2026-11-21T12:00:00Z'),
      secret = 'fixture-only-secret',
      event = {
        eventId: 'event-1234',
        attemptId: randomUUID(),
        providerId: 'mock-test',
        amountPaise: 100,
        currency: 'INR',
        status: 'succeeded',
        timestamp: now.getTime() / 1000,
      },
      raw = Buffer.from(JSON.stringify(event)),
      signature = signMockWebhook(raw, secret);
    expect(verifyMockWebhook(raw, signature, secret, now).eventId).toBe(
      event.eventId,
    );
    expect(() =>
      verifyMockWebhook(
        Buffer.from(JSON.stringify({ ...event, amountPaise: 1 })),
        signature,
        secret,
        now,
      ),
    ).toThrow('signature');
    expect(() =>
      verifyMockWebhook(
        raw,
        signature,
        secret,
        new Date(now.getTime() + 301_000),
      ),
    ).toThrow('timestamp');
    expect(() => verifyMockWebhook(raw, 'bad', secret, now)).toThrow(
      'signature',
    );
  });
});
