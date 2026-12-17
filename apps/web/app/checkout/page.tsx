import { cartSchema, purchaseConfigSchema } from '@saithoon/contracts';
import { serverApi } from '../../lib/api';
import { CheckoutForm } from '../../components/checkout-form';
export const metadata = {
  title: 'Checkout',
  robots: { index: false, follow: false },
};
export default async function CheckoutPage() {
  const [cart, config] = await Promise.all([
    serverApi('/api/v1/cart', cartSchema, true),
    serverApi('/api/v1/checkout/config', purchaseConfigSchema),
  ]);
  return (
    <section className="section-wrap">
      <CheckoutForm
        cart={cart}
        enabled={config.enabled}
        taxPolicy={config.taxPolicy}
      />
    </section>
  );
}
