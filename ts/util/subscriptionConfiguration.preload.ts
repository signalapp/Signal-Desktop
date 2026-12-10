// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  PaymentMethod as LibsignalPaymentMethod,
  PurchaseProductConfiguration,
} from '@signalapp/libsignal-client/dist/net.js';
import { BigUint64 } from '@signalapp/types';
import { getPurchaseProductConfiguration } from '../textsecure/WebAPI.preload.ts';
import { getBadgesFromConfiguration } from '../badges/badgeConfiguration.preload.ts';
import type { BadgeType } from '../badges/types.std.ts';
import {
  PaymentMethod,
  type HumanDonationAmount,
  type OneTimeDonationHumanAmounts,
} from '../types/Donations.std.ts';
import {
  brandStripeDonationAmount,
  toHumanDonationAmount,
} from './currency.dom.ts';
import { HOUR } from './durations/index.std.ts';
import { isInPast } from './timestamp.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { TaskDeduplicator } from './TaskDeduplicator.std.ts';

const log = createLogger('subscriptionConfiguration');

const SUBSCRIPTION_CONFIG_CACHE_TIME = HOUR;

let cachedSubscriptionConfig: PurchaseProductConfiguration | undefined;
let cachedSubscriptionConfigExpiresAt: number | undefined;

function isCacheRefreshNeeded(): boolean {
  return (
    cachedSubscriptionConfig == null ||
    cachedSubscriptionConfigExpiresAt == null ||
    isInPast(cachedSubscriptionConfigExpiresAt)
  );
}

async function getCachedSubscriptionConfiguration(): Promise<PurchaseProductConfiguration> {
  return getCachedSubscriptionConfigurationDedup.run();
}

const getCachedSubscriptionConfigurationDedup = new TaskDeduplicator(
  'getCachedSubscriptionConfiguration',
  () => _getCachedSubscriptionConfiguration()
);

async function _getCachedSubscriptionConfiguration(): Promise<PurchaseProductConfiguration> {
  if (isCacheRefreshNeeded()) {
    cachedSubscriptionConfig = undefined;
  }

  if (cachedSubscriptionConfig != null) {
    return cachedSubscriptionConfig;
  }

  log.info('Refreshing config cache');
  const response = await getPurchaseProductConfiguration();

  cachedSubscriptionConfig = response;
  cachedSubscriptionConfigExpiresAt =
    Date.now() + SUBSCRIPTION_CONFIG_CACHE_TIME;

  return response;
}

/** Desktop only supports card and PayPal donations */
const PAYMENT_METHODS: Record<LibsignalPaymentMethod, PaymentMethod | null> = {
  card: PaymentMethod.Card,
  payPal: PaymentMethod.Paypal,
  sepaDebit: null,
  ideal: null,
  googlePlayBilling: null,
  appleAppStore: null,
};

function toHumanAmount(amount: number, currency: string): HumanDonationAmount {
  return toHumanDonationAmount({
    amount: brandStripeDonationAmount(amount),
    currency,
  });
}

function toHumanAmounts(
  currency: string,
  config: PurchaseProductConfiguration.CurrencyConfiguration
): OneTimeDonationHumanAmounts[string] | null {
  const supportedPaymentMethods: Array<PaymentMethod> = [];
  for (const method of config.supportedPaymentMethods) {
    const paymentMethod = PAYMENT_METHODS[method];
    if (paymentMethod != null) {
      supportedPaymentMethods.push(paymentMethod);
    }
  }
  if (supportedPaymentMethods.length === 0) {
    return null;
  }

  const oneTime: Record<string, Array<HumanDonationAmount>> = {};
  for (const [level, amounts] of config.oneTimeDonationAmounts) {
    const humanAmounts = amounts.map(amount => {
      return toHumanAmount(amount, currency);
    });
    oneTime[level.toString()] = humanAmounts;
  }

  return {
    minimum: toHumanAmount(config.minimum, currency),
    oneTime,
    supportedPaymentMethods,
  };
}

async function getCachedDonationHumanAmounts(): Promise<OneTimeDonationHumanAmounts> {
  const { currencies } = await getCachedSubscriptionConfiguration();
  const result: OneTimeDonationHumanAmounts = {};
  for (const [currency, config] of currencies) {
    const amounts = toHumanAmounts(currency, config);
    if (amounts != null) {
      result[currency] = amounts;
    }
  }
  return result;
}

export async function maybeHydrateDonationConfigCache(): Promise<void> {
  if (!isCacheRefreshNeeded()) {
    return;
  }

  const amounts = await getCachedDonationHumanAmounts();
  window.reduxActions.donations.hydrateConfigCache(amounts);
}

export async function getBadgeForDonationLevel(
  level: number,
  updatesUrl: string
): Promise<BadgeType | null> {
  const { badgeLevels } = await getCachedSubscriptionConfiguration();
  const levelConfig = badgeLevels.get(BigUint64.fromNumber(level));
  if (levelConfig == null) {
    return null;
  }

  const badges = await getBadgesFromConfiguration(
    [levelConfig.badgeId],
    null,
    updatesUrl
  );
  if (badges == null) {
    return null;
  }
  return badges[0] ?? null;
}
