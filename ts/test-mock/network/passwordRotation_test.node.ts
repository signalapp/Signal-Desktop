// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import createDebug from 'debug';
import { assert } from 'chai';

import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import { MINUTE } from '../../util/durations/index.std.ts';

export const debug = createDebug('mock:test:passwordRotation');

describe('passwordRotation', function (this: Mocha.Suite) {
  this.timeout(MINUTE);
  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    bootstrap = new Bootstrap({ contactCount: 0, unknownContactCount: 1 });
    await bootstrap.init();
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

  it('reconnects after password rotation', async () => {
    const {
      desktop,
      server,
      unknownContacts: [contact],
    } = bootstrap;
    assert(contact != null);

    const oldPassword = server.getDevicePassword(desktop);
    await app.rotatePassword();
    const newPassword = server.getDevicePassword(desktop);

    assert.notStrictEqual(oldPassword, newPassword);

    debug('sending regular text message');
    await contact.sendText(desktop, 'hello');

    const page = await app.getWindow();
    const leftPane = page.locator('#LeftPane');

    const conversationListItem = leftPane.getByRole('button', {
      name: 'Chat with Unknown contact',
    });
    await conversationListItem.getByText('Message Request').click();
  });
});
