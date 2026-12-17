import type { Totals } from '@saithoon/contracts';
import { formatInr } from '@saithoon/shared-kernel';
export function PurchaseTotals({ totals }: { totals: Totals }) {
  return (
    <dl className="purchase-totals">
      <div>
        <dt>Items</dt>
        <dd>{formatInr(totals.subtotalPaise)}</dd>
      </div>
      {totals.discountPaise > 0 && (
        <div>
          <dt>Discount</dt>
          <dd>−{formatInr(totals.discountPaise)}</dd>
        </div>
      )}
      <div>
        <dt>Delivery</dt>
        <dd>{formatInr(totals.shippingPaise)}</dd>
      </div>
      <div>
        <dt>Tax amount</dt>
        <dd>{formatInr(totals.taxPaise)}</dd>
      </div>
      <div className="total">
        <dt>Total</dt>
        <dd>{formatInr(totals.totalPaise)}</dd>
      </div>
    </dl>
  );
}
