// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { expect } from 'playwright/test';
import * as durations from '../../util/durations/index.std.ts';
import type { PrimaryDevice } from '@signalapp/mock-server';
import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  getTimelineMessageWithText,
  selectAxoOption,
} from '../helpers.node.ts';

describe('settings', function (this: Mocha.Suite) {
  this.timeout(durations.MINUTE);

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

  it('settings tab and all panes load when opened', async () => {
    const window = await app.getWindow();

    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('heading', { name: 'Settings' }).waitFor();

    await window.getByRole('button', { name: 'General' }).click();
    await window.getByRole('listitem', { name: 'Device Name' }).waitFor();

    await window.getByRole('button', { name: 'Appearance' }).click();
    await window.getByRole('listitem', { name: 'Language' }).waitFor();

    await window.getByRole('button', { name: 'Chats' }).click();
    await window.getByRole('listitem', { name: 'Spell check text' }).waitFor();

    await window.getByRole('button', { name: 'Calls' }).click();
    await window
      .getByRole('listitem', { name: 'Enable incoming calls' })
      .waitFor();

    await window.getByRole('button', { name: 'Notifications' }).click();
    await window
      .getByRole('listitem', { name: 'Enable notifications' })
      .waitFor();

    await window.getByRole('button', { name: 'Privacy' }).click();
    await window
      .getByRole('listitem', { name: 'Read receipts', exact: true })
      .waitFor();

    await window.getByRole('button', { name: 'Data usage' }).click();
    await window
      .getByRole('listitem', { name: 'Sent media quality' })
      .waitFor();
  });

  it('can change the theme', async () => {
    const window = await app.getWindow();

    await window.locator('.NavTabs__ItemIcon--Settings').click();
    await window.getByRole('heading', { name: 'Settings' }).waitFor();
    await window.getByRole('button', { name: 'Appearance' }).click();

    const theme = window.getByRole('combobox', { name: 'Theme' });

    await selectAxoOption(window, theme, { name: 'Dark', exact: true });
    await expect(theme).toContainText('Dark');
    await expect(window.locator('body')).toContainClass('dark-theme');

    await selectAxoOption(window, theme, { name: 'Light', exact: true });
    await expect(theme).toContainText('Light');
    await expect(window.locator('body')).not.toContainClass('dark-theme');
  });

  it('can change the time format without restarting', async () => {
    const { contacts, desktop } = bootstrap;
    const [friend] = contacts as [PrimaryDevice];
    const window = await app.getWindow();

    // Older than an hour, so the timestamp shows a time instead of "Xm"
    await friend.sendText(desktop, 'hello', {
      timestamp: Date.now() - 2 * durations.HOUR,
    });

    const timeFormat = window.getByRole('combobox', { name: 'Time format' });
    const messageTime = getTimelineMessageWithText(window, 'hello').locator(
      '.module-message__metadata__date'
    );

    async function selectTimeFormat(name: string) {
      await window.locator('.NavTabs__ItemIcon--Settings').click();
      await window.getByRole('button', { name: 'Appearance' }).click();
      await selectAxoOption(window, timeFormat, { name, exact: true });
      await expect(timeFormat).toContainText(name);
      await window.locator('.NavTabs__ItemIcon--Chats').click();
    }

    await selectTimeFormat('12-hour');
    await clickOnConversation(window, friend);
    await expect(messageTime).toHaveText(/^\d{1,2}:\d{2}\s(AM|PM)$/);

    await selectTimeFormat('24-hour');
    await expect(messageTime).toHaveText(/^\d{2}:\d{2}$/);
  });
});
