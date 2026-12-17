import { z } from 'zod';
import { requireAdminPage } from '../../../lib/admin';
import { serverApi } from '../../../lib/api';
import { NotificationFailures } from '../../../components/notification-failures';
export default async function NotificationsPage() {
  await requireAdminPage();
  const rows = await serverApi(
    '/api/v1/admin/notifications/failed',
    z
      .object({
        id: z.string(),
        orderId: z.string(),
        attempts: z.number().int(),
        lastError: z.string().nullable(),
      })
      .array(),
    true,
  );
  return (
    <>
      <p className="eyebrow">Local delivery</p>
      <h1>Notifications</h1>
      <p>
        Order updates are captured locally. The worker retries failures up to
        eight times before pausing them here.
      </p>
      <p>
        Resolve the mail capture issue, then retry. No external email is sent.
      </p>
      <NotificationFailures initial={rows} />
    </>
  );
}
