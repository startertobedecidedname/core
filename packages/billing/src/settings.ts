// The billing settings of one business (PRODUCT §3, ARCHITECTURE §9): the fee rate, the trial and
// the dunning schedule, each resolved through the settings registry (a business's own value where
// the setting allows one, else the platform value, else the default). The fee accrual (P1-19), the
// dunning job (P1-22) and the trial lifecycle (P1-23) read their settings here, never as constants.
import { readSetting, type SettingValue, type TenantContext } from '@platform/db';

export interface BillingSettings {
  /** The service fee rate, in integer basis points (8% = 800). */
  readonly feeBps: number;
  /** The free trial's length from publish, in days. */
  readonly trialDays: number;
  /** The service fee during the trial. */
  readonly trialFeeMode: SettingValue<'trial.feeMode'>;
  /** Days after a failed charge on which it is retried, ascending. */
  readonly dunningRetryDays: readonly number[];
  /** Day after a failed charge on which ordering pauses, always after the last retry. */
  readonly dunningPauseDay: number;
}

/** The context business's billing settings, read in its transaction. */
export async function billingSettings(ctx: TenantContext): Promise<BillingSettings> {
  return {
    feeBps: await readSetting(ctx, 'fee.bps'),
    trialDays: await readSetting(ctx, 'trial.days'),
    trialFeeMode: await readSetting(ctx, 'trial.feeMode'),
    dunningRetryDays: await readSetting(ctx, 'dunning.retryDays'),
    dunningPauseDay: await readSetting(ctx, 'dunning.pauseDay'),
  };
}
