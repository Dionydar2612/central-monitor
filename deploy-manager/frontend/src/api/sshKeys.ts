import { apiFetch } from './client';

export type SudoMode = 'none' | 'nopasswd' | 'password';

export interface OwnSshKeySummary {
  targetId: number;
  publicKey: string;
  fingerprint: string;
  sudoMode: SudoMode;
  remoteUser: string | null;
  createdAt: string;
  updatedAt: string;
}

export function getCentralKeyInfo(): Promise<{ enabled: boolean; fingerprint?: string }> {
  return apiFetch('/ssh-keys/central');
}

export function listOwnKeys(): Promise<OwnSshKeySummary[]> {
  return apiFetch('/ssh-keys/me');
}

export function submitOwnKeyForTarget(
  targetId: number,
  privateKey: string,
  passphrase?: string,
  sudoMode?: SudoMode,
  sudoPassword?: string,
  remoteUser?: string,
): Promise<OwnSshKeySummary> {
  return apiFetch(`/ssh-keys/me/${targetId}`, {
    method: 'POST',
    body: JSON.stringify({ privateKey, passphrase, sudoMode, sudoPassword, remoteUser: remoteUser ?? '' }),
  });
}

export function deleteOwnKeyForTarget(targetId: number): Promise<{ deleted: boolean }> {
  return apiFetch(`/ssh-keys/me/${targetId}`, { method: 'DELETE' });
}

// เลือกใช้ key ของใครกับแต่ละเครื่อง: ของฉัน (own) / Central Monitor (central) / ผู้ใช้อื่น (user)
export type KeySource = 'own' | 'central' | 'user';

export interface KeyChoice {
  targetId: number;
  source: KeySource;
  userId: number | null;
  name: string | null;
  remoteUser: string | null;
}

export interface KeySources {
  targetId: number;
  choice: { source: KeySource; userId: number | null; remoteUser: string | null };
  defaultUser: string;
  loginAs: string;
  using: { source: KeySource; userId: number | null; fingerprint: string | null };
  central: { enabled: boolean; fingerprint?: string };
  keys: { userId: number; name: string; email: string; fingerprint: string; sudoMode: SudoMode; remoteUser: string | null; updatedAt: string; mine: boolean }[];
}

export function listKeyChoices(): Promise<KeyChoice[]> {
  return apiFetch('/ssh-keys/choices');
}

export function getKeySources(targetId: number): Promise<KeySources> {
  return apiFetch(`/ssh-keys/sources/${targetId}`);
}

export function setKeyChoice(targetId: number, source: KeySource, userId?: number | null, remoteUser?: string | null): Promise<KeySources> {
  return apiFetch(`/ssh-keys/choice/${targetId}`, {
    method: 'PUT',
    body: JSON.stringify({ source, userId: userId ?? undefined, remoteUser: remoteUser ?? '' }),
  });
}

// user บนเครื่องปลายทาง (อ่านผ่าน SSH ด้วย key / user ที่ใช้อยู่)
export interface RemoteUsers {
  target: string;
  host: string;
  loginAs: string;
  me: string | null;
  defaultUser: string;
  users: { name: string; uid: number; home: string; shell: string; groups: string[] }[];
}

export function getRemoteUsers(targetId: number): Promise<RemoteUsers> {
  return apiFetch(`/ssh-keys/remote-users/${targetId}`);
}
