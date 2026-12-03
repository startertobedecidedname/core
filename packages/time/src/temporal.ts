// The one place that imports the Temporal polyfill (ARCHITECTURE §5). Everything else imports
// Temporal from @platform/time, so a later switch to the native implementation is one line.
export { Temporal } from '@js-temporal/polyfill';
