// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';

import * as Bytes from '../../../Bytes.std.ts';
import { getRandomBytes } from '../../../Crypto.node.ts';
import { singleProtoJobQueue } from '../../../jobs/singleProtoJobQueue.preload.ts';
import { DataReader, DataWriter } from '../../../sql/Client.dom.ts';
import { createStore } from '../../../state/createStore.preload.ts';
import { actions } from '../../../state/ducks/conversations.preload.ts';
import { noopAction } from '../../../state/ducks/noop.std.ts';
import { reducer as rootReducer } from '../../../state/reducer.preload.ts';
import { generateAci } from '../../../test-helpers/serviceIdUtils.std.ts';
import { MessageSender } from '../../../textsecure/SendMessage.preload.ts';
import { itemStorage } from '../../../textsecure/Storage.dom.ts';
import { explodePromise } from '../../../util/explodePromise.std.ts';

describe('state/ducks/conversations/blockAndReportSpam', () => {
  const ourAci = generateAci();
  let oldReduxActions: typeof window.reduxActions;
  let sandbox: sinon.SinonSandbox;

  beforeEach(async () => {
    sandbox = sinon.createSandbox();
    await DataWriter.removeAll();
    await itemStorage.user.setAciAndDeviceId(ourAci, 1);
    window.ConversationController.reset();
    await window.ConversationController.load();

    oldReduxActions = window.reduxActions;
    window.reduxActions = {
      ...oldReduxActions,
      conversations: {
        ...oldReduxActions?.conversations,
        onConversationClosed: sandbox.stub(),
      },
    };
  });

  afterEach(async () => {
    window.reduxActions = oldReduxActions;
    sandbox.restore();
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
    window.ConversationController.reset();
  });

  it('blocks and leaves the group, but does not block who added us', async () => {
    const inviterAci = generateAci();
    const inviter = await window.ConversationController.getOrCreateAndWait(
      inviterAci,
      'private'
    );
    const group = await window.ConversationController.getOrCreateAndWait(
      Bytes.toBase64(getRandomBytes(32)),
      'group',
      { addedBy: inviterAci, groupVersion: 2, name: 'Spam' }
    );

    const leaveGroup = sandbox.stub(group, 'leaveGroupV2').resolves();
    sandbox.stub(group, 'addMessageRequestResponseEventMessage').resolves();
    sandbox.stub(inviter, 'addMessageRequestResponseEventMessage').resolves();
    sandbox
      .stub(window.ConversationController, 'doWeHaveOtherDevices')
      .returns(true);
    const getBlockSync = sandbox.spy(MessageSender, 'getBlockSync');
    sandbox.stub(singleProtoJobQueue, 'add').resolves();

    const store = createStore(rootReducer(undefined, noopAction('test')));
    actions.conversationsUpdated([group.format(), inviter.format()])(
      store.dispatch,
      store.getState,
      undefined
    );

    const { promise: toastShown, resolve } = explodePromise<void>();
    await actions.blockAndReportSpam(group.id)(
      () => resolve(),
      store.getState,
      undefined
    );
    await toastShown;

    assert.isTrue(group.isBlocked());
    assert.isFalse(inviter.isBlocked());
    sinon.assert.calledOnce(leaveGroup);
    sinon.assert.calledOnce(getBlockSync);
    assert.deepEqual(
      getBlockSync.firstCall.args[0],
      itemStorage.blocked.getBlockedData()
    );
  });
});
