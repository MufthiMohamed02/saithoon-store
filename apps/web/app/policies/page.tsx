export const metadata = {
  title: 'Demo store policies',
  robots: { index: false },
};
export default function PoliciesPage() {
  return (
    <section className="section-wrap policy-page">
      <p className="eyebrow">Before you try the store</p>
      <h1>Demo store policies</h1>
      <p>
        This is a local demonstration. No real payment, shipment or delivery
        takes place. Use fictional contact and delivery details.
      </p>
      <section className="panel">
        <h2>Delivery</h2>
        <p>
          Demo checkout supports pincode 622001 with ₹30 delivery per order.
          Other pincodes are currently unavailable. Real service areas, delivery
          times and terms await approval.
        </p>
      </section>
      <section className="panel">
        <h2>Cancellation and refunds</h2>
        <p>
          You can cancel an unpaid demo order before shipment. Simulated paid
          orders require a refund workflow that is not yet available. Real
          return, refund and food-product policies await business review.
        </p>
      </section>
      <section className="panel">
        <h2>Privacy</h2>
        <p>
          This local demo retains account details, delivery addresses and order
          history. Guest order access relies on the original browser cookie.
          Sign in to a verified account to attach guest orders to your account.
        </p>
        <p>
          Launch privacy, retention and contact policies are pending approval.
        </p>
      </section>
      <section className="panel">
        <h2>Product information and tax</h2>
        <p>
          Demo imagery, ingredients and labels are illustrative. Displayed demo
          tax is a test fixture; receipts are not tax invoices. Verified product
          labels and final tax treatment are required before real sales.
        </p>
      </section>
    </section>
  );
}
