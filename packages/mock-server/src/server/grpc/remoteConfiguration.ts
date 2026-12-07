// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Buffer } from 'buffer';
import { RequestHandler } from 'micro';
import { Server } from '../base';
import { authenticatedGrpcRoute } from './utils/route';

const BADGES_ETAG = Buffer.from('mock-badges');

/**
 * Routes for [remote_configuration.proto](../../../protos/server/org/signal/chat/remote_configuration.proto).
 * Keep routes in the same order as they are declared in the proto file.
 */
export function createRemoteConfigurationRoutes(
  server: Server,
): ReadonlyArray<RequestHandler> {
  const onGetBadges = authenticatedGrpcRoute(
    server,
    'org.signal.chat.remoteconfiguration.RemoteConfiguration/GetBadges',
    async ({ etag }) => {
      if (BADGES_ETAG.equals(etag)) {
        return { response: { etagMatched: true } };
      }
      // TODO: Serve badge configuration
      return {
        response: {
          taggedBadges: {
            badges: { badges: new Map() },
            etag: BADGES_ETAG,
          },
        },
      };
    },
  );

  return [onGetBadges];
}
