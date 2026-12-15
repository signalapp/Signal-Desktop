// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { Proto, type StorageStateRecord } from '@signalapp/mock-server';

import * as durations from '../../util/durations/index.std.ts';
import type { App, Bootstrap } from './fixtures.node.ts';
import { initStorage, debug } from './fixtures.node.ts';

const IdentifierType = Proto.ManifestRecord.Identifier.Type;

describe('storage service', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    ({ bootstrap, app } = await initStorage());
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }

    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('should drop gv1 record if there is a matching gv2 record', async () => {
    const { phone } = bootstrap;

    debug('adding both records');
    {
      const state = await phone.expectStorageState('consistency check');

      const groupV1Id = Buffer.from('Wi9258rCEp7AdSdp+jCMlQ==', 'base64');
      const masterKey = Buffer.from(
        '2+rdvzFGCOJI8POHcPNZHrYQWS/JXmT63R5OXKxhrPk=',
        'base64'
      );

      const updatedState = await phone.setStorageState(
        state
          .addRecord({
            type: IdentifierType.GROUPV1,
            record: {
              groupV1: {
                id: groupV1Id,
              },
            },
          })
          .addRecord({
            type: IdentifierType.GROUPV2,
            record: {
              groupV2: {
                masterKey,
                blocked: null,
                whitelisted: null,
                archived: null,
                markedUnread: null,
                mutedUntilTimestamp: null,
                dontNotifyForMentionsIfMuted: null,
                hideStory: null,
                storySendMode: null,
                avatarColor: null,
              },
            },
          })
      );

      debug('sending fetch storage');
      await phone.sendFetchStorage({
        timestamp: bootstrap.getTimestamp(),
      });
      await app.waitForManifestVersion(updatedState.version);

      // Dropped records are only deleted with the next upload
      await app.uploadStorageService();

      debug('waiting for next storage state');
      const nextState = await phone.waitForStorageState({
        after: updatedState,
        predicate: storageState =>
          !storageState.hasRecord(({ type }) => {
            return type === IdentifierType.GROUPV1;
          }),
      });

      assert.isTrue(
        nextState.hasRecord(({ type, record }) => {
          if (type !== IdentifierType.GROUPV2 || record.groupV2 == null) {
            return false;
          }

          if (!record.groupV2.masterKey?.length) {
            return false;
          }
          return Buffer.from(masterKey).equals(record.groupV2.masterKey);
        }),
        'should have gv2 record'
      );
    }
  });

  it('should drop duplicate account record', async () => {
    const { phone } = bootstrap;

    debug('duplicating account record');
    const state = await phone.expectStorageState('consistency check');

    const oldAccount = state.findRecord(
      (
        record
      ): record is StorageStateRecord<{
        record: 'account';
        account: Proto.AccountRecord.Params;
      }> => {
        return record.type === IdentifierType.ACCOUNT;
      }
    );
    if (oldAccount === undefined) {
      throw new Error('should have initial account record');
    }

    const updatedState = await phone.setStorageState(
      state
        .addRecord({
          type: IdentifierType.ACCOUNT,
          record: oldAccount.record,
        })
        .updateManyAccounts({})
    );

    debug('sending fetch storage');
    await phone.sendFetchStorage({
      timestamp: bootstrap.getTimestamp(),
    });
    await app.waitForManifestVersion(updatedState.version);

    // Dropped records are only deleted with the next upload
    await app.uploadStorageService();

    debug('waiting for next storage state');
    const nextState = await phone.waitForStorageState({
      after: updatedState,
      predicate: storageState =>
        !storageState.hasRecord(({ type, key }) => {
          return type === IdentifierType.ACCOUNT && key.equals(oldAccount.key);
        }),
    });

    assert.isTrue(
      nextState.hasRecord(({ type }) => {
        return type === IdentifierType.ACCOUNT;
      }),
      'should have new account record'
    );
  });
});
