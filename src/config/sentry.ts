import * as Sentry from '@sentry/node';
import { nodeProfilingIntegration } from '@sentry/profiling-node';

let sentryEnabled = false;

export function initSentry(dsn: string | undefined, environment: string): void {
  if (!dsn || dsn.trim() === '') return;
  Sentry.init({
    dsn,
    environment,
    tracesSampleRate: 0.1,
    integrations: [nodeProfilingIntegration() as never],
    profileSessionSampleRate: 1.0,
    profileLifecycle: 'trace',
    beforeSend(event) {
      if (event.request?.headers) {
        delete event.request.headers['authorization'];
        delete event.request.headers['cookie'];
        delete event.request.headers['x-paystack-signature'];
      }
      return event;
    },
  });
  sentryEnabled = true;
}

export function captureExceptionSafe(err: unknown, context?: Record<string, unknown>): void {
  if (!sentryEnabled) return;
  Sentry.withScope((scope) => {
    if (context) {
      scope.setContext('paysplit', context);
    }
    Sentry.captureException(err);
  });
}
