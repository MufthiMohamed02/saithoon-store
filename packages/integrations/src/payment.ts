import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Address, MockScenario } from '@saithoon/contracts';
import { mockWebhookSchema } from '@saithoon/contracts';
import { ApplicationError } from '@saithoon/shared-kernel';

export interface PaymentIntent {
  attemptId: string;
  amountPaise: number;
  currency: 'INR';
  scenario: MockScenario;
}
export interface ProviderPayment {
  providerId: string;
  attemptId: string;
  amountPaise: number;
  currency: 'INR';
  status: 'pending' | 'succeeded' | 'failed' | 'cancelled';
}
export interface PaymentGateway {
  create(intent: PaymentIntent): Promise<ProviderPayment>;
  inspect(intent: PaymentIntent): Promise<ProviderPayment | null>;
  cancel(intent: PaymentIntent): Promise<ProviderPayment>;
}
export interface ShippingPolicy {
  label: string;
  quote(address: Address): { amountPaise: number; label: string };
}
export interface TaxPolicy {
  label: string;
  rate(classification: string | null): {
    rateBps: number;
    mode: 'inclusive' | 'exclusive';
  };
}
export function pincodeShipping(rates: Record<string, number>): ShippingPolicy {
  const approved = Object.freeze({ ...rates });
  return {
    label: 'Local demo delivery',
    quote(address) {
      const amountPaise = Object.hasOwn(approved, address.pincode)
        ? approved[address.pincode]
        : undefined;
      if (amountPaise === undefined)
        throw new ApplicationError(
          'VALIDATION',
          'Delivery is not available for this pincode.',
        );
      if (!Number.isSafeInteger(amountPaise) || amountPaise < 0)
        throw new ApplicationError('VALIDATION', 'Invalid shipping policy.');
      return {
        amountPaise,
        label: `Local demo delivery to ${address.pincode}`,
      };
    },
  };
}
/** Synthetic test fixture only. This is not a product GST classification or a tax invoice. */
export const demoTaxPolicy: TaxPolicy = {
  label: 'Demo tax fixture (0%); no tax invoice',
  rate: () => ({ rateBps: 0, mode: 'inclusive' }),
};
export function signMockWebhook(raw: Uint8Array, secret: string): string {
  return createHmac('sha256', secret).update(raw).digest('hex');
}
export function verifyMockWebhook(
  raw: Uint8Array,
  signature: string,
  secret: string,
  now = new Date(),
) {
  if (
    !/^[a-f0-9]{64}$/.test(signature) ||
    !timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(signMockWebhook(raw, secret), 'hex'),
    )
  )
    throw new ApplicationError('FORBIDDEN', 'Invalid provider signature.');
  let input: unknown;
  try {
    input = JSON.parse(Buffer.from(raw).toString('utf8'));
  } catch {
    throw new ApplicationError('VALIDATION', 'Invalid webhook body.');
  }
  const event = mockWebhookSchema.parse(input);
  if (Math.abs(Math.floor(now.getTime() / 1000) - event.timestamp) > 300)
    throw new ApplicationError(
      'FORBIDDEN',
      'Provider timestamp is outside the accepted window.',
    );
  return event;
}
