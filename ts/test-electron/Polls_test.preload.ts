// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v4 as generateGuid } from 'uuid';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import {
  drainCachedTerminatesForMessage,
  onPollTerminate,
  onPollVote,
  PollSource,
} from '../messageModifiers/Polls.preload.ts';
import type {
  PollTerminateAttributesType,
  PollVoteAttributesType,
} from '../messageModifiers/Polls.preload.ts';
import { MessageModel } from '../models/messages.dom.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import { generateMessageId } from '../util/generateMessageId.node.ts';
import { incrementMessageCounter } from '../util/incrementMessageCounter.dom.ts';
import { modifyTargetMessage } from '../util/modifyTargetMessage.preload.ts';
import { MessageCache } from '../services/MessageCache.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import {
  generateAci,
  generatePni,
} from '../test-helpers/serviceIdUtils.std.ts';

describe('Polls', () => {
  const OUR_ACI = generateAci();
  const OUR_PNI = generatePni();
  const POLL_TIMESTAMP = 100;

  let pollAuthor: ConversationModel;
  let earlyVoter: ConversationModel;
  let lateVoter: ConversationModel;
  let group: ConversationModel;

  beforeEach(async () => {
    await DataWriter.removeAll();
    MessageCache.install();
    await itemStorage.user.setAciAndDeviceId(OUR_ACI, 2);
    await itemStorage.user.setPni(OUR_PNI);

    window.ConversationController.reset();
    MessageCache.install();
    await window.ConversationController.load();

    pollAuthor = window.ConversationController.getOrCreate(
      generateAci(),
      'private'
    );
    earlyVoter = window.ConversationController.getOrCreate(
      generateAci(),
      'private'
    );
    lateVoter = window.ConversationController.getOrCreate(
      generateAci(),
      'private'
    );
    group = window.ConversationController.getOrCreate(generateGuid(), 'group', {
      groupVersion: 2,
      membersV2: [
        OUR_ACI,
        pollAuthor.getCheckedAci(''),
        earlyVoter.getCheckedAci(''),
        lateVoter.getCheckedAci(''),
      ].map(aci => ({ aci, joinedAtVersion: 2, role: 1 })),
    });
  });

  afterEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
  });

  function createPoll(author: ConversationModel): MessageAttributesType {
    return {
      ...generateMessageId(incrementMessageCounter()),
      type: 'incoming',
      timestamp: POLL_TIMESTAMP,
      sent_at: POLL_TIMESTAMP,
      conversationId: group.id,
      sourceServiceId: author.getCheckedAci(''),
      poll: {
        question: 'Lunch?',
        options: ['Yes', 'No'],
        allowMultiple: false,
      },
    };
  }

  function createVote(
    voter: ConversationModel,
    timestamp: number
  ): PollVoteAttributesType {
    return {
      envelopeId: generateGuid(),
      removeFromMessageReceiverCache: () => undefined,
      fromConversationId: voter.id,
      source: PollSource.FromSomeoneElse,
      targetAuthorAci: pollAuthor.getCheckedAci(''),
      targetTimestamp: POLL_TIMESTAMP,
      optionIndexes: [0],
      voteCount: 1,
      timestamp,
      receivedAtCounter: incrementMessageCounter(),
      receivedAtDate: Date.now(),
    };
  }

  function createTerminate(
    sender: ConversationModel,
    timestamp: number
  ): PollTerminateAttributesType {
    return {
      envelopeId: generateGuid(),
      removeFromMessageReceiverCache: () => undefined,
      fromConversationId: sender.id,
      source: PollSource.FromSomeoneElse,
      targetTimestamp: POLL_TIMESTAMP,
      timestamp,
      receivedAtCounter: incrementMessageCounter(),
      receivedAtDate: Date.now(),
      expireTimer: undefined,
      expirationStartTimestamp: undefined,
    };
  }

  it('drops a cached vote received after the cached terminate', async () => {
    await onPollVote(createVote(earlyVoter, 101));
    await onPollTerminate(createTerminate(pollAuthor, 102));
    await onPollVote(createVote(lateVoter, 103));

    const message = new MessageModel(createPoll(pollAuthor));
    await modifyTargetMessage(message, group, {
      isFirstRun: true,
      skipEdits: true,
    });

    const poll = message.get('poll');
    assert.strictEqual(poll?.terminatedAt, 102);
    assert.deepEqual(
      poll?.votes?.map(vote => vote.fromConversationId),
      [earlyVoter.id]
    );
  });

  it("only drains a cached terminate for the sender's own poll", async () => {
    const terminate = createTerminate(pollAuthor, 102);
    await onPollTerminate(terminate);

    assert.isEmpty(drainCachedTerminatesForMessage(createPoll(earlyVoter)));
    assert.deepEqual(drainCachedTerminatesForMessage(createPoll(pollAuthor)), [
      terminate,
    ]);
  });
});
