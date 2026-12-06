// Notifications (ARCHITECTURE §10): one entry point, send(), with templates as i18n messages,
// consent records, a hashed notification log, the email channel over HTTPS, and the delivery
// handler the worker runs for the notify.deliver queue.
export {
  ATTEMPTS_PER_CHANNEL,
  CHANNELS,
  DEFAULT_CHANNEL_ORDER,
  type Channel,
  type Purpose,
} from './channels.js';
export {
  notificationChannels,
  readNotifyWorkerConfig,
  type NotifyConfigResult,
  type NotifyWorkerConfig,
} from './config.js';
export { consentAllows, recordConsent, type ConsentInput } from './consent.js';
export {
  createNotificationHandler,
  NotificationDeliveryError,
  type ChannelAdapter,
  type ChannelAdapters,
  type DeliveryErrorCode,
  type DeliveryOptions,
  type DeliveryOutcome,
  type NotificationHandlerDeps,
} from './deliver.js';
export { resendEmailProvider, stubEmailProvider, type EmailProvider } from './email.js';
export { EVENTS, type EventName, type ValuesOf } from './events.js';
export { InvalidRecipientError, RecipientHashKey, type Recipient } from './recipient.js';
export { RenderedMessage, RenderError } from './render.js';
export { Secret } from './secret.js';
export { InvalidValuesError, send, type SendRequest, type SendResult } from './send.js';
