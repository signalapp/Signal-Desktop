// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import createDebug from 'debug';
import { StorageState, EMPTY_DATA_MESSAGE } from '@signalapp/mock-server';
import type { Group, PrimaryDevice, Proto } from '@signalapp/mock-server';

import type { App } from '../playwright.node.ts';
import * as durations from '../../util/durations/index.std.ts';
import { Bootstrap } from '../bootstrap.node.ts';

export const debug = createDebug('mock:test:sendSync');

describe('sendSync', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;
  let group: Group;
  let members: ReadonlyArray<PrimaryDevice>;

  beforeEach(async () => {
    bootstrap = new Bootstrap();
    await bootstrap.init();

    const { contacts, phone } = bootstrap;
    members = contacts.slice(4);
    group = await phone.createGroup({
      title: 'Mock Group',
      members: [phone, ...members],
    });

    // Before linking, so it can't conflict with the app's first upload
    await phone.setStorageState(
      StorageState.getEmpty()
        .updateAccount({
          profileKey: phone.profileKey.serialize(),
          givenName: phone.profileName,
        })
        .addGroup(group, { whitelisted: true })
        .pinGroup(group)
    );

    app = await bootstrap.link();
  });

  afterEach(async function (this: Mocha.Context) {
    if (!bootstrap) {
      return;
    }

    await bootstrap.maybeSaveLogs(this.currentTest, app);
    await app.close();
    await bootstrap.teardown();
  });

  it('processes a send sync in a group', async () => {
    const { desktop, phone } = bootstrap;

    const window = await app.getWindow();

    debug('Send a group sync sent message from phone');
    const messageBody = 'Hi everybody!';
    const timestamp = bootstrap.getTimestamp();
    const originalDataMessage: Proto.DataMessage.Params = {
      ...EMPTY_DATA_MESSAGE,
      body: messageBody,
      timestamp: BigInt(timestamp),
      groupV2: {
        masterKey: group.masterKey,
        revision: group.revision,
        groupChange: null,
      },
    };
    const content: Proto.Content.Params = {
      content: {
        syncMessage: {
          content: {
            sent: {
              timestamp: BigInt(timestamp),
              message: originalDataMessage,
              unidentifiedStatus: members.map(member => ({
                destinationServiceIdBinary: member.device.aciBinary,
                destination: member.device.number,
                unidentified: null,
                destinationPniIdentityKey: null,
                destinationServiceId: null,
              })),
              destinationE164: null,
              expirationStartTimestamp: null,
              isRecipientUpdate: null,
              storyMessage: null,
              storyMessageRecipients: null,
              editMessage: null,
              destinationServiceIdBinary: null,
              destinationServiceId: null,
            },
          },
          read: null,
          stickerPackOperation: null,
          viewed: null,
          padding: null,
        },
      },
      pniSignatureMessage: null,
      senderKeyDistributionMessage: null,
    };
    const sendOptions = {
      timestamp,
    };
    await phone.sendRaw(desktop, content, sendOptions);

    debug('opening conversation');
    const leftPane = window.locator('#LeftPane');

    await leftPane
      .locator('.module-conversation-list__item--contact-or-conversation')
      .first()
      .click();

    debug('checking for latest message');
    await window.locator(`.module-message__text >> "${messageBody}"`).waitFor();
  });
});
