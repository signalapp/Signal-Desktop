// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AddressableAttachmentType } from './Attachment.std.ts';
import { strictAssert } from '../util/assert.std.ts';
import { areEqual } from '../Bytes.std.ts';
import { AxoTokens } from '@signalapp/axo/AxoTokens';

export type AvatarColorType = AxoTokens.Avatar.ColorName;

export const AvatarColorMap = new Map(
  AxoTokens.Avatar.getAllColorNames().map(colorName => {
    return [colorName, AxoTokens.Avatar.getColorValues(colorName)];
  })
);

export const AvatarColors = AxoTokens.Avatar.getAllColorNames();

export const AVATAR_COLOR_COUNT = AvatarColors.length;

export function getAvatarColor(color?: AvatarColorType): AvatarColorType {
  // oxlint-disable-next-line typescript/no-non-null-assertion
  return color || AvatarColors[0]!;
}

export const PersonalAvatarIcons = [
  'abstract_01',
  'abstract_02',
  'abstract_03',
  'cat',
  'dog',
  'fox',
  'tucan',
  'pig',
  'dinosour',
  'sloth',
  'incognito',
  'ghost',
] as const;

export const GroupAvatarIcons = [
  'balloon',
  'book',
  'briefcase',
  'celebration',
  'drink',
  'football',
  'heart',
  'house',
  'melon',
  'soccerball',
  'sunset',
  'surfboard',
] as const;

export type ContactAvatarType =
  | ({
      // Downloaded avatar
      path: string;
      url?: string;
      hash?: string;
    } & Partial<AddressableAttachmentType>)
  | {
      // Not-yet downloaded avatar
      path?: undefined;
      url: string;
      hash?: string;
    };

type GroupAvatarIconType = (typeof GroupAvatarIcons)[number];

type PersonalAvatarIconType = (typeof PersonalAvatarIcons)[number];

export type AvatarIconType = GroupAvatarIconType | PersonalAvatarIconType;

export type AvatarDataType = {
  id: number | string;
  buffer?: Uint8Array<ArrayBuffer>;
  color?: AvatarColorType;
  icon?: AvatarIconType;
  text?: string;
  imagePath?: string;

  // LocalAttachmentV2Type compatibility (except for `path` being `imagePath`)
  version?: 2;
  localKey?: string;
  size?: number;
};

export type DeleteAvatarFromDiskActionType = (
  avatarData: AvatarDataType,
  conversationId?: string
) => unknown;

export type ReplaceAvatarActionType = (
  curr: AvatarDataType,
  prev?: AvatarDataType,
  conversationId?: string
) => unknown;

export type SaveAvatarToDiskActionType = (
  avatarData: AvatarDataType,
  conversationId?: string
) => unknown;

export type AvatarUpdateType = Readonly<{
  oldAvatar: Uint8Array<ArrayBuffer> | undefined;
  newAvatar: Uint8Array<ArrayBuffer> | undefined;
  reupload: boolean;
}>;

export type AvatarUpdateOptionsType = Readonly<
  | {
      keepAvatar: false;
      avatarUpdate: AvatarUpdateType;
    }
  | {
      keepAvatar: true;
      reupload: boolean;
    }
>;

// The server deletes the stored avatar for any change other than
// 'unchanged', so keeping the avatar must never be sent as 'clear'.
export type ProfileAvatarChange = Readonly<
  | { type: 'unchanged' }
  | { type: 'clear' }
  | { type: 'update'; avatar: Uint8Array<ArrayBuffer> }
>;

export namespace ProfileAvatarChange {
  export function fromAvatarUpdate(
    avatarUpdate: AvatarUpdateType
  ): ProfileAvatarChange {
    const { oldAvatar, newAvatar, reupload } = avatarUpdate;
    if (newAvatar == null) {
      return { type: 'clear' };
    }
    if (!reupload && areEqual(oldAvatar, newAvatar)) {
      return { type: 'unchanged' };
    }
    return { type: 'update', avatar: newAvatar };
  }
}

const groupIconColors = [
  'A180',
  'A120',
  'A110',
  'A170',
  'A100',
  'A210',
  'A100',
  'A180',
  'A120',
  'A110',
  'A130',
  'A210',
] as const;

const personalIconColors = [
  'A130',
  'A120',
  'A170',
  'A190',
  'A140',
  'A190',
  'A120',
  'A160',
  'A130',
  'A180',
  'A210',
  'A100',
] as const;

strictAssert(
  groupIconColors.length === GroupAvatarIcons.length &&
    personalIconColors.length === PersonalAvatarIcons.length,
  'colors.length !== icons.length'
);

const groupDefaultAvatars: ReadonlyArray<AvatarDataType> = GroupAvatarIcons.map(
  (icon, index) => ({
    id: index,
    color: groupIconColors[index],
    icon,
  })
);

const personalDefaultAvatars: ReadonlyArray<AvatarDataType> =
  PersonalAvatarIcons.map((icon, index) => ({
    id: index,
    color: personalIconColors[index],
    icon,
  }));

export function getDefaultAvatars(
  isGroup?: boolean
): ReadonlyArray<AvatarDataType> {
  if (isGroup) {
    return groupDefaultAvatars;
  }

  return personalDefaultAvatars;
}
