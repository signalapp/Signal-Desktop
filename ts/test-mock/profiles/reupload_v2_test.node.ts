// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import createDebug from 'debug';
import { assert } from 'chai';

import type { ProfileFetch } from '@signalapp/mock-server';

import * as durations from '../../util/durations/index.std.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import type { App } from '../bootstrap.node.ts';
import { clickOnConversationWithAci } from '../helpers.node.ts';

export const debug = createDebug('mock:test:profiles:reupload-v2');

const MAX_FETCH_ATTEMPTS = 5;
const FETCH_TIMEOUT = 10 * durations.SECOND;

describe('profiles/reupload-v2', function (this: Mocha.Suite) {
  this.timeout(2 * durations.MINUTE);

  let bootstrap: Bootstrap;
  let app: App;

  beforeEach(async () => {
    bootstrap = new Bootstrap();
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

  it('re-uploads our v1 profile as v2', async () => {
    const { desktop, phone, server } = bootstrap;
    const window = await app.getWindow();
    const conversationStack = window.locator('.Inbox__conversation-stack');

    debug('opening Note to Self');
    await phone.sendText(desktop, 'hello', { withProfileKey: true });
    await clickOnConversationWithAci(window, desktop.aci);

    // Opening chat settings fetches the profile; null if it went through REST
    async function fetchOwnProfile(): Promise<ProfileFetch | null> {
      debug('opening chat settings');
      await conversationStack
        .getByRole('button', { name: 'More Info' })
        .click();
      await window.getByRole('menuitem', { name: 'Chat settings' }).click();

      let fetch: ProfileFetch | null = null;
      try {
        fetch = await server.waitForProfileFetch(desktop.aci, FETCH_TIMEOUT);
      } catch {
        debug('no v2 profile fetch');
      }

      debug('closing chat settings');
      await conversationStack
        .locator('.ConversationPanel__header__back-button')
        .click();
      return fetch;
    }

    // Background refreshes fetch our profile too, so skip past them
    async function fetchOwnProfileUntil(
      predicate: (fetch: ProfileFetch) => boolean
    ): Promise<ProfileFetch> {
      for (let attempt = 0; attempt < MAX_FETCH_ATTEMPTS; attempt += 1) {
        // oxlint-disable-next-line no-await-in-loop
        const fetch = await fetchOwnProfile();
        debug('profile fetch', fetch);
        if (fetch != null && predicate(fetch)) {
          return fetch;
        }
      }
      throw new Error('No matching profile fetch');
    }

    debug('fetching our v1 profile');
    const firstFetch = await fetchOwnProfileUntil(() => true);
    assert.strictEqual(firstFetch.result, 'legacyProfile');

    debug('waiting for our profile to be re-uploaded as v2');
    await fetchOwnProfileUntil(fetch => fetch.result === 'profile');

    // TODO: Check the next fetch sends the stored etag once the mock returns etags

    debug('checking our profile name is unchanged');
    await window.getByTestId('NavTabsItem--Settings').click();
    await window.getByText(phone.profileName).first().waitFor();
  });
});
