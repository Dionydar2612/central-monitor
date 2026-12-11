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
