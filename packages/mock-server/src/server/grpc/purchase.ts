// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { RequestHandler } from 'micro';
import { Server } from '../base';
import { grpcRoute } from './utils/route';

/**
 * Routes for [product_configuration.proto](../../../protos/server/org/signal/chat/product_configuration.proto).
 * Keep routes in the same order as they are declared in the proto file.
 */
export function createPurchaseRoutes(
  server: Server,
): ReadonlyArray<RequestHandler> {
  const onGetConfiguration = grpcRoute(
    server,
    'org.signal.chat.purchase.ProductConfiguration/GetConfiguration',
    async () => {
      // TODO: Serve currencies, badge levels and backup levels
      return {
        currencies: new Map(),
        badgeLevels: new Map(),
        backup: { levels: new Map(), freeTierMediaDays: 0n },
        sepaMaximumEuros: 0n,
        login: {
          level: 0n,
          playProductId: '',
          playOptionId: '',
          appStoreProductId: '',
        },
      };
    },
  );

  return [onGetConfiguration];
}
