import { cartSchema } from '@saithoon/contracts';
import { serverApi } from '../../lib/api';
import { CartView } from '../../components/cart-view';
export const metadata = {
  title: 'Your cart',
  robots: { index: false, follow: false },
};
export default async function CartPage() {
  const cart = await serverApi('/api/v1/cart', cartSchema, true);
  return (
    <section className="section-wrap">
      <CartView initial={cart} />
    </section>
  );
}
