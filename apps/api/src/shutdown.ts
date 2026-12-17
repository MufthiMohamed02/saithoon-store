import type { FastifyInstance } from 'fastify';

export function installShutdown(app: FastifyInstance): void {
  let closing = false;
  const stop = (signal: NodeJS.Signals) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, 'Draining API');
    const deadline = setTimeout(() => {
      app.log.error('Shutdown deadline exceeded');
      process.exit(1);
    }, 10_000);
    deadline.unref();
    void app.close().then(
      () => {
        clearTimeout(deadline);
      },
      () => {
        clearTimeout(deadline);
        app.log.error('API shutdown failed');
        process.exitCode = 1;
      },
    );
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  app.addHook('onClose', async () => {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  });
}
