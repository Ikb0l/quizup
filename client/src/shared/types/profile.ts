export type ProfileImageChange = { kind: 'upload'; dataUrl: string } | { kind: 'none' };
export type ProfileAvatarChange = ProfileImageChange | { kind: 'telegram' } | { kind: 'preset'; id: string };
export interface EditableProfile {
  userId: string;
  revision: number;
  displayName: string;
  avatarUrl: string;
  avatarMode: 'telegram' | 'custom' | 'preset' | 'none';
  telegramAvatarUrl: string;
  bio: string;
  countryCode: string | null;
  customCoverUrl: string;
  presets: string[];
}
export interface ProfileUpdate {
  expectedRevision: number;
  requestId: string;
  displayName: string;
  bio: string;
  countryCode: string | null;
  avatar?: ProfileAvatarChange;
  cover?: ProfileImageChange;
}
