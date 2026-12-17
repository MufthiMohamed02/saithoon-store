import type { OrdersService } from '@saithoon/orders';
import type { Mailer } from '@saithoon/integrations';

/** At-least-once delivery outside transactions; adapters receive a stable dedupe key. */
export function createNotificationsService(
  orders: OrdersService,
  mailer: Mailer,
  publicUrl: string,
) {
  return {
    async processDue(limit = 20) {
      let checked = 0,
        failures = 0;
      for (let i = 0; i < limit; i++) {
        const claim = await orders.claimNotification();
        if (!claim) break;
        checked++;
        const { event, order, token } = claim;
        let delivered = false;
        try {
          await mailer.send({
            idempotencyKey: event.id,
            to: order.address.email,
            subject: `Saithoon demo order: ${event.type.replaceAll('.', ' ')}`,
            text: `Local demo only. No real payment or delivery.\nOrder: ${order.id}\nUpdate ${String(event.payload.version)}: ${event.type}\nPayment: ${String(event.payload.paymentStatus)}\nFulfillment: ${String(event.payload.fulfillmentStatus)}\nView with your owning account or guest cookie: ${new URL(`/orders/${order.id}`, publicUrl).href}`,
          });
          delivered = true;
        } catch {
          failures++;
        }
        await orders.finishNotification(
          event.id,
          token,
          delivered,
          event.attempts + 1,
        );
      }
      return { checked, failures };
    },
  };
}
