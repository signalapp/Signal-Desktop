// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useState, type JSX } from 'react';
import type { ConversationType } from '../../state/ducks/conversations.preload.ts';
import type { LocalizerType } from '../../types/Util.std.ts';
import { isAccessControlEnabled } from '../../groups/util.std.ts';
import { I18n } from '../I18n.dom.tsx';
import { ContactName } from './ContactName.dom.tsx';
import { AxoConfirmDialog } from '../../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { UserText } from '../UserText.dom.tsx';
import { AxoAlertDialog } from '../../axo/dialogs/AxoAlertDialog.dom.tsx';

type PropsType = {
  group: ConversationType;
  conversation: ConversationType;
  i18n: LocalizerType;
  isGroupSuperRemoveEnabled: boolean;
  onClose: () => void;
  onRemove: (options?: { deleteData: boolean }) => void;
};

export function RemoveGroupMemberConfirmationDialog({
  conversation,
  group,
  i18n,
  isGroupSuperRemoveEnabled,
  onClose,
  onRemove,
}: PropsType): JSX.Element {
  const [isConfirmingSuperRemove, setIsConfirmingSuperRemove] =
    useState<boolean>(false);
  const [
    isSuperRemoveCapabilityDialogVisible,
    setIsSuperRemoveCapabilityDialogVisible,
  ] = useState<boolean>(false);

  const memberHasSuperRemoveCapability =
    conversation.capabilities?.adminRemoveAndDelete === true;

  const onNormalRemove = useCallback(() => {
    onRemove();
    onClose();
  }, [onClose, onRemove]);
  const onSuperRemove = useCallback(() => {
    if (!memberHasSuperRemoveCapability) {
      setIsSuperRemoveCapabilityDialogVisible(true);
      return;
    }

    onRemove({ deleteData: true });
    onClose();
  }, [
    memberHasSuperRemoveCapability,
    onClose,
    onRemove,
    setIsSuperRemoveCapabilityDialogVisible,
  ]);

  const accessControlEnabled = isAccessControlEnabled(
    group.accessControlAddFromInviteLink
  );

  const contactName = <ContactName title={conversation.title} />;

  if (isSuperRemoveCapabilityDialogVisible) {
    return (
      <AxoAlertDialog.Root
        open
        onOpenChange={open => {
          if (!open) {
            setIsSuperRemoveCapabilityDialogVisible(false);
          }
        }}
      >
        <AxoAlertDialog.Content escape="cancel-is-noop">
          <AxoAlertDialog.Title screenReaderOnly>
            {i18n(
              'icu:RemoveGroupMemberConfirmation__super-remove-not-supported-text'
            )}
          </AxoAlertDialog.Title>
          <AxoAlertDialog.Body>
            <AxoAlertDialog.Description>
              {i18n(
                'icu:RemoveGroupMemberConfirmation__super-remove-not-supported-text'
              )}
            </AxoAlertDialog.Description>
          </AxoAlertDialog.Body>
          <AxoAlertDialog.Footer>
            <AxoAlertDialog.Ok />
          </AxoAlertDialog.Footer>
        </AxoAlertDialog.Content>
      </AxoAlertDialog.Root>
    );
  }

  if (isConfirmingSuperRemove) {
    const groupName = <UserText text={group.title} />;
    return (
      <AxoConfirmDialog.Root
        open
        onOpenChange={setIsConfirmingSuperRemove}
        onCancel={() => setIsConfirmingSuperRemove(false)}
        title={
          <I18n
            i18n={i18n}
            id="icu:RemoveGroupMemberConfirmation__title--super-remove"
            components={{ name: contactName }}
          />
        }
        description={
          <I18n
            i18n={i18n}
            id="icu:RemoveGroupMemberConfirmation__description--super-remove"
            components={{ groupName }}
          />
        }
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="subtle-destructive"
          onClick={onSuperRemove}
        >
          {i18n(
            'icu:RemoveGroupMemberConfirmation__remove-and-delete-data-button'
          )}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    );
  }

  return (
    <AxoConfirmDialog.Root
      open
      onCancel={onClose}
      title={
        <I18n
          i18n={i18n}
          id="icu:RemoveGroupMemberConfirmation__title"
          components={{ name: contactName }}
        />
      }
      description={
        accessControlEnabled
          ? i18n('icu:RemoveGroupMemberConfirmation__description--with-link')
          : i18n('icu:RemoveGroupMemberConfirmation__description-2')
      }
    >
      <AxoConfirmDialog.Cancel />
      {isGroupSuperRemoveEnabled && (
        <AxoConfirmDialog.Action
          variant="subtle-destructive"
          onClick={() => setIsConfirmingSuperRemove(true)}
        >
          {i18n(
            'icu:RemoveGroupMemberConfirmation__remove-and-delete-data-button'
          )}
        </AxoConfirmDialog.Action>
      )}
      <AxoConfirmDialog.Action
        variant="subtle-destructive"
        onClick={onNormalRemove}
      >
        {i18n('icu:RemoveGroupMemberConfirmation__remove-button')}
      </AxoConfirmDialog.Action>
    </AxoConfirmDialog.Root>
  );
}
