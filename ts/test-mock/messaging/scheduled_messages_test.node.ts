// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { expect } from 'playwright/test';
import type { Page } from 'playwright';
import type { PrimaryDevice } from '@signalapp/mock-server';

import * as durations from '../../util/durations/index.std.ts';
import type { App } from '../playwright.node.ts';
import { Bootstrap } from '../bootstrap.node.ts';
import {
  clickOnConversation,
  getTimeline,
  typeIntoInput,
  waitForEnabledComposer,
} from '../helpers.node.ts';

function getLocalDateInputValue(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function getLocalTimeInputValue(date: Date): string {
  return [
    String(date.getHours()).padStart(2, '0'),
    String(date.getMinutes()).padStart(2, '0'),
  ].join(':');
}

describe('scheduled messages', function (this: Mocha.Suite) {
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

  async function setupConversation(window: Page): Promise<PrimaryDevice> {
    const { contacts, desktop } = bootstrap;
    const [friend] = contacts as [PrimaryDevice];

    await friend.sendText(desktop, 'hello', {
      timestamp: bootstrap.getTimestamp(),
    });

    await clickOnConversation(window, friend);
    await getTimeline(window)
      .locator('.module-message__text')
      .getByText('hello', { exact: true })
      .waitFor();

    // Opening the message request enables profile sharing, which sends a
    // profile key message to the friend.
    const { dataMessage: profileKeyMsg } = await friend.waitForMessage();
    assert(profileKeyMsg.profileKey != null, 'Profile key message');

    return friend;
  }

  async function dismissEducationDialog(window: Page): Promise<void> {
    const education = window.getByRole('alertdialog', {
      name: 'Scheduled Messages',
    });
    await education.waitFor({ state: 'visible' }).catch(() => undefined);
    if (await education.isVisible()) {
      await education.getByRole('button', { name: 'Got it' }).click();
      await expect(education).toBeHidden();
    }
  }

  async function scheduleFromContextMenu(
    window: Page,
    body: string
  ): Promise<void> {
    const input = await waitForEnabledComposer(window);
    // NOTE: `fill()` doesn't trigger Quill's change events, so the send button
    // (which is only rendered when the composer is dirty) wouldn't appear.
    await input.pressSequentially(body);
    await expect(input).toHaveText(body);

    // The send button only exists in the expanded composer.
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await input.press(`${mod}+Shift+K`);
    await expect(
      window.getByRole('button', { name: 'Send Message' })
    ).toBeVisible();

    await window
      .getByRole('button', { name: 'Send Message' })
      .click({ button: 'right' });
    await window.getByRole('menuitem', { name: 'Schedule message' }).click();

    const modal = window.getByTestId('ScheduleMessageModal');
    await expect(modal).toBeVisible();
    await modal.getByRole('radio', { name: 'Later today' }).check();
    await modal.getByRole('button', { name: 'Schedule', exact: true }).click();
    await expect(modal).toBeHidden();

    await expect(input).toHaveText('');
  }

  async function openScheduledMessagesPanel(window: Page): Promise<void> {
    await window.getByRole('button', { name: 'View', exact: true }).click();
    await window
      .locator('.ConversationPanel__header__info__title', {
        hasText: 'Scheduled Messages',
      })
      .waitFor();
  }

  it('schedules a message and lists it in the panel', async () => {
    const window = await app.getWindow();
    await setupConversation(window);

    await scheduleFromContextMenu(window, 'scheduled hello');

    // The first-time education dialog is shown once.
    const education = window.getByRole('alertdialog', {
      name: 'Scheduled Messages',
    });
    await expect(education).toBeVisible();
    await expect(
      window.locator('.Toast').filter({ hasText: 'Message scheduled for' })
    ).toBeVisible();
    await dismissEducationDialog(window);

    // Conversation header banner.
    await expect(window.getByText('1 scheduled message')).toBeVisible();

    await openScheduledMessagesPanel(window);

    await expect(
      window.getByRole('button', { name: 'Send Now' })
    ).toBeVisible();
    await expect(
      window.getByRole('button', { name: 'Reschedule' })
    ).toBeVisible();
    await expect(window.getByRole('button', { name: 'Edit' })).toBeVisible();
    await expect(window.getByRole('button', { name: 'Delete' })).toBeVisible();
    await expect(window.getByText('scheduled hello')).toBeVisible();
  });

  it('opens the schedule modal with the keyboard shortcut', async () => {
    const window = await app.getWindow();
    await setupConversation(window);

    const input = await waitForEnabledComposer(window);
    await typeIntoInput(input, 'shortcut hello', '');

    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await input.press(`${mod}+Shift+Enter`);

    const modal = window.getByTestId('ScheduleMessageModal');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(modal).toBeHidden();
    await expect(input).toHaveText('shortcut hello');
  });

  it('sends a scheduled message now', async () => {
    const window = await app.getWindow();
    const friend = await setupConversation(window);

    await scheduleFromContextMenu(window, 'send me now');
    await dismissEducationDialog(window);

    await openScheduledMessagesPanel(window);
    await window.getByRole('button', { name: 'Send Now' }).click();

    const { dataMessage } = await friend.waitForMessage();
    assert.strictEqual(dataMessage.body, 'send me now');

    await expect(window.getByText('No scheduled messages')).toBeVisible();
    await expect(window.getByText('1 scheduled message')).toBeHidden();
  });

  it('reschedules, edits, and deletes a scheduled message', async () => {
    const window = await app.getWindow();
    await setupConversation(window);

    await scheduleFromContextMenu(window, 'original body');
    await dismissEducationDialog(window);

    await openScheduledMessagesPanel(window);

    // Reschedule
    await window.getByRole('button', { name: 'Reschedule' }).click();
    const rescheduleModal = window.getByTestId('RescheduleMessageModal');
    await expect(rescheduleModal).toBeVisible();

    const newTime = new Date(Date.now() + 2 * durations.HOUR);
    await rescheduleModal
      .locator('input[type="date"]')
      .fill(getLocalDateInputValue(newTime));
    await rescheduleModal
      .locator('input[type="time"]')
      .fill(getLocalTimeInputValue(newTime));
    await rescheduleModal
      .getByRole('button', { name: 'Reschedule', exact: true })
      .click();
    await expect(rescheduleModal).toBeHidden();
    await expect(window.getByText('original body')).toBeVisible();

    // Edit
    await window.getByRole('button', { name: 'Edit', exact: true }).click();
    const editModal = window.getByTestId('EditScheduledMessageModal');
    await expect(editModal).toBeVisible();
    await editModal.locator('textarea').fill('edited body');
    await editModal.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(editModal).toBeHidden();
    await expect(window.getByText('edited body')).toBeVisible();

    // Delete
    await window.getByRole('button', { name: 'Delete', exact: true }).click();
    const dialog = window.getByRole('alertdialog', { name: 'Delete' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(dialog).toBeHidden();

    await expect(window.getByText('No scheduled messages')).toBeVisible();
    await expect(window.getByText('1 scheduled message')).toBeHidden();
  });

  it('sends a scheduled message that became due while the app was closed', async () => {
    const window = await app.getWindow();
    const friend = await setupConversation(window);

    await scheduleFromContextMenu(window, 'startup hello');
    await dismissEducationDialog(window);

    // Move the scheduled message into the past so it is due on next launch.
    const scheduled = await window.evaluate(async () => {
      const ci = (
        globalThis as unknown as {
          SignalCI?: {
            getScheduledMessages(): Promise<
              ReadonlyArray<{ id: string; scheduledSendAt?: number }>
            >;
          };
        }
      ).SignalCI;
      return ci?.getScheduledMessages();
    });
    assert.strictEqual(scheduled?.length, 1, 'expected a scheduled message');
    const [scheduledMessage] = scheduled ?? [];
    assert(scheduledMessage, 'expected a scheduled message');

    const didUpdate = await window.evaluate(
      async ({ id, timestamp }) => {
        const ci = (
          globalThis as unknown as {
            SignalCI?: {
              updateScheduledSendAt(
                messageId: string,
                scheduledSendAt: number | null
              ): Promise<boolean>;
            };
          }
        ).SignalCI;
        return ci?.updateScheduledSendAt(id, timestamp);
      },
      { id: scheduledMessage.id, timestamp: Date.now() - durations.MINUTE }
    );
    assert.isTrue(didUpdate, 'expected to move the message into the past');

    await app.close();
    app = await bootstrap.startApp();
    const secondWindow = await app.getWindow();

    await expect(
      secondWindow
        .locator('.Toast')
        .filter({ hasText: 'One scheduled message was sent' })
    ).toBeVisible();

    await clickOnConversation(secondWindow, friend);
    await getTimeline(secondWindow)
      .locator('.module-message__text')
      .getByText('startup hello', { exact: true })
      .waitFor();

    const { dataMessage } = await friend.waitForMessage();
    assert.strictEqual(dataMessage.body, 'startup hello');
  });

  it('undoes a scheduled message back into the composer', async () => {
    const window = await app.getWindow();
    await setupConversation(window);

    await scheduleFromContextMenu(window, 'bring me back');
    await dismissEducationDialog(window);

    const toast = window
      .locator('.Toast')
      .filter({ hasText: 'Message scheduled for' });
    await expect(toast).toBeVisible();
    await toast.locator('.Toast__button').click();

    const input = await waitForEnabledComposer(window);
    await expect(input).toHaveText('bring me back');
    await expect(window.getByText('1 scheduled message')).toBeHidden();
  });
});
