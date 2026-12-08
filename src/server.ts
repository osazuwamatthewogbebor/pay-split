import { parseEnv } from './config/env.js';
import { initSentry } from './config/sentry.js';
import { buildContainer } from './container.js';

const env = parseEnv();
initSentry(env.SENTRY_DSN, env.NODE_ENV);

const { app, pool, logger, outboxWorker, scheduler } = buildContainer(env);

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'PaySplit API server listening');
  outboxWorker.wake();
  scheduler.start();
});

const shutdown = (signal: string) => {
  logger.info({ signal }, 'Shutting down PaySplit server');
  scheduler.stop();
  outboxWorker.stop();
  server.close(() => {
    void pool.end().finally(() => {
      process.exit(0);
    });
  });
};

process.on('SIGTERM', () => {
  shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  shutdown('SIGINT');
});
