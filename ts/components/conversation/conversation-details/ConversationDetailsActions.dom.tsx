// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactNode, JSX } from 'react';
import { useCallback, useMemo, useState } from 'react';
import type { LocalizerType } from '../../../types/Util.std.ts';
import { DeleteMessagesConfirmationDialog } from '../../DeleteMessagesConfirmationDialog.dom.tsx';
import { AxoConfirmDialog } from '../../../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { AxoList } from '../../../axo/items/AxoList.dom.tsx';
import { AxoItem } from '../../../axo/items/AxoItem.dom.tsx';
import { AxoClickableItem } from '../../../axo/items/AxoClickableItem.dom.tsx';
import type { GroupV2Membership } from './ConversationDetailsMembershipList.dom.tsx';
import { AxoDialog } from '../../../axo/dialogs/AxoDialog.dom.tsx';
import { AxoContactList } from '../../../axo/items/AxoContactList.dom.tsx';
import { Avatar, AvatarSize } from '../../Avatar.dom.tsx';
import { UserText } from '../../UserText.dom.tsx';
import { tw } from '../../../axo/tw.dom.tsx';

export type Props = {
  acceptConversation: (id: string) => void;
  blockConversation: (id: string) => void;
  canSuperRemoveGroup: boolean;
  canTerminateGroup: boolean;
  cannotLeaveBecauseYouAreLastAdmin: boolean;
  conversationId: string;
  conversationTitle: string;
  i18n: LocalizerType;
  isArchived: boolean;
  isBlocked: boolean;
  isGroup: boolean;
  isGroupDataDeleted: boolean;
  isGroupTerminated: boolean;
  isReservedConversation: boolean;
  left: boolean;
  memberships: ReadonlyArray<GroupV2Membership>;
  onArchive: () => void;
  onDelete: () => void;
  onUnarchive: () => void;
  onLeave: () => void;
  onReportSpam: () => void;
  onReportSpamAndBlock: () => void;
  onTerminateGroup: (options?: { deleteData: boolean }) => void;
};

export function ConversationDetailsActions({
  acceptConversation,
  blockConversation,
  cannotLeaveBecauseYouAreLastAdmin,
  canSuperRemoveGroup,
  canTerminateGroup,
  conversationId,
  conversationTitle,
  i18n,
  isArchived,
  isBlocked,
  isGroup,
  isGroupDataDeleted,
  isGroupTerminated,
  isReservedConversation,
  left,
  memberships,
  onArchive,
  onDelete,
  onUnarchive,
  onLeave,
  onReportSpamAndBlock,
  onReportSpam,
  onTerminateGroup,
}: Props): JSX.Element {
  const [confirmLeave, gLeave] = useState<boolean>(false);
  const [confirmGroupBlock, gGroupBlock] = useState<boolean>(false);
  const [confirmGroupUnblock, gGroupUnblock] = useState<boolean>(false);
  const [confirmDirectBlock, gDirectBlock] = useState<boolean>(false);
  const [confirmDirectUnblock, gDirectUnblock] = useState<boolean>(false);
  const [confirmReportSpam, gConfirmReportSpam] = useState<boolean>(false);
  const [promptTerminateGroup, gPromptTerminateGroup] =
    useState<boolean>(false);
  const [confirmTerminateGroup, gConfirmTerminateGroup] =
    useState<boolean>(false);
  const [confirmSuperRemoveGroup, gConfirmSuperRemoveGroup] =
    useState<boolean>(false);
  const [
    confirmSuperRemoveGroupNoCapability,
    gConfirmSuperRemoveGroupNoCapability,
  ] = useState<boolean>(false);
  const [confirmGroupDelete, gGroupDelete] = useState<boolean>(false);

  const membershipsWithoutSuperRemove = useMemo<
    ReadonlyArray<GroupV2Membership>
  >(
    () =>
      memberships
        .filter(
          ({ member }) => member.capabilities?.adminRemoveAndDelete !== true
        )
        .sort(({ member: memberA }, { member: memberB }) =>
          // oxlint-disable-next-line no-nested-ternary
          memberA.isMe !== memberB.isMe
            ? memberA.isMe
              ? -1
              : 1
            : memberA.title.localeCompare(memberB.title)
        ),
    [memberships]
  );

  const onConfirmSuperRemoveGroup = useCallback(() => {
    if (membershipsWithoutSuperRemove.length === 0) {
      return onTerminateGroup({ deleteData: true });
    }

    gConfirmSuperRemoveGroupNoCapability(true);
  }, [
    membershipsWithoutSuperRemove,
    onTerminateGroup,
    gConfirmSuperRemoveGroupNoCapability,
  ]);

  const onConfirmSuperRemoveNoCapability = useCallback(() => {
    gConfirmSuperRemoveGroupNoCapability(false);
    onTerminateGroup({ deleteData: true });
  }, [gConfirmSuperRemoveGroupNoCapability, onTerminateGroup]);

  const onCancelSuperRemoveNoCapability = useCallback(() => {
    gConfirmSuperRemoveGroupNoCapability(false);
    gPromptTerminateGroup(true);
  }, [gConfirmSuperRemoveGroupNoCapability, gPromptTerminateGroup]);

  let leaveGroupNode: ReactNode;
  if (isGroup && !left && !isGroupTerminated) {
    leaveGroupNode = (
      <AxoClickableItem.Root
        variant="destructive"
        symbol="leave"
        label={i18n('icu:ConversationDetailsActions--leave-group')}
        tooltip={
          cannotLeaveBecauseYouAreLastAdmin
            ? i18n(
                'icu:ConversationDetailsActions--leave-group-must-choose-new-admin'
              )
            : null
        }
        disabled={cannotLeaveBecauseYouAreLastAdmin}
        onClick={() => gLeave(true)}
      />
    );
  }

  let blockNode: ReactNode;
  if (isGroup && !isBlocked && !isGroupTerminated) {
    blockNode = (
      <AxoClickableItem.Root
        variant="destructive"
        symbol="block"
        label={i18n('icu:ConversationDetailsActions--block-group')}
        disabled={cannotLeaveBecauseYouAreLastAdmin}
        tooltip={
          cannotLeaveBecauseYouAreLastAdmin
            ? i18n(
                'icu:ConversationDetailsActions--leave-group-must-choose-new-admin'
              )
            : null
        }
        onClick={() => gGroupBlock(true)}
      />
    );
  } else if (isGroup && isBlocked && !isGroupTerminated) {
    blockNode = (
      <AxoClickableItem.Root
        variant="destructive"
        symbol="block"
        label={i18n('icu:ConversationDetailsActions--unblock-group')}
        onClick={() => gGroupUnblock(true)}
      />
    );
  } else if (!isGroup) {
    blockNode = (
      <AxoClickableItem.Root
        variant="destructive"
        symbol="block"
        label={
          isBlocked
            ? i18n('icu:MessageRequests--unblock')
            : i18n('icu:MessageRequests--block')
        }
        onClick={() => (isBlocked ? gDirectUnblock(true) : gDirectBlock(true))}
      />
    );
  }

  let reportSpamNode: ReactNode;
  if (!isReservedConversation) {
    reportSpamNode = (
      <AxoClickableItem.Root
        variant="destructive"
        symbol="error-octagon"
        label={i18n('icu:ConversationDetailsActions--report-spam')}
        onClick={() => gConfirmReportSpam(true)}
      />
    );
  }

  let terminateGroupNode: ReactNode;
  if (canTerminateGroup) {
    terminateGroupNode = (
      <AxoClickableItem.Root
        variant="destructive"
        symbol="x-circle"
        label={i18n('icu:ConversationDetailsActions--terminate-group')}
        onClick={() => gPromptTerminateGroup(true)}
      />
    );
  }

  let archiveNode: ReactNode;
  if (isGroupTerminated || isGroupDataDeleted) {
    if (isArchived) {
      archiveNode = (
        <AxoClickableItem.Root
          symbol="archive"
          label={i18n('icu:ConversationDetailsActions--unarchive')}
          onClick={onUnarchive}
        />
      );
    } else {
      archiveNode = (
        <AxoClickableItem.Root
          symbol="archive"
          label={i18n('icu:ConversationDetailsActions--archive')}
          onClick={onArchive}
        />
      );
    }
  }

  const deleteNode = (isGroupTerminated || isGroupDataDeleted) && (
    <AxoClickableItem.Root
      variant="destructive"
      symbol="trash"
      label={i18n('icu:ConversationDetailsActions--delete')}
      onClick={() => gGroupDelete(true)}
    />
  );

  return (
    <>
      {(archiveNode || deleteNode) && (
        <List>
          {archiveNode}
          {deleteNode}
        </List>
      )}
      <List>
        {leaveGroupNode}
        {blockNode}
        {reportSpamNode}
      </List>
      {terminateGroupNode && <List>{terminateGroupNode}</List>}
      <AxoConfirmDialog.Root
        open={confirmLeave}
        onOpenChange={gLeave}
        title={i18n('icu:ConversationDetailsActions--leave-group-modal-title')}
        description={i18n(
          'icu:ConversationDetailsActions--leave-group-modal-content'
        )}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action variant="strong-destructive" onClick={onLeave}>
          {i18n('icu:ConversationDetailsActions--leave-group-modal-confirm')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={confirmGroupBlock}
        onOpenChange={gGroupBlock}
        title={i18n('icu:ConversationDetailsActions--block-group-modal-title', {
          groupName: conversationTitle,
        })}
        description={i18n(
          'icu:ConversationDetailsActions--block-group-modal-content'
        )}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => blockConversation(conversationId)}
        >
          {i18n('icu:ConversationDetailsActions--block-group-modal-confirm')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={confirmGroupUnblock}
        onOpenChange={gGroupUnblock}
        title={i18n(
          'icu:ConversationDetailsActions--unblock-group-modal-title',
          {
            groupName: conversationTitle,
          }
        )}
        description={i18n(
          'icu:ConversationDetailsActions--unblock-group-modal-body'
        )}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => acceptConversation(conversationId)}
        >
          {i18n('icu:ConversationDetailsActions--unblock-group-modal-confirm')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={confirmDirectBlock}
        onOpenChange={gDirectBlock}
        title={i18n('icu:MessageRequests--block-direct-confirm-title', {
          title: conversationTitle,
        })}
        description={i18n('icu:MessageRequests--block-direct-confirm-body')}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => blockConversation(conversationId)}
        >
          {i18n('icu:MessageRequests--block')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={confirmDirectUnblock}
        onOpenChange={gDirectUnblock}
        title={i18n('icu:MessageRequests--unblock-direct-confirm-title', {
          name: conversationTitle,
        })}
        description={i18n('icu:MessageRequests--unblock-direct-confirm-body')}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-primary"
          onClick={() => acceptConversation(conversationId)}
        >
          {i18n('icu:MessageRequests--unblock')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={confirmReportSpam}
        onOpenChange={gConfirmReportSpam}
        title={i18n('icu:MessageRequests--ReportAndMaybeBlockModal-title')}
        description={
          isGroup
            ? i18n(
                'icu:ConversationDetailsActions--report-spam-modal-content-group'
              )
            : i18n(
                'icu:ConversationDetailsActions--report-spam-modal-content-direct'
              )
        }
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={onReportSpam}
        >
          {i18n(
            'icu:ConversationDetailsActions--report-spam-modal-report-spam'
          )}
        </AxoConfirmDialog.Action>
        {!isBlocked && (
          <AxoConfirmDialog.Action
            variant="strong-destructive"
            onClick={onReportSpamAndBlock}
          >
            {i18n(
              'icu:ConversationDetailsActions--report-spam-modal-report-and-block'
            )}
          </AxoConfirmDialog.Action>
        )}
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={promptTerminateGroup}
        onOpenChange={gPromptTerminateGroup}
        title={i18n(
          'icu:ConversationDetailsActions--prompt-terminate-group-modal-title',
          {
            groupName: conversationTitle,
          }
        )}
        description={i18n(
          'icu:ConversationDetailsActions--prompt-terminate-group-modal-content'
        )}
      >
        <AxoConfirmDialog.Cancel />
        {canSuperRemoveGroup && (
          <AxoConfirmDialog.Action
            variant="subtle-destructive"
            onClick={() => gConfirmSuperRemoveGroup(true)}
          >
            {i18n(
              'icu:ConversationDetailsActions--terminate-group-modal-end-and-delete'
            )}
          </AxoConfirmDialog.Action>
        )}
        <AxoConfirmDialog.Action
          variant="subtle-destructive"
          onClick={() => gConfirmTerminateGroup(true)}
        >
          {i18n(
            'icu:ConversationDetailsActions--terminate-group-modal-confirm'
          )}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={confirmTerminateGroup}
        onOpenChange={gConfirmTerminateGroup}
        title={i18n(
          'icu:ConversationDetailsActions--prompt-terminate-group-modal-title',
          {
            groupName: conversationTitle,
          }
        )}
        description={i18n(
          'icu:ConversationDetailsActions--confirm-terminate-group-confirm-modal-content'
        )}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="subtle-destructive"
          onClick={() => onTerminateGroup()}
        >
          {i18n(
            'icu:ConversationDetailsActions--terminate-group-modal-confirm'
          )}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoConfirmDialog.Root
        open={confirmSuperRemoveGroup}
        onOpenChange={gConfirmSuperRemoveGroup}
        title={i18n(
          'icu:ConversationDetailsActions--terminate-group-modal-end-and-delete-title',
          {
            groupName: conversationTitle,
          }
        )}
        description={i18n(
          'icu:ConversationDetailsActions--super-remove-group-confirm-modal-content'
        )}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="subtle-destructive"
          onClick={onConfirmSuperRemoveGroup}
        >
          {i18n(
            'icu:ConversationDetailsActions--terminate-group-modal-end-and-delete'
          )}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>

      <AxoDialog.Root
        open={confirmSuperRemoveGroupNoCapability}
        onOpenChange={gConfirmSuperRemoveGroupNoCapability}
      >
        <AxoDialog.Content escape="cancel-is-destructive" size="md">
          <AxoDialog.Body>
            <AxoDialog.Title>
              {i18n(
                'icu:ConversationDetailsActions--super-remove-group-no-capability-confirm-modal-title'
              )}
            </AxoDialog.Title>
            <AxoDialog.Description>
              {i18n(
                'icu:ConversationDetailsActions--super-remove-group-no-capability-confirm-modal-content'
              )}
            </AxoDialog.Description>
            <div className={tw('p-2')} />
            <AxoContactList.Root>
              {membershipsWithoutSuperRemove.map(({ member }) => (
                <AxoContactList.Item
                  key={member.id}
                  avatar={
                    <Avatar
                      conversationType="direct"
                      badge={undefined}
                      i18n={i18n}
                      size={AvatarSize.THIRTY_SIX}
                      {...member}
                    />
                  }
                  title={
                    <UserText
                      text={member.isMe ? i18n('icu:you') : member.title}
                    />
                  }
                />
              ))}
            </AxoContactList.Root>
            <div className={tw('p-1')} />
          </AxoDialog.Body>
          <AxoDialog.Footer>
            <AxoDialog.Actions>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={onCancelSuperRemoveNoCapability}
              >
                {i18n('icu:AxoAlertDialog.Cancel')}
              </AxoDialog.Action>
              <AxoDialog.Action
                variant="subtle-destructive"
                onClick={onConfirmSuperRemoveNoCapability}
              >
                {i18n(
                  'icu:ConversationDetailsActions--super-remove-group-no-capability-confirm-modal-delete'
                )}
              </AxoDialog.Action>
            </AxoDialog.Actions>
          </AxoDialog.Footer>
        </AxoDialog.Content>
      </AxoDialog.Root>

      {confirmGroupDelete && (
        <DeleteMessagesConfirmationDialog
          i18n={i18n}
          onDestroyMessages={() => {
            gGroupDelete(false);
            onDelete();
          }}
          onClose={() => {
            gGroupDelete(false);
          }}
          areWeMember={!left && !isGroupTerminated}
        />
      )}
    </>
  );
}

type ListProps = Readonly<{
  label?: string;
  children: ReactNode;
}>;

function List(props: ListProps): ReactNode {
  return (
    <AxoList.Root>
      {props.label != null && (
        <AxoList.Header>
          <AxoList.Label>{props.label}</AxoList.Label>
        </AxoList.Header>
      )}
      <AxoList.Body>
        <AxoItem.Group>{props.children}</AxoItem.Group>
      </AxoList.Body>
    </AxoList.Root>
  );
}
